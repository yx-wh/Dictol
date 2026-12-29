export type PlatformCapabilities = {
  systemTts: boolean
  systemTranslation: boolean
  ocr: boolean
  screenshotOcr: boolean
  editableReplacement: boolean
  doubleCopy: boolean
  accessibilityContext: boolean
}

export function getPlatformCapabilities(platform: NodeJS.Platform): PlatformCapabilities {
  const macOrWindows = platform === 'darwin' || platform === 'win32'
  return {
    systemTts: macOrWindows,
    systemTranslation: platform === 'darwin',
    ocr: macOrWindows,
    screenshotOcr: macOrWindows,
    editableReplacement: macOrWindows,
    doubleCopy: macOrWindows,
    accessibilityContext: macOrWindows
  }
}
