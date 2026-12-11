use std::collections::HashMap;
use std::fmt::Write as _;
use std::str::FromStr;

use rusqlite::{Connection, OptionalExtension, Row, params};
use tauri::State;

use crate::DbState;
use crate::commands::clients::row_to_client;
use crate::commands::like_pattern;
use crate::commands::vehicles::row_to_vehicle;
use crate::error::{AppError, AppResult};
use crate::models::portal::PortalServiceOrderListResponse;
use crate::models::service_order::{
    CreateServiceOrderInput, ServiceHistoryPartSuggestion, ServiceHistorySuggestion,
    ServiceHistoryVehicleMatch, ServiceOrder, ServiceOrderDetail, ServiceOrderItem,
    ServiceOrderItemDetails, ServiceOrderItemInput, ServiceOrderItemKind, ServiceOrderListItem,
    ServiceOrderStatus, ServicePosition, ServiceSide, UpdateServiceOrderInput,
    ValidatedServiceOrderItemInput, compute_service_order_totals,
};

fn parse_status(raw: &str) -> rusqlite::Result<ServiceOrderStatus> {
    ServiceOrderStatus::from_str(raw).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(err))
    })
}

fn parse_item_kind(raw: &str) -> rusqlite::Result<ServiceOrderItemKind> {
    ServiceOrderItemKind::from_str(raw).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(err))
    })
}

fn read_optional_enum<T: FromStr<Err = AppError>>(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<T>> {
    row.get::<_, Option<String>>(column)?
        .map(|value| value.parse())
        .transpose()
        .map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(err),
            )
        })
}

fn row_to_service_order(row: &Row<'_>) -> rusqlite::Result<ServiceOrder> {
    let status_str: String = row.get(2)?;
    Ok(ServiceOrder {
        id: row.get(0)?,
        vehicle_id: row.get(1)?,
        status: parse_status(&status_str)?,
        description: row.get(3)?,
        diagnosis: row.get(4)?,
        discount_cents: row.get(5)?,
        footer_notes: row.get(6)?,
        opened_at: row.get(7)?,
        due_at: row.get(8)?,
        completed_at: row.get(9)?,
        updated_at: row.get(10)?,
        archived_at: row.get(11)?,
    })
}

fn row_to_service_order_item(row: &Row<'_>) -> rusqlite::Result<ServiceOrderItem> {
    let kind_str: String = row.get(3)?;
    Ok(ServiceOrderItem {
        id: row.get(0)?,
        service_order_id: row.get(1)?,
        parent_item_id: row.get(2)?,
        kind: parse_item_kind(&kind_str)?,
        description: row.get(4)?,
        quantity: row.get(5)?,
        unit_price_cents: row.get(6)?,
        discount_cents: row.get(7)?,
        details: ServiceOrderItemDetails {
            side: read_optional_enum(row, 8)?,
            position: read_optional_enum(row, 9)?,
            customer_supplied: row.get(10)?,
            is_used: row.get(11)?,
        },
    })
}

fn verify_active_vehicle_and_client(conn: &Connection, vehicle_id: i64) -> AppResult<()> {
    let valid: bool = conn.query_row(
        "SELECT EXISTS(
            SELECT 1
            FROM vehicles v
            JOIN clients c ON c.id = v.client_id
            WHERE v.id = ?1 AND v.archived_at IS NULL AND c.archived_at IS NULL
        )",
        [vehicle_id],
        |row| row.get(0),
    )?;
    if !valid {
        return Err(AppError::validation(
            "vehicleId",
            "Veículo ativo não encontrado para a ordem de serviço.",
        ));
    }
    Ok(())
}

fn fetch_items_for_order(conn: &Connection, order_id: i64) -> AppResult<Vec<ServiceOrderItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, service_order_id, parent_item_id, kind, description, quantity, unit_price_cents, discount_cents,
                side, position, customer_supplied, is_used
         FROM service_order_items
         WHERE service_order_id = ?1
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map([order_id], row_to_service_order_item)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

struct RawListRow {
    id: i64,
    vehicle_id: i64,
    vehicle_plate: String,
    vehicle_brand: String,
    vehicle_model: String,
    client_id: i64,
    client_name: String,
    status: ServiceOrderStatus,
    description: String,
    discount_cents: i64,
    opened_at: String,
    due_at: Option<String>,
    completed_at: Option<String>,
    updated_at: String,
    archived_at: Option<String>,
}

fn load_items_by_order(
    conn: &Connection,
    order_ids: &[i64],
) -> AppResult<HashMap<i64, Vec<ServiceOrderItem>>> {
    let placeholders = (1..=order_ids.len())
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ");
    let items_sql = format!(
        "SELECT id, service_order_id, parent_item_id, kind, description, quantity, unit_price_cents, discount_cents,
                side, position, customer_supplied, is_used
         FROM service_order_items
         WHERE service_order_id IN ({placeholders})
         ORDER BY id ASC"
    );
    let mut items_stmt = conn.prepare(&items_sql)?;
    let item_rows = items_stmt.query_map(
        rusqlite::params_from_iter(order_ids.iter()),
        row_to_service_order_item,
    )?;

    let mut items_by_order: HashMap<i64, Vec<ServiceOrderItem>> = HashMap::new();
    for item_res in item_rows {
        let item = item_res?;
        items_by_order
            .entry(item.service_order_id)
            .or_default()
            .push(item);
    }
    Ok(items_by_order)
}

fn append_service_order_search_filter(
    sql: &mut String,
    bound: &mut Vec<rusqlite::types::Value>,
    term: &str,
) {
    bound.push(like_pattern(term).into());
    let idx = bound.len();
    let compact_term: String = term
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .collect();
    let compact_plate_clause = if compact_term.is_empty() {
        String::new()
    } else {
        bound.push(like_pattern(&compact_term).into());
        let compact_idx = bound.len();
        format!(" OR REPLACE(REPLACE(v.plate, '-', ''), ' ', '') LIKE ?{compact_idx} ESCAPE '\\'")
    };
    let _ = write!(
        sql,
        " AND (
            v.plate LIKE ?{idx} ESCAPE '\\'{compact_plate_clause}
            OR v.brand LIKE ?{idx} ESCAPE '\\'
            OR v.model LIKE ?{idx} ESCAPE '\\'
            OR c.name LIKE ?{idx} ESCAPE '\\'
            OR so.description LIKE ?{idx} ESCAPE '\\'
            OR CAST(so.id AS TEXT) LIKE ?{idx} ESCAPE '\\'
        )"
    );
}

fn map_raw_list_row(row: &Row<'_>) -> rusqlite::Result<RawListRow> {
    let status_str: String = row.get(7)?;
    Ok(RawListRow {
        id: row.get(0)?,
        vehicle_id: row.get(1)?,
        vehicle_plate: row.get(2)?,
        vehicle_brand: row.get(3)?,
        vehicle_model: row.get(4)?,
        client_id: row.get(5)?,
        client_name: row.get(6)?,
        status: parse_status(&status_str)?,
        description: row.get(8)?,
        discount_cents: row.get(9)?,
        opened_at: row.get(10)?,
        due_at: row.get(11)?,
        completed_at: row.get(12)?,
        updated_at: row.get(13)?,
        archived_at: row.get(14)?,
    })
}

fn hydrate_list_items(
    conn: &Connection,
    raw_orders: Vec<RawListRow>,
) -> AppResult<Vec<ServiceOrderListItem>> {
    if raw_orders.is_empty() {
        return Ok(Vec::new());
    }

    let order_ids: Vec<i64> = raw_orders.iter().map(|o| o.id).collect();
    let items_by_order = load_items_by_order(conn, &order_ids)?;

    let mut result = Vec::with_capacity(raw_orders.len());
    for raw in raw_orders {
        let items = items_by_order.get(&raw.id).map_or(&[][..], Vec::as_slice);
        let totals = compute_service_order_totals(items, raw.discount_cents)?;
        result.push(ServiceOrderListItem {
            id: raw.id,
            vehicle_id: raw.vehicle_id,
            vehicle_plate: raw.vehicle_plate,
            vehicle_brand: raw.vehicle_brand,
            vehicle_model: raw.vehicle_model,
            client_id: raw.client_id,
            client_name: raw.client_name,
            status: raw.status,
            description: raw.description,
            discount_cents: raw.discount_cents,
            total_cents: totals.total_cents,
            opened_at: raw.opened_at,
            due_at: raw.due_at,
            completed_at: raw.completed_at,
            updated_at: raw.updated_at,
            archived_at: raw.archived_at,
        });
    }

    Ok(result)
}

pub(crate) fn fetch_list_items_with_query(
    conn: &Connection,
    status: Option<ServiceOrderStatus>,
    search: Option<String>,
    limit: Option<i64>,
    include_archived: bool,
) -> AppResult<Vec<ServiceOrderListItem>> {
    let trimmed_search = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let base_where = if include_archived {
        "WHERE 1 = 1"
    } else {
        "WHERE so.archived_at IS NULL AND v.archived_at IS NULL AND c.archived_at IS NULL"
    };

    let mut sql = format!(
        "SELECT so.id, so.vehicle_id, v.plate, v.brand, v.model,
                c.id, c.name, so.status, so.description, so.discount_cents,
                so.opened_at, so.due_at, so.completed_at, so.updated_at, so.archived_at
         FROM service_orders so
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         {base_where}"
    );

    let mut bound: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(st) = status {
        bound.push(st.as_str().to_string().into());
        let _ = write!(sql, " AND so.status = ?{}", bound.len());
    }
    if let Some(term) = trimmed_search {
        append_service_order_search_filter(&mut sql, &mut bound, &term);
    }

    sql.push_str(" ORDER BY (so.archived_at IS NOT NULL) ASC, so.updated_at DESC, so.id DESC");
    if let Some(lim) = limit {
        bound.push(lim.into());
        let _ = write!(sql, " LIMIT ?{}", bound.len());
    }

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(bound.iter()), map_raw_list_row)?;

    let mut raw_orders = Vec::new();
    for row in rows {
        raw_orders.push(row?);
    }

    hydrate_list_items(conn, raw_orders)
}

pub fn list_portal_service_orders_db(
    conn: &Connection,
    status: Option<ServiceOrderStatus>,
    search: Option<String>,
    page: u32,
    limit: u32,
    include_archived: bool,
) -> AppResult<PortalServiceOrderListResponse> {
    let clamped_limit = limit.clamp(1, 50);
    let requested_page = page.max(1);
    let trimmed_search = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let base_where = if include_archived {
        "WHERE 1 = 1"
    } else {
        "WHERE so.archived_at IS NULL AND v.archived_at IS NULL AND c.archived_at IS NULL"
    };

    let mut filter_sql = String::new();
    let mut bound: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(st) = status {
        bound.push(st.as_str().to_string().into());
        let _ = write!(filter_sql, " AND so.status = ?{}", bound.len());
    }
    if let Some(term) = trimmed_search {
        append_service_order_search_filter(&mut filter_sql, &mut bound, &term);
    }

    let count_sql = format!(
        "SELECT COUNT(*)
         FROM service_orders so
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         {base_where}{filter_sql}"
    );
    let total_i64: i64 = conn.query_row(
        &count_sql,
        rusqlite::params_from_iter(bound.iter()),
        |row| row.get(0),
    )?;
    let total = usize::try_from(total_i64.max(0)).unwrap_or(usize::MAX);

    let total_pages = if total == 0 {
        0
    } else {
        u32::try_from(total)
            .unwrap_or(u32::MAX)
            .div_ceil(clamped_limit)
    };
    let effective_page = if total_pages == 0 {
        1
    } else {
        requested_page.clamp(1, total_pages)
    };
    let has_prev_page = effective_page > 1 && total_pages > 0;
    let has_next_page = effective_page < total_pages;

    if total == 0 {
        return Ok(PortalServiceOrderListResponse {
            items: Vec::new(),
            total: 0,
            page: effective_page,
            limit: clamped_limit,
            total_pages,
            has_next_page,
            has_prev_page,
        });
    }

    let offset = i64::from(effective_page - 1) * i64::from(clamped_limit);
    let mut data_bound = bound;
    data_bound.push(i64::from(clamped_limit).into());
    let limit_idx = data_bound.len();
    data_bound.push(offset.into());
    let offset_idx = data_bound.len();

    let data_sql = format!(
        "SELECT so.id, so.vehicle_id, v.plate, v.brand, v.model,
                c.id, c.name, so.status, so.description, so.discount_cents,
                so.opened_at, so.due_at, so.completed_at, so.updated_at, so.archived_at
         FROM service_orders so
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         {base_where}{filter_sql}
         ORDER BY so.id DESC
         LIMIT ?{limit_idx} OFFSET ?{offset_idx}"
    );

    let mut stmt = conn.prepare(&data_sql)?;
    let rows = stmt.query_map(
        rusqlite::params_from_iter(data_bound.iter()),
        map_raw_list_row,
    )?;

    let mut raw_orders = Vec::new();
    for row in rows {
        raw_orders.push(row?);
    }

    let items = hydrate_list_items(conn, raw_orders)?;

    Ok(PortalServiceOrderListResponse {
        items,
        total,
        page: effective_page,
        limit: clamped_limit,
        total_pages,
        has_next_page,
        has_prev_page,
    })
}

pub fn list_service_orders_filtered_db(
    conn: &Connection,
    status: Option<ServiceOrderStatus>,
    search: Option<String>,
    include_archived: bool,
) -> AppResult<Vec<ServiceOrderListItem>> {
    fetch_list_items_with_query(conn, status, search, None, include_archived)
}

pub fn list_service_orders_db(
    conn: &Connection,
    status: Option<ServiceOrderStatus>,
    search: Option<String>,
) -> AppResult<Vec<ServiceOrderListItem>> {
    fetch_list_items_with_query(conn, status, search, None, false)
}

pub fn get_service_order_detail_db(conn: &Connection, id: i64) -> AppResult<ServiceOrderDetail> {
    let row_opt = conn
        .query_row(
            "SELECT so.id, so.vehicle_id, so.status, so.description, so.diagnosis,
                    so.discount_cents, so.footer_notes, so.opened_at, so.due_at,
                    so.completed_at, so.updated_at, so.archived_at,
                    v.id, v.client_id, v.plate, v.brand, v.model, v.year, v.color,
                    v.mileage, v.notes, v.created_at, v.updated_at, v.archived_at,
                    c.id, c.name, c.phone, c.document, c.email, c.notes,
                    c.created_at, c.updated_at, c.archived_at
             FROM service_orders so
             JOIN vehicles v ON v.id = so.vehicle_id
             JOIN clients c ON c.id = v.client_id
             WHERE so.id = ?1
               AND so.archived_at IS NULL
               AND v.archived_at IS NULL
               AND c.archived_at IS NULL",
            [id],
            |row| {
                let status_str: String = row.get(2)?;
                let order = ServiceOrder {
                    id: row.get(0)?,
                    vehicle_id: row.get(1)?,
                    status: parse_status(&status_str)?,
                    description: row.get(3)?,
                    diagnosis: row.get(4)?,
                    discount_cents: row.get(5)?,
                    footer_notes: row.get(6)?,
                    opened_at: row.get(7)?,
                    due_at: row.get(8)?,
                    completed_at: row.get(9)?,
                    updated_at: row.get(10)?,
                    archived_at: row.get(11)?,
                };
                let vehicle = crate::models::vehicle::Vehicle {
                    id: row.get(12)?,
                    client_id: row.get(13)?,
                    plate: row.get(14)?,
                    brand: row.get(15)?,
                    model: row.get(16)?,
                    year: row.get(17)?,
                    color: row.get(18)?,
                    mileage: row.get(19)?,
                    notes: row.get(20)?,
                    created_at: row.get(21)?,
                    updated_at: row.get(22)?,
                    archived_at: row.get(23)?,
                };
                let client = crate::models::client::Client {
                    id: row.get(24)?,
                    name: row.get(25)?,
                    phone: row.get(26)?,
                    document: row.get(27)?,
                    email: row.get(28)?,
                    notes: row.get(29)?,
                    created_at: row.get(30)?,
                    updated_at: row.get(31)?,
                    archived_at: row.get(32)?,
                };
                Ok((order, vehicle, client))
            },
        )
        .optional()?;

    let Some((order, vehicle, client)) = row_opt else {
        // Keep helper references used cleanly across modules
        let _ = (row_to_vehicle, row_to_client);
        return Err(AppError::not_found("Ordem de serviço não encontrada."));
    };

    let items = fetch_items_for_order(conn, order.id)?;
    let totals = compute_service_order_totals(&items, order.discount_cents)?;

    Ok(ServiceOrderDetail {
        order,
        vehicle,
        client,
        items,
        totals,
    })
}

fn get_active_service_order_row(conn: &Connection, id: i64) -> AppResult<ServiceOrder> {
    conn.query_row(
        "SELECT so.id, so.vehicle_id, so.status, so.description, so.diagnosis,
                so.discount_cents, so.footer_notes, so.opened_at, so.due_at,
                so.completed_at, so.updated_at, so.archived_at
         FROM service_orders so
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         WHERE so.id = ?1
           AND so.archived_at IS NULL
           AND v.archived_at IS NULL
           AND c.archived_at IS NULL",
        [id],
        row_to_service_order,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Ordem de serviço não encontrada."))
}

fn verify_parent_service_item(
    conn: &Connection,
    service_order_id: i64,
    parent_item_id: i64,
) -> AppResult<()> {
    let valid: bool = conn.query_row(
        "SELECT EXISTS(
            SELECT 1
            FROM service_order_items
            WHERE id = ?1 AND service_order_id = ?2 AND kind = 'service'
        )",
        params![parent_item_id, service_order_id],
        |row| row.get(0),
    )?;
    if !valid {
        return Err(AppError::validation(
            "parentItemId",
            "Serviço pai não encontrado nesta ordem de serviço.",
        ));
    }
    Ok(())
}

fn insert_order_item(
    conn: &Connection,
    order_id: i64,
    parent_item_id: Option<i64>,
    item: &ValidatedServiceOrderItemInput,
) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO service_order_items (
            service_order_id, parent_item_id, kind, description, quantity, unit_price_cents,
            discount_cents, side, position, customer_supplied, is_used
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            order_id,
            parent_item_id,
            item.kind.as_str(),
            item.description,
            item.quantity,
            item.unit_price_cents,
            item.discount_cents,
            item.details.side.map(ServiceSide::as_str),
            item.details.position.map(ServicePosition::as_str),
            item.details.customer_supplied,
            item.details.is_used,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

fn insert_order_items(
    tx: &Connection,
    order_id: i64,
    items: &[ValidatedServiceOrderItemInput],
) -> AppResult<()> {
    let mut inserted_ids = Vec::with_capacity(items.len());
    for item in items {
        let resolved_parent_id = if let Some(parent_idx) = item.parent_item_index {
            Some(*inserted_ids.get(parent_idx).ok_or_else(|| {
                AppError::validation("parentItemIndex", "O serviço vinculado à peça é inválido.")
            })?)
        } else {
            if let Some(pid) = item.parent_item_id {
                verify_parent_service_item(tx, order_id, pid)?;
            }
            item.parent_item_id
        };

        inserted_ids.push(insert_order_item(tx, order_id, resolved_parent_id, item)?);
    }
    Ok(())
}

pub fn create_service_order_db(
    conn: &mut Connection,
    input: CreateServiceOrderInput,
) -> AppResult<ServiceOrderDetail> {
    let validated = input.validate_and_normalize()?;
    let tx = conn.transaction()?;

    verify_active_vehicle_and_client(&tx, validated.vehicle_id)?;

    tx.execute(
        "INSERT INTO service_orders (
            vehicle_id, status, description, diagnosis, discount_cents, footer_notes, due_at
         ) VALUES (?1, 'open', ?2, ?3, ?4, ?5, ?6)",
        params![
            validated.vehicle_id,
            validated.description,
            validated.diagnosis,
            validated.discount_cents,
            validated.footer_notes,
            validated.due_at,
        ],
    )?;

    let order_id = tx.last_insert_rowid();
    insert_order_items(&tx, order_id, &validated.items)?;

    let detail = get_service_order_detail_db(&tx, order_id)?;
    tx.commit()?;
    Ok(detail)
}

pub fn update_service_order_db(
    conn: &mut Connection,
    id: i64,
    input: UpdateServiceOrderInput,
) -> AppResult<ServiceOrderDetail> {
    let validated = input.validate_and_normalize()?;
    let tx = conn.transaction()?;

    let existing = get_active_service_order_row(&tx, id)?;
    let target_vehicle_id = validated.vehicle_id.unwrap_or(existing.vehicle_id);
    verify_active_vehicle_and_client(&tx, target_vehicle_id)?;

    let affected = tx.execute(
        "UPDATE service_orders
         SET vehicle_id = ?1,
             status = ?2,
             description = ?3,
             diagnosis = ?4,
             discount_cents = ?5,
             footer_notes = ?6,
             due_at = ?7,
             completed_at = CASE
                 WHEN ?2 = 'completed' THEN COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 ELSE NULL
             END,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?8 AND archived_at IS NULL",
        params![
            target_vehicle_id,
            validated.status.as_str(),
            validated.description,
            validated.diagnosis,
            validated.discount_cents,
            validated.footer_notes,
            validated.due_at,
            id,
        ],
    )?;

    if affected == 0 {
        return Err(AppError::not_found("Ordem de serviço não encontrada."));
    }

    if let Some(new_items) = validated.items {
        tx.execute(
            "DELETE FROM service_order_items WHERE service_order_id = ?1",
            [id],
        )?;
        insert_order_items(&tx, id, &new_items)?;
    }

    let detail = get_service_order_detail_db(&tx, id)?;
    tx.commit()?;
    Ok(detail)
}

pub fn update_service_order_status_db(
    conn: &Connection,
    id: i64,
    status: ServiceOrderStatus,
) -> AppResult<ServiceOrder> {
    let _existing = get_active_service_order_row(conn, id)?;

    let affected = conn.execute(
        "UPDATE service_orders
         SET status = ?1,
             completed_at = CASE
                 WHEN ?1 = 'completed' THEN COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 ELSE NULL
             END,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?2 AND archived_at IS NULL",
        params![status.as_str(), id],
    )?;

    if affected == 0 {
        return Err(AppError::not_found("Ordem de serviço não encontrada."));
    }

    get_active_service_order_row(conn, id)
}

pub fn archive_service_order_db(conn: &Connection, id: i64) -> AppResult<()> {
    let affected = conn.execute(
        "UPDATE service_orders
         SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [id],
    )?;

    if affected == 0 {
        return Err(AppError::not_found("Ordem de serviço não encontrada."));
    }

    Ok(())
}

pub fn unarchive_service_order_db(conn: &Connection, id: i64) -> AppResult<ServiceOrder> {
    let vehicle_id: Option<i64> = conn
        .query_row(
            "SELECT vehicle_id FROM service_orders WHERE id = ?1 AND archived_at IS NOT NULL",
            [id],
            |row| row.get(0),
        )
        .optional()?;

    let Some(vehicle_id) = vehicle_id else {
        return Err(AppError::not_found(
            "Ordem de serviço arquivada não encontrada.",
        ));
    };

    let parents_active: bool = conn.query_row(
        "SELECT EXISTS(
            SELECT 1
            FROM vehicles v
            JOIN clients c ON c.id = v.client_id
            WHERE v.id = ?1 AND v.archived_at IS NULL AND c.archived_at IS NULL
        )",
        [vehicle_id],
        |row| row.get(0),
    )?;
    if !parents_active {
        return Err(AppError::conflict(
            "Não é possível desarquivar a ordem de serviço enquanto o veículo ou cliente vinculado estiver arquivado.",
        ));
    }

    let affected = conn.execute(
        "UPDATE service_orders
         SET archived_at = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NOT NULL",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found(
            "Ordem de serviço arquivada não encontrada.",
        ));
    }

    get_active_service_order_row(conn, id)
}

pub fn add_service_order_item_db(
    conn: &mut Connection,
    service_order_id: i64,
    input: ServiceOrderItemInput,
) -> AppResult<ServiceOrderDetail> {
    let validated = input.validate_and_normalize()?;
    let tx = conn.transaction()?;

    let _existing = get_active_service_order_row(&tx, service_order_id)?;
    if let Some(pid) = validated.parent_item_id {
        verify_parent_service_item(&tx, service_order_id, pid)?;
    }

    insert_order_item(&tx, service_order_id, validated.parent_item_id, &validated)?;

    tx.execute(
        "UPDATE service_orders
         SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [service_order_id],
    )?;

    let detail = get_service_order_detail_db(&tx, service_order_id)?;
    tx.commit()?;
    Ok(detail)
}

pub fn update_service_order_item_db(
    conn: &mut Connection,
    item_id: i64,
    input: ServiceOrderItemInput,
) -> AppResult<ServiceOrderDetail> {
    let validated = input.validate_and_normalize()?;
    let tx = conn.transaction()?;

    let service_order_id: Option<i64> = tx
        .query_row(
            "SELECT i.service_order_id
             FROM service_order_items i
             JOIN service_orders so ON so.id = i.service_order_id
             JOIN vehicles v ON v.id = so.vehicle_id
             JOIN clients c ON c.id = v.client_id
             WHERE i.id = ?1
               AND so.archived_at IS NULL
               AND v.archived_at IS NULL
               AND c.archived_at IS NULL",
            [item_id],
            |row| row.get(0),
        )
        .optional()?;

    let Some(service_order_id) = service_order_id else {
        return Err(AppError::not_found(
            "Item da ordem de serviço não encontrado.",
        ));
    };

    if validated.parent_item_id == Some(item_id) {
        return Err(AppError::validation(
            "parentItemId",
            "Um item não pode ser vinculado a si mesmo.",
        ));
    }

    if validated.kind == ServiceOrderItemKind::Part {
        let has_children: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM service_order_items WHERE parent_item_id = ?1)",
            [item_id],
            |row| row.get(0),
        )?;
        if has_children {
            return Err(AppError::validation(
                "kind",
                "Não é possível alterar para peça um serviço que possui peças vinculadas.",
            ));
        }
    }

    if let Some(pid) = validated.parent_item_id {
        verify_parent_service_item(&tx, service_order_id, pid)?;
    }

    tx.execute(
        "UPDATE service_order_items
         SET parent_item_id = ?1,
             kind = ?2,
             description = ?3,
             quantity = ?4,
             unit_price_cents = ?5,
             discount_cents = ?6,
             side = ?7,
             position = ?8,
             customer_supplied = ?9,
             is_used = ?10
         WHERE id = ?11",
        params![
            validated.parent_item_id,
            validated.kind.as_str(),
            validated.description,
            validated.quantity,
            validated.unit_price_cents,
            validated.discount_cents,
            validated.details.side.map(ServiceSide::as_str),
            validated.details.position.map(ServicePosition::as_str),
            validated.details.customer_supplied,
            validated.details.is_used,
            item_id,
        ],
    )?;

    tx.execute(
        "UPDATE service_orders
         SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [service_order_id],
    )?;

    let detail = get_service_order_detail_db(&tx, service_order_id)?;
    tx.commit()?;
    Ok(detail)
}

pub fn remove_service_order_item_db(
    conn: &mut Connection,
    item_id: i64,
) -> AppResult<ServiceOrderDetail> {
    let tx = conn.transaction()?;

    let service_order_id: Option<i64> = tx
        .query_row(
            "SELECT i.service_order_id
             FROM service_order_items i
             JOIN service_orders so ON so.id = i.service_order_id
             JOIN vehicles v ON v.id = so.vehicle_id
             JOIN clients c ON c.id = v.client_id
             WHERE i.id = ?1
               AND so.archived_at IS NULL
               AND v.archived_at IS NULL
               AND c.archived_at IS NULL",
            [item_id],
            |row| row.get(0),
        )
        .optional()?;

    let Some(service_order_id) = service_order_id else {
        return Err(AppError::not_found(
            "Item da ordem de serviço não encontrado.",
        ));
    };

    tx.execute("DELETE FROM service_order_items WHERE id = ?1", [item_id])?;

    tx.execute(
        "UPDATE service_orders
         SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [service_order_id],
    )?;

    let detail = get_service_order_detail_db(&tx, service_order_id)?;
    tx.commit()?;
    Ok(detail)
}

#[must_use]
fn fold_pt_br(raw: &str) -> String {
    let mut folded = String::with_capacity(raw.len());
    for ch in raw.chars() {
        for lower in ch.to_lowercase() {
            let mapped = match lower {
                'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' => 'a',
                'é' | 'è' | 'ê' | 'ë' => 'e',
                'í' | 'ì' | 'î' | 'ï' => 'i',
                'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
                'ú' | 'ù' | 'û' | 'ü' => 'u',
                'ç' => 'c',
                'ñ' => 'n',
                'ý' | 'ÿ' => 'y',
                other => other,
            };
            folded.push(mapped);
        }
    }
    folded.trim().to_string()
}

struct TargetVehicleInfo {
    id: i64,
    folded_brand: String,
    folded_model: String,
}

struct HistoryCandidateRow {
    service_item_id: i64,
    service_order_id: i64,
    opened_at: String,
    vehicle_id: i64,
    vehicle_plate: String,
    vehicle_brand: String,
    vehicle_model: String,
    vehicle_year: Option<i64>,
    description: String,
    folded_description: String,
    labor_price_cents: i64,
}

#[derive(Hash, PartialEq, Eq)]
struct HistorySignature {
    folded_description: String,
    labor_price_cents: i64,
    sorted_parts: Vec<(String, i64, i64)>,
}

struct RankedSuggestion {
    suggestion: ServiceHistorySuggestion,
    vehicle_match_rank: u8,
    text_match_rank: u8,
}

fn fetch_target_vehicle(
    conn: &Connection,
    vehicle_id: Option<i64>,
) -> AppResult<Option<TargetVehicleInfo>> {
    let Some(vid) = vehicle_id else {
        return Ok(None);
    };
    let row = conn
        .query_row(
            "SELECT id, brand, model FROM vehicles WHERE id = ?1",
            [vid],
            |r| {
                let id: i64 = r.get(0)?;
                let brand: String = r.get(1)?;
                let model: String = r.get(2)?;
                Ok(TargetVehicleInfo {
                    id,
                    folded_brand: fold_pt_br(&brand),
                    folded_model: fold_pt_br(&model),
                })
            },
        )
        .optional()?;
    Ok(row)
}

#[must_use]
fn classify_vehicle_match(
    target: Option<&TargetVehicleInfo>,
    candidate_vehicle_id: i64,
    candidate_brand: &str,
    candidate_model: &str,
) -> ServiceHistoryVehicleMatch {
    let Some(target) = target else {
        return ServiceHistoryVehicleMatch::None;
    };
    if candidate_vehicle_id == target.id {
        return ServiceHistoryVehicleMatch::SameVehicle;
    }
    let folded_brand = fold_pt_br(candidate_brand);
    if folded_brand != target.folded_brand {
        return ServiceHistoryVehicleMatch::None;
    }
    if fold_pt_br(candidate_model) == target.folded_model {
        return ServiceHistoryVehicleMatch::SameModel;
    }
    ServiceHistoryVehicleMatch::SameBrand
}

#[must_use]
const fn vehicle_match_rank(vehicle_match: ServiceHistoryVehicleMatch) -> u8 {
    match vehicle_match {
        ServiceHistoryVehicleMatch::SameVehicle => 0,
        ServiceHistoryVehicleMatch::SameModel => 1,
        ServiceHistoryVehicleMatch::SameBrand => 2,
        ServiceHistoryVehicleMatch::None => 3,
    }
}

#[must_use]
fn text_match_rank(folded_description: &str, folded_query: &str) -> u8 {
    if folded_description == folded_query {
        0
    } else if folded_description.starts_with(folded_query) {
        1
    } else {
        2
    }
}

fn fetch_matched_service_candidates(
    conn: &Connection,
    query_tokens: &[&str],
    exclude_order_id: Option<i64>,
) -> AppResult<Vec<HistoryCandidateRow>> {
    let mut sql = String::from(
        "SELECT svc.id, svc.service_order_id, svc.description, svc.quantity, svc.unit_price_cents,
                so.opened_at, v.id, v.plate, v.brand, v.model, v.year
         FROM service_order_items svc
         JOIN service_orders so ON so.id = svc.service_order_id
         JOIN vehicles v ON v.id = so.vehicle_id
         JOIN clients c ON c.id = v.client_id
         WHERE svc.kind = 'service'
           AND so.archived_at IS NULL
           AND v.archived_at IS NULL
           AND c.archived_at IS NULL
           AND so.status != 'canceled'",
    );
    let mut bound: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(excluded_id) = exclude_order_id {
        bound.push(excluded_id.into());
        let _ = write!(sql, " AND so.id != ?{}", bound.len());
    }
    sql.push_str(" ORDER BY so.opened_at DESC, so.id DESC, svc.id DESC");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(bound.iter()), |row| {
        let description: String = row.get(2)?;
        let quantity: i64 = row.get(3)?;
        let unit_price_cents: i64 = row.get(4)?;
        Ok(HistoryCandidateRow {
            service_item_id: row.get(0)?,
            service_order_id: row.get(1)?,
            folded_description: fold_pt_br(&description),
            description,
            labor_price_cents: quantity.saturating_mul(unit_price_cents),
            opened_at: row.get(5)?,
            vehicle_id: row.get(6)?,
            vehicle_plate: row.get(7)?,
            vehicle_brand: row.get(8)?,
            vehicle_model: row.get(9)?,
            vehicle_year: row.get(10)?,
        })
    })?;

    let mut matched = Vec::new();
    for row_res in rows {
        let candidate = row_res?;
        if query_tokens
            .iter()
            .all(|token| candidate.folded_description.contains(token))
        {
            matched.push(candidate);
        }
    }
    Ok(matched)
}

fn load_parts_by_parent_item(
    conn: &Connection,
    service_item_ids: &[i64],
) -> AppResult<HashMap<i64, Vec<ServiceHistoryPartSuggestion>>> {
    let mut parts_by_parent: HashMap<i64, Vec<ServiceHistoryPartSuggestion>> = HashMap::new();
    for chunk in service_item_ids.chunks(500) {
        let placeholders = (1..=chunk.len())
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT parent_item_id, description, quantity, unit_price_cents
             FROM service_order_items
             WHERE kind = 'part' AND parent_item_id IN ({placeholders})
             ORDER BY id ASC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
            Ok((
                row.get::<_, i64>(0)?,
                ServiceHistoryPartSuggestion {
                    description: row.get(1)?,
                    quantity: row.get(2)?,
                    unit_price_cents: row.get(3)?,
                },
            ))
        })?;
        for row_res in rows {
            let (parent_id, part) = row_res?;
            parts_by_parent.entry(parent_id).or_default().push(part);
        }
    }
    Ok(parts_by_parent)
}

fn build_history_signature(
    folded_description: &str,
    labor_price_cents: i64,
    parts: &[ServiceHistoryPartSuggestion],
) -> HistorySignature {
    let mut sorted_parts: Vec<(String, i64, i64)> = parts
        .iter()
        .map(|part| {
            (
                fold_pt_br(&part.description),
                part.quantity,
                part.unit_price_cents,
            )
        })
        .collect();
    sorted_parts.sort();
    HistorySignature {
        folded_description: folded_description.to_string(),
        labor_price_cents,
        sorted_parts,
    }
}

fn is_better_representative(candidate: &RankedSuggestion, current: &RankedSuggestion) -> bool {
    (
        candidate.vehicle_match_rank,
        &current.suggestion.opened_at,
        current.suggestion.service_order_id,
        current.suggestion.service_item_id,
    ) < (
        current.vehicle_match_rank,
        &candidate.suggestion.opened_at,
        candidate.suggestion.service_order_id,
        candidate.suggestion.service_item_id,
    )
}

pub fn search_service_history_db(
    conn: &Connection,
    query: &str,
    vehicle_id: Option<i64>,
    exclude_order_id: Option<i64>,
    limit: Option<i64>,
) -> AppResult<Vec<ServiceHistorySuggestion>> {
    let trimmed = query.trim();
    if trimmed.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let folded_query = fold_pt_br(trimmed);
    let query_tokens: Vec<&str> = folded_query.split_whitespace().collect();
    if query_tokens.is_empty() {
        return Ok(Vec::new());
    }

    let max_results = usize::try_from(limit.unwrap_or(8).clamp(1, 50)).unwrap_or(8);
    let target_vehicle = fetch_target_vehicle(conn, vehicle_id)?;
    let candidates = fetch_matched_service_candidates(conn, &query_tokens, exclude_order_id)?;
    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let candidate_ids: Vec<i64> = candidates.iter().map(|c| c.service_item_id).collect();
    let mut parts_by_parent = load_parts_by_parent_item(conn, &candidate_ids)?;

    let mut grouped: HashMap<HistorySignature, RankedSuggestion> = HashMap::new();
    for candidate in candidates {
        let parts = parts_by_parent
            .remove(&candidate.service_item_id)
            .unwrap_or_default();
        let signature = build_history_signature(
            &candidate.folded_description,
            candidate.labor_price_cents,
            &parts,
        );
        let vehicle_match = classify_vehicle_match(
            target_vehicle.as_ref(),
            candidate.vehicle_id,
            &candidate.vehicle_brand,
            &candidate.vehicle_model,
        );
        let v_rank = vehicle_match_rank(vehicle_match);
        let t_rank = text_match_rank(&candidate.folded_description, &folded_query);
        let next_ranked = RankedSuggestion {
            suggestion: ServiceHistorySuggestion {
                service_item_id: candidate.service_item_id,
                service_order_id: candidate.service_order_id,
                opened_at: candidate.opened_at,
                vehicle_id: candidate.vehicle_id,
                vehicle_plate: candidate.vehicle_plate,
                vehicle_brand: candidate.vehicle_brand,
                vehicle_model: candidate.vehicle_model,
                vehicle_year: candidate.vehicle_year,
                description: candidate.description,
                labor_price_cents: candidate.labor_price_cents,
                parts,
                vehicle_match,
                usage_count: 1,
            },
            vehicle_match_rank: v_rank,
            text_match_rank: t_rank,
        };

        if let Some(existing) = grouped.get_mut(&signature) {
            let next_count = existing.suggestion.usage_count.saturating_add(1);
            if is_better_representative(&next_ranked, existing) {
                *existing = next_ranked;
            }
            existing.suggestion.usage_count = next_count;
        } else {
            grouped.insert(signature, next_ranked);
        }
    }

    let mut ranked: Vec<RankedSuggestion> = grouped.into_values().collect();
    ranked.sort_by(|a, b| {
        a.vehicle_match_rank
            .cmp(&b.vehicle_match_rank)
            .then_with(|| a.text_match_rank.cmp(&b.text_match_rank))
            .then_with(|| b.suggestion.opened_at.cmp(&a.suggestion.opened_at))
            .then_with(|| {
                b.suggestion
                    .service_order_id
                    .cmp(&a.suggestion.service_order_id)
            })
            .then_with(|| {
                b.suggestion
                    .service_item_id
                    .cmp(&a.suggestion.service_item_id)
            })
    });
    ranked.truncate(max_results);

    Ok(ranked.into_iter().map(|entry| entry.suggestion).collect())
}

#[tauri::command]
pub fn list_service_orders(
    state: State<'_, DbState>,
    status: Option<ServiceOrderStatus>,
    search: Option<String>,
    include_archived: Option<bool>,
) -> AppResult<Vec<ServiceOrderListItem>> {
    let conn = state.conn()?;
    list_service_orders_filtered_db(&conn, status, search, include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn get_service_order_detail(
    state: State<'_, DbState>,
    id: i64,
) -> AppResult<ServiceOrderDetail> {
    let conn = state.conn()?;
    get_service_order_detail_db(&conn, id)
}

#[tauri::command]
pub fn create_service_order(
    state: State<'_, DbState>,
    input: CreateServiceOrderInput,
) -> AppResult<ServiceOrderDetail> {
    let mut conn = state.conn()?;
    create_service_order_db(&mut conn, input)
}

#[tauri::command]
pub fn update_service_order(
    state: State<'_, DbState>,
    id: i64,
    input: UpdateServiceOrderInput,
) -> AppResult<ServiceOrderDetail> {
    let mut conn = state.conn()?;
    update_service_order_db(&mut conn, id, input)
}

#[tauri::command]
pub fn update_service_order_status(
    state: State<'_, DbState>,
    id: i64,
    status: ServiceOrderStatus,
) -> AppResult<ServiceOrder> {
    let conn = state.conn()?;
    update_service_order_status_db(&conn, id, status)
}

#[tauri::command]
pub fn archive_service_order(state: State<'_, DbState>, id: i64) -> AppResult<()> {
    let conn = state.conn()?;
    archive_service_order_db(&conn, id)
}

#[tauri::command]
pub fn unarchive_service_order(state: State<'_, DbState>, id: i64) -> AppResult<ServiceOrder> {
    let conn = state.conn()?;
    unarchive_service_order_db(&conn, id)
}

#[tauri::command]
pub fn add_service_order_item(
    state: State<'_, DbState>,
    service_order_id: i64,
    input: ServiceOrderItemInput,
) -> AppResult<ServiceOrderDetail> {
    let mut conn = state.conn()?;
    add_service_order_item_db(&mut conn, service_order_id, input)
}

#[tauri::command]
pub fn update_service_order_item(
    state: State<'_, DbState>,
    item_id: i64,
    input: ServiceOrderItemInput,
) -> AppResult<ServiceOrderDetail> {
    let mut conn = state.conn()?;
    update_service_order_item_db(&mut conn, item_id, input)
}

#[tauri::command]
pub fn remove_service_order_item(
    state: State<'_, DbState>,
    item_id: i64,
) -> AppResult<ServiceOrderDetail> {
    let mut conn = state.conn()?;
    remove_service_order_item_db(&mut conn, item_id)
}

#[tauri::command]
pub fn search_service_history(
    state: State<'_, DbState>,
    query: String,
    vehicle_id: Option<i64>,
    exclude_order_id: Option<i64>,
    limit: Option<i64>,
) -> AppResult<Vec<ServiceHistorySuggestion>> {
    let conn = state.conn()?;
    search_service_history_db(&conn, &query, vehicle_id, exclude_order_id, limit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::clients::create_client_db;
    use crate::commands::vehicles::create_vehicle_db;
    use crate::db::open_in_memory_db;
    use crate::models::client::ClientInput;
    use crate::models::vehicle::VehicleInput;

    fn setup_vehicle(conn: &Connection) -> AppResult<i64> {
        let client = create_client_db(
            conn,
            ClientInput {
                name: "Marcos".to_string(),
                phone: Some("11912345678".to_string()),
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let vehicle = create_vehicle_db(
            conn,
            VehicleInput {
                client_id: client.id,
                plate: "DEF2E45".to_string(),
                brand: "Ford".to_string(),
                model: "Ka".to_string(),
                year: Some(2020),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        Ok(vehicle.id)
    }

    #[test]
    fn completed_at_transitions_on_update_and_status_change() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Revisão completa".to_string(),
                diagnosis: Some("Troca de fluidos".to_string()),
                discount_cents: Some(500),
                footer_notes: Some("Garantia de 90 dias".to_string()),
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Mão de obra".to_string(),
                    quantity: 1,
                    unit_price_cents: 20_000,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;
        assert_eq!(created.order.status, ServiceOrderStatus::Open);
        assert!(created.order.completed_at.is_none());
        assert_eq!(created.totals.total_cents, 19_500);

        let completed =
            update_service_order_status_db(&conn, created.order.id, ServiceOrderStatus::Completed)?;
        let Some(first_completed_at) = completed.completed_at.clone() else {
            panic!("expected completed_at to be set");
        };

        let still_completed = update_service_order_db(
            &mut conn,
            created.order.id,
            UpdateServiceOrderInput {
                vehicle_id: None,
                status: ServiceOrderStatus::Completed,
                description: "Revisão completa finalizada".to_string(),
                diagnosis: Some("Troca de fluidos".to_string()),
                discount_cents: 500,
                footer_notes: Some("Garantia de 90 dias".to_string()),
                due_at: None,
                items: None,
            },
        )?;
        assert_eq!(
            still_completed.order.completed_at.as_deref(),
            Some(first_completed_at.as_str())
        );

        let reopened = update_service_order_db(
            &mut conn,
            created.order.id,
            UpdateServiceOrderInput {
                vehicle_id: None,
                status: ServiceOrderStatus::InProgress,
                description: "Revisão reaberta".to_string(),
                diagnosis: None,
                discount_cents: 500,
                footer_notes: None,
                due_at: None,
                items: None,
            },
        )?;
        assert!(reopened.order.completed_at.is_none());

        let recompleted = update_service_order_db(
            &mut conn,
            created.order.id,
            UpdateServiceOrderInput {
                vehicle_id: None,
                status: ServiceOrderStatus::Completed,
                description: "Revisão concluída".to_string(),
                diagnosis: None,
                discount_cents: 500,
                footer_notes: None,
                due_at: None,
                items: None,
            },
        )?;
        assert!(recompleted.order.completed_at.is_some());

        let canceled =
            update_service_order_status_db(&conn, created.order.id, ServiceOrderStatus::Canceled)?;
        assert!(canceled.completed_at.is_none());

        Ok(())
    }

    #[test]
    fn item_mutations_bump_updated_at_and_archive_preserves_items() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Revisão de freios".to_string(),
                diagnosis: None,
                discount_cents: Some(500),
                footer_notes: None,
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Mão de obra".to_string(),
                    quantity: 1,
                    unit_price_cents: 20_000,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;

        conn.execute(
            "UPDATE service_orders SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1",
            [created.order.id],
        )?;
        let added = add_service_order_item_db(
            &mut conn,
            created.order.id,
            ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Part,
                description: "Filtro de óleo".to_string(),
                quantity: 1,
                unit_price_cents: 5_000,
                discount_cents: Some(500),
                parent_item_id: None,
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            },
        )?;
        assert_ne!(added.order.updated_at, "2020-01-01T00:00:00.000Z");
        assert_eq!(added.items.len(), 2);
        assert_eq!(added.totals.total_cents, 24_000);

        let part_item_id = added.items[1].id;
        conn.execute(
            "UPDATE service_orders SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1",
            [created.order.id],
        )?;
        let updated_item = update_service_order_item_db(
            &mut conn,
            part_item_id,
            ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Part,
                description: "Filtro de óleo sintético".to_string(),
                quantity: 2,
                unit_price_cents: 5_000,
                discount_cents: Some(0),
                parent_item_id: None,
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            },
        )?;
        assert_ne!(updated_item.order.updated_at, "2020-01-01T00:00:00.000Z");
        assert_eq!(updated_item.totals.total_cents, 29_500);

        conn.execute(
            "UPDATE service_orders SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1",
            [created.order.id],
        )?;
        let removed = remove_service_order_item_db(&mut conn, part_item_id)?;
        assert_ne!(removed.order.updated_at, "2020-01-01T00:00:00.000Z");
        assert_eq!(removed.items.len(), 1);
        assert_eq!(removed.totals.total_cents, 19_500);

        archive_service_order_db(&conn, created.order.id)?;
        assert!(get_service_order_detail_db(&conn, created.order.id).is_err());
        assert_eq!(list_service_orders_db(&conn, None, None)?.len(), 0);

        let persisted_items: i64 = conn.query_row(
            "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
            [created.order.id],
            |row| row.get(0),
        )?;
        assert_eq!(persisted_items, 1);

        Ok(())
    }

    #[test]
    fn create_service_order_rolls_back_atomically_on_invalid_item() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let res = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Teste atômico".to_string(),
                diagnosis: None,
                discount_cents: Some(0),
                footer_notes: None,
                due_at: None,
                items: vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Item válido".to_string(),
                        quantity: 1,
                        unit_price_cents: i64::MAX,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Overflow agregado".to_string(),
                        quantity: 1,
                        unit_price_cents: 1,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                ],
            },
        );
        assert!(res.is_err());

        let order_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM service_orders", [], |row| row.get(0))?;
        assert_eq!(order_count, 0);

        Ok(())
    }

    #[test]
    fn grouped_services_and_parts_link_persist_update_and_cascade() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Revisão agrupada".to_string(),
                diagnosis: None,
                discount_cents: Some(0),
                footer_notes: None,
                due_at: None,
                items: vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Troca de óleo".to_string(),
                        quantity: 1,
                        unit_price_cents: 12_000,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Óleo 5W30".to_string(),
                        quantity: 4,
                        unit_price_cents: 4_500,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Palheta avulsa".to_string(),
                        quantity: 1,
                        unit_price_cents: 6_000,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                ],
            },
        )?;

        assert_eq!(created.items.len(), 3);
        let svc_id = created.items[0].id;
        assert_eq!(created.items[0].parent_item_id, None);
        assert_eq!(created.items[1].parent_item_id, Some(svc_id));
        assert_eq!(created.items[2].parent_item_id, None);
        assert_eq!(created.totals.services_total_cents, 12_000);
        assert_eq!(created.totals.parts_total_cents, 24_000);
        assert_eq!(created.totals.total_cents, 36_000);

        // Atomic update replacing items with new grouping
        let updated = update_service_order_db(
            &mut conn,
            created.order.id,
            UpdateServiceOrderInput {
                vehicle_id: None,
                status: ServiceOrderStatus::InProgress,
                description: "Revisão agrupada v2".to_string(),
                diagnosis: None,
                discount_cents: 1_000,
                footer_notes: None,
                due_at: None,
                items: Some(vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Revisão de freios".to_string(),
                        quantity: 1,
                        unit_price_cents: 18_000,
                        discount_cents: Some(2_000),
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Jogo de pastilhas".to_string(),
                        quantity: 1,
                        unit_price_cents: 14_000,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                ]),
            },
        )?;
        assert_eq!(updated.items.len(), 2);
        let new_svc_id = updated.items[0].id;
        assert_eq!(updated.items[1].parent_item_id, Some(new_svc_id));
        assert_eq!(updated.totals.total_cents, 29_000);

        Ok(())
    }

    #[test]
    fn grouped_items_validate_parent_and_cascade_on_remove() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "OS parent validation".to_string(),
                diagnosis: None,
                discount_cents: Some(0),
                footer_notes: None,
                due_at: None,
                items: vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Revisão de freios".to_string(),
                        quantity: 1,
                        unit_price_cents: 18_000,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Jogo de pastilhas".to_string(),
                        quantity: 1,
                        unit_price_cents: 14_000,
                        discount_cents: Some(0),
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                ],
            },
        )?;
        let svc_id = created.items[0].id;

        // Invalid parent_item_id (non-existent or service having parent) is rejected
        let bad_parent = add_service_order_item_db(
            &mut conn,
            created.order.id,
            ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Part,
                description: "Peça órfã".to_string(),
                quantity: 1,
                unit_price_cents: 1_000,
                discount_cents: None,
                parent_item_id: Some(999_999),
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            },
        );
        assert!(bad_parent.is_err());

        let svc_with_parent = add_service_order_item_db(
            &mut conn,
            created.order.id,
            ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Service,
                description: "Serviço filho inválido".to_string(),
                quantity: 1,
                unit_price_cents: 1_000,
                discount_cents: None,
                parent_item_id: Some(svc_id),
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            },
        );
        assert!(svc_with_parent.is_err());

        // Removing parent service cascades to linked parts
        let after_remove = remove_service_order_item_db(&mut conn, svc_id)?;
        assert_eq!(after_remove.items.len(), 0);
        assert_eq!(after_remove.totals.total_cents, 0);

        Ok(())
    }

    #[test]
    fn list_service_orders_filtered_and_unarchive_guards() -> AppResult<()> {
        use crate::commands::clients::{archive_client_db, unarchive_client_db};
        use crate::commands::vehicles::{archive_vehicle_db, unarchive_vehicle_db};

        let mut conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Patricia".to_string(),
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
                plate: "NOP4Q56".to_string(),
                brand: "Renault".to_string(),
                model: "Sandero".to_string(),
                year: Some(2021),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        let os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: vehicle.id,
                description: "Revisão completa".to_string(),
                diagnosis: None,
                discount_cents: Some(0),
                footer_notes: None,
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Mão de obra".to_string(),
                    quantity: 1,
                    unit_price_cents: 10_000,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;

        archive_service_order_db(&conn, os.order.id)?;
        archive_vehicle_db(&conn, vehicle.id)?;
        archive_client_db(&conn, client.id)?;

        // Default list excludes archived
        assert_eq!(list_service_orders_db(&conn, None, None)?.len(), 0);

        // include_archived = true returns archived order even when vehicle & client are archived
        let all_orders = list_service_orders_filtered_db(&conn, None, None, true)?;
        assert_eq!(all_orders.len(), 1);
        assert_eq!(all_orders[0].id, os.order.id);
        assert!(all_orders[0].archived_at.is_some());
        assert_eq!(all_orders[0].total_cents, 10_000);

        // Cannot unarchive while client and vehicle are archived
        let Err(conflict_both) = unarchive_service_order_db(&conn, os.order.id) else {
            panic!("expected CONFLICT when client and vehicle are archived");
        };
        assert_eq!(conflict_both.payload().code, "CONFLICT");

        // Still cannot unarchive when only client is active and vehicle is archived
        unarchive_client_db(&conn, client.id)?;
        let Err(conflict_vehicle) = unarchive_service_order_db(&conn, os.order.id) else {
            panic!("expected CONFLICT when vehicle is archived");
        };
        assert_eq!(conflict_vehicle.payload().code, "CONFLICT");

        // Unarchive vehicle, then OS can be unarchived
        unarchive_vehicle_db(&conn, vehicle.id)?;
        let restored = unarchive_service_order_db(&conn, os.order.id)?;
        assert_eq!(restored.id, os.order.id);
        assert!(restored.archived_at.is_none());
        assert_eq!(list_service_orders_db(&conn, None, None)?.len(), 1);

        // Unarchiving active or missing OS returns NOT_FOUND
        let Err(not_found_active) = unarchive_service_order_db(&conn, os.order.id) else {
            panic!("expected NOT_FOUND when unarchiving active OS");
        };
        assert_eq!(not_found_active.payload().code, "NOT_FOUND");

        let Err(not_found_missing) = unarchive_service_order_db(&conn, 999_999) else {
            panic!("expected NOT_FOUND when unarchiving missing OS");
        };
        assert_eq!(not_found_missing.payload().code, "NOT_FOUND");

        Ok(())
    }

    #[test]
    fn search_service_orders_matches_hyphenated_and_partial_plate() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let other_vehicle_id = setup_vehicle(&conn)?;

        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Ricardo".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let target_vehicle = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "ABC-1234".to_string(),
                brand: "Chevrolet".to_string(),
                model: "Corsa".to_string(),
                year: Some(2015),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;

        let target_os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: target_vehicle.id,
                description: "Alinhamento".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![],
            },
        )?;
        let _other_os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: other_vehicle_id,
                description: "Troca de óleo".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![],
            },
        )?;

        let full_hyphen =
            list_service_orders_filtered_db(&conn, None, Some("ABC-1234".to_string()), false)?;
        assert_eq!(full_hyphen.len(), 1);
        assert_eq!(full_hyphen[0].id, target_os.order.id);

        let partial_hyphen =
            list_service_orders_filtered_db(&conn, None, Some("ABC-1".to_string()), false)?;
        assert_eq!(partial_hyphen.len(), 1);
        assert_eq!(partial_hyphen[0].id, target_os.order.id);

        let hyphens_only =
            list_service_orders_filtered_db(&conn, None, Some("---".to_string()), false)?;
        assert_eq!(hyphens_only.len(), 0);

        Ok(())
    }

    #[test]
    fn search_service_history_matches_diacritics_and_loads_linked_parts() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Revisão periódica".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Troca de óleo e filtros".to_string(),
                        quantity: 1,
                        unit_price_cents: 12_000,
                        discount_cents: Some(1_000),
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Óleo 5W30 sintético".to_string(),
                        quantity: 4,
                        unit_price_cents: 5_500,
                        discount_cents: Some(200),
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Filtro de óleo".to_string(),
                        quantity: 1,
                        unit_price_cents: 4_500,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Óleo avulso para troca futura".to_string(),
                        quantity: 1,
                        unit_price_cents: 6_000,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                ],
            },
        )?;

        assert_eq!(search_service_history_db(&conn, " ", None, None, None)?, []);
        assert_eq!(search_service_history_db(&conn, "o", None, None, None)?, []);

        let results = search_service_history_db(&conn, "oleo filtro", None, None, None)?;
        assert_eq!(results.len(), 1);
        let suggestion = &results[0];
        assert_eq!(suggestion.service_order_id, created.order.id);
        assert_eq!(suggestion.description, "Troca de óleo e filtros");
        assert_eq!(suggestion.labor_price_cents, 12_000);
        assert_eq!(suggestion.parts.len(), 2);
        assert_eq!(suggestion.parts[0].description, "Óleo 5W30 sintético");
        assert_eq!(suggestion.parts[0].quantity, 4);
        assert_eq!(suggestion.parts[0].unit_price_cents, 5_500);
        assert_eq!(suggestion.parts[1].description, "Filtro de óleo");
        assert_eq!(suggestion.parts[1].quantity, 1);
        assert_eq!(suggestion.parts[1].unit_price_cents, 4_500);
        assert_eq!(suggestion.usage_count, 1);

        Ok(())
    }

    #[test]
    fn search_service_history_excludes_canceled_archived_and_current_order() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let vehicle_id = setup_vehicle(&conn)?;

        let active_os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Freios ativa".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Troca de pastilha dianteira".to_string(),
                    quantity: 1,
                    unit_price_cents: 15_000,
                    discount_cents: None,
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;

        let canceled_os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Freios cancelada".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Troca de pastilha cancelada".to_string(),
                    quantity: 1,
                    unit_price_cents: 18_000,
                    discount_cents: None,
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;
        update_service_order_status_db(&conn, canceled_os.order.id, ServiceOrderStatus::Canceled)?;

        let archived_os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: "Freios arquivada".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Troca de pastilha arquivada".to_string(),
                    quantity: 1,
                    unit_price_cents: 19_000,
                    discount_cents: None,
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;
        archive_service_order_db(&conn, archived_os.order.id)?;

        let results = search_service_history_db(&conn, "pastilha", None, None, None)?;
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].service_order_id, active_os.order.id);

        let excluded =
            search_service_history_db(&conn, "pastilha", None, Some(active_os.order.id), None)?;
        assert_eq!(excluded, []);

        Ok(())
    }

    fn create_test_vehicle_for_history(
        conn: &Connection,
        client_id: i64,
        plate: &str,
        brand: &str,
        model: &str,
    ) -> AppResult<i64> {
        let vehicle = create_vehicle_db(
            conn,
            VehicleInput {
                client_id,
                plate: plate.to_string(),
                brand: brand.to_string(),
                model: model.to_string(),
                year: Some(2020),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        Ok(vehicle.id)
    }

    fn create_test_alignment_order(
        conn: &mut Connection,
        vehicle_id: i64,
        labor_cents: i64,
        with_part: bool,
    ) -> AppResult<i64> {
        let mut items = vec![ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Service,
            description: "Alinhamento e balanceamento".to_string(),
            quantity: 1,
            unit_price_cents: labor_cents,
            discount_cents: None,
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        }];
        if with_part {
            items.push(ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Part,
                description: "Chumbo de balanceamento".to_string(),
                quantity: 2,
                unit_price_cents: 1_500,
                discount_cents: None,
                parent_item_id: None,
                parent_item_index: Some(0),
                details: ServiceOrderItemDetails::default(),
            });
        }
        let created = create_service_order_db(
            conn,
            CreateServiceOrderInput {
                vehicle_id,
                description: format!("OS {vehicle_id}"),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items,
            },
        )?;
        Ok(created.order.id)
    }

    #[test]
    fn search_service_history_ranks_vehicle_affinity_and_deduplicates_identical_packages()
    -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Ana".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let target_vehicle_id =
            create_test_vehicle_for_history(&conn, client.id, "AAA1A11", "Honda", "Civic")?;
        let same_model_id =
            create_test_vehicle_for_history(&conn, client.id, "BBB2B22", "honda", "civic")?;
        let same_brand_id =
            create_test_vehicle_for_history(&conn, client.id, "CCC3C33", "Honda", "Fit")?;
        let other_vehicle_id =
            create_test_vehicle_for_history(&conn, client.id, "DDD4D44", "Fiat", "Uno")?;

        create_test_alignment_order(&mut conn, other_vehicle_id, 10_000, false)?;
        create_test_alignment_order(&mut conn, same_brand_id, 13_000, false)?;
        create_test_alignment_order(&mut conn, same_model_id, 15_000, false)?;
        create_test_alignment_order(&mut conn, other_vehicle_id, 18_000, true)?;
        let same_vehicle_os_id =
            create_test_alignment_order(&mut conn, target_vehicle_id, 18_000, true)?;

        let ranked = search_service_history_db(
            &conn,
            "alinhamento",
            Some(target_vehicle_id),
            None,
            Some(10),
        )?;
        assert_eq!(ranked.len(), 4);
        assert_eq!(
            ranked[0].vehicle_match,
            ServiceHistoryVehicleMatch::SameVehicle
        );
        assert_eq!(ranked[0].service_order_id, same_vehicle_os_id);
        assert_eq!(ranked[0].usage_count, 2);
        assert_eq!(
            ranked[1].vehicle_match,
            ServiceHistoryVehicleMatch::SameModel
        );
        assert_eq!(
            ranked[2].vehicle_match,
            ServiceHistoryVehicleMatch::SameBrand
        );
        assert_eq!(ranked[3].vehicle_match, ServiceHistoryVehicleMatch::None);

        let limited = search_service_history_db(
            &conn,
            "alinhamento",
            Some(target_vehicle_id),
            None,
            Some(2),
        )?;
        assert_eq!(limited.len(), 2);

        Ok(())
    }
}
