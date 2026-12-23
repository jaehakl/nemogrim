//! HWP와 HWPX. 이 앱에서 `rhwp`를 호출하는 유일한 곳이다.
//!
//! 해석과 조판은 자식 프로세스(`serve`)에서 하고, 앱 쪽(`HwpHost`)은 결과만 받는다.
//! 쪽은 SVG로 넘겨 WebView2가 설치된 글꼴로 그린다.
use std::io::BufRead;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rhwp::native_host::NativeDocumentSession;
use rhwp::native_host::search::{MAX_SEARCH_MATCHES, MAX_SEARCH_QUERY_BYTES, NativeSearchRequest};
use serde_json::{Value, json};

use crate::host::{self, Host, lock};

const MAX_FILE: u64 = 300 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);

pub struct HwpHost {
    host: Host,
    current: Mutex<(u64, PathBuf)>,
}

impl Default for HwpHost {
    fn default() -> Self {
        Self { host: Host::new("hwp"), current: Mutex::default() }
    }
}

impl HwpHost {
    pub fn open(&self, path: PathBuf) -> Result<Value, String> {
        let id = {
            let mut current = lock(&self.current);
            *current = (current.0 + 1, path);
            current.0
        };
        self.host.interrupt_if_stuck(Duration::from_millis(800));
        let pages = self.request(id, "open", Value::Null)?;
        Ok(json!({ "doc": id, "pages": pages }))
    }

    /// 다른 문서를 연 뒤에 도착한 요청은 처리하지 않는다.
    pub fn request(&self, id: u64, action: &str, argument: Value) -> Result<Value, String> {
        let wanted = || lock(&self.current).0 == id;
        let path = lock(&self.current).1.clone();
        let request = json!({ "id": id, "path": path, "action": action, "argument": argument });
        self.host.call(&request, TIMEOUT, wanted)
    }

    pub fn stop(&self) {
        self.host.stop();
    }
}

/// 자식 프로세스의 본체. 깊게 중첩된 표에서도 버티도록 스택을 넉넉히 잡는다.
pub fn serve() {
    let worker = std::thread::Builder::new().stack_size(256 * 1024 * 1024).spawn(|| {
        let mut open: Option<(u64, NativeDocumentSession)> = None;
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(&mut open, &line)));
            host::reply(result.unwrap_or_else(|_| Err("문서를 해석하는 중 오류가 났습니다".into())));
        }
    });
    if let Ok(worker) = worker {
        let _ = worker.join();
    }
}

fn handle(open: &mut Option<(u64, NativeDocumentSession)>, line: &str) -> Result<Value, String> {
    let request: Value = serde_json::from_str(line).map_err(|error| error.to_string())?;
    let id = request["id"].as_u64().ok_or("id가 없습니다")?;
    // 앞선 문서를 읽다 프로세스가 새로 떴을 수도 있으므로, 없으면 여기서 다시 연다.
    if open.as_ref().is_none_or(|(current, _)| *current != id) {
        *open = None;
        *open = Some((id, load(Path::new(request["path"].as_str().unwrap_or_default()))?));
    }
    let Some((_, session)) = open else { return Err("문서가 없습니다".into()) };
    let argument = &request["argument"];
    let page = argument.as_u64().unwrap_or_default() as u32;
    match request["action"].as_str() {
        Some("open") => page_sizes(session),
        Some("svg") => {
            session.document().render_page_svg_native(page).map(Value::String).map_err(|error| error.to_string())
        }
        Some("text") => page_text(session, page),
        Some("search") => search(session, argument.as_str().unwrap_or_default()),
        _ => Err("알 수 없는 요청입니다".into()),
    }
}

fn load(path: &Path) -> Result<NativeDocumentSession, String> {
    let size = std::fs::metadata(path).map_err(|error| crate::fs::list::explain(&error))?.len();
    if size > MAX_FILE {
        return Err("파일이 너무 커서 미리볼 수 없습니다".into());
    }
    let bytes = std::fs::read(path).map_err(|error| crate::fs::list::explain(&error))?;
    NativeDocumentSession::open_bytes(&bytes, None).map_err(|error| {
        let message = error.to_string();
        if message.contains("비밀번호") || message.contains("암호") {
            "암호로 보호된 문서입니다. 한글로 열어 주세요".into()
        } else if message.contains("UNSUPPORTED_FILE_FORMAT") {
            "한글 문서 형식이 아니거나 지원하지 않는 버전입니다".into()
        } else {
            format!("문서를 읽지 못했습니다: {message}")
        }
    })
}

fn page_sizes(session: &NativeDocumentSession) -> Result<Value, String> {
    let count = session.document().page_count();
    let sizes: Result<Vec<_>, _> =
        (0..count).map(|page| session.page_size(page).map(|size| json!([size.width, size.height]))).collect();
    sizes.map(Value::Array).map_err(|error| error.to_string())
}

/// 글자 선택용 투명 층에 필요한 값만 추린다.
fn page_text(session: &NativeDocumentSession, page: u32) -> Result<Value, String> {
    let layout = session.document().get_page_text_layout_native(page).map_err(|error| error.to_string())?;
    let layout: Value = serde_json::from_str(&layout).map_err(|error| error.to_string())?;
    let runs = layout["runs"].as_array().map(Vec::as_slice).unwrap_or_default();
    Ok(runs
        .iter()
        .filter(|run| run["text"].as_str().is_some_and(|text| !text.is_empty()))
        .map(|run| json!({ "text": run["text"], "x": run["x"], "y": run["y"], "w": run["w"], "h": run["h"] }))
        .collect())
}

fn search(session: &NativeDocumentSession, query: &str) -> Result<Value, String> {
    if query.is_empty() || query.len() > MAX_SEARCH_QUERY_BYTES {
        return Ok(json!({ "matches": [], "truncated": false }));
    }
    let request = NativeSearchRequest {
        query: query.into(),
        case_sensitive: false,
        max_matches: MAX_SEARCH_MATCHES,
        range: None,
    };
    let found = session.search_text(&request).map_err(|error| error.to_string())?;
    let matches: Vec<Value> = found
        .matches
        .iter()
        .filter_map(|found| session.document().native_selection_rects(&found.selection).ok())
        .filter(|rects| !rects.is_empty())
        .map(|rects| {
            rects
                .iter()
                .map(|rect| {
                    let bounds = &rect.bounds;
                    json!({ "page": rect.page, "x": bounds.x, "y": bounds.y, "w": bounds.width, "h": bounds.height })
                })
                .collect()
        })
        .collect();
    Ok(json!({ "matches": matches, "truncated": found.truncated }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    fn samples(dir: &Path) -> [PathBuf; 2] {
        let mut core = rhwp::DocumentCore::new_empty();
        core.create_blank_document_native().unwrap();
        core.insert_text_native(0, 0, 0, "미리보기 시험 문서입니다. 두 번째 시험 문장.").unwrap();
        let paths = [dir.join("시험.hwp"), dir.join("시험.hwpx")];
        std::fs::write(&paths[0], core.export_hwp_native().unwrap()).unwrap();
        std::fs::write(&paths[1], core.export_hwpx_native().unwrap()).unwrap();
        paths
    }

    fn ask(
        open: &mut Option<(u64, NativeDocumentSession)>,
        id: u64,
        path: &Path,
        action: &str,
        argument: Value,
    ) -> Result<Value, String> {
        handle(open, &json!({ "id": id, "path": path, "action": action, "argument": argument }).to_string())
    }

    #[test]
    fn opens_renders_and_searches_both_formats() {
        let dir = TempDir::new();
        let mut open = None;
        for (id, path) in samples(&dir).iter().enumerate() {
            let id = id as u64;
            let pages = ask(&mut open, id, path, "open", Value::Null).unwrap();
            assert_eq!(pages.as_array().unwrap().len(), 1);
            assert!(pages[0][0].as_f64().unwrap() > 500.0);
            let svg = ask(&mut open, id, path, "svg", json!(0)).unwrap();
            assert!(svg.as_str().unwrap().starts_with("<svg"));
            let text = ask(&mut open, id, path, "text", json!(0)).unwrap();
            let joined: String = text.as_array().unwrap().iter().filter_map(|run| run["text"].as_str()).collect();
            assert!(joined.contains("미리보기 시험 문서"), "{joined}");
            let found = ask(&mut open, id, path, "search", json!("시험")).unwrap();
            assert_eq!(found["matches"].as_array().unwrap().len(), 2);
            assert!(found["matches"][0][0]["w"].as_f64().unwrap() > 0.0);
        }
    }

    #[test]
    fn reports_broken_documents() {
        let dir = TempDir::new();
        let [good, _] = samples(&dir);
        let mut bytes = std::fs::read(&good).unwrap();
        bytes.truncate(bytes.len() / 3);
        for (name, bytes) in [("잘림.hwp", bytes), ("사진.hwp", vec![0xff, 0xd8, 0xff, 0xe1]), ("빈.hwpx", Vec::new())]
        {
            let path = dir.join(name);
            std::fs::write(&path, bytes).unwrap();
            assert!(ask(&mut None, 1, &path, "open", Value::Null).is_err(), "{name}");
        }
    }
}
