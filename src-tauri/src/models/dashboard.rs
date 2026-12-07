use serde::{Deserialize, Serialize};

use crate::models::service_order::ServiceOrderListItem;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub open_count: i64,
    pub in_progress_count: i64,
    pub waiting_parts_count: i64,
    pub completed_count: i64,
    pub active_clients_count: i64,
    pub active_vehicles_count: i64,
    pub recent_orders: Vec<ServiceOrderListItem>,
}
