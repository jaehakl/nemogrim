//! 확장자와 별개로 파일 앞부분을 보고 실제 종류를 짐작한다.
use std::io::Read;
use std::os::windows::fs::MetadataExt;
use std::path::Path;

use serde::Serialize;
use windows::Win32::Storage::FileSystem::*;

use super::{list, text};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Folder,
    Empty,
    Pdf,
    Image,
    /// docx, hwpx 같은 압축 컨테이너
    Zip,
    /// doc, hwp 같은 OLE 컨테이너
    Ole,
    Text,
    Binary,
    /// 클라우드에만 있어 읽으면 내려받게 되는 파일
    Cloud,
}

#[derive(Debug)]
pub struct Probe {
    pub kind: Kind,
    pub size: u64,
    pub modified: u64,
    pub internet: bool,
}

pub fn probe(path: &Path, download: bool) -> Result<Probe, String> {
    let metadata = std::fs::metadata(path).map_err(|error| list::explain(&error))?;
    let remote = FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0 | FILE_ATTRIBUTE_RECALL_ON_OPEN.0 | FILE_ATTRIBUTE_OFFLINE.0;
    let kind = if metadata.is_dir() {
        Kind::Folder
    } else if metadata.file_attributes() & remote != 0 && !download {
        Kind::Cloud
    } else if metadata.len() == 0 {
        Kind::Empty
    } else {
        let mut head = Vec::with_capacity(8192);
        let file = std::fs::File::open(path).map_err(|error| list::explain(&error))?;
        file.take(8192).read_to_end(&mut head).map_err(|error| list::explain(&error))?;
        sniff(&head, metadata.len() <= 8192)
    };
    Ok(Probe { kind, size: metadata.len(), modified: list::modified_ms(&metadata), internet: from_internet(path) })
}

fn sniff(head: &[u8], complete: bool) -> Kind {
    let brand = head.get(4..12).unwrap_or_default();
    match head {
        [b'%', b'P', b'D', b'F', b'-', ..] => Kind::Pdf,
        [0xff, 0xd8, 0xff, ..] | [0x89, b'P', b'N', b'G', ..] | [b'G', b'I', b'F', b'8', ..] => Kind::Image,
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Kind::Image,
        _ if brand.starts_with(b"ftypavif") => Kind::Image,
        [b'P', b'K', 3, 4, ..] => Kind::Zip,
        [0xd0, 0xcf, 0x11, 0xe0, ..] => Kind::Ole,
        _ if text::detect(head, complete).is_some() => Kind::Text,
        _ => Kind::Binary,
    }
}

/// 브라우저나 메일로 받은 파일에 Windows가 남기는 표시를 읽는다.
pub fn from_internet(path: &Path) -> bool {
    let mut stream = path.as_os_str().to_owned();
    stream.push(":Zone.Identifier");
    std::fs::read_to_string(stream).is_ok_and(|zone| {
        zone.lines()
            .filter_map(|line| line.trim().strip_prefix("ZoneId="))
            .any(|id| id.trim().parse().is_ok_and(|id: u32| id >= 3))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn recognizes_content_regardless_of_extension() {
        for (head, kind) in [
            (&b"%PDF-1.7\n"[..], Kind::Pdf),
            (&[0xff, 0xd8, 0xff, 0xe1, 0x10, 0], Kind::Image),
            (b"PK\x03\x04aaaa", Kind::Zip),
            (&[0xd0, 0xcf, 0x11, 0xe0, 0xa1], Kind::Ole),
            ("메모입니다".as_bytes(), Kind::Text),
            (&[0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0xff, 0xff], Kind::Binary),
        ] {
            assert_eq!(sniff(head, true), kind);
        }
    }

    #[test]
    fn detects_files_from_the_internet() {
        let dir = TempDir::new();
        let path = dir.join("받은 파일.docx");
        std::fs::write(&path, b"PK\x03\x04").unwrap();
        assert!(!probe(&path, false).unwrap().internet);
        std::fs::write(dir.join("받은 파일.docx:Zone.Identifier"), "[ZoneTransfer]\r\nZoneId=3\r\n").unwrap();
        assert!(probe(&path, false).unwrap().internet);
    }
}
