use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentDatabaseEntry {
    pub path: String,
    pub file_name: String,
    pub directory: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStatus {
    pub active_path: String,
    pub file_name: String,
    pub directory: String,
    pub default_path: String,
    pub is_default: bool,
    pub recent_databases: Vec<RecentDatabaseEntry>,
    pub startup_warning: Option<String>,
}
