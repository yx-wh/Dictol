import type { OcrLookupMode } from '../app-runtime'
import { captureAccessibleText, NO_WORD_AT_POINT } from './accessibility'
import type { OcrCapture } from './ocr-capture-types'
import { windowsOcrLanguage, type OcrConfig } from '../../shared/ocr-settings'

export async function captureTextUnderCursor(
  mode: OcrLookupMode,
  onCaptureReady?: () => void,
  config?: OcrConfig,
  includeContext = mode === 'ai'
): Promise<OcrCapture | null> {
  // 调试 OCR 时跳过辅助功能路径，普通查词和 AI 查词共用这一入口。
  if (process.env.FORCE_OCR === undefined) {
    try {
      const accessible = await captureAccessibleText(mode, includeContext)
      if (accessible === NO_WORD_AT_POINT) return null
      if (accessible) {
        onCaptureReady?.()
        return accessible
      }
    } catch {
      // Fall back to OCR when the target application cannot expose accessible text.
    }
  }

  if (process.platform === 'darwin') {
    const { captureTextUnderCursor: captureMacText } = await import('./mac-ocr')
    const macConfig = config && 'recognitionMode' in config ? config : undefined
    return captureMacText(mode, onCaptureReady, macConfig?.recognitionMode, macConfig?.language)
  }
  if (process.platform === 'win32') {
    const { captureWindowsTextUnderCursor } = await import('./win-ocr')
    // WindowsOcrConfig 独有 captureEngine；macOS 配置也带 language，不能用 language 区分平台。
    const windowsConfig = config && 'captureEngine' in config ? config : undefined
    return captureWindowsTextUnderCursor(
      mode,
      onCaptureReady,
      windowsConfig && windowsOcrLanguage(windowsConfig),
      windowsConfig?.captureEngine
    )
  }
  return null
}
