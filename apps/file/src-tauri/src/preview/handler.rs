//! Word, Excel, PowerPoint처럼 Windows에 등록된 미리보기 처리기를 빌려 쓴다.
//!
//! 처리기는 자식 프로세스가 만든 창에 그린다. 그 창은 앱 창에 딸린 팝업이라 웹 화면 위에 놓이고,
//! 앱을 최소화하거나 닫으면 함께 사라진다. 앱 창의 자식 창으로 만들면 WebView2와 겹쳐
//! PowerPoint가 그려지지 않는다. 위치와 보이기는 앱이 직접 바꾸므로 처리기가 바쁠 때도 멈추지 않는다.
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicIsize, AtomicU64, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::{COLOR_WINDOW, ClientToScreen, HBRUSH};
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::PropertiesSystem::{IInitializeWithFile, IInitializeWithStream};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{GUID, HSTRING, Interface, PCWSTR, PWSTR, w};

use crate::host::{self, Host, INTERRUPTED, lock};

/// Office를 처음 띄울 때는 몇 초가 걸린다.
const TIMEOUT: Duration = Duration::from_secs(25);

/// 앱 창의 안쪽을 기준으로 한 물리 픽셀
#[derive(Clone, Copy, Default, serde::Deserialize)]
pub struct Rect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

/// 이 확장자를 맡은 처리기의 CLSID
pub fn find(extension: &str) -> Option<String> {
    if extension.is_empty() {
        return None;
    }
    let mut buffer = [0u16; 64];
    let mut length = buffer.len() as u32;
    unsafe {
        AssocQueryStringW(
            ASSOCF_INIT_DEFAULTTOSTAR | ASSOCF_NOTRUNCATE,
            ASSOCSTR_SHELLEXTENSION,
            &HSTRING::from(format!(".{extension}")),
            w!("{8895b1c6-b41f-4c1c-a562-0d564250836f}"),
            Some(PWSTR(buffer.as_mut_ptr())),
            &mut length,
        )
        .ok()
        .ok()?;
    }
    Some(String::from_utf16_lossy(&buffer[..length.saturating_sub(1) as usize]))
}

pub struct NativeHost {
    host: Host,
    /// 마지막으로 보여 달라고 한 번호. 그보다 앞선 요청은 버린다.
    latest: AtomicU64,
    /// 자식이 만든 창
    window: AtomicIsize,
    rect: Mutex<Rect>,
}

impl Default for NativeHost {
    fn default() -> Self {
        Self {
            host: Host::new("native"),
            latest: AtomicU64::new(0),
            window: AtomicIsize::new(0),
            rect: Mutex::default(),
        }
    }
}

impl NativeHost {
    fn window(&self) -> Option<HWND> {
        let window = HWND(self.window.load(Ordering::Acquire) as *mut _);
        unsafe { (!window.is_invalid() && IsWindow(Some(window)).as_bool()).then_some(window) }
    }

    pub fn show(&self, parent: isize, path: PathBuf, rect: Rect) -> Result<u64, String> {
        let id = self.latest.fetch_add(1, Ordering::AcqRel) + 1;
        let wanted = || self.latest.load(Ordering::Acquire) == id;
        let extension = path.extension().map(|extension| extension.to_string_lossy().into_owned()).unwrap_or_default();
        let handler = find(&extension).ok_or("이 형식을 미리볼 프로그램이 없습니다")?;
        self.place(rect);
        let request = json!({
            "action": "show", "parent": parent, "path": path, "handler": handler, "width": rect.w, "height": rect.h,
        });
        let created = self.host.call(&request, TIMEOUT, wanted)?;
        self.window.store(created.as_i64().unwrap_or_default() as isize, Ordering::Release);
        if !wanted() {
            return Err(INTERRUPTED.into());
        }
        // 여는 동안 바뀐 위치와 크기를 반영한다.
        self.follow();
        self.visible(true);
        Ok(id)
    }

    pub fn place(&self, rect: Rect) {
        *lock(&self.rect) = rect;
        self.follow();
    }

    /// 앱 창이 옮겨졌을 때도 부른다. 팝업은 저절로 따라오지 않는다.
    pub fn follow(&self) {
        let rect = *lock(&self.rect);
        if let Some(window) = self.window() {
            let flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_ASYNCWINDOWPOS;
            let mut origin = POINT { x: rect.x, y: rect.y };
            unsafe {
                let Ok(owner) = GetWindow(window, GW_OWNER) else { return };
                let _ = ClientToScreen(owner, &mut origin);
                let _ = SetWindowPos(window, None, origin.x, origin.y, rect.w.max(1), rect.h.max(1), flags);
            }
        }
    }

    pub fn visible(&self, on: bool) {
        if let Some(window) = self.window() {
            unsafe {
                let _ = ShowWindowAsync(window, if on { SW_SHOWNA } else { SW_HIDE });
            }
        }
    }

    /// 숨기고 파일을 놓아준다. 그 사이 다른 문서를 보여 달라고 했으면 그 요청이 정리한다.
    pub fn hide(&self) {
        let id = self.latest.fetch_add(1, Ordering::AcqRel) + 1;
        self.visible(false);
        if self.host.is_running() {
            let wanted = || self.latest.load(Ordering::Acquire) == id;
            let _ = self.host.call(&json!({ "action": "unload" }), TIMEOUT, wanted);
        }
    }

    pub fn close(&self) {
        self.host.close();
    }
}

const RESIZED: u32 = WM_APP + 2;

#[derive(Default)]
struct Shown {
    window: HWND,
    handler: Option<IPreviewHandler>,
}

thread_local! {
    static SHOWN: RefCell<Shown> = RefCell::default();
}

pub fn serve() {
    host::serve(handle, unload);
}

fn handle(line: &str) -> Result<Value, String> {
    let request: Value = serde_json::from_str(line).map_err(|error| error.to_string())?;
    match request["action"].as_str() {
        Some("show") => {
            unload();
            let number = |name: &str| request[name].as_i64().unwrap_or_default();
            let parent = HWND(number("parent") as isize as *mut _);
            let path = PathBuf::from(request["path"].as_str().unwrap_or_default());
            let window =
                create(parent, number("width") as i32, number("height") as i32).map_err(|error| error.message())?;
            SHOWN.with(|shown| shown.borrow_mut().window = window);
            show(window, &path, request["handler"].as_str().unwrap_or_default()).map_err(|error| {
                unload();
                format!("미리보기 프로그램이 이 파일을 열지 못했습니다 ({})", error.message().trim())
            })?;
            Ok(json!(window.0 as isize))
        }
        Some("unload") => {
            unload();
            Ok(Value::Null)
        }
        _ => Err("알 수 없는 요청입니다".into()),
    }
}

fn create(parent: HWND, width: i32, height: i32) -> windows::core::Result<HWND> {
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance.into(),
            lpszClassName: w!("NemogrimFilePreview"),
            hbrBackground: HBRUSH((COLOR_WINDOW.0 + 1) as usize as *mut _),
            ..Default::default()
        };
        RegisterClassW(&class);
        let style = WS_POPUP | WS_CLIPCHILDREN;
        let name = w!("");
        CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class.lpszClassName,
            name,
            style,
            0,
            0,
            width.max(1),
            height.max(1),
            Some(parent),
            None,
            Some(instance.into()),
            None,
        )
    }
}

extern "system" fn window_proc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // 다른 프로세스가 보낸 크기 변경을 처리하는 중에는 처리기를 부를 수 없어(0x8001010D) 다음 차례로 미룬다.
    if message == WM_SIZE {
        unsafe {
            let _ = PostMessageW(Some(window), RESIZED, WPARAM(0), LPARAM(0));
        }
    }
    if message == RESIZED {
        // 처리기를 여는 도중에 온 크기 변경은 연 다음 한 번에 반영한다.
        SHOWN.with(|shown| {
            if let Ok(shown) = shown.try_borrow()
                && let Some(handler) = &shown.handler
            {
                unsafe {
                    let _ = handler.SetRect(&client_rect(window));
                }
            }
        });
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

fn client_rect(window: HWND) -> RECT {
    let mut rect = RECT::default();
    unsafe {
        let _ = GetClientRect(window, &mut rect);
    }
    rect
}

fn show(window: HWND, path: &Path, handler: &str) -> windows::core::Result<()> {
    unsafe {
        let id: GUID = CLSIDFromString(&HSTRING::from(handler))?;
        let handler: IPreviewHandler = CoCreateInstance(&id, None, CLSCTX_LOCAL_SERVER)?;
        let file = HSTRING::from(path);
        let name = PCWSTR(file.as_ptr());
        if let Ok(target) = handler.cast::<IInitializeWithStream>() {
            let stream = SHCreateStreamOnFileEx(name, (STGM_READ | STGM_SHARE_DENY_NONE).0, 0, false, None)?;
            target.Initialize(&stream, STGM_READ.0)?;
        } else if let Ok(target) = handler.cast::<IInitializeWithItem>() {
            let item: IShellItem = SHCreateItemFromParsingName(name, None)?;
            target.Initialize(&item, STGM_READ.0)?;
        } else {
            handler.cast::<IInitializeWithFile>()?.Initialize(name, STGM_READ.0)?;
        }
        let rect = client_rect(window);
        handler.SetWindow(window, &rect)?;
        handler.SetRect(&rect)?;
        let shown = handler.DoPreview();
        SHOWN.with(|slot| slot.borrow_mut().handler = Some(handler.clone()));
        shown?;
        handler.SetRect(&client_rect(window))
    }
}

/// 창을 먼저 없앤다. `Unload`를 먼저 부르면 Word가 끝나지 않고 뒤에 남는다.
fn unload() {
    let Shown { window, handler } = SHOWN.with(|shown| shown.take());
    unsafe {
        if !window.is_invalid() {
            let _ = DestroyWindow(window);
        }
        if let Some(handler) = handler {
            let _ = handler.Unload();
        }
    }
}
