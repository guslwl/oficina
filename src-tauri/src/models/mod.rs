pub mod client;
pub mod cloud_sync;
pub mod dashboard;
pub mod database;
pub mod mcp;
pub mod portal;
pub mod service_order;
pub mod settings;
pub mod vehicle;

#[must_use]
pub fn normalize_optional_text(value: Option<String>) -> Option<String> {
    value.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}
