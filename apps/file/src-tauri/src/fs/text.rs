//! 텍스트 파일의 인코딩을 알아내 읽고, 원래 형식 그대로 저장한다.
use std::fs::{File, OpenOptions};
use std::hash::{DefaultHasher, Hasher};
use std::io::{Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

use encoding_rs::{EUC_KR, Encoding, UTF_8, UTF_16BE, UTF_16LE};
use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::*;
use windows::core::{HSTRING, PCWSTR};

use super::list::{explain, modified_ms};

/// 이보다 큰 파일은 앞부분만 보여준다.
pub const LIMIT: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Eol {
    Lf,
    Crlf,
    Cr,
    /// 줄바꿈이 없다.
    None,
    Mixed,
}

/// 저장할 때 지켜야 할 원래 형식
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Format {
    pub encoding: String,
    pub bom: bool,
    pub eol: Eol,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Text {
    pub text: String,
    pub format: Format,
    pub truncated: bool,
    /// 해석하지 못한 글자가 있다. 저장하면 그 부분이 망가진다.
    pub lossy: bool,
    pub read_only: bool,
    /// 내용이 바뀌면 달라지는 값
    pub version: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum Saved {
    #[serde(rename = "saved")]
    Written { version: String, modified: u64 },
    /// 읽은 뒤에 다른 프로그램이 바꿨거나 지웠다.
    Conflict { missing: bool },
    /// 이 인코딩으로 쓸 수 없는 글자가 있다.
    Unencodable { sample: String },
}

fn version(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    hasher.write(bytes);
    format!("{}-{:016x}", bytes.len(), hasher.finish())
}

fn eol(text: &str) -> Eol {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let cr = text.matches('\r').count() - crlf;
    match (crlf, lf, cr) {
        (0, 0, 0) => Eol::None,
        (_, 0, 0) => Eol::Crlf,
        (0, _, 0) => Eol::Lf,
        (0, 0, _) => Eol::Cr,
        _ => Eol::Mixed,
    }
}

/// `complete`가 거짓이면 끝에서 글자가 잘렸을 수 있다.
pub fn detect(bytes: &[u8], complete: bool) -> Option<&'static Encoding> {
    if let Some((encoding, _)) = Encoding::for_bom(bytes) {
        return Some(encoding);
    }
    if bytes.contains(&0) {
        return utf16_without_bom(bytes);
    }
    match std::str::from_utf8(bytes) {
        Ok(_) => return Some(UTF_8),
        Err(error) if !complete && error.error_len().is_none() => return Some(UTF_8),
        Err(_) => {}
    }
    // 끝의 잘린 두 바이트 글자 때문에 틀렸다고 보지 않도록 마지막 줄은 빼고 본다.
    let checked = match bytes.iter().rposition(|byte| *byte == b'\n') {
        Some(end) if !complete => &bytes[..end],
        _ => bytes,
    };
    let (_, _, broken) = EUC_KR.decode(checked);
    (!broken).then_some(EUC_KR)
}

/// 영문이 섞인 UTF-16은 한쪽 바이트에만 0이 몰린다.
fn utf16_without_bom(bytes: &[u8]) -> Option<&'static Encoding> {
    let pairs = bytes.len() / 2;
    if pairs < 4 {
        return None;
    }
    let (mut high, mut low) = (0, 0);
    for pair in bytes.as_chunks::<2>().0 {
        low += usize::from(pair[0] == 0);
        high += usize::from(pair[1] == 0);
    }
    match (high * 10 / pairs, low * 100 / pairs) {
        (3.., 0..2) => Some(UTF_16LE),
        _ if low * 10 / pairs >= 3 && high * 100 / pairs < 2 => Some(UTF_16BE),
        _ => None,
    }
}

pub fn read(path: &Path) -> Result<Text, String> {
    let file = File::open(path).map_err(|error| explain(&error))?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity(metadata.len().min(LIMIT) as usize);
    file.take(LIMIT).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    let truncated = metadata.len() > LIMIT;
    let encoding = detect(&bytes, !truncated).ok_or("텍스트 파일이 아닙니다")?;
    let (text, used, lossy) = encoding.decode(&bytes);
    let format = Format {
        encoding: if used == EUC_KR { "CP949" } else { used.name() }.into(),
        bom: Encoding::for_bom(&bytes).is_some(),
        eol: eol(&text),
    };
    let read_only = metadata.permissions().readonly();
    Ok(Text { text: text.into_owned(), format, truncated, lossy, read_only, version: version(&bytes) })
}

/// 줄바꿈이 `\n`인 글을 원래 형식의 바이트로 바꾼다. 쓸 수 없는 글자가 있으면 그 글자를 돌려준다.
fn encode(text: &str, format: &Format) -> Result<Vec<u8>, String> {
    let text = match format.eol {
        Eol::Crlf => text.replace('\n', "\r\n"),
        Eol::Cr => text.replace('\n', "\r"),
        Eol::Lf | Eol::None | Eol::Mixed => text.to_owned(),
    };
    let mark = if format.bom { "\u{feff}" } else { "" };
    let units = || mark.encode_utf16().chain(text.encode_utf16());
    match format.encoding.as_str() {
        "UTF-16LE" => Ok(units().flat_map(u16::to_le_bytes).collect()),
        "UTF-16BE" => Ok(units().flat_map(u16::to_be_bytes).collect()),
        "CP949" => match EUC_KR.encode(&text) {
            (bytes, _, false) => Ok(bytes.into_owned()),
            _ => {
                let bad = |letter: &char| EUC_KR.encode(letter.encode_utf8(&mut [0; 4])).2;
                Err(text.chars().filter(bad).take(5).collect())
            }
        },
        _ => Ok([mark.as_bytes(), text.as_bytes()].concat()),
    }
}

/// `expected`가 지금 파일과 다르면 저장하지 않는다. 없으면 확인하지 않고 덮어쓴다.
pub fn save(path: &Path, text: &str, format: &Format, expected: Option<&str>) -> Result<Saved, String> {
    // 링크를 바꿔치기하지 않고 가리키는 파일에 저장한다.
    let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
    if let Some(expected) = expected {
        match std::fs::read(&target) {
            Ok(bytes) if version(&bytes) == expected => {}
            Ok(_) => return Ok(Saved::Conflict { missing: false }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Saved::Conflict { missing: true });
            }
            Err(error) => return Err(explain(&error)),
        }
    }
    let bytes = match encode(text, format) {
        Ok(bytes) => bytes,
        Err(sample) => return Ok(Saved::Unencodable { sample }),
    };
    write(&target, &bytes)?;
    let metadata = std::fs::metadata(&target).map_err(|error| explain(&error))?;
    Ok(Saved::Written { version: version(&bytes), modified: modified_ms(&metadata) })
}

/// 옆에 다 쓴 다음 바꿔치기한다. 쓰는 도중에 꺼져도 원래 파일이나 새 파일 중 하나는 온전하다.
pub fn write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    if std::fs::metadata(target).is_ok_and(|metadata| metadata.permissions().readonly()) {
        return Err("읽기 전용 파일이라 저장할 수 없습니다".into());
    }
    let name = format!(".nemogrim-{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    let side = target.with_file_name(name);
    let staged = OpenOptions::new()
        .write(true)
        .create_new(true)
        .attributes(FILE_ATTRIBUTE_HIDDEN.0)
        .open(&side)
        .and_then(|mut file| file.write_all(bytes).and_then(|()| file.sync_all()));
    if staged.is_err() {
        // 폴더에 새 파일을 만들 권한이 없거나 디스크가 찼다. 원래 파일을 자르기 전에 알아야 한다.
        let _ = std::fs::remove_file(&side);
        return staged.map_err(|error| format!("저장하지 못했습니다: {}", explain(&error)));
    }
    if !target.exists() {
        return std::fs::rename(&side, target).and_then(|()| show(target)).map_err(|error| explain(&error));
    }
    if links(target) == 1 && replace(target, &side).is_ok() {
        return Ok(());
    }
    // 다른 이름으로도 연결된 파일이나, 다른 프로그램이 열어 둔 파일은 그 자리에 쓴다.
    let mut touched = false;
    match overwrite(target, bytes, &mut touched) {
        Err(error) if touched => {
            let _ = show(&side);
            Err(format!("저장하지 못했습니다: {}. 고친 내용은 {}에 남겨 두었습니다", explain(&error), side.display()))
        }
        result => {
            let _ = std::fs::remove_file(&side);
            result.map_err(|error| format!("저장하지 못했습니다: {}", explain(&error)))
        }
    }
}

/// 숨김 표시를 지운다. 바꿔치기할 때는 원래 파일의 표시가 남지만 새로 만들 때는 직접 지워야 한다.
fn show(path: &Path) -> std::io::Result<()> {
    unsafe { SetFileAttributesW(&HSTRING::from(path), FILE_ATTRIBUTE_NORMAL) }.map_err(Into::into)
}

/// 권한, 만든 날짜, 인터넷에서 받았다는 표시를 원래 파일에서 물려받는다.
fn replace(target: &Path, side: &Path) -> windows::core::Result<()> {
    let flags = REPLACEFILE_IGNORE_MERGE_ERRORS;
    unsafe { ReplaceFileW(&HSTRING::from(target), &HSTRING::from(side), PCWSTR::null(), flags, None, None) }
}

/// `touched`는 원래 내용이 바뀌기 시작했는지를 알려 준다.
fn overwrite(target: &Path, bytes: &[u8], touched: &mut bool) -> std::io::Result<()> {
    let mut file = OpenOptions::new().write(true).open(target)?;
    *touched = true;
    file.write_all(bytes)?;
    file.set_len(bytes.len() as u64)?;
    file.sync_all()
}

fn links(path: &Path) -> u32 {
    let Ok(file) = File::open(path) else { return 1 };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    match unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) } {
        Ok(()) => info.nNumberOfLinks,
        Err(_) => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    fn read_bytes(bytes: &[u8]) -> Result<Text, String> {
        let dir = TempDir::new();
        std::fs::write(dir.join("a.txt"), bytes).unwrap();
        read(&dir.join("a.txt"))
    }

    #[test]
    fn reads_korean_encodings() {
        let sample = "안녕하세요, 똠방각하 뷁 abc\r\n둘째 줄";
        let (cp949, _, _) = EUC_KR.encode(sample);
        let utf16: Vec<u8> = [0xff, 0xfe].into_iter().chain(sample.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        for (bytes, name) in [(sample.as_bytes(), "UTF-8"), (&cp949, "CP949"), (&utf16, "UTF-16LE")] {
            let text = read_bytes(bytes).unwrap();
            assert_eq!((text.text.as_str(), text.format.encoding.as_str()), (sample, name));
        }
        let with_bom = read_bytes("\u{feff}가".as_bytes()).unwrap();
        assert_eq!(with_bom.text, "가");
    }

    #[test]
    fn rejects_binary() {
        assert!(read_bytes(&[0x89, b'P', b'N', b'G', 0, 0, 0, 13, 0xff, 0xfe, 0, 1]).is_err());
        assert_eq!(read_bytes(b"").unwrap().text, "");
    }

    #[test]
    fn cuts_large_files_without_misreading_them() {
        // 경계에서 글자가 잘려도 인코딩을 잘못 판단하지 않아야 한다.
        let text = read_bytes("가나다라마\n".repeat(400_000).as_bytes()).unwrap();
        assert!(text.truncated);
        assert_eq!(text.format.encoding, "UTF-8");
        let line = "가나다라마\n".repeat(500_000);
        let (cp949, _, _) = EUC_KR.encode(&line);
        assert_eq!(read_bytes(&cp949).unwrap().format.encoding, "CP949");
    }

    /// 화면의 편집기처럼 줄바꿈을 `\n`으로 바꿔 돌려준다.
    fn edited(text: &Text) -> String {
        text.text.replace("\r\n", "\n").replace('\r', "\n")
    }

    #[test]
    fn saving_keeps_every_untouched_byte() {
        let dir = TempDir::new();
        let path = dir.join("a.txt");
        for eol in ["\r\n", "\n", "\r"] {
            let sample = format!("가나다 abc{eol}{eol}둘째 줄{eol}");
            let wide = |mark: &str| -> Vec<u16> { mark.encode_utf16().chain(sample.encode_utf16()).collect() };
            let cases: [Vec<u8>; 6] = [
                sample.clone().into_bytes(),
                format!("\u{feff}{sample}").into_bytes(),
                EUC_KR.encode(&sample).0.into_owned(),
                wide("\u{feff}").into_iter().flat_map(u16::to_le_bytes).collect(),
                wide("\u{feff}").into_iter().flat_map(u16::to_be_bytes).collect(),
                "abc".into(),
            ];
            for bytes in cases {
                std::fs::write(&path, &bytes).unwrap();
                let text = read(&path).unwrap();
                assert!(!text.lossy);
                let saved = save(&path, &edited(&text), &text.format, Some(&text.version)).unwrap();
                assert_eq!(std::fs::read(&path).unwrap(), bytes, "{:?}", text.format);
                // 저장이 돌려준 버전으로 이어서 저장할 수 있다.
                let Saved::Written { version, .. } = saved else { panic!("{saved:?}") };
                assert_eq!(version, read(&path).unwrap().version);
            }
        }
        assert_eq!(eol("a\r\nb\nc"), Eol::Mixed);
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 1);
    }

    #[test]
    fn does_not_overwrite_changes_made_elsewhere() {
        let dir = TempDir::new();
        let path = dir.join("a.txt");
        std::fs::write(&path, "처음").unwrap();
        let text = read(&path).unwrap();
        std::fs::write(&path, "남이 고침").unwrap();
        let save_mine = |expected| save(&path, "내가 고침", &text.format, expected).unwrap();
        assert_eq!(save_mine(Some(&text.version)), Saved::Conflict { missing: false });
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "남이 고침");
        assert!(matches!(save_mine(None), Saved::Written { .. }));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "내가 고침");
        std::fs::remove_file(&path).unwrap();
        assert_eq!(save_mine(Some(&text.version)), Saved::Conflict { missing: true });
        assert!(matches!(save_mine(None), Saved::Written { .. }));
        use std::os::windows::fs::MetadataExt;
        assert_eq!(std::fs::metadata(&path).unwrap().file_attributes() & FILE_ATTRIBUTE_HIDDEN.0, 0);
    }

    #[test]
    fn reports_letters_the_encoding_cannot_hold() {
        let dir = TempDir::new();
        let path = dir.join("a.txt");
        std::fs::write(&path, EUC_KR.encode("한글").0).unwrap();
        let text = read(&path).unwrap();
        let saved = save(&path, "한글 😀 é", &text.format, None).unwrap();
        assert_eq!(saved, Saved::Unencodable { sample: "😀é".into() });
        assert_eq!(read(&path).unwrap().text, "한글");
    }

    #[test]
    fn saving_respects_links_streams_and_locks() {
        let dir = TempDir::new();
        let path = dir.join("a.txt");
        let zone = dir.join("a.txt:Zone.Identifier");
        std::fs::write(&path, "처음").unwrap();
        std::fs::write(&zone, "[ZoneTransfer]\r\nZoneId=3\r\n").unwrap();
        let format = read(&path).unwrap().format;
        save(&path, "둘째", &format, None).unwrap();
        assert!(std::fs::read_to_string(&zone).unwrap().contains("ZoneId=3"));

        // 다른 이름으로 연결된 파일은 양쪽이 함께 바뀌어야 한다.
        let linked = dir.join("b.txt");
        std::fs::hard_link(&path, &linked).unwrap();
        save(&path, "셋째", &format, None).unwrap();
        assert_eq!(std::fs::read_to_string(&linked).unwrap(), "셋째");
        std::fs::remove_file(&linked).unwrap();

        // 지우기를 허용하지 않고 열어 둔 파일
        let share = FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0;
        let held = OpenOptions::new().read(true).share_mode(share).open(&path).unwrap();
        save(&path, "넷째", &format, None).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "넷째");
        drop(held);
        // 쓰기도 허용하지 않으면 실패하고 원래 내용이 남는다.
        let held = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0).open(&path).unwrap();
        assert!(save(&path, "다섯째", &format, None).is_err());
        drop(held);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "넷째");

        let mut permissions = std::fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&path, permissions.clone()).unwrap();
        assert!(read(&path).unwrap().read_only);
        assert!(save(&path, "여섯째", &format, None).unwrap_err().contains("읽기 전용"));
        #[expect(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(&path, permissions).unwrap();
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 1);
    }
}
