//! On-demand macOS dictation. The audio thread only copies PCM into a bounded queue.
//! One worker owns the device. A lost WebView must not leave the microphone active.
use crate::platform::macos::input_queue;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, Response};

const LEASE: Duration = Duration::from_secs(5);
const STALL: Duration = Duration::from_secs(2);

enum Control {
    Pulse,
    Stop,
}

static ACTIVE: Mutex<Option<(u32, mpsc::Sender<Control>)>> = Mutex::new(None);

fn control(id: u32, msg: Control) {
    let active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((owner, tx)) = active.as_ref() {
        if *owner == id {
            let _ = tx.send(msg);
        }
    }
}

fn release(id: u32) {
    let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    if active.as_ref().is_some_and(|(owner, _)| *owner == id) {
        *active = None;
    }
}

#[tauri::command]
pub fn start_native_input(webview: tauri::Webview, frames: Channel<Response>) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Only the main window may request microphone input".into());
    }
    let id = frames.id();
    let (tx, rx) = mpsc::channel();
    {
        let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        if active.is_some() || input_queue::release_failed() {
            return Err("Microphone already active".into());
        }
        *active = Some((id, tx));
    }

    // Reserve synchronously so an immediate Stop cannot overtake an async open.
    std::thread::Builder::new()
        .name("sayit-mic".into())
        .spawn(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                capture(&rx, &frames)
            }));
            release(id);
            // Same ordered channel as the PCM. Empty = released, all prior audio delivered.
            // A one-byte error cannot be confused with 16-bit PCM.
            let terminal = if input_queue::release_failed() { vec![1u8] } else { vec![] };
            let _ = frames.send(Response::new(terminal));
            if let Ok(Err(reason)) = result {
                log::warn!("Native microphone closed: {reason}");
            }
        })
        .map(|_| ())
        .map_err(|e| {
            release(id);
            e.to_string()
        })
}

#[tauri::command]
pub fn stop_native_input(webview: tauri::Webview, id: u32) {
    if webview.label() == "main" {
        control(id, Control::Stop);
    }
}

#[tauri::command]
pub fn pulse_native_input(webview: tauri::Webview, id: u32) {
    if webview.label() == "main" {
        control(id, Control::Pulse);
    }
}

fn capture(rx: &mpsc::Receiver<Control>, frames: &Channel<Response>) -> Result<(), String> {
    let mut pulse = Instant::now();
    if rx.try_iter().any(|msg| matches!(msg, Control::Stop)) {
        return Ok(());
    }
    let (queue, pcm) = input_queue::open()?;
    let mut last = Instant::now();
    let send = |bytes: Vec<u8>| frames.send(Response::new(bytes)).map_err(|e| e.to_string());
    loop {
        for msg in rx.try_iter() {
            match msg {
                Control::Pulse => pulse = Instant::now(),
                Control::Stop => {
                    drop(queue);
                    for bytes in pcm.try_iter() {
                        send(bytes)?;
                    }
                    return Ok(());
                }
            }
        }
        if pulse.elapsed() >= LEASE || last.elapsed() >= STALL {
            return Err("WebView or capture timed out".into());
        }
        if queue.failed() {
            return Err("Input device changed or queue failed".into());
        }
        match pcm.recv_timeout(Duration::from_millis(20)) {
            Ok(bytes) => {
                last = Instant::now();
                send(bytes)?;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => (),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("Input closed".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_commands_cannot_stop_or_replace_a_new_capture() {
        let (tx, rx) = mpsc::channel();
        *ACTIVE.lock().unwrap() = Some((10, tx));
        control(9, Control::Stop);
        release(9);
        control(10, Control::Pulse);
        control(10, Control::Stop);
        assert!(matches!(rx.try_recv(), Ok(Control::Pulse)));
        assert!(matches!(rx.try_recv(), Ok(Control::Stop)));
        release(10);
        assert!(ACTIVE.lock().unwrap().is_none());
    }
}
