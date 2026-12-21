use std::{env, fs, path::PathBuf};
use tauri_build::{AppManifest, Attributes};
use url::Url;

fn main() {
    println!("cargo:rerun-if-env-changed=OUR_SPACE_DESKTOP_ORIGIN");
    println!("cargo:rerun-if-env-changed=OUR_SPACE_DESKTOP_DEV");
    println!("cargo:rerun-if-changed=capabilities/default.json");

    let origin = if env::var("OUR_SPACE_DESKTOP_DEV").as_deref() == Ok("1") {
        assert_eq!(env::var("PROFILE").as_deref(), Ok("debug"));
        Some("http://localhost:3000".to_owned())
    } else {
        env::var("OUR_SPACE_DESKTOP_ORIGIN").ok().map(|value| {
            let url = Url::parse(&value).expect("invalid desktop origin");
            assert!(
                url.scheme() == "https"
                    && url.host_str().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.path() == "/"
                    && url.query().is_none()
                    && url.fragment().is_none()
                    && !value.contains('*'),
                "desktop origin must be one HTTPS origin"
            );
            url.origin().ascii_serialization()
        })
    };
    println!(
        "cargo:rustc-env=OUR_SPACE_DESKTOP_ORIGIN={}",
        origin.as_deref().unwrap_or("")
    );

    let directory = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("desktop-acl");
    fs::create_dir_all(&directory).unwrap();
    fs::copy("capabilities/default.json", directory.join("launcher.json")).unwrap();
    let capability = |identifier: &str, windows: &[&str], routes: &[&str], permissions: &[&str]| {
        let urls: Vec<_> = routes
            .iter()
            .filter_map(|route| origin.as_ref().map(|base| format!("{base}{route}")))
            .collect();
        let value = serde_json::json!({
            "identifier": identifier, "windows": windows, "local": false,
            "remote": { "urls": urls }, "permissions": permissions,
        });
        fs::write(
            directory.join(format!("{identifier}.json")),
            value.to_string(),
        )
        .unwrap();
    };
    if origin.is_some() {
        capability(
            "task-list",
            &["task-list"],
            &["/*"],
            &[
                "allow-open-focus-timer",
                "allow-open-subtasks",
                "allow-open-quick-notes",
                "allow-get-current-window-state",
                "allow-set-current-window-pinned",
            ],
        );
        capability(
            "account-focus",
            &["account"],
            &["/*"],
            &["allow-open-focus-timer", "allow-open-focus-workspace"],
        );
        capability(
            "focus-timer",
            &["focus-timer-*"],
            &["/*"],
            &[
                "allow-get-current-window-state",
                "allow-set-current-window-pinned",
            ],
        );
        capability(
            "task-detail-panels",
            &["subtasks-*", "quick-notes-*"],
            &["/*"],
            &[
                "allow-get-current-window-state",
                "allow-set-current-window-pinned",
            ],
        );
        capability(
            "legacy-workspace",
            &["focus-workspace-*"],
            &["/*"],
            &[
                "allow-get-current-window-state",
                "allow-set-current-window-pinned",
            ],
        );
    }
    // A rebuild without an origin must not retain permissions from a previous build.
    if origin.is_none() {
        for name in [
            "task-list",
            "account-focus",
            "focus-timer",
            "legacy-workspace",
            "task-detail-panels",
        ] {
            let path = directory.join(format!("{name}.json"));
            if path.exists() {
                fs::remove_file(path).unwrap();
            }
        }
    }
    let pattern = directory
        .join("*.json")
        .to_string_lossy()
        .replace('\\', "/");
    tauri_build::try_build(
        Attributes::new()
            .capabilities_path_pattern(Box::leak(pattern.into_boxed_str()))
            .app_manifest(AppManifest::new().commands(&[
                "open_account",
                "open_task_list",
                "open_focus_timer",
                "open_focus_workspace",
                "open_subtasks",
                "open_quick_notes",
                "get_current_window_state",
                "set_current_window_pinned",
            ])),
    )
    .expect("desktop build configuration");
}
