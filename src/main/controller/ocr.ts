import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isMacOcrConfig, isWindowsOcrConfig, type OcrConfig } from '../../shared/ocr-settings'
import { BaseController } from './base-controller'

export class OcrController extends BaseController {
  override mount(): void {
    ipcMain.handle('ocr:get-config', this.getConfig)
    ipcMain.handle('ocr:save-config', this.saveConfig)
  }

  private readonly getConfig = (event: IpcMainInvokeEvent): OcrConfig | null => {
    if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return null
    return this.runtime.appConfig.load().ocr
  }

  private readonly saveConfig = (event: IpcMainInvokeEvent, request: unknown): OcrConfig | null => {
    if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return null
    if (process.platform === 'linux') throw new Error('当前平台暂不支持 OCR 设置。')
    let ocr: OcrConfig
    if (process.platform === 'darwin') {
      if (!isMacOcrConfig(request)) throw new Error('OCR 设置格式无效。')
      ocr = {
        engine: request.engine,
        recognitionMode: request.recognitionMode,
        language: request.language
      }
    } else {
      if (!isWindowsOcrConfig(request)) throw new Error('OCR 设置格式无效。')
      ocr = {
        engine: request.engine,
        language: request.language,
        captureEngine: request.captureEngine
      }
    }
    const current = this.runtime.appConfig.load()
    this.runtime.appConfig.save({ ...current, ocr })
    return ocr
  }
}
