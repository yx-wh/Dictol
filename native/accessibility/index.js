const fs = require('node:fs')
const path = require('node:path')

const addonPath = path.join(
  __dirname,
  'prebuilds',
  `${process.platform}-${process.arch}`,
  'accessibility.node'
)

let addon
if (fs.existsSync(addonPath)) {
  addon = require(addonPath)
  const requiredExports = [
    'readAccessibleText',
    'readAccessibleSelection',
    'captureEditableSelection',
    'replaceEditableSelection',
    'releaseEditableSelection',
    'startDoubleCopyMonitor',
    'stopDoubleCopyMonitor',
    'getCopyState'
  ]
  for (const name of requiredExports) {
    if (typeof addon[name] !== 'function') {
      throw new Error(`Accessibility addon is missing export "${name}": ${addonPath}`)
    }
  }
} else {
  const unsupportedLookup = async () => ({ failure: 'unsupported-platform' })
  addon = {
    readAccessibleText: unsupportedLookup,
    readAccessibleSelection: unsupportedLookup,
    captureEditableSelection: unsupportedLookup,
    replaceEditableSelection: async () => ({
      status: 'rejected',
      failure: 'unsupported-platform'
    }),
    releaseEditableSelection: async () => undefined,
    startDoubleCopyMonitor: () => false,
    stopDoubleCopyMonitor: () => undefined,
    getCopyState: () => null
  }
}

module.exports = {
  readAccessibleText: addon.readAccessibleText,
  readAccessibleSelection: addon.readAccessibleSelection,
  captureEditableSelection: addon.captureEditableSelection,
  replaceEditableSelection: addon.replaceEditableSelection,
  releaseEditableSelection: addon.releaseEditableSelection,
  startDoubleCopyMonitor: addon.startDoubleCopyMonitor,
  stopDoubleCopyMonitor: addon.stopDoubleCopyMonitor,
  getCopyState: addon.getCopyState
}
