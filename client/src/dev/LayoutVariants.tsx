// Dev-only: side-by-side layout options, so a style can be picked by looking instead of by describing.
// Static markup, nothing is wired. Open /dev-preview/variants.html
// Lives under src/ because Tailwind only scans src/ for class names (restart vite after adding bracket classes).
// Replace the blocks below with whatever is being decided; earlier comparisons are in git history.
import type { ReactNode } from 'react'
import { ChevronDown, Mic } from 'lucide-react'
import { t } from '@/i18n'

const DEVICE = 'Microphone Array (Realtek(R) Audio)'
const BTN = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-input-border bg-background px-3.5 text-sm transition-colors hover:bg-accent'
const FIELD = 'flex h-8 items-center justify-between gap-2 rounded-lg border border-input-border bg-input-bg px-3 text-sm'

function Heading() {
  return (
    <div className="mb-4 flex items-center gap-2">
      <Mic className="h-[18px] w-[18px] text-muted-foreground" strokeWidth={1.75} />
      <h2 className="text-base text-muted-foreground">{t('settings.groups.recording')}</h2>
    </div>
  )
}

/** The row below it, unchanged, so the option is judged next to a normal row. */
function NeighbourRow() {
  return (
    <div className="flex items-center justify-between gap-6 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5">{t('settings.prefs.readySound')}</div>
        <div className="mt-1 text-note text-muted-foreground">{t('settings.prefs.readySoundDesc')}</div>
      </div>
      <span className="inline-flex h-5 w-9 items-center rounded-full bg-primary p-0.5"><i className="ml-auto h-4 w-4 rounded-full bg-background" /></span>
    </div>
  )
}

function Select({ className }: { className: string }) {
  return (
    <div className={`${FIELD} ${className}`}>
      <span className="truncate">{DEVICE}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </div>
  )
}

function TestButton({ iconOnly }: { iconOnly?: boolean }) {
  return iconOnly
    ? <button className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-input-border"><Mic className="h-3.5 w-3.5" /></button>
    : <button className={BTN}><Mic className="h-3.5 w-3.5" />{t('mic.test')}</button>
}

function Block({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-background p-8">
      <div className="mb-6 flex items-baseline gap-3">
        <span className="rounded-md bg-foreground px-2 py-0.5 text-sm font-semibold text-background">{name}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      <Heading />
      <div className="border-t border-divider pt-1">
        {children}
        <NeighbourRow />
      </div>
    </section>
  )
}

const TITLE = () => <div className="text-sm leading-5">{t('mic.title')}</div>
const DESC = () => <div className="mt-1 text-note text-muted-foreground">{t('mic.desc')}</div>

// i18n-allow-start: dev-only comparison page, labels are for the owner and never ship
export default function LayoutVariants() {
  return (
    <div className="custom-scrollbar h-screen overflow-y-auto bg-muted text-foreground">
      <div className="mx-auto max-w-[820px] space-y-5 p-6">
        <Block name="A" note="现状：下拉框单独占一整行，按钮在它右边">
          <div className="py-3.5">
            <TITLE /><DESC />
            <div className="mt-3 flex items-center gap-2"><Select className="min-w-0 flex-1" /><TestButton /></div>
          </div>
        </Block>

        <Block name="B" note="标准的一行：下拉框和按钮都在右边，下拉框比别的行宽一些（设备名长）">
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0 flex-1"><TITLE /><DESC /></div>
            <div className="flex shrink-0 items-center gap-2"><Select className="w-[260px]" /><TestButton /></div>
          </div>
        </Block>

        <Block name="C" note="标准的一行，测试按钮只留图标：右边更短，下拉框能更宽">
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0 flex-1"><TITLE /><DESC /></div>
            <div className="flex shrink-0 items-center gap-2"><Select className="w-[300px]" /><TestButton iconOnly /></div>
          </div>
        </Block>

        <Block name="D" note="拆成两行：选麦克风一行（下拉框 200px，和别的行一样宽），测试麦克风单独一行">
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0 flex-1"><TITLE /><DESC /></div>
            <Select className="w-[200px] shrink-0" />
          </div>
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm leading-5">{t('mic.test')}</div>
              <div className="mt-1 text-note text-muted-foreground">说几句话，看有没有声音、音量够不够</div>
            </div>
            <button className={BTN}>开始测试</button>
          </div>
        </Block>
      </div>
    </div>
  )
}
// i18n-allow-end
