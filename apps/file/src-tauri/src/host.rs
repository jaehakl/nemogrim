//! 문서를 해석하는 자식 프로세스와 JSON 한 줄씩 주고받는다.
//!
//! 자식이 멈추면 시간 제한 뒤에 끝내고 다음 요청 때 새로 띄운다. 앱이 어떤 식으로 끝나든
//! 자식이 남지 않도록 Job Object에 묶는다.
use std::io::{BufRead, BufReader, Write};
use std::os::windows::{io::AsRawHandle, process::CommandExt};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use windows::Win32::Foundation::{HANDLE, LPARAM, WPARAM};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
use windows::Win32::System::Threading::{CREATE_NO_WINDOW, GetCurrentThreadId};
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const INTERRUPTED: &str = "취소되었습니다";

struct Pipes {
    stdin: ChildStdin,
    replies: Receiver<String>,
}

pub struct Host {
    role: &'static str,
    /// 요청 하나가 끝날 때까지 잡고 있는다.
    pipes: Mutex<Option<Pipes>>,
    /// 요청 중에도 끝낼 수 있도록 따로 둔다.
    child: Mutex<Option<Child>>,
    busy_since: Mutex<Option<Instant>>,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Host {
    pub const fn new(role: &'static str) -> Self {
        Self { role, pipes: Mutex::new(None), child: Mutex::new(None), busy_since: Mutex::new(None) }
    }

    fn start(&self) -> Result<Pipes, String> {
        let mut command = Command::new(std::env::current_exe().map_err(|error| error.to_string())?);
        command.arg(format!("--host={}", self.role)).creation_flags(CREATE_NO_WINDOW.0);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let mut child = command.spawn().map_err(|error| format!("미리보기 프로세스를 시작하지 못했습니다: {error}"))?;
        assign_to_job(&child);
        let stdin = child.stdin.take().ok_or("stdin이 없습니다")?;
        let stdout = child.stdout.take().ok_or("stdout이 없습니다")?;
        let (sender, replies) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        *lock(&self.child) = Some(child);
        Ok(Pipes { stdin, replies })
    }

    pub fn process_id(&self) -> Option<u32> {
        lock(&self.child).as_ref().map(Child::id)
    }

    /// 다음 요청이 기다리지 않도록 미리 띄운다.
    pub fn warm_up(&self) {
        let mut pipes = lock(&self.pipes);
        if (pipes.is_none() || !self.is_running())
            && let Ok(started) = self.start()
        {
            *pipes = Some(started);
        }
    }

    pub fn is_running(&self) -> bool {
        lock(&self.child).as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
    }

    /// 요청을 보내고 답을 기다린다. `wanted`가 거짓이면 차례가 왔을 때 보내지 않고 그만둔다.
    pub fn call(&self, request: &Value, timeout: Duration, wanted: impl Fn() -> bool) -> Result<Value, String> {
        let mut pipes = lock(&self.pipes);
        if !wanted() {
            return Err(INTERRUPTED.into());
        }
        // 쉬는 동안 죽었으면 새로 띄운다.
        if pipes.is_none() || !self.is_running() {
            *pipes = Some(self.start()?);
        }
        *lock(&self.busy_since) = Some(Instant::now());
        let result = pipes.as_mut().map_or_else(|| Err(INTERRUPTED.into()), |pipes| exchange(pipes, request, timeout));
        *lock(&self.busy_since) = None;
        match result {
            Ok(reply) => match reply.get("error").and_then(Value::as_str) {
                Some(message) => Err(message.to_owned()),
                None => Ok(reply.get("ok").cloned().unwrap_or(Value::Null)),
            },
            Err(message) => {
                // 답을 못 받은 자식은 상태를 믿을 수 없으므로 버린다.
                *pipes = None;
                self.stop();
                Err(message)
            }
        }
    }

    /// 앞 요청이 오래 걸리고 있으면 끝내서 새 요청을 막지 않게 한다.
    pub fn interrupt_if_stuck(&self, after: Duration) {
        if lock(&self.busy_since).is_some_and(|since| since.elapsed() > after) {
            self.stop();
        }
    }

    /// 앱을 닫을 때 쓴다. 열어 둔 문서를 놓을 시간을 주어 Word 같은 프로그램이 뒤에 남지 않게 한다.
    pub fn close(&self) {
        // 요청을 처리하는 중이면 기다리지 않는다.
        if let Ok(mut pipes) = self.pipes.try_lock() {
            // 입력이 닫히면 자식이 정리하고 스스로 끝난다.
            *pipes = None;
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(3) {
                match lock(&self.child).as_mut().map(Child::try_wait) {
                    Some(Ok(None)) => std::thread::sleep(Duration::from_millis(20)),
                    _ => break,
                }
            }
        }
        self.stop();
    }

    pub fn stop(&self) {
        if let Some(mut child) = lock(&self.child).take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn exchange(pipes: &mut Pipes, request: &Value, timeout: Duration) -> Result<Value, String> {
    writeln!(pipes.stdin, "{request}").and_then(|()| pipes.stdin.flush()).map_err(|_| INTERRUPTED.to_owned())?;
    match pipes.replies.recv_timeout(timeout) {
        Ok(line) => serde_json::from_str(&line).map_err(|error| error.to_string()),
        Err(RecvTimeoutError::Timeout) => Err("시간 안에 열지 못했습니다".into()),
        Err(RecvTimeoutError::Disconnected) => Err("이 문서를 여는 중 미리보기 프로세스가 끝났습니다".into()),
    }
}

fn assign_to_job(child: &Child) {
    static JOB: OnceLock<usize> = OnceLock::new();
    let job = *JOB.get_or_init(|| unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else { return 0 };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = size_of_val(&limits) as u32;
        let _ = SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size);
        job.0 as usize
    });
    if job != 0 {
        unsafe {
            let _ = AssignProcessToJobObject(HANDLE(job as *mut _), HANDLE(child.as_raw_handle()));
        }
    }
}

const REQUEST: u32 = WM_APP + 1;

/// 자식 쪽: 창을 띄우는 역할의 본체. 입력은 다른 스레드에서 읽고, `handle`은 창을 가진 이 스레드에서만 부른다.
/// 요청이 없을 때도 메시지를 처리하므로 셸 확장이 띄운 창이 살아 있다.
pub fn serve(handle: fn(&str) -> Result<Value, String>, clean_up: fn()) {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = OleInitialize(None);
        let thread = GetCurrentThreadId();
        // 스레드 메시지 큐를 먼저 만들어 두어야 첫 요청을 잃지 않는다.
        let mut message = MSG::default();
        let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                let line = Box::into_raw(Box::new(line));
                let _ = PostThreadMessageW(thread, REQUEST, WPARAM(line as usize), LPARAM(0));
            }
            let _ = PostThreadMessageW(thread, WM_QUIT, WPARAM(0), LPARAM(0));
        });
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            if message.hwnd.is_invalid() && message.message == REQUEST {
                let line = Box::from_raw(message.wParam.0 as *mut String);
                reply(handle(&line));
            } else {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
        clean_up();
        OleUninitialize();
    }
}

/// 자식 쪽: 답 한 줄을 쓴다. 부모가 사라졌으면 끝낸다.
pub fn reply(result: Result<Value, String>) {
    let line = match result {
        Ok(value) => json!({ "ok": value }),
        Err(message) => json!({ "error": message }),
    };
    let mut out = std::io::stdout().lock();
    if writeln!(out, "{line}").and_then(|()| out.flush()).is_err() {
        std::process::exit(0);
    }
}
