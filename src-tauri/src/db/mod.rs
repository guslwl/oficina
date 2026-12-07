pub mod migrations;

use std::path::Path;

use rusqlite::Connection;

use crate::error::AppResult;
use migrations::{CURRENT_SCHEMA_VERSION, MIGRATION_V1_SQL, MIGRATION_V2_SQL};

pub fn open_db(path: &Path) -> AppResult<Connection> {
    let mut conn = Connection::open(path)?;
    configure_connection(&conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

pub fn open_in_memory_db() -> AppResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    configure_connection(&conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

pub fn configure_connection(conn: &Connection) -> AppResult<()> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    Ok(())
}

pub fn run_migrations(conn: &mut Connection) -> AppResult<()> {
    let current_version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;

    if current_version < CURRENT_SCHEMA_VERSION {
        let tx = conn.transaction()?;
        if current_version < 1 {
            tx.execute_batch(MIGRATION_V1_SQL)?;
        }
        if current_version < 2 {
            tx.execute_batch(MIGRATION_V2_SQL)?;
        }
        tx.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION)?;
        tx.commit()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn table_columns(conn: &Connection, table: &str) -> AppResult<HashSet<String>> {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
        let mut cols = HashSet::new();
        for col in rows {
            cols.insert(col?);
        }
        Ok(cols)
    }

    #[test]
    fn in_memory_migration_creates_schema_fks_and_is_idempotent() -> AppResult<()> {
        let mut conn = open_in_memory_db()?;

        let version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version, 2);

        let fk_enabled: i64 = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!(fk_enabled, 1);

        let expected_tables: &[(&str, &[&str])] = &[
            (
                "clients",
                &[
                    "id",
                    "name",
                    "phone",
                    "document",
                    "email",
                    "notes",
                    "created_at",
                    "updated_at",
                    "archived_at",
                ],
            ),
            (
                "vehicles",
                &[
                    "id",
                    "client_id",
                    "plate",
                    "brand",
                    "model",
                    "year",
                    "color",
                    "mileage",
                    "notes",
                    "created_at",
                    "updated_at",
                    "archived_at",
                ],
            ),
            (
                "service_orders",
                &[
                    "id",
                    "vehicle_id",
                    "status",
                    "description",
                    "diagnosis",
                    "discount_cents",
                    "footer_notes",
                    "opened_at",
                    "due_at",
                    "completed_at",
                    "updated_at",
                    "archived_at",
                ],
            ),
            (
                "service_order_items",
                &[
                    "id",
                    "service_order_id",
                    "parent_item_id",
                    "kind",
                    "description",
                    "quantity",
                    "unit_price_cents",
                    "discount_cents",
                ],
            ),
            (
                "workshop_settings",
                &[
                    "id",
                    "legal_name",
                    "trade_name",
                    "cnpj",
                    "address",
                    "phone",
                    "email",
                    "updated_at",
                ],
            ),
        ];

        for (table, expected_cols) in expected_tables {
            let cols = table_columns(&conn, table)?;
            assert!(
                !cols.is_empty(),
                "expected table {table} to exist with columns"
            );
            for col in *expected_cols {
                assert!(cols.contains(*col), "table {table} missing column {col}");
            }
        }

        let settings_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM workshop_settings", [], |row| {
                row.get(0)
            })?;
        assert_eq!(settings_count, 1);

        // Idempotent re-run
        run_migrations(&mut conn)?;
        let version_after: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version_after, 2);

        Ok(())
    }

    #[test]
    fn migrates_v1_database_to_v2_and_cascades_parent_item_deletion() -> AppResult<()> {
        let mut conn = Connection::open_in_memory()?;
        configure_connection(&conn)?;
        conn.execute_batch(MIGRATION_V1_SQL)?;
        conn.pragma_update(None, "user_version", 1u32)?;

        conn.execute(
            "INSERT INTO clients (name, phone) VALUES ('João', '11999990000')",
            [],
        )?;
        let client_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO vehicles (client_id, plate, brand, model) VALUES (?1, 'ABC1D23', 'VW', 'Gol')",
            [client_id],
        )?;
        let vehicle_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO service_orders (vehicle_id, description) VALUES (?1, 'Revisão')",
            [vehicle_id],
        )?;
        let order_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO service_order_items (service_order_id, kind, description, quantity, unit_price_cents, discount_cents)
             VALUES (?1, 'service', 'Serviço legado v1', 1, 10000, 0)",
            [order_id],
        )?;
        let legacy_service_id = conn.last_insert_rowid();

        run_migrations(&mut conn)?;

        let version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version, 2);

        let cols = table_columns(&conn, "service_order_items")?;
        assert!(cols.contains("parent_item_id"));

        let legacy_parent: Option<i64> = conn.query_row(
            "SELECT parent_item_id FROM service_order_items WHERE id = ?1",
            [legacy_service_id],
            |row| row.get(0),
        )?;
        assert!(legacy_parent.is_none());

        // Insert child part linked to legacy service and verify ON DELETE CASCADE
        conn.execute(
            "INSERT INTO service_order_items (service_order_id, parent_item_id, kind, description, quantity, unit_price_cents, discount_cents)
             VALUES (?1, ?2, 'part', 'Peça vinculada', 2, 5000, 0)",
            rusqlite::params![order_id, legacy_service_id],
        )?;

        conn.execute(
            "DELETE FROM service_order_items WHERE id = ?1",
            [legacy_service_id],
        )?;
        let remaining: i64 = conn.query_row(
            "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
            [order_id],
            |row| row.get(0),
        )?;
        assert_eq!(remaining, 0);

        Ok(())
    }

    #[test]
    fn in_memory_enforces_foreign_keys_and_on_delete_cascade() -> AppResult<()> {
        let conn = open_in_memory_db()?;

        // Reject vehicle referencing missing client
        let bad_vehicle = conn.execute(
            "INSERT INTO vehicles (client_id, plate, brand, model) VALUES (999, 'ABC1234', 'Fiat', 'Uno')",
            [],
        );
        assert!(bad_vehicle.is_err());

        conn.execute(
            "INSERT INTO clients (name, phone) VALUES ('Maria', '11999999999')",
            [],
        )?;
        let client_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO vehicles (client_id, plate, brand, model) VALUES (?1, 'ABC1D23', 'VW', 'Gol')",
            [client_id],
        )?;
        let vehicle_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO service_orders (vehicle_id, description) VALUES (?1, 'Revisão')",
            [vehicle_id],
        )?;
        let order_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO service_order_items (service_order_id, kind, description, quantity, unit_price_cents, discount_cents)
             VALUES (?1, 'service', 'Troca de óleo', 1, 15000, 0)",
            [order_id],
        )?;

        let item_count_before: i64 = conn.query_row(
            "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
            [order_id],
            |row| row.get(0),
        )?;
        assert_eq!(item_count_before, 1);

        // Deleting service order cascades to service_order_items
        conn.execute("DELETE FROM service_orders WHERE id = ?1", [order_id])?;

        let item_count_after: i64 = conn.query_row(
            "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
            [order_id],
            |row| row.get(0),
        )?;
        assert_eq!(item_count_after, 0);

        Ok(())
    }

    #[test]
    fn file_backed_db_uses_wal_and_foreign_keys() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let db_path = dir.path().join("oficina.db");
        let conn = open_db(&db_path)?;

        let journal_mode: String =
            conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let fk_enabled: i64 = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!(fk_enabled, 1);

        Ok(())
    }
}
