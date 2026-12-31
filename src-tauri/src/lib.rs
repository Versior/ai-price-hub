pub mod engine;
pub mod models;
pub mod shield;
pub mod verifier;

use crate::engine::HubEngine;
use crate::models::*;
use std::sync::Arc;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    engine: Arc<HubEngine>,
}

#[tauri::command]
async fn search_all(
    state: State<'_, AppState>,
    q: String,
    force: Option<bool>,
) -> Result<SearchResponse, String> {
    Ok(state.engine.search_all(&q, force.unwrap_or(false)).await)
}

#[tauri::command]
async fn search_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    seq: u64,
    q: String,
    force: Option<bool>,
) -> Result<SearchResponse, String> {
    let app_clone = app.clone();
    let resp = state
        .engine
        .search_stream(seq, &q, force.unwrap_or(false), move |chunk| {
            let _ = app_clone.emit("search-chunk", chunk);
        })
        .await;
    Ok(resp)
}

#[tauri::command]
async fn get_search_snapshot(
    state: State<'_, AppState>,
    q: String,
) -> Result<Option<SearchResponse>, String> {
    Ok(state.engine.get_disk_snapshot(&q))
}

#[tauri::command]
async fn verify_offer(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> Result<VerifyResult, String> {
    let res = verifier::verify_offer_via_webview(&app, &state.engine.shield, &url).await;
    let _ = app.emit("shield-updated", state.engine.shield_snapshot());
    Ok(res)
}

#[tauri::command]
async fn get_shield(state: State<'_, AppState>) -> Result<ShieldStatus, String> {
    Ok(state.engine.shield_snapshot())
}

#[tauri::command]
async fn clear_verify_cache(state: State<'_, AppState>) -> Result<ShieldStatus, String> {
    state.engine.shield.clear_verify_cache();
    Ok(state.engine.shield_snapshot())
}

#[tauri::command]
async fn apply_settings(
    state: State<'_, AppState>,
    patch: RuntimeSettingsPatch,
) -> Result<ShieldStatus, String> {
    state.engine.apply_settings(patch);
    Ok(state.engine.shield_snapshot())
}

#[tauri::command]
async fn fetch_channels(
    state: State<'_, AppState>,
    kind: String,
    force: Option<bool>,
) -> Result<ChannelsPayload, String> {
    Ok(state
        .engine
        .fetch_channels(&kind, force.unwrap_or(false))
        .await)
}

#[tauri::command]
async fn verify_tg_channel(
    state: State<'_, AppState>,
    url: String,
) -> Result<TgPreviewResult, String> {
    Ok(state.engine.verify_tg_channel(&url).await)
}

#[tauri::command]
async fn fetch_market_catalog(
    state: State<'_, AppState>,
    force: Option<bool>,
) -> Result<MarketCatalogResponse, String> {
    Ok(state.engine.fetch_market_catalog(force.unwrap_or(false)).await)
}

#[tauri::command]
async fn fetch_category_trend(
    state: State<'_, AppState>,
    code: String,
    days: Option<u32>,
) -> Result<CategoryTrendResponse, String> {
    Ok(state.engine.fetch_category_trend(&code, days.unwrap_or(30)).await)
}

#[tauri::command]
async fn fetch_market_changes(
    state: State<'_, AppState>,
    kind: Option<String>,
) -> Result<MarketChangesResponse, String> {
    Ok(state
        .engine
        .fetch_market_changes(kind.as_deref().unwrap_or("price_drop"))
        .await)
}

#[tauri::command]
async fn fetch_product_history(
    state: State<'_, AppState>,
    product_id: String,
    days: Option<u32>,
) -> Result<ProductHistoryResponse, String> {
    Ok(state
        .engine
        .fetch_product_history(&product_id, days.unwrap_or(90))
        .await)
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        open::that(trimmed).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 跨平台轻量系统原生通知（用于盯盘降价/补货提醒，零重型外部插件依赖）
#[tauri::command]
fn send_native_notification(title: String, body: String) -> Result<(), String> {
    let safe_title = title.replace(['"', '\\', '\n', '\r'], " ");
    let safe_body = body.replace(['"', '\\', '\n', '\r'], " ");

    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            safe_body, safe_title
        );
        let _ = std::process::Command::new("osascript")
            .args(["-e", &script])
            .spawn();
    }

    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("notify-send")
            .args([&safe_title, &safe_body])
            .spawn();
    }

    #[cfg(target_os = "windows")]
    {
        let ps = format!(
            "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
             $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
             $nodes = $xml.GetElementsByTagName('text'); \
             $nodes.Item(0).AppendChild($xml.CreateTextNode('{}')) | Out-Null; \
             $nodes.Item(1).AppendChild($xml.CreateTextNode('{}')) | Out-Null; \
             $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
             [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('AI Price Hub').Show($toast);",
            safe_title.replace('\'', " "),
            safe_body.replace('\'', " ")
        );
        let _ = std::process::Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps])
            .spawn();
    }

    Ok(())
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn run() {
    let engine = Arc::new(HubEngine::new(None));

    tauri::Builder::default()
        .manage(AppState { engine })
        .setup(|app| {
            let open_settings = MenuItemBuilder::with_id("open_settings", "偏好设置…")
                .accelerator("CmdOrCtrl+,")
                .build(app)?;
            let refresh_item = MenuItemBuilder::with_id("force_refresh", "强制刷新")
                .accelerator("CmdOrCtrl+R")
                .build(app)?;
            let focus_search = MenuItemBuilder::with_id("focus_search", "聚焦搜索框")
                .accelerator("CmdOrCtrl+L")
                .build(app)?;
            let open_cmd = MenuItemBuilder::with_id("open_command", "命令面板")
                .accelerator("CmdOrCtrl+K")
                .build(app)?;

            let app_submenu = SubmenuBuilder::new(app, "AI 卡网聚合搜索")
                .item(&PredefinedMenuItem::about(app, Some("关于 AI Price Hub"), None)?)
                .item(&open_settings)
                .separator()
                .item(&PredefinedMenuItem::hide(app, None)?)
                .item(&PredefinedMenuItem::quit(app, Some("退出"))?)
                .build()?;

            let edit_submenu = SubmenuBuilder::new(app, "编辑")
                .item(&PredefinedMenuItem::undo(app, None)?)
                .item(&PredefinedMenuItem::redo(app, None)?)
                .separator()
                .item(&PredefinedMenuItem::cut(app, None)?)
                .item(&PredefinedMenuItem::copy(app, None)?)
                .item(&PredefinedMenuItem::paste(app, None)?)
                .item(&PredefinedMenuItem::select_all(app, None)?)
                .build()?;

            let view_submenu = SubmenuBuilder::new(app, "视图")
                .item(&refresh_item)
                .item(&focus_search)
                .item(&open_cmd)
                .build()?;

            let window_submenu = SubmenuBuilder::new(app, "窗口")
                .item(&PredefinedMenuItem::minimize(app, None)?)
                .item(&PredefinedMenuItem::maximize(app, None)?)
                .build()?;

            let menu = MenuBuilder::new(app)
                .items(&[&app_submenu, &edit_submenu, &view_submenu, &window_submenu])
                .build()?;
            app.set_menu(menu)?;

            // 原生系统托盘常驻（点击呼出主窗口，右键含刷新与退出）
            let tray_show = MenuItemBuilder::with_id("tray_show", "显示主窗口").build(app)?;
            let tray_refresh = MenuItemBuilder::with_id("tray_refresh", "立即刷新行情").build(app)?;
            let tray_quit = MenuItemBuilder::with_id("tray_quit", "退出 AI Price Hub").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&tray_show, &tray_refresh])
                .separator()
                .item(&tray_quit)
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("AI Price Hub — AI 卡网聚合搜索")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id().as_ref() {
                    "tray_show" => show_main_window(app_handle),
                    "tray_refresh" => {
                        show_main_window(app_handle);
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.eval("window.hubForceRefresh && window.hubForceRefresh()");
                        }
                    }
                    "tray_quit" => app_handle.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            app.on_menu_event(|app_handle, event| {
                let id = event.id().as_ref();
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = match id {
                        "open_settings" => win.eval("window.hubOpenSettings && window.hubOpenSettings()"),
                        "force_refresh" => win.eval("window.hubForceRefresh && window.hubForceRefresh()"),
                        "focus_search" => win.eval("var q=document.getElementById('q');if(q){q.focus();q.select();}"),
                        "open_command" => win.eval("window.hubOpenCommand && window.hubOpenCommand()"),
                        _ => Ok(()),
                    };
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            search_all,
            search_stream,
            get_search_snapshot,
            verify_offer,
            get_shield,
            clear_verify_cache,
            apply_settings,
            fetch_channels,
            verify_tg_channel,
            fetch_market_catalog,
            fetch_category_trend,
            fetch_market_changes,
            fetch_product_history,
            open_external,
            send_native_notification,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AI Price Hub");
}
