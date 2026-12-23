//! 창 만들기와 위치 기억
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{App, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::config::{self, data_dir};
use crate::preview::handler::NativeHost;
use crate::settings::Settings;

#[derive(Serialize, Deserialize)]
struct Placement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

/// 저장하지 않은 파일이나 실행 중인 명령이 있으면 참. 닫기 전에 화면이 먼저 묻는다.
#[derive(Default)]
pub struct Busy(pub AtomicBool);

/// 참이면 앱이 끝난 다음 다시 켠다.
#[derive(Default)]
pub struct Restart(pub AtomicBool);

pub fn create(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let data = data_dir();
    std::fs::create_dir_all(&data)?;
    let (settings, problem) = Settings::load(&data);
    if let Some(problem) = problem {
        config::warn(&problem);
    }
    let saved = placement(&settings);
    app.manage(settings);

    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Nemogrim File")
        .inner_size(1440.0, 900.0)
        .min_inner_size(820.0, 480.0)
        .background_color(tauri::window::Color(13, 15, 19, 255))
        .data_directory(data.join("webview"))
        // 문서 속 링크가 앱 화면을 다른 페이지로 바꾸지 못하게 한다.
        .on_navigation(|url| {
            // WebView2에서는 http://tauri.localhost로 열리지만 여기에는 tauri://localhost로 온다.
            url.scheme() == "tauri"
                || url.host_str() == Some("tauri.localhost")
                || (cfg!(debug_assertions) && url.port() == Some(5177))
        })
        // 끌어다 놓기는 shell::drag가 직접 받는다.
        .disable_drag_drop_handler()
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .visible(false)
        .build()?;

    if let Some(saved) = saved {
        restore(&window, &saved)?;
    }
    window.show()?;

    let target = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) => target.state::<NativeHost>().follow(),
        WindowEvent::CloseRequested { api, .. } => {
            if target.state::<Busy>().0.load(Ordering::Acquire) {
                api.prevent_close();
                let _ = target.emit("close-requested", ());
                return;
            }
            // 위치 저장에 실패해도 닫기를 막지 않는다.
            let _ = save(&target);
        }
        _ => {}
    });
    Ok(())
}

fn restore(window: &WebviewWindow, saved: &Placement) -> tauri::Result<()> {
    // 모니터 구성이 바뀌어 창이 화면 밖에 있으면 무시한다.
    let visible = window.available_monitors()?.iter().any(|monitor| {
        let (origin, size) = (monitor.position(), monitor.size());
        saved.x + saved.width as i32 > origin.x + 100
            && saved.x < origin.x + size.width as i32 - 100
            && saved.y >= origin.y - 20
            && saved.y < origin.y + size.height as i32 - 50
    });
    if visible {
        window.set_position(tauri::PhysicalPosition::new(saved.x, saved.y))?;
        window.set_size(tauri::PhysicalSize::new(saved.width, saved.height))?;
    }
    if saved.maximized {
        window.maximize()?;
    }
    Ok(())
}

fn placement(settings: &Settings) -> Option<Placement> {
    serde_json::from_value(settings.get("window")?).ok()
}

/// 파일에는 앱이 끝날 때 쓴다.
fn save(window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    if window.is_minimized()? {
        return Ok(());
    }
    let maximized = window.is_maximized()?;
    let settings = window.state::<Settings>();
    let placement = match placement(&settings) {
        // 최대화한 채로 닫으면 원래 크기를 그대로 둔다.
        Some(previous) if maximized => Placement { maximized, ..previous },
        _ => {
            let (position, size) = (window.outer_position()?, window.inner_size()?);
            Placement { x: position.x, y: position.y, width: size.width, height: size.height, maximized }
        }
    };
    settings.set("window".into(), serde_json::to_value(&placement)?, |_| ());
    Ok(())
}
