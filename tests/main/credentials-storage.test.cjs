const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')

function bundle(entry) {
  return esbuild.buildSync({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    write: false
  }).outputFiles[0].text
}

const aiCredentialsCode = bundle('src/main/ai-credentials.ts')
const translationCredentialsCode = bundle('src/main/translation/credentials.ts')

function loadBundle(code, filename, mocks = {}) {
  const mod = new Module(filename)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalRequire = mod.require.bind(mod)
  mod.require = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request]
    return originalRequire(request)
  }
  mod._compile(code, filename)
  return mod.exports
}

test('Linux stores AI and translation credentials as plaintext JSON without safeStorage', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-credentials-plain-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const electronMock = {
    app: { getPath: () => tempDir },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: () => {
        throw new Error('Linux plaintext storage must not call encryptString')
      },
      decryptString: () => {
        throw new Error('Linux plaintext storage must not call decryptString')
      }
    }
  }
  const { AiCredentialStore } = loadBundle(
    aiCredentialsCode,
    path.join(root, 'src/main/ai-credentials.ts'),
    { electron: electronMock }
  )
  const { TranslationCredentialStore } = loadBundle(
    translationCredentialsCode,
    path.join(root, 'src/main/translation/credentials.ts'),
    { electron: electronMock }
  )

  const aiPath = path.join(tempDir, 'ai-credentials.json')
  const aiStore = new AiCredentialStore(aiPath, 'linux')
  aiStore.saveApiKey(' sk-ai ')
  assert.equal(aiStore.getApiKey(), 'sk-ai')
  assert.deepEqual(JSON.parse(fs.readFileSync(aiPath, 'utf8')), { apiKey: 'sk-ai' })
  if (process.platform === 'linux') {
    assert.equal(fs.statSync(aiPath).mode & 0o777, 0o600)
  }
  aiStore.saveApiKey('   ')
  assert.equal(fs.existsSync(aiPath), false)
  assert.equal(aiStore.getApiKey(), '')

  const translationPath = path.join(tempDir, 'translation-credentials.json')
  const translationStore = new TranslationCredentialStore(translationPath, 'linux')
  translationStore.save('p1', { apiKey: 'sk-translation' })
  translationStore.save('p1', { secretKey: 'secret' })
  assert.deepEqual(translationStore.get('p1'), {
    apiKey: 'sk-translation',
    secretKey: 'secret'
  })
  assert.deepEqual(JSON.parse(fs.readFileSync(translationPath, 'utf8')), {
    p1: { apiKey: 'sk-translation', secretKey: 'secret' }
  })
  if (process.platform === 'linux') {
    assert.equal(fs.statSync(translationPath).mode & 0o777, 0o600)
  }
  translationStore.delete('p1')
  assert.deepEqual(translationStore.get('p1'), {})
  assert.deepEqual(JSON.parse(fs.readFileSync(translationPath, 'utf8')), {})
})

test('non-Linux keeps AI and translation credentials encrypted with safeStorage', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-credentials-encrypted-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const electronMock = {
    app: { getPath: () => tempDir },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(`encrypted:${value}`),
      decryptString: (buffer) => buffer.toString('utf8').replace(/^encrypted:/, '')
    }
  }
  const { AiCredentialStore } = loadBundle(
    aiCredentialsCode,
    path.join(root, 'src/main/ai-credentials.ts'),
    { electron: electronMock }
  )
  const { TranslationCredentialStore } = loadBundle(
    translationCredentialsCode,
    path.join(root, 'src/main/translation/credentials.ts'),
    { electron: electronMock }
  )

  const aiPath = path.join(tempDir, 'ai-credentials.json')
  const aiStore = new AiCredentialStore(aiPath, 'win32')
  aiStore.saveApiKey('sk-ai')
  assert.equal(
    JSON.parse(fs.readFileSync(aiPath, 'utf8')),
    Buffer.from('encrypted:sk-ai').toString('base64')
  )
  assert.equal(aiStore.getApiKey(), 'sk-ai')

  const translationPath = path.join(tempDir, 'translation-credentials.json')
  const translationStore = new TranslationCredentialStore(translationPath, 'darwin')
  translationStore.save('p1', { apiKey: 'sk-translation' })
  const storedTranslation = JSON.parse(fs.readFileSync(translationPath, 'utf8'))
  assert.equal(typeof storedTranslation, 'string')
  assert.deepEqual(
    JSON.parse(
      Buffer.from(storedTranslation, 'base64').toString('utf8').slice('encrypted:'.length)
    ),
    { p1: { apiKey: 'sk-translation' } }
  )
  assert.deepEqual(translationStore.get('p1'), { apiKey: 'sk-translation' })
})

test('non-Linux still requires safeStorage encryption for saving credentials', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-credentials-unavailable-'))
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const electronMock = {
    app: { getPath: () => tempDir },
    safeStorage: { isEncryptionAvailable: () => false }
  }
  const { AiCredentialStore } = loadBundle(
    aiCredentialsCode,
    path.join(root, 'src/main/ai-credentials.ts'),
    { electron: electronMock }
  )
  const { TranslationCredentialStore } = loadBundle(
    translationCredentialsCode,
    path.join(root, 'src/main/translation/credentials.ts'),
    { electron: electronMock }
  )

  const aiStore = new AiCredentialStore(path.join(tempDir, 'ai-credentials.json'), 'win32')
  assert.throws(() => aiStore.saveApiKey('sk-ai'), /无法安全保存 API Key/)
  const translationStore = new TranslationCredentialStore(
    path.join(tempDir, 'translation-credentials.json'),
    'win32'
  )
  assert.throws(
    () => translationStore.save('p1', { apiKey: 'sk-translation' }),
    /无法安全保存翻译服务密钥/
  )
})
