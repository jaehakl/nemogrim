//! 폴더 용량. 하위 폴더를 모두 훑어 더하고, 지나간 폴더의 합계를 기억해 안으로 들어갈 때 다시 훑지 않는다.
//!
//! 다른 일을 방해하지 않도록 낮은 우선순위의 스레드 몇 개로만 하고, 새로 부르면 하던 것은 그만둔다.
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};
use windows::core::HSTRING;

use super::list::{explain, modified_ms};
use crate::host::lock;

const WORKERS: usize = 4;
/// 기억할 폴더 수. 폴더 하나에 100바이트 남짓 든다.
const REMEMBERED: usize = 500_000;
const PROGRESS: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Total {
    pub size: u64,
    pub files: u64,
    pub folders: u64,
    /// 안의 파일을 마지막으로 고친 때. 파일이 없으면 0
    pub newest: u64,
    /// 권한이 없어 읽지 못한 폴더
    pub unreadable: u64,
    /// 클라우드에만 있어 디스크를 차지하지 않는 파일
    pub cloud: u64,
}

impl Total {
    fn add(&mut self, other: &Total) {
        self.size += other.size;
        self.files += other.files;
        self.folders += other.folders;
        self.newest = self.newest.max(other.newest);
        self.unreadable += other.unreadable;
        self.cloud += other.cloud;
    }

    /// 파일 하나를 더하고, 디스크에서 차지하는 크기를 돌려준다.
    fn count(&mut self, metadata: &std::fs::Metadata) -> u64 {
        let remote = FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0 | FILE_ATTRIBUTE_OFFLINE.0;
        self.files += 1;
        self.newest = self.newest.max(modified_ms(metadata));
        if metadata.file_attributes() & remote != 0 {
            self.cloud += 1;
            return 0;
        }
        self.size += metadata.len();
        metadata.len()
    }
}

struct Node {
    name: Box<str>,
    parent: u32,
    /// 하위 폴더들은 배열에서 이어져 있다.
    first: u32,
    count: u32,
    total: Total,
    /// 계산한 뒤에 안이 바뀌었다.
    stale: bool,
}

struct Tree {
    root: PathBuf,
    /// 부모가 늘 자식보다 앞에 있다.
    nodes: Vec<Node>,
    at: u64,
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b) || a.to_lowercase() == b.to_lowercase()
}

/// `folder` 아래의 `path`까지 가는 이름들. 그 아래가 아니면 없다.
fn below(folder: &Path, path: &Path) -> Option<Vec<String>> {
    let mut rest = path.components();
    for part in folder.components() {
        let own = rest.next()?;
        if !same(&part.as_os_str().to_string_lossy(), &own.as_os_str().to_string_lossy()) {
            return None;
        }
    }
    Some(rest.map(|part| part.as_os_str().to_string_lossy().into_owned()).collect())
}

impl Tree {
    fn children(&self, index: usize) -> std::ops::Range<usize> {
        let node = &self.nodes[index];
        node.first as usize..(node.first + node.count) as usize
    }

    fn child(&self, index: usize, name: &str) -> Option<usize> {
        self.children(index).find(|child| same(&self.nodes[*child].name, name))
    }

    fn find(&self, path: &Path) -> Option<usize> {
        below(&self.root, path)?.iter().try_fold(0, |index, name| self.child(index, name))
    }
}

/// 이어서 훑을 폴더와 만들고 있는 나무
#[derive(Default)]
struct Work {
    waiting: Vec<(PathBuf, u32)>,
    nodes: Vec<Node>,
    /// 지금 읽고 있는 폴더 수. 기다리는 것도 없으면 끝난 것이다.
    busy: usize,
}

#[derive(Default)]
struct Walk {
    work: Mutex<Work>,
    changed: Condvar,
    size: AtomicU64,
    files: AtomicU64,
}

impl Walk {
    fn run(&self, live: &(impl Fn() -> bool + Sync)) {
        loop {
            let (path, index) = {
                let mut work = lock(&self.work);
                loop {
                    if !live() {
                        self.changed.notify_all();
                        return;
                    }
                    if let Some(next) = work.waiting.pop() {
                        work.busy += 1;
                        break next;
                    }
                    if work.busy == 0 {
                        self.changed.notify_all();
                        return;
                    }
                    work = self.changed.wait(work).unwrap_or_else(|error| error.into_inner());
                }
            };
            let (own, folders) = self.read(&path, live);
            let mut work = lock(&self.work);
            let first = work.nodes.len() as u32;
            let node = &mut work.nodes[index as usize];
            node.total = own;
            node.total.folders = folders.len() as u64;
            (node.first, node.count) = (first, folders.len() as u32);
            for (name, path) in folders {
                let child = work.nodes.len() as u32;
                work.nodes.push(Node {
                    name,
                    parent: index,
                    first: 0,
                    count: 0,
                    total: Total::default(),
                    stale: false,
                });
                work.waiting.push((path, child));
            }
            work.busy -= 1;
            self.changed.notify_all();
        }
    }

    fn read(&self, path: &Path, live: &impl Fn() -> bool) -> (Total, Vec<(Box<str>, PathBuf)>) {
        let (mut own, mut folders) = (Total::default(), Vec::new());
        let Ok(entries) = std::fs::read_dir(path) else {
            own.unreadable = 1;
            return (own, folders);
        };
        for (index, entry) in entries.flatten().enumerate() {
            if index % 4096 == 4095 && !live() {
                break;
            }
            let Ok(metadata) = entry.metadata() else { continue };
            // 링크와 정션을 따라가면 같은 것을 두 번 세거나 끝없이 돈다.
            if metadata.is_symlink() {
                continue;
            }
            if metadata.is_dir() {
                folders.push((entry.file_name().to_string_lossy().into(), entry.path()));
            } else {
                self.size.fetch_add(own.count(&metadata), Ordering::Relaxed);
                self.files.fetch_add(1, Ordering::Relaxed);
            }
        }
        (own, folders)
    }
}

/// 다 훑으면 나무를, 그만두면 `None`을 돌려준다.
fn walk(root: &Path, live: impl Fn() -> bool + Sync, progress: impl Fn(u64, u64)) -> Option<Tree> {
    let walk = Walk::default();
    {
        let mut work = lock(&walk.work);
        work.nodes.push(Node { name: "".into(), parent: 0, first: 0, count: 0, total: Total::default(), stale: false });
        work.waiting.push((root.to_owned(), 0));
    }
    std::thread::scope(|scope| {
        for _ in 0..WORKERS {
            scope.spawn(|| {
                // CPU뿐 아니라 디스크도 다른 프로그램에 양보한다.
                let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN) };
                walk.run(&live);
            });
        }
        let mut told = std::time::Instant::now();
        let mut work = lock(&walk.work);
        while live() && (work.busy > 0 || !work.waiting.is_empty()) {
            work = walk.changed.wait_timeout(work, PROGRESS).unwrap_or_else(|error| error.into_inner()).0;
            if told.elapsed() >= PROGRESS {
                told = std::time::Instant::now();
                progress(walk.size.load(Ordering::Relaxed), walk.files.load(Ordering::Relaxed));
            }
        }
        drop(work);
        walk.changed.notify_all();
    });
    if !live() {
        return None;
    }
    let mut nodes = std::mem::take(&mut lock(&walk.work).nodes);
    for index in (1..nodes.len()).rev() {
        let total = nodes[index].total;
        let parent = nodes[index].parent as usize;
        nodes[parent].total.add(&total);
    }
    nodes.shrink_to_fit();
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as u64);
    Some(Tree { root: root.to_owned(), nodes, at })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub size: u64,
    pub files: u64,
    pub newest: u64,
    pub children: Vec<Item>,
    /// 작아서 따로 적지 않은 것들
    pub rest: Rest,
}

#[derive(Debug, Default, Serialize)]
pub struct Rest {
    pub count: u64,
    pub size: u64,
    pub newest: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub path: PathBuf,
    pub total: Total,
    /// 계산한 때
    pub at: u64,
    pub stale: bool,
    pub items: Vec<Item>,
    pub rest: Rest,
}

/// 이미 계산해 둔 폴더의 합계와 바로 아래 폴더들의 크기
#[derive(Debug, Serialize)]
pub struct Known {
    pub total: Option<Total>,
    pub children: Vec<(String, u64)>,
}

#[derive(Debug, Serialize)]
pub struct Place {
    /// 드라이브면 전체와 남은 바이트
    pub drive: Option<(u64, u64)>,
    /// 고르기만 해도 계산할지. 드라이브 전체와 네트워크는 오래 걸려 시킬 때만 한다.
    pub auto: bool,
}

const ITEMS: usize = 120;
const NESTED: usize = 24;
const NESTED_ITEMS: usize = 16;

fn items(tree: &Tree, index: usize, folder: &Path, limit: usize) -> (Vec<Item>, Rest) {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let Ok(metadata) = entry.metadata() else { continue };
        if metadata.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let mut total = Total::default();
        if metadata.is_dir() {
            // 계산한 뒤에 생긴 폴더는 아직 크기를 모른다.
            total = tree.child(index, &name).map(|child| tree.nodes[child].total).unwrap_or_default();
        } else {
            total.count(&metadata);
        }
        found.push(Item {
            name,
            path: entry.path(),
            is_dir: metadata.is_dir(),
            size: total.size,
            files: total.files,
            newest: total.newest,
            children: Vec::new(),
            rest: Rest::default(),
        });
    }
    found.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.name.cmp(&b.name)));
    let mut rest = Rest::default();
    for item in found.drain(limit.min(found.len())..) {
        rest.count += 1;
        rest.size += item.size;
        rest.newest = rest.newest.max(item.newest);
    }
    (found, rest)
}

#[derive(Default)]
pub struct Usage {
    /// 새것이 앞에 있다.
    trees: Mutex<Vec<Tree>>,
    /// 마지막 요청의 번호. 달라지면 하던 계산을 그만둔다.
    job: AtomicU64,
}

impl Usage {
    pub fn cancel(&self) {
        self.job.fetch_add(1, Ordering::AcqRel);
    }

    /// 그사이 다른 계산을 시켰거나 그만두게 했으면 `None`이다.
    pub fn measure(&self, path: &Path, progress: impl Fn(u64, u64)) -> Result<Option<Report>, String> {
        let job = self.job.fetch_add(1, Ordering::AcqRel) + 1;
        std::fs::read_dir(path).map_err(|error| explain(&error))?;
        let Some(tree) = walk(path, || self.job.load(Ordering::Acquire) == job, progress) else { return Ok(None) };
        self.remember(tree);
        Ok(self.report(path))
    }

    fn remember(&self, tree: Tree) {
        let mut trees = lock(&self.trees);
        trees.retain(|old| below(&tree.root, &old.root).is_none());
        trees.insert(0, tree);
        let mut count = 0;
        let mut first = true;
        trees.retain(|tree| {
            count += tree.nodes.len();
            std::mem::take(&mut first) || count <= REMEMBERED
        });
    }

    /// 계산해 둔 것이 있으면 그것으로 큰 순서의 목록을 만든다. 파일은 지금 다시 읽는다.
    pub fn report(&self, path: &Path) -> Option<Report> {
        let trees = lock(&self.trees);
        let (tree, index) = trees.iter().find_map(|tree| Some((tree, tree.find(path)?)))?;
        let (mut list, rest) = items(tree, index, path, ITEMS);
        for item in list.iter_mut().filter(|item| item.is_dir && item.size > 0).take(NESTED) {
            if let Some(child) = tree.child(index, &item.name) {
                (item.children, item.rest) = items(tree, child, &item.path, NESTED_ITEMS);
            }
        }
        let node = &tree.nodes[index];
        Some(Report { path: path.to_owned(), total: node.total, at: tree.at, stale: node.stale, items: list, rest })
    }

    pub fn known(&self, path: &Path) -> Option<Known> {
        let trees = lock(&self.trees);
        // 하위 폴더 하나만 새로 계산했을 수 있어, 바깥 것부터 채우고 새것으로 덮는다.
        let mut children = std::collections::BTreeMap::new();
        let mut total = None;
        for tree in trees.iter().rev() {
            if let Some(index) = tree.find(path) {
                total = Some(tree.nodes[index].total);
                children.extend(
                    tree.children(index)
                        .map(|child| (tree.nodes[child].name.to_string(), tree.nodes[child].total.size)),
                );
            } else if tree.root.parent().is_some_and(|parent| below(parent, path).is_some_and(|rest| rest.is_empty()))
                && let Some(name) = tree.root.file_name()
            {
                children.insert(name.to_string_lossy().into_owned(), tree.nodes[0].total.size);
            }
        }
        if total.is_none() && children.is_empty() {
            return None;
        }
        Some(Known { total, children: children.into_iter().collect() })
    }

    /// 이 경로가 바뀌었다. 여기와 상위의 값은 다음에 볼 때 다시 계산한다.
    pub fn touch(&self, path: &Path) {
        let mut trees = lock(&self.trees);
        for tree in trees.iter_mut() {
            let Some(names) = below(&tree.root, path) else { continue };
            let mut index = 0;
            tree.nodes[0].stale = true;
            for name in names {
                let Some(child) = tree.child(index, &name) else { break };
                tree.nodes[child].stale = true;
                index = child;
            }
        }
    }
}

pub fn place(path: &Path) -> Place {
    let root: PathBuf = path.components().take(2).collect();
    let wide = HSTRING::from(root.as_path());
    // DRIVE_REMOTE 4
    let remote = path.to_string_lossy().starts_with("\\\\") || unsafe { GetDriveTypeW(&wide) } == 4;
    let drive = (path.parent().is_none()).then(|| {
        let (mut total, mut free) = (0, 0);
        let _ = unsafe { GetDiskFreeSpaceExW(&wide, None, Some(&mut total), Some(&mut free)) };
        (total, free)
    });
    Place { auto: drive.is_none() && !remote, drive: drive.filter(|(total, _)| *total > 0) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    fn setup() -> TempDir {
        let dir = TempDir::new();
        std::fs::create_dir_all(dir.join("큰 폴더\\안쪽")).unwrap();
        std::fs::create_dir(dir.join("빈 폴더")).unwrap();
        std::fs::write(dir.join("파일.txt"), vec![0; 10]).unwrap();
        std::fs::write(dir.join("큰 폴더\\가.bin"), vec![0; 1000]).unwrap();
        std::fs::write(dir.join("큰 폴더\\안쪽\\나.bin"), vec![0; 500]).unwrap();
        dir
    }

    #[test]
    fn adds_up_nested_folders_and_remembers_them() {
        let dir = setup();
        let usage = Usage::default();
        let report = usage.measure(&dir, |_, _| ()).unwrap().unwrap();
        assert_eq!((report.total.size, report.total.files, report.total.folders), (1510, 3, 3));
        assert!(report.total.newest > 1_600_000_000_000);
        let names: Vec<_> = report.items.iter().map(|item| (item.name.as_str(), item.size)).collect();
        assert_eq!(names, [("큰 폴더", 1500), ("파일.txt", 10), ("빈 폴더", 0)]);
        assert_eq!(report.items[0].children.len(), 2);
        // 하위 폴더는 다시 훑지 않고 안다.
        assert_eq!(usage.report(&dir.join("큰 폴더\\안쪽")).unwrap().total.size, 500);
        assert_eq!(usage.report(&dir.join("없는 폴더")).map(|report| report.at), None);
        let known = usage.known(&dir).unwrap();
        assert_eq!(known.children, [("빈 폴더".into(), 0), ("큰 폴더".into(), 1500)]);
    }

    #[test]
    fn marks_only_the_changed_branch_as_stale() {
        let dir = setup();
        let usage = Usage::default();
        usage.measure(&dir, |_, _| ()).unwrap();
        usage.touch(&dir.join("큰 폴더\\안쪽\\새 파일.txt"));
        let stale = |path: &Path| usage.report(path).unwrap().stale;
        assert!(stale(&dir) && stale(&dir.join("큰 폴더")) && stale(&dir.join("큰 폴더\\안쪽")));
        assert!(!stale(&dir.join("빈 폴더")));
        // 안쪽만 다시 계산하면 그 값이 먼저다.
        std::fs::write(dir.join("큰 폴더\\안쪽\\다.bin"), vec![0; 7]).unwrap();
        usage.measure(&dir.join("큰 폴더\\안쪽"), |_, _| ()).unwrap();
        assert_eq!(usage.report(&dir.join("큰 폴더\\안쪽")).unwrap().total.size, 507);
        assert_eq!(usage.known(&dir.join("큰 폴더")).unwrap().children, [("안쪽".into(), 507)]);
        usage.measure(&dir, |_, _| ()).unwrap();
        assert_eq!(lock(&usage.trees).len(), 1);
        assert!(!stale(&dir));
    }

    #[test]
    fn does_not_follow_junctions() {
        let dir = setup();
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(dir.join("정션"))
            .arg(dir.join("큰 폴더"))
            .output()
            .unwrap();
        assert!(made.status.success());
        assert_eq!(Usage::default().measure(&dir, |_, _| ()).unwrap().unwrap().total.size, 1510);
    }

    #[test]
    fn reads_paths_longer_than_260() {
        let dir = TempDir::new();
        let deep = (0..8).fold(dir.to_path_buf(), |path, _| path.join("가".repeat(40)));
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("a.txt"), b"12345").unwrap();
        let usage = Usage::default();
        assert_eq!(usage.measure(&dir, |_, _| ()).unwrap().unwrap().total.size, 5);
        assert_eq!(usage.report(&deep).unwrap().total.size, 5);
    }

    #[test]
    fn counts_folders_it_cannot_read() {
        let dir = setup();
        let closed = dir.join("큰 폴더\\안쪽");
        let user = std::env::var("USERNAME").unwrap();
        let access = |args: &[&str]| {
            assert!(std::process::Command::new("icacls").arg(&closed).args(args).output().unwrap().status.success());
        };
        access(&["/deny", &format!("{user}:(RD)")]);
        let report = Usage::default().measure(&dir, |_, _| ());
        access(&["/remove:d", &user]);
        let total = report.unwrap().unwrap().total;
        assert_eq!((total.size, total.unreadable), (1010, 1));
    }

    #[test]
    fn stops_when_cancelled() {
        let dir = setup();
        assert!(walk(&dir, || false, |_, _| ()).is_none());
        assert!(Usage::default().measure(&dir.join("없는 폴더"), |_, _| ()).is_err());
    }

    #[test]
    fn does_not_measure_whole_drives_by_itself() {
        let drive = place(Path::new("C:\\"));
        assert!(!drive.auto && drive.drive.is_some_and(|(total, free)| total > free));
        assert!(place(Path::new("C:\\Windows")).auto);
        assert!(!place(Path::new("\\\\localhost\\없는 공유\\폴더")).auto);
    }

    /// 속도를 잴 때만 돌린다: `USAGE_BENCH=E:\폴더 cargo test --release bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench() {
        for path in std::env::var("USAGE_BENCH").unwrap().split(';') {
            let started = std::time::Instant::now();
            let tree = walk(Path::new(path), || true, |_, _| ()).unwrap();
            let total = tree.nodes[0].total;
            println!("{path}: {:?} {total:?}", started.elapsed());
            let stop = std::time::Instant::now();
            assert!(
                walk(Path::new(path), || stop.elapsed().as_millis() < 100, |_, _| ()).is_none() || total.files < 9999
            );
            println!("  취소: {:?}", stop.elapsed());
        }
    }
}
