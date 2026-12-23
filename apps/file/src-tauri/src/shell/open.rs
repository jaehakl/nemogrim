//! 더블클릭했을 때의 동작. Windows 탐색기와 같은 기본 동작으로 연다.
use std::path::{Path, PathBuf};

use serde::Serialize;
use windows::Win32::Foundation::{ERROR_CANCELLED, ERROR_NO_ASSOCIATION, HWND};
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, Interface, PCWSTR};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "action", content = "path")]
pub enum Opened {
    /// 앱 안에서 이 폴더로 이동한다.
    Navigate(String),
    Launched,
}

/// 폴더와 폴더 바로가기는 이동할 곳을 돌려주고, 나머지는 실행한다.
pub fn open(path: &Path, owner: isize) -> Result<Opened, String> {
    let metadata = std::fs::metadata(path).map_err(|error| crate::fs::list::explain(&error))?;
    if metadata.is_dir() {
        return Ok(Opened::Navigate(path.to_string_lossy().into_owned()));
    }
    let shortcut = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lnk"));
    if shortcut && let Some(target) = shortcut_target(path).filter(|target| target.is_dir()) {
        return Ok(Opened::Navigate(target.to_string_lossy().into_owned()));
    }
    launch(path, HWND(owner as *mut _))?;
    Ok(Opened::Launched)
}

/// 폴더를 고르는 창을 띄운다. 취소하면 없다.
pub fn pick(start: &Path, owner: isize) -> Result<Option<PathBuf>, String> {
    let run = || -> windows::core::Result<PathBuf> {
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR)?;
            if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(start), None) {
                dialog.SetFolder(&item)?;
            }
            dialog.Show(Some(HWND(owner as *mut _)))?;
            let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = PathBuf::from(name.to_hstring().to_os_string());
            CoTaskMemFree(Some(name.0.cast()));
            Ok(path)
        }
    };
    match run() {
        Ok(path) => Ok(Some(path)),
        Err(error) if error.code() == ERROR_CANCELLED.to_hresult() => Ok(None),
        Err(error) => Err(error.message()),
    }
}

fn shortcut_target(path: &Path) -> Option<PathBuf> {
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        link.cast::<IPersistFile>().ok()?.Load(&HSTRING::from(path), STGM_READ).ok()?;
        let mut buffer = [0u16; 1024];
        link.GetPath(&mut buffer, std::ptr::null_mut(), 0).ok()?;
        let length = buffer.iter().position(|unit| *unit == 0)?;
        (length > 0).then(|| PathBuf::from(String::from_utf16_lossy(&buffer[..length])))
    }
}

fn launch(path: &Path, owner: HWND) -> Result<(), String> {
    let file = HSTRING::from(path);
    let folder = path.parent().map(HSTRING::from).unwrap_or_default();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        // 이 스레드는 곧 끝나므로 실행 요청이 마무리될 때까지 기다린다.
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        hwnd: owner,
        lpFile: PCWSTR(file.as_ptr()),
        lpDirectory: PCWSTR(folder.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    let Err(error) = (unsafe { ShellExecuteExW(&mut info) }) else { return Ok(()) };
    if error.code() == ERROR_NO_ASSOCIATION.to_hresult() {
        return choose_program(&file, owner);
    }
    if error.code() == ERROR_CANCELLED.to_hresult() {
        // 관리자 권한 확인이나 보안 경고에서 취소한 것은 오류가 아니다.
        return Ok(());
    }
    Err(error.message().trim().to_owned())
}

fn choose_program(file: &HSTRING, owner: HWND) -> Result<(), String> {
    let info = OPENASINFO {
        pcszFile: PCWSTR(file.as_ptr()),
        pcszClass: PCWSTR::null(),
        oaifInFlags: OAIF_EXEC | OAIF_ALLOW_REGISTRATION,
    };
    match unsafe { SHOpenWithDialog(Some(owner), &info) } {
        Err(error) if error.code() != ERROR_CANCELLED.to_hresult() => Err(error.message().trim().to_owned()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;
    use crate::shell::with_com;
    use std::time::{Duration, Instant};

    fn make_shortcut(link: &Path, target: &Path) {
        unsafe {
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            shell.SetPath(&HSTRING::from(target)).unwrap();
            shell.cast::<IPersistFile>().unwrap().Save(&HSTRING::from(link), true).unwrap();
        }
    }

    /// 실행된 배치 파일이 남긴 내용을 기다린다.
    fn wait_for(file: &Path) -> String {
        let started = Instant::now();
        loop {
            match std::fs::read_to_string(file) {
                Ok(text) if !text.trim().is_empty() => return text.trim().to_owned(),
                _ if started.elapsed() > Duration::from_secs(10) => panic!("실행되지 않았습니다"),
                _ => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    }

    #[test]
    fn navigates_to_folders_and_folder_shortcuts() {
        with_com(|| {
            let dir = TempDir::new();
            let folder = dir.join("대상 폴더");
            std::fs::create_dir(&folder).unwrap();
            let expected = Opened::Navigate(folder.to_string_lossy().into_owned());
            assert_eq!(open(&folder, 0).unwrap(), expected);
            make_shortcut(&dir.join("바로 가기.lnk"), &folder);
            assert_eq!(open(&dir.join("바로 가기.lnk"), 0).unwrap(), expected);
        });
    }

    #[test]
    fn runs_programs_in_their_own_folder() {
        with_com(|| {
            let dir = TempDir::new();
            let folder = dir.join("한글 이름과 공백");
            std::fs::create_dir(&folder).unwrap();
            std::fs::write(folder.join("run me.bat"), "@echo off\r\nif exist here.mark echo ok> result.txt\r\n")
                .unwrap();
            std::fs::write(folder.join("here.mark"), "x").unwrap();
            assert_eq!(open(&folder.join("run me.bat"), 0).unwrap(), Opened::Launched);
            assert_eq!(wait_for(&folder.join("result.txt")), "ok");

            std::fs::remove_file(folder.join("result.txt")).unwrap();
            make_shortcut(&dir.join("파일 바로 가기.lnk"), &folder.join("run me.bat"));
            std::fs::write(dir.join("here.mark"), "x").unwrap();
            assert_eq!(open(&dir.join("파일 바로 가기.lnk"), 0).unwrap(), Opened::Launched);
            let started = Instant::now();
            while !dir.join("result.txt").exists() && !folder.join("result.txt").exists() {
                assert!(started.elapsed() < Duration::from_secs(10), "바로 가기가 실행되지 않았습니다");
                std::thread::sleep(Duration::from_millis(50));
            }
            // cmd 창이 폴더를 놓을 때까지 잠깐 기다린다.
            std::thread::sleep(Duration::from_millis(300));
        });
    }

    #[test]
    fn reports_missing_files() {
        assert!(open(Path::new("C:\\없는 파일 nemogrim.txt"), 0).unwrap_err().contains("찾을 수 없습니다"));
    }
}
