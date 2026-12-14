export const TTS_MAX_TEXT_LENGTH = 800

export type TtsEngineId =
  'system' | 'openai-compatible' | 'elevenlabs' | 'azure-speech' | 'fish-audio'
export type OnlineTtsEngineId = Exclude<TtsEngineId, 'system'>

export type TtsPlaybackConfig = Pick<
  TtsConfig,
  'engine' | 'systemVoiceUri' | 'voiceMode' | 'voiceLanguage' | 'voicePreferences'
> & {
  languages: string[]
  preview?: boolean
}

export type TtsConfig = {
  engine: TtsEngineId
  autoPronounceOnLookup: boolean
  systemVoiceUri: string | null
  voiceMode: 'auto' | 'manual'
  voiceLanguage: string
  voicePreferences: Record<string, string>
  openai: { baseUrl: string; model: string; voice: string }
  elevenlabs: { model: string; voiceId: string }
  azure: { region: string; voice: string }
  fish: { model: string; voiceId: string }
}

export type TtsCredentialsStatus = Record<OnlineTtsEngineId, boolean>
export type TtsSaveSettingsRequest = {
  config: TtsConfig
  apiKey?: { provider: OnlineTtsEngineId; value: string }
}

export type TtsVoice = {
  uri: string
  name: string
  lang: string
  isDefault: boolean
  quality?: number
  novelty?: boolean
  native?: boolean
}

export function voiceLanguage(lang: string): string {
  return lang.toLowerCase().split(/[-_]/)[0]
}

export function chooseVoice(
  voices: TtsVoice[],
  language: string,
  config: Pick<TtsConfig, 'voiceMode' | 'systemVoiceUri' | 'voicePreferences' | 'voiceLanguage'>
): TtsVoice | undefined {
  const available = voices.filter((v) => voiceLanguage(v.lang) === language)
  const saved =
    config.voiceMode === 'manual'
      ? config.systemVoiceUri
      : (config.voicePreferences?.[language] ??
        (config.voiceLanguage ? null : config.systemVoiceUri))
  const selected = available.find((v) => v.uri === saved)
  if (selected) return selected
  const normal = available.filter((v) => !v.novelty)
  const score = (v: TtsVoice): number =>
    (v.quality ?? 1) * 10 + (v.isDefault ? 2 : 0) + (/^zh[-_](CN|Hans)\b/i.test(v.lang) ? 4 : 0)
  return normal.sort((a, b) => score(b) - score(a))[0]
}

export type TtsState = 'waiting' | 'playing' | 'completed' | 'aborted' | 'error'

export type TtsStateListener = (state: TtsState, message?: string) => void

export type TtsPlaybackOptions = {
  trigger?: 'manual' | 'auto'
}

export type TtsPlayback = {
  speak: (
    text: string,
    onStateChange: TtsStateListener,
    options?: TtsPlaybackOptions
  ) => (() => void) | undefined
  stop: () => void
}
