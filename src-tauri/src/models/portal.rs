use serde::{Deserialize, Serialize};

use crate::models::service_order::ServiceOrderListItem;

pub const DEFAULT_PORTAL_PORT: u16 = 47822;
pub const MIN_PORTAL_PORT: u16 = 1024;
pub const MAX_PORTAL_PORT: u16 = 65535;
pub const MIN_PORTAL_PASSWORD_LEN: usize = 4;
pub const MAX_PORTAL_PASSWORD_LEN: usize = 128;

const fn default_portal_port() -> u16 {
    DEFAULT_PORTAL_PORT
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortalConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_portal_port")]
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_password_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_password_salt: Option<String>,
}

impl Default for PortalConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_PORTAL_PORT,
            access_password_hash: None,
            access_password_salt: None,
        }
    }
}

impl PortalConfig {
    #[must_use]
    pub fn has_password(&self) -> bool {
        self.access_password_hash
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
            && self
                .access_password_salt
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
    }

    #[must_use]
    pub fn local_url(port: u16) -> String {
        format!("http://127.0.0.1:{port}")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePortalSettingsInput {
    pub enabled: bool,
    pub port: u16,
    #[serde(default)]
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortalServerStatus {
    pub enabled: bool,
    pub port: u16,
    pub running: bool,
    pub url: String,
    pub has_password: bool,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortalServiceOrderListResponse {
    pub items: Vec<ServiceOrderListItem>,
    pub total: usize,
    pub page: u32,
    pub limit: u32,
    pub total_pages: u32,
    pub has_next_page: bool,
    pub has_prev_page: bool,
}
