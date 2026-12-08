use serde::Serialize;
use thiserror::Error;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum AppError {
    #[error("{message}")]
    Validation {
        message: String,
        field: Option<String>,
    },
    #[error("{0}")]
    NotFound(String),
    #[error("{message}")]
    Conflict {
        message: String,
        field: Option<String>,
    },
    #[error("{0}")]
    Database(String),
    #[error("{message}")]
    External { code: String, message: String },
    #[error("{0}")]
    Internal(String),
}

impl AppError {
    #[must_use]
    pub fn validation(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Validation {
            message: message.into(),
            field: Some(field.into()),
        }
    }

    #[must_use]
    pub fn validation_general(message: impl Into<String>) -> Self {
        Self::Validation {
            message: message.into(),
            field: None,
        }
    }

    #[must_use]
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::NotFound(message.into())
    }

    #[must_use]
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::Conflict {
            message: message.into(),
            field: None,
        }
    }

    #[must_use]
    pub fn conflict_field(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Conflict {
            message: message.into(),
            field: Some(field.into()),
        }
    }

    #[must_use]
    pub fn database(message: impl Into<String>) -> Self {
        Self::Database(message.into())
    }

    #[must_use]
    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(message.into())
    }

    #[must_use]
    pub fn external(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::External {
            code: code.into(),
            message: message.into(),
        }
    }

    #[must_use]
    pub fn payload(&self) -> ErrorPayload {
        match self {
            Self::Validation { message, field } => ErrorPayload {
                code: "VALIDATION_ERROR".to_string(),
                message: message.clone(),
                field: field.clone(),
            },
            Self::NotFound(message) => ErrorPayload {
                code: "NOT_FOUND".to_string(),
                message: message.clone(),
                field: None,
            },
            Self::Conflict { message, field } => ErrorPayload {
                code: "CONFLICT".to_string(),
                message: message.clone(),
                field: field.clone(),
            },
            Self::Database(message) => ErrorPayload {
                code: "DATABASE_ERROR".to_string(),
                message: message.clone(),
                field: None,
            },
            Self::External { code, message } => ErrorPayload {
                code: code.clone(),
                message: message.clone(),
                field: None,
            },
            Self::Internal(message) => ErrorPayload {
                code: "INTERNAL_ERROR".to_string(),
                message: message.clone(),
                field: None,
            },
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        self.payload().serialize(serializer)
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        match err {
            rusqlite::Error::QueryReturnedNoRows => Self::not_found("Registro não encontrado."),
            rusqlite::Error::SqliteFailure(sqlite_err, msg) => {
                if sqlite_err.code == rusqlite::ErrorCode::ConstraintViolation {
                    if msg.as_deref().is_some_and(|m| m.contains("vehicles.plate")) {
                        return Self::conflict_field(
                            "plate",
                            "Já existe um veículo cadastrado com esta placa (inclusive em registros arquivados).",
                        );
                    }
                    return Self::conflict(
                        "Operação violou uma restrição de integridade dos dados.",
                    );
                }
                Self::database(format!(
                    "Erro ao acessar o banco de dados: {}",
                    msg.unwrap_or_else(|| sqlite_err.to_string())
                ))
            }
            other => Self::database(format!("Erro ao acessar o banco de dados: {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_validation_error_with_field() -> AppResult<()> {
        let err = AppError::validation("plate", "Placa inválida");
        let json = serde_json::to_value(&err).map_err(|e| AppError::internal(e.to_string()))?;
        assert_eq!(json["code"], "VALIDATION_ERROR");
        assert_eq!(json["message"], "Placa inválida");
        assert_eq!(json["field"], "plate");
        Ok(())
    }

    #[test]
    fn serializes_not_found_without_field() -> AppResult<()> {
        let err = AppError::not_found("Cliente não encontrado");
        let json = serde_json::to_value(&err).map_err(|e| AppError::internal(e.to_string()))?;
        assert_eq!(json["code"], "NOT_FOUND");
        assert_eq!(json["message"], "Cliente não encontrado");
        assert!(json.get("field").is_none());
        Ok(())
    }

    #[test]
    fn maps_vehicles_plate_constraint_to_conflict() {
        let sqlite_err = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE),
            Some("UNIQUE constraint failed: vehicles.plate".to_string()),
        );
        let app_err = AppError::from(sqlite_err);
        let payload = app_err.payload();
        assert_eq!(payload.code, "CONFLICT");
        assert_eq!(payload.field.as_deref(), Some("plate"));
    }

    #[test]
    fn serializes_external_error_preserving_code() -> AppResult<()> {
        let err = AppError::external("INSUFFICIENT_BALANCE", "Saldo insuficiente na integração.");
        let json = serde_json::to_value(&err).map_err(|e| AppError::internal(e.to_string()))?;
        assert_eq!(json["code"], "INSUFFICIENT_BALANCE");
        assert_eq!(json["message"], "Saldo insuficiente na integração.");
        assert!(json.get("field").is_none());
        Ok(())
    }
}
