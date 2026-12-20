// Dev-only: component gallery. Open /dev-preview/gallery.html?theme=light|dark|claude
import './mock'
import '../src/index.css'
import { createRoot } from 'react-dom/client'
import UiGallery from '../src/dev/UiGallery'
import { applyTheme } from '../src/themes'
import { setLocale } from '../src/i18n'

applyTheme(new URLSearchParams(location.search).get('theme') || 'light')
setLocale('en')
createRoot(document.getElementById('root')!).render(<UiGallery />)
