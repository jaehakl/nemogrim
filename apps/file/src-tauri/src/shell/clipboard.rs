//! 파일의 복사, 잘라내기, 붙여넣기. Windows 탐색기와 같은 형식을 쓰므로 서로 통한다.
use std::path::{Path, PathBuf};

use windows::Win32::Foundation::HGLOBAL;
use windows::Win32::System::Com::*;
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::*;
use windows::Win32::System::Ole::*;
use windows::Win32::UI::Shell::{CFSTR_FILEDESCRIPTORW, CFSTR_PREFERREDDROPEFFECT};
use windows::core::{PCWSTR, Result};

use super::items;
use super::operate::{History, Outcome, Ui};

/// 클립보드는 OLE로 초기화한 스레드에서만 다룰 수 있다.
fn with_ole<T>(action: impl FnOnce() -> T) -> T {
    let initialized = unsafe { OleInitialize(None) };
    let result = action();
    if initialized.is_ok() {
        unsafe { OleUninitialize() };
    }
    result
}

fn format(name: PCWSTR) -> FORMATETC {
    FORMATETC {
        cfFormat: unsafe { RegisterClipboardFormatW(name) } as u16,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    }
}

/// 옮길지 복사할지를 함께 적은 묶음
fn offer(paths: &[PathBuf], cut: bool) -> Result<IDataObject> {
    let data = items::data_object(paths)?;
    let effect = if cut { DROPEFFECT_MOVE } else { DROPEFFECT_COPY | DROPEFFECT_LINK };
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, size_of::<u32>())?;
        *GlobalLock(memory).cast::<u32>() = effect.0;
        let _ = GlobalUnlock(memory);
        let medium =
            STGMEDIUM { tymed: TYMED_HGLOBAL.0 as u32, u: STGMEDIUM_0 { hGlobal: memory }, ..Default::default() };
        data.SetData(&format(CFSTR_PREFERREDDROPEFFECT), &medium, true)?;
    }
    Ok(data)
}

/// 잘라낸 것이면 참
fn is_cut(data: &IDataObject) -> bool {
    unsafe {
        let Ok(mut medium) = data.GetData(&format(CFSTR_PREFERREDDROPEFFECT)) else { return false };
        let memory: HGLOBAL = medium.u.hGlobal;
        let value = GlobalLock(memory).cast::<u32>();
        let cut = !value.is_null() && *value & DROPEFFECT_MOVE.0 != 0 && *value & DROPEFFECT_COPY.0 == 0;
        let _ = GlobalUnlock(memory);
        ReleaseStgMedium(&mut medium);
        cut
    }
}

fn explain(error: &windows::core::Error) -> String {
    format!("클립보드를 쓸 수 없습니다: {}", error.message().trim())
}

pub fn put(paths: &[PathBuf], cut: bool) -> std::result::Result<(), String> {
    with_ole(|| unsafe {
        let data = offer(paths, cut)?;
        OleSetClipboard(&data)?;
        // 이 스레드가 끝나도 남도록 내용을 Windows에 넘긴다.
        OleFlushClipboard()
    })
    .map_err(|error| explain(&error))
}

/// 붙여 넣을 파일이 있는가
pub fn has_files() -> bool {
    with_ole(|| unsafe {
        let Ok(data) = OleGetClipboard() else { return false };
        let files = FORMATETC { cfFormat: CF_HDROP.0, ..format(CFSTR_FILEDESCRIPTORW) };
        data.QueryGetData(&files).is_ok() || data.QueryGetData(&format(CFSTR_FILEDESCRIPTORW)).is_ok()
    })
}

pub fn paste(history: &History, ui: Ui, folder: &Path) -> std::result::Result<Outcome, String> {
    with_ole(|| {
        let data = unsafe { OleGetClipboard() }.map_err(|error| explain(&error))?;
        let cut = is_cut(&data);
        let outcome = history.paste(ui, &data, folder, cut)?;
        if cut && !outcome.aborted {
            // 이미 옮긴 파일을 다시 붙여 넣지 않게 비운다.
            let _ = unsafe { OleSetClipboard(None) };
        }
        Ok(outcome)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    /// 사용자의 클립보드는 건드리지 않고, 주고받는 묶음만 확인한다.
    #[test]
    fn marks_cut_and_copy() {
        let dir = TempDir::new();
        let path = dir.join("보고서.txt");
        std::fs::write(&path, "x").unwrap();
        with_ole(|| {
            for cut in [true, false] {
                let data = offer(std::slice::from_ref(&path), cut).unwrap();
                assert_eq!(is_cut(&data), cut);
                assert_eq!(items::paths_in(&data), std::slice::from_ref(&path));
            }
        });
    }
}
