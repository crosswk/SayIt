// 首页意见反馈卡片

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { open } from '@tauri-apps/plugin-shell'
import { getBackendBaseUrl } from '@/services/runtimeConfig'
import { getLastTranscript, submitFeedback } from '@/services/feedback'
import { submitDiagnostics } from '@/services/diagnostics'
import { countRecentFailures } from '@/services/recentFailures'
import { addRuntimeEvent } from '@/services/debugLog'
import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/i18n'
import { useT } from '@/i18n/useT'

/** 发送成功之后那一行写什么：带没带日志、日志有没有传上去 */
type Submitted = 'plain' | 'with_logs' | 'logs_failed'

export default function FeedbackSection() {
  useT()
  const [lastTranscript, setLastTranscript] = useState<string>('')
  const [showTranscript, setShowTranscript] = useState(true)
  const [feedbackText, setFeedbackText] = useState('')
  const [sending, setSending] = useState(false)
  const [uploadingLogs, setUploadingLogs] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [submitted, setSubmitted] = useState<Submitted | null>(null)
  // 「附上诊断日志」平时不勾：首页这个框很多人拿来提建议，用不着日志。
  // 最近一天见过失败提示才自动勾上，并写明原因（判据见 services/recentFailures.ts）。
  const [attachLogs, setAttachLogs] = useState(false)
  const [recentFailures, setRecentFailures] = useState(0)
  const logsTouched = useRef(false)
  // 日志传上去了、反馈本身却失败（太频繁、断网）时留着编号，重试时不再传一遍日志
  const [pendingTicket, setPendingTicket] = useState<string | null>(null)

  // 公开反馈页地址 = 用户在设置里填写的服务器地址 + /feedback.html
  const feedbackUrl = `${getBackendBaseUrl()}/feedback.html`

  useEffect(() => {
    getLastTranscript().then((record) => {
      if (record) {
        if (record.isEmpty) {
          setLastTranscript(t('record.noSpeech'))
        } else {
          const display = record.llmText || record.asrText || ''
          setLastTranscript(display.slice(0, 200))
        }
      }
    })
    void countRecentFailures().then((count) => {
      // 用户在读数回来之前已经自己点过，就别再改他的选择
      if (count === 0 || logsTouched.current) return
      setRecentFailures(count)
      setAttachLogs(true)
    })
  }, [])

  const handleSubmit = async () => {
    if (sending) return
    const trimmed = feedbackText.trim()
    if (trimmed.length < 2) {
      setMessage({ ok: false, text: t('feedback.tooShort') })
      return
    }

    setSending(true)
    setMessage(null)
    try {
      // 先传日志拿编号，反馈里带上它，后台就能从反馈直接找到这份日志。
      // 反馈原文也写进诊断包，服务器还不认编号字段时也对得上。
      let ticket = attachLogs ? pendingTicket : null
      let logsFailed = false
      if (attachLogs && !ticket) {
        setUploadingLogs(true)
        try {
          ticket = await submitDiagnostics({ description: trimmed, issueType: 'feedback', issueOccurrence: 'yesterday', images: [] })
          setPendingTicket(ticket)
        } catch (error) {
          // 日志传不上去不拦反馈：用户写的字不能因为附件失败白写
          logsFailed = true
          addRuntimeEvent('warn', 'feedback', 'Diagnostics upload with feedback failed', { error: String(error) })
        } finally {
          setUploadingLogs(false)
        }
      }

      const result = await submitFeedback(trimmed, {
        includeTranscript: showTranscript && !!lastTranscript,
        diagnosticsTicket: ticket ?? undefined,
      })
      if (result.ok) {
        setFeedbackText('')
        setSubmitted(!attachLogs ? 'plain' : logsFailed ? 'logs_failed' : 'with_logs')
        setPendingTicket(null)
        // 这次的日志已经发过了，下一条反馈回到默认不勾
        setAttachLogs(false)
        setRecentFailures(0)
      } else {
        setSubmitted(null)
        setMessage({ ok: false, text: result.message })
      }
    } catch (err) {
      setSubmitted(null)
      setMessage({ ok: false, text: t('feedback.networkError') })
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const handleOpenFeedbackPage = async () => {
    try {
      await open(feedbackUrl)
    } catch {
      // 打开外部浏览器失败时静默忽略，不影响反馈提交流程
    }
  }

  return (
    <div>
      {/* 和别的分组标题一个样（灰色、不加粗）。原来是黑色粗体，全应用只有这一个 */}
      <h2 className="mb-3 text-base font-medium text-muted-foreground">{t('feedback.title')}</h2>

      <div className="rounded-xl border border-border p-4">
        {/* 转录引用块 — 可删除 */}
        {showTranscript && lastTranscript && (
          <div className="relative mb-3">
            <div className="rounded-lg bg-muted px-3 py-2 pr-8">
              <p className="text-sm text-muted-foreground">{t('feedback.lastTranscript')}</p>
              <p className="mt-1 truncate border-l-2 border-faint pl-2 text-sm text-muted-foreground">{lastTranscript}</p>
            </div>
            <button
              onClick={() => setShowTranscript(false)}
              className="absolute right-2 top-2 rounded p-0.5 text-faint transition-colors hover:text-muted-foreground"
              aria-label={t('feedback.removeTranscript')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 反馈输入 */}
        <textarea
          value={feedbackText}
          onChange={(e) => {
            setFeedbackText(e.target.value)
            if (submitted) setSubmitted(null)
            if (message) setMessage(null)
          }}
          onKeyDown={handleKeyDown}
          placeholder={t('feedback.placeholder')}
          rows={1}
          maxLength={1000}
          className="w-full resize-none border-0 bg-transparent p-0 text-sm outline-none placeholder:text-faint"
          style={{ fieldSizing: 'content' as never, minHeight: '1.5rem', maxHeight: '6rem' }}
        />

        {/* 错误单独一行：左下角常驻「附上诊断日志」，错误挤在那里会把它顶掉，重试前就改不了 */}
        {!submitted && message && (
          <p className={`mt-2 text-xs leading-relaxed ${message.ok ? 'text-success-strong' : 'text-destructive'}`}>{message.text}</p>
        )}

        {/* 底部：左边是发送结果，或者「附上诊断日志」；右边是发送按钮。都在这一行里，不额外撑高卡片 */}
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="min-h-[1.25rem] min-w-0 flex-1 text-xs leading-relaxed">
            {submitted === 'logs_failed' ? (
              <p className="text-muted-foreground">
                <span className="text-success-strong">{t('feedback.sentLogsFailed')}</span>
                {t('feedback.logsFailedHint')}
              </p>
            ) : submitted ? (
              <p className="text-muted-foreground">
                <span className="text-success-strong">{t(submitted === 'with_logs' ? 'feedback.sentWithLogs' : 'feedback.sent')}</span>
                {t('feedback.sentAfter')}{' '}
                <button
                  onClick={handleOpenFeedbackPage}
                  className="text-foreground transition-opacity hover:opacity-70"
                >
                  <span className="break-all underline underline-offset-2">{feedbackUrl}</span>
                  <sup className="ml-0.5">↗</sup>
                </button>
                {t('feedback.sentLinkSuffix')}
              </p>
            ) : (
              <div className="group flex min-w-0 items-center gap-1.5">
                {/* 圆形标记是用户定的样子（2026-12-29），行为仍是复选框：再点一次就取消。
                    没勾时整行用最浅的灰、ⓘ 移上来才出现：它是可选的附件，不该和发送按钮抢眼（用户同日要求低调）。 */}
                <label
                  className={`flex shrink-0 cursor-pointer items-center gap-1.5 transition-colors ${attachLogs ? 'text-foreground' : 'text-faint group-hover:text-muted-foreground'}`}
                >
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={attachLogs}
                    disabled={sending}
                    onChange={(e) => {
                      logsTouched.current = true
                      setAttachLogs(e.target.checked)
                    }}
                  />
                  {/* 两个圆画在同一个 SVG 里：原来是带边框的方块里再套一个小方块，显示缩放 125%/150% 时
                      两边各自取整，圆点会偏一个像素（用户说「不居中」） */}
                  <span className="flex shrink-0 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card">
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
                      <circle cx="8" cy="8" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                      {attachLogs && <circle cx="8" cy="8" r="4" fill="currentColor" />}
                    </svg>
                  </span>
                  <span>{t('feedback.attachLogs')}</span>
                </label>
                {attachLogs && recentFailures > 0 && (
                  <span className="truncate text-muted-foreground">· {t('feedback.attachLogsAuto', { count: recentFailures })}</span>
                )}
                <span className={attachLogs ? 'flex' : 'flex opacity-0 transition-opacity group-hover:opacity-100'}>
                  <InfoTip content={<span className="block max-w-[320px]">{t('feedback.attachLogsTip')}</span>} label={t('feedback.attachLogs')} />
                </span>
              </div>
            )}
          </div>
          <button
            onClick={handleSubmit}
            disabled={sending || feedbackText.trim().length < 2}
            className="shrink-0 rounded-full bg-secondary px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-40"
          >
            {uploadingLogs ? t('feedback.uploadingLogs') : sending ? t('feedback.sending') : t('feedback.send')}
          </button>
        </div>
      </div>
    </div>
  )
}
