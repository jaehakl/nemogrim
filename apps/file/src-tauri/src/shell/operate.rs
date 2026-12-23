//! 복사, 이동, 이름 바꾸기, 삭제, 새로 만들기. 모두 Windows 탐색기가 쓰는 `IFileOperation`으로 한다.
//!
//! 진행 창, 이름 충돌, 관리자 권한 확인은 Windows가 띄운다. 끝난 일을 하나하나 받아 적어 되돌릴 때 쓴다.
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::HWND;
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL};
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::*;
use windows::core::{HRESULT, HSTRING, IUnknown, Interface, PCWSTR, Ref, Result, implement};

use super::items;
use crate::host::lock;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Task {
    Transfer { paths: Vec<PathBuf>, folder: PathBuf, moving: bool },
    Rename { path: PathBuf, name: String },
    Delete { paths: Vec<PathBuf>, permanent: bool },
    NewFolder { folder: PathBuf },
    NewFile { folder: PathBuf },
}

/// 화면에 알려 줄 결과
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// 새로 생긴 항목. 작업이 끝나면 이것을 고른다.
    pub created: Vec<PathBuf>,
    /// 옮겼거나 이름을 바꾼 항목의 전과 후
    pub moved: Vec<(PathBuf, PathBuf)>,
    pub removed: Vec<PathBuf>,
    /// 사용자가 취소했거나 일부를 건너뛰었다.
    pub aborted: bool,
}

#[derive(Debug)]
enum Undo {
    /// `now`에 있는 것을 `before`로 되돌린다. 휴지통에서 꺼낼 때도 쓴다.
    Return { now: PathBuf, before: PathBuf },
    /// 새로 생긴 것을 휴지통으로 보낸다.
    Discard(PathBuf),
}

struct Step {
    label: &'static str,
    undo: Vec<Undo>,
}

#[derive(Default)]
struct Log {
    outcome: Outcome,
    undo: Vec<Undo>,
    /// 작업 전부터 있던 곳. 덮어쓰거나 합친 폴더를 되돌린다며 지우면 안 된다.
    existed: Vec<PathBuf>,
}

/// `IFileOperation`이 항목마다 부르는 기록 담당
#[implement(IFileOperationProgressSink)]
struct Sink(Rc<RefCell<Log>>);

impl Sink_Impl {
    fn before(&self, item: &Ref<'_, IShellItem>, folder: &Ref<'_, IShellItem>, name: &PCWSTR) {
        let Some(folder) = folder.as_ref().and_then(items::path_of) else { return };
        let given = unsafe { if name.is_null() { String::new() } else { name.to_string().unwrap_or_default() } };
        let name = if given.is_empty() {
            item.as_ref().and_then(items::path_of).and_then(|path| path.file_name().map(PathBuf::from))
        } else {
            Some(given.into())
        };
        if let Some(target) = name.map(|name| folder.join(name)).filter(|target| target.exists()) {
            self.0.borrow_mut().existed.push(target);
        }
    }

    fn moved(&self, item: Option<PathBuf>, result: HRESULT, created: &Ref<'_, IShellItem>) {
        let (Some(before), Some(now), true) = (item, created.as_ref().and_then(items::path_of), result.is_ok()) else {
            return;
        };
        let mut log = self.0.borrow_mut();
        if !log.existed.contains(&now) || before.parent() == now.parent() {
            log.undo.push(Undo::Return { now: now.clone(), before: before.clone() });
        }
        log.outcome.moved.push((before, now));
    }

    fn created(&self, result: HRESULT, created: &Ref<'_, IShellItem>) {
        let (Some(path), true) = (created.as_ref().and_then(items::path_of), result.is_ok()) else { return };
        let mut log = self.0.borrow_mut();
        if !log.existed.contains(&path) {
            log.undo.push(Undo::Discard(path.clone()));
        }
        log.outcome.created.push(path);
    }
}

fn path_in(item: &Ref<'_, IShellItem>) -> Option<PathBuf> {
    item.as_ref().and_then(items::path_of)
}

type Item<'a> = Ref<'a, IShellItem>;

impl IFileOperationProgressSink_Impl for Sink_Impl {
    fn StartOperations(&self) -> Result<()> {
        Ok(())
    }
    fn FinishOperations(&self, _: HRESULT) -> Result<()> {
        Ok(())
    }
    fn PreRenameItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn PostRenameItem(&self, _: u32, item: Item, _: &PCWSTR, result: HRESULT, created: Item) -> Result<()> {
        self.moved(path_in(&item), result, &created);
        Ok(())
    }
    fn PreMoveItem(&self, _: u32, item: Item, folder: Item, name: &PCWSTR) -> Result<()> {
        self.before(&item, &folder, name);
        Ok(())
    }
    fn PostMoveItem(&self, _: u32, item: Item, _: Item, _: &PCWSTR, result: HRESULT, created: Item) -> Result<()> {
        self.moved(path_in(&item), result, &created);
        Ok(())
    }
    fn PreCopyItem(&self, _: u32, item: Item, folder: Item, name: &PCWSTR) -> Result<()> {
        self.before(&item, &folder, name);
        Ok(())
    }
    fn PostCopyItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR, result: HRESULT, created: Item) -> Result<()> {
        self.created(result, &created);
        Ok(())
    }
    fn PreDeleteItem(&self, _: u32, _: Item) -> Result<()> {
        Ok(())
    }
    fn PostDeleteItem(&self, _: u32, item: Item, result: HRESULT, recycled: Item) -> Result<()> {
        if let (Some(path), true) = (path_in(&item), result.is_ok()) {
            let mut log = self.0.borrow_mut();
            if let Some(now) = path_in(&recycled) {
                log.undo.push(Undo::Return { now, before: path.clone() });
            }
            log.outcome.removed.push(path);
        }
        Ok(())
    }
    fn PreNewItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn PostNewItem(
        &self,
        _: u32,
        _: Item,
        _: &PCWSTR,
        _: &PCWSTR,
        _: u32,
        result: HRESULT,
        created: Item,
    ) -> Result<()> {
        self.created(result, &created);
        Ok(())
    }
    fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> Result<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> Result<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> Result<()> {
        Ok(())
    }
}

/// 창을 띄울 곳. 테스트에서는 아무 창도 띄우지 않는다.
#[derive(Clone, Copy)]
pub struct Ui {
    pub owner: isize,
    pub quiet: bool,
}

fn perform(ui: Ui, flags: FILEOPERATION_FLAGS, plan: impl FnOnce(&IFileOperation) -> Result<()>) -> Result<Log> {
    let log = Rc::new(RefCell::new(Log::default()));
    unsafe {
        let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
        let quiet = if ui.quiet { FOF_SILENT | FOF_NOCONFIRMATION | FOF_NOERRORUI } else { FOFX_SHOWELEVATIONPROMPT };
        operation.SetOperationFlags(flags | quiet | FOF_NOCONFIRMMKDIR)?;
        if ui.owner != 0 {
            operation.SetOwnerWindow(HWND(ui.owner as *mut _))?;
        }
        let sink: IFileOperationProgressSink = Sink(log.clone()).into();
        let cookie = operation.Advise(&sink)?;
        plan(&operation)?;
        let result = operation.PerformOperations();
        let aborted = operation.GetAnyOperationsAborted().is_ok_and(|aborted| aborted.as_bool());
        operation.Unadvise(cookie)?;
        let nothing = log.borrow().undo.is_empty();
        match result {
            Err(error) if !aborted && error.code() != COPYENGINE_E_USER_CANCELLED && nothing => return Err(error),
            result => log.borrow_mut().outcome.aborted = aborted || result.is_err(),
        }
    }
    Ok(log.take())
}

/// `새 폴더`, `새 폴더 (2)`, …
fn free_name(folder: &Path, stem: &str, extension: &str) -> String {
    (1..)
        .map(|number| if number == 1 { format!("{stem}{extension}") } else { format!("{stem} ({number}){extension}") })
        .find(|name| !folder.join(name).exists())
        .unwrap_or_default()
}

fn check_name(name: &str) -> std::result::Result<(), String> {
    if name.trim().is_empty() {
        return Err("이름을 입력하세요".into());
    }
    if name.chars().any(|letter| "\\/:*?\"<>|".contains(letter) || letter < ' ') {
        return Err("이름에는 \\ / : * ? \" < > | 를 쓸 수 없습니다".into());
    }
    if name.ends_with(['.', ' ']) {
        return Err("이름은 마침표나 공백으로 끝날 수 없습니다".into());
    }
    Ok(())
}

fn explain(error: &windows::core::Error) -> String {
    match error.message().trim() {
        "" => format!("작업하지 못했습니다 (0x{:08X})", error.code().0),
        message => message.to_owned(),
    }
}

/// 되돌릴 수 있는 일들. 앱을 닫으면 사라진다.
#[derive(Default)]
pub struct History(Mutex<Vec<Step>>);

const REMEMBERED: usize = 50;

impl History {
    fn finish(&self, label: &'static str, log: Log) -> Outcome {
        if !log.undo.is_empty() {
            let mut steps = lock(&self.0);
            steps.push(Step { label, undo: log.undo });
            if steps.len() > REMEMBERED {
                steps.remove(0);
            }
        }
        log.outcome
    }

    pub fn run(&self, ui: Ui, task: Task) -> std::result::Result<Outcome, String> {
        let undoable = FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE;
        let none = PCWSTR::null();
        let (label, log) = match task {
            Task::Transfer { paths, folder, moving } => {
                // 같은 폴더에 붙여 넣으면 Windows처럼 사본의 이름을 새로 짓는다.
                let same = !moving && paths.iter().all(|path| path.parent() == Some(&folder));
                let flags = if same { FOF_RENAMEONCOLLISION | FOFX_PRESERVEFILEEXTENSIONS } else { FOF_ALLOWUNDO };
                let log = perform(ui, flags, |operation| unsafe {
                    let (from, to) = (items::array(&paths)?, items::item(&folder)?);
                    if moving { operation.MoveItems(&from, &to) } else { operation.CopyItems(&from, &to) }
                });
                (if moving { "이동" } else { "복사" }, log)
            }
            Task::Rename { path, name } => {
                check_name(&name)?;
                let log = perform(ui, FOF_ALLOWUNDO, |operation| unsafe {
                    operation.RenameItem(&items::item(&path)?, &HSTRING::from(&name), None)
                });
                ("이름 바꾸기", log)
            }
            Task::Delete { paths, permanent } => {
                // 휴지통에 넣을 수 없어 완전히 지워지는 파일은 Windows가 먼저 묻는다.
                let flags = if permanent {
                    FILEOPERATION_FLAGS(0)
                } else {
                    undoable | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING
                };
                let log = perform(ui, flags, |operation| unsafe { operation.DeleteItems(&items::array(&paths)?) });
                ("삭제", log)
            }
            Task::NewFolder { folder } => {
                let name = HSTRING::from(free_name(&folder, "새 폴더", ""));
                let log = perform(ui, FOF_ALLOWUNDO, |operation| unsafe {
                    operation.NewItem(&items::item(&folder)?, FILE_ATTRIBUTE_DIRECTORY.0, &name, none, None)
                });
                ("새 폴더", log)
            }
            Task::NewFile { folder } => {
                let name = HSTRING::from(free_name(&folder, "새 텍스트 파일", ".txt"));
                let log = perform(ui, FOF_ALLOWUNDO, |operation| unsafe {
                    operation.NewItem(&items::item(&folder)?, FILE_ATTRIBUTE_NORMAL.0, &name, none, None)
                });
                ("새 파일", log)
            }
        };
        Ok(self.finish(label, log.map_err(|error| explain(&error))?))
    }

    /// 다른 프로그램이 클립보드나 끌기로 넘긴 것을 이 폴더에 넣는다. 압축 파일이나 메일 속 항목도 된다.
    pub fn paste(
        &self,
        ui: Ui,
        data: &IDataObject,
        folder: &Path,
        moving: bool,
    ) -> std::result::Result<Outcome, String> {
        let paths = items::paths_in(data);
        if !paths.is_empty() {
            return self.run(ui, Task::Transfer { paths, folder: folder.to_owned(), moving });
        }
        let log = perform(ui, FOF_ALLOWUNDO, |operation| unsafe {
            operation.CopyItems(&data.cast::<IUnknown>()?, &items::item(folder)?)
        });
        Ok(self.finish("복사", log.map_err(|error| explain(&error))?))
    }

    /// 마지막 일을 되돌리고 그 이름을 돌려준다.
    pub fn undo(&self, ui: Ui) -> std::result::Result<Option<(&'static str, Outcome)>, String> {
        let Some(step) = lock(&self.0).pop() else { return Ok(None) };
        let mut total = Outcome::default();
        for undo in step.undo.iter().rev() {
            let log = match undo {
                // 합쳐진 폴더의 안쪽 항목은 바깥 폴더와 함께 이미 돌아갔을 수 있다.
                Undo::Return { now, before } if now.exists() => put_back(ui, now, before),
                Undo::Discard(path) if path.exists() => {
                    let flags = FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING;
                    perform(ui, flags, |operation| unsafe { operation.DeleteItem(&items::item(path)?, None) })
                }
                _ => {
                    total.aborted = true;
                    continue;
                }
            };
            let done = log.map_err(|error| explain(&error))?.outcome;
            total.moved.extend(done.moved);
            total.removed.extend(done.removed);
            total.aborted |= done.aborted;
        }
        Ok(Some((step.label, total)))
    }
}

fn put_back(ui: Ui, now: &Path, before: &Path) -> Result<Log> {
    let (Some(folder), Some(name)) = (before.parent(), before.file_name()) else { return Ok(Log::default()) };
    let _ = std::fs::create_dir_all(folder);
    let log = perform(ui, FOF_ALLOWUNDO, |operation| unsafe {
        operation.MoveItem(&items::item(now)?, &items::item(folder)?, &HSTRING::from(name), None)
    })?;
    // 휴지통은 원래 위치를 적은 `$I…` 파일을 짝으로 둔다. 꺼냈으면 그 짝도 필요 없다.
    if let Some(name) = now.file_name().and_then(|name| name.to_str()).and_then(|name| name.strip_prefix("$R"))
        && now.components().any(|part| part.as_os_str().eq_ignore_ascii_case("$Recycle.Bin"))
        && !now.exists()
    {
        let _ = std::fs::remove_file(now.with_file_name(format!("$I{name}")));
    }
    Ok(log)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;
    use crate::shell::with_com;

    const QUIET: Ui = Ui { owner: 0, quiet: true };

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
    }

    fn setup() -> (TempDir, PathBuf, PathBuf) {
        let dir = TempDir::new();
        let (from, to) = (dir.join("원본 폴더"), dir.join("대상 폴더"));
        std::fs::create_dir_all(from.join("하위")).unwrap();
        std::fs::create_dir(&to).unwrap();
        std::fs::write(from.join("가 [1].txt"), "가").unwrap();
        std::fs::write(from.join("하위").join("안.txt"), "안").unwrap();
        (dir, from, to)
    }

    fn transfer(paths: &[&Path], folder: &Path, moving: bool) -> Task {
        Task::Transfer { paths: paths.iter().map(|path| path.to_path_buf()).collect(), folder: folder.into(), moving }
    }

    #[test]
    fn moves_and_puts_back() {
        with_com(|| {
            let (_dir, from, to) = setup();
            let history = History::default();
            let (file, folder) = (from.join("가 [1].txt"), from.join("하위"));
            let done = history.run(QUIET, transfer(&[&file, &folder], &to, true)).unwrap();
            assert_eq!(done.moved.len(), 2, "{done:?}");
            assert_eq!((file.exists(), read(&to.join("하위\\안.txt")).as_str()), (false, "안"));
            let (label, _) = history.undo(QUIET).unwrap().unwrap();
            assert_eq!((label, read(&file).as_str(), read(&folder.join("안.txt")).as_str()), ("이동", "가", "안"));
            assert!(std::fs::read_dir(&to).unwrap().next().is_none());
            assert!(history.undo(QUIET).unwrap().is_none());
        });
    }

    #[test]
    fn copies_and_renames_duplicates() {
        with_com(|| {
            let (_dir, from, to) = setup();
            let history = History::default();
            let file = from.join("가 [1].txt");
            history.run(QUIET, transfer(&[&file], &to, false)).unwrap();
            assert_eq!(read(&to.join("가 [1].txt")), "가");
            let done = history.run(QUIET, transfer(&[&file], &from, false)).unwrap();
            assert_eq!(done.created.len(), 1);
            assert_ne!(done.created[0], file);
            assert_eq!(read(&done.created[0]), "가");
            history.undo(QUIET).unwrap();
            assert!(!done.created[0].exists() && file.exists());
            history.undo(QUIET).unwrap();
            assert!(!to.join("가 [1].txt").exists());
        });
    }

    /// 합친 폴더에 원래 있던 파일은 되돌릴 때 건드리지 않아야 한다.
    #[test]
    fn undoing_a_merge_keeps_what_was_there() {
        for moving in [false, true] {
            with_com(|| {
                let (_dir, from, to) = setup();
                std::fs::create_dir(to.join("하위")).unwrap();
                std::fs::write(to.join("하위\\원래.txt"), "원래").unwrap();
                let history = History::default();
                history.run(QUIET, transfer(&[&from.join("하위")], &to, moving)).unwrap();
                assert_eq!(read(&to.join("하위\\안.txt")), "안");
                history.undo(QUIET).unwrap();
                assert_eq!(read(&to.join("하위\\원래.txt")), "원래", "moving={moving}");
                assert_eq!(read(&from.join("하위\\안.txt")), "안", "moving={moving}");
                assert!(!to.join("하위\\안.txt").exists(), "moving={moving}");
            });
        }
    }

    #[test]
    fn recycles_and_restores() {
        with_com(|| {
            let (_dir, from, _) = setup();
            let history = History::default();
            let (file, folder) = (from.join("가 [1].txt"), from.join("하위"));
            let done = history
                .run(QUIET, Task::Delete { paths: vec![file.clone(), folder.clone()], permanent: false })
                .unwrap();
            assert_eq!(done.removed.len(), 2);
            assert!(!file.exists() && !folder.exists());
            let recycled: Vec<PathBuf> = lock(&history.0)[0]
                .undo
                .iter()
                .map(|undo| match undo {
                    Undo::Return { now, .. } => now.clone(),
                    Undo::Discard(_) => panic!(),
                })
                .collect();
            history.undo(QUIET).unwrap();
            assert_eq!((read(&file).as_str(), read(&folder.join("안.txt")).as_str()), ("가", "안"));
            for path in recycled {
                let name = path.file_name().unwrap().to_str().unwrap().replacen("$R", "$I", 1);
                assert!(!path.exists() && !path.with_file_name(name).exists());
            }
        });
    }

    #[test]
    fn renames_and_creates() {
        with_com(|| {
            let (_dir, from, _) = setup();
            let history = History::default();
            let file = from.join("가 [1].txt");
            let rename = |name: &str| Task::Rename { path: file.clone(), name: name.into() };
            for bad in ["", " ", "a/b", "a:b", "끝."] {
                assert!(history.run(QUIET, rename(bad)).is_err(), "{bad:?}");
            }
            let done = history.run(QUIET, rename("나.md")).unwrap();
            assert_eq!(done.moved, [(file.clone(), from.join("나.md"))]);
            history.undo(QUIET).unwrap();
            assert!(file.exists());

            for name in ["새 폴더", "새 폴더 (2)"] {
                let done = history.run(QUIET, Task::NewFolder { folder: from.clone() }).unwrap();
                assert_eq!(done.created, [from.join(name)]);
                assert!(from.join(name).is_dir());
            }
            let done = history.run(QUIET, Task::NewFile { folder: from.clone() }).unwrap();
            assert_eq!(std::fs::metadata(&done.created[0]).unwrap().len(), 0);
            history.undo(QUIET).unwrap();
            assert!(!done.created[0].exists());
        });
    }

    #[test]
    fn works_with_long_paths() {
        with_com(|| {
            let (dir, from, _) = setup();
            let deep = (0..5).fold(dir.to_path_buf(), |path, _| path.join("가".repeat(50)));
            std::fs::create_dir_all(&deep).unwrap();
            assert!(deep.as_os_str().len() > 260);
            let history = History::default();
            history.run(QUIET, transfer(&[&from.join("가 [1].txt")], &deep, true)).unwrap();
            assert_eq!(read(&deep.join("가 [1].txt")), "가");
            history.undo(QUIET).unwrap();
            assert_eq!(read(&from.join("가 [1].txt")), "가");
        });
    }
}
