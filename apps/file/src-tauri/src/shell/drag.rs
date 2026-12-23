//! 끌어다 놓기. 목록에서 끌기 시작하는 것과 창 위에 놓는 것을 모두 Windows 방식으로 한다.
//!
//! 창에 놓을 때 어느 폴더 위인지는 화면만 안다. 끄는 동안 위치를 화면에 알리고, 화면이 알려 준
//! 폴더로 커서 모양(이동/복사)을 정한다. 실제 이동과 복사는 놓은 다음 `operate`가 한다.
use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Com::*;
use windows::Win32::System::Ole::*;
use windows::Win32::System::SystemServices::{MK_CONTROL, MK_SHIFT, MODIFIERKEYS_FLAGS};
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;
use windows::core::{BOOL, Ref, Result, implement};

use super::items;
use crate::host::lock;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// 같은 드라이브면 이동, 아니면 복사
    Auto,
    Copy,
    Move,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum Event {
    Over {
        x: i32,
        y: i32,
    },
    /// 끌고 들어왔다. `folders`는 모두 폴더인지를 뜻한다.
    Enter {
        paths: Vec<PathBuf>,
        folders: bool,
    },
    Leave,
    Drop {
        x: i32,
        y: i32,
        paths: Vec<PathBuf>,
        mode: Mode,
    },
}

/// 화면이 알려 준, 지금 커서 아래에 놓았을 때 할 일
#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Spot {
    Folder {
        path: PathBuf,
    },
    /// 즐겨찾기에 고정한다. 파일은 그대로 둔다.
    Pin,
}

#[derive(Clone, Default)]
pub struct Hover(Arc<Mutex<Option<Spot>>>);

impl Hover {
    pub fn set(&self, spot: Option<Spot>) {
        *lock(&self.0) = spot;
    }
}

fn volume(path: &Path) -> Option<std::ffi::OsString> {
    path.components().next().map(|part| part.as_os_str().to_ascii_lowercase())
}

/// 자동일 때 옮길지 복사할지 정한다.
pub fn moves(mode: Mode, paths: &[PathBuf], folder: &Path) -> bool {
    match mode {
        Mode::Move => true,
        Mode::Copy => false,
        Mode::Auto => paths.iter().all(|path| volume(path) == volume(folder)),
    }
}

/// 놓을 수 없는 곳이면 거짓. 폴더를 자기 안으로 옮기거나, 이미 있는 폴더로 옮길 수는 없다.
pub fn allowed(paths: &[PathBuf], folder: &Path, moving: bool) -> bool {
    let lower = |path: &Path| PathBuf::from(path.as_os_str().to_ascii_lowercase());
    let folder = lower(folder);
    !paths.is_empty()
        && paths.iter().all(|path| {
            let path = lower(path);
            !folder.starts_with(&path) && !(moving && path.parent() == Some(&folder))
        })
}

fn mode(keys: MODIFIERKEYS_FLAGS) -> Mode {
    match (keys.contains(MK_CONTROL), keys.contains(MK_SHIFT)) {
        (true, false) => Mode::Copy,
        (false, true) => Mode::Move,
        _ => Mode::Auto,
    }
}

type Sink = Arc<dyn Fn(Event)>;

#[implement(IDropTarget)]
struct Target {
    window: HWND,
    hover: Hover,
    sink: Sink,
    paths: RefCell<Vec<PathBuf>>,
    last: Cell<(i32, i32)>,
    /// 끄는 파일의 반투명 그림을 우리 창 위에서도 보여준다.
    helper: Option<IDropTargetHelper>,
}

impl Target_Impl {
    fn client(&self, point: &POINTL) -> (i32, i32) {
        let mut point = POINT { x: point.x, y: point.y };
        unsafe {
            let _ = ScreenToClient(self.window, &mut point);
        }
        (point.x, point.y)
    }

    fn effect(&self, keys: MODIFIERKEYS_FLAGS, offered: DROPEFFECT) -> DROPEFFECT {
        let paths = self.paths.borrow();
        let hover = lock(&self.hover.0);
        let folder = match hover.as_ref() {
            Some(Spot::Folder { path }) => path,
            Some(Spot::Pin) if offered.contains(DROPEFFECT_LINK) => return DROPEFFECT_LINK,
            Some(Spot::Pin) => return offered & DROPEFFECT_COPY,
            None => return DROPEFFECT_NONE,
        };
        let moving = moves(mode(keys), &paths, folder);
        if !allowed(&paths, folder, moving) {
            return DROPEFFECT_NONE;
        }
        let wanted = if moving { DROPEFFECT_MOVE } else { DROPEFFECT_COPY };
        if offered.contains(wanted) { wanted } else { offered & DROPEFFECT_COPY }
    }
}

impl IDropTarget_Impl for Target_Impl {
    fn DragEnter(
        &self,
        data: Ref<'_, IDataObject>,
        _: MODIFIERKEYS_FLAGS,
        point: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        let paths = data.as_ref().map(items::paths_in).unwrap_or_default();
        self.hover.set(None);
        let (x, y) = self.client(point);
        self.last.set((x, y));
        let folders = !paths.is_empty() && paths.iter().all(|path| path.is_dir());
        (self.sink)(Event::Enter { paths: paths.clone(), folders });
        (self.sink)(Event::Over { x, y });
        *self.paths.borrow_mut() = paths;
        unsafe {
            *effect = DROPEFFECT_NONE;
            if let (Some(helper), Some(data)) = (&self.helper, data.as_ref()) {
                let _ = helper.DragEnter(self.window, data, &POINT { x: point.x, y: point.y }, *effect);
            }
        }
        Ok(())
    }

    fn DragOver(&self, keys: MODIFIERKEYS_FLAGS, point: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        let (x, y) = self.client(point);
        // 가만히 있어도 계속 불린다.
        if self.last.replace((x, y)) != (x, y) {
            (self.sink)(Event::Over { x, y });
        }
        unsafe {
            *effect = self.effect(keys, *effect);
            if let Some(helper) = &self.helper {
                let _ = helper.DragOver(&POINT { x: point.x, y: point.y }, *effect);
            }
        }
        Ok(())
    }

    fn DragLeave(&self) -> Result<()> {
        self.paths.borrow_mut().clear();
        (self.sink)(Event::Leave);
        if let Some(helper) = &self.helper {
            let _ = unsafe { helper.DragLeave() };
        }
        Ok(())
    }

    fn Drop(
        &self,
        data: Ref<'_, IDataObject>,
        keys: MODIFIERKEYS_FLAGS,
        point: &POINTL,
        effect: *mut DROPEFFECT,
    ) -> Result<()> {
        let paths = self.paths.take();
        let (x, y) = self.client(point);
        unsafe {
            if let (Some(helper), Some(data)) = (&self.helper, data.as_ref()) {
                let _ = helper.Drop(data, &POINT { x: point.x, y: point.y }, *effect);
            }
            // 옮기는 일은 앱이 한다. 이동이라고 답하면 보낸 쪽이 원본을 지워 버린다.
            *effect = DROPEFFECT_NONE;
        }
        (self.sink)(Event::Drop { x, y, paths, mode: mode(keys) });
        Ok(())
    }
}

/// 웹 화면이 만든 창들이 드롭을 먼저 받으므로 하나하나 등록한다. 창을 만든 스레드에서 부른다.
pub fn accept(window: HWND, hover: Hover, sink: impl Fn(Event) + 'static) {
    let sink: Sink = Arc::new(sink);
    let helper = unsafe { CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER).ok() };
    let target: IDropTarget =
        Target { window, hover, sink, paths: RefCell::default(), last: Cell::new((-1, -1)), helper }.into();
    let mut windows = vec![window];
    unsafe extern "system" fn collect(window: HWND, list: LPARAM) -> BOOL {
        unsafe { (*(list.0 as *mut Vec<HWND>)).push(window) };
        true.into()
    }
    unsafe {
        let _ = OleInitialize(None);
        let _ = EnumChildWindows(Some(window), Some(collect), LPARAM(&raw mut windows as isize));
        for window in windows {
            let _ = RevokeDragDrop(window);
            let _ = RegisterDragDrop(window, &target);
        }
    }
}

/// 끌기를 시작하고 놓을 때까지 기다린다. 창을 만든 스레드에서 부른다.
pub fn start(window: HWND, paths: &[PathBuf]) -> std::result::Result<(), String> {
    let run = || unsafe {
        let data = items::data_object(paths)?;
        SHDoDragDrop(Some(window), &data, None::<&IDropSource>, DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK)
    };
    match run() {
        Err(error) if error.code() != DRAGDROP_S_CANCEL => Err(error.message().trim().to_owned()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::testing::TempDir;

    #[test]
    fn decides_between_move_and_copy() {
        let paths = [PathBuf::from("C:\\가\\a.txt")];
        assert!(moves(Mode::Auto, &paths, Path::new("c:\\나")));
        assert!(!moves(Mode::Auto, &paths, Path::new("D:\\나")));
        assert!(moves(Mode::Move, &paths, Path::new("D:\\나")));
        assert!(!moves(Mode::Copy, &paths, Path::new("C:\\나")));
    }

    #[test]
    fn refuses_pointless_drops() {
        let folder = [PathBuf::from("C:\\가\\폴더")];
        assert!(!allowed(&folder, Path::new("C:\\가\\폴더"), false));
        assert!(!allowed(&folder, Path::new("c:\\가\\폴더\\안"), true));
        assert!(!allowed(&folder, Path::new("C:\\가"), true));
        assert!(allowed(&folder, Path::new("C:\\가"), false));
        assert!(allowed(&folder, Path::new("C:\\가\\폴더2"), true));
        assert!(!allowed(&[], Path::new("C:\\"), false));
    }

    /// 탐색기가 하듯이 드롭 대상을 직접 부른다.
    #[test]
    fn reports_drops_without_deleting_the_source() {
        let dir = TempDir::new();
        let file = dir.join("보고서.txt");
        std::fs::write(&file, "x").unwrap();
        unsafe { OleInitialize(None).unwrap() };
        let events = Arc::new(std::sync::Mutex::new(Vec::new()));
        let hover = Hover::default();
        let seen = events.clone();
        let target: IDropTarget = Target {
            window: HWND::default(),
            hover: hover.clone(),
            sink: Arc::new(move |event| seen.lock().unwrap().push(event)),
            paths: RefCell::default(),
            last: Cell::new((-1, -1)),
            helper: None,
        }
        .into();
        let data = items::data_object(std::slice::from_ref(&file)).unwrap();
        let all = DROPEFFECT_COPY | DROPEFFECT_MOVE;
        let (point, mut effect) = (POINTL { x: 5, y: 6 }, all);
        unsafe {
            target.DragEnter(&data, MODIFIERKEYS_FLAGS(1), point, &mut effect).unwrap();
            assert_eq!(effect, DROPEFFECT_NONE);
            hover.set(Some(Spot::Folder { path: dir.join("다른 폴더") }));
            for (keys, wanted) in [(1, DROPEFFECT_MOVE), (1 | MK_CONTROL.0, DROPEFFECT_COPY)] {
                effect = all;
                target.DragOver(MODIFIERKEYS_FLAGS(keys), point, &mut effect).unwrap();
                assert_eq!(effect, wanted);
            }
            target.Drop(&data, MK_SHIFT, point, &mut effect).unwrap();
            assert_eq!(effect, DROPEFFECT_NONE);
        }
        let events = events.lock().unwrap();
        assert!(matches!(&events[0], Event::Enter { paths, folders: false } if paths == std::slice::from_ref(&file)));
        assert!(matches!(events.last(), Some(Event::Drop { mode: Mode::Move, paths, .. }) if paths.len() == 1));
    }
}
