pub mod clipboard;
pub mod drag;
pub mod icon;
pub mod items;
pub mod menu;
pub mod open;
pub mod operate;

use windows::Win32::System::Com::*;

/// 셸 함수는 COM을 STA로 초기화한 스레드에서 불러야 한다.
pub fn with_com<T>(action: impl FnOnce() -> T) -> T {
    let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
    let result = action();
    if initialized.is_ok() {
        unsafe { CoUninitialize() };
    }
    result
}
