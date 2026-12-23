//! 저장 폴더의 settings.json. 화면 설정, 탭, 즐겨찾기, 창 위치를 모두 담는다.
use std::collections::BTreeSet;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Map, Value};

use crate::host::lock;

const NAME: &str = "settings.json";
/// 끌어서 크기를 바꾸는 동안 매번 쓰지 않도록 모으는 시간
const PAUSE: Duration = Duration::from_millis(300);

type Values = Map<String, Value>;

#[derive(Clone)]
pub struct Settings(Arc<Mutex<State>>);

struct State {
    file: PathBuf,
    values: Values,
    /// 아직 쓰지 않은 항목
    changed: BTreeSet<String>,
    /// 곧 쓰기로 되어 있다.
    waiting: bool,
    /// 파일을 읽지 못했거나 저장 폴더를 떠났다. 남의 내용을 덮어쓰지 않는다.
    closed: bool,
}

fn parse(bytes: &[u8]) -> Result<Values, String> {
    serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).map_err(|error| error.to_string())
}

fn write(file: &Path, values: &Values) -> Result<(), String> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    }
    crate::fs::text::write(file, &serde_json::to_vec_pretty(values).map_err(|error| error.to_string())?)
}

impl State {
    /// 다른 창이 그사이 바꾼 항목은 두고, 이 창이 바꾼 항목만 고친다.
    fn flush(&mut self) -> Result<(), String> {
        if self.closed || self.changed.is_empty() {
            return Ok(());
        }
        let mut values = match std::fs::read(&self.file) {
            Ok(bytes) => {
                parse(&bytes).map_err(|error| format!("{NAME}의 내용이 잘못되어 저장하지 못했습니다: {error}"))?
            }
            Err(error) if error.kind() == ErrorKind::NotFound => self.values.clone(),
            Err(error) => return Err(format!("{NAME}을 읽을 수 없어 저장하지 못했습니다: {error}")),
        };
        for key in &self.changed {
            values.insert(key.clone(), self.values[key].clone());
        }
        write(&self.file, &values)?;
        self.changed.clear();
        Ok(())
    }
}

impl Settings {
    /// 문제가 있으면 기본값으로 시작하고 알릴 말을 함께 돌려준다.
    pub fn load(folder: &Path) -> (Self, Option<String>) {
        let file = folder.join(NAME);
        let (mut values, mut closed, mut problem) = (Values::new(), false, None);
        match std::fs::read(&file) {
            Ok(bytes) => match parse(&bytes) {
                Ok(found) => values = found,
                Err(error) => {
                    let aside = folder.join("settings.broken.json");
                    closed = std::fs::rename(&file, &aside).is_err();
                    let kept = if closed { &file } else { &aside };
                    problem = Some(format!(
                        "설정 파일의 내용이 잘못되어 기본 설정으로 시작합니다.\n\n{error}\n\n원래 파일: {}",
                        kept.display()
                    ));
                }
            },
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => {
                closed = true;
                problem = Some(format!(
                    "설정 파일을 읽을 수 없어 이번에는 기본 설정으로 시작합니다. 바꾼 설정은 저장되지 않습니다.\n\n{}\n{error}",
                    file.display()
                ));
            }
        }
        let state = State { file, values, changed: BTreeSet::new(), waiting: false, closed };
        (Self(Arc::new(Mutex::new(state))), problem)
    }

    pub fn all(&self) -> Values {
        lock(&self.0).values.clone()
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        lock(&self.0).values.get(key).cloned()
    }

    /// 조금 뒤에 한꺼번에 쓴다. 쓰지 못하면 `failed`를 부른다.
    pub fn set(&self, key: String, value: Value, failed: impl FnOnce(String) + Send + 'static) {
        let mut state = lock(&self.0);
        if state.values.get(&key) == Some(&value) {
            return;
        }
        state.changed.insert(key.clone());
        state.values.insert(key, value);
        if state.waiting || state.closed {
            return;
        }
        state.waiting = true;
        let shared = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(PAUSE);
            let result = {
                let mut state = lock(&shared.0);
                state.waiting = false;
                state.flush()
            };
            // 쓰지 못한 항목은 남아 있어 다음에 함께 쓴다.
            if let Err(error) = result {
                failed(error);
            }
        });
    }

    pub fn flush(&self) -> Result<(), String> {
        lock(&self.0).flush()
    }

    pub fn exists(folder: &Path) -> bool {
        folder.join(NAME).exists()
    }

    /// 지금 설정을 새 폴더에 쓰고 앞으로도 거기에 쓴다.
    pub fn move_to(&self, folder: &Path) -> Result<(), String> {
        let mut state = lock(&self.0);
        let file = folder.join(NAME);
        write(&file, &state.values)?;
        // 이전 폴더에도 마지막 상태를 남긴다. 뽑은 디스크처럼 쓸 수 없는 곳일 수 있어 실패해도 된다.
        let _ = state.flush();
        state.file = file;
        state.changed.clear();
        state.closed = false;
        Ok(())
    }

    /// 다른 폴더의 설정으로 다시 시작하기 전에 부른다.
    pub fn leave(&self) {
        let mut state = lock(&self.0);
        let _ = state.flush();
        state.closed = true;
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::fs::testing::TempDir;

    fn open(folder: &Path) -> Settings {
        let (settings, problem) = Settings::load(folder);
        assert_eq!(problem, None);
        settings
    }

    fn put(settings: &Settings, key: &str, value: Value) {
        settings.set(key.into(), value, |error| panic!("{error}"));
    }

    fn on_disk(folder: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(folder.join(NAME)).unwrap()).unwrap()
    }

    #[test]
    fn two_windows_keep_each_others_changes() {
        let dir = TempDir::new();
        let (first, second) = (open(&dir), open(&dir));
        assert!(!Settings::exists(&dir));
        put(&first, "textSize", json!(20));
        put(&second, "favorites", json!([{ "path": "D:\\원고" }]));
        first.flush().unwrap();
        second.flush().unwrap();
        assert_eq!(on_disk(&dir), json!({ "textSize": 20, "favorites": [{ "path": "D:\\원고" }] }));
        assert_eq!(open(&dir).get("textSize"), Some(json!(20)));
    }

    #[test]
    fn writes_by_itself_after_a_pause() {
        let dir = TempDir::new();
        let settings = open(&dir);
        for size in 10..20 {
            put(&settings, "textSize", json!(size));
        }
        assert!(!Settings::exists(&dir));
        std::thread::sleep(PAUSE * 3);
        assert_eq!(on_disk(&dir), json!({ "textSize": 19 }));
    }

    #[test]
    fn keeps_a_broken_file_aside() {
        let dir = TempDir::new();
        std::fs::write(dir.join(NAME), "{ \"textSize\": 20,, }").unwrap();
        let (settings, problem) = Settings::load(&dir);
        assert!(problem.unwrap().contains("settings.broken.json"));
        assert_eq!(std::fs::read_to_string(dir.join("settings.broken.json")).unwrap(), "{ \"textSize\": 20,, }");
        put(&settings, "textSize", json!(11));
        settings.flush().unwrap();
        assert_eq!(on_disk(&dir), json!({ "textSize": 11 }));

        // 켜 둔 동안 사용자가 고치다 만 파일은 덮어쓰지 않는다.
        std::fs::write(dir.join(NAME), "{ 고치는 중").unwrap();
        settings.set("textSize".into(), json!(12), |_| ());
        assert!(settings.flush().is_err());
        assert_eq!(std::fs::read_to_string(dir.join(NAME)).unwrap(), "{ 고치는 중");
        std::fs::write(dir.join(NAME), "\u{feff}{ \"wrap\": false }").unwrap();
        settings.flush().unwrap();
        assert_eq!(on_disk(&dir), json!({ "textSize": 12, "wrap": false }));
    }

    #[test]
    fn never_writes_over_a_file_it_could_not_read() {
        let dir = TempDir::new();
        std::fs::create_dir(dir.join(NAME)).unwrap();
        let (settings, problem) = Settings::load(&dir);
        assert!(problem.is_some());
        put(&settings, "textSize", json!(11));
        settings.flush().unwrap();
        assert!(dir.join(NAME).is_dir());
    }

    #[test]
    fn follows_the_folder_or_leaves_it_alone() {
        let (old, new, other) = (TempDir::new(), TempDir::new(), TempDir::new());
        let settings = open(&old);
        put(&settings, "textSize", json!(20));
        settings.move_to(&new).unwrap();
        put(&settings, "wrap", json!(false));
        settings.flush().unwrap();
        assert_eq!(on_disk(&old), json!({ "textSize": 20 }));
        assert_eq!(on_disk(&new), json!({ "textSize": 20, "wrap": false }));

        std::fs::write(other.join(NAME), "{}").unwrap();
        put(&settings, "textSize", json!(21));
        settings.leave();
        put(&settings, "textSize", json!(22));
        settings.flush().unwrap();
        assert_eq!(on_disk(&new), json!({ "textSize": 21, "wrap": false }));
    }
}
