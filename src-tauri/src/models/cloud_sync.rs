use serde::{Deserialize, Serialize};

pub const DEFAULT_CLOUD_SYNC_REGION: &str = "auto";
pub const DEFAULT_CLOUD_SYNC_OBJECT_KEY: &str = "oficina.oficina";

fn default_region() -> String {
    DEFAULT_CLOUD_SYNC_REGION.to_string()
}

fn default_object_key() -> String {
    DEFAULT_CLOUD_SYNC_OBJECT_KEY.to_string()
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub endpoint_url: String,
    #[serde(default = "default_region")]
    pub region: String,
    #[serde(default)]
    pub bucket: String,
    #[serde(default = "default_object_key")]
    pub object_key: String,
    #[serde(default)]
    pub access_key_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_access_key: Option<String>,
    #[serde(default = "default_true")]
    pub auto_pull_on_startup: bool,
    #[serde(default = "default_true")]
    pub auto_push_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_etag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_synced_db_path: Option<String>,
}

impl Default for CloudSyncConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            endpoint_url: String::new(),
            region: default_region(),
            bucket: String::new(),
            object_key: default_object_key(),
            access_key_id: String::new(),
            secret_access_key: None,
            auto_pull_on_startup: true,
            auto_push_enabled: true,
            last_synced_etag: None,
            last_synced_sha256: None,
            last_synced_at: None,
            last_synced_db_path: None,
        }
    }
}

impl CloudSyncConfig {
    #[must_use]
    pub fn has_secret_access_key(&self) -> bool {
        self.secret_access_key
            .as_deref()
            .is_some_and(|secret| !secret.trim().is_empty())
    }

    #[must_use]
    pub fn is_configured(&self) -> bool {
        !self.endpoint_url.trim().is_empty()
            && !self.bucket.trim().is_empty()
            && !self.object_key.trim().is_empty()
            && !self.access_key_id.trim().is_empty()
            && self.has_secret_access_key()
    }

    #[must_use]
    pub fn effective_region(&self) -> &str {
        let trimmed = self.region.trim();
        if trimmed.is_empty() {
            DEFAULT_CLOUD_SYNC_REGION
        } else {
            trimmed
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CloudSyncStateKind {
    Disabled,
    Unconfigured,
    UpToDate,
    LocalAhead,
    RemoteAhead,
    RemoteMissing,
    Conflict,
    Error,
}

#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncStatus {
    pub enabled: bool,
    pub configured: bool,
    pub endpoint_url: String,
    pub region: String,
    pub bucket: String,
    pub object_key: String,
    pub access_key_id: String,
    pub has_secret_access_key: bool,
    pub auto_pull_on_startup: bool,
    pub auto_push_enabled: bool,
    pub syncing: bool,
    pub state: CloudSyncStateKind,
    pub last_synced_at: Option<String>,
    pub last_synced_etag: Option<String>,
    pub remote_etag: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCloudSyncSettingsInput {
    pub enabled: bool,
    pub endpoint_url: String,
    pub region: String,
    pub bucket: String,
    pub object_key: String,
    pub access_key_id: String,
    #[serde(default)]
    pub secret_access_key: Option<String>,
    #[serde(default = "default_true")]
    pub auto_pull_on_startup: bool,
    #[serde(default = "default_true")]
    pub auto_push_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncTestResult {
    pub ok: bool,
    pub object_exists: bool,
    pub remote_etag: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CloudSyncActionKind {
    Pushed,
    Pulled,
    Noop,
    Conflict,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncActionResult {
    pub action: CloudSyncActionKind,
    pub message: String,
    pub database_reloaded: bool,
    pub backup_path: Option<String>,
    pub status: CloudSyncStatus,
}
