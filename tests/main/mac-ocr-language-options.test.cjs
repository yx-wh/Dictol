/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')
const esbuild = require('esbuild')

async function loadOcrSettings() {
  const root = path.resolve(__dirname, '../..')
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/shared/ocr-settings.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false
  })
  const compiled = new Module(path.join(root, 'test-mac-ocr-language-options.cjs'), module)
  compiled.filename = path.join(root, 'test-mac-ocr-language-options.cjs')
  compiled.paths = module.paths
  compiled._compile(result.outputFiles[0].text, compiled.filename)
  return compiled.exports
}

test('macOS 12 OCR language options hide Japanese and Korean', async () => {
  const settings = await loadOcrSettings()
  const values12 = settings.macOcrLanguageOptionsForVersion('12.7.6').map((option) => option.value)
  assert.equal(values12.includes('ja-JP'), false)
  assert.equal(values12.includes('ko-KR'), false)
  assert.equal(values12.includes('zh-Hans'), true)
  assert.equal(values12.includes('auto'), true)
})

test('macOS 13+ keeps the full OCR language list', async () => {
  const settings = await loadOcrSettings()
  for (const version of ['13.0', '14.5', '26.0']) {
    const values = settings.macOcrLanguageOptionsForVersion(version).map((option) => option.value)
    assert.equal(values.includes('ja-JP'), true)
    assert.equal(values.includes('ko-KR'), true)
  }
})

test('unsupported saved OCR languages normalize to auto', async () => {
  const settings = await loadOcrSettings()
  assert.equal(settings.normalizeMacOcrLanguage('ja-JP', '12.7.6'), 'auto')
  assert.equal(settings.normalizeMacOcrLanguage('ko-KR', '12.7.6'), 'auto')
  assert.equal(settings.normalizeMacOcrLanguage('zh-Hans', '12.7.6'), 'zh-Hans')
  assert.equal(settings.normalizeMacOcrLanguage('ja-JP', '13.0'), 'ja-JP')
})
