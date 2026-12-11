use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::models::normalize_optional_text;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ServiceOrderStatus {
    Open,
    InProgress,
    WaitingParts,
    Completed,
    Canceled,
}

impl ServiceOrderStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::InProgress => "in_progress",
            Self::WaitingParts => "waiting_parts",
            Self::Completed => "completed",
            Self::Canceled => "canceled",
        }
    }
}

impl FromStr for ServiceOrderStatus {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "open" => Ok(Self::Open),
            "in_progress" => Ok(Self::InProgress),
            "waiting_parts" => Ok(Self::WaitingParts),
            "completed" => Ok(Self::Completed),
            "canceled" => Ok(Self::Canceled),
            _ => Err(AppError::validation(
                "status",
                format!("Status de ordem de serviço inválido: {s}"),
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ServiceOrderItemKind {
    Service,
    Part,
}

impl ServiceOrderItemKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Service => "service",
            Self::Part => "part",
        }
    }
}

impl FromStr for ServiceOrderItemKind {
    type Err = AppError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "service" => Ok(Self::Service),
            "part" => Ok(Self::Part),
            _ => Err(AppError::validation(
                "kind",
                format!("Tipo de item inválido: {s}"),
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ServiceSide {
    Right,
    Left,
    Both,
}

impl ServiceSide {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Right => "right",
            Self::Left => "left",
            Self::Both => "both",
        }
    }
}

impl FromStr for ServiceSide {
    type Err = AppError;

    fn from_str(value: &str) -> AppResult<Self> {
        match value {
            "right" => Ok(Self::Right),
            "left" => Ok(Self::Left),
            "both" => Ok(Self::Both),
            _ => Err(AppError::validation("side", "Lado do serviço inválido.")),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ServicePosition {
    Front,
    Rear,
}

impl ServicePosition {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Front => "front",
            Self::Rear => "rear",
        }
    }
}

impl FromStr for ServicePosition {
    type Err = AppError;

    fn from_str(value: &str) -> AppResult<Self> {
        match value {
            "front" => Ok(Self::Front),
            "rear" => Ok(Self::Rear),
            _ => Err(AppError::validation(
                "position",
                "Posição do serviço inválida.",
            )),
        }
    }
}

#[derive(
    Debug, Default, Clone, Copy, Serialize, Deserialize, schemars::JsonSchema, PartialEq, Eq,
)]
#[serde(default, rename_all = "camelCase")]
pub struct ServiceOrderItemDetails {
    /// Lado opcional do serviço: right (direito), left (esquerdo) ou both (ambos).
    pub side: Option<ServiceSide>,
    /// Posição opcional do serviço: front (dianteiro) ou rear (traseiro).
    pub position: Option<ServicePosition>,
    /// Peça fornecida pelo cliente. Pode ser usada junto com isUsed.
    pub customer_supplied: bool,
    /// Peça usada. Pode ser usada junto com customerSupplied.
    pub is_used: bool,
}

impl ServiceOrderItemDetails {
    fn validate_for(self, kind: ServiceOrderItemKind) -> AppResult<()> {
        let invalid_field = match kind {
            ServiceOrderItemKind::Part if self.side.is_some() => Some(("side", "serviços")),
            ServiceOrderItemKind::Part if self.position.is_some() => Some(("position", "serviços")),
            ServiceOrderItemKind::Service if self.customer_supplied => {
                Some(("customerSupplied", "peças"))
            }
            ServiceOrderItemKind::Service if self.is_used => Some(("isUsed", "peças")),
            _ => None,
        };
        if let Some((field, item_kind)) = invalid_field {
            return Err(AppError::validation(
                field,
                format!("O campo {field} só se aplica a {item_kind}."),
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrder {
    pub id: i64,
    pub vehicle_id: i64,
    pub status: ServiceOrderStatus,
    pub description: String,
    pub diagnosis: Option<String>,
    pub discount_cents: i64,
    pub footer_notes: Option<String>,
    pub opened_at: String,
    pub due_at: Option<String>,
    pub completed_at: Option<String>,
    pub updated_at: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrderItem {
    pub id: i64,
    pub service_order_id: i64,
    #[serde(default)]
    pub parent_item_id: Option<i64>,
    pub kind: ServiceOrderItemKind,
    pub description: String,
    pub quantity: i64,
    pub unit_price_cents: i64,
    pub discount_cents: i64,
    #[serde(flatten)]
    pub details: ServiceOrderItemDetails,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrderItemInput {
    pub kind: ServiceOrderItemKind,
    pub description: String,
    pub quantity: i64,
    pub unit_price_cents: i64,
    pub discount_cents: Option<i64>,
    #[serde(default)]
    pub parent_item_id: Option<i64>,
    #[serde(default)]
    pub parent_item_index: Option<usize>,
    #[serde(flatten)]
    pub details: ServiceOrderItemDetails,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedServiceOrderItemInput {
    pub kind: ServiceOrderItemKind,
    pub description: String,
    pub quantity: i64,
    pub unit_price_cents: i64,
    pub discount_cents: i64,
    pub parent_item_id: Option<i64>,
    pub parent_item_index: Option<usize>,
    pub details: ServiceOrderItemDetails,
}

impl ServiceOrderItemInput {
    pub fn validate_and_normalize(self) -> AppResult<ValidatedServiceOrderItemInput> {
        self.details.validate_for(self.kind)?;
        if self.kind == ServiceOrderItemKind::Service
            && (self.parent_item_id.is_some() || self.parent_item_index.is_some())
        {
            return Err(AppError::validation(
                "parentItemId",
                "Um serviço não pode ser vinculado a outro item.",
            ));
        }

        if self.parent_item_id.is_some() && self.parent_item_index.is_some() {
            return Err(AppError::validation(
                "parentItemId",
                "Informe apenas parentItemId ou parentItemIndex.",
            ));
        }

        let description = self.description.trim().to_string();
        if description.is_empty() {
            return Err(AppError::validation(
                "description",
                "A descrição do item é obrigatória.",
            ));
        }

        if self.quantity <= 0 {
            return Err(AppError::validation(
                "quantity",
                "A quantidade do item deve ser maior que zero.",
            ));
        }

        if self.unit_price_cents < 0 {
            return Err(AppError::validation(
                "unitPriceCents",
                "O valor unitário do item não pode ser negativo.",
            ));
        }

        let discount_cents = self.discount_cents.unwrap_or(0);
        if discount_cents < 0 {
            return Err(AppError::validation(
                "discountCents",
                "O desconto do item não pode ser negativo.",
            ));
        }

        let line_gross = self
            .quantity
            .checked_mul(self.unit_price_cents)
            .ok_or_else(|| {
                AppError::validation(
                    "unitPriceCents",
                    "O valor bruto do item excede o limite suportado.",
                )
            })?;

        if discount_cents > line_gross {
            return Err(AppError::validation(
                "discountCents",
                "O desconto do item não pode ser maior que o valor bruto do item.",
            ));
        }

        Ok(ValidatedServiceOrderItemInput {
            kind: self.kind,
            description,
            quantity: self.quantity,
            unit_price_cents: self.unit_price_cents,
            discount_cents,
            parent_item_id: self.parent_item_id,
            parent_item_index: self.parent_item_index,
            details: self.details,
        })
    }
}

fn validate_indexed_items(items: &[ValidatedServiceOrderItemInput]) -> AppResult<()> {
    for (idx, item) in items.iter().enumerate() {
        if let Some(parent_idx) = item.parent_item_index
            && (item.kind != ServiceOrderItemKind::Part
                || parent_idx >= idx
                || items[parent_idx].kind != ServiceOrderItemKind::Service)
        {
            return Err(AppError::validation(
                "parentItemIndex",
                "O serviço vinculado à peça é inválido.",
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrderTotals {
    pub gross_items_cents: i64,
    pub items_discount_cents: i64,
    pub items_subtotal_cents: i64,
    pub order_discount_cents: i64,
    pub total_cents: i64,
    pub services_total_cents: i64,
    pub parts_total_cents: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ServiceHistoryVehicleMatch {
    SameVehicle,
    SameModel,
    SameBrand,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceHistoryPartSuggestion {
    pub description: String,
    pub quantity: i64,
    pub unit_price_cents: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceHistorySuggestion {
    pub service_item_id: i64,
    pub service_order_id: i64,
    pub opened_at: String,
    pub vehicle_id: i64,
    pub vehicle_plate: String,
    pub vehicle_brand: String,
    pub vehicle_model: String,
    pub vehicle_year: Option<i64>,
    pub description: String,
    pub labor_price_cents: i64,
    pub parts: Vec<ServiceHistoryPartSuggestion>,
    pub vehicle_match: ServiceHistoryVehicleMatch,
    pub usage_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrderListItem {
    pub id: i64,
    pub vehicle_id: i64,
    pub vehicle_plate: String,
    pub vehicle_brand: String,
    pub vehicle_model: String,
    pub client_id: i64,
    pub client_name: String,
    pub status: ServiceOrderStatus,
    pub description: String,
    pub discount_cents: i64,
    pub total_cents: i64,
    pub opened_at: String,
    pub due_at: Option<String>,
    pub completed_at: Option<String>,
    pub updated_at: String,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOrderDetail {
    pub order: ServiceOrder,
    pub vehicle: crate::models::vehicle::Vehicle,
    pub client: crate::models::client::Client,
    pub items: Vec<ServiceOrderItem>,
    pub totals: ServiceOrderTotals,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreateServiceOrderInput {
    pub vehicle_id: i64,
    pub description: String,
    pub diagnosis: Option<String>,
    pub discount_cents: Option<i64>,
    pub footer_notes: Option<String>,
    pub due_at: Option<String>,
    pub items: Vec<ServiceOrderItemInput>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedCreateServiceOrderInput {
    pub vehicle_id: i64,
    pub description: String,
    pub diagnosis: Option<String>,
    pub discount_cents: i64,
    pub footer_notes: Option<String>,
    pub due_at: Option<String>,
    pub items: Vec<ValidatedServiceOrderItemInput>,
}

impl CreateServiceOrderInput {
    pub fn validate_and_normalize(self) -> AppResult<ValidatedCreateServiceOrderInput> {
        let description = self.description.trim().to_string();
        if description.is_empty() {
            return Err(AppError::validation(
                "description",
                "A descrição da ordem de serviço é obrigatória.",
            ));
        }

        let discount_cents = self.discount_cents.unwrap_or(0);
        if discount_cents < 0 {
            return Err(AppError::validation(
                "discountCents",
                "O desconto da ordem de serviço não pode ser negativo.",
            ));
        }

        let mut items = Vec::with_capacity(self.items.len());
        for item in self.items {
            items.push(item.validate_and_normalize()?);
        }
        validate_indexed_items(&items)?;

        Ok(ValidatedCreateServiceOrderInput {
            vehicle_id: self.vehicle_id,
            description,
            diagnosis: normalize_optional_text(self.diagnosis),
            discount_cents,
            footer_notes: normalize_optional_text(self.footer_notes),
            due_at: normalize_optional_text(self.due_at),
            items,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateServiceOrderInput {
    pub vehicle_id: Option<i64>,
    pub status: ServiceOrderStatus,
    pub description: String,
    pub diagnosis: Option<String>,
    pub discount_cents: i64,
    pub footer_notes: Option<String>,
    pub due_at: Option<String>,
    #[serde(default)]
    pub items: Option<Vec<ServiceOrderItemInput>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedUpdateServiceOrderInput {
    pub vehicle_id: Option<i64>,
    pub status: ServiceOrderStatus,
    pub description: String,
    pub diagnosis: Option<String>,
    pub discount_cents: i64,
    pub footer_notes: Option<String>,
    pub due_at: Option<String>,
    pub items: Option<Vec<ValidatedServiceOrderItemInput>>,
}

impl UpdateServiceOrderInput {
    pub fn validate_and_normalize(self) -> AppResult<ValidatedUpdateServiceOrderInput> {
        let description = self.description.trim().to_string();
        if description.is_empty() {
            return Err(AppError::validation(
                "description",
                "A descrição da ordem de serviço é obrigatória.",
            ));
        }

        if self.discount_cents < 0 {
            return Err(AppError::validation(
                "discountCents",
                "O desconto da ordem de serviço não pode ser negativo.",
            ));
        }

        let items = match self.items {
            Some(raw_items) => {
                let mut validated_items = Vec::with_capacity(raw_items.len());
                for item in raw_items {
                    validated_items.push(item.validate_and_normalize()?);
                }
                validate_indexed_items(&validated_items)?;
                Some(validated_items)
            }
            None => None,
        };

        Ok(ValidatedUpdateServiceOrderInput {
            vehicle_id: self.vehicle_id,
            status: self.status,
            description,
            diagnosis: normalize_optional_text(self.diagnosis),
            discount_cents: self.discount_cents,
            footer_notes: normalize_optional_text(self.footer_notes),
            due_at: normalize_optional_text(self.due_at),
            items,
        })
    }
}

pub fn compute_service_order_totals(
    items: &[ServiceOrderItem],
    order_discount_cents: i64,
) -> AppResult<ServiceOrderTotals> {
    if order_discount_cents < 0 {
        return Err(AppError::validation(
            "discountCents",
            "O desconto da ordem de serviço não pode ser negativo.",
        ));
    }

    let mut gross_items_cents: i64 = 0;
    let mut items_discount_cents: i64 = 0;
    let mut services_total_cents: i64 = 0;
    let mut parts_total_cents: i64 = 0;

    for item in items {
        if item.quantity <= 0 {
            return Err(AppError::validation(
                "quantity",
                "A quantidade do item deve ser maior que zero.",
            ));
        }
        if item.unit_price_cents < 0 {
            return Err(AppError::validation(
                "unitPriceCents",
                "O valor unitário do item não pode ser negativo.",
            ));
        }
        if item.discount_cents < 0 {
            return Err(AppError::validation(
                "discountCents",
                "O desconto do item não pode ser negativo.",
            ));
        }

        let line_gross = item
            .quantity
            .checked_mul(item.unit_price_cents)
            .ok_or_else(|| {
                AppError::validation(
                    "unitPriceCents",
                    "O cálculo do valor bruto do item excedeu o limite.",
                )
            })?;

        if item.discount_cents > line_gross {
            return Err(AppError::validation(
                "discountCents",
                "O desconto do item não pode exceder o valor bruto do item.",
            ));
        }

        let line_net = line_gross.checked_sub(item.discount_cents).ok_or_else(|| {
            AppError::validation("discountCents", "Erro ao calcular o valor líquido do item.")
        })?;

        gross_items_cents = gross_items_cents.checked_add(line_gross).ok_or_else(|| {
            AppError::validation("totalCents", "O total bruto dos itens excedeu o limite.")
        })?;

        items_discount_cents = items_discount_cents
            .checked_add(item.discount_cents)
            .ok_or_else(|| {
                AppError::validation(
                    "discountCents",
                    "O total de descontos dos itens excedeu o limite.",
                )
            })?;

        match item.kind {
            ServiceOrderItemKind::Service => {
                services_total_cents =
                    services_total_cents.checked_add(line_net).ok_or_else(|| {
                        AppError::validation("totalCents", "O total de serviços excedeu o limite.")
                    })?;
            }
            ServiceOrderItemKind::Part => {
                parts_total_cents = parts_total_cents.checked_add(line_net).ok_or_else(|| {
                    AppError::validation("totalCents", "O total de peças excedeu o limite.")
                })?;
            }
        }
    }

    let items_subtotal_cents = gross_items_cents
        .checked_sub(items_discount_cents)
        .ok_or_else(|| {
            AppError::validation(
                "totalCents",
                "Erro ao calcular o subtotal líquido dos itens.",
            )
        })?;

    let total_cents = items_subtotal_cents
        .saturating_sub(order_discount_cents)
        .max(0);

    Ok(ServiceOrderTotals {
        gross_items_cents,
        items_discount_cents,
        items_subtotal_cents,
        order_discount_cents,
        total_cents,
        services_total_cents,
        parts_total_cents,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_item(
        id: i64,
        kind: ServiceOrderItemKind,
        quantity: i64,
        unit_price_cents: i64,
        discount_cents: i64,
    ) -> ServiceOrderItem {
        ServiceOrderItem {
            id,
            service_order_id: 1,
            parent_item_id: None,
            kind,
            description: "Item".to_string(),
            quantity,
            unit_price_cents,
            discount_cents,
            details: ServiceOrderItemDetails::default(),
        }
    }

    #[test]
    fn computes_integer_cents_totals_accurately() -> AppResult<()> {
        let items = vec![
            sample_item(1, ServiceOrderItemKind::Service, 2, 15_000, 2_500), // 30000 - 2500 = 27500
            sample_item(2, ServiceOrderItemKind::Part, 4, 3_500, 1_000),     // 14000 - 1000 = 13000
        ];

        let totals = compute_service_order_totals(&items, 1_500)?;
        assert_eq!(totals.gross_items_cents, 44_000);
        assert_eq!(totals.items_discount_cents, 3_500);
        assert_eq!(totals.items_subtotal_cents, 40_500);
        assert_eq!(totals.order_discount_cents, 1_500);
        assert_eq!(totals.total_cents, 39_000);
        assert_eq!(totals.services_total_cents, 27_500);
        assert_eq!(totals.parts_total_cents, 13_000);
        Ok(())
    }

    #[test]
    fn total_cents_clamps_to_zero_when_order_discount_exceeds_subtotal() -> AppResult<()> {
        let items = vec![sample_item(1, ServiceOrderItemKind::Service, 1, 5_000, 0)];
        let totals = compute_service_order_totals(&items, 10_000)?;
        assert_eq!(totals.items_subtotal_cents, 5_000);
        assert_eq!(totals.total_cents, 0);
        Ok(())
    }

    #[test]
    fn rejects_overflow_in_line_gross_and_accumulation() {
        let overflow_mul = vec![sample_item(1, ServiceOrderItemKind::Part, i64::MAX, 2, 0)];
        let err = compute_service_order_totals(&overflow_mul, 0);
        assert!(err.is_err());
        if let Err(app_err) = err {
            assert_eq!(app_err.payload().code, "VALIDATION_ERROR");
            assert_eq!(app_err.payload().field.as_deref(), Some("unitPriceCents"));
        }

        let overflow_add = vec![
            sample_item(1, ServiceOrderItemKind::Service, 1, i64::MAX, 0),
            sample_item(2, ServiceOrderItemKind::Part, 1, 1, 0),
        ];
        let err_add = compute_service_order_totals(&overflow_add, 0);
        assert!(err_add.is_err());
        if let Err(app_err) = err_add {
            assert_eq!(app_err.payload().code, "VALIDATION_ERROR");
            assert_eq!(app_err.payload().field.as_deref(), Some("totalCents"));
        }
    }

    #[test]
    fn rejects_negative_values_and_excess_item_discount() {
        let neg_qty = ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Service,
            description: "Mão de obra".to_string(),
            quantity: 0,
            unit_price_cents: 1_000,
            discount_cents: None,
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        };
        assert!(neg_qty.validate_and_normalize().is_err());

        let neg_price = ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Service,
            description: "Mão de obra".to_string(),
            quantity: 1,
            unit_price_cents: -1,
            discount_cents: None,
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        };
        assert!(neg_price.validate_and_normalize().is_err());

        let excess_discount = ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Part,
            description: "Filtro".to_string(),
            quantity: 2,
            unit_price_cents: 1_000,
            discount_cents: Some(2_001),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        };
        assert!(excess_discount.validate_and_normalize().is_err());
    }
}
