# Windows USB microphone cold-start fix

## Problem

On Windows with WebView2 and some USB microphone adapters, a fresh `getUserMedia()` stream can report a live audio track while the first roughly two seconds of PCM are all zero after SayIt has been idle. SayIt could then show a low-volume/no-signal warning even though the device recovered immediately afterward.

## Fix

- Open the selected microphone route as soon as the client starts, while the normal recorder settings are loading.
- Keep one `MediaStream` and `AudioContext` resident while SayIt is idle.
- Run the warm-up AudioWorklet through a zero-gain sink so WebView2 continues rendering the graph. Warm-up PCM is discarded and never passed to the recorder callbacks.
- Reuse the resident stream when the hotkey starts recording; after a recording, prewarm the route again for the next hotkey.
- Rebuild the route if its track ends or the selected device changes, and close tracks/contexts on window exit.
- Ignore non-voiced low-volume warnings during the first 3.5 seconds of PCM for a recording. Voiced frames still use the normal detector immediately.
- Mirror the prewarm/consume events in the main diagnostic log.

The idle path does not retain or save audio data. It only keeps the capture route alive so the next hotkey does not trigger a cold `getUserMedia()` initialization.

## Verification

From `client/`:

```bash
npm test -- --run
npm run build
npx tauri build --bundles nsis
```

The regression suite passes 55 test files and 693 tests. The Windows bundle was built with the existing Rust/MSVC toolchain and Vulkan-enabled native transcription backend.

## Limitations

A physical USB disconnect, an OS-level microphone permission change, or a WebView2 process failure can still require rebuilding the route. Those cases are detected by the normal capture error/recovery path; this change does not bypass Windows permission controls.