import type { MacOcrLanguage, OcrRecognitionMode } from '../../shared/ocr-settings'

// 跨版本语言列表：macOS 12（Revision 2）支持中英葡法意德西，
// macOS 13+（Revision 3）再增加日韩等。原生层会按系统能力过滤不支持的标识符。
const accurateOcrLanguages = [
  'en-US',
  'zh-Hans',
  'zh-Hant',
  'fr-FR',
  'it-IT',
  'de-DE',
  'es-ES',
  'pt-BR',
  'ja-JP',
  'ko-KR'
]
const fastOcrLanguages = ['en-US', 'fr-FR', 'de-DE']

export function macOcrLanguages(
  mode: OcrRecognitionMode,
  language: MacOcrLanguage = 'auto'
): string[] {
  if (language !== 'auto') return [language]
  return mode === 'fast' ? fastOcrLanguages : accurateOcrLanguages
}
