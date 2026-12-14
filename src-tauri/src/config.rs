use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::DbState;
use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::cloud_sync::{
    CloudSyncConfig, DEFAULT_CLOUD_SYNC_OBJECT_KEY, DEFAULT_CLOUD_SYNC_REGION,
};
use crate::models::database::{DatabaseStatus, RecentDatabaseEntry};
use crate::models::mcp::{DEFAULT_MCP_PORT, MIN_MCP_PORT, McpConfig};
use crate::models::normalize_optional_text;
use crate::models::portal::{DEFAULT_PORTAL_PORT, MIN_PORTAL_PORT, PortalConfig};

pub const CONFIG_FILE_NAME: &str = "app-config.json";
pub const DATABASE_EXTENSION: &str = "oficina";
pub const DEFAULT_DB_FILE_NAME: &str = "oficina.oficina";
const LEGACY_DEFAULT_DB_FILE_NAME: &str = "oficina.db";
pub const CURRENT_CONFIG_VERSION: u32 = 1;
pub const MAX_RECENT_DATABASES: usize = 6;

const fn default_config_version() -> u32 {
    CURRENT_CONFIG_VERSION
}

pub(crate) fn is_oficina_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case(DATABASE_EXTENSION))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default = "default_config_version")]
    pub version: u32,
    #[serde(default)]
    pub active_database_path: Option<String>,
    #[serde(default)]
    pub recent_databases: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simples_api_key: Option<String>,
    #[serde(default)]
    pub mcp: McpConfig,
    #[serde(default)]
    pub portal: PortalConfig,
    #[serde(default)]
    pub cloud_sync: CloudSyncConfig,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            version: CURRENT_CONFIG_VERSION,
            active_database_path: None,
            recent_databases: Vec::new(),
            simples_api_key: None,
            mcp: McpConfig::default(),
            portal: PortalConfig::default(),
            cloud_sync: CloudSyncConfig::default(),
        }
    }
}

#[must_use]
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if let Some(unc_rest) = raw.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc_rest}"));
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

#[must_use]
pub fn clean_path_buf(path: &Path) -> PathBuf {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        return strip_windows_verbatim_prefix(&canonical);
    }
    if let (Some(parent), Some(file_name)) = (path.parent(), path.file_name())
        && !parent.as_os_str().is_empty()
        && let Ok(canonical_parent) = std::fs::canonicalize(parent)
    {
        return strip_windows_verbatim_prefix(&canonical_parent).join(file_name);
    }
    strip_windows_verbatim_prefix(path)
}

#[must_use]
pub fn paths_equivalent(a: &Path, b: &Path) -> bool {
    let a_clean = clean_path_buf(a);
    let b_clean = clean_path_buf(b);

    #[cfg(windows)]
    {
        a_clean.to_string_lossy().to_lowercase() == b_clean.to_string_lossy().to_lowercase()
    }
    #[cfg(not(windows))]
    {
        a_clean == b_clean
    }
}

fn split_path_display(path: &Path) -> (String, String) {
    let full = path.to_string_lossy().into_owned();
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| full.clone());
    let directory = path
        .parent()
        .map_or_default(|parent| parent.to_string_lossy().into_owned());
    (file_name, directory)
}

fn normalize_recent_list(paths: Vec<String>, default_db_path: Option<&Path>) -> Vec<String> {
    let mut normalized: Vec<String> = Vec::new();
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cleaned = clean_path_buf(Path::new(trimmed));
        if let Some(default_path) = default_db_path
            && paths_equivalent(&cleaned, default_path)
        {
            continue;
        }
        if normalized
            .iter()
            .any(|existing| paths_equivalent(Path::new(existing), &cleaned))
        {
            continue;
        }
        normalized.push(cleaned.to_string_lossy().into_owned());
        if normalized.len() >= MAX_RECENT_DATABASES {
            break;
        }
    }
    normalized
}

fn push_recent_path(recent: &[String], new_path: &Path, default_db_path: &Path) -> Vec<String> {
    let cleaned = clean_path_buf(new_path);
    let mut combined = Vec::with_capacity(recent.len() + 1);
    combined.push(cleaned.to_string_lossy().into_owned());
    combined.extend(recent.iter().cloned());
    normalize_recent_list(combined, Some(default_db_path))
}

#[must_use]
pub fn load_app_config(config_path: &Path) -> (AppConfig, Option<String>) {
    if !config_path.exists() {
        return (AppConfig::default(), None);
    }

    let content = match std::fs::read_to_string(config_path) {
        Ok(text) => text,
        Err(err) => {
            return (
                AppConfig::default(),
                Some(format!(
                    "Não foi possível ler o arquivo de configuração do aplicativo ({err}). O banco padrão foi carregado."
                )),
            );
        }
    };

    let mut parsed: AppConfig = match serde_json::from_str(&content) {
        Ok(cfg) => cfg,
        Err(_) => {
            return (
                AppConfig::default(),
                Some(
                    "O arquivo de configuração do aplicativo estava inválido e o banco padrão foi carregado."
                        .to_string(),
                ),
            );
        }
    };

    parsed.version = CURRENT_CONFIG_VERSION;
    parsed.active_database_path = parsed.active_database_path.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    parsed.recent_databases = normalize_recent_list(parsed.recent_databases, None);
    parsed.simples_api_key = parsed.simples_api_key.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    if parsed.mcp.port < MIN_MCP_PORT {
        parsed.mcp.port = DEFAULT_MCP_PORT;
    }
    if parsed.portal.port < MIN_PORTAL_PORT {
        parsed.portal.port = DEFAULT_PORTAL_PORT;
    }
    parsed.portal.access_password_hash =
        normalize_optional_text(parsed.portal.access_password_hash);
    parsed.portal.access_password_salt =
        normalize_optional_text(parsed.portal.access_password_salt);
    if parsed.portal.access_password_hash.is_none() || parsed.portal.access_password_salt.is_none()
    {
        parsed.portal.access_password_hash = None;
        parsed.portal.access_password_salt = None;
    }

    parsed.cloud_sync.endpoint_url = parsed
        .cloud_sync
        .endpoint_url
        .trim()
        .trim_end_matches('/')
        .to_string();
    parsed.cloud_sync.region = {
        let trimmed = parsed.cloud_sync.region.trim();
        if trimmed.is_empty() {
            DEFAULT_CLOUD_SYNC_REGION.to_string()
        } else {
            trimmed.to_string()
        }
    };
    parsed.cloud_sync.bucket = parsed
        .cloud_sync
        .bucket
        .trim()
        .trim_matches('/')
        .to_string();
    parsed.cloud_sync.object_key = {
        let trimmed = parsed.cloud_sync.object_key.trim().trim_start_matches('/');
        if trimmed.is_empty() {
            DEFAULT_CLOUD_SYNC_OBJECT_KEY.to_string()
        } else {
            trimmed.to_string()
        }
    };
    parsed.cloud_sync.access_key_id = parsed.cloud_sync.access_key_id.trim().to_string();
    parsed.cloud_sync.secret_access_key =
        normalize_optional_text(parsed.cloud_sync.secret_access_key);
    parsed.cloud_sync.last_synced_etag =
        normalize_optional_text(parsed.cloud_sync.last_synced_etag);
    parsed.cloud_sync.last_synced_sha256 =
        normalize_optional_text(parsed.cloud_sync.last_synced_sha256);
    parsed.cloud_sync.last_synced_at = normalize_optional_text(parsed.cloud_sync.last_synced_at);
    parsed.cloud_sync.last_synced_db_path =
        normalize_optional_text(parsed.cloud_sync.last_synced_db_path);

    (parsed, None)
}

pub fn save_app_config(config_path: &Path, config: &AppConfig) -> AppResult<()> {
    if let Some(parent) = config_path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::internal(format!(
                "Não foi possível preparar a pasta de configuração: {err}"
            ))
        })?;
    }

    let mut json = serde_json::to_string_pretty(config).map_err(|err| {
        AppError::internal(format!(
            "Falha ao serializar configurações do aplicativo: {err}"
        ))
    })?;
    json.push('\n');

    let tmp_path = config_path.with_extension("json.tmp");
    std::fs::write(&tmp_path, json.as_bytes()).map_err(|err| {
        AppError::internal(format!(
            "Não foi possível gravar as configurações do aplicativo: {err}"
        ))
    })?;
    std::fs::rename(&tmp_path, config_path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp_path);
        AppError::internal(format!(
            "Não foi possível finalizar a gravação das configurações do aplicativo: {err}"
        ))
    })?;

    Ok(())
}

#[derive(Debug)]
struct DatabaseRuntime {
    config_path: PathBuf,
    default_db_path: PathBuf,
    active_db_path: PathBuf,
    config: AppConfig,
    startup_warning: Option<String>,
}

impl DatabaseRuntime {
    fn to_status(&self) -> DatabaseStatus {
        let (file_name, directory) = split_path_display(&self.active_db_path);
        let is_default = paths_equivalent(&self.active_db_path, &self.default_db_path);
        let recent_databases = self
            .config
            .recent_databases
            .iter()
            .filter_map(|raw| {
                let path = PathBuf::from(raw);
                if paths_equivalent(&path, &self.default_db_path) {
                    return None;
                }
                let (entry_name, entry_dir) = split_path_display(&path);
                Some(RecentDatabaseEntry {
                    path: raw.clone(),
                    file_name: entry_name,
                    directory: entry_dir,
                })
            })
            .collect();

        DatabaseStatus {
            active_path: self.active_db_path.to_string_lossy().into_owned(),
            file_name,
            directory,
            default_path: self.default_db_path.to_string_lossy().into_owned(),
            is_default,
            recent_databases,
            startup_warning: self.startup_warning.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct DatabaseConfigState(Arc<Mutex<DatabaseRuntime>>);

impl DatabaseConfigState {
    pub fn init_from_data_dir(data_dir: &Path) -> AppResult<(Self, Connection)> {
        std::fs::create_dir_all(data_dir).map_err(|err| {
            AppError::internal(format!(
                "Não foi possível criar a pasta de dados do aplicativo: {err}"
            ))
        })?;

        let mut raw_default_db_path = data_dir.join(DEFAULT_DB_FILE_NAME);
        let legacy_default = data_dir.join(LEGACY_DEFAULT_DB_FILE_NAME);
        if !raw_default_db_path.try_exists().map_err(|err| {
            AppError::internal(format!("Falha ao localizar o banco padrão: {err}"))
        })? && legacy_default.is_file()
        {
            raw_default_db_path = legacy_default;
        }
        let default_db_path = clean_path_buf(&raw_default_db_path);
        let config_path = clean_path_buf(&data_dir.join(CONFIG_FILE_NAME));
        let (mut config, mut startup_warning) = load_app_config(&config_path);
        config.recent_databases =
            normalize_recent_list(config.recent_databases, Some(&default_db_path));

        let (conn, active_db_path) = if let Some(raw_active) = config.active_database_path.clone() {
            let candidate = PathBuf::from(raw_active.trim());
            if paths_equivalent(&candidate, &default_db_path) {
                let conn = db::open_db(&default_db_path)?;
                config.active_database_path = None;
                (conn, clean_path_buf(&default_db_path))
            } else {
                match db::open_existing_db(&candidate) {
                    Ok(conn) => {
                        let cleaned_active = clean_path_buf(&candidate);
                        config.recent_databases = push_recent_path(
                            &config.recent_databases,
                            &cleaned_active,
                            &default_db_path,
                        );
                        (conn, cleaned_active)
                    }
                    Err(err) => {
                        let conn = db::open_db(&default_db_path)?;
                        let cleaned_default = clean_path_buf(&default_db_path);
                        startup_warning = Some(format!(
                            "Não foi possível abrir o banco configurado ({}): {} O banco padrão foi carregado.",
                            candidate.display(),
                            err
                        ));
                        (conn, cleaned_default)
                    }
                }
            }
        } else {
            let conn = db::open_db(&default_db_path)?;
            (conn, clean_path_buf(&default_db_path))
        };

        let runtime = DatabaseRuntime {
            config_path,
            default_db_path: clean_path_buf(&default_db_path),
            active_db_path,
            config,
            startup_warning,
        };

        Ok((Self(Arc::new(Mutex::new(runtime))), conn))
    }

    fn lock_runtime(&self) -> AppResult<std::sync::MutexGuard<'_, DatabaseRuntime>> {
        self.0
            .lock()
            .map_err(|_| AppError::internal("Falha ao acessar a configuração do banco de dados."))
    }

    pub fn status(&self) -> AppResult<DatabaseStatus> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.to_status())
    }

    pub fn active_path(&self) -> AppResult<PathBuf> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.active_db_path.clone())
    }

    #[cfg(any(desktop, test))]
    pub(crate) fn open_associated_database(
        &self,
        db_state: &DbState,
        path: &Path,
    ) -> AppResult<DatabaseStatus> {
        let result = path
            .to_str()
            .ok_or_else(|| AppError::validation_general("O caminho do arquivo não é suportado."))
            .and_then(|path| self.switch_to_existing(db_state, path));
        match result {
            Ok(status) => Ok(status),
            Err(err) => {
                let mut runtime = self.lock_runtime()?;
                runtime.startup_warning = Some(format!(
                    "Não foi possível abrir o arquivo {}: {err}",
                    path.display()
                ));
                Ok(runtime.to_status())
            }
        }
    }

    pub fn switch_to_existing(
        &self,
        db_state: &DbState,
        raw_path: &str,
    ) -> AppResult<DatabaseStatus> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err(AppError::validation_general(
                "Informe o caminho do arquivo de banco de dados.",
            ));
        }

        let mut runtime = self.lock_runtime()?;
        let target = PathBuf::from(trimmed);
        let is_target_default = paths_equivalent(&target, &runtime.default_db_path);

        if paths_equivalent(&target, &runtime.active_db_path) {
            if is_target_default && runtime.config.active_database_path.is_some() {
                let mut next_config = runtime.config.clone();
                next_config.active_database_path = None;
                save_app_config(&runtime.config_path, &next_config)?;
                runtime.config = next_config;
            }
            runtime.startup_warning = None;
            return Ok(runtime.to_status());
        }

        let new_conn = if is_target_default {
            db::open_db(&runtime.default_db_path)?
        } else {
            db::open_existing_db(&target)?
        };

        let cleaned_target = clean_path_buf(&target);
        let next_config = build_next_config(&runtime, &cleaned_target, is_target_default);

        {
            let mut conn_guard = db_state.conn()?;
            save_app_config(&runtime.config_path, &next_config)?;
            db::checkpoint_wal(&conn_guard);
            *conn_guard = new_conn;
        }

        runtime.active_db_path = if is_target_default {
            runtime.default_db_path.clone()
        } else {
            cleaned_target
        };
        runtime.config = next_config;
        runtime.startup_warning = None;

        Ok(runtime.to_status())
    }

    pub fn create_and_switch(
        &self,
        db_state: &DbState,
        raw_path: &str,
    ) -> AppResult<DatabaseStatus> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err(AppError::validation_general(
                "Informe o caminho para o novo arquivo de banco de dados.",
            ));
        }

        let mut runtime = self.lock_runtime()?;
        let mut target = PathBuf::from(trimmed);
        if target.file_name().is_none() {
            return Err(AppError::validation_general(
                "Informe um nome para o novo banco de dados.",
            ));
        }
        if target.extension().is_none_or(OsStr::is_empty) {
            target.set_extension(DATABASE_EXTENSION);
        }
        if !is_oficina_file(&target) {
            return Err(AppError::validation_general(
                "O novo banco deve usar a extensão .oficina.",
            ));
        }
        if paths_equivalent(&target, &runtime.default_db_path) {
            return Err(AppError::conflict(
                "Este é o caminho do banco padrão do aplicativo. Escolha outro local ou nome de arquivo.",
            ));
        }

        let new_conn = db::create_new_db(&target)?;
        let cleaned_target = clean_path_buf(&target);
        let next_config = build_next_config(&runtime, &cleaned_target, false);

        {
            let mut conn_guard = db_state.conn()?;
            if let Err(err) = save_app_config(&runtime.config_path, &next_config) {
                drop(new_conn);
                let _ = std::fs::remove_file(&cleaned_target);
                return Err(err);
            }
            db::checkpoint_wal(&conn_guard);
            *conn_guard = new_conn;
        }

        runtime.active_db_path = cleaned_target;
        runtime.config = next_config;
        runtime.startup_warning = None;

        Ok(runtime.to_status())
    }

    pub fn reset_to_default(&self, db_state: &DbState) -> AppResult<DatabaseStatus> {
        let default_path = {
            let runtime = self.lock_runtime()?;
            runtime.default_db_path.to_string_lossy().into_owned()
        };
        self.switch_to_existing(db_state, &default_path)
    }

    pub fn remove_recent(&self, raw_path: &str) -> AppResult<DatabaseStatus> {
        let mut runtime = self.lock_runtime()?;
        let target = PathBuf::from(raw_path.trim());
        let mut next_config = runtime.config.clone();
        next_config
            .recent_databases
            .retain(|entry| !paths_equivalent(Path::new(entry), &target));
        save_app_config(&runtime.config_path, &next_config)?;
        runtime.config = next_config;
        Ok(runtime.to_status())
    }

    pub fn simples_api_key(&self) -> AppResult<Option<String>> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.config.simples_api_key.clone())
    }

    pub fn set_simples_api_key(&self, raw_key: Option<String>) -> AppResult<Option<String>> {
        let normalized = raw_key.and_then(|raw| {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });

        let mut runtime = self.lock_runtime()?;
        let mut next_config = runtime.config.clone();
        next_config.simples_api_key.clone_from(&normalized);
        save_app_config(&runtime.config_path, &next_config)?;
        runtime.config = next_config;
        Ok(normalized)
    }

    pub fn mcp_config(&self) -> AppResult<McpConfig> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.config.mcp.clone())
    }

    pub fn set_mcp_config(&self, next: McpConfig) -> AppResult<McpConfig> {
        let mut runtime = self.lock_runtime()?;
        let mut next_config = runtime.config.clone();
        next_config.mcp = next.clone();
        save_app_config(&runtime.config_path, &next_config)?;
        runtime.config = next_config;
        Ok(next)
    }

    pub fn portal_config(&self) -> AppResult<PortalConfig> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.config.portal.clone())
    }

    pub fn set_portal_config(&self, next: PortalConfig) -> AppResult<PortalConfig> {
        let mut runtime = self.lock_runtime()?;
        let mut next_config = runtime.config.clone();
        next_config.portal = next.clone();
        save_app_config(&runtime.config_path, &next_config)?;
        runtime.config = next_config;
        Ok(next)
    }

    pub fn cloud_sync_config(&self) -> AppResult<CloudSyncConfig> {
        let runtime = self.lock_runtime()?;
        Ok(runtime.config.cloud_sync.clone())
    }

    pub fn set_cloud_sync_config(&self, next: CloudSyncConfig) -> AppResult<CloudSyncConfig> {
        let mut runtime = self.lock_runtime()?;
        let mut next_config = runtime.config.clone();
        next_config.cloud_sync = next.clone();
        save_app_config(&runtime.config_path, &next_config)?;
        runtime.config = next_config;
        Ok(next)
    }
}

fn build_next_config(
    runtime: &DatabaseRuntime,
    cleaned_target: &Path,
    is_target_default: bool,
) -> AppConfig {
    if is_target_default {
        AppConfig {
            version: CURRENT_CONFIG_VERSION,
            active_database_path: None,
            recent_databases: normalize_recent_list(
                runtime.config.recent_databases.clone(),
                Some(&runtime.default_db_path),
            ),
            simples_api_key: runtime.config.simples_api_key.clone(),
            mcp: runtime.config.mcp.clone(),
            portal: runtime.config.portal.clone(),
            cloud_sync: runtime.config.cloud_sync.clone(),
        }
    } else {
        AppConfig {
            version: CURRENT_CONFIG_VERSION,
            active_database_path: Some(cleaned_target.to_string_lossy().into_owned()),
            recent_databases: push_recent_path(
                &runtime.config.recent_databases,
                cleaned_target,
                &runtime.default_db_path,
            ),
            simples_api_key: runtime.config.simples_api_key.clone(),
            mcp: runtime.config.mcp.clone(),
            portal: runtime.config.portal.clone(),
            cloud_sync: runtime.config.cloud_sync.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::clients::{create_client_db, list_clients_db};
    use crate::commands::settings::{get_workshop_settings_db, update_workshop_settings_db};
    use crate::models::client::ClientInput;
    use crate::models::settings::UpdateWorkshopSettingsInput;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn load_app_config_handles_missing_and_corrupted_files() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_path = dir.path().join(CONFIG_FILE_NAME);

        let (missing_cfg, missing_warn) = load_app_config(&config_path);
        assert_eq!(missing_cfg, AppConfig::default());
        assert!(missing_warn.is_none());

        std::fs::write(&config_path, "{ not valid json")?;
        let (corrupt_cfg, corrupt_warn) = load_app_config(&config_path);
        assert_eq!(corrupt_cfg, AppConfig::default());
        assert!(corrupt_warn.is_some());

        Ok(())
    }

    #[test]
    fn save_and_load_app_config_deduplicates_and_caps_recent_paths() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_path = dir.path().join(CONFIG_FILE_NAME);
        let paths: Vec<String> = (1..=8)
            .map(|idx| {
                dir.path()
                    .join(format!("db_{idx}.db"))
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        let mut with_duplicates = vec![paths[0].clone(), "   ".to_string(), paths[0].clone()];
        with_duplicates.extend(paths);

        let config = AppConfig {
            version: CURRENT_CONFIG_VERSION,
            active_database_path: Some(with_duplicates[0].clone()),
            recent_databases: normalize_recent_list(with_duplicates, None),
            simples_api_key: None,
            mcp: McpConfig::default(),
            portal: PortalConfig::default(),
            cloud_sync: CloudSyncConfig::default(),
        };
        save_app_config(&config_path, &config)?;

        let (reloaded, warning) = load_app_config(&config_path);
        assert!(warning.is_none());
        assert_eq!(reloaded.recent_databases.len(), MAX_RECENT_DATABASES);

        Ok(())
    }

    fn seed_workshop_and_client(
        conn: &Connection,
        legal_name: &str,
        client_name: &str,
    ) -> TestResult {
        update_workshop_settings_db(
            conn,
            UpdateWorkshopSettingsInput {
                legal_name: legal_name.to_string(),
                trade_name: None,
                cnpj: String::new(),
                address: String::new(),
                phone: String::new(),
                email: None,
            },
        )?;
        create_client_db(
            conn,
            ClientInput {
                name: client_name.to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        Ok(())
    }

    #[test]
    fn legacy_default_database_keeps_its_data() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let legacy_path = data_dir.path().join(LEGACY_DEFAULT_DB_FILE_NAME);
        let conn = db::open_db(&legacy_path)?;
        seed_workshop_and_client(&conn, "Oficina existente", "Cliente existente")?;
        drop(conn);

        let (config, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        assert!(config.status()?.is_default);
        assert_eq!(config.active_path()?, clean_path_buf(&legacy_path));
        assert_eq!(list_clients_db(&conn, None)?[0].name, "Cliente existente");
        assert!(!data_dir.path().join(DEFAULT_DB_FILE_NAME).exists());
        Ok(())
    }

    #[test]
    fn associated_file_switches_only_when_valid() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let (config, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let state = DbState::new(conn);
        let path = data_dir.path().join("Filial São Paulo.OFICINA");
        let external = db::create_new_db(&path)?;
        seed_workshop_and_client(&external, "Filial", "Cliente da filial")?;
        drop(external);

        let opened = config.open_associated_database(&state, &path)?;
        assert_eq!(opened.file_name, "Filial São Paulo.OFICINA");
        assert!(opened.startup_warning.is_none());

        let invalid = data_dir.path().join("inválido.oficina");
        std::fs::write(&invalid, b"invalid")?;
        let rejected = config.open_associated_database(&state, &invalid)?;
        assert_eq!(rejected.active_path, opened.active_path);
        assert!(rejected.startup_warning.is_some());
        assert_eq!(
            list_clients_db(&*state.conn()?, None)?[0].name,
            "Cliente da filial"
        );

        let (reopened, _) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        assert_eq!(reopened.active_path()?, clean_path_buf(&path));
        Ok(())
    }

    #[test]
    fn runtime_switches_creates_and_resets_databases() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let external_dir = tempfile::tempdir()?;

        let (config_state, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let db_state = DbState::new(conn);
        {
            let guard = db_state.conn()?;
            seed_workshop_and_client(&guard, "Oficina Padrão Ltda", "Cliente Padrão")?;
        }

        let initial_status = config_state.status()?;
        assert!(initial_status.is_default);
        assert_eq!(initial_status.file_name, DEFAULT_DB_FILE_NAME);

        // Create external DB and switch to it
        let filial_path = external_dir.path().join("filial-norte");
        let filial_status =
            config_state.create_and_switch(&db_state, &filial_path.to_string_lossy())?;
        assert!(!filial_status.is_default);
        assert_eq!(filial_status.file_name, "filial-norte.oficina");
        assert!(filial_path.with_extension(DATABASE_EXTENSION).is_file());
        assert!(!filial_path.exists());
        assert_eq!(filial_status.recent_databases.len(), 1);

        {
            let guard = db_state.conn()?;
            assert_eq!(list_clients_db(&guard, None)?.len(), 0);
            seed_workshop_and_client(&guard, "Filial Norte Ltda", "Cliente Filial")?;
        }

        // Invalid switch keeps active connection and data intact
        let invalid_path = external_dir.path().join("corrupt.db");
        std::fs::write(&invalid_path, b"invalid bytes")?;
        let Err(switch_err) =
            config_state.switch_to_existing(&db_state, &invalid_path.to_string_lossy())
        else {
            return Err("expected invalid DB switch error".into());
        };
        assert_eq!(switch_err.payload().code, "VALIDATION_ERROR");
        {
            let guard = db_state.conn()?;
            assert_eq!(
                get_workshop_settings_db(&guard)?.legal_name,
                "Filial Norte Ltda"
            );
            let clients = list_clients_db(&guard, None)?;
            assert_eq!(clients.len(), 1);
            assert_eq!(clients[0].name, "Cliente Filial");
        }

        // Reset to default DB restores default data
        let reset_status = config_state.reset_to_default(&db_state)?;
        assert!(reset_status.is_default);
        {
            let guard = db_state.conn()?;
            assert_eq!(
                get_workshop_settings_db(&guard)?.legal_name,
                "Oficina Padrão Ltda"
            );
        }

        Ok(())
    }

    #[test]
    fn runtime_reloads_external_db_and_falls_back_when_missing() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let external_dir = tempfile::tempdir()?;

        let (config_state, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let db_state = DbState::new(conn);
        {
            let guard = db_state.conn()?;
            seed_workshop_and_client(&guard, "Oficina Padrão Ltda", "Cliente Padrão")?;
        }

        let filial_path = external_dir.path().join("filial-sul.oficina");
        config_state.create_and_switch(&db_state, &filial_path.to_string_lossy())?;
        {
            let guard = db_state.conn()?;
            seed_workshop_and_client(&guard, "Filial Sul Ltda", "Cliente Sul")?;
        }
        drop(db_state);
        drop(config_state);

        // Restarting app from same data_dir reopens external DB automatically
        let (restarted_config, restarted_conn) =
            DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let restarted_status = restarted_config.status()?;
        assert!(!restarted_status.is_default);
        assert!(restarted_status.startup_warning.is_none());
        assert_eq!(
            get_workshop_settings_db(&restarted_conn)?.legal_name,
            "Filial Sul Ltda"
        );
        drop(restarted_conn);
        drop(restarted_config);

        // Removing external DB before restart triggers safe fallback to default DB
        std::fs::remove_file(&filial_path)?;
        let (fallback_config, fallback_conn) =
            DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let fallback_status = fallback_config.status()?;
        assert!(fallback_status.is_default);
        assert!(fallback_status.startup_warning.is_some());
        assert!(!filial_path.exists());
        assert_eq!(
            get_workshop_settings_db(&fallback_conn)?.legal_name,
            "Oficina Padrão Ltda"
        );

        let cleaned_status = fallback_config.remove_recent(&filial_path.to_string_lossy())?;
        assert_eq!(cleaned_status.recent_databases.len(), 0);

        Ok(())
    }

    #[test]
    fn simples_api_key_persists_trims_and_survives_database_switch() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let external_dir = tempfile::tempdir()?;

        let (config_state, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let db_state = DbState::new(conn);

        assert_eq!(config_state.simples_api_key()?, None);

        let saved = config_state.set_simples_api_key(Some("  sk_live_test_123  ".to_string()))?;
        assert_eq!(saved.as_deref(), Some("sk_live_test_123"));
        assert_eq!(
            config_state.simples_api_key()?.as_deref(),
            Some("sk_live_test_123")
        );

        let filial_path = external_dir.path().join("filial-api.oficina");
        config_state.create_and_switch(&db_state, &filial_path.to_string_lossy())?;
        assert_eq!(
            config_state.simples_api_key()?.as_deref(),
            Some("sk_live_test_123")
        );

        config_state.reset_to_default(&db_state)?;
        assert_eq!(
            config_state.simples_api_key()?.as_deref(),
            Some("sk_live_test_123")
        );

        drop(db_state);
        drop(config_state);

        let (reloaded_config, _conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        assert_eq!(
            reloaded_config.simples_api_key()?.as_deref(),
            Some("sk_live_test_123")
        );

        let cleared = reloaded_config.set_simples_api_key(Some("   ".to_string()))?;
        assert_eq!(cleared, None);
        assert_eq!(reloaded_config.simples_api_key()?, None);

        Ok(())
    }

    #[test]
    fn mcp_config_persists_sanitizes_port_and_survives_database_switch() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let external_dir = tempfile::tempdir()?;

        let (config_state, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let db_state = DbState::new(conn);

        let initial = config_state.mcp_config()?;
        assert_eq!(initial, McpConfig::default());
        assert!(!initial.enabled);
        assert_eq!(initial.port, DEFAULT_MCP_PORT);
        assert!(initial.read_only);

        let updated = McpConfig {
            enabled: true,
            port: 49001,
            read_only: false,
        };
        config_state.set_mcp_config(updated.clone())?;
        assert_eq!(config_state.mcp_config()?, updated);

        // Switching DB preserves MCP config
        let filial_path = external_dir.path().join("filial-mcp.oficina");
        config_state.create_and_switch(&db_state, &filial_path.to_string_lossy())?;
        assert_eq!(config_state.mcp_config()?, updated);

        config_state.reset_to_default(&db_state)?;
        assert_eq!(config_state.mcp_config()?, updated);

        drop(db_state);
        drop(config_state);

        // Reloading from disk preserves MCP config
        let (reloaded_config, _conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        assert_eq!(reloaded_config.mcp_config()?, updated);

        // Ports below MIN_MCP_PORT are sanitized on load
        let config_path = data_dir.path().join(CONFIG_FILE_NAME);
        std::fs::write(
            &config_path,
            r#"{"version":1,"mcp":{"enabled":true,"port":80,"readOnly":false}}"#,
        )?;
        let (sanitized_cfg, warn) = load_app_config(&config_path);
        assert!(warn.is_none());
        assert_eq!(sanitized_cfg.mcp.port, DEFAULT_MCP_PORT);

        Ok(())
    }

    #[test]
    fn portal_config_persists_sanitizes_and_survives_database_switch() -> TestResult {
        let data_dir = tempfile::tempdir()?;
        let external_dir = tempfile::tempdir()?;

        let (config_state, conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        let db_state = DbState::new(conn);

        let initial = config_state.portal_config()?;
        assert_eq!(initial, PortalConfig::default());
        assert!(!initial.enabled);
        assert_eq!(initial.port, DEFAULT_PORTAL_PORT);
        assert!(!initial.has_password());

        let updated = PortalConfig {
            enabled: true,
            port: 49002,
            access_password_hash: Some("deadbeef".to_string()),
            access_password_salt: Some("cafebabe".to_string()),
        };
        config_state.set_portal_config(updated.clone())?;
        assert_eq!(config_state.portal_config()?, updated);

        let filial_path = external_dir.path().join("filial-portal.oficina");
        config_state.create_and_switch(&db_state, &filial_path.to_string_lossy())?;
        assert_eq!(config_state.portal_config()?, updated);

        config_state.reset_to_default(&db_state)?;
        assert_eq!(config_state.portal_config()?, updated);

        drop(db_state);
        drop(config_state);

        let (reloaded_config, _conn) = DatabaseConfigState::init_from_data_dir(data_dir.path())?;
        assert_eq!(reloaded_config.portal_config()?, updated);

        // Ports below MIN_PORTAL_PORT and partial/blank password pairs are sanitized on load
        let config_path = data_dir.path().join(CONFIG_FILE_NAME);
        std::fs::write(
            &config_path,
            r#"{"version":1,"portal":{"enabled":true,"port":80,"accessPasswordHash":"abc","accessPasswordSalt":"   "}}"#,
        )?;
        let (sanitized_cfg, warn) = load_app_config(&config_path);
        assert!(warn.is_none());
        assert_eq!(sanitized_cfg.portal.port, DEFAULT_PORTAL_PORT);
        assert_eq!(sanitized_cfg.portal.access_password_hash, None);
        assert_eq!(sanitized_cfg.portal.access_password_salt, None);

        Ok(())
    }
}
