use rusqlite::{Connection, OptionalExtension, Row};
use tauri::State;

use crate::DbState;
use crate::commands::like_pattern;
use crate::error::{AppError, AppResult};
use crate::models::client::{Client, ClientInput};

pub(crate) fn row_to_client(row: &Row<'_>) -> rusqlite::Result<Client> {
    Ok(Client {
        id: row.get(0)?,
        name: row.get(1)?,
        phone: row.get(2)?,
        document: row.get(3)?,
        email: row.get(4)?,
        notes: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        archived_at: row.get(8)?,
    })
}

pub fn list_clients_filtered_db(
    conn: &Connection,
    search: Option<String>,
    include_archived: bool,
) -> AppResult<Vec<Client>> {
    let trimmed_search = search
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let archive_filter = if include_archived {
        ""
    } else {
        "archived_at IS NULL AND "
    };

    let mut clients = Vec::new();
    if let Some(term) = trimmed_search {
        let pattern = like_pattern(&term);
        let sql = format!(
            "SELECT id, name, phone, document, email, notes, created_at, updated_at, archived_at
             FROM clients
             WHERE {archive_filter}(
                   name LIKE ?1 ESCAPE '\\'
                   OR phone LIKE ?1 ESCAPE '\\'
                   OR COALESCE(document, '') LIKE ?1 ESCAPE '\\'
                   OR COALESCE(email, '') LIKE ?1 ESCAPE '\\'
               )
             ORDER BY (archived_at IS NOT NULL) ASC, name COLLATE NOCASE ASC, id ASC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([pattern], row_to_client)?;
        for row in rows {
            clients.push(row?);
        }
    } else {
        let where_clause = if include_archived {
            ""
        } else {
            "WHERE archived_at IS NULL "
        };
        let sql = format!(
            "SELECT id, name, phone, document, email, notes, created_at, updated_at, archived_at
             FROM clients
             {where_clause}ORDER BY (archived_at IS NOT NULL) ASC, name COLLATE NOCASE ASC, id ASC"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], row_to_client)?;
        for row in rows {
            clients.push(row?);
        }
    }

    Ok(clients)
}

pub fn list_clients_db(conn: &Connection, search: Option<String>) -> AppResult<Vec<Client>> {
    list_clients_filtered_db(conn, search, false)
}

pub fn get_client_db(conn: &Connection, id: i64) -> AppResult<Client> {
    conn.query_row(
        "SELECT id, name, phone, document, email, notes, created_at, updated_at, archived_at
         FROM clients
         WHERE id = ?1 AND archived_at IS NULL",
        [id],
        row_to_client,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Cliente não encontrado."))
}

pub fn create_client_db(conn: &Connection, input: ClientInput) -> AppResult<Client> {
    let validated = input.validate_and_normalize()?;
    conn.execute(
        "INSERT INTO clients (name, phone, document, email, notes)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![
            validated.name,
            validated.phone,
            validated.document,
            validated.email,
            validated.notes,
        ],
    )?;

    let id = conn.last_insert_rowid();
    get_client_db(conn, id)
}

pub fn update_client_db(conn: &Connection, id: i64, input: ClientInput) -> AppResult<Client> {
    let validated = input.validate_and_normalize()?;
    let affected = conn.execute(
        "UPDATE clients
         SET name = ?1,
             phone = ?2,
             document = ?3,
             email = ?4,
             notes = ?5,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?6 AND archived_at IS NULL",
        rusqlite::params![
            validated.name,
            validated.phone,
            validated.document,
            validated.email,
            validated.notes,
            id,
        ],
    )?;

    if affected == 0 {
        return Err(AppError::not_found("Cliente não encontrado."));
    }

    get_client_db(conn, id)
}

pub fn archive_client_db(conn: &Connection, id: i64) -> AppResult<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM clients WHERE id = ?1 AND archived_at IS NULL)",
        [id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::not_found("Cliente não encontrado."));
    }

    let has_active_vehicles: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM vehicles WHERE client_id = ?1 AND archived_at IS NULL)",
        [id],
        |row| row.get(0),
    )?;
    if has_active_vehicles {
        return Err(AppError::conflict(
            "Não é possível arquivar o cliente enquanto houver veículos ativos vinculados.",
        ));
    }

    let affected = conn.execute(
        "UPDATE clients
         SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("Cliente não encontrado."));
    }

    Ok(())
}

pub fn unarchive_client_db(conn: &Connection, id: i64) -> AppResult<Client> {
    let affected = conn.execute(
        "UPDATE clients
         SET archived_at = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1 AND archived_at IS NOT NULL",
        [id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("Cliente arquivado não encontrado."));
    }

    get_client_db(conn, id)
}

#[tauri::command]
pub fn list_clients(
    state: State<'_, DbState>,
    search: Option<String>,
    include_archived: Option<bool>,
) -> AppResult<Vec<Client>> {
    let conn = state.conn()?;
    list_clients_filtered_db(&conn, search, include_archived.unwrap_or(false))
}

#[tauri::command]
pub fn get_client(state: State<'_, DbState>, id: i64) -> AppResult<Client> {
    let conn = state.conn()?;
    get_client_db(&conn, id)
}

#[tauri::command]
pub fn create_client(state: State<'_, DbState>, input: ClientInput) -> AppResult<Client> {
    let conn = state.conn()?;
    create_client_db(&conn, input)
}

#[tauri::command]
pub fn update_client(state: State<'_, DbState>, id: i64, input: ClientInput) -> AppResult<Client> {
    let conn = state.conn()?;
    update_client_db(&conn, id, input)
}

#[tauri::command]
pub fn archive_client(state: State<'_, DbState>, id: i64) -> AppResult<()> {
    let conn = state.conn()?;
    archive_client_db(&conn, id)
}

#[tauri::command]
pub fn unarchive_client(state: State<'_, DbState>, id: i64) -> AppResult<Client> {
    let conn = state.conn()?;
    unarchive_client_db(&conn, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::vehicles::{archive_vehicle_db, create_vehicle_db};
    use crate::db::open_in_memory_db;
    use crate::models::vehicle::VehicleInput;

    #[test]
    fn client_crud_and_soft_delete_flow() -> AppResult<()> {
        let conn = open_in_memory_db()?;

        let c1 = create_client_db(
            &conn,
            ClientInput {
                name: "  João da Silva  ".to_string(),
                phone: Some("11988887777".to_string()),
                document: Some("123.456.789-00".to_string()),
                email: None,
                notes: Some("Cliente VIP".to_string()),
            },
        )?;
        assert_eq!(c1.name, "João da Silva");
        assert!(c1.archived_at.is_none());

        let c2 = create_client_db(
            &conn,
            ClientInput {
                name: "Ana Costa".to_string(),
                phone: None,
                document: None,
                email: Some("ana@example.com".to_string()),
                notes: None,
            },
        )?;
        assert_eq!(c2.phone, "");

        let list = list_clients_db(&conn, None)?;
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "Ana Costa");

        let filtered = list_clients_db(&conn, Some("João".to_string()))?;
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, c1.id);

        let updated = update_client_db(
            &conn,
            c1.id,
            ClientInput {
                name: "João Silva Neto".to_string(),
                phone: Some("11977776666".to_string()),
                document: None,
                email: None,
                notes: None,
            },
        )?;
        assert_eq!(updated.name, "João Silva Neto");

        archive_client_db(&conn, c1.id)?;

        // Row remains in table with archived_at populated
        let archived_at: Option<String> = conn.query_row(
            "SELECT archived_at FROM clients WHERE id = ?1",
            [c1.id],
            |row| row.get(0),
        )?;
        assert!(archived_at.is_some());

        // Excluded from default list & get
        assert!(get_client_db(&conn, c1.id).is_err());
        let after_archive = list_clients_db(&conn, None)?;
        assert_eq!(after_archive.len(), 1);
        assert_eq!(after_archive[0].id, c2.id);

        Ok(())
    }

    #[test]
    fn archive_client_blocked_when_active_vehicle_exists() -> AppResult<()> {
        let conn = open_in_memory_db()?;
        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Carlos".to_string(),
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
                plate: "ABC1D23".to_string(),
                brand: "Toyota".to_string(),
                model: "Corolla".to_string(),
                year: Some(2022),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;

        let conflict = archive_client_db(&conn, client.id);
        assert!(conflict.is_err());
        if let Err(err) = conflict {
            assert_eq!(err.payload().code, "CONFLICT");
        }

        // After archiving vehicle, client can be archived
        archive_vehicle_db(&conn, vehicle.id)?;
        archive_client_db(&conn, client.id)?;
        assert!(get_client_db(&conn, client.id).is_err());

        Ok(())
    }

    #[test]
    fn list_clients_filtered_and_unarchive_flow() -> AppResult<()> {
        let conn = open_in_memory_db()?;

        let c1 = create_client_db(
            &conn,
            ClientInput {
                name: "Ativo Silva".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let c2 = create_client_db(
            &conn,
            ClientInput {
                name: "Arquivado Souza".to_string(),
                phone: None,
                document: None,
                email: None,
                notes: None,
            },
        )?;
        archive_client_db(&conn, c2.id)?;

        // Default list excludes archived
        let active_only = list_clients_filtered_db(&conn, None, false)?;
        assert_eq!(active_only.len(), 1);
        assert_eq!(active_only[0].id, c1.id);

        // include_archived = true returns both, active first then archived
        let all_clients = list_clients_filtered_db(&conn, None, true)?;
        assert_eq!(all_clients.len(), 2);
        assert_eq!(all_clients[0].id, c1.id);
        assert!(all_clients[0].archived_at.is_none());
        assert_eq!(all_clients[1].id, c2.id);
        assert!(all_clients[1].archived_at.is_some());

        // Search works across archived records when include_archived = true
        let searched = list_clients_filtered_db(&conn, Some("Souza".to_string()), true)?;
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].id, c2.id);

        // Unarchive active or missing client returns NOT_FOUND
        let Err(not_found_active) = unarchive_client_db(&conn, c1.id) else {
            panic!("expected NOT_FOUND when unarchiving active client");
        };
        assert_eq!(not_found_active.payload().code, "NOT_FOUND");

        let Err(not_found_missing) = unarchive_client_db(&conn, 999_999) else {
            panic!("expected NOT_FOUND when unarchiving missing client");
        };
        assert_eq!(not_found_missing.payload().code, "NOT_FOUND");

        // Unarchive archived client restores it
        let restored = unarchive_client_db(&conn, c2.id)?;
        assert_eq!(restored.id, c2.id);
        assert!(restored.archived_at.is_none());
        assert_eq!(list_clients_db(&conn, None)?.len(), 2);

        Ok(())
    }
}
