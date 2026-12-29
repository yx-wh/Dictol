const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')
const capabilitiesCode = esbuild.buildSync({
  entryPoints: [path.join(root, 'src/shared/platform-capabilities.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false
}).outputFiles[0].text
const capabilitiesModule = new Module(path.join(root, 'src/shared/platform-capabilities.ts'))
capabilitiesModule._compile(
  capabilitiesCode,
  path.join(root, 'src/shared/platform-capabilities.ts')
)
const { getPlatformCapabilities } = capabilitiesModule.exports

test('platform capabilities disable macOS/Windows-only features on Linux', () => {
  assert.deepEqual(getPlatformCapabilities('linux'), {
    systemTts: false,
    systemTranslation: false,
    ocr: false,
    screenshotOcr: false,
    editableReplacement: false,
    doubleCopy: false,
    accessibilityContext: false
  })
  assert.deepEqual(getPlatformCapabilities('darwin'), {
    systemTts: true,
    systemTranslation: true,
    ocr: true,
    screenshotOcr: true,
    editableReplacement: true,
    doubleCopy: true,
    accessibilityContext: true
  })
  assert.equal(getPlatformCapabilities('win32').systemTranslation, false)
  assert.equal(getPlatformCapabilities('win32').ocr, true)
})

test('native accessibility and OCR loaders return graceful Linux fallbacks', async () => {
  if (process.platform !== 'linux') return
  const accessibility = require('../../native/accessibility')
  assert.deepEqual(await accessibility.readAccessibleSelection(), {
    failure: 'unsupported-platform'
  })
  assert.deepEqual(await accessibility.readAccessibleText(0, 0), {
    failure: 'unsupported-platform'
  })
  assert.deepEqual(await accessibility.captureEditableSelection(), {
    failure: 'unsupported-platform'
  })
  assert.deepEqual(await accessibility.replaceEditableSelection('session', 'text'), {
    status: 'rejected',
    failure: 'unsupported-platform'
  })
  assert.equal(
    accessibility.startDoubleCopyMonitor(() => {}),
    false
  )
  assert.equal(accessibility.getCopyState(), null)
  assert.doesNotThrow(() => accessibility.stopDoubleCopyMonitor())
  await accessibility.releaseEditableSelection('session')

  const ocr = require('../../native/ocr')
  assert.deepEqual(await ocr.listShareableDisplays(), [])
  assert.equal(ocr.getPermissionStatus(), 'not-required')
  await assert.rejects(() => ocr.captureDisplay('1'), /暂不支持/)
  await assert.rejects(() => ocr.recognizeWindowsText(Buffer.alloc(0)), /暂不支持/)
  assert.equal(ocr.chineseWordRange('text', 0), null)
  assert.doesNotThrow(() => ocr.cancelScreenshotRegion())
})
