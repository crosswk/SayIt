//! 父进程这头：起引擎进程、收发、超时、崩溃时把它最后说的话写进日志。

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use transcribe_cpp::CancelToken;

use super::protocol::{encode_message, read_message, Request, Response};
use super::supervisor::{into_result, Exited, Failure, Level, Link, Spawner};
use super::worker::{CRASH_MARK, LEVEL_ENV, LOG_PREFIX};
use super::WORKER_ARG;

/// 留给崩溃报告的最近输出行数。
const TAIL_LINES: usize = 80;
/// 一个进程最多往 sayit.log 转这么多行，之后只留在 tail 里。
/// 降档重试时开了加载器日志，没有上限的话一次能刷几百上千行。
const FORWARD_CAP: usize = 400;
/// 关掉 stdin 后等它自己退出的时间。
const SHUTDOWN_GRACE: Duration = Duration::from_secs(2);
/// 等响应时多久看一次打断标志。
const POLL: Duration = Duration::from_millis(20);

pub struct ProcessSpawner {
    exe: PathBuf,
}

impl ProcessSpawner {
    pub fn new(exe: PathBuf) -> Self {
        Self { exe }
    }
}

impl Spawner for ProcessSpawner {
    fn spawn(&self, level: Level, diagnose: bool) -> Result<Box<dyn Link>, Failure> {
        let mut command = Command::new(&self.exe);
        command
            .arg(WORKER_ARG)
            .env(LEVEL_ENV, level.name())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (key, value) in level.env() {
            command.env(key, value);
        }
        if diagnose {
            for (key, value) in Level::diagnostic_env() {
                command.env(key, value);
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            // Mirillis Action's Vulkan capture layer can crash model loading in this headless worker.
            // Use its manifest's opt-out so other Vulkan layers remain available.
            command
                .env("DISABLE_MIRILLIS_LAYER", "1")
                .creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = command
            .spawn()
            .map_err(|e| Failure::Spawn(format!("could not start the engine process: {e}")))?;
        let pid = child.id();
        let (Some(mut stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            let _ = child.kill();
            return Err(Failure::Spawn("the engine process has no pipes".into()));
        };

        // 写放在单独线程：子进程卡住不读 stdin 时，大帧会把调用线程堵死
        let (frames_tx, frames) = mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || write_frames(&mut stdin, frames));

        let (response_tx, responses) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_message::<Response>(&mut reader) {
                    Ok(Some((response, _))) => {
                        if response_tx.send(response).is_err() {
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(e) => {
                        log::error!("[asr-engine] protocol error from pid {}: {}", pid, e);
                        break;
                    }
                }
            }
        });

        let tail = Arc::new(Mutex::new(VecDeque::with_capacity(TAIL_LINES)));
        let (done_tx, stderr_done) = mpsc::channel();
        {
            let tail = Arc::clone(&tail);
            std::thread::spawn(move || {
                let mut forwarded = 0usize;
                // 按字节切行：native 代码可能输出非 UTF-8（比如 ANSI 代码页的路径）
                for line in BufReader::new(stderr).split(b'\n') {
                    let Ok(line) = line else { break };
                    let line = String::from_utf8_lossy(&line).trim_end_matches('\r').to_string();
                    // Vulkan 加载器扫注册表的逐项记录占了它一半以上的输出，没有排查价值
                    if line.is_empty() || line.contains("windows_get_device_registry") {
                        continue;
                    }
                    if forwarded < FORWARD_CAP {
                        forwarded += 1;
                        forward(&line);
                        if forwarded == FORWARD_CAP {
                            log::info!("[asr-engine] further output from pid {} is only kept for crash reports", pid);
                        }
                    }
                    if let Ok(mut tail) = tail.lock() {
                        if tail.len() == TAIL_LINES {
                            tail.pop_front();
                        }
                        tail.push_back(line);
                    }
                }
                let _ = done_tx.send(());
            });
        }

        log::info!("[asr-engine] started pid={} level={} diagnose={}", pid, level.name(), diagnose);
        Ok(Box::new(ProcessLink {
            child,
            frames: Some(frames_tx),
            responses,
            stderr_done,
            tail,
        }))
    }
}

fn write_frames(stdin: &mut ChildStdin, frames: mpsc::Receiver<Vec<u8>>) {
    for frame in frames {
        if stdin.write_all(&frame).and_then(|()| stdin.flush()).is_err() {
            break;
        }
    }
}

/// 把子进程 stderr 的一行写进 sayit.log。结构化的行保留级别，其余是 native 原样输出。
fn forward(line: &str) {
    if let Some(rest) = line.strip_prefix(LOG_PREFIX) {
        let mut parts = rest.splitn(3, '\t');
        if let (Some(level), Some(target), Some(message)) = (parts.next(), parts.next(), parts.next()) {
            let level = level.parse::<log::Level>().unwrap_or(log::Level::Info);
            // 降档重试时子进程开的是 debug，主程序的日志级别是 info：这些行正是要留下的
            let level = level.min(log::Level::Info);
            log::log!(target: "asr_engine", level, "[{}] {}", target, message);
            return;
        }
    }
    log::info!(target: "asr_engine", "{}", line);
}

struct ProcessLink {
    child: Child,
    frames: Option<mpsc::Sender<Vec<u8>>>,
    responses: mpsc::Receiver<Response>,
    stderr_done: mpsc::Receiver<()>,
    tail: Arc<Mutex<VecDeque<String>>>,
}

impl ProcessLink {
    fn send(&self, request: &Request, pcm: &[f32]) -> Result<bool, Failure> {
        let frame = encode_message(request, pcm)
            .map_err(|e| Failure::Remote(format!("could not encode the request: {e}")))?;
        Ok(self.frames.as_ref().is_some_and(|f| f.send(frame).is_ok()))
    }

    /// stdout 断了：收退出码和最后的输出，记下来。
    fn died(&mut self) -> Failure {
        let _ = self.stderr_done.recv_timeout(Duration::from_secs(1));
        let status = match wait_exit(&mut self.child, Duration::from_secs(1)) {
            Some(status) => describe_exit(status),
            None => {
                let _ = self.child.kill();
                "closed its output without exiting".to_string()
            }
        };
        let tail = self.native_tail();
        log::error!(
            "[asr-engine] pid={} died: {}. Last output:\n{}",
            self.child.id(),
            status,
            tail.join("\n")
        );
        let crash = tail.iter().rev().find_map(|l| l.strip_prefix(CRASH_MARK));
        Failure::Crashed(match crash {
            Some(detail) => format!("{status};{detail}"),
            None => status,
        })
    }

    fn native_tail(&self) -> Vec<String> {
        self.tail
            .lock()
            .map(|t| t.iter().map(|l| l.trim_start_matches(LOG_PREFIX).to_string()).collect())
            .unwrap_or_default()
    }
}

impl Link for ProcessLink {
    fn call(
        &mut self,
        request: &Request,
        pcm: &[f32],
        timeout: Duration,
        cancel: Option<&CancelToken>,
    ) -> Result<Response, Failure> {
        if !self.send(request, pcm)? {
            return Err(self.died());
        }
        let deadline = Instant::now() + timeout;
        let mut cancel_sent = false;
        loop {
            if let (false, Some(token), Request::Run { id, .. }) = (cancel_sent, cancel, request) {
                if token.is_cancelled() {
                    cancel_sent = true;
                    let _ = self.send(&Request::Cancel { id: *id }, &[]);
                }
            }
            match self.responses.recv_timeout(POLL) {
                Ok(response) => return into_result(response),
                Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() < deadline => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    let _ = self.child.kill();
                    log::error!(
                        "[asr-engine] pid={} did not answer within {:?}; killed it. Last output:\n{}",
                        self.child.id(),
                        timeout,
                        self.native_tail().join("\n")
                    );
                    return Err(Failure::Hung(timeout));
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(self.died()),
            }
        }
    }

    fn pid(&self) -> Option<u32> {
        Some(self.child.id())
    }

    fn exited(&mut self) -> Option<Exited> {
        let status = self.child.try_wait().ok().flatten()?;
        Some(Exited { crashed: is_crash(status), detail: describe_exit(status) })
    }
}

/// 自己崩的还是被别人结束的。任务管理器 / taskkill 结束进程的退出码是 1。
fn is_crash(status: ExitStatus) -> bool {
    #[cfg(windows)]
    {
        // 异常码（0xC0000005 访问违例、0xC0000409 fastfail），或 CRT 的 abort()（3）
        status.code().is_some_and(|c| c as u32 >= 0xC000_0000 || c == 3)
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        matches!(
            status.signal(),
            Some(libc::SIGSEGV | libc::SIGBUS | libc::SIGABRT | libc::SIGILL | libc::SIGFPE)
        )
    }
}

impl Drop for ProcessLink {
    fn drop(&mut self) {
        // 丢掉 sender → 写线程结束并关掉 stdin → 子进程读到 EOF 退出
        self.frames.take();
        if wait_exit(&mut self.child, SHUTDOWN_GRACE).is_none() {
            log::warn!("[asr-engine] pid={} did not exit; killing it", self.child.id());
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn wait_exit(child: &mut Child, timeout: Duration) -> Option<ExitStatus> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => return None,
        }
    }
}

/// Windows 上异常码是个负的 i32，按十六进制打出来才认得出（0xC0000005 = 访问违例）。
fn describe_exit(status: ExitStatus) -> String {
    match status.code() {
        Some(code) if cfg!(windows) => format!("exit code 0x{:08X}", code as u32),
        _ => status.to_string(),
    }
}
