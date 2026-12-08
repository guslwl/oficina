use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const DEFAULT_MCP_PORT: u16 = 47821;
pub const MIN_MCP_PORT: u16 = 1024;
pub const MAX_MCP_PORT: u16 = 65535;

const fn default_mcp_port() -> u16 {
    DEFAULT_MCP_PORT
}

const fn default_mcp_read_only() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_mcp_port")]
    pub port: u16,
    #[serde(default = "default_mcp_read_only")]
    pub read_only: bool,
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_MCP_PORT,
            read_only: true,
        }
    }
}

impl McpConfig {
    #[must_use]
    pub fn endpoint_url(port: u16) -> String {
        format!("http://127.0.0.1:{port}/mcp")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMcpSettingsInput {
    pub enabled: bool,
    pub port: u16,
    pub read_only: bool,
}

impl UpdateMcpSettingsInput {
    pub fn validate(self) -> AppResult<McpConfig> {
        if self.port < MIN_MCP_PORT {
            return Err(AppError::validation(
                "port",
                "A porta do servidor MCP deve estar entre 1024 e 65535.",
            ));
        }
        Ok(McpConfig {
            enabled: self.enabled,
            port: self.port,
            read_only: self.read_only,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub enabled: bool,
    pub port: u16,
    pub read_only: bool,
    pub running: bool,
    pub url: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DataChangedEvent {
    pub entity: String,
    pub action: String,
    pub entity_id: Option<i64>,
    pub source: String,
}
