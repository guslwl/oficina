use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::normalize_optional_text;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Vehicle {
    pub id: i64,
    pub client_id: i64,
    pub plate: String,
    pub brand: String,
    pub model: String,
    pub year: Option<i32>,
    pub color: Option<String>,
    pub mileage: Option<i64>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VehicleWithClient {
    #[serde(flatten)]
    pub vehicle: Vehicle,
    pub client_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VehicleInput {
    pub client_id: i64,
    pub plate: String,
    pub brand: String,
    pub model: String,
    pub year: Option<i32>,
    pub color: Option<String>,
    pub mileage: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedVehicleInput {
    pub client_id: i64,
    pub plate: String,
    pub brand: String,
    pub model: String,
    pub year: Option<i32>,
    pub color: Option<String>,
    pub mileage: Option<i64>,
    pub notes: Option<String>,
}

pub fn normalize_plate(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.is_ascii() {
        return Err(AppError::validation(
            "plate",
            "Placa inválida. Informe no padrão antigo (ABC1234) ou Mercosul (ABC1D23).",
        ));
    }

    let compact = match trimmed.len() {
        7 => {
            if trimmed.contains('-') {
                return Err(AppError::validation(
                    "plate",
                    "Placa inválida. Informe no padrão antigo (ABC1234) ou Mercosul (ABC1D23).",
                ));
            }
            trimmed.to_ascii_uppercase()
        }
        8 => {
            let bytes = trimmed.as_bytes();
            if bytes[3] != b'-' {
                return Err(AppError::validation(
                    "plate",
                    "Placa inválida. Use apenas um hífen opcional após as 3 letras (ex.: ABC-1234).",
                ));
            }
            let mut normalized = String::with_capacity(7);
            normalized.push_str(&trimmed[..3]);
            normalized.push_str(&trimmed[4..]);
            normalized.to_ascii_uppercase()
        }
        _ => {
            return Err(AppError::validation(
                "plate",
                "Placa inválida. Informe no padrão antigo (ABC1234) ou Mercosul (ABC1D23).",
            ));
        }
    };

    let bytes = compact.as_bytes();
    if bytes.len() != 7 {
        return Err(AppError::validation(
            "plate",
            "Placa inválida. Informe no padrão antigo (ABC1234) ou Mercosul (ABC1D23).",
        ));
    }

    let prefix_letters = bytes[0..3].iter().all(u8::is_ascii_uppercase);
    let is_legacy = prefix_letters && bytes[3..7].iter().all(u8::is_ascii_digit);
    let is_mercosul = prefix_letters
        && bytes[3].is_ascii_digit()
        && bytes[4].is_ascii_uppercase()
        && bytes[5..7].iter().all(u8::is_ascii_digit);

    if is_legacy || is_mercosul {
        Ok(compact)
    } else {
        Err(AppError::validation(
            "plate",
            "Placa inválida. Informe no padrão antigo (LLLNNNN) ou Mercosul (LLLNLNN).",
        ))
    }
}

pub fn validate_plate(raw: &str) -> AppResult<String> {
    normalize_plate(raw)
}

impl VehicleInput {
    pub fn validate_and_normalize(self) -> AppResult<ValidatedVehicleInput> {
        let plate = normalize_plate(&self.plate)?;
        let brand = self.brand.trim().to_string();
        if brand.is_empty() {
            return Err(AppError::validation(
                "brand",
                "A marca do veículo é obrigatória.",
            ));
        }

        let model = self.model.trim().to_string();
        if model.is_empty() {
            return Err(AppError::validation(
                "model",
                "O modelo do veículo é obrigatório.",
            ));
        }

        if let Some(year) = self.year
            && !(1900..=2100).contains(&year)
        {
            return Err(AppError::validation(
                "year",
                "O ano do veículo deve estar entre 1900 e 2100.",
            ));
        }

        if let Some(mileage) = self.mileage
            && mileage < 0
        {
            return Err(AppError::validation(
                "mileage",
                "A quilometragem não pode ser negativa.",
            ));
        }

        Ok(ValidatedVehicleInput {
            client_id: self.client_id,
            plate,
            brand,
            model,
            year: self.year,
            color: normalize_optional_text(self.color),
            mileage: self.mileage,
            notes: normalize_optional_text(self.notes),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes_legacy_and_mercosul_plates() -> AppResult<()> {
        assert_eq!(validate_plate("ABC1234")?, "ABC1234");
        assert_eq!(validate_plate("abc1234")?, "ABC1234");
        assert_eq!(validate_plate("ABC-1234")?, "ABC1234");
        assert_eq!(validate_plate("  abc-1234  ")?, "ABC1234");

        assert_eq!(validate_plate("ABC1D23")?, "ABC1D23");
        assert_eq!(validate_plate("abc-1d23")?, "ABC1D23");
        assert_eq!(validate_plate("BRA2E19")?, "BRA2E19");
        Ok(())
    }

    #[test]
    fn rejects_invalid_plate_formats() {
        let invalid_cases = [
            "",
            "   ",
            "AB1234",
            "ABCD123",
            "ABC12D3",
            "ABC--1234",
            "ABC--123",
            "A-BC1234",
            "ABC 1234",
            "1234567",
            "ABC12345",
            "ÁBC1234",
            "ABC1D2A",
        ];

        for raw in invalid_cases {
            let err = validate_plate(raw);
            assert!(err.is_err(), "expected plate '{raw}' to be rejected");
            if let Err(app_err) = err {
                assert_eq!(app_err.payload().code, "VALIDATION_ERROR");
                assert_eq!(app_err.payload().field.as_deref(), Some("plate"));
            }
        }
    }
}
