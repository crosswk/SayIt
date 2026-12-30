// Dev-only: side-by-side layout options, so a style can be picked by looking instead of by describing.
// Static markup, nothing is wired. Open /dev-preview/variants.html (?theme=light|dark|claude)
// Lives under src/ because Tailwind only scans src/ for class names (restart vite after adding bracket classes).
// Replace the blocks below with whatever is being decided; earlier comparisons are in git history.
import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

// i18n-allow-start: dev-only comparison page, labels are for the owner and never ship

/** 一套配色：颜色都写成 CSS 颜色串，方便同时比「跟主题走的主色」「绿色」「固定的 Claude 橙」 */
interface Palette {
  /** 热力图 0~4 档 */
  heat: [string, string, string, string, string]
  /** 时段柱子：按次数分四档；只给一个值就是不分档 */
  hour: string[]
  /** 分布条：普通 / 明确第一 */
  bar: string
  barTop: string
  /** 最多的那个时段小卡：底色和字色；null = 不突出 */
  periodTop: { bg: string; text: string } | null
}

const v = (name: string, alpha: number) => `hsl(var(--${name}) / ${alpha})`
const CLAUDE = (alpha: number) => `hsl(15 63% 59% / ${alpha})`

const PALETTES: Record<'primary' | 'greenHeat' | 'claude', Palette> = {
  primary: {
    heat: [v('muted', 1), v('primary', 0.18), v('primary', 0.38), v('primary', 0.62), v('primary', 0.88)],
    hour: [v('primary', 0.2), v('primary', 0.38), v('primary', 0.6), v('primary', 0.85)],
    bar: v('primary', 0.12),
    barTop: v('primary', 0.35),
    periodTop: { bg: v('primary', 0.07), text: v('foreground', 1) },
  },
  greenHeat: {
    heat: [v('muted', 1), v('success', 0.25), v('success', 0.5), v('success', 0.75), v('success', 1)],
    hour: [v('primary', 0.2)],
    bar: v('primary', 0.15),
    barTop: v('primary', 0.15),
    periodTop: null,
  },
  claude: {
    heat: [v('muted', 1), CLAUDE(0.25), CLAUDE(0.5), CLAUDE(0.75), CLAUDE(1)],
    hour: [CLAUDE(0.3), CLAUDE(0.5), CLAUDE(0.72), CLAUDE(0.95)],
    bar: CLAUDE(0.2),
    barTop: CLAUDE(0.5),
    periodTop: { bg: CLAUDE(0.1), text: 'hsl(15 55% 42%)' },
  },
}

// ── 假数据（固定种子）──
function rng(seed: number) {
  return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
}
function makeDays() {
  const rand = rng(20261230)
  const out: number[] = []
  for (let i = 370; i >= 0; i--) {
    const ramp = Math.min(1, (370 - i) / 220)
    const dow = new Date(2026, 11, 30 - i).getDay()
    const weekend = dow === 0 || dow === 6
    out.push(rand() < 0.15 + 0.75 * ramp - (weekend ? 0.35 : 0) ? Math.round((2 + rand() * 40 * ramp) * (25 + rand() * 60)) : 0)
  }
  return out
}
const HOURS = [0, 0, 0, 0, 0, 0, 0, 1, 4, 9, 14, 12, 6, 8, 15, 18, 16, 11, 5, 7, 9, 6, 3, 1]
const APPS: [string, number][] = [['记事本', 2196], ['Kiro', 1010], ['MobaXterm', 684], ['Claude', 239], ['Chrome', 195], ['豆包', 134], ['ChatGPT', 86]]
const MODES: [string, number][] = [['本地', 3120], ['云 API', 1860], ['服务器', 334]]

function Heatmap({ p }: { p: Palette }) {
  const days = useMemo(makeDays, [])
  const sorted = days.filter((d) => d > 0).sort((a, b) => a - b)
  const q = (x: number) => sorted[Math.floor(x * (sorted.length - 1))] ?? 0
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)]
  const level = (d: number) => (d === 0 ? 0 : d <= q1 ? 1 : d <= q2 ? 2 : d <= q3 ? 3 : 4)
  // 从 53 周前的周一开始
  const start = days.length - (53 * 7 - 4)
  const cols: number[][] = []
  for (let i = start; i < days.length; i++) (cols[Math.floor((i - start) / 7)] ??= []).push(days[i])
  return (
    <div>
      <div className="flex" style={{ gap: 2, paddingLeft: 18 }}>
        {cols.map((col, i) => (
          <div key={i} className="flex flex-col" style={{ gap: 2 }}>
            {col.map((d, j) => <div key={j} className="rounded-sm" style={{ width: 10, height: 10, background: p.heat[level(d)] }} />)}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground" style={{ paddingLeft: 18 }}>
        <span>过去一年有 213 天在用，共 236,371 字 · 最长连续 32 天 · 现在已连续 3 天</span>
        <span className="flex items-center gap-1">少{p.heat.map((c) => <span key={c} className="inline-block rounded-sm" style={{ width: 10, height: 10, background: c }} />)}多</span>
      </div>
    </div>
  )
}

function HourChart({ p }: { p: Palette }) {
  const max = Math.max(...HOURS)
  const periods = [['凌晨', 0], ['上午', 46], ['下午', 74], ['晚上', 31]] as const
  const total = periods.reduce((a, [, n]) => a + n, 0)
  const top = Math.max(...periods.map(([, n]) => n))
  const color = (n: number) => (p.hour.length === 1 ? p.hour[0] : p.hour[Math.min(3, Math.max(0, Math.ceil((n / max) * 4) - 1))])
  return (
    <div className="space-y-3">
      <div className="flex items-end gap-[3px]" style={{ height: 64 }}>
        {HOURS.map((n, h) => (
          <div key={h} className="flex-1">
            <div className="w-full rounded-sm" style={{ height: Math.max(n > 0 ? 4 : 1, (n / max) * 60), background: n > 0 ? color(n) : v('muted', 1) }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between px-0.5 text-2xs text-muted-foreground"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      <div className="grid grid-cols-4 gap-2">
        {periods.map(([label, n]) => {
          const hl = p.periodTop && n === top ? p.periodTop : null
          return (
            <div key={label} className="rounded-lg px-2.5 py-2 text-center" style={{ background: hl ? hl.bg : v('panel', 1) }}>
              <p className="text-2xs text-muted-foreground">{label}</p>
              <p className="text-sm font-medium" style={hl ? { color: hl.text } : undefined}>{n}</p>
              <p className="text-2xs text-muted-foreground">{Math.round((n / total) * 100)}%</p>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Bars({ p, entries, labelW }: { p: Palette; entries: [string, number][]; labelW: number }) {
  const max = entries[0][1]
  return (
    <div className="space-y-2">
      {entries.map(([label, n], i) => (
        <div key={label} className="flex items-center gap-3">
          <span className="shrink-0 truncate text-sm" style={{ width: labelW }}>{label}</span>
          <div className="relative h-6 flex-1 overflow-hidden rounded-md bg-panel">
            <div className="absolute inset-y-0 left-0 rounded-md" style={{ width: `${Math.max((n / max) * 100, 3)}%`, background: i === 0 && entries[1] && n > entries[1][1] ? p.barTop : p.bar }} />
          </div>
          <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{n} 次</span>
        </div>
      ))}
    </div>
  )
}

function StatsMock({ p }: { p: Palette }) {
  return (
    <div className="space-y-5">
      <Card><CardContent className="p-6"><h2 className="mb-4 text-base font-semibold">每天口述</h2><Heatmap p={p} /></CardContent></Card>
      <Card><CardContent className="p-6"><h2 className="mb-4 text-base font-semibold">使用时段</h2><HourChart p={p} /></CardContent></Card>
      <div className="grid grid-cols-2 gap-5">
        <Card><CardContent className="p-6"><h2 className="mb-3 text-base font-semibold">工作模式</h2><Bars p={p} entries={MODES} labelW={80} /></CardContent></Card>
        <Card><CardContent className="p-6"><h2 className="mb-3 text-base font-semibold">应用使用次数</h2><Bars p={p} entries={APPS.slice(0, 3)} labelW={80} /></CardContent></Card>
      </div>
    </div>
  )
}

function Block({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-background p-8">
      <div className="mb-6 flex items-baseline gap-3">
        <span className="shrink-0 rounded-md bg-foreground px-2 py-0.5 text-sm font-semibold text-background">{name}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      {/* 752px = 1120 宽的窗口里，设置弹窗「使用统计」页的实际内容宽度 */}
      <div style={{ width: 752 }}>{children}</div>
    </section>
  )
}

// ─────────────────────── 关于页的更新内容 ───────────────────────

type Kind = 'new' | 'better' | 'fix'
const NOTES: { kind: Kind; title: string; detail: string; flat: string }[] = [
  { kind: 'new', title: '本地模型支持热词', detail: 'Qwen3-ASR、Fun-ASR Nano、Parakeet，产品名和术语认得更准', flat: '本地 Qwen3-ASR、Fun-ASR Nano 和 Parakeet 支持热词，产品名和术语认得更准' },
  { kind: 'new', title: '推荐热词', detail: '热词页列出反复识别错的词，点一下就加进去', flat: '热词页会推荐反复被识别错的词，点一下就能加进热词' },
  { kind: 'new', title: '反馈可附诊断日志', detail: '最近出过错时自动勾上', flat: '首页意见反馈可以附上诊断日志，最近出过错时自动勾上' },
  { kind: 'better', title: '缩写合回去', detail: '本地识别把「A P I」写成「API」', flat: '本地识别把拆成字母的缩写合回去，比如 A P I 写成 API' },
  { kind: 'better', title: '识别引擎升级', detail: '部分本地模型更快', flat: '本地识别引擎升级，部分模型识别更快' },
  { kind: 'better', title: '短语音不整理', detail: '短于 3 秒的录音默认直接出原文，出字更快', flat: '整理类模式下，短于 3 秒的录音默认不做 AI 整理，出字更快' },
  { kind: 'fix', title: '本地模型加载闪退', detail: '显卡出错时改用兼容模式或 CPU', flat: '修复本地模型一加载就闪退，显卡出错时改用兼容模式或 CPU' },
  { kind: 'fix', title: '短句插入了提示词', detail: '只说一句短话时，插进去的是提示词里的内容', flat: '修复只说一句短话时，插入的却是 AI 提示词里的内容' },
  { kind: 'fix', title: '反复弹「可能已写入」', detail: '编辑器终端、远程软件里，现在可以按程序关掉', flat: '修复编辑器终端、远程软件里每次都弹「可能已写入」卡片，现在可以按程序关掉' },
  { kind: 'fix', title: '英文词被改大小写', detail: '比如 agent 变成 Agent', flat: '修复英文句子里的普通词被改成热词的大小写，比如 agent 变成 Agent' },
]
const KIND_LABEL: Record<Kind, string> = { new: '新增', better: '改进', fix: '修复' }

/** 关于页「更新」那一块的外壳：标题行照抄现在的 */
function UpdateShell({ children }: { children: ReactNode }) {
  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-base font-medium text-muted-foreground">更新</span>
          <span className="text-note text-muted-foreground">已是最新版本 v0.3.1 · 今天 12:21 检查</span>
        </div>
        <div className="flex gap-2">
          <span className="rounded-full border border-input-border px-3 py-1 text-xs">全部版本</span>
          <span className="rounded-full border border-input-border px-3 py-1 text-xs">检查更新</span>
        </div>
      </div>
      <div className="rounded-xl border border-divider px-5">
        <div className="flex items-center gap-2.5 border-b border-divider py-3.5 text-sm">
          <span className="h-4 w-4 rounded-full border-2 border-foreground" />
          <span className="flex-1">看看重要版本的新功能</span>
          <span className="text-muted-foreground">›</span>
        </div>
        {children}
      </div>
    </div>
  )
}

/** A：现状，十条同样的灰字 */
function NotesFlat() {
  return (
    <ul className="space-y-2 py-3.5">
      {NOTES.map((n) => (
        <li key={n.title} className="flex gap-2.5 text-sm text-foreground/75">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-faint" />
          <span>{n.flat}</span>
        </li>
      ))}
    </ul>
  )
}

/** B：按新增 / 改进 / 修复分三段，每条「黑字短标题 + 灰字一句」，扫黑字就知道改了什么 */
function NotesGrouped() {
  return (
    <div className="space-y-4 py-4">
      {(['new', 'better', 'fix'] as Kind[]).map((kind) => (
        <section key={kind}>
          <h3 className="mb-1.5 text-xs text-muted-foreground">{KIND_LABEL[kind]}</h3>
          <ul className="space-y-1.5">
            {NOTES.filter((n) => n.kind === kind).map((n) => (
              <li key={n.title} className="flex items-baseline gap-2 text-sm">
                <span className="shrink-0 font-medium">{n.title}</span>
                <span className="min-w-0 text-note text-muted-foreground">{n.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** C：只摆三条最重要的，其余收成一行，点开才看 */
function NotesTop3() {
  const [open, setOpen] = useState(false)
  const top = NOTES.slice(0, 3)
  const rest = NOTES.slice(3)
  const fixes = rest.filter((n) => n.kind === 'fix').length
  return (
    <div className="py-4">
      <ul className="space-y-3">
        {top.map((n) => (
          <li key={n.title}>
            <p className="text-sm font-medium">{n.title}</p>
            <p className="mt-0.5 text-note text-muted-foreground">{n.detail}</p>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => setOpen(!open)} className="mt-3 text-xs text-muted-foreground hover:text-foreground">
        {open ? '收起' : `还有 ${rest.length - fixes} 项改进、${fixes} 项修复 ›`}
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5">
          {rest.map((n) => (
            <li key={n.title} className="flex items-baseline gap-2 text-sm">
              <span className="w-8 shrink-0 text-2xs text-muted-foreground">{KIND_LABEL[n.kind]}</span>
              <span className="shrink-0 font-medium">{n.title}</span>
              <span className="min-w-0 text-note text-muted-foreground">{n.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const PAGES = [{ id: 'release', label: '关于页的更新内容' }, { id: 'stats', label: '使用统计的颜色' }] as const

export default function LayoutVariants() {
  const [page, setPage] = useState<string>(() => (location.hash === '#stats' ? 'stats' : 'release'))
  return (
    <div className="custom-scrollbar h-screen overflow-y-auto bg-muted text-foreground">
      <div className="sticky top-0 z-40 border-b border-border bg-muted">
        <div className="mx-auto flex gap-2 px-6 py-3" style={{ maxWidth: 880 }}>
          {PAGES.map((p) => (
            <Button key={p.id} size="xs" variant={p.id === page ? 'default' : 'outline'} onClick={() => { location.hash = p.id; setPage(p.id) }}>{p.label}</Button>
          ))}
        </div>
      </div>
      <div className="mx-auto space-y-5 p-6" style={{ maxWidth: 880 }}>
        {page === 'release' && (
          <>
            <Block name="A" note="现状：十条同样的灰字，长短差不多，没有可以先看的地方">
              <UpdateShell><NotesFlat /></UpdateShell>
            </Block>
            <Block name="B" note="分成新增 / 改进 / 修复三段，每条黑字一个短标题、后面灰字一句。扫一遍黑字就知道这一版改了什么">
              <UpdateShell><NotesGrouped /></UpdateShell>
            </Block>
            <Block name="C" note="只放三条最重要的（标题 + 一句），其余收成一行「还有 3 项改进、4 项修复」，点开才看（可以点）">
              <UpdateShell><NotesTop3 /></UpdateShell>
            </Block>
          </>
        )}
        {page === 'stats' && (
          <>
            <Block name="A" note="跟主题的主色走（Claude 的做法：图表只用一种强调色，深浅表示多少）。浅色主题是灰黑，暖色主题是 Claude 那种棕橙，深色主题是白。地址加 ?theme=claude 看暖色">
              <StatsMock p={PALETTES.primary} />
            </Block>
            <Block name="B" note="现在热力图的绿色留着，其余回到之前的灰：柱子不分深浅，条一样浅，不突出最多的时段">
              <StatsMock p={PALETTES.greenHeat} />
            </Block>
            <Block name="C" note="不管什么主题都用固定的 Claude 橙：热力图、柱子、条都是它，最多的时段淡橙底">
              <StatsMock p={PALETTES.claude} />
            </Block>
          </>
        )}
      </div>
    </div>
  )
}
// i18n-allow-end
