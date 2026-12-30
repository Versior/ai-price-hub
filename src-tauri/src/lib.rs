pub mod engine;
pub mod models;
pub mod shield;
pub mod verifier;

use crate::engine::HubEngine;
use crate::models::*;
use std::sync::Arc;
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running AI Price Hub");
}
