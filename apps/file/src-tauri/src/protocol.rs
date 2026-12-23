//! 화면에 파일 내용을 넘기는 `nfile://` 주소.
//!
//! 화면은 경로가 아니라 `describe`가 내준 표로만 파일을 읽는다. 그래서 문서 속 내용이
//! 다른 파일을 가리키는 주소를 만들어도 읽을 수 없다.
use std::collections::VecDeque;
use std::fs::File;
use std::hash::{BuildHasher, RandomState};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::json;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager};

use crate::host::lock;
use crate::preview::hwp::HwpHost;
use crate::shell;

const REMEMBERED: usize = 256;
/// 영상은 이만큼씩 나눠 보낸다.
const CHUNK: u64 = 4 * 1024 * 1024;

#[derive(Default)]
pub struct Files(Mutex<VecDeque<(String, PathBuf)>>);

impl Files {
    pub fn grant(&self, path: &Path) -> String {
        let mut files = lock(&self.0);
        if let Some((token, _)) = files.iter().find(|(_, known)| known == path) {
            return token.clone();
        }
        // RandomState는 프로세스마다 예측할 수 없는 키를 쓴다.
        let token =
            format!("{:016x}{:016x}", RandomState::new().hash_one(path), RandomState::new().hash_one(files.len()));
        files.push_back((token.clone(), path.to_owned()));
        if files.len() > REMEMBERED {
            files.pop_front();
        }
        token
    }

    fn find(&self, token: &str) -> Option<PathBuf> {
        lock(&self.0).iter().find(|(known, _)| known == token).map(|(_, path)| path.clone())
    }
}

type Reply = Response<Vec<u8>>;

fn build(status: StatusCode, mime: &str, body: Vec<u8>) -> Reply {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Range, Content-Length, Accept-Ranges")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // SVG를 주소로 직접 열더라도 스크립트가 돌지 않게 한다.
        .header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
        )
        .body(body)
        .unwrap_or_default()
}

fn fail(status: StatusCode, message: &str) -> Reply {
    build(status, "text/plain; charset=utf-8", message.as_bytes().to_vec())
}

pub fn respond(app: &AppHandle, request: &Request<Vec<u8>>) -> Reply {
    let mut parts = request.uri().path().trim_start_matches('/').split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("file"), Some(token), _) => match app.state::<Files>().find(token) {
            Some(path) => {
                let range = request.headers().get(header::RANGE).and_then(|value| value.to_str().ok());
                serve_file(&path, range).unwrap_or_else(|error| fail(StatusCode::NOT_FOUND, &error.to_string()))
            }
            None => fail(StatusCode::FORBIDDEN, "허용되지 않은 파일입니다"),
        },
        (Some("hwp"), Some(doc), Some(page)) => {
            let (Ok(doc), Ok(page)) = (doc.parse(), page.parse::<u32>()) else {
                return fail(StatusCode::BAD_REQUEST, "잘못된 주소입니다");
            };
            match app.state::<HwpHost>().request(doc, "svg", json!(page)) {
                Ok(svg) => build(StatusCode::OK, "image/svg+xml", svg.as_str().unwrap_or_default().as_bytes().to_vec()),
                Err(message) => fail(StatusCode::INTERNAL_SERVER_ERROR, &message),
            }
        }
        (Some("icon"), Some(kind), Some(name)) => {
            let name = percent_encoding::percent_decode_str(name).decode_utf8_lossy();
            match shell::with_com(|| shell::icon::png(Path::new(name.as_ref()), kind == "folder", kind == "real")) {
                Some(png) => {
                    let mut reply = build(StatusCode::OK, "image/png", png);
                    // 탭을 바꿀 때마다 다시 그리느라 깜박이지 않게 한다.
                    reply.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("max-age=600"));
                    reply
                }
                None => fail(StatusCode::NOT_FOUND, "아이콘이 없습니다"),
            }
        }
        _ => fail(StatusCode::NOT_FOUND, "없는 주소입니다"),
    }
}

fn mime(path: &Path) -> &'static str {
    let extension = path.extension().map(|extension| extension.to_string_lossy().to_lowercase()).unwrap_or_default();
    match extension.as_str() {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        _ => "application/octet-stream",
    }
}

/// `bytes=시작-끝` 하나만 다룬다. 끝은 포함한다.
fn parse_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (start, end) = range.strip_prefix("bytes=")?.split(',').next()?.split_once('-')?;
    let last = size.checked_sub(1)?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => (size.saturating_sub(suffix.parse().ok()?), last),
        (start, "") => (start.parse().ok()?, last),
        (start, end) => (start.parse().ok()?, end.parse::<u64>().ok()?.min(last)),
    };
    (start <= end).then_some((start, end))
}

fn serve_file(path: &Path, range: Option<&str>) -> std::io::Result<Reply> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let Some(range) = range else {
        let mut body = Vec::new();
        file.read_to_end(&mut body)?;
        let mut reply = build(StatusCode::OK, mime(path), body);
        reply.headers_mut().insert(header::ACCEPT_RANGES, header::HeaderValue::from_static("bytes"));
        return Ok(reply);
    };
    let Some((start, end)) = parse_range(range, size) else {
        return Ok(fail(StatusCode::RANGE_NOT_SATISFIABLE, "범위가 잘못되었습니다"));
    };
    let end = end.min(start + CHUNK - 1);
    file.seek(SeekFrom::Start(start))?;
    let mut body = Vec::with_capacity((end - start + 1) as usize);
    file.take(end - start + 1).read_to_end(&mut body)?;
    let mut reply = build(StatusCode::PARTIAL_CONTENT, mime(path), body);
    reply.headers_mut().insert(header::ACCEPT_RANGES, header::HeaderValue::from_static("bytes"));
    if let Ok(value) = format!("bytes {start}-{end}/{size}").parse() {
        reply.headers_mut().insert(header::CONTENT_RANGE, value);
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn parses_ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-500", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=-20", 100), Some((80, 99)));
        for bad in ["bytes=100-", "bytes=9-3", "items=0-1", "bytes=a-b"] {
            assert_eq!(parse_range(bad, 100), None, "{bad}");
        }
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    #[test]
    fn serves_only_granted_files() {
        let dir = TempDir::new();
        let path = dir.join("a.png");
        std::fs::write(&path, b"0123456789").unwrap();
        let files = Files::default();
        let token = files.grant(&path);
        assert_eq!(files.grant(&path), token);
        assert_eq!(files.find(&token), Some(path.clone()));
        assert_eq!(files.find("C:\\Windows\\win.ini"), None);

        let part = serve_file(&path, Some("bytes=2-4")).unwrap();
        assert_eq!((part.status(), part.body().as_slice()), (StatusCode::PARTIAL_CONTENT, &b"234"[..]));
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");
    }
}
