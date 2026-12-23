//! 실행 파일 옆의 설정 파일. 창 위치, 탭, 즐겨찾기 등을 어느 폴더에 저장할지 정한다.
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Serialize;
use windows::Win32::System::Environment::ExpandEnvironmentStringsW;
use windows::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MessageBoxW};
use windows::core::{HSTRING, w};

use crate::fs::{list::explain, text};
use crate::settings::Settings;

const NAME: &str = "nemogrim-file.ini";
const OVERRIDE: &str = "NEMOGRIM_FILE_DATA_DIR";
const DEFAULT: &str = r"%LOCALAPPDATA%\Nemogrim File";
const HELP: &str = "\
; 창 위치, 탭, 즐겨찾기 등을 저장할 폴더입니다. 고친 뒤 앱을 다시 켜면 적용됩니다.
; 이미 저장된 설정은 옮겨지지 않습니다. 이어서 쓰려면 이전 폴더의 settings.json을 새 폴더로 복사하세요.
; 앱의 설정 창에서 바꾸면 알아서 복사합니다.
; 드라이브 없이 적으면 이 파일이 있는 폴더를 기준으로 합니다. 예: data = Nemogrim File Data
";

/// 실행 파일이 있는 폴더
fn home() -> PathBuf {
    std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_owned)).unwrap_or_default()
}

/// 앱이 쓰는 데이터 폴더. 시험할 때는 환경 변수로 바꾼다.
pub fn data_dir() -> PathBuf {
    static FOUND: OnceLock<PathBuf> = OnceLock::new();
    FOUND
        .get_or_init(|| {
            if let Some(path) = std::env::var_os(OVERRIDE) {
                return path.into();
            }
            let home = &home();
            let chosen = configured(home).and_then(|folder| match writable(&folder) {
                Ok(()) => Ok(folder),
                Err(error) => Err(format!("{}\n{error}", folder.display())),
            });
            chosen.unwrap_or_else(|problem| {
                let folder = resolve(home, DEFAULT);
                warn(&format!(
                    "{NAME}에 적힌 폴더를 쓸 수 없어 이번에는 기본 폴더를 씁니다.\n\n{problem}\n\n기본 폴더: {}",
                    folder.display()
                ));
                folder
            })
        })
        .clone()
}

/// 설정 파일에 적힌 폴더. 파일이 없으면 기본값으로 만든다.
fn configured(home: &Path) -> Result<PathBuf, String> {
    let file = home.join(NAME);
    if !file.exists() {
        // Program Files처럼 쓸 수 없는 곳이면 파일 없이 기본값으로 쓴다.
        let _ = std::fs::write(&file, template(DEFAULT));
        return Ok(resolve(home, DEFAULT));
    }
    let text = text::read(&file)?.text;
    Ok(resolve(home, value(&text).unwrap_or(DEFAULT)))
}

fn template(value: &str) -> String {
    format!("{HELP}data = {value}\n").replace('\n', "\r\n")
}

fn is_data(line: &str) -> bool {
    line.split_once('=').is_some_and(|(key, _)| key.trim().eq_ignore_ascii_case("data"))
}

fn value(text: &str) -> Option<&str> {
    let (_, value) = text.lines().find(|line| is_data(line))?.split_once('=')?;
    clean(value).ok()
}

/// 사용자가 적은 폴더의 실제 경로
pub fn expand(value: &str) -> PathBuf {
    resolve(&home(), value)
}

fn resolve(home: &Path, value: &str) -> PathBuf {
    let source = HSTRING::from(value);
    let mut buffer = vec![0u16; unsafe { ExpandEnvironmentStringsW(&source, None) } as usize];
    unsafe { ExpandEnvironmentStringsW(&source, Some(&mut buffer)) };
    home.join(String::from_utf16_lossy(&buffer).trim_end_matches('\0'))
}

fn writable(folder: &Path) -> io::Result<()> {
    std::fs::create_dir_all(folder)?;
    let probe = folder.join(format!("write-{}.tmp", std::process::id()));
    std::fs::write(&probe, "")?;
    std::fs::remove_file(probe)
}

/// 화면에 보일 저장 폴더의 상태
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    /// 지금 쓰는 폴더
    folder: PathBuf,
    /// 설정 파일에 적힌 그대로의 값
    value: String,
    standard: &'static str,
    /// 적힌 폴더를 쓸 수 없어 기본 폴더를 쓰고 있다.
    fallback: bool,
    /// 바꿀 수 없으면 그 이유
    fixed: Option<String>,
}

pub fn location() -> Location {
    let folder = data_dir();
    let written = text::read(&home().join(NAME)).ok().and_then(|text| value(&text.text).map(str::to_owned));
    let value = written.unwrap_or_else(|| DEFAULT.into());
    let fixed = std::env::var_os(OVERRIDE).map(|_| format!("{OVERRIDE} 환경 변수로 정해져 있어 바꿀 수 없습니다"));
    Location {
        fallback: fixed.is_none() && resolve(&home(), &value) != folder,
        folder,
        value,
        standard: DEFAULT,
        fixed,
    }
}

#[derive(Serialize)]
pub struct Candidate {
    folder: PathBuf,
    /// 지금 쓰는 폴더와 같다.
    same: bool,
    /// 이미 앱의 설정이 들어 있다.
    used: bool,
}

/// 저장 폴더로 쓸 수 있는지 본다. 아직 바꾸지 않는다.
pub fn check(value: &str) -> Result<Candidate, String> {
    examine(expand(clean(value)?), &data_dir())
}

fn examine(folder: PathBuf, now: &Path) -> Result<Candidate, String> {
    let missing: Vec<&Path> = folder.ancestors().take_while(|part| !part.exists()).collect();
    let result = writable(&folder);
    // 확인하려고 만든 폴더는 되돌린다.
    for part in missing {
        let _ = std::fs::remove_dir(part);
    }
    result.map_err(|error| format!("{}에 저장할 수 없습니다: {}", folder.display(), explain(&error)))?;
    let same = std::fs::canonicalize(&folder).is_ok_and(|new| std::fs::canonicalize(now).is_ok_and(|now| now == new));
    Ok(Candidate { same, used: Settings::exists(&folder), folder })
}

/// 저장 폴더를 바꾼다. `keep`이면 지금 설정을 가져가고, 아니면 그 폴더에 있는 설정을 쓴다.
pub fn move_to(value: &str, keep: bool, settings: &Settings) -> Result<(), String> {
    let Candidate { folder, same, .. } = check(value)?;
    let file = home().join(NAME);
    let before = std::fs::read(&file).ok();
    point_to(&file, clean(value)?).map_err(|error| format!("{}을 고치지 못했습니다. {error}", file.display()))?;
    if same {
        return Ok(());
    }
    if !keep {
        settings.leave();
        return Ok(());
    }
    settings.move_to(&folder).inspect_err(|_| {
        // 새 폴더에 쓰지 못했으면 설정 파일도 되돌린다.
        let _ = match before {
            Some(bytes) => std::fs::write(&file, bytes),
            None => std::fs::remove_file(&file),
        };
    })
}

fn clean(value: &str) -> Result<&str, String> {
    let value = value.trim().trim_matches('"').trim();
    if value.is_empty() || value.contains(['\r', '\n']) { Err("폴더를 적어 주세요".into()) } else { Ok(value) }
}

/// `data` 줄만 고친다. 사용자가 적어 둔 다른 줄과 파일 형식은 그대로 둔다.
fn point_to(file: &Path, value: &str) -> Result<(), String> {
    if !file.exists() {
        return std::fs::write(file, template(value)).map_err(|error| explain(&error));
    }
    let read = text::read(file)?;
    if read.lossy || read.truncated {
        return Err("내용을 온전히 읽을 수 없습니다".into());
    }
    let mut lines: Vec<String> = read.text.replace("\r\n", "\n").split('\n').map(str::to_owned).collect();
    let line = format!("data = {value}");
    match lines.iter().position(|line| is_data(line)) {
        Some(index) => lines[index] = line,
        None => {
            let end = lines.iter().rposition(|line| !line.trim().is_empty()).map_or(0, |last| last + 1);
            lines.insert(end, line);
        }
    }
    let changed = lines.join("\n");
    let mut format = read.format;
    if let text::Saved::Unencodable { .. } = text::save(file, &changed, &format, None)? {
        format.encoding = "UTF-8".into();
        text::save(file, &changed, &format, None)?;
    }
    Ok(())
}

pub fn warn(message: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(message), w!("Nemogrim File 설정"), MB_OK | MB_ICONWARNING) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn makes_the_file_once_and_keeps_what_the_user_wrote() {
        let dir = TempDir::new();
        let standard = Path::new(&std::env::var_os("LOCALAPPDATA").unwrap()).join("Nemogrim File");
        assert_eq!(configured(&dir).unwrap(), standard);
        let file = dir.join(NAME);
        let made = std::fs::read_to_string(&file).unwrap();
        assert!(made.ends_with("\r\ndata = %LOCALAPPDATA%\\Nemogrim File\r\n"));
        // 만들어진 파일을 다시 읽어도 같다. 설명 속의 예는 값이 아니다.
        assert_eq!(configured(&dir).unwrap(), standard);

        let changed = made.replace(DEFAULT, "D:\\내 설정");
        std::fs::write(&file, &changed).unwrap();
        assert_eq!(configured(&dir).unwrap(), Path::new("D:\\내 설정"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), changed);
    }

    #[test]
    fn reads_the_folder_in_the_forms_people_write() {
        let home = Path::new("D:\\도구");
        let read = |text: &str| resolve(home, value(text).unwrap_or(DEFAULT));
        assert_eq!(read("data = Nemogrim File Data"), Path::new("D:\\도구\\Nemogrim File Data"));
        assert_eq!(read(" DATA=\"E:\\a b\\c=d\" \r\n"), Path::new("E:\\a b\\c=d"));
        assert_eq!(read("data = %SystemRoot%\\x"), Path::new(&std::env::var("SystemRoot").unwrap()).join("x"));
        assert_eq!(read("data ="), resolve(home, DEFAULT));
        assert_eq!(read("; data = E:\\주석"), resolve(home, DEFAULT));
    }

    #[test]
    fn changes_only_the_folder_line() {
        let dir = TempDir::new();
        let file = dir.join(NAME);
        let change = |before: &[u8], value: &str| {
            std::fs::write(&file, before).unwrap();
            point_to(&file, value).unwrap();
            std::fs::read(&file).unwrap()
        };
        let before = "; 내 메모\r\nother = 1\r\nDATA=\"C:\\old\"\r\n\r\n; 끝";
        let after = "; 내 메모\r\nother = 1\r\ndata = %X%\\새 폴더\r\n\r\n; 끝";
        assert_eq!(change(before.as_bytes(), "%X%\\새 폴더"), after.as_bytes());
        let korean = |text: &str| encoding_rs::EUC_KR.encode(text).0.into_owned();
        assert_eq!(change(&korean(before), "%X%\\새 폴더"), korean(after));
        // 그 인코딩으로 쓸 수 없는 이름이면 UTF-8로 바꾼다.
        assert_eq!(change(&korean("; 메모\ndata = a\n"), "D:\\🙂"), "; 메모\ndata = D:\\🙂\n".as_bytes());
        assert_eq!(change(b"; none\r\n", "D:\\a"), b"; none\r\ndata = D:\\a\r\n");
        std::fs::remove_file(&file).unwrap();
        point_to(&file, "D:\\a").unwrap();
        assert_eq!(configured(&dir).unwrap(), Path::new("D:\\a"));
    }

    #[test]
    fn checking_a_folder_leaves_nothing_behind() {
        let dir = TempDir::new();
        let wanted = dir.join("a").join("b");
        let look = |folder: &Path| examine(folder.to_owned(), &dir);
        let found = look(&wanted).unwrap();
        assert!(!found.same && !found.used);
        assert!(!dir.join("a").exists());
        std::fs::create_dir_all(&wanted).unwrap();
        std::fs::write(wanted.join("settings.json"), "{}").unwrap();
        assert!(look(&wanted).unwrap().used);
        assert!(wanted.exists());
        assert!(look(&wanted.join("settings.json")).is_err());
        assert!(look(&wanted.join("..").join("..")).unwrap().same);
        assert!(clean(" ").is_err());
    }
}
