import { Fragment, forwardRef, useState, useRef, useEffect, useLayoutEffect } from 'react'
import { ChevronDown, Check } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { cn } from '@/lib/utils'
import { Tooltip } from './tooltip'

/**
 * 有 title 的地方套一层应用自己的深色提示。原来用的是原生 title 属性，悬停出来的是系统默认的
 * 黄底/白底小框，和应用里别的提示长得不一样（用户 2026-12-21 指出）。
 */
function withTip(title: string | undefined, node: React.ReactElement) {
  return title ? <Tooltip content={title} className="w-full">{node}</Tooltip> : node
}

/** 列表最高多少（原来的 max-h-60）。 */
const MENU_MAX_HEIGHT = 240
/** 两边都很挤时也至少这么高，否则只露出两三行。 */
const MENU_MIN_HEIGHT = 120
/** 列表离窗口边缘至少留这么多。 */
const MENU_EDGE_GAP = 12

export interface SelectOption {
  value: string
  label: string
  /**
   * 悬停提示。只有在 label 可能被 truncate 截掉、而完整内容对用户有用时才设
   * （麦克风列表就是：设备名很长，但那串后缀正是辨认设备的依据）。
   * 不设就没有 tooltip —— 别给所有下拉都挂上，那是噪音。
   */
  title?: string
  /** 列表里跟在 label 后面的灰色次要信息（如供应商名），与 label 同一行。触发器上不显示。 */
  hint?: string
  /**
   * 分组名。相邻的同组选项上面出一行小标题（云端模型按厂商分组）。
   * 选项要按组排好再传进来，这里不重排。
   */
  group?: string
}

export interface SelectProps {
  value: string
  onChange: (value: string) => void
  options?: SelectOption[]
  children?: React.ReactNode
  className?: string
  placeholder?: string
  disabled?: boolean
  /** 关联可见标题的 id。触发器是个 <button>，屏幕阅读器只会念它内部的当前值，
   *  旁边那行 <label> 文本不会自动关联（没有 htmlFor 可指）。与 Segmented 同款。 */
  labelledBy?: string
  /** 已无区别：下拉框只有一档（32px 高、14px 字）。保留这个属性只为不改旧调用处。 */
  size?: 'default' | 'sm'
  /**
   * 弹出列表的宽度。stretch（默认）= 与触发器同宽；end = 右对齐、按内容撑开，
   * 最宽 20rem。触发器放在一行右侧又比较窄时用 end：列表往左长，不会伸出卡片，
   * 长名字也不用截得只剩半截。
   */
  menuAlign?: 'stretch' | 'end'
}

const Select = forwardRef<HTMLDivElement, SelectProps>(
  ({ value, onChange, options, children, className, placeholder, disabled = false, labelledBy, menuAlign = 'stretch' }, ref) => {
    const t = useT()
    const [isOpen, setIsOpen] = useState(false)
    const containerRef = useRef<HTMLDivElement>(null)

    // 如果传入了 children（原生 option），则解析它们
    const parsedOptions: SelectOption[] = options || []

    if (!options && children) {
      const childArray = Array.isArray(children) ? children : [children]
      childArray.forEach((child: any) => {
        if (child?.type === 'option') {
          parsedOptions.push({
            value: child.props.value || '',
            label: child.props.children || '',
          })
        }
      })
    }

    const selectedOption = parsedOptions.find((opt) => opt.value === value)

    useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
          setIsOpen(false)
        }
      }

      if (isOpen) {
        // Esc 只收起列表。挂在 window 的捕获阶段：要抢在弹窗（Modal 挂在 document 上）前面，
        // 不然在弹窗里展开下拉再按 Esc，关掉的是整个弹窗。
        const handleEscape = (event: KeyboardEvent) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setIsOpen(false)
        }
        document.addEventListener('mousedown', handleClickOutside)
        window.addEventListener('keydown', handleEscape, true)
        return () => {
          document.removeEventListener('mousedown', handleClickOutside)
          window.removeEventListener('keydown', handleEscape, true)
        }
      }
    }, [isOpen])

    // 下面放不下就往上弹。语音引擎页的「识别语言」在页面最底下，列表往下展开会被窗口底边截掉一半，
    // 用户 2026-12-21 指出看不清。打开时量一次：列表本来多高、触发器上下各剩多少，取放得下的那边；
    // 两边都放不下就取大的那边，并把列表高度压到那么高（里面本来就能滚动）。
    const listRef = useRef<HTMLDivElement>(null)
    const [placement, setPlacement] = useState<{ up: boolean; maxHeight: number }>({ up: false, maxHeight: MENU_MAX_HEIGHT })
    useLayoutEffect(() => {
      if (!isOpen || !containerRef.current || !listRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom - MENU_EDGE_GAP
      const above = rect.top - MENU_EDGE_GAP
      const needed = Math.min(MENU_MAX_HEIGHT, listRef.current.scrollHeight + 2)
      const up = below < needed && above > below
      setPlacement({ up, maxHeight: Math.max(MENU_MIN_HEIGHT, Math.min(MENU_MAX_HEIGHT, up ? above : below)) })
    }, [isOpen])

    const handleSelect = (optionValue: string) => {
      onChange(optionValue)
      setIsOpen(false)
    }

    return (
      <div ref={containerRef} className={cn('relative', className)}>
        {withTip(selectedOption?.title, <button
          ref={ref as any}
          type="button"
          onClick={() => !disabled && setIsOpen(!isOpen)}
          disabled={disabled}
          aria-labelledby={labelledBy}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className={cn(
            'flex w-full items-center justify-between rounded-lg border border-input-border bg-input-bg text-foreground transition-colors',
            'h-8 px-3 text-sm',
            'hover:border-foreground/20 focus:border-input-focus-border focus:outline-none focus:ring-2 focus:ring-input-focus-ring/20',
            'disabled:cursor-not-allowed disabled:opacity-50',
            isOpen && 'border-input-focus-border ring-2 ring-input-focus-ring/20',
          )}
        >
          <span className={cn('min-w-0 truncate', !selectedOption && 'text-input-placeholder')}>
            {/* hint 只在列表里显示：触发器通常很窄，带上它只会把次要信息截成半截 */}
            {selectedOption?.label || placeholder || t('ui.selectPlaceholder')}
          </span>
          <ChevronDown
            className={cn(
              'shrink-0 text-muted-foreground transition-transform',
              'ml-1.5 h-3.5 w-3.5',
              isOpen && 'rotate-180',
            )}
          />
        </button>)}

        {isOpen && (
          <div
            className={cn(
              'absolute z-50 rounded-lg border border-border bg-card shadow-lg',
              placement.up ? 'bottom-full mb-1' : 'mt-1',
              menuAlign === 'end' ? 'right-0 w-max min-w-full max-w-xs' : 'w-full',
            )}
          >
            <div ref={listRef} className="custom-scrollbar overflow-y-auto p-1" style={{ maxHeight: placement.maxHeight }}>
              {parsedOptions.map((option, index) => (
                <Fragment key={option.value}>
                  {option.group && option.group !== parsedOptions[index - 1]?.group && (
                    <div className={cn('px-2 pb-1 text-2xs text-muted-foreground', index === 0 ? 'pt-1' : 'pt-2.5')}>{option.group}</div>
                  )}
                  {withTip(option.title, <button
                    type="button"
                    onClick={() => handleSelect(option.value)}
                    className={cn(
                      'flex w-full items-center justify-between text-left transition-colors',
                      'rounded-md px-2 py-1.5 text-sm',
                      option.value === value
                        ? 'bg-primary/5 text-primary font-medium'
                        : 'text-foreground hover:bg-accent',
                    )}
                  >
                    <span className="min-w-0 truncate">
                      {option.label}
                      {option.hint && (
                        <span className={'ml-1.5 text-2xs font-normal text-muted-foreground'}>{option.hint}</span>
                      )}
                    </span>
                    {option.value === value && <Check className={'ml-2 h-3.5 w-3.5 shrink-0'} />}
                  </button>)}
                </Fragment>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  },
)

Select.displayName = 'Select'

export { Select }
