export const OCR_ENGINE_OPTIONS = [{ value: 'system', label: '系统内置' }] as const

export const CAPTURE_ENGINE_OPTIONS = [
  { value: 'gdi', label: 'GDI' },
  { value: 'wgc', label: 'WGC' }
] as const

export type CaptureEngine = (typeof CAPTURE_ENGINE_OPTIONS)[number]['value']

export const OCR_LANGUAGE_OPTIONS = [
  { value: 'system', label: '跟随系统' },
  { value: 'zh-CN', label: '中文（简体）' },
  { value: 'en-US', label: '英语' },
  { value: 'ja-JP', label: '日语' },
  { value: 'ko-KR', label: '韩语' },
  { value: 'fr-FR', label: '法语' },
  { value: 'de-DE', label: '德语' }
] as const

export type OcrLanguage = (typeof OCR_LANGUAGE_OPTIONS)[number]['value']
export type OcrEngine = (typeof OCR_ENGINE_OPTIONS)[number]['value']

export const OCR_RECOGNITION_MODE_OPTIONS = [
  { value: 'fast', label: '快速', description: '识别更快，不支持中文、日文和韩文' },
  { value: 'accurate', label: '精确', description: '识别能力更强，但速度较慢' }
] as const

export type OcrRecognitionMode = (typeof OCR_RECOGNITION_MODE_OPTIONS)[number]['value']

// macOS Vision 的识别语言。auto 使用跨版本语言列表，运行时再按系统能力过滤。
export const MAC_OCR_LANGUAGE_OPTIONS = [
  { value: 'auto', label: '自动（多语言）' },
  { value: 'zh-Hans', label: '中文（简体）' },
  { value: 'zh-Hant', label: '中文（繁体）' },
  { value: 'en-US', label: '英语' },
  { value: 'ja-JP', label: '日语' },
  { value: 'ko-KR', label: '韩语' },
  { value: 'fr-FR', label: '法语' },
  { value: 'de-DE', label: '德语' },
  { value: 'it-IT', label: '意大利语' },
  { value: 'es-ES', label: '西班牙语' },
  { value: 'pt-BR', label: '葡萄牙语' }
] as const

export type MacOcrLanguage = (typeof MAC_OCR_LANGUAGE_OPTIONS)[number]['value']

// macOS 12 的 Vision Revision 2 不支持日语和韩语，需要 macOS 13 的 Revision 3。
const MAC_OCR_LANGUAGES_SINCE_13: ReadonlySet<string> = new Set(['ja-JP', 'ko-KR'])

export function macOcrLanguageOptionsForVersion(
  systemVersion: string
): readonly (typeof MAC_OCR_LANGUAGE_OPTIONS)[number][] {
  const major = Number.parseInt(systemVersion, 10)
  if (Number.isFinite(major) && major < 13) {
    return MAC_OCR_LANGUAGE_OPTIONS.filter(
      (option) => !MAC_OCR_LANGUAGES_SINCE_13.has(option.value)
    )
  }
  return MAC_OCR_LANGUAGE_OPTIONS
}

export function normalizeMacOcrLanguage(
  language: MacOcrLanguage,
  systemVersion: string
): MacOcrLanguage {
  return macOcrLanguageOptionsForVersion(systemVersion).some((option) => option.value === language)
    ? language
    : 'auto'
}

export type MacOcrConfig = {
  engine: OcrEngine
  recognitionMode: OcrRecognitionMode
  language: MacOcrLanguage
}
export type WindowsOcrConfig = {
  engine: OcrEngine
  language: OcrLanguage
  captureEngine: CaptureEngine
}
export type LinuxOcrConfig = { engine: OcrEngine }
export type OcrConfig = MacOcrConfig | WindowsOcrConfig | LinuxOcrConfig

export function isOcrRecognitionMode(value: unknown): value is OcrRecognitionMode {
  return OCR_RECOGNITION_MODE_OPTIONS.some((option) => option.value === value)
}

function hasOcrEngine(value: unknown): value is { engine: OcrEngine } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'engine' in value &&
    OCR_ENGINE_OPTIONS.some((option) => option.value === value.engine)
  )
}

export function isMacOcrLanguage(value: unknown): value is MacOcrLanguage {
  return MAC_OCR_LANGUAGE_OPTIONS.some((option) => option.value === value)
}

export function isMacOcrConfig(value: unknown): value is MacOcrConfig {
  return (
    hasOcrEngine(value) &&
    'recognitionMode' in value &&
    isOcrRecognitionMode(value.recognitionMode) &&
    'language' in value &&
    isMacOcrLanguage(value.language)
  )
}

export function isWindowsOcrConfig(value: unknown): value is WindowsOcrConfig {
  return (
    hasOcrEngine(value) &&
    'language' in value &&
    OCR_LANGUAGE_OPTIONS.some((option) => option.value === value.language) &&
    'captureEngine' in value &&
    CAPTURE_ENGINE_OPTIONS.some((option) => option.value === value.captureEngine)
  )
}

export function windowsOcrLanguage(config: WindowsOcrConfig): string | undefined {
  return config.language === 'system' ? undefined : config.language
}
