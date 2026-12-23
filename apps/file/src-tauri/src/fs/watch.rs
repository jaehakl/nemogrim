//! 보고 있는 폴더의 변경을 화면에 알린다.
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

use crate::host::lock;

#[derive(Default)]
pub struct Watch(Mutex<Option<RecommendedWatcher>>);

impl Watch {
    /// 이전 감시는 끝낸다. 감시할 수 없는 폴더도 볼 수는 있어야 하므로 실패는 무시한다.
    pub fn set(&self, app: &AppHandle, folder: Option<PathBuf>) {
        let mut current = lock(&self.0);
        *current = None;
        let Some(folder) = folder else { return };
        let (sender, changes) = channel();
        let Ok(mut watcher) = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            if event.is_ok_and(|event| !event.kind.is_access()) {
                let _ = sender.send(());
            }
        }) else {
            return;
        };
        if watcher.watch(&folder, RecursiveMode::NonRecursive).is_err() {
            return;
        }
        *current = Some(watcher);

        let app = app.clone();
        std::thread::spawn(move || {
            while changes.recv().is_ok() {
                // 복사처럼 변경이 이어지면 묶어서 알리되, 끝없이 미루지는 않는다.
                for _ in 0..8 {
                    match changes.recv_timeout(Duration::from_millis(120)) {
                        Ok(()) => while changes.try_recv().is_ok() {},
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                let _ = app.emit("dir-changed", folder.to_string_lossy());
            }
        });
    }
}
