// 「偏好设置」里的「直接写入的程序」：用户在复制卡片上点过「以后直接写入」的程序。
// 这里只负责看和删；加入只从卡片上加（那一刻用户刚看到文字插进去了，最清楚这个程序行不行）。
// 名单为空时显示一句说明。macOS 不用这个名单（见 inject/mod.rs 的 editability_gate_with）。

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useT } from '@/i18n/useT'
import { IS_MAC } from '@/lib/platform'
import * as bridge from '@/services/bridge'
import { getSetting } from '@/services/store'

export const DIRECT_INSERT_APPS_KEY = 'directInsertApps'

export default function DirectInsertAppsRow() {
  const t = useT()
  const [apps, setApps] = useState<string[]>([])

  useEffect(() => {
    let cancelled = false
    void getSetting<unknown>(DIRECT_INSERT_APPS_KEY, []).then((value) => {
      if (cancelled || !Array.isArray(value)) return
      setApps(value.filter((v): v is string => typeof v === 'string' && v !== ''))
    })
    return () => { cancelled = true }
  }, [])

  // 名单为空也显示这一行（用户要求）：否则用户点过按钮后不知道去哪里找、怎么撤销
  if (IS_MAC) return null

  const remove = async (app: string) => {
    const next = apps.filter((a) => a !== app)
    setApps(next)
    try {
      // 走 Rust：它存库的同时更新判据用的那份名单，改完下一次录音就生效
      setApps(await bridge.setDirectInsertApps(next))
    } catch {
      setApps(apps)
    }
  }

  return (
    <div className="border-t border-border pt-4">
      <p className="text-sm font-medium">{t('settings.prefs.directInsertApps')}</p>
      <p className="text-xs text-muted-foreground">{t('settings.prefs.directInsertAppsDesc')}</p>
      {apps.length === 0 && (
        <p className="mt-2 text-xs text-muted-foreground/70">{t('settings.prefs.directInsertAppsEmpty')}</p>
      )}
      <div className={apps.length > 0 ? 'mt-2 flex flex-wrap gap-2' : 'hidden'}>
        {apps.map((app) => (
          <span key={app} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1 text-xs">
            {app}
            <button
              type="button"
              onClick={() => void remove(app)}
              aria-label={t('settings.prefs.directInsertAppsRemove', { app })}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}
