//! 本地识别的引擎进程。
//!
//! 所有会碰显卡驱动的 native 代码（注册后端、列设备、加载、推理）都在一个子进程里跑：
//! 同一个 SayIt 可执行文件带 [`WORKER_ARG`] 重新启动。显卡驱动崩溃、`GGML_ASSERT`、卡死
//! 只会带走子进程；主程序换一档配置重来（见 `supervisor` 的降级阶梯），用户最多多等一会儿。
//!
//! 起因是 issue #123：RTX 4060 笔记本加载模型时崩在 nvoglv64.dll，整个 SayIt 跟着退出，
//! 而本地模式启动就预加载，于是每次打开都崩。进程内的 `Result` 回落接不住访问违例。
//! 做法参考了 transcribe.cpp 作者的应用 Handy 的 engine_supervisor
//! （github.com/cjpais/Handy，MIT）。
//!
//! - `protocol`：父子进程之间的帧格式。
//! - `worker`：子进程。
//! - `process`：父进程这头的子进程句柄（收发、超时、崩溃日志）。
//! - `supervisor`：什么时候起进程、出错后换哪一档。
//! - `health`：哪台机器、哪个模型出过显卡崩溃，重启后记得。

pub mod health;
pub mod process;
pub mod protocol;
pub mod supervisor;
pub mod worker;

#[cfg(test)]
mod process_tests;

/// 第一个参数是它时，进程只当引擎进程用。
pub const WORKER_ARG: &str = "--asr-worker";

/// `main` 开头判断，必须早于日志、数据库、单实例插件和 Tauri。
pub fn is_worker_invocation() -> bool {
    std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == WORKER_ARG)
}
