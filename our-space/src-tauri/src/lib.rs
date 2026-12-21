mod window_manager;

use tauri::{Manager, WebviewWindow};
use uuid::Uuid;
use window_manager::{WindowKey, WindowManager, WindowState};

#[tauri::command]
async fn open_account(app: tauri::AppHandle, caller: WebviewWindow) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::Account).await
}

#[tauri::command]
async fn open_task_list(app: tauri::AppHandle, caller: WebviewWindow) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::TaskList).await
}

#[tauri::command]
async fn open_focus_timer(
    app: tauri::AppHandle,
    caller: WebviewWindow,
    todo_id: Uuid,
) -> Result<(), String> {
    if !WindowManager::may_launch_focus(&caller, todo_id) {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::FocusTimer(todo_id)).await
}

#[tauri::command]
async fn open_focus_workspace(
    app: tauri::AppHandle,
    caller: WebviewWindow,
    todo_id: Uuid,
) -> Result<(), String> {
    if !WindowManager::may_launch_focus(&caller, todo_id) {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::FocusWorkspace(todo_id)).await
}

#[tauri::command]
async fn open_subtasks(
    app: tauri::AppHandle,
    caller: WebviewWindow,
    todo_id: Uuid,
) -> Result<(), String> {
    if !WindowManager::is_task_list(&caller) {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::Subtasks(todo_id)).await
}

#[tauri::command]
async fn open_quick_notes(
    app: tauri::AppHandle,
    caller: WebviewWindow,
    todo_id: Uuid,
) -> Result<(), String> {
    if !WindowManager::is_task_list(&caller) {
        return Err("Invalid launcher".into());
    }
    WindowManager::open(&app, WindowKey::QuickNotes(todo_id)).await
}

#[tauri::command]
fn set_current_window_pinned(window: WebviewWindow, pinned: bool) -> Result<WindowState, String> {
    WindowManager::editable(&window)?;
    window
        .set_always_on_top(pinned)
        .map_err(|error| error.to_string())?;
    window.state::<WindowManager>().save(&window);
    get_current_window_state(window)
}

#[tauri::command]
fn get_current_window_state(window: WebviewWindow) -> Result<WindowState, String> {
    WindowManager::editable(&window)?;
    Ok(WindowState {
        pinned: window
            .is_always_on_top()
            .map_err(|error| error.to_string())?,
    })
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            open_account,
            open_task_list,
            open_focus_timer,
            open_focus_workspace,
            open_subtasks,
            open_quick_notes,
            get_current_window_state,
            set_current_window_pinned,
        ])
        .setup(|app| {
            let directory = app.path().app_local_data_dir()?;
            app.manage(WindowManager::new(
                directory.join("desktop-windows-v1.json"),
            ));
            Ok(())
        })
        .on_window_event(|window, event| {
            let Some(webview) = window.get_webview_window(window.label()) else {
                return;
            };
            let manager = window.state::<WindowManager>();
            match event {
                tauri::WindowEvent::CloseRequested { .. } => manager.save(&webview),
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
                    if window.is_visible().unwrap_or(false) =>
                {
                    manager.capture(&webview, false)
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Our Space Desktop")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                for window in app.webview_windows().values() {
                    app.state::<WindowManager>().save(window);
                }
            }
        });
}
