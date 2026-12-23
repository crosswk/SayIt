# dev-preview

Renders the real SayIt app shell in a plain browser with fake Tauri IPC, for reviewing UI changes
without building the desktop app. Not part of the production build.

```
npx vite --port 1499 --strictPort
# open http://localhost:1499/dev-preview/index.html?theme=light#/history
```

Query params: `theme=light|dark|claude`, `lang=zh-CN|en`, `empty`, `aioff`, `mode=local|cloud_api|server`, `igpu`, `whatsnew` (the what's-new card),
`showcase` (fuller demo data used for the README screenshots, see `showcase.ts`).

README screenshots: with vite running, `node dev-preview/readme-shots.mjs http://localhost:1499` rewrites
`docs/images/readme/*-{zh,en}.png` (add `--only=history-zh` for one).
Routes (after `#`): `/`, `/history`, `/hotwords`, `/voice-engine`, `/ai-instructions`, `/ai-service`, `/settings`, `/about`.

Component gallery: `http://localhost:1499/dev-preview/gallery.html?theme=light` — every base component in every state
(source: `src/dev/UiGallery.tsx`). Add new components there.

Data is fake and anything that needs the native side (recording, downloads, connection tests) does nothing.
