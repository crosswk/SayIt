// Dev-only: layout options page. Open /dev-preview/variants.html?theme=light|dark|claude
import './mock'
import '../src/index.css'
import { createRoot } from 'react-dom/client'
import LayoutVariants from '../src/dev/LayoutVariants'
import { applyTheme } from '../src/themes'
import { setLocale } from '../src/i18n'

applyTheme(new URLSearchParams(location.search).get('theme') || 'light')
setLocale('zh-CN')
createRoot(document.getElementById('root')!).render(<LayoutVariants />)
