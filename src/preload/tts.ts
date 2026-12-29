import { ipcRenderer } from 'electron'

import {
  TTS_MAX_TEXT_LENGTH,
  chooseVoice,
  voiceLanguage,
  type TtsConfig,
  type TtsPlayback,
  type TtsPlaybackConfig,
  type TtsStateListener,
  type TtsVoice
} from '../shared/tts'
const SYSTEM_AUTO_PRONOUNCE_DELAY_MS = 150

type TtsEngine = {
  speak: (text: string, config: TtsPlaybackConfig, onStateChange: TtsStateListener) => () => void
}

const systemEngine: TtsEngine = {
  speak(text, config, onStateChange) {
    if (process.platform === 'linux') {
      onStateChange('error', '当前平台暂不支持系统朗读，请选择在线语音服务。')
      return () => undefined
    }
    let canceled = false
    let stop: (() => void) | undefined
    const start = async (): Promise<void> => {
      const voices = await getSystemTtsVoices()
      if (canceled) return
      const specified = voices.find((v) => v.uri === config.systemVoiceUri)
      const languages =
        config.voiceMode === 'manual'
          ? [config.voiceLanguage || voiceLanguage(specified?.lang ?? '')]
          : config.languages
      const voice = config.preview
        ? specified
        : languages.map((code) => chooseVoice(voices, code, config)).find(Boolean)
      if (!voice) {
        if (config.preview) throw new Error('音色不可用，请刷新后重试。')
        ipcRenderer.send('tts:missing', languages[0] || null)
        onStateChange('aborted')
        return
      }
      if (!config.preview) ipcRenderer.send('tts:missing', null)
      if (voice.native) {
        const id = crypto.randomUUID()
        stop = () => ipcRenderer.send('tts:abort', id)
        const task = ipcRenderer.invoke('tts:native-speak', id, text, voice.uri)
        onStateChange('playing')
        await task
        if (!canceled) onStateChange('completed')
        return
      }
      const synthesis = window.speechSynthesis
      const selected = synthesis.getVoices().find((v) => v.voiceURI === voice.uri)
      if (!selected) throw new Error('音色已不可用。')
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.voice = selected
      utterance.lang = selected.lang
      utterance.onstart = () => onStateChange('playing')
      utterance.onend = () => onStateChange('completed')
      utterance.onerror = (event) => onStateChange('error', `本机朗读失败：${event.error}`)
      stop = () => {
        utterance.onstart = null
        utterance.onend = null
        utterance.onerror = null
        synthesis.cancel()
      }
      synthesis.speak(utterance)
    }
    void start().catch((error: unknown) => {
      if (!canceled)
        onStateChange('error', error instanceof Error ? error.message : '本机朗读失败。')
    })
    return () => {
      canceled = true
      stop?.()
    }
  }
}

export function previewVoice(uri: string, text: string, notify: TtsStateListener): () => void {
  return systemEngine.speak(
    text,
    {
      engine: 'system',
      voiceMode: 'manual',
      voiceLanguage: '',
      voicePreferences: {},
      systemVoiceUri: uri,
      languages: [],
      preview: true
    },
    notify
  )
}

const onlineEngine: TtsEngine = {
  speak(text, _config, onStateChange) {
    const requestId = crypto.randomUUID()
    let canceled = false
    let audio: HTMLAudioElement | undefined
    let objectUrl: string | undefined
    const cleanup = (): void => {
      if (audio) {
        audio.onplay = null
        audio.onended = null
        audio.onerror = null
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
    void ipcRenderer
      .invoke('tts:synthesize', requestId, text)
      .then((bytes: Uint8Array) => {
        if (canceled) return
        objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'audio/mpeg' }))
        audio = new Audio(objectUrl)
        audio.onplay = () => onStateChange('playing')
        audio.onended = () => {
          cleanup()
          onStateChange('completed')
        }
        audio.onerror = () => {
          cleanup()
          onStateChange('error', '无法播放语音服务返回的音频。')
        }
        void audio.play().catch((error: unknown) => {
          if (canceled) return
          cleanup()
          onStateChange('error', error instanceof Error ? error.message : '无法播放音频。')
        })
      })
      .catch((error: unknown) => {
        if (!canceled) onStateChange('error', error instanceof Error ? error.message : '朗读失败。')
      })
    return () => {
      canceled = true
      ipcRenderer.send('tts:abort', requestId)
      cleanup()
    }
  }
}

const engines: Record<TtsConfig['engine'], TtsEngine> = {
  system: systemEngine,
  'openai-compatible': onlineEngine,
  elevenlabs: onlineEngine,
  'azure-speech': onlineEngine,
  'fish-audio': onlineEngine
}

export function createTtsPlayback(): TtsPlayback {
  let active: { cancel: () => void } | null = null

  window.addEventListener('pagehide', () => active?.cancel())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') active?.cancel()
  })

  return {
    speak(text, onStateChange, options) {
      active?.cancel()
      const value = typeof text === 'string' ? text.trim() : ''
      if (!value || value.length > TTS_MAX_TEXT_LENGTH) {
        onStateChange('error', `朗读文本须为 1–${TTS_MAX_TEXT_LENGTH} 个字符。`)
        return
      }

      let finished = false
      let stopEngine: (() => void) | undefined
      const notify: TtsStateListener = (state, message) => {
        if (finished) return
        if (state === 'completed' || state === 'aborted' || state === 'error') {
          finished = true
          if (active?.cancel === cancel) active = null
        }
        onStateChange(state, message)
      }
      const cancel = (): void => {
        if (finished) return
        notify('aborted')
        stopEngine?.()
      }
      active = { cancel }
      notify('waiting')

      void ipcRenderer
        .invoke('tts:get-playback-config', value)
        .then(async (config: TtsPlaybackConfig | null) => {
          if (finished) return
          if (!config) throw new Error('无法读取朗读设置。')
          if (config.engine === 'system' && options?.trigger === 'auto') {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, SYSTEM_AUTO_PRONOUNCE_DELAY_MS)
              stopEngine = () => {
                clearTimeout(timer)
                resolve()
              }
            })
            if (finished) return
          }
          stopEngine = engines[config.engine].speak(value, config, notify)
          if (finished) stopEngine()
        })
        .catch((error: unknown) => {
          notify('error', error instanceof Error ? error.message : '朗读失败。')
        })
      return cancel
    },
    stop() {
      active?.cancel()
    }
  }
}

export async function getSystemTtsVoices(refresh = false): Promise<TtsVoice[]> {
  if (process.platform === 'linux') return []
  if (process.platform === 'darwin') {
    const native = await ipcRenderer.invoke('tts:voices', refresh)
    if (native) return native
  }
  if (!('speechSynthesis' in window)) return []
  const synthesis = window.speechSynthesis
  if (!synthesis.getVoices().length) {
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        if (!synthesis.getVoices().length) return
        clearTimeout(timer)
        synthesis.removeEventListener('voiceschanged', finish)
        resolve()
      }
      const timer = setTimeout(() => {
        synthesis.removeEventListener('voiceschanged', finish)
        resolve()
      }, 3000)
      synthesis.addEventListener('voiceschanged', finish)
    })
  }
  return synthesis.getVoices().map((voice) => ({
    uri: voice.voiceURI,
    name: voice.name,
    lang: voice.lang,
    isDefault: voice.default
  }))
}

export function onSystemTtsVoicesChanged(callback: () => void): () => void {
  if (!('speechSynthesis' in window)) return () => {}
  window.speechSynthesis.addEventListener('voiceschanged', callback)
  return () => window.speechSynthesis.removeEventListener('voiceschanged', callback)
}
