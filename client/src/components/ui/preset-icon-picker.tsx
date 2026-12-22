// 选图标：一个显示当前图标的按钮，点开是整套图标。用在新建 / 编辑润色模式和分享模板的表单里。

import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { cn } from '@/lib/utils'
import { PRESET_ICON_IDS, PresetIcon, type PresetIconId } from './preset-icon'

export function PresetIconPicker({ value, onChange }: { value: PresetIconId; onChange: (icon: PresetIconId) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    // 捕获阶段拦下 Esc：外面可能是弹窗，一次 Esc 只该关掉这个小面板
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={t('presetIcon.pick')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-8 items-center gap-1 rounded-lg border border-input-border bg-card pl-1 pr-1.5 transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PresetIcon icon={value} size="sm" />
        <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div
          role="radiogroup"
          aria-label={t('presetIcon.pick')}
          className="absolute left-0 top-full z-20 mt-1.5 grid w-max grid-cols-8 gap-1 rounded-lg border border-border bg-card p-2 shadow-lg"
        >
          {PRESET_ICON_IDS.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={id === value}
              aria-label={id}
              onClick={() => { onChange(id); setOpen(false) }}
              className={cn(
                'rounded-lg border p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                id === value ? 'border-primary' : 'border-transparent hover:bg-accent',
              )}
            >
              <PresetIcon icon={id} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
