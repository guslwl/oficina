pub mod migrations;

use std::collections::HashSet;
use std::io::Read;
use std::path::Path;

use rusqlite::{Connection, OpenFlags};

use crate::error::{AppError, AppResult};
use migrations::{CURRENT_SCHEMA_VERSION, MIGRATION_V1_SQL, MIGRATION_V2_SQL, MIGRATION_V3_SQL};

const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";
const REQUIRED_TABLES: [&str; 5] = [
    "clients",
    "vehicles",
    "service_orders",
    "service_order_items",
    "workshop_settings",
];

pub fn open_db(path: &Path) -> AppResult<Connection> {
    let mut conn = Connection::open(path)?;
    configure_connection(&conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

pub fn checkpoint_wal(conn: &Connection) {
    let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
}

pub fn open_existing_db(path: &Path) -> AppResult<Connection> {
    if !path.is_file() {
        return Err(AppError::not_found(
            "Arquivo de banco de dados não encontrado.",
        ));
    }

    let mut file = std::fs::File::open(path).map_err(|err| {
        AppError::validation_general(format!(
            "Não foi possível ler o arquivo de banco de dados: {err}"
        ))
    })?;
    let mut header = [0_u8; 16];
    if file.read_exact(&mut header).is_err() || &header != SQLITE_HEADER {
        return Err(AppError::validation_general(
            "O arquivo selecionado não é um banco de dados SQLite válido.",
        ));
    }
    drop(file);

    let mut conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;

    let quick_check: String = conn
        .pragma_query_value(None, "quick_check", |row| row.get(0))
        .map_err(|_| {
            AppError::validation_general(
                "O arquivo selecionado não é um banco de dados SQLite válido.",
            )
        })?;
    if !quick_check.eq_ignore_ascii_case("ok") {
        return Err(AppError::validation_general(
            "O arquivo de banco de dados selecionado está corrompido.",
        ));
    }

    let version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version > CURRENT_SCHEMA_VERSION {
        return Err(AppError::validation_general(format!(
            "Este banco foi criado em uma versão mais recente do aplicativo (versão {version}). Atualize o aplicativo para abri-lo."
        )));
    }
    if version == 0 {
        return Err(AppError::validation_general(
            "Este arquivo SQLite não corresponde a um banco de dados do sistema Oficina.",
        ));
    }

    let existing_tables = {
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut tables = HashSet::new();
        for row in rows {
            tables.insert(row?);
        }
        tables
    };

    if !REQUIRED_TABLES
        .iter()
        .all(|table| existing_tables.contains(*table))
    {
        return Err(AppError::validation_general(
            "Este arquivo SQLite não corresponde a um banco de dados do sistema Oficina.",
        ));
    }

    configure_connection(&conn)?;
    run_migrations(&mut conn)?;
    Ok(conn)
}

pub fn create_new_db(path: &Path) -> AppResult<Connection> {
    if path.as_os_str().is_empty() {
        return Err(AppError::validation_general(
            "Informe um caminho válido para o novo banco de dados.",
        ));
    }
    if path.exists() {
        return Err(AppError::conflict(
            "Já existe um arquivo neste caminho. Escolha outro nome ou use 'Abrir outro banco de dados'.",
        ));
    }
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::database(format!(
                "Não foi possível criar a pasta do banco de dados: {err}"
            ))
        })?;
    }

    open_db(path)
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
        if current_version < 3 {
            tx.execute_batch(MIGRATION_V3_SQL)?;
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
        assert_eq!(version, 3);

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
        assert_eq!(version_after, 3);

        Ok(())
    }

    #[test]
    fn migrates_v1_database_and_cascades_parent_item_deletion() -> AppResult<()> {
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
        assert_eq!(version, 3);

        let cols = table_columns(&conn, "service_order_items")?;
        assert!(cols.contains("parent_item_id"));

        let legacy_item = conn.query_row(
            "SELECT parent_item_id, side, position, customer_supplied, is_used
             FROM service_order_items WHERE id = ?1",
            [legacy_service_id],
            |row| {
                Ok((
                    row.get::<_, Option<i64>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, bool>(3)?,
                    row.get::<_, bool>(4)?,
                ))
            },
        )?;
        assert_eq!(legacy_item, (None, None, None, false, false));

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

    #[test]
    fn open_existing_db_validates_and_migrates_safely() -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;

        // 1. Missing file -> NOT_FOUND and not created
        let missing_path = dir.path().join("missing.db");
        let Err(missing_err) = open_existing_db(&missing_path) else {
            return Err("expected missing file error".into());
        };
        assert_eq!(missing_err.payload().code, "NOT_FOUND");
        assert!(!missing_path.exists());

        // 2. Non-SQLite file -> VALIDATION_ERROR and contents untouched
        let text_path = dir.path().join("notes.db");
        std::fs::write(&text_path, b"not a sqlite database at all")?;
        let Err(text_err) = open_existing_db(&text_path) else {
            return Err("expected non-sqlite rejection".into());
        };
        assert_eq!(text_err.payload().code, "VALIDATION_ERROR");
        assert_eq!(std::fs::read(&text_path)?, b"not a sqlite database at all");

        // 3. Foreign SQLite DB -> VALIDATION_ERROR and not mutated
        let foreign_path = dir.path().join("foreign.db");
        {
            let foreign_conn = Connection::open(&foreign_path)?;
            foreign_conn.execute_batch("CREATE TABLE other_app (id INTEGER PRIMARY KEY);")?;
        }
        let Err(foreign_err) = open_existing_db(&foreign_path) else {
            return Err("expected foreign sqlite rejection".into());
        };
        assert_eq!(foreign_err.payload().code, "VALIDATION_ERROR");
        {
            let foreign_check = Connection::open(&foreign_path)?;
            let version: u32 =
                foreign_check.pragma_query_value(None, "user_version", |row| row.get(0))?;
            assert_eq!(version, 0);
        }

        // 4. Future schema version -> VALIDATION_ERROR
        let future_path = dir.path().join("future.db");
        {
            let future_conn = open_db(&future_path)?;
            future_conn.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION + 1)?;
        }
        let Err(future_err) = open_existing_db(&future_path) else {
            return Err("expected future schema rejection".into());
        };
        assert_eq!(future_err.payload().code, "VALIDATION_ERROR");

        // 5. Valid v1 DB -> migrates to the current schema
        let v1_path = dir.path().join("legacy_v1.db");
        {
            let v1_conn = Connection::open(&v1_path)?;
            v1_conn.execute_batch(MIGRATION_V1_SQL)?;
            v1_conn.pragma_update(None, "user_version", 1u32)?;
        }
        let migrated = open_existing_db(&v1_path)?;
        let migrated_version: u32 =
            migrated.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(migrated_version, CURRENT_SCHEMA_VERSION);

        Ok(())
    }

    #[test]
    fn create_new_db_initializes_schema_and_rejects_existing_file()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let new_path = dir.path().join("nested").join("filial.db");

        let conn = create_new_db(&new_path)?;
        let version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        assert_eq!(version, CURRENT_SCHEMA_VERSION);
        drop(conn);

        let Err(conflict_err) = create_new_db(&new_path) else {
            return Err("expected conflict on existing file".into());
        };
        assert_eq!(conflict_err.payload().code, "CONFLICT");

        Ok(())
    }
}
