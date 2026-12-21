use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, webview::NewWindowResponse,
};
use uuid::Uuid;

pub enum WindowKey {
    Account,
    TaskList,
    FocusTimer(Uuid),
    FocusWorkspace(Uuid),
    Subtasks(Uuid),
    QuickNotes(Uuid),
}

impl WindowKey {
    fn spec(&self) -> (String, String, &str, (f64, f64), (f64, f64), bool) {
        match self {
            Self::Account => (
                "account".into(),
                "/".into(),
                "Our Space",
                (1000., 760.),
                (420., 480.),
                false,
            ),
            Self::TaskList => (
                "task-list".into(),
                "/desktop/task-list".into(),
                "Our Space · Tasks",
                (420., 760.),
                (340., 440.),
                false,
            ),
            Self::FocusTimer(id) => (
                format!("focus-timer-{id}"),
                format!("/desktop/focus-timer/{id}"),
                "Our Space · Focus",
                (520., 760.),
                (400., 560.),
                true,
            ),
            Self::Subtasks(id) => (
                format!("subtasks-{id}"),
                format!("/desktop/subtasks/{id}"),
                "Our Space · Steps",
                (420., 640.),
                (340., 360.),
                false,
            ),
            Self::QuickNotes(id) => (
                format!("quick-notes-{id}"),
                format!("/desktop/quick-notes/{id}"),
                "Our Space · Quick Notes",
                (360., 420.),
                (320., 360.),
                false,
            ),
            Self::FocusWorkspace(id) => (
                format!("focus-workspace-{id}"),
                format!("/desktop/focus-workspace/{id}"),
                "Our Space · Workspace",
                (420., 640.),
                (340., 440.),
                true,
            ),
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Layout {
    x: i32,
    y: i32,
    width: f64,
    height: f64,
    pinned: bool,
    #[serde(default)]
    updated: u64,
}

#[derive(Serialize)]
pub struct WindowState {
    pub pinned: bool,
}

pub struct WindowManager {
    file: PathBuf,
    layouts: Mutex<HashMap<String, Layout>>,
    opening: tauri::async_runtime::Mutex<()>,
}

impl WindowManager {
    pub fn new(file: PathBuf) -> Self {
        let layouts = fs::read(&file)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        Self {
            file,
            layouts: Mutex::new(layouts),
            opening: tauri::async_runtime::Mutex::new(()),
        }
    }

    fn layout_key(label: &str) -> Option<&str> {
        if label == "task-list" {
            return Some(label);
        }
        ["focus-timer", "focus-workspace", "subtasks", "quick-notes"]
            .into_iter()
            .find(|kind| {
                label
                    .strip_prefix(kind)
                    .and_then(|suffix| suffix.strip_prefix('-'))
                    .is_some_and(|id| Uuid::parse_str(id).is_ok())
            })
    }

    fn is_route(window: &WebviewWindow, path: &str) -> bool {
        let Ok(expected) = Url::parse(env!("OUR_SPACE_DESKTOP_ORIGIN")) else {
            return false;
        };
        window
            .url()
            .is_ok_and(|url| url.origin() == expected.origin() && url.path() == path)
    }

    pub fn is_task_list(window: &WebviewWindow) -> bool {
        window.label() == "task-list" && Self::is_route(window, "/desktop/task-list")
    }

    pub fn may_launch_focus(window: &WebviewWindow, todo_id: Uuid) -> bool {
        match window.label() {
            "task-list" => Self::is_route(window, "/desktop/task-list"),
            "account" => Self::is_route(window, &format!("/focus/{todo_id}")),
            _ => false,
        }
    }

    pub fn editable(window: &WebviewWindow) -> Result<(), String> {
        let label = window.label();
        let expected = match Self::layout_key(label) {
            Some("task-list") => "/desktop/task-list".to_owned(),
            Some(kind) => format!("/desktop/{kind}/{}", &label[kind.len() + 1..]),
            None => return Err("Invalid panel".into()),
        };
        if Self::is_route(window, &expected) {
            Ok(())
        } else {
            Err("Invalid panel route".into())
        }
    }

    pub async fn open(app: &AppHandle, key: WindowKey) -> Result<(), String> {
        let manager = app.state::<Self>();
        let (label, route, title, size, minimum, default_pin) = key.spec();
        let _opening = manager.opening.lock().await;
        let restore = |window: &WebviewWindow| -> Result<(), String> {
            window
                .show()
                .and_then(|_| window.unminimize())
                .map_err(|error| error.to_string())?;
            if let Err(error) = window.set_focus() {
                log::debug!("Unable to activate {label}: {error}");
            }
            Ok(())
        };
        if let Some(window) = app.get_webview_window(&label) {
            return restore(&window);
        }

        let origin = Url::parse(env!("OUR_SPACE_DESKTOP_ORIGIN"))
            .map_err(|_| "Desktop server is not configured / 尚未配置桌面服务器".to_owned())?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| error.to_string())?;
        let response = client.head(origin.clone()).send().await.map_err(|_| {
            "Cannot connect to Our Space. Try again. / 无法连接，请重试。".to_owned()
        })?;
        if !(response.status().is_success() || response.status().is_redirection()) {
            return Err("Our Space is unavailable. Try again. / 服务暂不可用，请重试。".into());
        }

        let url = origin.join(&route).map_err(|error| error.to_string())?;
        let allowed = origin.origin();
        let saved = Self::layout_key(&label)
            .and_then(|_| manager.layouts.lock().ok()?.get(&label).copied());
        let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
            .title(title)
            .inner_size(size.0, size.1)
            .min_inner_size(minimum.0, minimum.1)
            .resizable(true)
            .visible(false)
            .always_on_top(saved.map_or(default_pin, |layout| layout.pinned))
            .on_navigation(move |url| {
                url.origin() == allowed && url.username().is_empty() && url.password().is_none()
            })
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .build()
            .map_err(|error| error.to_string())?;
        if let Some(layout) = saved {
            Self::restore_bounds(&window, layout, minimum);
        }
        restore(&window)
    }

    fn restore_bounds(window: &WebviewWindow, layout: Layout, minimum: (f64, f64)) {
        let Ok(monitors) = window.available_monitors() else {
            return;
        };
        let contains = |position: &PhysicalPosition<i32>, size: &tauri::PhysicalSize<u32>| {
            let x = i64::from(layout.x) - i64::from(position.x);
            let y = i64::from(layout.y) - i64::from(position.y);
            x >= 0 && x < i64::from(size.width) && y >= 0 && y < i64::from(size.height)
        };
        let monitor = monitors
            .into_iter()
            .find(|monitor| {
                let area = monitor.work_area();
                contains(&area.position, &area.size)
            })
            .or_else(|| window.primary_monitor().ok().flatten());
        let Some(monitor) = monitor else {
            return;
        };
        let area = monitor.work_area();
        let dpi = monitor.scale_factor();
        let width = layout
            .width
            .max(minimum.0)
            .min(f64::from(area.size.width) / dpi);
        let height = layout
            .height
            .max(minimum.1)
            .min(f64::from(area.size.height) / dpi);
        let max_x = area
            .position
            .x
            .saturating_add((f64::from(area.size.width) - width * dpi).max(0.) as i32);
        let max_y = area
            .position
            .y
            .saturating_add((f64::from(area.size.height) - height * dpi).max(0.) as i32);
        let _ = window.set_position(PhysicalPosition::new(
            layout.x.clamp(area.position.x, max_x),
            layout.y.clamp(area.position.y, max_y),
        ));
        // Explicit physical size uses the target monitor's scale even before the move is delivered.
        let _ = window.set_size(LogicalSize::new(width, height).to_physical::<u32>(dpi));
    }

    pub fn save(&self, window: &WebviewWindow) {
        self.capture(window, true);
    }

    pub fn capture(&self, window: &WebviewWindow, persist: bool) {
        if Self::layout_key(window.label()).is_none() {
            return;
        }
        let key = window.label();
        let updated = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let Ok(mut layouts) = self.layouts.lock() else {
            return;
        };
        let pinned = window.is_always_on_top().unwrap_or(false);
        if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(true) {
            if let Some(layout) = layouts.get_mut(key) {
                layout.pinned = pinned;
                layout.updated = updated;
            }
        } else if let (Ok(position), Ok(size), Ok(dpi)) = (
            window.outer_position(),
            window.inner_size(),
            window.scale_factor(),
        ) {
            let size = size.to_logical::<f64>(dpi);
            layouts.insert(
                key.into(),
                Layout {
                    x: position.x,
                    y: position.y,
                    width: size.width,
                    height: size.height,
                    pinned,
                    updated,
                },
            );
        }
        if layouts.len() > 64 {
            let mut recent: Vec<_> = layouts
                .iter()
                .map(|(key, value)| (key.clone(), value.updated))
                .collect();
            recent.sort_unstable_by_key(|entry| std::cmp::Reverse(entry.1));
            for (key, _) in recent.into_iter().skip(64) {
                layouts.remove(&key);
            }
        }
        if !persist {
            return;
        }
        let Some(directory) = self.file.parent() else {
            return;
        };
        let temp = self.file.with_extension("tmp");
        let result = serde_json::to_vec(&*layouts)
            .map_err(std::io::Error::other)
            .and_then(|data| fs::create_dir_all(directory).and_then(|_| fs::write(&temp, data)))
            .and_then(|_| fs::rename(temp, &self.file));
        if let Err(error) = result {
            log::warn!("Unable to save desktop layout: {error}");
        }
    }
}
