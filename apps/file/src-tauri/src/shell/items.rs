//! 경로와 셸 항목 사이의 변환
use std::path::{Path, PathBuf};

use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::*;
use windows::core::{HSTRING, Result};

pub fn item(path: &Path) -> Result<IShellItem> {
    unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }
}

/// 여러 경로를 한 묶음으로 만든다. 하나라도 없으면 실패한다.
pub fn array(paths: &[PathBuf]) -> Result<IShellItemArray> {
    struct Ids(Vec<*const ITEMIDLIST>);
    impl Drop for Ids {
        fn drop(&mut self) {
            for id in &self.0 {
                unsafe { CoTaskMemFree(Some((*id).cast())) };
            }
        }
    }
    let mut ids = Ids(Vec::with_capacity(paths.len()));
    unsafe {
        for path in paths {
            let mut id = std::ptr::null_mut();
            SHParseDisplayName(&HSTRING::from(path.as_path()), None, &mut id, 0, None)?;
            ids.0.push(id);
        }
        SHCreateShellItemArrayFromIDLists(&ids.0)
    }
}

pub fn data_object(paths: &[PathBuf]) -> Result<IDataObject> {
    unsafe { array(paths)?.BindToHandler(None, &BHID_DataObject) }
}

/// 디스크에 있는 항목만 경로를 돌려준다.
pub fn path_of(item: &IShellItem) -> Option<PathBuf> {
    unsafe {
        let name = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(name.0.cast()));
        path
    }
}

pub fn paths_in(data: &IDataObject) -> Vec<PathBuf> {
    unsafe {
        let Ok(items) = SHCreateShellItemArrayFromDataObject::<_, IShellItemArray>(data) else { return Vec::new() };
        let count = items.GetCount().unwrap_or(0);
        (0..count).filter_map(|index| path_of(&items.GetItemAt(index).ok()?)).collect()
    }
}
