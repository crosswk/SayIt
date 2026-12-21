//! 默认内置麦克风的 Audio Queue 输入。每次录音单独创建，不在空闲时持有麦克风。
//! 队列和设备检查属于录音工作线程，AudioToolbox 的回调只复制 PCM 并回收缓冲区。

use super::{audio, cf::CfOwned, ffi::*, permissions};
use std::cell::Cell;
use std::ffi::c_void;
use std::mem::size_of;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};

const BUFFER_BYTES: u32 = 256 * 2; // 16 ms，16 kHz 单声道 S16LE
const BUFFER_COUNT: usize = 4;
const BACKLOG: usize = 64; // 工作线程最多积压约 1 秒，不允许无限增大
const BUILT_IN: u32 = fourcc(b"bltn");
const DEVICE_UID: u32 = fourcc(b"uid ");
const CURRENT_DEVICE: u32 = fourcc(b"aqcd");
const IS_RUNNING: u32 = fourcc(b"aqrn");

// 若系统既不能停止也不能释放，不能再宣称麦克风可用或允许第二个采集器启动。
static RELEASE_FAILED: AtomicBool = AtomicBool::new(false);

pub fn release_failed() -> bool {
    RELEASE_FAILED.load(Ordering::Acquire)
}

// CoreAudioBaseTypes.h / AudioQueue.h。时间戳和压缩包描述符只传指针，不解引用。
#[repr(C)]
struct StreamDescription {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

const PCM: StreamDescription = StreamDescription {
    sample_rate: 16_000.0,
    format_id: fourcc(b"lpcm"),
    format_flags: (1 << 2) | (1 << 3), // SignedInteger | Packed，未置 BigEndian
    bytes_per_packet: 2,
    frames_per_packet: 1,
    bytes_per_frame: 2,
    channels_per_frame: 1,
    bits_per_channel: 16,
    reserved: 0,
};

#[repr(C)]
struct QueueBuffer {
    capacity: u32,
    data: *mut u8,
    byte_size: u32,
    user_data: *mut c_void,
    packet_description_capacity: u32,
    packet_descriptions: *mut c_void,
    packet_description_count: u32,
}

type QueueRef = *mut c_void;
type InputCallback = unsafe extern "C" fn(
    *mut c_void, QueueRef, *mut QueueBuffer, *const c_void, u32, *const c_void,
);

#[link(name = "AudioToolbox", kind = "framework")]
extern "C" {
    fn AudioQueueNewInput(
        format: *const StreamDescription, callback: InputCallback, context: *mut c_void,
        run_loop: CFRunLoopRef, mode: CFStringRef, flags: u32, out: *mut QueueRef,
    ) -> OSStatus;
    fn AudioQueueSetProperty(queue: QueueRef, id: u32, value: *const c_void, size: u32) -> OSStatus;
    fn AudioQueueGetProperty(queue: QueueRef, id: u32, value: *mut c_void, size: *mut u32) -> OSStatus;
    fn AudioQueueAllocateBuffer(queue: QueueRef, size: u32, out: *mut *mut QueueBuffer) -> OSStatus;
    fn AudioQueueEnqueueBuffer(
        queue: QueueRef, buffer: *mut QueueBuffer, packet_count: u32, packets: *const c_void,
    ) -> OSStatus;
    fn AudioQueueStart(queue: QueueRef, time: *const c_void) -> OSStatus;
    fn AudioQueueStop(queue: QueueRef, immediate: Boolean) -> OSStatus;
    fn AudioQueueDispose(queue: QueueRef, immediate: Boolean) -> OSStatus;
}

struct CallbackState {
    tx: SyncSender<Vec<u8>>,
    stopping: AtomicBool,
    failed: AtomicBool,
}

impl CallbackState {
    fn new(tx: SyncSender<Vec<u8>>) -> Self {
        Self { tx, stopping: AtomicBool::new(false), failed: AtomicBool::new(false) }
    }

    // 工作线程通过 failed() 获悉错误，音频回调不等待消费者或执行 IPC。
    fn forward(&self, pcm: &[u8]) -> bool {
        if self.tx.try_send(pcm.to_vec()).is_err() {
            self.failed.store(true, Ordering::Release);
            return false;
        }
        true
    }
}

unsafe extern "C" fn input_callback(
    context: *mut c_void, queue: QueueRef, buffer: *mut QueueBuffer,
    _time: *const c_void, _packets: u32, _descriptions: *const c_void,
) {
    // context 是 open 中传入的 Arc 内部地址，直到工作线程同步 Dispose 完成才释放。
    let state = unsafe { &*context.cast::<CallbackState>() };
    if state.stopping.load(Ordering::Acquire) || state.failed.load(Ordering::Acquire) {
        return;
    }
    let Some(buf) = (unsafe { buffer.as_ref() }) else {
        state.failed.store(true, Ordering::Release);
        return;
    };
    let len = buf.byte_size;
    if buf.data.is_null() || len == 0 || len > buf.capacity || len > BUFFER_BYTES || len % 2 != 0 {
        state.failed.store(true, Ordering::Release);
        return;
    }
    // 该缓冲区只在本回调拥有，重新入队后不能再读。
    let pcm = unsafe { std::slice::from_raw_parts(buf.data, len as usize) };
    if !state.forward(pcm) || state.stopping.load(Ordering::Acquire) {
        return;
    }
    if unsafe { AudioQueueEnqueueBuffer(queue, buffer, 0, ptr::null()) } != 0 {
        state.failed.store(true, Ordering::Release);
    }
}

/// QueueRef 是裸指针，故此对象不可 Send/Sync。只有创建者能停止、释放队列。
pub struct InputQueue {
    raw: QueueRef,
    state: Arc<CallbackState>,
    device: AudioObjectID,
    uid: CfOwned,
    last_check: Cell<Instant>,
}

impl InputQueue {
    pub fn failed(&self) -> bool {
        if self.state.failed.load(Ordering::Acquire) {
            return true;
        }
        // 当前设备已固定到 UID。系统默认麦变化、设备消失或队列意外停止时结束本次录音。
        // IsRunning 是异步变化的，启动时不立即查询。
        if self.last_check.get().elapsed() >= Duration::from_millis(500) {
            self.last_check.set(Instant::now());
            let mut running: u32 = 0;
            let mut size = size_of::<u32>() as u32;
            let status = unsafe {
                AudioQueueGetProperty(self.raw, IS_RUNNING, ptr::addr_of_mut!(running).cast(), &mut size)
            };
            if status != 0 || running == 0 || audio::default_device(true) != Some(self.device) {
                self.state.failed.store(true, Ordering::Release);
                return true;
            }
        }
        false
    }
}

impl Drop for InputQueue {
    fn drop(&mut self) {
        self.state.stopping.store(true, Ordering::Release);
        // Stop(true) 期间仍可能回调。Dispose(true) 在非回调线程同步销毁队列和全部缓冲区，
        // 返回成功后才允许释放 context。部分初始化失败也经同一路径收尾。
        unsafe {
            let stop = AudioQueueStop(self.raw, 1);
            let status = AudioQueueDispose(self.raw, 1);
            if status != 0 {
                // 无法确认回调已终止时保留禁用的上下文，避免迟到的系统回调解引用悬空指针。
                std::mem::forget(Arc::clone(&self.state));
                if stop != 0 {
                    RELEASE_FAILED.store(true, Ordering::Release);
                }
                log::warn!("AudioQueueDispose failed ({status})");
            }
        }
    }
}

fn check(status: OSStatus, operation: &str) -> Result<(), String> {
    if status == 0 { Ok(()) } else { Err(format!("{operation} failed ({status})")) }
}

fn device_uid(device: AudioObjectID) -> Result<CfOwned, String> {
    let property = AudioObjectPropertyAddress {
        mSelector: DEVICE_UID,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain,
    };
    let mut uid: CFStringRef = ptr::null();
    let mut size = size_of::<CFStringRef>() as u32;
    let status = unsafe {
        AudioObjectGetPropertyData(
            device, &property, 0, ptr::null(), &mut size, ptr::addr_of_mut!(uid).cast(),
        )
    };
    check(status, "Read input device UID")?;
    // kAudioDevicePropertyDeviceUID 的 CFStringRef 由调用方释放。
    unsafe { CfOwned::from_create(uid) }.ok_or_else(|| "Missing input device UID".into())
}

/// 只使用已获授权的默认内置输入，不弹系统授权窗口，不改变默认设备。
pub fn open() -> Result<(InputQueue, Receiver<Vec<u8>>), String> {
    if permissions::microphone_status() != "authorized" {
        return Err("Microphone access not authorized".into());
    }
    let device = audio::default_device(true)
        .filter(|&id| audio::transport_type(id) == Some(BUILT_IN))
        .ok_or("Default input is not a built-in microphone")?;
    let uid = device_uid(device)?;
    let (tx, rx) = sync_channel(BACKLOG);
    let state = Arc::new(CallbackState::new(tx));
    let mut raw: QueueRef = ptr::null_mut();
    let status = unsafe {
        AudioQueueNewInput(
            &PCM, input_callback, Arc::as_ptr(&state).cast_mut().cast(),
            ptr::null_mut(), ptr::null(), 0, &mut raw,
        )
    };
    check(status, "AudioQueueNewInput")?;
    if raw.is_null() {
        return Err("AudioQueueNewInput returned a null queue".into());
    }
    let queue = InputQueue { raw, state, device, uid, last_check: Cell::new(Instant::now()) };

    // 不让队列跟随系统自动切换到别的设备。属性的值是 CFStringRef，传其地址。
    let uid_ref = queue.uid.as_ptr();
    unsafe {
        check(AudioQueueSetProperty(
            raw, CURRENT_DEVICE, ptr::addr_of!(uid_ref).cast(), size_of::<CFStringRef>() as u32,
        ), "Bind built-in microphone")?;
        for _ in 0..BUFFER_COUNT {
            let mut buffer = ptr::null_mut();
            check(AudioQueueAllocateBuffer(raw, BUFFER_BYTES, &mut buffer), "AudioQueueAllocateBuffer")?;
            if buffer.is_null() {
                return Err("AudioQueueAllocateBuffer returned null".into());
            }
            check(AudioQueueEnqueueBuffer(raw, buffer, 0, ptr::null()), "AudioQueueEnqueueBuffer")?;
        }
        if audio::default_device(true) != Some(device) {
            return Err("Default microphone changed during setup".into());
        }
        check(AudioQueueStart(raw, ptr::null()), "AudioQueueStart")?;
    }
    if audio::default_device(true) != Some(device) {
        return Err("Default microphone changed during startup".into());
    }
    queue.last_check.set(Instant::now());
    Ok((queue, rx))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_and_queue_buffer_match_macos_64_bit_abi() {
        assert_eq!(size_of::<StreamDescription>(), 40);
        assert_eq!(size_of::<QueueBuffer>(), 56);
        assert_eq!(std::mem::offset_of!(QueueBuffer, data), 8);
        assert_eq!(std::mem::offset_of!(QueueBuffer, byte_size), 16);
        assert_eq!(PCM.format_id, 0x6c70636d);
        assert_eq!(PCM.format_flags, 12);
        assert_eq!(BUFFER_BYTES / PCM.bytes_per_frame, 256);
    }

    #[test]
    fn callback_copies_samples_and_reports_backpressure_or_disconnect() {
        let (tx, rx) = sync_channel(1);
        let state = CallbackState::new(tx);
        let mut frame = [0, 1, 2, 3];
        assert!(state.forward(&frame));
        frame.fill(0);
        assert!(!state.forward(&frame));
        assert!(state.failed.load(Ordering::Acquire));
        assert_eq!(rx.try_recv().unwrap(), vec![0, 1, 2, 3]);

        let (tx, rx) = sync_channel(1);
        let state = CallbackState::new(tx);
        drop(rx);
        assert!(!state.forward(&frame));
        assert!(state.failed.load(Ordering::Acquire));
    }
}
