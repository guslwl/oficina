use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::normalize_optional_text;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopSettings {
    pub id: i64,
    pub legal_name: String,
    pub trade_name: Option<String>,
    pub cnpj: String,
    pub address: String,
    pub phone: String,
    pub email: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateWorkshopSettingsInput {
    pub legal_name: String,
    pub trade_name: Option<String>,
    pub cnpj: String,
    pub address: String,
    pub phone: String,
    pub email: Option<String>,
}

impl UpdateWorkshopSettingsInput {
    pub fn validate_and_normalize(self) -> AppResult<Self> {
        let legal_name = self.legal_name.trim().to_string();
        if legal_name.is_empty() {
            return Err(AppError::validation(
                "legalName",
                "A Razão Social é obrigatória.",
            ));
        }

        Ok(Self {
            legal_name,
            trade_name: normalize_optional_text(self.trade_name),
            cnpj: self.cnpj.trim().to_string(),
            address: self.address.trim().to_string(),
            phone: self.phone.trim().to_string(),
            email: normalize_optional_text(self.email),
        })
    }
}
