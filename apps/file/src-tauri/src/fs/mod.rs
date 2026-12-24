pub mod list;
pub mod probe;
pub mod text;
pub mod usage;
pub mod watch;

#[cfg(test)]
pub mod testing {
    use std::ops::Deref;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// 테스트가 끝나면 지워지는 폴더
    pub struct TempDir(PathBuf);

    impl TempDir {
        pub fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let name = format!("nemogrim-file-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
            let path = std::env::temp_dir().join(name);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    /// 이 테스트가 휴지통에 넣은 것만 지운다. `$I…` 파일에 원래 경로가 적혀 있다.
    fn clean_recycle_bin(dir: &Path) {
        let wanted: Vec<u8> = dir.as_os_str().to_string_lossy().encode_utf16().flat_map(u16::to_le_bytes).collect();
        let drive: PathBuf = dir.components().take(2).collect();
        let bins = std::fs::read_dir(drive.join("$Recycle.Bin")).into_iter().flatten().flatten();
        for item in bins.filter_map(|bin| std::fs::read_dir(bin.path()).ok()).flatten().flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            let Some(rest) = name.strip_prefix("$I") else { continue };
            let Ok(info) = std::fs::read(item.path()) else { continue };
            if info.windows(wanted.len()).any(|part| part == wanted) {
                let data = item.path().with_file_name(format!("$R{rest}"));
                let _ = if data.is_dir() { std::fs::remove_dir_all(&data) } else { std::fs::remove_file(&data) };
                let _ = std::fs::remove_file(item.path());
            }
        }
    }

    impl Deref for TempDir {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            // 막 닫은 셸이 파일을 놓을 때까지 조금 걸린다.
            let started = std::time::Instant::now();
            while std::fs::remove_dir_all(&self.0).is_err() && self.0.exists() && started.elapsed().as_secs() < 5 {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            clean_recycle_bin(&self.0);
        }
    }
}
