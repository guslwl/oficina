pub mod s3;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use tokio::sync::Mutex as AsyncMutex;

use crate::DbState;
use crate::cloud_sync::s3::{
    PutCondition, PutResult, RemoteObjectMeta, S3Client, now_utc_iso8601, sha256_hex,
};
use crate::config::{DatabaseConfigState, clean_path_buf, paths_equivalent};
use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::cloud_sync::{
    CloudSyncActionKind, CloudSyncActionResult, CloudSyncConfig, CloudSyncStateKind,
    CloudSyncStatus, CloudSyncTestResult, DEFAULT_CLOUD_SYNC_OBJECT_KEY, DEFAULT_CLOUD_SYNC_REGION,
    UpdateCloudSyncSettingsInput,
};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct FileFingerprint {
    db_len: u64,
    db_modified: Option<SystemTime>,
    wal_len: u64,
    wal_modified: Option<SystemTime>,
}

#[derive(Debug, Default)]
struct CloudSyncRuntime {
    syncing: bool,
    state: Option<CloudSyncStateKind>,
    remote_etag: Option<String>,
    last_error: Option<String>,
    last_checked_fingerprint: Option<FileFingerprint>,
}

#[derive(Clone)]
pub struct CloudSyncState {
    db_state: DbState,
    config_state: DatabaseConfigState,
    op_lock: Arc<AsyncMutex<()>>,
    runtime: Arc<Mutex<CloudSyncRuntime>>,
}

impl CloudSyncState {
    #[must_use]
    pub fn new(db_state: DbState, config_state: DatabaseConfigState) -> Self {
        Self {
            db_state,
            config_state,
            op_lock: Arc::new(AsyncMutex::new(())),
            runtime: Arc::new(Mutex::new(CloudSyncRuntime::default())),
        }
    }

    pub fn status(&self) -> AppResult<CloudSyncStatus> {
        let cfg = self.config_state.cloud_sync_config()?;
        let rt = self
            .runtime
            .lock()
            .map_err(|_| AppError::internal("Falha ao ler estado da sincronização em nuvem."))?;
        Ok(build_status(&cfg, &rt))
    }

    pub fn update_settings(
        &self,
        input: UpdateCloudSyncSettingsInput,
    ) -> AppResult<CloudSyncStatus> {
        let current = self.config_state.cloud_sync_config()?;

        let endpoint_url = input.endpoint_url.trim().trim_end_matches('/').to_string();
        let region = {
            let trimmed = input.region.trim();
            if trimmed.is_empty() {
                DEFAULT_CLOUD_SYNC_REGION.to_string()
            } else {
                trimmed.to_string()
            }
        };
        let bucket = input.bucket.trim().trim_matches('/').to_string();
        let object_key = {
            let trimmed = input.object_key.trim().trim_start_matches('/');
            if trimmed.is_empty() {
                DEFAULT_CLOUD_SYNC_OBJECT_KEY.to_string()
            } else {
                trimmed.to_string()
            }
        };
        let access_key_id = input.access_key_id.trim().to_string();
        let secret_access_key = match input.secret_access_key {
            Some(raw) => {
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    current.secret_access_key.clone()
                } else {
                    Some(trimmed.to_string())
                }
            }
            None => current.secret_access_key.clone(),
        };

        let target_changed = endpoint_url != current.endpoint_url
            || bucket != current.bucket
            || object_key != current.object_key;

        let next = CloudSyncConfig {
            enabled: input.enabled,
            endpoint_url,
            region,
            bucket,
            object_key,
            access_key_id,
            secret_access_key,
            auto_pull_on_startup: input.auto_pull_on_startup,
            auto_push_enabled: input.auto_push_enabled,
            last_synced_etag: if target_changed {
                None
            } else {
                current.last_synced_etag
            },
            last_synced_sha256: if target_changed {
                None
            } else {
                current.last_synced_sha256
            },
            last_synced_at: if target_changed {
                None
            } else {
                current.last_synced_at
            },
            last_synced_db_path: if target_changed {
                None
            } else {
                current.last_synced_db_path
            },
        };

        if next.enabled {
            let _ = s3::S3Credentials::from_config(&next)?;
        }

        let saved = self.config_state.set_cloud_sync_config(next)?;

        let mut rt = self
            .runtime
            .lock()
            .map_err(|_| AppError::internal("Falha ao atualizar estado da sincronização."))?;
        rt.last_error = None;
        rt.state = None;
        rt.remote_etag = None;
        rt.last_checked_fingerprint = None;

        Ok(build_status(&saved, &rt))
    }

    pub async fn test_connection(
        &self,
        override_input: Option<UpdateCloudSyncSettingsInput>,
    ) -> AppResult<CloudSyncTestResult> {
        let mut cfg = self.config_state.cloud_sync_config()?;
        if let Some(input) = override_input {
            cfg.endpoint_url = input.endpoint_url.trim().trim_end_matches('/').to_string();
            cfg.region = {
                let trimmed = input.region.trim();
                if trimmed.is_empty() {
                    DEFAULT_CLOUD_SYNC_REGION.to_string()
                } else {
                    trimmed.to_string()
                }
            };
            cfg.bucket = input.bucket.trim().trim_matches('/').to_string();
            cfg.object_key = {
                let trimmed = input.object_key.trim().trim_start_matches('/');
                if trimmed.is_empty() {
                    DEFAULT_CLOUD_SYNC_OBJECT_KEY.to_string()
                } else {
                    trimmed.to_string()
                }
            };
            cfg.access_key_id = input.access_key_id.trim().to_string();
            if let Some(raw) = input.secret_access_key {
                let trimmed = raw.trim();
                if !trimmed.is_empty() {
                    cfg.secret_access_key = Some(trimmed.to_string());
                }
            }
        }

        let client = S3Client::from_config(&cfg)?;
        client.test_connection().await
    }

    pub async fn check_status(&self) -> AppResult<CloudSyncStatus> {
        let _guard = self.op_lock.lock().await;
        self.set_syncing(true);
        let result = self.check_status_locked().await;
        self.set_syncing(false);

        match result {
            Ok((state, remote_etag)) => {
                self.record_state(state, remote_etag, None);
                self.status()
            }
            Err(err) => {
                self.record_state(CloudSyncStateKind::Error, None, Some(err.to_string()));
                Err(err)
            }
        }
    }

    pub async fn sync_smart(&self) -> AppResult<CloudSyncActionResult> {
        let _guard = self.op_lock.lock().await;
        self.set_syncing(true);
        let result = self.sync_smart_locked().await;
        self.finish_action(result)
    }

    pub async fn push(&self, force: bool) -> AppResult<CloudSyncActionResult> {
        let _guard = self.op_lock.lock().await;
        self.set_syncing(true);
        let result = self.push_locked(force).await;
        self.finish_action(result)
    }

    pub async fn pull(&self, force: bool) -> AppResult<CloudSyncActionResult> {
        let _guard = self.op_lock.lock().await;
        self.set_syncing(true);
        let result = self.pull_locked(force).await;
        self.finish_action(result)
    }

    /// Runs automatically on app startup when `enabled` and `auto_pull_on_startup` are true.
    /// Pulls if the cloud has a newer snapshot; does not overwrite local changes on conflict.
    pub async fn auto_pull_on_startup(&self) -> Option<CloudSyncActionResult> {
        let cfg = self.config_state.cloud_sync_config().ok()?;
        if !cfg.enabled || !cfg.is_configured() || !cfg.auto_pull_on_startup {
            return None;
        }

        let _guard = self.op_lock.lock().await;
        self.set_syncing(true);
        let outcome = self.auto_pull_locked().await;
        self.finish_action(outcome).ok()
    }

    /// Runs automatically on background ticks and app close when `enabled` and `auto_push_enabled` are true.
    /// Skips immediately with zero network traffic if the active DB files have not changed.
    pub async fn auto_push_if_dirty(&self) -> Option<CloudSyncActionResult> {
        let cfg = self.config_state.cloud_sync_config().ok()?;
        if !cfg.enabled || !cfg.is_configured() || !cfg.auto_push_enabled {
            return None;
        }

        let active_path = self.config_state.active_path().ok()?;
        let current_fp = compute_file_fingerprint(&active_path);
        let same_baseline_path = baseline_matches_active_path(&cfg, &active_path);

        if same_baseline_path
            && cfg.last_synced_sha256.is_some()
            && let Ok(rt) = self.runtime.lock()
            && rt.last_checked_fingerprint.as_ref() == Some(&current_fp)
        {
            return None;
        }

        let _guard = self.op_lock.lock().await;
        // A background tick (or closing the app) must not retry a detected
        // conflict. The user can keep working locally and resolve it later.
        if self.runtime.lock().ok()?.state == Some(CloudSyncStateKind::Conflict) {
            return None;
        }
        self.set_syncing(true);
        let outcome = self.auto_push_locked(current_fp).await;
        self.set_syncing(false);

        match outcome {
            Ok(mut action) => {
                if let Some(ref mut action) = action {
                    action.status.syncing = false;
                }
                action
            }
            Err(err) => {
                self.record_state(CloudSyncStateKind::Error, None, Some(err.to_string()));
                None
            }
        }
    }

    async fn auto_pull_locked(&self) -> AppResult<CloudSyncActionResult> {
        let (state, remote_etag) = self.check_status_locked().await?;
        match state {
            CloudSyncStateKind::RemoteAhead => self.pull_locked(false).await,
            CloudSyncStateKind::Conflict => {
                self.record_state(CloudSyncStateKind::Conflict, remote_etag, None);
                Ok(CloudSyncActionResult {
                    action: CloudSyncActionKind::Conflict,
                    message: "Conflito detectado ao iniciar: há alterações locais e na nuvem. Escolha qual versão manter."
                        .to_string(),
                    database_reloaded: false,
                    backup_path: None,
                    status: self.status()?,
                })
            }
            other => {
                self.record_state(other, remote_etag, None);
                Ok(CloudSyncActionResult {
                    action: CloudSyncActionKind::Noop,
                    message: "Banco local já está atualizado com a nuvem.".to_string(),
                    database_reloaded: false,
                    backup_path: None,
                    status: self.status()?,
                })
            }
        }
    }

    async fn auto_push_locked(
        &self,
        observed_fp: FileFingerprint,
    ) -> AppResult<Option<CloudSyncActionResult>> {
        let cfg = self.config_state.cloud_sync_config()?;
        let active_path = self.config_state.active_path()?;
        let same_baseline_path = baseline_matches_active_path(&cfg, &active_path);

        let local_sha256 = self.compute_local_snapshot_sha256().await?;
        let local_changed =
            !same_baseline_path || cfg.last_synced_sha256.as_deref() != Some(local_sha256.as_str());

        if !local_changed {
            self.set_last_checked_fingerprint(observed_fp);
            return Ok(None);
        }

        self.push_locked(false).await.map(Some)
    }

    async fn check_status_locked(&self) -> AppResult<(CloudSyncStateKind, Option<String>)> {
        let cfg = self.config_state.cloud_sync_config()?;
        if !cfg.enabled {
            return Ok((CloudSyncStateKind::Disabled, None));
        }
        if !cfg.is_configured() {
            return Ok((CloudSyncStateKind::Unconfigured, None));
        }

        let client = S3Client::from_config(&cfg)?;
        let remote = client.head_object().await?;
        let active_path = self.config_state.active_path()?;
        let local_sha256 = self.compute_local_snapshot_sha256().await?;

        let (state, remote_etag) =
            classify_sync_state(&cfg, &active_path, &local_sha256, remote.as_ref());
        Ok((state, remote_etag))
    }

    async fn sync_smart_locked(&self) -> AppResult<CloudSyncActionResult> {
        let (state, remote_etag) = self.check_status_locked().await?;
        match state {
            CloudSyncStateKind::Disabled => Err(AppError::validation_general(
                "A sincronização em nuvem está desativada.",
            )),
            CloudSyncStateKind::Unconfigured => Err(AppError::validation_general(
                "Configure o endpoint, bucket e credenciais da nuvem antes de sincronizar.",
            )),
            CloudSyncStateKind::UpToDate => {
                self.record_state(CloudSyncStateKind::UpToDate, remote_etag, None);
                Ok(CloudSyncActionResult {
                    action: CloudSyncActionKind::Noop,
                    message: "Tudo sincronizado! Nenhuma alteração pendente.".to_string(),
                    database_reloaded: false,
                    backup_path: None,
                    status: self.status()?,
                })
            }
            CloudSyncStateKind::LocalAhead | CloudSyncStateKind::RemoteMissing => {
                self.push_locked(false).await
            }
            CloudSyncStateKind::RemoteAhead => self.pull_locked(false).await,
            CloudSyncStateKind::Conflict => {
                self.record_state(CloudSyncStateKind::Conflict, remote_etag, None);
                Ok(CloudSyncActionResult {
                    action: CloudSyncActionKind::Conflict,
                    message: "Conflito detectado: o banco local e a nuvem foram modificados. Escolha enviar o local ou baixar da nuvem."
                        .to_string(),
                    database_reloaded: false,
                    backup_path: None,
                    status: self.status()?,
                })
            }
            CloudSyncStateKind::Error => Err(AppError::internal(
                "Não foi possível determinar o estado de sincronização.",
            )),
        }
    }

    async fn push_locked(&self, force: bool) -> AppResult<CloudSyncActionResult> {
        let cfg = self.config_state.cloud_sync_config()?;
        if !cfg.is_configured() {
            return Err(AppError::validation_general(
                "Configure o endpoint, bucket e credenciais da nuvem antes de enviar.",
            ));
        }

        let client = S3Client::from_config(&cfg)?;
        let active_path = self.config_state.active_path()?;
        let same_baseline_path = baseline_matches_active_path(&cfg, &active_path);

        let remote = client.head_object().await?;
        let remote_etag = remote.as_ref().map(|meta| meta.etag.as_str());

        let matches_baseline = match remote_etag {
            Some(etag) => same_baseline_path && cfg.last_synced_etag.as_deref() == Some(etag),
            None => !same_baseline_path || cfg.last_synced_etag.is_none(),
        };
        if force {
            let known_conflict = self.runtime.lock().ok().and_then(|rt| {
                (rt.state == Some(CloudSyncStateKind::Conflict)).then(|| rt.remote_etag.clone())
            });
            if known_conflict
                .as_ref()
                .is_some_and(|known| known.as_deref() != remote_etag)
            {
                return self.push_conflict(
                    remote_etag.map(str::to_owned),
                    "A versão na nuvem mudou novamente. Confira o conflito antes de decidir.",
                );
            }
        } else if !matches_baseline {
            return self.push_conflict(
                remote_etag.map(str::to_owned),
                "A versão na nuvem mudou. O banco local não foi alterado nem enviado.",
            );
        }

        let condition = remote_etag.map_or(PutCondition::CreateOnly, PutCondition::Match);
        // Save the fingerprint before making the snapshot. An edit during the
        // upload must not be mistaken for part of the uploaded snapshot.
        let snapshot_fingerprint = compute_file_fingerprint(&active_path);
        let (snapshot_bytes, local_sha256) = self.create_local_snapshot_bytes().await?;
        let PutResult::Uploaded(uploaded) = client.put_object(snapshot_bytes, condition).await?
        else {
            let latest = client
                .head_object()
                .await
                .ok()
                .flatten()
                .map(|meta| meta.etag);
            return self.push_conflict(
                latest,
                "A versão na nuvem mudou durante o envio. O banco local não foi alterado nem enviado.",
            );
        };

        let mut updated_cfg = self.config_state.cloud_sync_config()?;
        updated_cfg.last_synced_etag = Some(uploaded.etag.clone());
        updated_cfg.last_synced_sha256 = Some(local_sha256);
        updated_cfg.last_synced_at = Some(now_utc_iso8601());
        updated_cfg.last_synced_db_path =
            Some(clean_path_buf(&active_path).to_string_lossy().into_owned());
        self.config_state.set_cloud_sync_config(updated_cfg)?;

        self.record_state(CloudSyncStateKind::UpToDate, Some(uploaded.etag), None);
        self.set_last_checked_fingerprint(snapshot_fingerprint);

        Ok(CloudSyncActionResult {
            action: CloudSyncActionKind::Pushed,
            message: "Banco de dados enviado para a nuvem com sucesso.".to_string(),
            database_reloaded: false,
            backup_path: None,
            status: self.status()?,
        })
    }

    fn push_conflict(
        &self,
        remote_etag: Option<String>,
        message: &str,
    ) -> AppResult<CloudSyncActionResult> {
        self.record_state(CloudSyncStateKind::Conflict, remote_etag, None);
        Ok(CloudSyncActionResult {
            action: CloudSyncActionKind::Conflict,
            message: message.to_owned(),
            database_reloaded: false,
            backup_path: None,
            status: self.status()?,
        })
    }

    async fn pull_locked(&self, force: bool) -> AppResult<CloudSyncActionResult> {
        let cfg = self.config_state.cloud_sync_config()?;
        if !cfg.is_configured() {
            return Err(AppError::validation_general(
                "Configure o endpoint, bucket e credenciais da nuvem antes de baixar.",
            ));
        }

        let client = S3Client::from_config(&cfg)?;
        let active_path = self.config_state.active_path()?;
        let same_baseline_path = baseline_matches_active_path(&cfg, &active_path);

        if !force
            && same_baseline_path
            && let Some(ref baseline_sha) = cfg.last_synced_sha256
        {
            let local_sha256 = self.compute_local_snapshot_sha256().await?;
            if local_sha256 != *baseline_sha {
                let remote_etag = client.head_object().await?.map(|m| m.etag);
                self.record_state(CloudSyncStateKind::Conflict, remote_etag, None);
                return Ok(CloudSyncActionResult {
                    action: CloudSyncActionKind::Conflict,
                    message: "Existem alterações locais não enviadas. Confirme para baixar da nuvem (um backup local será salvo antes)."
                        .to_string(),
                    database_reloaded: false,
                    backup_path: None,
                    status: self.status()?,
                });
            }
        }

        let (remote_bytes, remote_meta) = client.get_object().await?;
        let db_state = self.db_state.clone();
        let active_path_clone = active_path.clone();

        let (backup_path, new_local_sha256) = tauri::async_runtime::spawn_blocking(move || {
            replace_local_database_safely(&db_state, &active_path_clone, &remote_bytes)
        })
        .await
        .map_err(|err| AppError::internal(format!("Falha ao aplicar banco baixado: {err}")))??;

        let mut updated_cfg = self.config_state.cloud_sync_config()?;
        updated_cfg.last_synced_etag = Some(remote_meta.etag.clone());
        updated_cfg.last_synced_sha256 = Some(new_local_sha256);
        updated_cfg.last_synced_at = Some(now_utc_iso8601());
        updated_cfg.last_synced_db_path =
            Some(clean_path_buf(&active_path).to_string_lossy().into_owned());
        self.config_state.set_cloud_sync_config(updated_cfg)?;

        self.record_state(CloudSyncStateKind::UpToDate, Some(remote_meta.etag), None);
        self.set_last_checked_fingerprint(compute_file_fingerprint(&active_path));

        Ok(CloudSyncActionResult {
            action: CloudSyncActionKind::Pulled,
            message: "Banco de dados atualizado a partir da nuvem com sucesso.".to_string(),
            database_reloaded: true,
            backup_path: Some(backup_path.to_string_lossy().into_owned()),
            status: self.status()?,
        })
    }

    async fn create_local_snapshot_bytes(&self) -> AppResult<(Vec<u8>, String)> {
        let db_state = self.db_state.clone();
        tauri::async_runtime::spawn_blocking(move || snapshot_db_bytes(&db_state))
            .await
            .map_err(|err| AppError::internal(format!("Falha ao gerar snapshot do banco: {err}")))?
    }

    async fn compute_local_snapshot_sha256(&self) -> AppResult<String> {
        let (_, sha) = self.create_local_snapshot_bytes().await?;
        Ok(sha)
    }

    fn finish_action(
        &self,
        result: AppResult<CloudSyncActionResult>,
    ) -> AppResult<CloudSyncActionResult> {
        self.set_syncing(false);
        match result {
            Ok(mut action) => {
                // Commands and background events carry this snapshot to the UI.
                action.status.syncing = false;
                Ok(action)
            }
            Err(err) => {
                self.record_state(CloudSyncStateKind::Error, None, Some(err.to_string()));
                Err(err)
            }
        }
    }

    fn set_syncing(&self, syncing: bool) {
        if let Ok(mut rt) = self.runtime.lock() {
            rt.syncing = syncing;
        }
    }

    fn record_state(
        &self,
        state: CloudSyncStateKind,
        remote_etag: Option<String>,
        last_error: Option<String>,
    ) {
        if let Ok(mut rt) = self.runtime.lock() {
            rt.state = Some(state);
            rt.remote_etag = remote_etag;
            rt.last_error = last_error;
        }
    }

    fn set_last_checked_fingerprint(&self, fp: FileFingerprint) {
        if let Ok(mut rt) = self.runtime.lock() {
            rt.last_checked_fingerprint = Some(fp);
        }
    }
}

fn build_status(cfg: &CloudSyncConfig, rt: &CloudSyncRuntime) -> CloudSyncStatus {
    let configured = cfg.is_configured();
    let state = if !cfg.enabled {
        CloudSyncStateKind::Disabled
    } else if !configured {
        CloudSyncStateKind::Unconfigured
    } else if let Some(cached) = rt.state {
        cached
    } else if cfg.last_synced_at.is_some() {
        CloudSyncStateKind::UpToDate
    } else {
        CloudSyncStateKind::LocalAhead
    };

    CloudSyncStatus {
        enabled: cfg.enabled,
        configured,
        endpoint_url: cfg.endpoint_url.clone(),
        region: cfg.effective_region().to_string(),
        bucket: cfg.bucket.clone(),
        object_key: cfg.object_key.clone(),
        access_key_id: cfg.access_key_id.clone(),
        has_secret_access_key: cfg.has_secret_access_key(),
        auto_pull_on_startup: cfg.auto_pull_on_startup,
        auto_push_enabled: cfg.auto_push_enabled,
        syncing: rt.syncing,
        state,
        last_synced_at: cfg.last_synced_at.clone(),
        last_synced_etag: cfg.last_synced_etag.clone(),
        remote_etag: rt.remote_etag.clone(),
        last_error: rt.last_error.clone(),
    }
}

fn baseline_matches_active_path(cfg: &CloudSyncConfig, active_path: &Path) -> bool {
    cfg.last_synced_db_path
        .as_deref()
        .is_some_and(|saved| paths_equivalent(Path::new(saved), active_path))
}

fn classify_sync_state(
    cfg: &CloudSyncConfig,
    active_path: &Path,
    local_sha256: &str,
    remote: Option<&RemoteObjectMeta>,
) -> (CloudSyncStateKind, Option<String>) {
    let Some(remote_meta) = remote else {
        // A missing object is a first upload only when this DB has no remote baseline.
        let state =
            if baseline_matches_active_path(cfg, active_path) && cfg.last_synced_etag.is_some() {
                CloudSyncStateKind::Conflict
            } else {
                CloudSyncStateKind::RemoteMissing
            };
        return (state, None);
    };

    let remote_etag = Some(remote_meta.etag.clone());
    let has_baseline = baseline_matches_active_path(cfg, active_path)
        && cfg.last_synced_etag.is_some()
        && cfg.last_synced_sha256.is_some();

    if !has_baseline {
        // First time syncing this PC against an existing remote file.
        // Treat as conflict unless the user explicitly pulls or pushes, EXCEPT if local DB is empty?
        // Actually, safer to check if local DB has zero clients/vehicles/orders -> RemoteAhead; otherwise Conflict!
        return (CloudSyncStateKind::Conflict, remote_etag);
    }

    let remote_changed = cfg.last_synced_etag.as_deref() != Some(remote_meta.etag.as_str());
    let local_changed = cfg.last_synced_sha256.as_deref() != Some(local_sha256);

    let state = match (local_changed, remote_changed) {
        (false, false) => CloudSyncStateKind::UpToDate,
        (true, false) => CloudSyncStateKind::LocalAhead,
        (false, true) => CloudSyncStateKind::RemoteAhead,
        (true, true) => CloudSyncStateKind::Conflict,
    };

    (state, remote_etag)
}

fn unique_temp_path(prefix: &str, ext: &str) -> PathBuf {
    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    std::env::temp_dir().join(format!("{prefix}-{pid}-{seq}-{nanos}.{ext}"))
}

fn snapshot_db_bytes(db_state: &DbState) -> AppResult<(Vec<u8>, String)> {
    let temp_path = unique_temp_path("oficina-snapshot", "oficina");
    let _ = std::fs::remove_file(&temp_path);

    let snapshot_result = {
        let conn = db_state.conn()?;
        let target_str = temp_path.to_string_lossy().into_owned();
        conn.execute("VACUUM INTO ?1", [&target_str])
    };

    if let Err(err) = snapshot_result {
        let _ = std::fs::remove_file(&temp_path);
        return Err(AppError::from(err));
    }

    let bytes = std::fs::read(&temp_path).map_err(|err| {
        let _ = std::fs::remove_file(&temp_path);
        AppError::internal(format!("Falha ao ler snapshot temporário: {err}"))
    })?;
    let _ = std::fs::remove_file(&temp_path);

    let sha256 = sha256_hex(&bytes);
    Ok((bytes, sha256))
}

fn sidecar_path(base: &Path, suffix: &str) -> PathBuf {
    let mut os: OsString = base.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

fn make_backup_path(active_path: &Path) -> PathBuf {
    let unix_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let file_stem = active_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("oficina");
    let backup_name = format!("{file_stem}.sync-backup-{unix_secs}.oficina");
    match active_path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(backup_name),
        _ => std::env::temp_dir().join(backup_name),
    }
}

fn replace_local_database_safely(
    db_state: &DbState,
    active_path: &Path,
    remote_bytes: &[u8],
) -> AppResult<(PathBuf, String)> {
    // 1. Write remote bytes to a staging file and validate it is a genuine, intact Oficina SQLite DB.
    let staging_path = unique_temp_path("oficina-pull-staging", "oficina");
    std::fs::write(&staging_path, remote_bytes).map_err(|err| {
        AppError::internal(format!(
            "Falha ao gravar arquivo temporário da nuvem: {err}"
        ))
    })?;

    let validation_res = db::open_existing_db(&staging_path);
    match validation_res {
        Ok(valid_conn) => {
            // Ensure WAL from validation is checkpointed & closed cleanly before copying.
            db::checkpoint_wal(&valid_conn);
            drop(valid_conn);
            let _ = std::fs::remove_file(sidecar_path(&staging_path, "-wal"));
            let _ = std::fs::remove_file(sidecar_path(&staging_path, "-shm"));
        }
        Err(err) => {
            let _ = std::fs::remove_file(&staging_path);
            let _ = std::fs::remove_file(sidecar_path(&staging_path, "-wal"));
            let _ = std::fs::remove_file(sidecar_path(&staging_path, "-shm"));
            return Err(AppError::validation_general(format!(
                "O arquivo baixado da nuvem não é um banco Oficina válido: {err}"
            )));
        }
    }

    // 2. Lock DbState, create a clean local backup, release Windows file handle, swap file, and reopen.
    let backup_path = make_backup_path(active_path);
    let mut conn_guard = db_state.conn()?;

    let backup_str = backup_path.to_string_lossy().into_owned();
    let _ = std::fs::remove_file(&backup_path);
    conn_guard
        .execute("VACUUM INTO ?1", [&backup_str])
        .map_err(|err| {
            let _ = std::fs::remove_file(&staging_path);
            AppError::database(format!(
                "Não foi possível criar backup local antes de atualizar: {err}"
            ))
        })?;

    db::checkpoint_wal(&conn_guard);

    // Temporarily swap to an in-memory connection so the OS releases the file lock on Windows.
    let placeholder = Connection::open_in_memory().map_err(|err| {
        let _ = std::fs::remove_file(&staging_path);
        AppError::internal(format!("Falha ao preparar troca do banco de dados: {err}"))
    })?;
    let old_conn = std::mem::replace(&mut *conn_guard, placeholder);
    drop(old_conn);

    let _ = std::fs::remove_file(sidecar_path(active_path, "-wal"));
    let _ = std::fs::remove_file(sidecar_path(active_path, "-shm"));

    let copy_and_open = std::fs::copy(&staging_path, active_path)
        .map_err(|err| AppError::internal(format!("Falha ao substituir arquivo do banco: {err}")))
        .and_then(|_| db::open_existing_db(active_path));

    let _ = std::fs::remove_file(&staging_path);

    match copy_and_open {
        Ok(new_conn) => {
            *conn_guard = new_conn;
            drop(conn_guard);
            let (_, new_sha256) = snapshot_db_bytes(db_state)?;
            Ok((backup_path, new_sha256))
        }
        Err(err) => {
            // Roll back from the clean local backup so DbState is never left stranded.
            let _ = std::fs::copy(&backup_path, active_path);
            if let Ok(restored) = db::open_existing_db(active_path) {
                *conn_guard = restored;
            }
            Err(err)
        }
    }
}

fn compute_file_fingerprint(active_path: &Path) -> FileFingerprint {
    let db_meta = std::fs::metadata(active_path).ok();
    let wal_meta = std::fs::metadata(sidecar_path(active_path, "-wal")).ok();

    FileFingerprint {
        db_len: db_meta.as_ref().map_or(0, std::fs::Metadata::len),
        db_modified: db_meta.and_then(|m| m.modified().ok()),
        wal_len: wal_meta.as_ref().map_or(0, std::fs::Metadata::len),
        wal_modified: wal_meta.and_then(|m| m.modified().ok()),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    use axum::Router;
    use axum::body::Bytes;
    use axum::extract::{Path as AxumPath, State as AxumState};
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::get;

    use super::*;
    use crate::commands::clients::{create_client_db, list_clients_db};
    use crate::models::client::ClientInput;

    type TestResult = Result<(), Box<dyn std::error::Error>>;
    type MockObjectMap = Arc<Mutex<HashMap<String, (Vec<u8>, String)>>>;

    #[derive(Clone, Default)]
    struct MockS3Store {
        objects: MockObjectMap,
        require_auth: bool,
        put_barrier: Arc<Mutex<Option<Arc<tokio::sync::Barrier>>>>,
    }

    async fn mock_head(
        AxumState(store): AxumState<MockS3Store>,
        AxumPath((bucket, key)): AxumPath<(String, String)>,
        headers: HeaderMap,
    ) -> (StatusCode, HeaderMap) {
        if store.require_auth && !headers.contains_key("authorization") {
            return (StatusCode::FORBIDDEN, HeaderMap::new());
        }
        let full_key = format!("{bucket}/{key}");
        let guard = store
            .objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut resp_headers = HeaderMap::new();
        if let Some((bytes, etag)) = guard.get(&full_key) {
            if let Ok(val) = format!("\"{etag}\"").parse() {
                resp_headers.insert("etag", val);
            }
            if let Ok(val) = bytes.len().to_string().parse() {
                resp_headers.insert("content-length", val);
            }
            (StatusCode::OK, resp_headers)
        } else {
            (StatusCode::NOT_FOUND, resp_headers)
        }
    }

    async fn mock_get(
        AxumState(store): AxumState<MockS3Store>,
        AxumPath((bucket, key)): AxumPath<(String, String)>,
        headers: HeaderMap,
    ) -> (StatusCode, HeaderMap, Vec<u8>) {
        if store.require_auth && !headers.contains_key("authorization") {
            return (StatusCode::FORBIDDEN, HeaderMap::new(), Vec::new());
        }
        let full_key = format!("{bucket}/{key}");
        let guard = store
            .objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut resp_headers = HeaderMap::new();
        if let Some((bytes, etag)) = guard.get(&full_key) {
            if let Ok(val) = format!("\"{etag}\"").parse() {
                resp_headers.insert("etag", val);
            }
            (StatusCode::OK, resp_headers, bytes.clone())
        } else {
            (StatusCode::NOT_FOUND, resp_headers, Vec::new())
        }
    }

    async fn mock_put(
        AxumState(store): AxumState<MockS3Store>,
        AxumPath((bucket, key)): AxumPath<(String, String)>,
        headers: HeaderMap,
        body: Bytes,
    ) -> (StatusCode, HeaderMap) {
        if store.require_auth && !headers.contains_key("authorization") {
            return (StatusCode::FORBIDDEN, HeaderMap::new());
        }
        let barrier = store
            .put_barrier
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(barrier) = barrier {
            // Make both clients reach PUT from the same observed remote version.
            barrier.wait().await;
        }

        let full_key = format!("{bucket}/{key}");
        let mut objects = store
            .objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let current = objects.get(&full_key);
        let signed = headers
            .get("authorization")
            .and_then(|value| value.to_str().ok())
            .and_then(|auth| auth.split("SignedHeaders=").nth(1))
            .and_then(|rest| rest.split(',').next())
            .unwrap_or_default();

        // Evaluate the signed write condition and store the snapshot in one
        // critical section, like S3/R2.
        let allowed = if let Some(if_match) = headers.get("if-match") {
            assert!(signed.split(';').any(|name| name == "if-match"));
            current.is_some_and(|(_, etag)| {
                if_match
                    .to_str()
                    .is_ok_and(|value| value == format!("\"{etag}\""))
            })
        } else if let Some(if_none_match) = headers.get("if-none-match") {
            assert!(signed.split(';').any(|name| name == "if-none-match"));
            if_none_match == "*" && current.is_none()
        } else {
            // Model the old server behavior so the race test fails if the client
            // regresses to unconditional writes.
            true
        };
        if !allowed {
            return (StatusCode::PRECONDITION_FAILED, HeaderMap::new());
        }

        let data = body.to_vec();
        let etag = sha256_hex(&data);
        objects.insert(full_key, (data, etag.clone()));
        let mut resp_headers = HeaderMap::new();
        if let Ok(val) = format!("\"{etag}\"").parse() {
            resp_headers.insert("etag", val);
        }
        (StatusCode::OK, resp_headers)
    }

    async fn spawn_mock_s3()
    -> Result<(String, MockS3Store, tokio::task::JoinHandle<()>), Box<dyn std::error::Error>> {
        let store = MockS3Store {
            require_auth: true,
            ..MockS3Store::default()
        };
        let app = Router::new()
            .route(
                "/{bucket}/{*key}",
                get(mock_get).head(mock_head).put(mock_put),
            )
            .with_state(store.clone());

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        Ok((format!("http://{addr}"), store, handle))
    }

    fn make_sync_input(endpoint: &str) -> UpdateCloudSyncSettingsInput {
        UpdateCloudSyncSettingsInput {
            enabled: true,
            endpoint_url: endpoint.to_string(),
            region: "auto".to_string(),
            bucket: "oficina-backups".to_string(),
            object_key: "oficina.oficina".to_string(),
            access_key_id: "test-access-key".to_string(),
            secret_access_key: Some("test-secret-key".to_string()),
            auto_pull_on_startup: true,
            auto_push_enabled: true,
        }
    }

    fn create_test_client(db_state: &DbState, name: &str) -> AppResult<()> {
        let conn = db_state.conn()?;
        create_client_db(
            &conn,
            ClientInput {
                name: name.to_string(),
                phone: Some("11999990000".to_string()),
                document: None,
                email: None,
                notes: None,
            },
        )?;
        Ok(())
    }

    #[tokio::test]
    async fn two_computers_push_pull_and_detect_conflicts_safely() -> TestResult {
        let (endpoint, _store, server_handle) = spawn_mock_s3().await?;

        // Computer A
        let dir_a = tempfile::tempdir()?;
        let (cfg_a, conn_a) = DatabaseConfigState::init_from_data_dir(dir_a.path())?;
        let db_a = DbState::new(conn_a);
        let sync_a = CloudSyncState::new(db_a.clone(), cfg_a);
        sync_a.update_settings(make_sync_input(&endpoint))?;

        // Test connection against empty bucket -> ok & object_exists = false
        let test_res = sync_a.test_connection(None).await?;
        assert!(test_res.ok);
        assert!(!test_res.object_exists);

        // PC A adds a client and pushes to cloud
        create_test_client(&db_a, "Cliente PC A")?;
        let push_a = sync_a.sync_smart().await?;
        assert_eq!(push_a.action, CloudSyncActionKind::Pushed);
        assert_eq!(push_a.status.state, CloudSyncStateKind::UpToDate);

        // Computer B connects to the same cloud bucket and pulls
        let dir_b = tempfile::tempdir()?;
        let (cfg_b, conn_b) = DatabaseConfigState::init_from_data_dir(dir_b.path())?;
        let db_b = DbState::new(conn_b);
        let sync_b = CloudSyncState::new(db_b.clone(), cfg_b);
        sync_b.update_settings(make_sync_input(&endpoint))?;

        // First pull on PC B brings Cliente PC A
        let pull_b = sync_b.pull(true).await?;
        assert_eq!(pull_b.action, CloudSyncActionKind::Pulled);
        assert!(pull_b.database_reloaded);
        assert!(pull_b.backup_path.is_some());

        {
            let conn = db_b.conn()?;
            let clients = list_clients_db(&conn, None)?;
            assert_eq!(clients.len(), 1);
            assert_eq!(clients[0].name, "Cliente PC A");
        }

        // PC B edits and pushes back
        create_test_client(&db_b, "Cliente PC B")?;
        let push_b = sync_b.sync_smart().await?;
        assert_eq!(push_b.action, CloudSyncActionKind::Pushed);

        // PC A auto-pulls on startup -> receives Cliente PC B automatically!
        let auto_pull_a = sync_a.auto_pull_on_startup().await;
        let auto_pull_a = auto_pull_a.ok_or("expected auto pull result")?;
        assert_eq!(auto_pull_a.action, CloudSyncActionKind::Pulled);
        assert!(auto_pull_a.database_reloaded);
        {
            let conn = db_a.conn()?;
            let clients = list_clients_db(&conn, None)?;
            assert_eq!(clients.len(), 2);
        }

        // Conflict scenario: BOTH PC A and PC B edit without syncing
        create_test_client(&db_a, "Edição Offline A")?;
        create_test_client(&db_b, "Edição Offline B")?;

        // PC B pushes first -> succeeds
        let push_b2 = sync_b.push(false).await?;
        assert_eq!(push_b2.action, CloudSyncActionKind::Pushed);

        // PC A tries to push without force -> conflict detected, cloud NOT overwritten!
        let conflict_a = sync_a.push(false).await?;
        assert_eq!(conflict_a.action, CloudSyncActionKind::Conflict);
        assert_eq!(conflict_a.status.state, CloudSyncStateKind::Conflict);

        // PC A resolves conflict by pulling with force -> gets PC B's version & creates backup
        let resolved_a = sync_a.pull(true).await?;
        assert_eq!(resolved_a.action, CloudSyncActionKind::Pulled);
        assert!(resolved_a.backup_path.is_some());

        server_handle.abort();
        Ok(())
    }

    async fn concurrent_pushes_commit_once(seed_remote: bool) -> TestResult {
        let (endpoint, store, server_handle) = spawn_mock_s3().await?;
        let dir_a = tempfile::tempdir()?;
        let (cfg_a, conn_a) = DatabaseConfigState::init_from_data_dir(dir_a.path())?;
        let db_a = DbState::new(conn_a);
        let sync_a = CloudSyncState::new(db_a.clone(), cfg_a.clone());
        sync_a.update_settings(make_sync_input(&endpoint))?;

        let dir_b = tempfile::tempdir()?;
        let (cfg_b, conn_b) = DatabaseConfigState::init_from_data_dir(dir_b.path())?;
        let db_b = DbState::new(conn_b);
        let sync_b = CloudSyncState::new(db_b.clone(), cfg_b.clone());
        sync_b.update_settings(make_sync_input(&endpoint))?;

        if seed_remote {
            create_test_client(&db_a, "Cliente Inicial")?;
            assert_eq!(
                sync_a.push(false).await?.action,
                CloudSyncActionKind::Pushed
            );
            assert_eq!(sync_b.pull(true).await?.action, CloudSyncActionKind::Pulled);
        }
        let before_a = cfg_a.cloud_sync_config()?;
        let before_b = cfg_b.cloud_sync_config()?;
        create_test_client(&db_a, "Somente no PC A")?;
        create_test_client(&db_b, "Somente no PC B")?;

        *store
            .put_barrier
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) =
            Some(Arc::new(tokio::sync::Barrier::new(2)));
        let (a, b) = tokio::time::timeout(std::time::Duration::from_secs(15), async {
            tokio::join!(sync_a.auto_push_if_dirty(), sync_b.push(false))
        })
        .await?;
        let a = (
            &sync_a,
            &cfg_a,
            &db_a,
            before_a,
            "Somente no PC A",
            a.ok_or("expected an automatic push result")?,
        );
        let b = (&sync_b, &cfg_b, &db_b, before_b, "Somente no PC B", b?);
        let (
            (_, _, winner_db, _, winner_client, winner),
            (loser_sync, loser_cfg, loser_db, loser_before, loser_client, loser),
        ) = if a.5.action == CloudSyncActionKind::Pushed {
            (a, b)
        } else {
            (b, a)
        };
        assert_eq!(winner.action, CloudSyncActionKind::Pushed);
        assert_eq!(loser.action, CloudSyncActionKind::Conflict);
        assert_eq!(loser.status.state, CloudSyncStateKind::Conflict);
        assert!(!loser.status.syncing);
        assert!(!loser.database_reloaded);
        let loser_after = loser_cfg.cloud_sync_config()?;
        assert_eq!(loser_after.last_synced_etag, loser_before.last_synced_etag);
        assert_eq!(
            loser_after.last_synced_sha256,
            loser_before.last_synced_sha256
        );
        assert_eq!(loser_after.last_synced_at, loser_before.last_synced_at);

        let winner_sha = snapshot_db_bytes(winner_db)?.1;
        let remote = store
            .objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get("oficina-backups/oficina.oficina")
            .cloned()
            .ok_or("expected one committed snapshot")?;
        assert_eq!(sha256_hex(&remote.0), winner_sha);
        assert_eq!(loser.status.remote_etag.as_deref(), Some(remote.1.as_str()));

        {
            let conn = loser_db.conn()?;
            let clients = list_clients_db(&conn, None)?;
            assert!(clients.iter().any(|client| client.name == loser_client));
            assert!(!clients.iter().any(|client| client.name == winner_client));
        }
        // Still keep working locally, without an automatic retry on the next tick.
        create_test_client(loser_db, "Trabalho local depois do conflito")?;
        assert!(
            tokio::time::timeout(
                std::time::Duration::from_secs(5),
                loser_sync.auto_push_if_dirty()
            )
            .await?
            .is_none()
        );
        assert_eq!(loser_sync.status()?.state, CloudSyncStateKind::Conflict);

        server_handle.abort();
        Ok(())
    }

    #[tokio::test]
    async fn simultaneous_updates_preserve_the_winner_and_the_losing_local_database() -> TestResult
    {
        concurrent_pushes_commit_once(true).await
    }

    #[tokio::test]
    async fn simultaneous_first_uploads_cannot_replace_each_other() -> TestResult {
        concurrent_pushes_commit_once(false).await
    }

    #[tokio::test]
    async fn pull_rejects_corrupted_remote_file_without_touching_local_db() -> TestResult {
        let (endpoint, store, server_handle) = spawn_mock_s3().await?;

        // Seed corrupted bytes directly into mock S3
        store
            .objects
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(
                "oficina-backups/oficina.oficina".to_string(),
                (b"definitely not sqlite".to_vec(), "bad-etag".to_string()),
            );

        let dir = tempfile::tempdir()?;
        let (cfg, conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
        let db = DbState::new(conn);
        create_test_client(&db, "Cliente Seguro")?;

        let sync = CloudSyncState::new(db.clone(), cfg);
        sync.update_settings(make_sync_input(&endpoint))?;

        let Err(err) = sync.pull(true).await else {
            return Err("expected validation error for corrupted remote file".into());
        };
        assert_eq!(err.payload().code, "VALIDATION_ERROR");

        // Local DB is completely intact
        let conn = db.conn()?;
        let clients = list_clients_db(&conn, None)?;
        assert_eq!(clients.len(), 1);
        assert_eq!(clients[0].name, "Cliente Seguro");

        server_handle.abort();
        Ok(())
    }
}
