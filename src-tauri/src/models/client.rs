use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::normalize_optional_text;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub id: i64,
    pub name: String,
    pub phone: String,
    pub document: Option<String>,
    pub email: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClientInput {
    pub name: String,
    pub phone: Option<String>,
    pub document: Option<String>,
    pub email: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedClientInput {
    pub name: String,
    pub phone: String,
    pub document: Option<String>,
    pub email: Option<String>,
    pub notes: Option<String>,
}

impl ClientInput {
    pub fn validate_and_normalize(self) -> AppResult<ValidatedClientInput> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation(
                "name",
                "O nome do cliente é obrigatório.",
            ));
        }

        let phone = self.phone.map_or_default(|p| p.trim().to_string());

        Ok(ValidatedClientInput {
            name,
            phone,
            document: normalize_optional_text(self.document),
            email: normalize_optional_text(self.email),
            notes: normalize_optional_text(self.notes),
        })
    }
}
