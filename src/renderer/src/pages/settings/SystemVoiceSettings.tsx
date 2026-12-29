import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, CircleAlert, ExternalLink, Play, Square } from 'lucide-react'
import { SettingsList, SettingsRow } from '@/components/settings/SettingsSection'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useSystemTtsVoices } from '@/hooks/use-tts-config'
import { TRANSLATION_LANGUAGES, TRANSLATION_LANGUAGE_NAMES } from '../../../../shared/translation'
import { chooseVoice, voiceLanguage, type TtsConfig, type TtsVoice } from '../../../../shared/tts'

const samples: Record<string, string> = {
  zh: '你好，今天天气真好。',
  en: "Hello! It's a beautiful day today.",
  ja: 'こんにちは。今日はいい天気ですね。',
  ko: '안녕하세요. 오늘 날씨가 좋네요.',
  fr: 'Bonjour, il fait beau aujourd’hui.',
  de: 'Hallo, heute ist ein schöner Tag.',
  ru: 'Здравствуйте! Сегодня прекрасная погода.',
  es: 'Hola, hoy hace buen tiempo.',
  pt: 'Olá, hoje está um dia bonito.',
  it: 'Buongiorno, oggi è una bella giornata.',
  ar: 'مرحباً، الطقس جميل اليوم.',
  hi: 'नमस्ते, आज मौसम अच्छा है।'
}
const names = new Intl.DisplayNames(['zh-CN'], { type: 'language' })
const localNames: Record<string, string> = TRANSLATION_LANGUAGE_NAMES
function label(code: string): string {
  try {
    return localNames[code] ?? names.of(code) ?? code
  } catch {
    return code
  }
}
function voiceLabel(v: TtsVoice): string {
  const quality = v.novelty
    ? '特殊音效'
    : v.quality === 3
      ? '高音质'
      : v.quality === 2
        ? '优化音质'
        : v.quality === 1
          ? '普通音质'
          : ''
  return [v.name.replace(/\s*\((Enhanced|Premium|高音质|优化音质)\)$/i, ''), quality, v.lang]
    .filter(Boolean)
    .join(' · ')
}
const selectClass =
  'h-9 w-56 max-w-[50vw] rounded-md border border-input bg-background px-3 text-sm'

type Props = { config: TtsConfig; disabled: boolean; save: (value: TtsConfig) => void }
export function SystemVoiceSettings({ config, disabled, save }: Props): React.JSX.Element {
  const query = useSystemTtsVoices()
  const voices = query.data ?? []
  const manual = config.voiceMode === 'manual'
  const [open, setOpen] = useState('')
  const [playing, setPlaying] = useState<TtsVoice | null>(null)
  const [error, setError] = useState('')
  const previous = useQuery({
    queryKey: ['tts', 'missing'],
    queryFn: () => window.dictol.tts.lastMissing(),
    refetchOnMount: 'always'
  })
  const manage = useMutation({ mutationFn: () => window.dictol.tts.openVoiceSettings() })
  const mac = window.dictol.platform === 'darwin'
  const help =
    window.dictol.platform === 'linux' ? (
      '当前平台暂不支持系统朗读，请选择其他语音服务。'
    ) : mac ? (
      <>
        在「辅助功能 → 阅读与朗读 → 系统声音」中选择语言，可点击右侧叹号
        <CircleAlert aria-hidden="true" className="mx-0.5 inline size-3.5 align-text-bottom" />
        下载。可优先试听优化音质或高音质。
      </>
    ) : (
      '在 Windows「设置 → 时间和语言 → 语音」中添加语音包，或选择其他语音服务。'
    )
  const legacy = voices.find((v) => v.uri === config.systemVoiceUri)
  const languages = [
    ...new Set(
      [
        ...TRANSLATION_LANGUAGES,
        ...voices.map((v) => voiceLanguage(v.lang)),
        config.voiceLanguage
      ].filter(Boolean)
    )
  ]
  const language =
    config.voiceLanguage ||
    voiceLanguage(legacy?.lang ?? voices.find((v) => !v.novelty)?.lang ?? TRANSLATION_LANGUAGES[0])
  const missing = previous.data
  useEffect(() => {
    if (!playing) return
    const code = voiceLanguage(playing.lang)
    let sample = samples[code]
    if (!sample) {
      try {
        sample =
          new Intl.DisplayNames([playing.lang.replaceAll('_', '-')], { type: 'language' }).of(
            code
          ) ?? playing.name
      } catch {
        sample = playing.name
      }
    }
    return window.dictol.tts.previewVoice(playing.uri, sample, (state, message) => {
      if (state === 'error') setError(message ?? '试听失败，请重试。')
      if (['completed', 'aborted', 'error'].includes(state)) setPlaying(null)
    })
  }, [playing])
  function stop(): void {
    setPlaying(null)
    setError('')
  }
  function preview(v: TtsVoice): React.JSX.Element {
    const active = playing?.uri === v.uri
    const title = (active ? '停止' : '试听') + voiceLabel(v)
    return (
      <Button
        size="icon"
        variant="ghost"
        className="size-8 shrink-0"
        title={title}
        aria-label={title}
        onClick={() => {
          setError('')
          setPlaying(active ? null : v)
        }}
      >
        {active ? <Square className="size-3 fill-current" /> : <Play className="size-3.5" />}
      </Button>
    )
  }
  function install(text: string): React.JSX.Element {
    return (
      <Button variant="ghost" size="sm" onClick={() => manage.mutate()}>
        {text}
        <ExternalLink className="size-3" />
      </Button>
    )
  }
  function row(code: string): React.JSX.Element {
    const available = voices
      .filter((v) => voiceLanguage(v.lang) === code)
      .sort(
        (a, b) => Number(!!a.novelty) - Number(!!b.novelty) || (b.quality ?? 0) - (a.quality ?? 0)
      )
    const current = chooseVoice(available, code, config)
    const saved = manual
      ? config.systemVoiceUri
      : (config.voicePreferences[code] ??
        (!config.voiceLanguage && legacy && voiceLanguage(legacy.lang) === code
          ? legacy.uri
          : null))
    const title = label(code)
    function select(uri: string | null): void {
      stop()
      setOpen('')
      if (manual) {
        save({ ...config, voiceLanguage: code, systemVoiceUri: uri })
        return
      }
      const voicePreferences = { ...config.voicePreferences }
      if (uri) voicePreferences[code] = uri
      else delete voicePreferences[code]
      save({
        ...config,
        voicePreferences,
        systemVoiceUri: config.voiceLanguage ? config.systemVoiceUri : null
      })
    }
    return (
      <SettingsRow
        key={code}
        label={manual ? '朗读音色' : title}
        description={
          saved && current && saved !== current.uri ? '原音色不可用，暂用同语言音色' : undefined
        }
      >
        <div className="flex items-center gap-1">
          {!available.length ? (
            <>
              <span className="text-xs text-muted-foreground">缺少{title}音色</span>
              {install('前往安装')}
            </>
          ) : (
            <>
              <Popover
                open={open === code}
                onOpenChange={(value) => {
                  stop()
                  setOpen(value ? code : '')
                }}
              >
                <PopoverTrigger asChild>
                  <Button
                    disabled={disabled}
                    variant="outline"
                    aria-label={`${title}音色`}
                    className="w-56 max-w-[45vw] justify-between"
                  >
                    <span className="truncate">{current ? voiceLabel(current) : '选择音色'}</span>
                    <ChevronDown />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="w-80 max-h-[min(360px,var(--radix-popover-content-available-height))] overflow-y-auto p-1"
                >
                  {!manual && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() => select(null)}
                    >
                      自动推荐{!saved && <Check />}
                    </Button>
                  )}
                  {available.map((v) => (
                    <div key={v.uri} className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        disabled={disabled}
                        size="sm"
                        className="min-w-0 flex-1 justify-start"
                        title={voiceLabel(v)}
                        onClick={() => select(v.uri)}
                      >
                        <span className="truncate">{voiceLabel(v)}</span>
                        {v.uri === current?.uri && <Check />}
                      </Button>
                      {preview(v)}
                    </div>
                  ))}
                  {error && (
                    <p role="alert" className="p-2 text-xs text-destructive">
                      {error}
                    </p>
                  )}
                </PopoverContent>
              </Popover>
              {current && preview(current)}
            </>
          )}
        </div>
      </SettingsRow>
    )
  }
  function setManual(code: string): void {
    stop()
    const voice =
      chooseVoice(voices, code, { ...config, voiceMode: 'manual' }) ??
      voices.find((v) => voiceLanguage(v.lang) === code)
    save({
      ...config,
      voiceMode: 'manual',
      voiceLanguage: code,
      systemVoiceUri: voice?.uri ?? null
    })
  }
  return (
    <>
      {missing && !voices.some((v) => voiceLanguage(v.lang) === missing) && query.isSuccess && (
        <p className="mb-2 text-sm" role="status">
          最近一次朗读缺少{label(missing)}音色。{install('前往安装')}
        </p>
      )}
      <SettingsList>
        <SettingsRow
          label="朗读模式"
          description={
            manual
              ? '所有文本使用指定音色'
              : '自动匹配以下 12 种语言，语种不明时参考翻译的默认语言和第二语言。其他语言请手动指定。'
          }
        >
          <select
            aria-label="朗读模式"
            className={selectClass}
            value={config.voiceMode}
            disabled={disabled || query.isPending}
            onChange={(e) => {
              stop()
              if (e.target.value === 'manual') setManual(language)
              else save({ ...config, voiceMode: 'auto' })
            }}
          >
            <option value="auto">自动识别</option>
            <option value="manual">手动指定</option>
          </select>
        </SettingsRow>
        {manual && (
          <SettingsRow label="朗读语言">
            <select
              className={selectClass}
              aria-label="朗读语言"
              value={language}
              disabled={disabled}
              onChange={(e) => setManual(e.target.value)}
            >
              {languages.map((code) => (
                <option key={code} value={code}>
                  {label(code)}
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
        {query.isSuccess && (manual ? row(language) : TRANSLATION_LANGUAGES.map(row))}
        <SettingsRow label="系统音色" description={help}>
          {install('管理音色')}
        </SettingsRow>
      </SettingsList>
      {query.isPending && <p className="text-sm">正在读取系统音色…</p>}
      <p className="text-sm text-destructive" role="alert">
        {query.error?.message ?? manage.error?.message ?? error}
      </p>
    </>
  )
}
