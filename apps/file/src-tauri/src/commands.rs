//! 화면에서 부르는 명령. 오래 걸릴 수 있는 일은 모두 별도 스레드에서 한다.
use std::path::PathBuf;
use std::sync::atomic::Ordering;

use serde::Serialize;
use serde_json::{Map, Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::ClientToScreen;

use crate::config::{self, data_dir};
use crate::fs::usage::{self, Usage};
use crate::fs::{list, probe, text, watch::Watch};
use crate::preview::handler::{self, NativeHost, Rect};
use crate::preview::hwp::HwpHost;
use crate::protocol::Files;
use crate::settings::Settings;
use crate::shell::drag::{self, Hover, Mode, Spot};
use crate::shell::menu::{Extra, MenuHost};
use crate::shell::operate::{History, Outcome, Task, Ui};
use crate::shell::{self, clipboard, open::Opened};
use crate::terminal::{self, Output, Terminals};
use crate::window::{Busy, Restart};

type Result<T> = std::result::Result<T, String>;

async fn blocking<T: Send + 'static>(action: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(action).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn places() -> Result<Vec<list::Place>> {
    blocking(|| Ok(shell::with_com(list::places))).await
}

/// 명령줄로 받은 폴더. 파일을 받으면 그 파일을 고른 채로 연다.
#[tauri::command]
pub fn start_path() -> Option<Value> {
    let path = std::path::absolute(std::env::args_os().nth(1)?).ok()?;
    let (folder, select) =
        if path.is_dir() { (path, None) } else { (path.parent()?.to_owned(), path.exists().then_some(path)) };
    folder.is_dir().then(|| json!({ "folder": folder, "select": select }))
}

#[tauri::command]
pub async fn list_dir(path: PathBuf) -> Result<Vec<list::Entry>> {
    blocking(move || list::list(&path)).await
}

#[tauri::command]
pub async fn watch_dir(app: AppHandle, path: Option<PathBuf>) -> Result<()> {
    blocking(move || {
        app.state::<Watch>().set(&app, path);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn usage_place(path: PathBuf) -> Result<usage::Place> {
    blocking(move || Ok(usage::place(&path))).await
}

/// 하위 폴더까지 모두 더한다. 그사이 다른 폴더를 재거나 그만두면 없다.
#[tauri::command]
pub async fn usage_measure(
    app: AppHandle,
    path: PathBuf,
    progress: Channel<(u64, u64)>,
) -> Result<Option<usage::Report>> {
    blocking(move || {
        app.state::<Usage>().measure(&path, |size, files| {
            let _ = progress.send((size, files));
        })
    })
    .await
}

#[tauri::command]
pub fn usage_cancel(usage: State<Usage>) {
    usage.cancel();
}

/// 이미 계산해 둔 것. 없으면 계산하지 않는다.
#[tauri::command]
pub async fn usage_report(app: AppHandle, path: PathBuf) -> Result<Option<usage::Report>> {
    blocking(move || Ok(app.state::<Usage>().report(&path))).await
}

#[tauri::command]
pub async fn usage_known(app: AppHandle, path: PathBuf) -> Result<Option<usage::Known>> {
    blocking(move || Ok(app.state::<Usage>().known(&path))).await
}

#[tauri::command]
pub async fn usage_touch(app: AppHandle, paths: Vec<PathBuf>) -> Result<()> {
    blocking(move || {
        paths.iter().for_each(|path| app.state::<Usage>().touch(path));
        Ok(())
    })
    .await
}

fn owner(window: &WebviewWindow) -> isize {
    window.hwnd().map_or(0, |window| window.0 as isize)
}

#[tauri::command]
pub async fn open_entry(window: WebviewWindow, path: PathBuf) -> Result<Opened> {
    let owner = owner(&window);
    blocking(move || shell::with_com(|| shell::open::open(&path, owner))).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    path: String,
    name: String,
    /// 소문자 확장자. 점은 뺀다.
    ext: String,
    kind: probe::Kind,
    size: u64,
    modified: u64,
    internet: bool,
    handler: bool,
    token: String,
}

/// 미리보기를 고르는 데 필요한 정보와, 파일 내용을 읽을 수 있는 표를 준다.
#[tauri::command]
pub async fn describe(app: AppHandle, path: PathBuf, download: bool) -> Result<FileInfo> {
    blocking(move || {
        let found = probe::probe(&path, download)?;
        let text =
            |part: Option<&std::ffi::OsStr>| part.map(|part| part.to_string_lossy().into_owned()).unwrap_or_default();
        let ext = text(path.extension()).to_lowercase();
        Ok(FileInfo {
            name: text(path.file_name()),
            handler: found.kind != probe::Kind::Folder && handler::find(&ext).is_some(),
            ext,
            kind: found.kind,
            size: found.size,
            modified: found.modified,
            internet: found.internet,
            token: app.state::<Files>().grant(&path),
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await
}

#[tauri::command]
pub async fn read_text(path: PathBuf) -> Result<text::Text> {
    blocking(move || text::read(&path)).await
}

#[tauri::command]
pub async fn hwp_open(app: AppHandle, path: PathBuf) -> Result<Value> {
    blocking(move || app.state::<HwpHost>().open(path)).await
}

#[tauri::command]
pub async fn hwp_text(app: AppHandle, doc: u64, page: u32) -> Result<Value> {
    blocking(move || app.state::<HwpHost>().request(doc, "text", json!(page))).await
}

#[tauri::command]
pub async fn hwp_search(app: AppHandle, doc: u64, query: String) -> Result<Value> {
    blocking(move || app.state::<HwpHost>().request(doc, "search", json!(query))).await
}

#[tauri::command]
pub async fn native_show(window: WebviewWindow, path: PathBuf, rect: Rect) -> Result<u64> {
    let parent = owner(&window);
    let app = window.app_handle().clone();
    blocking(move || app.state::<NativeHost>().show(parent, path, rect)).await
}

#[tauri::command]
pub fn native_rect(host: State<NativeHost>, rect: Rect) {
    host.place(rect);
}

#[tauri::command]
pub fn native_visible(host: State<NativeHost>, on: bool) {
    host.visible(on);
}

#[tauri::command]
pub async fn native_hide(app: AppHandle) -> Result<()> {
    blocking(move || {
        app.state::<NativeHost>().hide();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn save_text(
    path: PathBuf,
    text: String,
    format: text::Format,
    expected: Option<String>,
) -> Result<text::Saved> {
    blocking(move || text::save(&path, &text, &format, expected.as_deref())).await
}

/// 저장하지 않은 것이 있으면 창을 닫기 전에 화면에 묻게 한다.
#[tauri::command]
pub fn set_busy(busy: State<Busy>, on: bool) {
    busy.0.store(on, Ordering::Release);
}

#[tauri::command]
pub fn close_window(window: WebviewWindow, busy: State<Busy>) -> Result<()> {
    busy.0.store(false, Ordering::Release);
    window.close().map_err(|error| error.to_string())
}

/// 앱을 닫았다가 다시 켠다.
#[tauri::command]
pub fn restart(window: WebviewWindow, busy: State<Busy>, restart: State<Restart>) -> Result<()> {
    restart.0.store(true, Ordering::Release);
    close_window(window, busy)
}

#[tauri::command]
pub fn settings(settings: State<Settings>) -> Map<String, Value> {
    settings.all()
}

/// 파일에는 조금 뒤에 쓴다. 실패하면 `settings-failed`로 알린다.
#[tauri::command]
pub fn set_setting(app: AppHandle, settings: State<Settings>, key: String, value: Value) {
    settings.set(key, value, move |error| {
        let _ = app.emit("settings-failed", error);
    });
}

#[tauri::command]
pub async fn data_location() -> Result<config::Location> {
    blocking(|| Ok(config::location())).await
}

#[tauri::command]
pub async fn check_location(value: String) -> Result<config::Candidate> {
    blocking(move || config::check(&value)).await
}

#[tauri::command]
pub async fn move_location(app: AppHandle, value: String, keep: bool) -> Result<()> {
    blocking(move || config::move_to(&value, keep, &app.state::<Settings>())).await
}

/// Windows의 폴더 고르기 창. 취소하면 없다.
#[tauri::command]
pub async fn pick_folder(window: WebviewWindow, start: String) -> Result<Option<PathBuf>> {
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    blocking(move || shell::with_com(|| shell::open::pick(&config::expand(&start), owner))).await
}

#[tauri::command]
pub fn has_powershell_7() -> bool {
    terminal::modern().is_some()
}

/// 이 경로들이 아직 있는지
#[tauri::command]
pub async fn exist(paths: Vec<PathBuf>) -> Result<Vec<bool>> {
    blocking(move || Ok(paths.iter().map(|path| path.exists()).collect())).await
}

#[tauri::command]
pub async fn run_task(window: WebviewWindow, app: AppHandle, task: Task) -> Result<Outcome> {
    let ui = Ui { owner: owner(&window), quiet: false };
    blocking(move || shell::with_com(|| app.state::<History>().run(ui, task))).await
}

#[tauri::command]
pub async fn undo_task(window: WebviewWindow, app: AppHandle) -> Result<Option<(&'static str, Outcome)>> {
    let ui = Ui { owner: owner(&window), quiet: false };
    blocking(move || shell::with_com(|| app.state::<History>().undo(ui))).await
}

#[tauri::command]
pub async fn clipboard_put(paths: Vec<PathBuf>, cut: bool) -> Result<()> {
    blocking(move || clipboard::put(&paths, cut)).await
}

#[tauri::command]
pub async fn clipboard_has_files() -> Result<bool> {
    blocking(|| Ok(clipboard::has_files())).await
}

#[tauri::command]
pub async fn clipboard_paste(window: WebviewWindow, app: AppHandle, folder: PathBuf) -> Result<Outcome> {
    let ui = Ui { owner: owner(&window), quiet: false };
    blocking(move || clipboard::paste(&app.state::<History>(), ui, &folder)).await
}

/// 창 안쪽 기준의 물리 픽셀 위치에 Windows 메뉴를 띄운다.
#[tauri::command]
pub async fn show_menu(
    window: WebviewWindow,
    app: AppHandle,
    paths: Vec<PathBuf>,
    x: i32,
    y: i32,
    extra: Vec<Extra>,
) -> Result<Value> {
    let owner = owner(&window);
    blocking(move || {
        let owner = HWND(owner as *mut _);
        let mut point = POINT { x, y };
        let _ = unsafe { ClientToScreen(owner, &mut point) };
        app.state::<MenuHost>().show(owner, point, paths, extra)
    })
    .await
}

/// Windows의 속성 창
#[tauri::command]
pub async fn show_properties(window: WebviewWindow, app: AppHandle, path: PathBuf) -> Result<()> {
    let owner = owner(&window);
    blocking(move || app.state::<MenuHost>().run(HWND(owner as *mut _), path, "properties")).await
}

/// 화면이 준비되면 한 번 부른다. 그때는 웹 화면의 창들이 모두 만들어져 있다.
#[tauri::command]
pub fn accept_drops(window: WebviewWindow, hover: State<Hover>) -> Result<()> {
    let (hover, target, owner) = (hover.inner().clone(), window.clone(), owner(&window));
    window
        .run_on_main_thread(move || {
            drag::accept(HWND(owner as *mut _), hover, move |event| {
                let _ = target.emit("drag", event);
            });
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn drag_hover(hover: State<Hover>, spot: Option<Spot>) {
    hover.set(spot);
}

/// 놓을 때까지 돌아오지 않는다.
#[tauri::command]
pub async fn start_drag(window: WebviewWindow, paths: Vec<PathBuf>) -> Result<()> {
    let owner = owner(&window);
    let (sender, done) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = sender.send(drag::start(HWND(owner as *mut _), &paths));
        })
        .map_err(|error| error.to_string())?;
    blocking(move || done.recv().unwrap_or(Ok(()))).await
}

#[tauri::command]
pub async fn drop_files(
    window: WebviewWindow,
    app: AppHandle,
    paths: Vec<PathBuf>,
    folder: PathBuf,
    mode: Mode,
) -> Result<Outcome> {
    let moving = drag::moves(mode, &paths, &folder);
    if !drag::allowed(&paths, &folder, moving) {
        return Ok(Outcome::default());
    }
    run_task(window, app, Task::Transfer { paths, folder, moving }).await
}

#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    folder: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Result<terminal::Opened> {
    blocking(move || {
        let sink = move |event| {
            let _ = output.send(match event {
                Output::Data(bytes) => InvokeResponseBody::Raw(bytes),
                Output::Exit => InvokeResponseBody::Json("null".into()),
            });
        };
        let choice = app.state::<Settings>().get("shell");
        let choice = choice.as_ref().and_then(Value::as_str).unwrap_or("auto");
        app.state::<Terminals>().open(&data_dir().join("terminal"), folder.as_deref(), choice, (cols, rows), sink)
    })
    .await
}

#[tauri::command]
pub async fn terminal_write(app: AppHandle, id: u64, text: String) -> Result<()> {
    blocking(move || app.state::<Terminals>().write(id, &text)).await
}

#[tauri::command]
pub async fn terminal_go(app: AppHandle, id: u64, folder: String) -> Result<()> {
    blocking(move || app.state::<Terminals>().go(id, &folder)).await
}

#[tauri::command]
pub async fn terminal_resize(app: AppHandle, id: u64, cols: u16, rows: u16) -> Result<()> {
    blocking(move || app.state::<Terminals>().resize(id, cols, rows)).await
}

#[tauri::command]
pub fn terminal_drawn(terminals: State<Terminals>, id: u64, bytes: usize) {
    terminals.drawn(id, bytes);
}

#[tauri::command]
pub async fn terminal_close(app: AppHandle, id: u64) -> Result<()> {
    blocking(move || {
        app.state::<Terminals>().close(id);
        Ok(())
    })
    .await
}
