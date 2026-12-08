use std::fmt::Write as _;

use rusqlite::{Connection, OptionalExtension, Row, params};
use tauri::State;

use crate::DbState;
use crate::commands::like_pattern;
use crate::config::DatabaseConfigState;
use crate::error::{AppError, AppResult};
use crate::models::vehicle::{Vehicle, VehicleInput, VehicleWithClient};
use crate::simples_api::{PlateLookupResult, PlateLookupState};

pub(crate) fn row_to_vehicle(row: &Row<'_>) -> rusqlite::Result<Vehicle> {
    Ok(Vehicle {
        id: row.get(0)?,
        client_id: row.get(1)?,
        plate: row.get(2)?,
        brand: row.get(3)?,
        model: row.get(4)?,
        year: row.get(5)?,
        color: row.get(6)?,
        mileage: row.get(7)?,
        notes: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        archived_at: row.get(11)?,
    })
}

fn ensure_active_client(conn: &Connection, client_id: i64) -> AppResult<()> {
    let active: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM clients WHERE id = ?1 AND archived_at IS NULL)",
        [client_id],
        |row| row.get(0),
    )?;
    if !active {
        return Err(AppError::validation(
            "clientId",
            "Cliente ativo não encontrado para vincular ao veículo.",
        ));
    }
    Ok(())
}

pub fn list_vehicles_filtered_db(
    conn: &Connection,
    client_id: Option<i64>,
    search: Option<String>,
    include_archived: bool,
) -> AppResult<Vec<VehicleWithClient>> {
    let trimmed_search = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let base_where = if include_archived {
        "WHERE 1 = 1"
    } else {
        "WHERE v.archived_at IS NULL AND c.archived_at IS NULL"
    };

    let mut sql = format!(
        "SELECT v.id, v.client_id, v.plate, v.brand, v.model, v.year, v.color, v.mileage, v.notes,
                v.created_at, v.updated_at, v.archived_at, c.name
         FROM vehicles v
         JOIN clients c ON c.id = v.client_id
         {base_where}"
    );

    let mut bound: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(cid) = client_id {
        bound.push(cid.into());
        let _ = write!(sql, " AND v.client_id = ?{}", bound.len());
    }
    if let Some(term) = trimmed_search {
        bound.push(like_pattern(&term).into());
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
            format!(
                " OR REPLACE(REPLACE(v.plate, '-', ''), ' ', '') LIKE ?{compact_idx} ESCAPE '\\'"
            )
        };
        let _ = write!(
            sql,
            " AND (
                v.plate LIKE ?{idx} ESCAPE '\\'{compact_plate_clause}
                OR v.brand LIKE ?{idx} ESCAPE '\\'
                OR v.model LIKE ?{idx} ESCAPE '\\'
                OR c.name LIKE ?{idx} ESCAPE '\\'
            )"
        );
    }

    sql.push_str(" ORDER BY (v.archived_at IS NOT NULL) ASC, v.updated_at DESC, v.id DESC");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(bound.iter()), |row| {
        Ok(VehicleWithClient {
            vehicle: row_to_vehicle(row)?,
            client_name: row.get(12)?,
        })
    })?;

    let mut vehicles = Vec::new();
    for row in rows {
        vehicles.push(row?);
    }
    Ok(vehicles)
}

pub fn list_vehicles_db(
    conn: &Connection,
    client_id: Option<i64>,
    search: Option<String>,
) -> AppResult<Vec<VehicleWithClient>> {
    list_vehicles_filtered_db(conn, client_id, search, false)
}

pub fn get_vehicle_db(conn: &Connection, id: i64) -> AppResult<Vehicle> {
    conn.query_row(
        "SELECT v.id, v.client_id, v.plate, v.brand, v.model, v.year, v.color, v.mileage, v.notes,
                v.created_at, v.updated_at, v.archived_at
         FROM vehicles v
         JOIN clients c ON c.id = v.client_id
         WHERE v.id = ?1 AND v.archived_at IS NULL AND c.archived_at IS NULL",
        [id],
        row_to_vehicle,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Veículo não encontrado."))
}

pub fn create_vehicle_db(conn: &Connection, input: VehicleInput) -> AppResult<Vehicle> {
    let validated = input.validate_and_normalize()?;
    ensure_active_client(conn, validated.client_id)?;

    conn.execute(
        "INSERT INTO vehicles (client_id, plate, brand, model, year, color, mileage, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            validated.client_id,
            validated.plate,
            validated.brand,
            validated.model,
            validated.year,
            validated.color,
            validated.mileage,
            validated.notes,
        ],
    )?;

    let id = conn.last_insert_rowid();
    get_vehicle_db(conn, id)
}

pub fn update_vehicle_db(conn: &Connection, id: i64, input: VehicleInput) -> AppResult<Vehicle> {
    let validated = input.validate_and_normalize()?;
    ensure_active_client(conn, validated.client_id)?;

    let affected = conn.execute(
        "UPDATE vehicles
         SET client_id = ?1,
             plate = ?2,
             brand = ?3,
             model = ?4,
             year = ?5,
             color = ?6,
             mileage = ?7,
             notes = ?8,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?9 AND archived_at IS NULL",
        params![
            validated.client_id,
            validated.plate,
            validated.brand,
            validated.model,
            validated.year,
            validated.color,
            validated.mileage,
            validated.notes,
            id,
        ],
    )?;

    if affected == 0 {
        return Err(AppError::not_found("Veículo não encontrado."));
    }

    get_vehicle_db(conn, id)
}

pub fn archive_vehicle_db(conn: &Connection, id: i64) -> AppResult<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM vehicles WHERE id = ?1 AND archived_at IS NULL)",
        [id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::not_found("Veículo não encontrado."));
    }

    let has_active_orders: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM service_orders WHERE vehicle_id = ?1 AND archived_at IS NULL)",
        [id],
        |row| row.get(0),
    )?;
    if has_active_orders {
        return Err(AppError::conflict(
            "Não é possível arquivar o veículo enquanto houver ordens de serviço ativas vinculadas.",
        ));
    }

    let affected = conn.execute(
        "UPDATE vehicles
         SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("Veículo não encontrado."));
    }

    Ok(())
}

pub fn unarchive_vehicle_db(conn: &Connection, id: i64) -> AppResult<Vehicle> {
    let client_id: Option<i64> = conn
        .query_row(
            "SELECT client_id FROM vehicles WHERE id = ?1 AND archived_at IS NOT NULL",
            [id],
            |row| row.get(0),
        )
        .optional()?;

    let Some(client_id) = client_id else {
        return Err(AppError::not_found("Veículo arquivado não encontrado."));
    };

    let client_active: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM clients WHERE id = ?1 AND archived_at IS NULL)",
        [client_id],
        |row| row.get(0),
    )?;
    if !client_active {
        return Err(AppError::conflict(
            "Não é possível desarquivar o veículo enquanto o cliente vinculado estiver arquivado. Desarquive o cliente primeiro.",
        ));
    }

    let affected = conn.execute(
        "UPDATE vehicles
         SET archived_at = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NOT NULL",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("Veículo arquivado não encontrado."));
    }

    get_vehicle_db(conn, id)
}

#[tauri::command]
pub fn list_vehicles(
    state: State<'_, DbState>,
    client_id: Option<i64>,
    search: Option<String>,
    include_archived: Option<bool>,
) -> AppResult<Vec<VehicleWithClient>> {
    let conn = state.conn()?;
    list_vehicles_filtered_db(&conn, client_id, search, include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn get_vehicle(state: State<'_, DbState>, id: i64) -> AppResult<Vehicle> {
    let conn = state.conn()?;
    get_vehicle_db(&conn, id)
}

#[tauri::command]
pub fn create_vehicle(state: State<'_, DbState>, input: VehicleInput) -> AppResult<Vehicle> {
    let conn = state.conn()?;
    create_vehicle_db(&conn, input)
}

#[tauri::command]
pub fn update_vehicle(
    state: State<'_, DbState>,
    id: i64,
    input: VehicleInput,
) -> AppResult<Vehicle> {
    let conn = state.conn()?;
    update_vehicle_db(&conn, id, input)
}

#[tauri::command]
pub fn archive_vehicle(state: State<'_, DbState>, id: i64) -> AppResult<()> {
    let conn = state.conn()?;
    archive_vehicle_db(&conn, id)
}

#[tauri::command]
pub fn unarchive_vehicle(state: State<'_, DbState>, id: i64) -> AppResult<Vehicle> {
    let conn = state.conn()?;
    unarchive_vehicle_db(&conn, id)
}

#[tauri::command]
pub async fn lookup_vehicle_by_plate(
    config_state: State<'_, DatabaseConfigState>,
    lookup_state: State<'_, PlateLookupState>,
    plate: String,
) -> AppResult<PlateLookupResult> {
    lookup_state.lookup_plate(&config_state, &plate).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::clients::create_client_db;
    use crate::commands::service_orders::{archive_service_order_db, create_service_order_db};
    use crate::db::open_in_memory_db;
    use crate::models::client::ClientInput;
    use crate::models::service_order::CreateServiceOrderInput;

    #[test]
    fn plate_uniqueness_applies_across_archived_vehicles() -> AppResult<()> {
        let conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Roberto".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;

        let v1 = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "abc-1d23".to_string(),
                brand: "Honda".to_string(),
                model: "Civic".to_string(),
                year: Some(2021),
                color: Some("Prata".to_string()),
                mileage: Some(35_000),
                notes: None,
            },
        )?;
        assert_eq!(v1.plate, "ABC1D23");

        archive_vehicle_db(&conn, v1.id)?;
        assert!(get_vehicle_db(&conn, v1.id).is_err());

        // Attempting to create another vehicle with the same plate must fail with CONFLICT
        let duplicate = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "ABC1D23".to_string(),
                brand: "Honda".to_string(),
                model: "HR-V".to_string(),
                year: Some(2023),
                color: None,
                mileage: None,
                notes: None,
            },
        );
        assert!(duplicate.is_err());
        if let Err(err) = duplicate {
            let payload = err.payload();
            assert_eq!(payload.code, "CONFLICT");
            assert_eq!(payload.field.as_deref(), Some("plate"));
        }

        Ok(())
    }

    #[test]
    fn archive_vehicle_blocked_when_active_service_order_exists() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Fernanda".to_string(),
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
                plate: "XYZ9876".to_string(),
                brand: "Chevrolet".to_string(),
                model: "Onix".to_string(),
                year: None,
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        let os = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: vehicle.id,
                description: "Troca de pastilhas".to_string(),
                diagnosis: None,
                discount_cents: None,
                footer_notes: None,
                due_at: None,
                items: vec![],
            },
        )?;

        let conflict = archive_vehicle_db(&conn, vehicle.id);
        assert!(conflict.is_err());
        if let Err(err) = conflict {
            assert_eq!(err.payload().code, "CONFLICT");
        }

        archive_service_order_db(&conn, os.order.id)?;
        archive_vehicle_db(&conn, vehicle.id)?;
        assert!(get_vehicle_db(&conn, vehicle.id).is_err());

        Ok(())
    }

    #[test]
    fn list_vehicles_filtered_and_unarchive_guards() -> AppResult<()> {
        use crate::commands::clients::{archive_client_db, unarchive_client_db};

        let conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Mariana".to_string(),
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
                plate: "JKL1M23".to_string(),
                brand: "Fiat".to_string(),
                model: "Cronos".to_string(),
                year: Some(2023),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;

        archive_vehicle_db(&conn, vehicle.id)?;
        archive_client_db(&conn, client.id)?;

        // Default list excludes archived
        assert_eq!(list_vehicles_db(&conn, None, None)?.len(), 0);

        // include_archived = true returns vehicle even when parent client is archived
        let all_vehicles = list_vehicles_filtered_db(&conn, None, None, true)?;
        assert_eq!(all_vehicles.len(), 1);
        assert_eq!(all_vehicles[0].vehicle.id, vehicle.id);
        assert!(all_vehicles[0].vehicle.archived_at.is_some());
        assert_eq!(all_vehicles[0].client_name, "Mariana");

        // Cannot unarchive vehicle while parent client is archived
        let Err(conflict) = unarchive_vehicle_db(&conn, vehicle.id) else {
            panic!("expected CONFLICT when parent client is archived");
        };
        assert_eq!(conflict.payload().code, "CONFLICT");

        // Unarchive client first, then unarchive vehicle succeeds
        unarchive_client_db(&conn, client.id)?;
        let restored = unarchive_vehicle_db(&conn, vehicle.id)?;
        assert_eq!(restored.id, vehicle.id);
        assert!(restored.archived_at.is_none());
        assert_eq!(list_vehicles_db(&conn, None, None)?.len(), 1);

        // Unarchiving active or missing vehicle returns NOT_FOUND
        let Err(not_found_active) = unarchive_vehicle_db(&conn, vehicle.id) else {
            panic!("expected NOT_FOUND when unarchiving active vehicle");
        };
        assert_eq!(not_found_active.payload().code, "NOT_FOUND");

        let Err(not_found_missing) = unarchive_vehicle_db(&conn, 999_999) else {
            panic!("expected NOT_FOUND when unarchiving missing vehicle");
        };
        assert_eq!(not_found_missing.payload().code, "NOT_FOUND");

        Ok(())
    }

    #[test]
    fn search_vehicles_matches_hyphenated_and_partial_plate() -> AppResult<()> {
        let conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Lucas".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;

        let legacy = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "ABC-1234".to_string(),
                brand: "Volkswagen".to_string(),
                model: "Gol".to_string(),
                year: Some(2019),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        let mercosul = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client.id,
                plate: "XYZ9K88".to_string(),
                brand: "Hyundai".to_string(),
                model: "HB20".to_string(),
                year: Some(2022),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;

        let full_hyphen =
            list_vehicles_filtered_db(&conn, None, Some("ABC-1234".to_string()), false)?;
        assert_eq!(full_hyphen.len(), 1);
        assert_eq!(full_hyphen[0].vehicle.id, legacy.id);

        let partial_hyphen =
            list_vehicles_filtered_db(&conn, None, Some("abc-1".to_string()), false)?;
        assert_eq!(partial_hyphen.len(), 1);
        assert_eq!(partial_hyphen[0].vehicle.id, legacy.id);

        let partial_mercosul =
            list_vehicles_filtered_db(&conn, None, Some("XYZ-9K".to_string()), false)?;
        assert_eq!(partial_mercosul.len(), 1);
        assert_eq!(partial_mercosul[0].vehicle.id, mercosul.id);

        // Hyphen-only search should not act as wildcard matching all vehicles
        let hyphens_only = list_vehicles_filtered_db(&conn, None, Some("---".to_string()), false)?;
        assert_eq!(hyphens_only.len(), 0);

        Ok(())
    }
}
