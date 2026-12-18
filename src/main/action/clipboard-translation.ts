import { recognizeMacText, recognizeWindowsText } from '@dictol/ocr-native'
import { clipboard, screen, type NativeImage, type Point } from 'electron'
import sharp from 'sharp'
import { windowsOcrLanguage, type OcrConfig } from '../../shared/ocr-settings'
import { TRANSLATION_MAX_TEXT_LENGTH } from '../../shared/translation'
import { getPlatformCapabilities } from '../../shared/platform-capabilities'
import type { AppRuntime } from '../app-runtime'
import { macOcrLanguages } from '../ocr/mac-ocr-languages'
import { OcrStatusWindow } from '../ocr/ocr-status-window'
import { screenshotTranslationText } from '../ocr/ocr-translation'

const IMAGE_READ_ERROR = '无法读取剪贴板图片'

/** Translates the first clipboard image, or the first nonblank text when there is no image. */
export class ClipboardTranslationAction {
  private readonly status = new OcrStatusWindow()
  private requestId = 0

  constructor(private readonly runtime: AppRuntime) {}

  dispose(): void {
    this.requestId++
    this.status.close()
  }

  async translateFromClipboard(): Promise<void> {
    const requestId = ++this.requestId
    this.status.close()
    const anchor = screen.getCursorScreenPoint()

    // Electron 43 没有异步 clipboard.read()：优先读取剪贴板图片，其次读取纯文本。
    let image: NativeImage
    let text: string
    try {
      image = clipboard.readImage()
      text = clipboard.readText().trim()
    } catch {
      this.showMessage(requestId, anchor, IMAGE_READ_ERROR)
      return
    }
    if (requestId !== this.requestId) return

    if (!image.isEmpty()) {
      const png = image.toPNG()
      if (png.length === 0) {
        this.showMessage(requestId, anchor, IMAGE_READ_ERROR)
        return
      }
      await this.translateImage(png, requestId, anchor)
      return
    }

    if (text) this.runtime.actions.translation.showSelection(text)
  }

  private async translateImage(png: Buffer, requestId: number, anchor: Point): Promise<void> {
    if (!getPlatformCapabilities(process.platform).ocr) {
      this.showMessage(requestId, anchor, '当前平台暂不支持图片 OCR 翻译。')
      return
    }
    let text: string
    try {
      text = await recognizeText(png, this.runtime.appConfig.load().ocr)
    } catch {
      if (requestId !== this.requestId) return
      // Native OCR also rejects on decode errors. Only decode again on failure to distinguish them.
      let message = '剪贴板图片识别失败'
      try {
        await sharp(png).stats()
      } catch {
        message = IMAGE_READ_ERROR
      }
      this.showMessage(requestId, anchor, message)
      return
    }
    if (requestId !== this.requestId) return
    if (!text) {
      this.status.showMessage(anchor, '没有识别到文字')
      return
    }
    this.runtime.actions.translation.showSelection(text)
  }

  private showMessage(requestId: number, anchor: Point, message: string): void {
    if (requestId === this.requestId) this.status.showMessage(anchor, message)
  }
}

async function recognizeText(png: Buffer, config: OcrConfig): Promise<string> {
  let result
  if ('recognitionMode' in config) {
    result = await recognizeMacText(
      png,
      macOcrLanguages(config.recognitionMode, config.language),
      config.recognitionMode
    )
  } else if ('language' in config) {
    result = await recognizeWindowsText(png, windowsOcrLanguage(config))
  } else {
    throw new Error('当前平台暂不支持图片 OCR。')
  }
  return screenshotTranslationText(result.observations).slice(0, TRANSLATION_MAX_TEXT_LENGTH)
}
