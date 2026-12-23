//! 폴더 목록과 바로 가기 위치
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::UI::Shell::*;
use windows::core::{GUID, HSTRING};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// 1970년부터의 밀리초. 알 수 없으면 0
    pub modified: u64,
    pub hidden: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
}

/// Windows 오류를 사용자가 이해할 말로 바꾼다.
pub fn explain(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::PermissionDenied => "접근 권한이 없습니다".into(),
        std::io::ErrorKind::NotFound => "찾을 수 없습니다. 이동했거나 삭제된 것 같습니다".into(),
        _ => error.to_string(),
    }
}

pub fn modified_ms(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as u64)
}

pub fn list(folder: &Path) -> Result<Vec<Entry>, String> {
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(folder).map_err(|error| explain(&error))? {
        // 읽는 사이에 사라진 항목은 건너뛴다.
        let Ok(entry) = entry else { continue };
        let Ok(metadata) = entry.metadata() else { continue };
        let attributes = metadata.file_attributes();
        let path = entry.path();
        // 링크와 정션은 가리키는 대상이 폴더인지 확인한다.
        let is_dir = attributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0 || (metadata.is_symlink() && path.is_dir());
        entries.push(Entry {
            name: entry.file_name().to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
            is_dir,
            size: if is_dir { 0 } else { metadata.len() },
            modified: modified_ms(&metadata),
            hidden: attributes & (FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_SYSTEM.0) != 0,
        });
    }
    Ok(entries)
}

fn known_folder(id: &GUID) -> Option<PathBuf> {
    unsafe {
        let text = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let path = text.to_string().ok().map(PathBuf::from);
        windows::Win32::System::Com::CoTaskMemFree(Some(text.0.cast()));
        path
    }
}

pub fn places() -> Vec<Place> {
    let folders = [
        ("바탕 화면", &FOLDERID_Desktop),
        ("다운로드", &FOLDERID_Downloads),
        ("문서", &FOLDERID_Documents),
        ("사진", &FOLDERID_Pictures),
        ("동영상", &FOLDERID_Videos),
        ("음악", &FOLDERID_Music),
    ];
    let mut places: Vec<Place> = folders
        .into_iter()
        .filter_map(|(name, id)| known_folder(id).map(|path| (name, path)))
        .filter(|(_, path)| path.is_dir())
        .map(|(name, path)| Place { name: name.into(), path: path.to_string_lossy().into_owned(), kind: "folder" })
        .collect();

    let mask = unsafe { GetLogicalDrives() };
    for index in (0..26).filter(|index| mask & (1 << index) != 0) {
        let letter = char::from(b'A' + index as u8);
        let root = format!("{letter}:\\");
        let wide = HSTRING::from(&root);
        // DRIVE_REMOVABLE 2, FIXED 3, REMOTE 4, CDROM 5
        let kind = unsafe { GetDriveTypeW(&wide) };
        // 연결이 끊긴 네트워크 드라이브는 이름을 묻는 것만으로도 오래 멈춘다.
        let label = if kind == 4 { String::new() } else { volume_label(&wide) };
        let fallback = match kind {
            2 => "이동식 디스크",
            4 => "네트워크 드라이브",
            5 => "광학 드라이브",
            _ => "로컬 디스크",
        };
        let label = if label.is_empty() { fallback } else { &label };
        places.push(Place { name: format!("{label} ({letter}:)"), path: root, kind: "drive" });
    }
    places
}

fn volume_label(root: &HSTRING) -> String {
    let mut buffer = [0u16; 64];
    match unsafe { GetVolumeInformationW(root, Some(&mut buffer), None, None, None, None) } {
        Ok(()) => String::from_utf16_lossy(&buffer).trim_end_matches('\0').to_owned(),
        Err(_) => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn lists_files_and_folders() {
        let dir = TempDir::new();
        std::fs::write(dir.join("보고서 최종.hwp"), b"12345").unwrap();
        std::fs::create_dir(dir.join("하위 폴더")).unwrap();
        let mut entries = list(&dir).unwrap();
        entries.sort_by_key(|entry| entry.is_dir);
        assert_eq!(entries.len(), 2);
        assert_eq!((entries[0].name.as_str(), entries[0].size, entries[0].is_dir), ("보고서 최종.hwp", 5, false));
        assert!(entries[0].modified > 1_600_000_000_000);
        assert!(entries[1].is_dir);
    }

    #[test]
    fn marks_hidden_files() {
        let dir = TempDir::new();
        let path = dir.join("숨김.txt");
        std::fs::write(&path, b"x").unwrap();
        unsafe { SetFileAttributesW(&HSTRING::from(path.as_path()), FILE_ATTRIBUTE_HIDDEN).unwrap() };
        assert!(list(&dir).unwrap()[0].hidden);
    }

    #[test]
    fn reads_paths_longer_than_260() {
        let dir = TempDir::new();
        let deep = (0..8).fold(dir.to_path_buf(), |path, _| path.join("가".repeat(40)));
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("a.txt"), b"x").unwrap();
        let entries = list(&deep).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].path.encode_utf16().count() > 260);
    }

    #[test]
    fn explains_missing_and_denied_folders() {
        assert!(list(Path::new("C:\\없는 폴더 nemogrim")).unwrap_err().contains("찾을 수 없습니다"));
        assert_eq!(explain(&std::io::ErrorKind::PermissionDenied.into()), "접근 권한이 없습니다");
    }

    #[test]
    fn finds_drives_and_known_folders() {
        let places = places();
        assert!(places.iter().any(|place| place.path == "C:\\" && place.kind == "drive"));
        assert!(places.iter().any(|place| place.kind == "folder"));
    }
}
