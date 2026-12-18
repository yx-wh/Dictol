;(() => {
  const initialize = () => {
    // 一个原生的 toast 组件
    let toastTimer = null
    let toastEle = null
    const showShadowToast = (message) => {
      if (!toastEle) {
        const host = document.createElement('div')
        host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;'
        const shadowRoot = host.attachShadow({ mode: 'closed' })
        const style = document.createElement('style')
        style.textContent = `
        .notice {
          position: fixed;
          left: 50%;
          bottom: 24px;
          transform: translateX(-50%);
          padding: 8px 12px;
          border-radius: 8px;
          background: rgba(255, 255, 255, .94);
          color: #202020;
          font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          box-shadow: 0 4px 14px rgba(0, 0, 0, .16);
          opacity: 0;
          transition: opacity .15s ease;
        }
        @media (prefers-color-scheme: dark) {
          .notice {
            background: rgba(32, 32, 32, .9);
            color: #fff;
            box-shadow: 0 4px 14px rgba(0, 0, 0, .2);
          }
        }
      `
        toastEle = document.createElement('div')
        toastEle.className = 'notice'
        shadowRoot.append(style, toastEle)
        document.documentElement.append(host)
      }

      toastEle.textContent = message
      toastEle.style.opacity = '1'
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => {
        toastEle.style.opacity = '0'
      }, 3000)
    }
    window.dictolShowToast = showShadowToast

    /**
     * 使用应用配置的语音服务朗读。保留旧版 voice 参数供词典脚本兼容。
     * @param {string} text
     * @param {string} [_voice]
     * @param {object} [options]
     * @param {(state: 'waiting' | 'playing' | 'completed' | 'aborted' | 'error', error?: Error) => void} [options.onStateChange]
     * @param {AbortSignal} [options.signal]
     * @returns {void}
     */
    window.playTTS = (text, _voice, { onStateChange, signal } = {}) => {
      if (signal?.aborted) {
        onStateChange?.('aborted')
        return
      }

      const tts = window.dictolEntry?.tts
      let finished = false
      const stop = () => {
        if (!finished) tts?.stop()
      }
      const onPlaybackState = (state, message) => {
        if (state === 'completed' || state === 'aborted' || state === 'error') {
          finished = true
          signal?.removeEventListener('abort', stop)
        }
        if (state === 'error') {
          const error = new Error(message || '朗读失败。')
          if (window.dictolEntry?.showToast) {
            window.dictolEntry.showToast({ type: 'error', message: error.message })
          } else {
            showShadowToast(error.message)
          }
          onStateChange?.(state, error)
          return
        }
        onStateChange?.(state)
      }

      if (!tts) {
        onPlaybackState('error', '当前页面不支持语音朗读。')
        return
      }
      signal?.addEventListener('abort', stop, { once: true })
      tts.speak(text, onPlaybackState)
      if (signal?.aborted) stop()
    }

    // 音源（sound://、snd://、audio://）点击由 preload 的 dictionary-audio 统一处理，
    // 这里只负责词条跳转兜底。
    document.addEventListener(
      'click',
      (event) => {
        const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
        const href = anchor?.getAttribute('href')?.trim()
        if (!href || !/^entry:\/\//i.test(href)) return
        event.preventDefault()
        event.stopPropagation()
        location.assign(href)
      },
      true
    )
  }

  if (document.readyState === 'complete') initialize()
  else document.addEventListener('DOMContentLoaded', initialize, { once: true })
})()
