pub mod commands;
pub mod db;
pub mod error;
pub mod models;

use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;
use tauri::Manager;

use crate::error::{AppError, AppResult};

pub struct DbState(Mutex<Connection>);

impl DbState {
    #[must_use]
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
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
#[allow(clippy::expect_used)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("oficina.db");
            let conn = db::open_db(&db_path)?;
            app.manage(DbState::new(conn));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::settings::get_workshop_settings,
            commands::settings::update_workshop_settings,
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
            commands::dashboard::get_dashboard_summary,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
