//! 파일을 오른쪽 클릭했을 때의 Windows 메뉴.
//!
//! 메뉴를 만들면 압축 프로그램, 클라우드 같은 다른 프로그램의 확장이 함께 불려 온다. 잘못된 확장이
//! 앱을 끝내지 못하도록 자식 프로세스에서 띄운다. 이름 바꾸기, 삭제, 복사처럼 앱이 직접 하는 일은
//! 실행하지 않고 이름만 돌려준다.
use std::cell::RefCell;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use windows::Win32::Foundation::*;
use windows::Win32::System::Com::IBindCtx;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_SHIFT};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{HSTRING, Interface, PCSTR, PCWSTR, PSTR, w};

use super::items;
use crate::host::{self, Host};

/// 앱이 직접 하는 일
const OURS: [&str; 5] = ["rename", "delete", "cut", "copy", "paste"];
const FIRST: u32 = 1000;
const LAST: u32 = 0x7fff;

#[derive(Serialize, Deserialize)]
pub struct Extra {
    pub id: String,
    pub label: String,
}

#[derive(Serialize, Deserialize)]
pub struct Request {
    owner: isize,
    /// 화면 기준 물리 픽셀
    x: i32,
    y: i32,
    paths: Vec<PathBuf>,
    /// 메뉴 맨 위에 넣을 앱의 항목
    extra: Vec<Extra>,
    /// 있으면 메뉴를 띄우지 않고 이 이름의 명령을 바로 실행한다.
    verb: Option<String>,
}

pub struct MenuHost(Host);

impl Default for MenuHost {
    fn default() -> Self {
        Self(Host::new("menu"))
    }
}

impl MenuHost {
    /// 앱이 할 일을 고르면 그 이름을 돌려준다. 취소했거나 Windows가 처리했으면 `null`이다.
    pub fn show(&self, owner: HWND, point: POINT, paths: Vec<PathBuf>, extra: Vec<Extra>) -> Result<Value, String> {
        self.request(Request { owner: owner.0 as isize, x: point.x, y: point.y, paths, extra, verb: None })
    }

    /// 메뉴 없이 명령 하나를 실행한다.
    pub fn run(&self, owner: HWND, path: PathBuf, verb: &str) -> Result<(), String> {
        let verb = Some(verb.to_owned());
        self.request(Request { owner: owner.0 as isize, x: 0, y: 0, paths: vec![path], extra: Vec::new(), verb })
            .map(|_| ())
    }

    fn request(&self, request: Request) -> Result<Value, String> {
        self.0.warm_up();
        if let Some(process) = self.0.process_id() {
            // 메뉴는 앞에 있는 프로세스만 제대로 띄울 수 있다.
            let _ = unsafe { AllowSetForegroundWindow(process) };
        }
        self.0.call(&json!(request), Duration::from_secs(60 * 60), || true)
    }

    pub fn stop(&self) {
        self.0.stop();
    }
}

thread_local! {
    /// 하위 메뉴를 그리는 동안 메시지를 넘겨줄 곳
    static OPEN: RefCell<Option<IContextMenu>> = const { RefCell::new(None) };
}

pub fn serve() {
    host::serve(handle, || {});
}

fn handle(line: &str) -> Result<Value, String> {
    let request: Request = serde_json::from_str(line).map_err(|error| error.to_string())?;
    track(&request).map_err(|error| format!("메뉴를 열지 못했습니다 ({})", error.message().trim()))
}

extern "system" fn window_proc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if matches!(message, WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR) {
        let menu = OPEN.with(|open| open.borrow().clone());
        if let Some(menu) = menu {
            unsafe {
                if let Ok(menu) = menu.cast::<IContextMenu3>() {
                    let mut result = LRESULT(0);
                    if menu.HandleMenuMsg2(message, wparam, lparam, Some(&mut result)).is_ok() {
                        return result;
                    }
                } else if let Ok(menu) = menu.cast::<IContextMenu2>()
                    && menu.HandleMenuMsg(message, wparam, lparam).is_ok()
                {
                    return LRESULT(isize::from(message != WM_INITMENUPOPUP));
                }
            }
        }
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

fn create(owner: HWND) -> windows::core::Result<HWND> {
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance.into(),
            lpszClassName: w!("NemogrimFileMenu"),
            ..Default::default()
        };
        RegisterClassW(&class);
        let owner = (!owner.is_invalid()).then_some(owner);
        CreateWindowExW(
            WS_EX_TOOLWINDOW,
            class.lpszClassName,
            w!(""),
            WS_POPUP,
            0,
            0,
            0,
            0,
            owner,
            None,
            Some(instance.into()),
            None,
        )
    }
}

struct Popup(HMENU);

impl Drop for Popup {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyMenu(self.0);
        }
    }
}

/// 앱의 항목을 위에, Windows의 항목을 아래에 넣은 메뉴
fn build(request: &Request) -> windows::core::Result<(Popup, IContextMenu)> {
    unsafe {
        let menu = Popup(CreatePopupMenu()?);
        let context: IContextMenu = items::array(&request.paths)?.BindToHandler(None::<&IBindCtx>, &BHID_SFUIObject)?;
        for (index, extra) in request.extra.iter().enumerate() {
            AppendMenuW(menu.0, MF_STRING, index + 1, &HSTRING::from(&extra.label))?;
        }
        if !request.extra.is_empty() {
            AppendMenuW(menu.0, MF_SEPARATOR, 0, PCWSTR::null())?;
        }
        let position = GetMenuItemCount(Some(menu.0)).max(0) as u32;
        let extended = if GetKeyState(i32::from(VK_SHIFT.0)) < 0 { CMF_EXTENDEDVERBS } else { 0 };
        context.QueryContextMenu(menu.0, position, FIRST, LAST, CMF_NORMAL | CMF_CANRENAME | extended).ok()?;
        Ok((menu, context))
    }
}

/// 언어와 관계없는 명령 이름. 이름이 없는 확장도 많다.
fn verb(context: &IContextMenu, command: u32) -> String {
    let mut buffer = [0u16; 128];
    let ok = unsafe {
        context.GetCommandString((command - FIRST) as usize, GCS_VERBW, None, PSTR(buffer.as_mut_ptr().cast()), 128)
    };
    let end = buffer.iter().position(|unit| *unit == 0).unwrap_or(0);
    if ok.is_ok() { String::from_utf16_lossy(&buffer[..end]).to_lowercase() } else { String::new() }
}

/// 맨 위 단계에서 이 이름의 명령을 찾는다.
fn find(menu: &Popup, context: &IContextMenu, wanted: &str) -> Option<u32> {
    let count = unsafe { GetMenuItemCount(Some(menu.0)) };
    (0..count)
        .map(|at| unsafe { GetMenuItemID(menu.0, at) })
        .find(|id| (FIRST..=LAST).contains(id) && verb(context, *id) == wanted)
}

fn track(request: &Request) -> windows::core::Result<Value> {
    unsafe {
        let (menu, context) = build(request)?;
        let window = create(HWND(request.owner as *mut _))?;
        if let Some(wanted) = &request.verb {
            let _ = SetForegroundWindow(window);
            let id = find(&menu, &context, wanted).ok_or_else(|| windows::core::Error::from(ERROR_NOT_SUPPORTED))?;
            return invoke(&context, id, window, request).map(|()| Value::Null);
        }
        OPEN.with(|open| *open.borrow_mut() = Some(context.clone()));
        let _ = SetForegroundWindow(window);
        let flags = TPM_RETURNCMD | TPM_RIGHTBUTTON;
        let chosen = TrackPopupMenuEx(menu.0, flags.0, request.x, request.y, window, None).0 as u32;
        OPEN.with(|open| *open.borrow_mut() = None);
        let result = match chosen {
            0 => Ok(Value::Null),
            id if id < FIRST => Ok(json!(request.extra[id as usize - 1].id)),
            id => {
                let name = verb(&context, id);
                // 폴더를 그냥 열면 Windows 탐색기가 뜨므로 앱 안에서 연다.
                let enter = name == "open" && request.paths.iter().all(|path| path.is_dir());
                if enter || OURS.contains(&name.as_str()) {
                    Ok(json!(name))
                } else {
                    invoke(&context, id, window, request).map(|()| Value::Null)
                }
            }
        };
        // 속성 창처럼 이 창에 딸린 창이 뜰 수 있어 창은 남겨 둔다. 다음 메뉴는 새 창을 쓴다.
        if request.owner != 0 && GetForegroundWindow() == window {
            let _ = SetForegroundWindow(HWND(request.owner as *mut _));
        }
        match result {
            Err(error) if error.code() == ERROR_CANCELLED.to_hresult() => Ok(Value::Null),
            result => result,
        }
    }
}

fn invoke(context: &IContextMenu, id: u32, window: HWND, request: &Request) -> windows::core::Result<()> {
    let folder = request.paths.first().and_then(|path| path.parent()).map(HSTRING::from).unwrap_or_default();
    let command = (id - FIRST) as usize;
    let info = CMINVOKECOMMANDINFOEX {
        cbSize: size_of::<CMINVOKECOMMANDINFOEX>() as u32,
        fMask: SEE_MASK_UNICODE | CMIC_MASK_PTINVOKE,
        hwnd: window,
        // 번호로 부를 때는 포인터 자리에 번호를 넣는다.
        lpVerb: PCSTR(command as *const u8),
        lpVerbW: PCWSTR(command as *const u16),
        lpDirectoryW: PCWSTR(folder.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ptInvoke: POINT { x: request.x, y: request.y },
        ..Default::default()
    };
    unsafe { context.InvokeCommand((&raw const info).cast()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn builds_the_windows_menu_with_our_items_on_top() {
        let dir = TempDir::new();
        let paths = vec![dir.join("가.txt"), dir.join("나.txt")];
        for path in &paths {
            std::fs::write(path, "x").unwrap();
        }
        crate::shell::with_com(|| {
            let extra = vec![Extra { id: "tab".into(), label: "새 탭에서 열기".into() }];
            let request = Request { owner: 0, x: 0, y: 0, paths, extra, verb: None };
            let (menu, context) = build(&request).unwrap();
            let ids: Vec<u32> =
                unsafe { (0..GetMenuItemCount(Some(menu.0))).map(|at| GetMenuItemID(menu.0, at)).collect() };
            assert_eq!(ids[0], 1);
            let verbs: Vec<String> =
                ids.iter().filter(|id| (FIRST..=LAST).contains(id)).map(|id| verb(&context, *id)).collect();
            for wanted in ["cut", "copy", "delete", "rename", "properties"] {
                assert!(verbs.iter().any(|verb| verb == wanted), "{wanted}: {verbs:?}");
            }
            let id = find(&menu, &context, "properties").unwrap();
            assert_eq!(verb(&context, id), "properties");
            assert_eq!(find(&menu, &context, "nothing"), None);
        });
    }
}
