//! Built-in Watch Dogs only. Community packages never supply a path or digest.
use std::{sync::Mutex, time::Duration};
use tauri::Manager;

#[cfg(windows)]
mod win {
    use sha2::{Digest, Sha256};
    use std::{
        ffi::c_void,
        os::windows::{ffi::OsStrExt, fs::OpenOptionsExt},
        path::Path,
    };
    type Control = unsafe extern "C" fn(i32, i32, *mut u32, *mut u8, u32) -> i32;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryExW(path: *const u16, file: *mut c_void, flags: u32) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    }
    // Hold one reference for the lifetime of Mod X. No background thread runs in the DLL.
    static API: std::sync::OnceLock<Control> = std::sync::OnceLock::new();
    pub fn load(dir: &Path) -> Result<(), String> {
        if API.get().is_some() {
            return Ok(());
        }
        let path = dir.join("watchdogs").join("WatchDogs.dll");
        let manifest: serde_json::Value =
            serde_json::from_str(include_str!("../watchdogs/modx.json"))
                .map_err(|e| e.to_string())?;
        let mut f = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&path)
            .map_err(|e| format!("Watch Dogs DLL unavailable. {e}"))?;
        let mut hash = Sha256::new();
        std::io::copy(&mut f, &mut hash).map_err(|e| e.to_string())?;
        if manifest["sha256"] != format!("{:x}", hash.finalize()) {
            return Err("Watch Dogs DLL integrity check failed".into());
        }
        let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        // Absolute application resource path and system dependencies only.
        unsafe {
            let handle = LoadLibraryExW(wide.as_ptr(), std::ptr::null_mut(), 0x800);
            if handle.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let p = GetProcAddress(handle, c"WD_Control".as_ptr().cast());
            if p.is_null() {
                return Err("Watch Dogs binding API missing".into());
            }
            let _ = API.set(std::mem::transmute::<*mut c_void, Control>(p));
        }
        Ok(())
    }
    pub fn call(id: i32, on: bool) -> Result<u32, String> {
        let Some(api) = API.get() else { return Ok(0) };
        let mut mask = 0;
        let mut err = [0u8; 256];
        let rc = unsafe { api(id, on as i32, &mut mask, err.as_mut_ptr(), 256) };
        if rc != 0 {
            return Err(String::from_utf8_lossy(&err)
                .trim_end_matches('\0')
                .to_owned());
        }
        Ok(mask)
    }
}
#[cfg(not(windows))]
mod win {
    pub fn load(_: &std::path::Path) -> Result<(), String> {
        Err("Requires Windows x64".into())
    }
    pub fn call(_: i32, _: bool) -> Result<u32, String> {
        Ok(0)
    }
}
#[derive(Default)]
struct Session {
    started: bool,
    closing: bool,
    error: Option<String>,
}
static STATE: Mutex<Session> = Mutex::new(Session {
    started: false,
    closing: false,
    error: None,
});

fn dispatch(dir: &std::path::Path, id: i32, on: bool) -> Result<u32, String> {
    let mut state = STATE.lock().map_err(|e| e.to_string())?;
    if state.closing {
        return Err("Closing Watch Dogs trainer".into());
    }
    if id == 0 {
        if let Some(e) = state.error.take() {
            return Err(e);
        }
        return win::call(0, false);
    }
    if !matches!(id, 1..=16 | 18 | 19) || id >= 18 && !on {
        return Err("Invalid Watch Dogs control".into());
    }
    if !state.started {
        win::load(dir)?;
        state.started = true;
        std::thread::spawn(|| {
            loop {
                std::thread::sleep(Duration::from_millis(60));
                let Ok(mut state) = STATE.lock() else { break };
                if state.closing {
                    break;
                }
                if let Err(e) = win::call(0, false) {
                    state.error = Some(e)
                }
            }
        });
    }
    win::call(id, on)
}
#[tauri::command]
pub async fn watch_dogs_control(app: tauri::AppHandle, id: i32, on: bool) -> Result<u32, String> {
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || dispatch(&dir, id, on))
        .await
        .map_err(|e| e.to_string())?
}
pub fn shutdown() -> Result<(), String> {
    let mut state = STATE.lock().map_err(|e| e.to_string())?;
    for _ in 0..8 {
        if win::call(-1, false).is_ok() {
            state.closing = true;
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    win::call(-1, false)?;
    state.closing = true;
    Ok(())
}
#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn bundled_watch_dogs_api() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        super::win::load(root).unwrap();
        assert_eq!(super::win::call(0, false).unwrap(), 0);
        assert!(super::win::call(17, true).is_err());
        assert_eq!(super::win::call(-1, false).unwrap(), 0);
    }
}
