//! 탭마다 하나씩 두는 PowerShell 터미널.
//!
//! 셸은 `terminal.ps1`로 프롬프트를 감싸 지금 폴더(`at`), 입력 대기(`ready`), 명령 시작(`run`)을 알린다.
//! 신호는 `OSC 7711;열쇠;…` 꼴이다. 화면에 뿌려진 파일 내용이 신호를 흉내 내 목록을 엉뚱한 곳으로
//! 옮기지 못하도록 열쇠가 맞는 것만 받는다.
//! 폴더를 옮길 때는 갈 곳을 파일에 적고 숨은 단축키를 보낸다. 명령을 쳐 넣지 않으므로
//! 입력하던 글자와 명령 기록이 그대로 남는다.
use std::collections::HashMap;
use std::hash::{BuildHasher, DefaultHasher, Hasher, RandomState};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use windows::Win32::System::Console::SetConsoleCtrlHandler;

use crate::host::lock;

/// 화면이 아직 그리지 못한 출력이 이만큼 쌓이면 읽기를 멈춘다. 셸도 함께 기다린다.
const BACKLOG: usize = 512 * 1024;
/// 닫은 셸이 스스로 끝나기를 기다리는 시간
const PATIENCE: Duration = Duration::from_secs(2);
/// Ctrl+Alt+Shift+F12
const GO: &[u8] = b"\x1b[24;8~";

#[derive(Debug, Clone, serde::Serialize)]
pub struct Opened {
    pub id: u64,
    pub key: String,
}

pub enum Output {
    Data(Vec<u8>),
    Exit,
}

struct Session {
    /// 닫으면 셸과 그 안에서 돌던 콘솔 프로그램이 함께 끝난다.
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Box<dyn Write + Send>>,
    backlog: Mutex<usize>,
    drained: Condvar,
    /// 갈 폴더를 적어 두는 파일
    target: PathBuf,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    ended: AtomicBool,
}

impl Session {
    fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let mut writer = lock(&self.writer);
        writer.write_all(bytes).and_then(|()| writer.flush()).map_err(|_| "터미널이 끝났습니다".into())
    }

    fn close(&self) {
        // 읽는 쪽이 밀린 출력을 기다리고 있으면 놓아준다. 출력을 다 읽어야 콘솔이 닫힌다.
        *lock(&self.backlog) = 0;
        self.drained.notify_all();
        // 콘솔은 켜질 때 커서 위치를 묻고 답을 기다린다. 화면이 답하기 전에 닫으면 셸이 영영 남으므로 대신 답한다.
        if let Ok(mut writer) = self.writer.try_lock() {
            let _ = writer.write_all(b"\x1b[1;1R").and_then(|()| writer.flush());
        }
        drop(lock(&self.master).take());
        let _ = std::fs::remove_file(&self.target);
    }

    /// 닫은 뒤에도 남아 있는 셸을 끝낸다. 셸에서 띄운 다른 프로그램은 건드리지 않는다.
    fn finish(&self, deadline: Instant) {
        while !self.ended.load(Ordering::Acquire) {
            if Instant::now() > deadline {
                let _ = lock(&self.killer).kill();
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU64,
    /// 닫은 것도 셸이 끝날 때까지 남겨 둔다. 그래야 바로 앱을 닫아도 `close_all`이 챙긴다.
    sessions: Arc<Mutex<HashMap<u64, Arc<Session>>>>,
    /// 앱이 닫히는 중이라 더 켜지 않는다.
    closing: AtomicBool,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

fn root(name: &str) -> PathBuf {
    std::env::var_os(name).map(PathBuf::from).unwrap_or_default()
}

/// 설치된 PowerShell 7
pub fn modern() -> Option<PathBuf> {
    Some(root("ProgramFiles").join("PowerShell\\7\\pwsh.exe")).filter(|path| path.is_file())
}

/// 따로 고르지 않았으면 PowerShell 7을 먼저 쓴다. 고른 것이 없어졌으면 Windows에 든 것을 쓴다.
fn shell(choice: &str, modern: Option<PathBuf>) -> PathBuf {
    modern
        .filter(|_| choice != "windows")
        .unwrap_or_else(|| root("SystemRoot").join("System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
}

/// 셸이 처음 켜질 때 `terminal.cs`를 컴파일해 둘 자리. 내용이 바뀌면 이름도 바뀐다.
fn library(scratch: &Path) -> Result<PathBuf, String> {
    let source = include_str!("terminal.cs");
    let mut hasher = DefaultHasher::new();
    hasher.write(source.as_bytes());
    let library = scratch.join(format!("out-{:016x}.dll", hasher.finish()));
    if !library.is_file() {
        std::fs::write(library.with_extension("cs"), source).map_err(|error| error.to_string())?;
    }
    Ok(library)
}

impl Terminals {
    fn find(&self, id: u64) -> Result<Arc<Session>, String> {
        lock(&self.sessions).get(&id).cloned().ok_or_else(|| "없는 터미널입니다".into())
    }

    /// `scratch`에는 갈 폴더를 적는 작은 파일을 둔다.
    pub fn open(
        &self,
        scratch: &Path,
        folder: Option<&str>,
        choice: &str,
        (cols, rows): (u16, u16),
        sink: impl Fn(Output) + Send + 'static,
    ) -> Result<Opened, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".into());
        std::fs::create_dir_all(scratch).map_err(|error| error.to_string())?;
        let target = scratch.join(format!("terminal-{}-{id}.txt", std::process::id()));
        std::fs::write(&target, folder.unwrap_or(&home)).map_err(|error| error.to_string())?;
        let key = format!("{:016x}", RandomState::new().hash_one(id));
        let quote = |path: &Path| path.to_string_lossy().replace('\'', "''");
        let mut script = include_str!("terminal.ps1")
            .replace("%FILE%", &quote(&target))
            .replace("%LIBRARY%", &quote(&library(scratch)?))
            .replace("%KEY%", &key);
        // 시험이 친 명령을 사용자의 명령 기록 파일에 남기지 않는다.
        if cfg!(test) || std::env::var_os("NEMOGRIM_FILE_DATA_DIR").is_some() {
            script.push_str("\nSet-PSReadLineOption -HistorySaveStyle SaveNothing");
        }

        let explain = |error: anyhow::Error| format!("터미널을 열지 못했습니다: {error}");
        // 켜는 도중에 앱이 닫혀도 `close_all`이 이 셸을 빠뜨리지 않게 한다.
        let mut sessions = lock(&self.sessions);
        if self.closing.load(Ordering::Acquire) {
            return Err("앱을 닫는 중입니다".into());
        }
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(explain)?;
        let mut command = CommandBuilder::new(shell(choice, modern()));
        command.args(["-NoLogo", "-NoExit", "-Command", &script]);
        // 셸이 시작한 폴더는 셸이 끝날 때까지 이름을 바꾸거나 지울 수 없다. 보고 있는 폴더에서 시작하지 않는다.
        command.cwd(&home);
        // 앱을 띄운 쪽이 Ctrl+C를 막아 두었으면 셸과 그 안의 명령까지 물려받아 멈출 수 없다.
        let _ = unsafe { SetConsoleCtrlHandler(None, false) };
        let mut child = pair.slave.spawn_command(command).map_err(explain)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(explain)?;
        let writer = pair.master.take_writer().map_err(explain)?;
        let session = Arc::new(Session {
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(writer),
            backlog: Mutex::new(0),
            drained: Condvar::new(),
            target,
            killer: Mutex::new(child.clone_killer()),
            ended: AtomicBool::new(false),
        });
        sessions.insert(id, session.clone());
        drop(sessions);

        let waiter = session.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
            waiter.ended.store(true, Ordering::Release);
            // 마지막 출력이 나올 시간을 준다.
            std::thread::sleep(Duration::from_millis(100));
            waiter.close();
        });
        std::thread::spawn(move || {
            let mut buffer = vec![0; 32 * 1024];
            while let Ok(length @ 1..) = reader.read(&mut buffer) {
                *lock(&session.backlog) += length;
                sink(Output::Data(buffer[..length].to_vec()));
                let mut backlog = lock(&session.backlog);
                while *backlog > BACKLOG && lock(&session.master).is_some() {
                    backlog = session
                        .drained
                        .wait_timeout(backlog, Duration::from_millis(500))
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .0;
                }
            }
            sink(Output::Exit);
        });
        Ok(Opened { id, key })
    }

    pub fn write(&self, id: u64, text: &str) -> Result<(), String> {
        self.find(id)?.write(text.as_bytes())
    }

    /// 프롬프트가 입력을 기다리는 동안에만 부른다.
    pub fn go(&self, id: u64, folder: &str) -> Result<(), String> {
        let session = self.find(id)?;
        std::fs::write(&session.target, folder).map_err(|error| error.to_string())?;
        session.write(GO)
    }

    pub fn resize(&self, id: u64, cols: u16, rows: u16) -> Result<(), String> {
        match &*lock(&self.find(id)?.master) {
            Some(master) => master.resize(size(cols, rows)).map_err(|error| error.to_string()),
            None => Ok(()),
        }
    }

    /// 화면이 이만큼 그렸다.
    pub fn drawn(&self, id: u64, bytes: usize) {
        if let Ok(session) = self.find(id) {
            let mut backlog = lock(&session.backlog);
            *backlog = backlog.saturating_sub(bytes);
            session.drained.notify_all();
        }
    }

    pub fn close(&self, id: u64) {
        if let Ok(session) = self.find(id) {
            session.close();
            let sessions = self.sessions.clone();
            std::thread::spawn(move || {
                session.finish(Instant::now() + PATIENCE);
                lock(&sessions).remove(&id);
            });
        }
    }

    pub fn close_all(&self) {
        let sessions: Vec<_> = {
            let mut sessions = lock(&self.sessions);
            self.closing.store(true, Ordering::Release);
            sessions.drain().map(|(_, session)| session).collect()
        };
        for session in &sessions {
            session.close();
        }
        // 앱이 먼저 끝나면 남은 셸을 끝낼 곳이 없다.
        let deadline = Instant::now() + PATIENCE;
        for session in &sessions {
            session.finish(deadline);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;
    use std::sync::mpsc::{Receiver, channel};

    /// 화면 대신 출력을 모으고, 콘솔이 묻는 커서 위치와 단말 종류에 답한다.
    struct Screen {
        terminals: Terminals,
        id: u64,
        key: String,
        output: Receiver<Option<Vec<u8>>>,
        seen: Vec<u8>,
        ended: bool,
    }

    impl Screen {
        fn open(scratch: &Path, folder: &Path) -> Self {
            let (sender, output) = channel();
            let terminals = Terminals::default();
            let Opened { id, key } = terminals
                .open(scratch, folder.to_str(), "auto", (100, 30), move |output| {
                    let _ = sender.send(match output {
                        Output::Data(bytes) => Some(bytes),
                        Output::Exit => None,
                    });
                })
                .unwrap();
            Self { terminals, id, key, output, seen: Vec::new(), ended: false }
        }

        fn wait(&mut self, wanted: &str) -> String {
            self.wait_for(wanted, |text| text.contains(wanted))
        }

        /// 조건이 맞을 때까지 모은 출력을 돌려주고 비운다.
        fn wait_for(&mut self, name: &str, done: impl Fn(&str) -> bool) -> String {
            let started = Instant::now();
            loop {
                let text = String::from_utf8_lossy(&self.seen).into_owned();
                if done(&text) {
                    self.seen.clear();
                    return text;
                }
                assert!(started.elapsed() < Duration::from_secs(25), "{name:?}가 나오지 않았습니다:\n{text:?}");
                match self.output.recv_timeout(Duration::from_millis(100)) {
                    Ok(Some(bytes)) => {
                        self.terminals.drawn(self.id, bytes.len());
                        for (ask, answer) in [(&b"\x1b[6n"[..], "\x1b[1;1R"), (b"\x1b[c", "\x1b[?61;6c")] {
                            if bytes.windows(ask.len()).any(|part| part == ask) {
                                self.write(answer);
                            }
                        }
                        self.seen.extend(bytes);
                    }
                    Ok(None) => self.ended = true,
                    Err(_) => {}
                }
            }
        }

        fn write(&self, text: &str) {
            self.terminals.write(self.id, text).unwrap();
        }

        fn mark(&self, name: &str) -> String {
            format!("\x1b]7711;{};{name}\x07", self.key)
        }

        /// 이 폴더를 알린 뒤 입력을 기다릴 때까지
        fn ready_at(&mut self, folder: &Path) -> String {
            let (at, ready) = (self.mark(&format!("at;{}", folder.display())), self.mark("ready"));
            self.wait_for(&at, |text| text.rfind(&at).is_some_and(|start| text[start..].contains(&ready)))
        }
    }

    impl Drop for Screen {
        fn drop(&mut self) {
            self.terminals.close_all();
        }
    }

    #[test]
    fn follows_folders_both_ways() {
        let dir = TempDir::new();
        let folders: Vec<PathBuf> = ["한글 폴더", "it's [1] $x `a", "셋째"].iter().map(|name| dir.join(name)).collect();
        for folder in &folders {
            std::fs::create_dir(folder).unwrap();
        }
        let mut screen = Screen::open(&dir.join("scratch"), &folders[0]);
        screen.ready_at(&folders[0]);

        // 목록 → 터미널: 치던 글자가 남아 이어서 실행된다.
        screen.write("echo ('남은' + '글자')");
        screen.wait("글자");
        screen.terminals.go(screen.id, folders[1].to_str().unwrap()).unwrap();
        screen.ready_at(&folders[1]);
        screen.write("; (Get-Location).ProviderPath.Length\r");
        // 콘솔은 글자보다 신호를 먼저 보내기도 한다.
        let length = format!("{}", folders[1].to_str().unwrap().encode_utf16().count());
        let (ready, last) = (screen.mark("ready"), format!("{length}\r\n"));
        let text = screen.wait_for("결과", |text| {
            text.contains("남은글자") && text.contains(&last) && text.contains(&ready) && text.trim_end().ends_with('>')
        });
        assert!(text.contains(&screen.mark("run")), "{text:?}");

        // 터미널 → 목록
        screen.write("cd ..\\셋째\r");
        screen.ready_at(&folders[2]);
        // 파일이 아닌 위치는 알리지 않는다.
        screen.write("cd HKCU:\\\r");
        let text = screen.wait(&screen.mark("ready"));
        assert!(!text.contains(";at;"), "{text:?}");

        // 옮긴 것과 시작 스크립트는 명령 기록에 남지 않는다.
        screen.write("(Get-History).Count + 1000\r");
        assert!(screen.wait_for("기록", |text| text.contains("1003") || text.contains("1004")).contains("1003"));
    }

    #[test]
    fn shell_does_not_hold_the_folder() {
        let dir = TempDir::new();
        let folder = dir.join("보는 폴더");
        std::fs::create_dir(&folder).unwrap();
        let mut screen = Screen::open(&dir.join("scratch"), &folder);
        screen.ready_at(&folder);
        std::fs::rename(&folder, dir.join("바꾼 이름")).unwrap();
        std::fs::remove_dir(dir.join("바꾼 이름")).unwrap();
    }

    #[test]
    fn ends_with_its_console_programs() {
        let dir = TempDir::new();
        let mut screen = Screen::open(&dir.join("scratch"), &dir);
        screen.ready_at(&dir);
        screen.write("\"id=$PID;\"; ping -t 127.0.0.1\r");
        let text = screen.wait_for("ping", |text| text.contains("127.0.0.1:") || text.matches("127.0.0.1").count() > 3);
        let at = text.rfind("id=").unwrap() + 3;
        let shell: u32 = text[at..].split(';').next().unwrap().parse().unwrap();
        let children = || {
            let query = format!(
                "(Get-CimInstance Win32_Process -Filter 'ProcessId={shell} or ParentProcessId={shell}').Count + 0"
            );
            let output =
                std::process::Command::new("powershell").args(["-NoProfile", "-Command", &query]).output().unwrap();
            String::from_utf8_lossy(&output.stdout).trim().parse::<u32>().unwrap()
        };
        assert!(children() >= 2);
        let started = Instant::now();
        screen.terminals.close(screen.id);
        assert!(started.elapsed() < Duration::from_secs(5), "닫는 데 {:?}", started.elapsed());
        let started = Instant::now();
        while children() > 0 {
            assert!(started.elapsed() < Duration::from_secs(10), "프로세스가 남았습니다");
        }
    }

    #[test]
    fn ends_even_while_starting() {
        let dir = TempDir::new();
        let count = || {
            let query = format!(
                "@(Get-CimInstance Win32_Process -Filter \"Name='powershell.exe' or Name='pwsh.exe'\" | ? {{ $_.ProcessId -ne $PID -and $_.CommandLine -like '*{}*' }}).Count",
                dir.file_name().unwrap().to_str().unwrap()
            );
            let output =
                std::process::Command::new("powershell").args(["-NoProfile", "-Command", &query]).output().unwrap();
            String::from_utf8_lossy(&output.stdout).trim().parse::<u32>().unwrap()
        };
        // 탭을 닫자마자 앱을 닫아도 남지 않는다.
        let terminals = Terminals::default();
        let id = terminals.open(&dir.join("scratch"), dir.to_str(), "auto", (100, 30), |_| {}).unwrap().id;
        terminals.close(id);
        terminals.close_all();
        let mut left = vec![(0, count(), Duration::ZERO)];
        for delay in [0, 30, 100, 200, 300, 400, 600, 900] {
            let terminals = Terminals::default();
            terminals.open(&dir.join("scratch"), dir.to_str(), "auto", (100, 30), |_| {}).unwrap();
            std::thread::sleep(Duration::from_millis(delay));
            let started = Instant::now();
            terminals.close_all();
            let took = started.elapsed();
            std::thread::sleep(Duration::from_millis(500));
            left.push((delay, count(), took));
        }
        assert!(left.iter().all(|(_, count, _)| *count == 0), "{left:?}");
    }

    #[test]
    fn uses_the_chosen_shell_when_it_is_there() {
        let seven = Path::new("C:\\7\\pwsh.exe");
        for choice in ["auto", "seven"] {
            assert_eq!(shell(choice, Some(seven.into())), seven);
            assert!(shell(choice, None).ends_with("powershell.exe"));
        }
        assert!(shell("windows", Some(seven.into())).ends_with("powershell.exe"));
        assert!(shell("windows", None).is_file());
    }

    #[test]
    fn waits_for_the_screen_when_output_floods() {
        let dir = TempDir::new();
        let (sender, output) = channel();
        let terminals = Terminals::default();
        let id = terminals
            .open(&dir.join("scratch"), dir.to_str(), "auto", (100, 30), move |output| {
                if let Output::Data(bytes) = output {
                    let _ = sender.send(bytes);
                }
            })
            .unwrap()
            .id;
        // 그렸다고 알리지 않으면 쌓이는 양이 한도에서 멈춘다.
        terminals.write(id, "\x1b[1;1R\x1b[?61;6c").unwrap();
        terminals.write(id, "'x' * 90 * 1; 1..100000 | % { 'y' * 90 }\r").unwrap();
        let started = Instant::now();
        let mut total = 0;
        while started.elapsed() < Duration::from_secs(8) {
            total += output.recv_timeout(Duration::from_millis(200)).map_or(0, |bytes| bytes.len());
        }
        assert!(total < BACKLOG + 128 * 1024, "{total}");
        terminals.close(id);
    }
}
