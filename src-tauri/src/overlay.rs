use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};
static KEY: AtomicU32 = AtomicU32::new(0);
static MODIFIERS: AtomicU32 = AtomicU32::new(0);
static TARGET: Mutex<Option<Target>> = Mutex::new(None);
type Geometry = (i32, i32, String, i32);
static GEOMETRY: Mutex<Option<Geometry>> = Mutex::new(None);
#[derive(Clone, serde::Serialize)]
pub struct Target {
    pub title: String,
    pub executable: String,
    pub game_id: String,
}
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Shortcut {
    pub vk: u32,
    pub modifiers: u32,
    pub label: String,
}
fn default_shortcut() -> Shortcut {
    Shortcut {
        vk: 0x77,
        modifiers: 0,
        label: "F8".into(),
    }
}
fn valid(s: &Shortcut) -> bool {
    (s.vk == 0 && s.modifiers == 0
        || (0x08..=0xfe).contains(&s.vk) && !matches!(s.vk, 0x10..=0x12 | 0x5b..=0x5c))
        && (s.modifiers != 0 || !matches!(s.vk, 0x08 | 0x0d | 0x1b | 0x25..=0x28))
        && s.modifiers & !7 == 0
        && !s.label.trim().is_empty()
        && s.label.len() <= 60
}
pub fn launched(db: &rusqlite::Connection, id: &str) -> Result<(), String> {
    let target = db.query_row("SELECT g.title, i.executable_path, g.id FROM game_installations i JOIN games g ON g.id=i.game_id WHERE i.id=?1", [id], |r| Ok(Target { title:r.get(0)?, executable:r.get::<_,Option<String>>(1)?.unwrap_or_default(), game_id:r.get(2)? }))
        .map_err(|e|e.to_string())?;
    *TARGET.lock().unwrap() = Some(target);
    Ok(())
}
#[tauri::command]
pub fn overlay_target() -> Option<Target> {
    TARGET.lock().unwrap().clone()
}
#[tauri::command]
pub fn overlay_shortcut_get(app: tauri::AppHandle) -> Result<Shortcut, String> {
    Ok(
        crate::detection::database::setting(&crate::user_database(&app)?, "overlay_shortcut")?
            .and_then(|s| serde_json::from_str::<Shortcut>(&s).ok())
            .filter(valid)
            .unwrap_or_else(default_shortcut),
    )
}
#[tauri::command]
pub fn overlay_shortcut_set(app: tauri::AppHandle, shortcut: Shortcut) -> Result<(), String> {
    if !valid(&shortcut) {
        return Err("Choose a non-modifier key and optional Ctrl, Alt or Shift.".into());
    }
    crate::detection::database::set_setting(
        &crate::user_database(&app)?,
        "overlay_shortcut",
        &serde_json::to_string(&shortcut).map_err(|e| e.to_string())?,
    )?;
    KEY.store(shortcut.vk, Relaxed);
    MODIFIERS.store(shortcut.modifiers, Relaxed);
    #[cfg(windows)]
    if shortcut.vk != 0 {
        start_worker(app);
    }
    Ok(())
}
static CLOSE: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
#[cfg(windows)]
fn start_worker(app: tauri::AppHandle) {
    static START: std::sync::Once = std::sync::Once::new();
    START.call_once(|| {
        std::thread::spawn(move || win::run(app));
    });
}

pub fn stop() {
    STOP.store(true, Relaxed);
}

#[tauri::command]
pub fn overlay_config(window: tauri::WebviewWindow) -> Result<(), String> {
    use tauri::Manager;
    if window.label() != "main" {
        return Err("Only the main window can configure the overlay".into());
    }
    let shortcut = overlay_shortcut_get(window.app_handle().clone())?;
    KEY.store(shortcut.vk, Relaxed);
    MODIFIERS.store(shortcut.modifiers, Relaxed);
    #[cfg(windows)]
    if shortcut.vk != 0 {
        start_worker(window.app_handle().clone());
    }
    Ok(())
}

#[tauri::command]
pub fn overlay_close(window: tauri::WebviewWindow) {
    if window.label() == "trainer-overlay" {
        CLOSE.store(true, Relaxed);
    }
}

// Physical bounds, including monitors with negative coordinates.
#[cfg(any(windows, test))]
fn bounds(x: i32, y: i32, w: i32, h: i32, dpi: u32) -> (i32, i32, u32, u32) {
    bounds_with(x, y, w, h, dpi, &(372, 490, "top-left".into(), 20))
}
#[cfg(any(windows, test))]
fn bounds_with(x: i32, y: i32, w: i32, h: i32, dpi: u32, geometry: &Geometry) -> (i32, i32, u32, u32) {
    let (width,height,anchor,margin) = geometry;
    let scale = (dpi.max(96) as f64 / 96.)
        .min(w as f64 / f64::from(width + margin * 2))
        .min(h as f64 / f64::from(height + margin * 2))
        .max(0.1);
    let inset = (f64::from(*margin) * scale) as i32;
    let panel_w = (f64::from(*width) * scale) as u32;
    let panel_h = (f64::from(*height) * scale) as u32;
    (
        if anchor.ends_with("right") { x + w - inset - panel_w as i32 } else { x + inset },
        if anchor.starts_with("bottom") { y + h - inset - panel_h as i32 } else { y + inset },
        panel_w,
        panel_h,
    )
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::{ptr::null_mut, sync::mpsc, time::Duration};
    use tauri::{PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, POINT, RECT},
        Graphics::Gdi::ClientToScreen,
        System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
        },
        UI::{
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey},
            WindowsAndMessaging::*,
        },
    };

    fn game_window(hwnd: HWND) -> bool {
        if hwnd.is_null() {
            return false;
        }
        // Only check the foreground executable name. No game input or rendering hooks.
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return false;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut len);
            CloseHandle(process);
            let target = TARGET.lock().unwrap().clone();
            ok != 0
                && target.is_some_and(|t| {
                    let target_name = std::path::Path::new(&t.executable)
                        .file_name()
                        .and_then(|n| n.to_str());
                    target_name.is_some_and(|name| {
                        String::from_utf16_lossy(&buf[..len as usize])
                            .rsplit('\\')
                            .next()
                            .is_some_and(|actual| actual.eq_ignore_ascii_case(name))
                    })
                })
        }
    }

    fn on_main<T: Send + 'static>(
        app: &tauri::AppHandle,
        task: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = mpsc::sync_channel(1);
        app.run_on_main_thread(move || {
            let _ = tx.send(task());
        })
        .map_err(|e| e.to_string())?;
        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|e| format!("Window operation timed out: {e}"))
    }

    fn place(panel: &tauri::WebviewWindow, game: HWND) -> tauri::Result<()> {
        let mut rect = RECT::default();
        let mut point = POINT::default();
        unsafe {
            if GetClientRect(game, &mut rect) == 0 || ClientToScreen(game, &mut point) == 0 {
                return Ok(());
            }
            let geometry = GEOMETRY.lock().unwrap().clone().unwrap_or((372,490,"top-left".into(),20));
            let (x, y, w, h) = bounds_with(
                point.x,
                point.y,
                rect.right,
                rect.bottom,
                GetDpiForWindow(game), &geometry,
            );
            let pos = PhysicalPosition::new(x, y);
            let size = PhysicalSize::new(w, h);
            if panel.outer_position()? != pos {
                panel.set_position(pos)?;
            }
            if panel.outer_size()? != size {
                panel.set_size(size)?;
            }
        }
        Ok(())
    }

    const NAV: &[(i32, u32, &str)] = &[
        (2, 0x26, "up"),
        (3, 0x28, "down"),
        (4, 0x0D, "select"),
        (5, 0x08, "back"),
        (6, 0x25, "back"),
        (7, 0x27, "select"),
        (8, 0x1B, "close"),
    ];
    fn unregister_nav() {
        for (id, _, _) in NAV {
            unsafe {
                UnregisterHotKey(null_mut(), *id);
            }
        }
    }
    fn register_nav() -> bool {
        for (id, vk, _) in NAV {
            if unsafe { RegisterHotKey(null_mut(), *id, MOD_NOREPEAT, *vk) } == 0 {
                unregister_nav();
                return false;
            }
        }
        true
    }

    fn open(app: &tauri::AppHandle, game: HWND) -> tauri::Result<Option<tauri::WebviewWindow>> {
        let geometry = TARGET.lock().unwrap().as_ref().and_then(|target| crate::community::packages::enabled_overlay(app, &target.game_id)).map(|appearance| appearance.geometry());
        *GEOMETRY.lock().unwrap() = geometry;
        let panel = WebviewWindowBuilder::new(app, "trainer-overlay", WebviewUrl::default())
            .title("Mod X trainer")
            .inner_size(372., 490.)
            .visible(false)
            .focused(false)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .disable_drag_drop_handler()
            .build()?;
        if unsafe { GetForegroundWindow() } != game || STOP.load(Relaxed) {
            panel.destroy()?;
            return Ok(None);
        }
        if let Ok(hwnd) = panel.hwnd() {
            unsafe {
                let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | WS_EX_NOACTIVATE as isize);
            }
        }
        if let Err(e) = place(&panel, game) {
            let _ = panel.destroy();
            return Err(e);
        }
        if let Ok(hwnd) = panel.hwnd() {
            unsafe {
                ShowWindow(hwnd.0, SW_SHOWNOACTIVATE);
            }
        }
        if unsafe { GetForegroundWindow() } != game {
            panel.destroy()?;
            return Ok(None);
        }
        Ok(Some(panel))
    }

    // RegisterHotKey and the WM_HOTKEY queue must stay on the same thread.
    pub(super) fn run(app: tauri::AppHandle) {
        use tauri::Emitter;
        let mut previous = null_mut();
        let mut active = false;
        let mut registered = 0;
        let mut game = null_mut();
        let mut panel: Option<tauri::WebviewWindow> = None;
        while !STOP.load(Relaxed) {
            let foreground = unsafe { GetForegroundWindow() };
            let key = KEY.load(Relaxed);
            let modifiers = MODIFIERS.load(Relaxed);
            if let Some(window) = panel.as_ref() {
                let alive = unsafe { IsWindow(game) != 0 && IsIconic(game) == 0 };
                let mut close =
                    CLOSE.swap(false, Relaxed) || foreground != game || !alive || key == 0;
                let mut msg = MSG::default();
                while unsafe { PeekMessageW(&mut msg, null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) }
                    != 0
                {
                    if msg.wParam as usize == 1 || msg.wParam as usize == 8 {
                        close = true;
                    } else if !close {
                        if let Some((_, _, action)) =
                            NAV.iter().find(|(id, _, _)| *id == msg.wParam as i32)
                        {
                            let _ = app.emit_to("trainer-overlay", "overlay-nav", *action);
                        }
                    }
                }
                if close {
                    unregister_nav();
                    unsafe {
                        UnregisterHotKey(null_mut(), 1);
                    }
                    registered = 0;
                    let closing = window.clone();
                    let _ = on_main(&app, move || closing.destroy());
                    panel = None;
                    previous = null_mut();
                    active = false;
                } else {
                    let moving = window.clone();
                    let hwnd = game as isize;
                    let _ = on_main(&app, move || place(&moving, hwnd as HWND));
                }
                std::thread::sleep(Duration::from_millis(35));
                continue;
            }
            if foreground != previous || key == 0 {
                previous = if key == 0 { null_mut() } else { foreground };
                active = key != 0 && game_window(foreground);
            }
            let wanted = if active { key | (modifiers << 16) } else { 0 };
            if wanted != registered {
                if registered != 0 {
                    unsafe { UnregisterHotKey(null_mut(), 1) };
                    registered = 0;
                }
                if wanted != 0 {
                    if unsafe { RegisterHotKey(null_mut(), 1, MOD_NOREPEAT | modifiers, key) } != 0
                    {
                        registered = wanted;
                    } else {
                        let _ = app.emit_to(
                            "main",
                            "overlay-error",
                            format!(
                                "Overlay shortcut unavailable. Choose another key in Settings."
                            ),
                        );
                        active = false;
                    }
                }
            }
            let mut msg = MSG::default();
            while unsafe { PeekMessageW(&mut msg, null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) }
                != 0
            {
                if registered == 0 || !game_window(foreground) {
                    continue;
                }
                active = false;
                previous = null_mut();
                game = foreground;
                CLOSE.store(false, Relaxed);
                let app_for_window = app.clone();
                let hwnd = game as isize;
                match on_main(&app, move || open(&app_for_window, hwnd as HWND)) {
                    Ok(Ok(Some(window))) if register_nav() => panel = Some(window),
                    Ok(Ok(Some(window))) => {
                        let _ = on_main(&app, move || window.destroy());
                        let _ = app.emit_to(
                            "main",
                            "overlay-error",
                            "Navigation keys unavailable. Close other hotkey tools and retry.",
                        );
                    }
                    Ok(Ok(None)) => {}
                    Ok(Err(e)) => {
                        let _ = app.emit_to(
                            "main",
                            "overlay-error",
                            format!("Overlay unavailable. {e}"),
                        );
                    }
                    Err(e) => {
                        let _ = app.emit_to(
                            "main",
                            "overlay-error",
                            format!("Overlay unavailable. {e}"),
                        );
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(
                if registered != 0 || panel.is_some() {
                    30
                } else {
                    120
                },
            ));
        }
        if registered != 0 {
            unsafe { UnregisterHotKey(null_mut(), 1) };
        }
        unregister_nav();
        if let Some(w) = panel {
            let _ = on_main(&app, move || w.destroy());
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn shortcuts_accept_combinations_and_reject_navigation_collisions() {
        use super::{Shortcut, valid};
        assert!(valid(&Shortcut {
            vk: 112,
            modifiers: 3,
            label: "Ctrl + Alt + F1".into()
        }));
        assert!(valid(&Shortcut {
            vk: 0,
            modifiers: 0,
            label: "Off".into()
        }));
        assert!(!valid(&Shortcut {
            vk: 38,
            modifiers: 0,
            label: "Up".into()
        }));
        assert!(!valid(&Shortcut {
            vk: 17,
            modifiers: 0,
            label: "Ctrl".into()
        }));
    }
    #[test]
    fn overlay_stays_inside_game() {
        for (x, y, w, h, dpi) in [
            (0, 0, 1360, 840, 96),
            (-1920, 0, 1920, 1080, 144),
            (0, -720, 1280, 720, 192),
            (100, 30, 800, 600, 120),
        ] {
            let (left, top, width, height) = super::bounds(x, y, w, h, dpi);
            assert!(
                left > x
                    && top > y
                    && left + (width as i32) < x + w
                    && top + (height as i32) < y + h
            );
        }
        for anchor in ["top-left", "top-right", "bottom-left", "bottom-right"] {
            let (left, top, width, height) = super::bounds_with(-1920, 0, 1920, 1080, 144, &(420,540,anchor.into(),24));
            assert!(left >= -1920 && top >= 0);
            assert!(left + width as i32 <= 0 && top + height as i32 <= 1080);
        }
    }
}
