/**
 * 词典内置音源（`sound://`、`snd://`、`audio://`）的点击兜底播放。
 *
 * 放在 preload 而不是注入页面的脚本里：preload 一定会在页面脚本之前运行，即使词条文档里的
 * 注入脚本加载失败也能拦住点击，避免链接真的去导航（导航会打开一个空白页），
 * 并且能覆盖单词典与聚合两种文档。
 */

const AUDIO_SCHEME_PATTERN = /^(?:sound|snd|audio):\/\//i
// 与主进程 resource-protocol.ts getMimeType 的音频类型保持一致。
const AUDIO_FILE_PATTERN =
  /\.(?:mp3|wav|ogg|oga|opus|webm|weba|flac|aac|mp4|m4a|m4b|m4r|spx)(?:[?#]|$)/i

const audio = new Audio()
let toastElement: HTMLElement | null = null
let toastTimer: number | null = null
// 快速连点时，只关心最后一次播放的结果。
let playToken = 0

const showMessage = (message: string): void => {
  if (!toastElement) {
    toastElement = document.createElement('div')
    toastElement.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:24px',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'max-width:80%',
      'padding:8px 12px',
      'border-radius:8px',
      'background:rgba(32,32,32,.92)',
      'color:#fff',
      "font:13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      'box-shadow:0 4px 14px rgba(0,0,0,.24)',
      'pointer-events:none',
      'opacity:0',
      'transition:opacity .15s ease'
    ].join(';')
  }
  if (!toastElement.isConnected) document.documentElement.append(toastElement)
  toastElement.textContent = message
  toastElement.style.opacity = '1'
  if (toastTimer !== null) clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    if (toastElement) toastElement.style.opacity = '0'
  }, 4000)
}

const playSource = (source: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const onError = (): void => reject(new Error('media element error'))
    audio.addEventListener('error', onError, { once: true })
    if (!audio.paused) audio.pause()
    audio.src = source
    audio.play().then(
      () => {
        audio.removeEventListener('error', onError)
        resolve()
      },
      (error: unknown) => {
        audio.removeEventListener('error', onError)
        reject(error)
      }
    )
  })

/**
 * 把音源读成 blob 再播放。
 *
 * 不让媒体加载器直接吃 `sound://`：Chromium 的媒体管线遇到自定义 scheme 会走非常规路径，
 * 实测会把渲染进程直接带崩（表现为词条区域整块变白）。取字节这一步只经过协议处理器，
 * 媒体元素拿到的是普通的 blob URL。
 */
const playFetched = async (href: string): Promise<void> => {
  const response = await fetch(href)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const blob = await response.blob()
  if (blob.size === 0) throw new Error('音频资源为空')

  const blobUrl = URL.createObjectURL(blob)
  audio.addEventListener('ended', () => URL.revokeObjectURL(blobUrl), { once: true })
  try {
    await playSource(blobUrl)
  } catch (error) {
    URL.revokeObjectURL(blobUrl)
    throw error
  }
}

const playAudio = async (href: string): Promise<void> => {
  const token = ++playToken
  try {
    await playFetched(href)
  } catch (error) {
    if (token !== playToken) return
    const detail = error instanceof Error ? `：${error.message}` : ''
    showMessage(`词典音频无法播放${detail}`)
  }
}

const resolveAudioHref = (anchor: Element): string => {
  const href = anchor.getAttribute('href')?.trim() ?? ''
  if (!AUDIO_SCHEME_PATTERN.test(href) || !AUDIO_FILE_PATTERN.test(href)) return ''
  return href
}

/**
 * 在 window 的冒泡阶段拦截：此时词典自己的 click 处理已经跑完，
 * 若它已经 preventDefault（自己播了音频）就不再重复播放。
 */
export function installDictionaryAudioPlayback(): void {
  window.addEventListener('click', (event) => {
    if (event.defaultPrevented) return
    const target = event.target instanceof Element ? event.target : null
    const anchor = target?.closest('a[href]')
    if (!anchor) return

    const href = resolveAudioHref(anchor)
    if (!href) return

    // 音源链接永远不该触发导航。
    event.preventDefault()
    void playAudio(href)
  })
}
