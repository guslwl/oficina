pub mod cloud_sync;
pub mod commands;
pub mod config;
pub mod db;
pub mod error;
pub mod mcp;
pub mod models;
pub mod portal;
pub mod simples_api;

#[cfg(desktop)]
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::Connection;
use tauri::{Emitter, Manager};

use crate::cloud_sync::CloudSyncState;
use crate::error::{AppError, AppResult};
use crate::mcp::server::McpServerState;
use crate::models::mcp::DataChangedEvent;
use crate::portal::server::PortalServerState;

#[cfg(desktop)]
fn associated_path(cwd: &Path, argument: &Path) -> Option<PathBuf> {
    config::is_oficina_file(argument).then(|| cwd.join(argument))
}

#[cfg(all(test, desktop))]
#[test]
fn resolves_relative_associated_file_from_launch_directory() {
    let launch_dir = std::env::temp_dir();
    let file = Path::new("Filial São Paulo.OFICINA");
    assert_eq!(
        associated_path(&launch_dir, file),
        Some(launch_dir.join(file))
    );
    assert_eq!(associated_path(&launch_dir, Path::new("oficina.db")), None);
}

#[cfg(desktop)]
fn handle_file_activation(app: &tauri::AppHandle, path: Option<&Path>) {
    if let (Some(path), Some(config), Some(db)) = (
        path,
        app.try_state::<config::DatabaseConfigState>(),
        app.try_state::<DbState>(),
    ) && let Ok(status) = config.open_associated_database(&db, path)
    {
        let _ = app.emit("oficina:database-opened", status);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "macos")]
fn handle_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    if let tauri::RunEvent::Opened { urls } = event
        && let Some(path) = urls
            .iter()
            .filter_map(|url| url.to_file_path().ok())
            .find(|path| config::is_oficina_file(path))
    {
        handle_file_activation(app, Some(&path));
    }
}

#[cfg(not(target_os = "macos"))]
fn handle_run_event(_: &tauri::AppHandle, _: tauri::RunEvent) {}

fn spawn_background_services(
    app_handle: tauri::AppHandle,
    config_state: config::DatabaseConfigState,
    mcp_state: McpServerState,
    portal_state: PortalServerState,
    cloud_sync_state: CloudSyncState,
) {
    tauri::async_runtime::spawn(async move {
        mcp_state.start_if_enabled().await;
        portal_state.start_if_enabled().await;

        if let Some(outcome) = cloud_sync_state.auto_pull_on_startup().await {
            let _ = app_handle.emit("oficina:cloud-sync-status", &outcome.status);
            if outcome.database_reloaded
                && let Ok(db_status) = config_state.status()
            {
                let _ = app_handle.emit("oficina:database-opened", db_status);
            }
        } else if let Ok(status) = cloud_sync_state.status() {
            let _ = app_handle.emit("oficina:cloud-sync-status", &status);
        }

        let mut interval = tokio::time::interval(Duration::from_secs(30));
        interval.tick().await;
        loop {
            interval.tick().await;
            if let Some(outcome) = cloud_sync_state.auto_push_if_dirty().await {
                let _ = app_handle.emit("oficina:cloud-sync-status", &outcome.status);
            }
        }
    });
}

#[cfg(desktop)]
fn attach_close_sync_hook(app: &tauri::App, cloud_sync_state: CloudSyncState) {
    if let Some(main_window) = app.get_webview_window("main") {
        let closing = Arc::new(AtomicBool::new(false));
        let window_for_close = main_window.clone();
        main_window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if closing.load(Ordering::SeqCst) {
                    return;
                }
                let should_push = cloud_sync_state
                    .status()
                    .is_ok_and(|s| s.enabled && s.configured && s.auto_push_enabled);
                if !should_push {
                    return;
                }
                closing.store(true, Ordering::SeqCst);
                api.prevent_close();
                let sync_task = cloud_sync_state.clone();
                let win = window_for_close.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = tokio::time::timeout(
                        Duration::from_secs(8),
                        sync_task.auto_push_if_dirty(),
                    )
                    .await;
                    let _ = win.destroy();
                });
            }
        });
    }
}

#[derive(Clone)]
pub struct DbState(Arc<Mutex<Connection>>);

impl DbState {
    #[must_use]
    pub fn new(conn: Connection) -> Self {
        Self(Arc::new(Mutex::new(conn)))
    }

    pub fn conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.0
            .lock()
            .map_err(|_| AppError::internal("Falha ao acessar a conexão com o banco de dados."))
    }
}

/// Starts the Tauri application.
///
/// # Panics
///
/// Panics if the Tauri runtime fails to start (unrecoverable at this point).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[allow(clippy::expect_used, clippy::too_many_lines)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let path = args
            .get(1)
            .and_then(|arg| associated_path(Path::new(&cwd), Path::new(arg)));
        handle_file_activation(app, path.as_deref());
    }));

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let (config_state, conn) = config::DatabaseConfigState::init_from_data_dir(&data_dir)?;
            let lookup_state = simples_api::PlateLookupState::init_from_data_dir(&data_dir)?;
            let db_state = DbState::new(conn);

            #[cfg(desktop)]
            if let (Ok(cwd), Some(argument)) = (std::env::current_dir(), std::env::args_os().nth(1))
                && let Some(path) = associated_path(&cwd, Path::new(&argument))
            {
                config_state.open_associated_database(&db_state, &path)?;
            }

            let app_handle = app.handle().clone();
            let notifier = Arc::new(move |event: DataChangedEvent| {
                let _ = app_handle.emit("oficina:data-changed", &event);
            });
            let mcp_state = McpServerState::new(
                db_state.clone(),
                config_state.clone(),
                lookup_state.clone(),
                notifier,
            );
            let portal_state = PortalServerState::new(db_state.clone(), config_state.clone());
            let cloud_sync_state = CloudSyncState::new(db_state.clone(), config_state.clone());

            app.manage(db_state);
            app.manage(config_state.clone());
            app.manage(lookup_state);
            app.manage(mcp_state.clone());
            app.manage(portal_state.clone());
            app.manage(cloud_sync_state.clone());

            spawn_background_services(
                app.handle().clone(),
                config_state,
                mcp_state,
                portal_state,
                cloud_sync_state.clone(),
            );

            #[cfg(desktop)]
            attach_close_sync_hook(app, cloud_sync_state);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::database::get_database_status,
            commands::database::switch_database,
            commands::database::create_database,
            commands::database::reset_to_default_database,
            commands::database::remove_recent_database,
            commands::database::pick_database_file,
            commands::database::pick_new_database_file,
            commands::database::open_database_folder,
            commands::settings::get_workshop_settings,
            commands::settings::update_workshop_settings,
            commands::settings::get_simples_api_key,
            commands::settings::set_simples_api_key,
            commands::settings::get_integration_balance,
            commands::settings::get_mcp_server_status,
            commands::settings::update_mcp_settings,
            commands::settings::get_portal_server_status,
            commands::settings::update_portal_settings,
            commands::settings::get_cloud_sync_status,
            commands::settings::update_cloud_sync_settings,
            commands::settings::test_cloud_sync_connection,
            commands::settings::check_cloud_sync_status,
            commands::settings::sync_cloud_database,
            commands::settings::push_cloud_database,
            commands::settings::pull_cloud_database,
            commands::clients::list_clients,
            commands::clients::get_client,
            commands::clients::create_client,
            commands::clients::update_client,
            commands::clients::archive_client,
            commands::clients::unarchive_client,
            commands::vehicles::list_vehicles,
            commands::vehicles::get_vehicle,
            commands::vehicles::create_vehicle,
            commands::vehicles::update_vehicle,
            commands::vehicles::archive_vehicle,
            commands::vehicles::unarchive_vehicle,
            commands::vehicles::lookup_vehicle_by_plate,
            commands::service_orders::list_service_orders,
            commands::service_orders::get_service_order_detail,
            commands::service_orders::create_service_order,
            commands::service_orders::update_service_order,
            commands::service_orders::update_service_order_status,
            commands::service_orders::archive_service_order,
            commands::service_orders::unarchive_service_order,
            commands::service_orders::add_service_order_item,
            commands::service_orders::update_service_order_item,
            commands::service_orders::remove_service_order_item,
            commands::service_orders::search_service_history,
            commands::dashboard::get_dashboard_summary,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(handle_run_event);
}
