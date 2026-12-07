use rusqlite::Connection;
use tauri::State;

use crate::DbState;
use crate::commands::service_orders::fetch_list_items_with_query;
use crate::error::AppResult;
use crate::models::dashboard::DashboardSummary;

pub fn get_dashboard_summary_db(conn: &Connection) -> AppResult<DashboardSummary> {
    let (open_count, in_progress_count, waiting_parts_count, completed_count): (
        i64,
        i64,
        i64,
        i64,
    ) = conn.query_row(
        "SELECT
            COALESCE(SUM(CASE WHEN so.status = 'open' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN so.status = 'in_progress' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN so.status = 'waiting_parts' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN so.status = 'completed' THEN 1 ELSE 0 END), 0)
         FROM service_orders so
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         WHERE so.archived_at IS NULL AND v.archived_at IS NULL AND c.archived_at IS NULL",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;

    let active_clients_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM clients WHERE archived_at IS NULL",
        [],
        |row| row.get(0),
    )?;

    let active_vehicles_count: i64 = conn.query_row(
        "SELECT COUNT(*)
         FROM vehicles v
         JOIN clients c ON c.id = v.client_id
         WHERE v.archived_at IS NULL AND c.archived_at IS NULL",
        [],
        |row| row.get(0),
    )?;

    let recent_orders = fetch_list_items_with_query(conn, None, None, Some(5), false)?;

    Ok(DashboardSummary {
        open_count,
        in_progress_count,
        waiting_parts_count,
        completed_count,
        active_clients_count,
        active_vehicles_count,
        recent_orders,
    })
}

#[tauri::command]
pub fn get_dashboard_summary(state: State<'_, DbState>) -> AppResult<DashboardSummary> {
    let conn = state.conn()?;
    get_dashboard_summary_db(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::clients::create_client_db;
    use crate::commands::service_orders::{
        archive_service_order_db, create_service_order_db, update_service_order_status_db,
    };
    use crate::commands::vehicles::create_vehicle_db;
    use crate::db::open_in_memory_db;
    use crate::models::client::ClientInput;
    use crate::models::service_order::{CreateServiceOrderInput, ServiceOrderStatus};
    use crate::models::vehicle::VehicleInput;

    #[test]
    fn dashboard_summary_counts_active_entities_and_limits_recent_orders() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Luciana".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let vehicle = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "GHI1J23".to_string(),
                brand: "Fiat".to_string(),
                model: "Argo".to_string(),
                year: None,
                color: None,
                mileage: None,
                notes: None,
            },
        )?;

        for i in 1..=6 {
            let os = create_service_order_db(
                &mut conn,
                CreateServiceOrderInput {
                    vehicle_id: vehicle.id,
                    description: format!("OS {i}"),
                    diagnosis: None,
                    discount_cents: None,
                    footer_notes: None,
                    due_at: None,
                    items: vec![],
                },
            )?;
            if i == 2 {
                update_service_order_status_db(&conn, os.order.id, ServiceOrderStatus::InProgress)?;
            } else if i == 3 {
                update_service_order_status_db(&conn, os.order.id, ServiceOrderStatus::Completed)?;
            } else if i == 6 {
                archive_service_order_db(&conn, os.order.id)?;
            }
        }

        let summary = get_dashboard_summary_db(&conn)?;
        assert_eq!(summary.active_clients_count, 1);
        assert_eq!(summary.active_vehicles_count, 1);
        assert_eq!(summary.open_count, 3);
        assert_eq!(summary.in_progress_count, 1);
        assert_eq!(summary.waiting_parts_count, 0);
        assert_eq!(summary.completed_count, 1);
        assert_eq!(summary.recent_orders.len(), 5);

        Ok(())
    }
}
