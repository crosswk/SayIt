// Dev-only component gallery: every base component in every state on one page, for design review.
// Loaded from dev-preview/gallery.html; not imported by the app, so it never ships.
// Labels are English on purpose (the i18n check forbids hard-coded Chinese outside locale files).

import { PRESET_ICON_IDS, PresetIcon } from '@/components/ui/preset-icon'
import { useState, type ReactNode } from 'react'
import { Download, FolderOpen, Mic, Plus, RefreshCw, Settings2, Trash2, CheckCircle2, AudioLines } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input, Textarea } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { inputClass } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { ChoiceCard } from '@/components/ui/choice-card'
import { Kbd } from '@/components/ui/kbd'
import { Feedback, FormatHint } from '@/components/ui/feedback'
import { Card, CardContent } from '@/components/ui/card'
import { Tooltip } from '@/components/ui/tooltip'
import { InfoTip } from '@/components/ui/info-tip'
import { Modal } from '@/components/ui/modal'
import { PageHeader } from '@/components/ui/page-header'
import { SettingsGroup, SettingsRow, SettingsCollapsibleGroup } from '@/features/settings/SettingsLayout'
import { applyTheme, themeList } from '@/themes'

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border-t border-divider py-6">
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="text-md text-muted-foreground">{title}</h2>
        {note && <span className="text-xs text-faint">{note}</span>}
      </div>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 py-2">
      <div className="w-36 shrink-0 text-xs text-muted-foreground">{label}</div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

function Swatch({ name, className, border }: { name: string; className: string; border?: boolean }) {
  return (
    <div className="w-28">
      <div className={`h-10 rounded-md ${className} ${border ? 'border border-border' : ''}`} />
      <div className="mt-1 text-2xs text-muted-foreground">{name}</div>
    </div>
  )
}

const VARIANTS = ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] as const

export default function UiGallery() {
  const [theme, setTheme] = useState(() => new URLSearchParams(location.search).get('theme') || 'light')
  const [seg, setSeg] = useState('all')
  const [seg2, setSeg2] = useState('auto')
  const [sel, setSel] = useState('auto')
  const [on, setOn] = useState(true)
  const [off, setOff] = useState(false)
  const [choice, setChoice] = useState('local')
  const [secret, setSecret] = useState('sk-1234567890')
  const [modal, setModal] = useState(false)

  const pickTheme = (id: string) => { setTheme(id); applyTheme(id) }

  return (
    <div className="custom-scrollbar h-screen overflow-y-auto bg-background text-foreground">
      <div className="mx-auto max-w-4xl p-8">
        <PageHeader
          title="UI gallery"
          info="Every base component and state. Dev only."
          beside={
            <Segmented
              variant="track"
              size="sm"
              label="Theme"
              value={theme}
              options={themeList.map((th) => ({ value: th.id, label: th.id }))}
              onChange={pickTheme}
            />
          }
          description="Spec: .kiro/design/app-ui.md. Change a component here first, then check the pages."
        />

        <Section title="Text" note="six sizes, two weights">
          <div className="space-y-2">
            <div className="text-2xl font-semibold leading-8">Page title 24 / 32 · 600</div>
            <div className="text-base font-semibold">Dialog title 16 / 24 · 600</div>
            <div className="text-md text-muted-foreground">Group heading 15 / 24 · regular · muted</div>
            <div className="text-sm">Body, row title 14 / 20</div>
            <div className="text-xs text-muted-foreground">Description, control text 12 / 16 · muted</div>
            <div className="text-2xs text-muted-foreground">Badge, key cap, table header 11 / 16</div>
          </div>
          <div className="mt-4 flex gap-6 text-sm">
            <span className="text-foreground">foreground</span>
            <span className="text-muted-foreground">muted-foreground</span>
            <span className="text-faint">faint (placeholder, disabled, decorative)</span>
          </div>
        </Section>

        <Section title="Preset icons" note="presets and market templates; sm 24, md 36, lg 48">
          <div className="flex flex-wrap gap-3">
            {PRESET_ICON_IDS.map((id) => (
              <div key={id} className="flex w-16 flex-col items-center gap-1.5"><PresetIcon icon={id} size="lg" /><span className="text-2xs text-muted-foreground">{id}</span></div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">{PRESET_ICON_IDS.map((id) => <PresetIcon key={id} icon={id} />)}</div>
          <div className="mt-3 flex flex-wrap gap-2">{PRESET_ICON_IDS.map((id) => <PresetIcon key={id} icon={id} size="sm" />)}</div>
        </Section>
        <Section title="Surfaces and lines">
          <div className="flex flex-wrap gap-3">
            <Swatch name="background" className="bg-background" border />
            <Swatch name="card" className="bg-card" border />
            <Swatch name="panel" className="bg-panel" border />
            <Swatch name="muted" className="bg-muted" />
            <Swatch name="accent (hover)" className="bg-accent" />
            <Swatch name="primary" className="bg-primary" />
            <Swatch name="primary/5 (selected)" className="bg-primary/5" border />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-6 text-xs text-muted-foreground">
            <div><div className="mb-2 border-t border-border" />border — controls, cards</div>
            <div><div className="mb-2 border-t border-divider" />divider — separators</div>
          </div>
          <div className="mt-4 flex flex-wrap gap-4 text-xs">
            <span className="text-success-strong">success-strong</span>
            <span className="text-warning-strong">warning-strong</span>
            <span className="text-destructive-strong">destructive-strong</span>
            <span className="text-info-strong">info-strong</span>
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-success" />success</span>
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-warning" />warning</span>
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-destructive" />destructive</span>
            <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-info" />info</span>
          </div>
        </Section>

        <Section title="Button" note="default 32px / 14px text, sm 32px / 12px, xs 28px / 12px, lg 36px">
          {VARIANTS.map((v) => (
            <Row key={v} label={v}>
              <Button variant={v}>Default</Button>
              <Button variant={v} size="sm">sm</Button>
              <Button variant={v} size="xs">xs</Button>
              <Button variant={v}><Download className="h-3.5 w-3.5" />With icon</Button>
              <Button variant={v} disabled>Disabled</Button>
              <Button variant={v} size="lg">Large</Button>
            </Row>
          ))}
          <Row label="icon button">
            <IconButton label="Refresh"><RefreshCw /></IconButton>
            <IconButton label="Open folder"><FolderOpen /></IconButton>
            <IconButton label="Delete" tone="danger"><Trash2 /></IconButton>
            <IconButton label="Settings" size="md"><Settings2 /></IconButton>
            <IconButton label="Disabled" disabled><Plus /></IconButton>
          </Row>
        </Section>

        <Section title="Input" note="32px, 14px text">
          <Row label="default"><Input className="w-64" placeholder="Placeholder" /></Row>
          <Row label="filled"><Input className="w-64" defaultValue="https://sayitapp.site" /></Row>
          <Row label="invalid"><div className="w-64"><Input aria-invalid defaultValue="htp://wrong" /><FormatHint text="Looks like a typo in the address" /></div></Row>
          <Row label="disabled"><Input className="w-64" disabled defaultValue="Disabled" /></Row>
          <Row label="password">
            <div className="w-64"><PasswordInput id="g-secret" label="API key" value={secret} onChange={setSecret} className={inputClass()} /></div>
          </Row>
          <Row label="with button"><Input className="w-64" placeholder="Add a word" /><Button variant="outline">Add</Button></Row>
          <Row label="textarea"><Textarea className="w-96" rows={2} placeholder="Notes, 12px" /></Row>
          <Row label="textarea lg"><Textarea size="lg" className="w-96" rows={3} defaultValue="Prompt editor text is 14px because it is long-form writing." /></Row>
        </Section>

        <Section title="Select">
          <Row label="default">
            <Select className="w-48" value={sel} onChange={setSel} options={[
              { value: 'auto', label: 'Auto' }, { value: 'zh', label: 'Chinese' }, { value: 'en', label: 'English', hint: 'en-US' }, { value: 'ja', label: 'Japanese' },
            ]} />
          </Row>
          <Row label="grouped">
            <Select className="w-64" value={sel} onChange={setSel} options={[
              { value: 'auto', label: 'whisper-large-v3', group: 'OpenAI' }, { value: 'zh', label: 'gpt-4o-transcribe', group: 'OpenAI' },
              { value: 'en', label: 'gemini-2.5-flash', group: 'Google' }, { value: 'ja', label: 'voxtral-small', group: 'Mistral' },
            ]} />
          </Row>
          <Row label="placeholder"><Select className="w-48" value="" onChange={() => {}} options={[{ value: 'a', label: 'Option' }]} placeholder="Choose…" /></Row>
          <Row label="disabled"><Select className="w-48" disabled value="auto" onChange={() => {}} options={[{ value: 'auto', label: 'Auto' }]} /></Row>
        </Section>

        <Section title="Segmented and switch">
          <Row label="track">
            <Segmented variant="track" size="sm" label="Filter" value={seg} onChange={setSeg} options={[{ value: 'all', label: 'All' }, { value: 'starred', label: 'Starred' }, { value: 'empty', label: 'Empty' }]} />
          </Row>
          <Row label="plain sm">
            <Segmented size="sm" label="Language" value={seg2} onChange={setSeg2} options={[{ value: 'auto', label: 'Auto' }, { value: 'zh', label: 'Chinese' }, { value: 'en', label: 'English' }, { value: 'x', label: 'Disabled', disabled: true }]} />
          </Row>
          <Row label="plain md">
            <Segmented label="Language" value={seg2} onChange={setSeg2} options={[{ value: 'auto', label: 'Auto' }, { value: 'zh', label: 'Chinese' }, { value: 'en', label: 'English' }]} />
          </Row>
          <Row label="switch">
            <Switch checked={on} onChange={() => setOn(!on)} label="On" />
            <Switch checked={off} onChange={() => setOff(!off)} label="Off" />
            <Switch checked onChange={() => {}} disabled label="Disabled" />
            <Switch size="sm" checked={on} onChange={() => setOn(!on)} label="Small" />
          </Row>
        </Section>

        <Section title="Choice card" note="one selected style everywhere">
          <div role="radiogroup" aria-label="Mode" className="grid gap-3 sm:grid-cols-3">
            {[['local', 'Local', 'Runs on this computer'], ['cloud', 'Cloud API', 'Your own provider key'], ['server', 'Server', 'A server you host']].map(([id, name, desc]) => (
              <ChoiceCard key={id} selected={choice === id} onClick={() => setChoice(id)}>
                <div className="flex items-center gap-1.5 text-sm">
                  {choice === id && <CheckCircle2 className="h-4 w-4 shrink-0 text-success-strong" aria-hidden />}
                  {name}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{desc}</div>
              </ChoiceCard>
            ))}
          </div>
          <div className="mt-3"><ChoiceCard selected={false} disabled className="w-56"><div className="text-sm">Disabled</div></ChoiceCard></div>
        </Section>

        <Section title="Feedback">
          <div className="space-y-2">
            <Feedback tone="success" message="Saved. Connection works." />
            <Feedback tone="info" message="Audio is sent to the server and not kept." />
            <Feedback tone="warning" message="No microphone selected, using the system default." actions={[{ label: 'Choose microphone', onClick: () => {} }]} />
            <Feedback tone="error" message="Could not connect." detail="HTTP 403 Forbidden — check the address and key" actions={[{ label: 'Retry', onClick: () => {} }]} />
          </div>
        </Section>

        <Section title="Small pieces">
          <Row label="key cap"><span className="text-sm text-muted-foreground">Press <Kbd size="text">Right Alt</Kbd> to start, <Kbd>Esc</Kbd> to cancel, <Kbd>Ctrl</Kbd> <Kbd>Alt</Kbd> <Kbd>T</Kbd> to translate</span></Row>
          <Row label="tooltip"><Tooltip content="Dark tooltip"><Button variant="outline">Hover me</Button></Tooltip><Tooltip variant="light" content="Light tooltip with a longer explanation"><Button variant="outline">Hover me</Button></Tooltip><InfoTip content="Explanation tucked behind the icon" label="Example" /></Row>
          <Row label="modal"><Button variant="outline" onClick={() => setModal(true)}>Open modal</Button></Row>
          <Row label="card">
            <Card className="w-64"><CardContent className="flex items-center gap-4 p-5"><div className="rounded-lg bg-secondary p-2.5"><Mic className="h-5 w-5 text-muted-foreground" /></div><div><p className="text-xs text-muted-foreground">Words dictated</p><p className="text-2xl font-semibold leading-8 tabular-nums">12,480</p></div></CardContent></Card>
          </Row>
        </Section>

        <Section title="Settings layout">
          <div className="space-y-10">
            <SettingsGroup icon={AudioLines} title="Group heading" description="One sentence shared by the whole group.">
              <SettingsRow title="Row with a switch" description="A one-line description" control={<Switch checked={on} onChange={() => setOn(!on)} label="" />} />
              <SettingsRow title="Row with a select" description="Controls share one column width" wideControl control={<Select className="w-full" value={sel} onChange={setSel} options={[{ value: 'auto', label: 'Auto' }, { value: 'zh', label: 'Chinese' }]} />} />
              <SettingsRow title="Row with buttons" wideControl control={<div className="flex w-full justify-end gap-2"><Button variant="outline" size="xs">Export</Button><Button variant="outline" size="xs">Import</Button></div>} />
              <SettingsRow title="Muted row" muted description="Not in effect right now" control={<Switch checked={false} onChange={() => {}} disabled label="" />} />
            </SettingsGroup>
            <SettingsCollapsibleGroup icon={Settings2} title="Advanced" summary="Context, hot words, short phrases">
              <SettingsRow title="Inside a collapsible group" control={<Switch checked={off} onChange={() => setOff(!off)} label="" />} />
            </SettingsCollapsibleGroup>
          </div>
        </Section>
      </div>

      {modal && (
        <Modal title="Dialog title" onClose={() => setModal(false)} panelClassName="w-[440px]">
          <p className="mt-2 text-sm text-muted-foreground">Dialog body text. Buttons sit at the bottom right, primary action last.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModal(false)}>Cancel</Button>
            <Button onClick={() => setModal(false)}>Confirm</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
