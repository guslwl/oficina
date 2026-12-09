use std::path::Path;

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::DbState;
use crate::config::{
    DATABASE_EXTENSION, DEFAULT_DB_FILE_NAME, DatabaseConfigState, clean_path_buf,
};
use crate::error::{AppError, AppResult};
use crate::models::database::DatabaseStatus;

#[tauri::command]
pub fn get_database_status(
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<DatabaseStatus> {
    config_state.status()
}

#[tauri::command]
pub fn switch_database(
    db_state: State<'_, DbState>,
    config_state: State<'_, DatabaseConfigState>,
    path: String,
) -> AppResult<DatabaseStatus> {
    config_state.switch_to_existing(&db_state, &path)
}

#[tauri::command]
pub fn create_database(
    db_state: State<'_, DbState>,
    config_state: State<'_, DatabaseConfigState>,
    path: String,
) -> AppResult<DatabaseStatus> {
    config_state.create_and_switch(&db_state, &path)
}

#[tauri::command]
pub fn reset_to_default_database(
    db_state: State<'_, DbState>,
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<DatabaseStatus> {
    config_state.reset_to_default(&db_state)
}

#[tauri::command]
pub fn remove_recent_database(
    config_state: State<'_, DatabaseConfigState>,
    path: String,
) -> AppResult<DatabaseStatus> {
    config_state.remove_recent(&path)
}

#[tauri::command]
pub async fn pick_database_file(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<Option<String>> {
    let initial_dir = config_state
        .active_path()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .filter(|dir| dir.is_dir());

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app
            .dialog()
            .file()
            .set_title("Abrir banco de dados")
            .add_filter(
                "Bancos de dados Oficina",
                &[DATABASE_EXTENSION, "db", "sqlite", "sqlite3"],
            );
        if let Some(dir) = initial_dir {
            builder = builder.set_directory(dir);
        }
        builder.blocking_pick_file()
    })
    .await
    .map_err(|err| AppError::internal(format!("Falha ao abrir seletor de arquivo: {err}")))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path_buf = file_path.into_path().map_err(|err| {
        AppError::validation_general(format!("Caminho selecionado não é suportado: {err}"))
    })?;
    Ok(Some(
        clean_path_buf(&path_buf).to_string_lossy().into_owned(),
    ))
}

#[tauri::command]
pub async fn pick_new_database_file(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<Option<String>> {
    let initial_dir = config_state
        .active_path()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .filter(|dir| dir.is_dir());

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app
            .dialog()
            .file()
            .set_title("Criar novo banco de dados")
            .set_file_name(DEFAULT_DB_FILE_NAME)
            .add_filter("Banco de dados Oficina", &[DATABASE_EXTENSION]);
        if let Some(dir) = initial_dir {
            builder = builder.set_directory(dir);
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|err| AppError::internal(format!("Falha ao abrir seletor de arquivo: {err}")))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path_buf = file_path.into_path().map_err(|err| {
        AppError::validation_general(format!("Caminho selecionado não é suportado: {err}"))
    })?;
    Ok(Some(
        clean_path_buf(&path_buf).to_string_lossy().into_owned(),
    ))
}

#[tauri::command]
pub fn open_database_folder(
    app: AppHandle,
    config_state: State<'_, DatabaseConfigState>,
) -> AppResult<()> {
    let active_path = config_state.active_path()?;
    if active_path.exists() {
        app.opener()
            .reveal_item_in_dir(&active_path)
            .map_err(|err| {
                AppError::internal(format!(
                    "Não foi possível abrir a pasta do banco de dados: {err}"
                ))
            })?;
        return Ok(());
    }

    if let Some(parent) = active_path.parent()
        && parent.is_dir()
    {
        app.opener()
            .open_path(parent.to_string_lossy().as_ref(), None::<&str>)
            .map_err(|err| {
                AppError::internal(format!(
                    "Não foi possível abrir a pasta do banco de dados: {err}"
                ))
            })?;
        return Ok(());
    }

    Err(AppError::not_found(
        "A pasta do banco de dados não foi encontrada.",
    ))
}
