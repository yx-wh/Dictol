const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')
const sharp = require('sharp')

const root = path.resolve(__dirname, '../..')
const bundle = esbuild.build({
  entryPoints: [path.join(root, 'src/main/action/clipboard-translation.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  define: { 'process.platform': '"darwin"' },
  external: ['electron', '@dictol/ocr-native', 'sharp', '../output-path'],
  write: false
})

const png = sharp({ create: { width: 10, height: 10, channels: 3, background: '#fa0010' } })
  .png()
  .toBuffer()
const cursor = { x: -100, y: 60 }
const macConfig = { engine: 'system', recognitionMode: 'fast', language: 'auto' }
const windowsConfig = { engine: 'system', language: 'ja-JP', captureEngine: 'wgc' }

function ocrResult(text) {
  return { observations: [{ x: 0.1, y: 0.1, width: 0.8, height: 0.2, text }] }
}

function makeImage(bytes, { empty = false, encodeError = false } = {}) {
  return {
    isEmpty: () => empty,
    toPNG: () => {
      if (encodeError) throw new Error('encode failed')
      return bytes
    }
  }
}

const emptyImage = () => makeImage(Buffer.alloc(0), { empty: true })

function resolveValue(value, call) {
  return typeof value === 'function' ? value(call) : value
}

async function setup({
  image,
  text,
  config = macConfig,
  recognize = async () => ocrResult('识别文本')
}) {
  const translations = []
  const ocrCalls = []
  const sharpCalls = []
  const messages = []
  let readCount = 0
  let pointer = cursor

  class StatusWindow {
    constructor(options) {
      assert.equal(options.focusable, false)
    }
    destroyed = false
    source = ''
    webContents = {
      executeJavaScript: async (source) => {
        this.source = source
      }
    }
    setAlwaysOnTop() {
      return undefined
    }
    setVisibleOnAllWorkspaces() {
      return undefined
    }
    setBounds(bounds) {
      this.bounds = bounds
    }
    async loadURL(url) {
      assert.equal(url, 'screenshot-progress.html')
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return false
    }
    showInactive() {
      messages.push({ source: this.source, bounds: this.bounds })
    }
    destroy() {
      this.destroyed = true
    }
  }

  const recordOcr =
    (platform) =>
    async (bytes, ...options) => {
      ocrCalls.push({ platform, bytes, options })
      return recognize()
    }
  const mocks = {
    electron: {
      BrowserWindow: StatusWindow,
      clipboard: {
        readImage: () => {
          const value = resolveValue(image, ++readCount)
          if (value instanceof Error) throw value
          return value ?? emptyImage()
        },
        readText: () => {
          const value = resolveValue(text, readCount)
          if (value instanceof Error) throw value
          return value ?? ''
        }
      },
      screen: {
        getCursorScreenPoint: () => pointer,
        getDisplayNearestPoint: (point) => {
          assert.deepEqual(point, cursor)
          return { workArea: { x: -1200, y: 0, width: 1200, height: 1000 } }
        }
      }
    },
    '@dictol/ocr-native': {
      recognizeMacText: recordOcr('darwin'),
      recognizeWindowsText: recordOcr('win32')
    },
    sharp: (bytes) => {
      sharpCalls.push(bytes)
      return sharp(bytes)
    },
    '../output-path': { resolveRendererUrl: (url) => url }
  }
  const result = await bundle
  const filename = path.join(root, 'clipboard-translation.test-bundle.cjs')
  const compiled = new Module(filename, module)
  const originalRequire = compiled.require.bind(compiled)
  compiled.filename = filename
  compiled.require = (name) => mocks[name] ?? originalRequire(name)
  compiled._compile(result.outputFiles[0].text, filename)
  const action = new compiled.exports.ClipboardTranslationAction({
    appConfig: { load: () => ({ ocr: config }) },
    actions: { translation: { showSelection: (value) => translations.push(value) } }
  })
  return {
    action,
    translations,
    ocrCalls,
    sharpCalls,
    messages,
    getReadCount: () => readCount,
    movePointer: () => (pointer = { x: 125, y: 720 })
  }
}

const settleFeedback = () => new Promise((resolve) => setImmediate(resolve))

test('uses the clipboard image and forwards macOS OCR settings', async () => {
  const run = await setup({ image: makeImage(await png), text: 'ignore' })

  await run.action.translateFromClipboard()

  assert.deepEqual(run.ocrCalls, [
    { platform: 'darwin', bytes: await png, options: [['en-US', 'fr-FR', 'de-DE'], 'fast'] }
  ])
  assert.deepEqual(run.translations, ['识别文本'])
})

test('honors the configured macOS OCR language', async () => {
  const run = await setup({
    image: makeImage(await png),
    config: { ...macConfig, language: 'zh-Hans' }
  })

  await run.action.translateFromClipboard()

  assert.deepEqual(run.ocrCalls[0].options, [['zh-Hans'], 'fast'])
})

test('uses the configured Windows OCR language', async () => {
  const run = await setup({ image: makeImage(await png), config: windowsConfig })

  await run.action.translateFromClipboard()

  const [call] = run.ocrCalls
  assert.equal(call.platform, 'win32')
  assert.deepEqual(call.options, ['ja-JP'])
})

test('trims and translates plain text when there is no image', async () => {
  const run = await setup({ text: ' first line\nsecond line  ' })

  await run.action.translateFromClipboard()

  assert.deepEqual(run.translations, ['first line\nsecond line'])
  assert.deepEqual(run.ocrCalls, [])
})

test('ignores blank text and an empty clipboard', async () => {
  const run = await setup({ text: ' \t' })

  await run.action.translateFromClipboard()

  assert.deepEqual([run.translations, run.ocrCalls, run.messages], [[], [], []])
})

test('shows image feedback when reading the clipboard fails', async () => {
  const run = await setup({ image: new Error('clipboard unavailable') })

  await run.action.translateFromClipboard()
  await settleFeedback()

  assert.equal(run.messages.length, 1)
  assert.match(run.messages[0].source, /无法读取剪贴板图片/)
  run.action.dispose()
})

test('shows image feedback when the image cannot be encoded', async () => {
  const run = await setup({ image: makeImage(Buffer.alloc(0)) })

  await run.action.translateFromClipboard()
  await settleFeedback()

  assert.deepEqual([run.translations, run.ocrCalls], [[], []])
  assert.equal(run.messages.length, 1)
  assert.match(run.messages[0].source, /无法读取剪贴板图片/)
  run.action.dispose()
})

test('reuses OCR feedback for blank text, corrupt PNG and OCR engine failure', async () => {
  const valid = await png
  const truncated = valid.subarray(0, 48)
  const cases = [
    { bytes: valid, recognize: async () => ocrResult('   '), message: /没有识别到文字/ },
    {
      bytes: truncated,
      recognize: async () => {
        throw new Error('decode failed in native OCR')
      },
      message: /无法读取剪贴板图片/
    },
    {
      bytes: valid,
      recognize: async () => {
        throw new Error('OCR engine unavailable')
      },
      message: /剪贴板图片识别失败/
    }
  ]
  for (const { bytes, recognize, message } of cases) {
    const run = await setup({ image: makeImage(bytes), recognize })
    await run.action.translateFromClipboard()
    await settleFeedback()
    assert.deepEqual(run.translations, [])
    assert.equal(run.messages.length, 1)
    assert.match(run.messages[0].source, message)
    run.action.dispose()
  }
})

test('a newer request suppresses the previous OCR result', async () => {
  const imageBuffer = await png
  const started = Promise.withResolvers()
  const result = Promise.withResolvers()
  let reads = 0
  const run = await setup({
    image: () => (reads++ === 0 ? makeImage(imageBuffer) : emptyImage()),
    text: 'latest',
    recognize: () => {
      started.resolve()
      return result.promise
    }
  })
  const pending = run.action.translateFromClipboard()
  await started.promise
  await run.action.translateFromClipboard()
  result.resolve(ocrResult('old image'))
  await pending
  await settleFeedback()

  assert.deepEqual(run.translations, ['latest'])
  assert.deepEqual(run.messages, [])
})

test('disposing during OCR suppresses late translation', async () => {
  const result = Promise.withResolvers()
  const run = await setup({ image: makeImage(await png), recognize: () => result.promise })
  const pending = run.action.translateFromClipboard()
  run.action.dispose()
  result.resolve(ocrResult('late image'))
  await pending
  await settleFeedback()

  assert.deepEqual([run.translations, run.messages], [[], []])
})
