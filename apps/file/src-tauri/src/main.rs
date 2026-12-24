#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod config;
mod fs;
mod host;
mod preview;
mod protocol;
mod settings;
mod shell;
mod terminal;
mod window;

use std::sync::atomic::Ordering;

use tauri::Manager;

/// 실행 파일 하나가 세 역할을 한다. 문서를 해석하는 일은 멈추거나 죽어도 되도록 자식 프로세스에서 한다.
fn main() {
    // DLL을 지금 폴더에서 찾지 않는다. 내려받은 폴더에서 앱을 켜도 그 안의 DLL이 끼어들지 못한다.
    let _ = unsafe { windows::Win32::System::LibraryLoader::SetDllDirectoryW(windows::core::w!("")) };
    match std::env::args().nth(1).as_deref() {
        Some("--host=native") => preview::handler::serve(),
        Some("--host=menu") => shell::menu::serve(),
        Some("--host=hwp") => preview::hwp::serve(),
        _ => run(),
    }
}

fn run() {
    tauri::Builder::default()
        .manage(protocol::Files::default())
        .manage(fs::watch::Watch::default())
        .manage(fs::usage::Usage::default())
        .manage(preview::hwp::HwpHost::default())
        .manage(preview::handler::NativeHost::default())
        .manage(shell::menu::MenuHost::default())
        .manage(shell::operate::History::default())
        .manage(shell::drag::Hover::default())
        .manage(terminal::Terminals::default())
        .manage(window::Busy::default())
        .manage(window::Restart::default())
        .register_asynchronous_uri_scheme_protocol("nfile", |context, request, responder| {
            let app = context.app_handle().clone();
            std::thread::spawn(move || responder.respond(protocol::respond(&app, &request)));
        })
        .invoke_handler(tauri::generate_handler![
            commands::places,
            commands::start_path,
            commands::list_dir,
            commands::watch_dir,
            commands::open_entry,
            commands::usage_place,
            commands::usage_measure,
            commands::usage_cancel,
            commands::usage_report,
            commands::usage_known,
            commands::usage_touch,
            commands::describe,
            commands::read_text,
            commands::hwp_open,
            commands::hwp_text,
            commands::hwp_search,
            commands::native_show,
            commands::native_rect,
            commands::native_visible,
            commands::native_hide,
            commands::save_text,
            commands::set_busy,
            commands::close_window,
            commands::restart,
            commands::settings,
            commands::set_setting,
            commands::data_location,
            commands::check_location,
            commands::move_location,
            commands::pick_folder,
            commands::has_powershell_7,
            commands::exist,
            commands::run_task,
            commands::undo_task,
            commands::clipboard_put,
            commands::clipboard_has_files,
            commands::clipboard_paste,
            commands::show_menu,
            commands::show_properties,
            commands::accept_drops,
            commands::drag_hover,
            commands::start_drag,
            commands::drop_files,
            commands::terminal_open,
            commands::terminal_write,
            commands::terminal_go,
            commands::terminal_resize,
            commands::terminal_drawn,
            commands::terminal_close,
        ])
        .setup(|app| {
            window::create(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("앱을 시작할 수 없습니다")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<terminal::Terminals>().close_all();
                app.state::<preview::handler::NativeHost>().close();
                app.state::<shell::menu::MenuHost>().stop();
                app.state::<preview::hwp::HwpHost>().stop();
                let _ = app.state::<settings::Settings>().flush();
                if app.state::<window::Restart>().0.load(Ordering::Acquire)
                    && let Ok(exe) = std::env::current_exe()
                {
                    let _ = std::process::Command::new(exe).spawn();
                }
            }
        });
}
