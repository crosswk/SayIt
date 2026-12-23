// 小弹出面板（选图标、选软件）的关闭：点外面、按 Esc。

import { useEffect, useRef, type RefObject } from 'react'

export function usePopoverDismiss(rootRef: RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) closeRef.current()
    }
    // 捕获阶段拦下 Esc：外面可能是弹窗，一次 Esc 只该关掉这个小面板
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      closeRef.current()
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [rootRef, open])
}
