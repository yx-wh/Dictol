import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { helperPath, isSystemTranslationAvailable } from '../translation/system'
import { TRANSLATION_LANGUAGES } from '../../shared/translation'
import { ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  TTS_MAX_TEXT_LENGTH,
  type OnlineTtsEngineId,
  type TtsConfig,
  type TtsPlaybackConfig,
  type TtsSaveSettingsRequest
} from '../../shared/tts'
import { matchTtsLanguage } from '../translation/language'
import { TtsService } from '../tts-service'
import { BaseController } from './base-controller'

export class TtsController extends BaseController {
  private readonly service = new TtsService()
  private readonly pending = new Map<string, AbortController>()

  private voices?: { expires: number; list: unknown[] }
  private missingLanguage: string | null = null
  override mount(): void {
    ipcMain.handle('tts:voices', async (event, refresh) => {
      if (!this.acceptsReader(event.sender) || !isSystemTranslationAvailable()) return null
      if (!refresh && this.voices && this.voices.expires > Date.now()) return this.voices.list
      const { stdout } = await promisify(execFile)(helperPath(), ['--voices'], { timeout: 10000 })
      const voices = JSON.parse(stdout)
      if (!Array.isArray(voices)) throw new Error('无法读取系统音色。')
      this.voices = { expires: Date.now() + 60000, list: voices }
      return voices
    })
    ipcMain.handle('tts:native-speak', this.nativeSpeak)
    ipcMain.on('tts:missing', (event, language) => {
      if (
        this.acceptsReader(event.sender) &&
        (language === null || (typeof language === 'string' && language.length <= 50))
      )
        this.missingLanguage = language
    })
    ipcMain.handle('tts:last-missing', (event) =>
      this.runtime.mainWindow?.webContents.id === event.sender.id ? this.missingLanguage : null
    )
    ipcMain.handle('tts:settings', async (event) => {
      if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return
      if (process.platform === 'win32') return shell.openExternal('ms-settings:speech')
      if (process.platform === 'darwin') {
        await shell
          .openExternal(
            'x-apple.systempreferences:com.apple.preference.universalaccess?SpokenContent'
          )
          .catch(() =>
            shell.openExternal('x-apple.systempreferences:com.apple.preference.universalaccess')
          )
      }
    })
    ipcMain.handle('tts:get-config', this.getConfig)
    ipcMain.handle('tts:get-playback-config', this.getPlaybackConfig)
    ipcMain.handle('tts:get-credentials-status', this.getCredentialsStatus)
    ipcMain.handle('tts:save-config', this.saveConfig)
    ipcMain.handle('tts:save-settings', this.saveSettings)
    ipcMain.handle('tts:synthesize', this.synthesize)
    ipcMain.on('tts:abort', this.abort)
  }

  private readonly getConfig = (event: IpcMainInvokeEvent): TtsConfig | null =>
    this.acceptsReader(event.sender) ? this.runtime.appConfig.load().tts : null

  private readonly getPlaybackConfig = (
    event: IpcMainInvokeEvent,
    text: unknown
  ): TtsPlaybackConfig | null => {
    if (!this.acceptsReader(event.sender)) return null
    const value = readTtsText(text)
    const { tts, translation } = this.runtime.appConfig.load()
    const preferences = [translation.targetLanguage, translation.secondaryTargetLanguage]
    return {
      engine: tts.engine,
      systemVoiceUri: tts.systemVoiceUri,
      voiceMode: tts.voiceMode,
      voiceLanguage: tts.voiceLanguage,
      voicePreferences: tts.voicePreferences,
      languages:
        tts.engine === 'system' && tts.voiceMode !== 'manual'
          ? matchTtsLanguage(value, preferences)
          : []
    }
  }

  private readonly nativeSpeak = async (
    event: IpcMainInvokeEvent,
    id: unknown,
    text: unknown,
    uri: unknown
  ): Promise<void> => {
    if (!this.acceptsReader(event.sender) || !isSystemTranslationAvailable())
      throw new Error('本机朗读不可用。')
    const value = readTtsText(text)
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 100 ||
      typeof uri !== 'string' ||
      !uri ||
      uri.length > 500
    )
      throw new Error('朗读请求无效。')
    const key = `${event.sender.id}:${id}`
    if (this.pending.has(key)) throw new Error('朗读请求重复。')
    const controller = new AbortController()
    const cancel = (): void => controller.abort()
    this.pending.set(key, controller)
    event.sender.once('destroyed', cancel)
    try {
      const task = promisify(execFile)(helperPath(), ['--speak'], {
        signal: controller.signal,
        timeout: 180000
      })
      task.child.stdin?.on('error', cancel).end(JSON.stringify({ text: value, uri }))
      await task
    } catch {
      throw new Error('系统朗读失败，请检查音色是否可用。')
    } finally {
      event.sender.removeListener('destroyed', cancel)
      this.pending.delete(key)
    }
  }

  private readonly getCredentialsStatus = (
    event: IpcMainInvokeEvent
  ): Record<OnlineTtsEngineId, boolean> | null => {
    if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return null
    const store = this.service.getCredentials()
    return {
      'openai-compatible': Boolean(store.get('openai-compatible')),
      elevenlabs: Boolean(store.get('elevenlabs')),
      'azure-speech': Boolean(store.get('azure-speech')),
      'fish-audio': Boolean(store.get('fish-audio'))
    }
  }

  private readonly saveConfig = (event: IpcMainInvokeEvent, request: unknown): TtsConfig | null => {
    if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return null
    if (!isTtsConfig(request)) throw new Error('朗读设置格式无效。')
    const current = this.runtime.appConfig.load()
    this.runtime.appConfig.save({ ...current, tts: request })
    return this.runtime.appConfig.load().tts
  }

  private readonly saveSettings = (
    event: IpcMainInvokeEvent,
    request: unknown
  ): TtsConfig | null => {
    if (this.runtime.mainWindow?.webContents.id !== event.sender.id) return null
    if (!request || typeof request !== 'object' || !('config' in request))
      throw new Error('朗读设置格式无效。')
    const value = request as TtsSaveSettingsRequest
    if (!isTtsConfig(value.config)) throw new Error('朗读设置格式无效。')
    if (value.apiKey) {
      if (
        !isOnlineEngine(value.apiKey.provider) ||
        value.apiKey.provider !== value.config.engine ||
        typeof value.apiKey.value !== 'string' ||
        value.apiKey.value.length > 1000
      ) {
        throw new Error('API Key 格式无效。')
      }
      if (value.apiKey.value.trim())
        this.service.getCredentials().save(value.apiKey.provider, value.apiKey.value)
    }
    return this.saveConfig(event, value.config)
  }

  private readonly synthesize = async (
    event: IpcMainInvokeEvent,
    requestId: unknown,
    text: unknown
  ): Promise<Uint8Array> => {
    if (!this.acceptsReader(event.sender)) throw new Error('无权访问朗读服务。')
    if (typeof requestId !== 'string' || !requestId || requestId.length > 100)
      throw new Error('朗读请求无效。')
    const value = readTtsText(text)
    const key = `${event.sender.id}:${requestId}`
    if (this.pending.has(key)) throw new Error('朗读请求重复。')
    const controller = new AbortController()
    this.pending.set(key, controller)
    try {
      return await this.service.synthesize(
        value,
        this.runtime.appConfig.load().tts,
        controller.signal
      )
    } finally {
      this.pending.delete(key)
    }
  }

  private readonly abort = (event: Electron.IpcMainEvent, requestId: unknown): void => {
    if (typeof requestId === 'string') this.pending.get(`${event.sender.id}:${requestId}`)?.abort()
  }

  private acceptsReader(sender: WebContents): boolean {
    const id = sender.id
    const windows = this.runtime.windowManager
    return Boolean(
      this.runtime.mainWindow?.webContents.id === id ||
      windows.dictionaryView?.acceptsSender(id) ||
      windows.aggregateDictionaryView?.acceptsSender(id) ||
      windows.selectionTranslationWindow?.webContents.id === id ||
      windows.selectionExplanationWindow?.webContents.id === id ||
      windows.selectionExplanationView?.acceptsSender(id)
    )
  }
}

function readTtsText(text: unknown): string {
  const value = typeof text === 'string' ? text.trim() : ''
  if (!value || value.length > TTS_MAX_TEXT_LENGTH)
    throw new Error(`朗读文本须为 1–${TTS_MAX_TEXT_LENGTH} 个字符。`)
  return value
}

function isOnlineEngine(value: unknown): value is OnlineTtsEngineId {
  return (
    value === 'openai-compatible' ||
    value === 'elevenlabs' ||
    value === 'azure-speech' ||
    value === 'fish-audio'
  )
}

function isTtsConfig(value: unknown): value is TtsConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as Partial<TtsConfig>
  const validString = (item: unknown, max: number): item is string =>
    typeof item === 'string' && item.length <= max
  return (
    (config.engine === 'system' || isOnlineEngine(config.engine)) &&
    typeof config.autoPronounceOnLookup === 'boolean' &&
    (config.systemVoiceUri === null || validString(config.systemVoiceUri, 500)) &&
    (config.voiceMode === 'auto' || config.voiceMode === 'manual') &&
    validString(config.voiceLanguage, 50) &&
    !!config.voicePreferences &&
    typeof config.voicePreferences === 'object' &&
    !Array.isArray(config.voicePreferences) &&
    Object.entries(config.voicePreferences).every(
      ([code, uri]) => TRANSLATION_LANGUAGES.some((lang) => lang === code) && validString(uri, 500)
    ) &&
    !!config.openai &&
    validString(config.openai.baseUrl, 500) &&
    validString(config.openai.model, 200) &&
    validString(config.openai.voice, 200) &&
    !!config.elevenlabs &&
    validString(config.elevenlabs.model, 200) &&
    validString(config.elevenlabs.voiceId, 200) &&
    !!config.azure &&
    validString(config.azure.region, 100) &&
    validString(config.azure.voice, 200) &&
    !!config.fish &&
    validString(config.fish.model, 200) &&
    validString(config.fish.voiceId, 200)
  )
}
