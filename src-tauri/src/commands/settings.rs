use rusqlite::Connection;
use tauri::{AppHandle, Emitter, State};

use crate::DbState;
use crate::cloud_sync::CloudSyncState;
use crate::config::DatabaseConfigState;
use crate::error::AppResult;
use crate::mcp::server::McpServerState;
use crate::models::cloud_sync::{
    CloudSyncActionResult, CloudSyncStatus, CloudSyncTestResult, UpdateCloudSyncSettingsInput,
};
use crate::models::mcp::{McpServerStatus, UpdateMcpSettingsInput};
use crate::models::portal::{PortalServerStatus, UpdatePortalSettingsInput};
use crate::models::settings::{UpdateWorkshopSettingsInput, WorkshopSettings};
use crate::portal::server::PortalServerState;
use crate::simples_api::{IntegrationBalanceResult, PlateLookupState};

pub fn get_workshop_settings_db(conn: &Connection) -> AppResult<WorkshopSettings> {
    let settings = conn.query_row(
        "SELECT id, legal_name, trade_name, cnpj, address, phone, email, updated_at
         FROM workshop_settings
         WHERE id = 1",
        [],
        |row| {
            Ok(WorkshopSettings {
                id: row.get(0)?,
                legal_name: row.get(1)?,
                trade_name: row.get(2)?,
                cnpj: row.get(3)?,
                address: row.get(4)?,
                phone: row.get(5)?,
                email: row.get(6)?,
                updated_at: row.get(7)?,
            })
        },
    )?;

    Ok(settings)
}

pub fn update_workshop_settings_db(
    conn: &Connection,
    input: UpdateWorkshopSettingsInput,
) -> AppResult<WorkshopSettings> {
    let normalized = input.validate_and_normalize()?;

    conn.execute(
        "UPDATE workshop_settings
         SET legal_name = ?1,
             trade_name = ?2,
             cnpj = ?3,
             address = ?4,
             phone = ?5,
             email = ?6,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = 1",
        rusqlite::params![
            normalized.legal_name,
            normalized.trade_name,
            normalized.cnpj,
            normalized.address,
            normalized.phone,
            normalized.email,
        ],
    )?;

    get_workshop_settings_db(conn)
}

#[tauri::command]
pub fn get_workshop_settings(state: State<'_, DbState>) -> AppResult<WorkshopSettings> {
    let conn = state.conn()?;
    get_workshop_settings_db(&conn)
}

#[tauri::command]
pub fn update_workshop_settings(
    state: State<'_, DbState>,
    input: UpdateWorkshopSettingsInput,
) -> AppResult<WorkshopSettings> {
    let conn = state.conn()?;
    update_workshop_settings_db(&conn, input)
}

#[tauri::command]
pub fn get_simples_api_key(
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<Option<String>> {
    config_state.simples_api_key()
}

#[tauri::command]
pub fn set_simples_api_key(
    config_state: State<'_, DatabaseConfigState>,
    api_key: Option<String>,
) -> AppResult<Option<String>> {
    config_state.set_simples_api_key(api_key)
}

#[tauri::command]
pub async fn get_integration_balance(
    config_state: State<'_, DatabaseConfigState>,
    lookup_state: State<'_, PlateLookupState>,
    api_key: Option<String>,
) -> AppResult<IntegrationBalanceResult> {
    lookup_state.get_balance(&config_state, api_key).await
}

#[tauri::command]
pub async fn get_mcp_server_status(
    mcp_state: State<'_, McpServerState>,
) -> AppResult<McpServerStatus> {
    Ok(mcp_state.status().await)
}

#[tauri::command]
pub async fn update_mcp_settings(
    mcp_state: State<'_, McpServerState>,
    input: UpdateMcpSettingsInput,
) -> AppResult<McpServerStatus> {
    mcp_state.apply_settings(input).await
}

#[tauri::command]
pub async fn get_portal_server_status(
    portal_state: State<'_, PortalServerState>,
) -> AppResult<PortalServerStatus> {
    Ok(portal_state.status().await)
}

#[tauri::command]
pub async fn update_portal_settings(
    portal_state: State<'_, PortalServerState>,
    input: UpdatePortalSettingsInput,
) -> AppResult<PortalServerStatus> {
    portal_state.apply_settings(input).await
}

fn emit_cloud_sync_updates(
    app: &AppHandle,
    config_state: &DatabaseConfigState,
    result: &CloudSyncActionResult,
) {
    let _ = app.emit("oficina:cloud-sync-status", &result.status);
    if result.database_reloaded
        && let Ok(db_status) = config_state.status()
    {
        let _ = app.emit("oficina:database-opened", db_status);
    }
}

#[tauri::command]
pub fn get_cloud_sync_status(
    cloud_sync_state: State<'_, CloudSyncState>,
) -> AppResult<CloudSyncStatus> {
    cloud_sync_state.status()
}

#[tauri::command]
pub fn update_cloud_sync_settings(
    app: AppHandle,
    cloud_sync_state: State<'_, CloudSyncState>,
    input: UpdateCloudSyncSettingsInput,
) -> AppResult<CloudSyncStatus> {
    let status = cloud_sync_state.update_settings(input)?;
    let _ = app.emit("oficina:cloud-sync-status", &status);
    Ok(status)
}

#[tauri::command]
pub async fn test_cloud_sync_connection(
    cloud_sync_state: State<'_, CloudSyncState>,
    input: Option<UpdateCloudSyncSettingsInput>,
) -> AppResult<CloudSyncTestResult> {
    cloud_sync_state.test_connection(input).await
}

#[tauri::command]
pub async fn check_cloud_sync_status(
    app: AppHandle,
    cloud_sync_state: State<'_, CloudSyncState>,
) -> AppResult<CloudSyncStatus> {
    let status = cloud_sync_state.check_status().await?;
    let _ = app.emit("oficina:cloud-sync-status", &status);
    Ok(status)
}

#[tauri::command]
pub async fn sync_cloud_database(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
    cloud_sync_state: State<'_, CloudSyncState>,
) -> AppResult<CloudSyncActionResult> {
    let result = cloud_sync_state.sync_smart().await?;
    emit_cloud_sync_updates(&app, &config_state, &result);
    Ok(result)
}

#[tauri::command]
pub async fn push_cloud_database(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
    cloud_sync_state: State<'_, CloudSyncState>,
    force: bool,
) -> AppResult<CloudSyncActionResult> {
    let result = cloud_sync_state.push(force).await?;
    emit_cloud_sync_updates(&app, &config_state, &result);
    Ok(result)
}

#[tauri::command]
pub async fn pull_cloud_database(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
    cloud_sync_state: State<'_, CloudSyncState>,
    force: bool,
) -> AppResult<CloudSyncActionResult> {
    let result = cloud_sync_state.pull(force).await?;
    emit_cloud_sync_updates(&app, &config_state, &result);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory_db;

    #[test]
    fn reads_and_updates_workshop_settings() -> AppResult<()> {
        let conn = open_in_memory_db()?;

        let initial = get_workshop_settings_db(&conn)?;
        assert_eq!(initial.id, 1);
        assert_eq!(initial.legal_name, "");
        assert_eq!(initial.trade_name, None);

        let updated = update_workshop_settings_db(
            &conn,
            UpdateWorkshopSettingsInput {
                legal_name: "  Auto Mecânica Silva Ltda  ".to_string(),
                trade_name: Some("   ".to_string()),
                cnpj: " 12.345.678/0001-90 ".to_string(),
                address: " Rua das Flores, 100 ".to_string(),
                phone: " (11) 99999-0000 ".to_string(),
                email: Some(" contato@silva.com.br ".to_string()),
            },
        )?;

        assert_eq!(updated.legal_name, "Auto Mecânica Silva Ltda");
        assert_eq!(updated.trade_name, None);
        assert_eq!(updated.cnpj, "12.345.678/0001-90");
        assert_eq!(updated.address, "Rua das Flores, 100");
        assert_eq!(updated.phone, "(11) 99999-0000");
        assert_eq!(updated.email.as_deref(), Some("contato@silva.com.br"));

        Ok(())
    }

    #[test]
    fn rejects_empty_legal_name() -> AppResult<()> {
        let conn = open_in_memory_db()?;
        let res = update_workshop_settings_db(
            &conn,
            UpdateWorkshopSettingsInput {
                legal_name: "   ".to_string(),
                trade_name: None,
                cnpj: "00.000.000/0001-00".to_string(),
                address: "Rua A".to_string(),
                phone: "11999999999".to_string(),
                email: None,
            },
        );
        assert!(res.is_err());
        if let Err(err) = res {
            let payload = err.payload();
            assert_eq!(payload.code, "VALIDATION_ERROR");
            assert_eq!(payload.field.as_deref(), Some("legalName"));
        }
        Ok(())
    }
}
