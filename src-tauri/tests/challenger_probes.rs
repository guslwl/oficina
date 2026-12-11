use std::sync::{Arc, Barrier};
use std::thread;

use oficina_lib::commands::clients::{archive_client_db, create_client_db, list_clients_db};
use oficina_lib::commands::service_orders::{
    add_service_order_item_db, archive_service_order_db, create_service_order_db,
    get_service_order_detail_db, list_service_orders_db, remove_service_order_item_db,
    update_service_order_db, update_service_order_item_db, update_service_order_status_db,
};
use oficina_lib::commands::vehicles::{
    archive_vehicle_db, create_vehicle_db, list_vehicles_db, update_vehicle_db,
};
use oficina_lib::db::{open_db, open_in_memory_db};
use oficina_lib::error::AppError;
use oficina_lib::models::client::ClientInput;
use oficina_lib::models::service_order::{
    CreateServiceOrderInput, ServiceOrderItem, ServiceOrderItemDetails, ServiceOrderItemInput,
    ServiceOrderItemKind, ServiceOrderStatus, UpdateServiceOrderInput,
    compute_service_order_totals,
};
use oficina_lib::models::vehicle::{VehicleInput, normalize_plate};
use rusqlite::Connection;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn make_client(conn: &Connection, name: &str) -> Result<i64, AppError> {
    let client = create_client_db(
        conn,
        ClientInput {
            name: name.to_string(),
            phone: Some("11999990000".to_string()),
            document: None,
            email: None,
            notes: None,
        },
    )?;
    Ok(client.id)
}

fn make_vehicle(conn: &Connection, client_id: i64, plate: &str) -> Result<i64, AppError> {
    let vehicle = create_vehicle_db(
        conn,
        VehicleInput {
            client_id,
            plate: plate.to_string(),
            brand: "Volkswagen".to_string(),
            model: "Gol".to_string(),
            year: Some(2020),
            color: Some("Prata".to_string()),
            mileage: Some(40_000),
            notes: None,
        },
    )?;
    Ok(vehicle.id)
}

fn make_item(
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
        description: format!("Item {id}"),
        quantity,
        unit_price_cents,
        discount_cents,
        details: ServiceOrderItemDetails::default(),
    }
}

#[test]
fn plate_validation_edge_cases_whitespace_hyphens_and_unicode() -> TestResult {
    let valid_cases = [
        ("abc1234", "ABC1234"),
        ("ABC1234", "ABC1234"),
        ("abc-1234", "ABC1234"),
        ("  abc-1234  ", "ABC1234"),
        ("abc1d23", "ABC1D23"),
        ("  abc-1d23 ", "ABC1D23"),
        ("\tabc-1d23\n", "ABC1D23"),
    ];
    for (raw, expected) in valid_cases {
        assert_eq!(normalize_plate(raw)?, expected, "input: {raw:?}");
    }

    let invalid_cases = [
        "",
        "   ",
        " abc - 1d23 ",
        "ABC--1234",
        "A-BC1234",
        "AB-C1234",
        "ABC1-234",
        "1234ABC",
        "123-4ABC",
        "ABC1D2E",
        "AB1C234",
        "ABC\t1234",
        "ABC 1234",
        "ABC12345",
        "AB1234",
        "ÁBC1234",
        // Cyrillic A lookalike (U+0410)
        "\u{0410}BC1234",
        // Unicode minus / en-dash instead of ASCII hyphen
        "ABC\u{2212}1234",
        "ABC\u{2013}1234",
        "ABC1D23🚗",
    ];
    for raw in invalid_cases {
        let Err(err) = normalize_plate(raw) else {
            panic!("expected invalid plate {raw:?} to be rejected");
        };
        let payload = err.payload();
        assert_eq!(payload.code, "VALIDATION_ERROR", "input: {raw:?}");
        assert_eq!(payload.field.as_deref(), Some("plate"), "input: {raw:?}");
    }

    Ok(())
}

#[test]
fn update_vehicle_plate_allows_own_plate_and_blocks_archived_or_other_plate() -> TestResult {
    let conn = open_in_memory_db()?;
    let client_id = make_client(&conn, "Juliana")?;

    let v_archived = create_vehicle_db(
        &conn,
        VehicleInput {
            client_id,
            plate: "ARC-1234".to_string(),
            brand: "Fiat".to_string(),
            model: "Uno".to_string(),
            year: Some(2015),
            color: None,
            mileage: None,
            notes: None,
        },
    )?;
    archive_vehicle_db(&conn, v_archived.id)?;

    let v_active = create_vehicle_db(
        &conn,
        VehicleInput {
            client_id,
            plate: "ACT1B23".to_string(),
            brand: "Toyota".to_string(),
            model: "Yaris".to_string(),
            year: Some(2022),
            color: None,
            mileage: None,
            notes: None,
        },
    )?;

    // Updating keeping own plate (reformatted with lowercase + hyphen) must succeed
    let updated_same = update_vehicle_db(
        &conn,
        v_active.id,
        VehicleInput {
            client_id,
            plate: " act-1b23 ".to_string(),
            brand: "Toyota".to_string(),
            model: "Yaris XLS".to_string(),
            year: Some(2022),
            color: Some("Branco".to_string()),
            mileage: Some(12_000),
            notes: None,
        },
    )?;
    assert_eq!(updated_same.plate, "ACT1B23");
    assert_eq!(updated_same.model, "Yaris XLS");

    // Updating active vehicle's plate to an archived vehicle's plate must fail CONFLICT
    let Err(conflict_err) = update_vehicle_db(
        &conn,
        v_active.id,
        VehicleInput {
            client_id,
            plate: "arc1234".to_string(),
            brand: "Toyota".to_string(),
            model: "Yaris XLS".to_string(),
            year: Some(2022),
            color: None,
            mileage: None,
            notes: None,
        },
    ) else {
        panic!("expected CONFLICT when updating plate to an archived vehicle's plate");
    };
    let payload = conflict_err.payload();
    assert_eq!(payload.code, "CONFLICT");
    assert_eq!(payload.field.as_deref(), Some("plate"));

    // Updating an archived vehicle itself must fail NOT_FOUND
    let Err(not_found_err) = update_vehicle_db(
        &conn,
        v_archived.id,
        VehicleInput {
            client_id,
            plate: "NEW9Z99".to_string(),
            brand: "Fiat".to_string(),
            model: "Uno".to_string(),
            year: None,
            color: None,
            mileage: None,
            notes: None,
        },
    ) else {
        panic!("expected NOT_FOUND when updating archived vehicle");
    };
    assert_eq!(not_found_err.payload().code, "NOT_FOUND");

    Ok(())
}

#[test]
fn integer_cents_overflow_and_discount_boundaries_and_differential_vectors() -> TestResult {
    // 1. i64::MAX multiplication overflow
    let mul_overflow = vec![make_item(1, ServiceOrderItemKind::Part, i64::MAX, 2, 0)];
    let Err(err) = compute_service_order_totals(&mul_overflow, 0) else {
        panic!("expected overflow error on quantity * unit_price_cents");
    };
    assert_eq!(err.payload().code, "VALIDATION_ERROR");
    assert_eq!(err.payload().field.as_deref(), Some("unitPriceCents"));

    let mul_overflow_input = ServiceOrderItemInput {
        kind: ServiceOrderItemKind::Part,
        description: "Peça cara".to_string(),
        quantity: 2,
        unit_price_cents: i64::MAX,
        discount_cents: None,
        parent_item_id: None,
        parent_item_index: None,
        details: ServiceOrderItemDetails::default(),
    };
    let Err(input_err) = mul_overflow_input.validate_and_normalize() else {
        panic!("expected overflow error on ServiceOrderItemInput");
    };
    assert_eq!(input_err.payload().code, "VALIDATION_ERROR");

    // 2. Single item at exact i64::MAX succeeds, adding 1 cent overflows checked_add
    let exact_max = vec![make_item(1, ServiceOrderItemKind::Service, 1, i64::MAX, 0)];
    let max_totals = compute_service_order_totals(&exact_max, 0)?;
    assert_eq!(max_totals.gross_items_cents, i64::MAX);
    assert_eq!(max_totals.total_cents, i64::MAX);

    let max_with_full_order_discount = compute_service_order_totals(&exact_max, i64::MAX)?;
    assert_eq!(max_with_full_order_discount.total_cents, 0);

    let add_overflow = vec![
        make_item(1, ServiceOrderItemKind::Service, 1, i64::MAX, 0),
        make_item(2, ServiceOrderItemKind::Part, 1, 1, 0),
    ];
    let Err(add_err) = compute_service_order_totals(&add_overflow, 0) else {
        panic!("expected overflow error on gross_items_cents accumulation");
    };
    assert_eq!(add_err.payload().code, "VALIDATION_ERROR");
    assert_eq!(add_err.payload().field.as_deref(), Some("totalCents"));

    // 3. discount_cents == line_gross is allowed and produces line_net == 0
    let full_line_discount = vec![make_item(1, ServiceOrderItemKind::Part, 3, 2_500, 7_500)];
    let zeroed_totals = compute_service_order_totals(&full_line_discount, 0)?;
    assert_eq!(zeroed_totals.gross_items_cents, 7_500);
    assert_eq!(zeroed_totals.items_discount_cents, 7_500);
    assert_eq!(zeroed_totals.items_subtotal_cents, 0);
    assert_eq!(zeroed_totals.parts_total_cents, 0);
    assert_eq!(zeroed_totals.total_cents, 0);

    // 4. discount_cents > line_gross is rejected
    let excess_line_discount = vec![make_item(1, ServiceOrderItemKind::Part, 3, 2_500, 7_501)];
    let Err(disc_err) = compute_service_order_totals(&excess_line_discount, 0) else {
        panic!("expected error when item discount_cents > line_gross");
    };
    assert_eq!(disc_err.payload().code, "VALIDATION_ERROR");
    assert_eq!(disc_err.payload().field.as_deref(), Some("discountCents"));

    // 5. OS discount_cents > items_subtotal_cents clamps total_cents to 0 (never negative)
    let small_items = vec![make_item(1, ServiceOrderItemKind::Service, 1, 4_200, 200)];
    let clamped = compute_service_order_totals(&small_items, 9_999)?;
    assert_eq!(clamped.items_subtotal_cents, 4_000);
    assert_eq!(clamped.order_discount_cents, 9_999);
    assert_eq!(clamped.total_cents, 0);

    // 6. Differential vector shared with src/challenger.test.tsx (exact match check)
    let diff_items = vec![
        make_item(1, ServiceOrderItemKind::Service, 3, 12_505, 515), // 37515 - 515 = 37000
        make_item(2, ServiceOrderItemKind::Part, 2, 4_999, 998),     // 9998 - 998 = 9000
        make_item(3, ServiceOrderItemKind::Part, 1, 1_000, 1_000),   // 1000 - 1000 = 0
    ];
    let diff_totals = compute_service_order_totals(&diff_items, 2_500)?;
    assert_eq!(diff_totals.gross_items_cents, 48_513);
    assert_eq!(diff_totals.items_discount_cents, 2_513);
    assert_eq!(diff_totals.items_subtotal_cents, 46_000);
    assert_eq!(diff_totals.order_discount_cents, 2_500);
    assert_eq!(diff_totals.total_cents, 43_500);
    assert_eq!(diff_totals.services_total_cents, 37_000);
    assert_eq!(diff_totals.parts_total_cents, 9_000);

    Ok(())
}

#[test]
fn create_service_order_rolls_back_atomically_when_item_two_fails() -> TestResult {
    let mut conn = open_in_memory_db()?;
    let client_id = make_client(&conn, "Marcos")?;
    let vehicle_id = make_vehicle(&conn, client_id, "ROL1L23")?;

    // Case A: item #2 fails pre-tx validation (discount > gross)
    let pre_tx_fail = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "Ordem abortada A".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Item 1 válido".to_string(),
                    quantity: 1,
                    unit_price_cents: 10_000,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Part,
                    description: "Item 2 inválido".to_string(),
                    quantity: 1,
                    unit_price_cents: 5_000,
                    discount_cents: Some(5_001),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
            ],
        },
    );
    assert!(pre_tx_fail.is_err());

    // Case B: item #1 and #2 pass individual validation, but sum overflows inside tx
    let in_tx_fail = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "Ordem abortada B".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Item 1 max".to_string(),
                    quantity: 1,
                    unit_price_cents: i64::MAX,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Part,
                    description: "Item 2 overflow".to_string(),
                    quantity: 1,
                    unit_price_cents: 1,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
            ],
        },
    );
    let Err(tx_err) = in_tx_fail else {
        panic!("expected in-tx overflow to fail and rollback");
    };
    assert_eq!(tx_err.payload().code, "VALIDATION_ERROR");

    let order_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM service_orders", [], |row| row.get(0))?;
    let item_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM service_order_items", [], |row| {
            row.get(0)
        })?;
    assert_eq!(order_count, 0, "service_orders header must be rolled back");
    assert_eq!(
        item_count, 0,
        "service_order_items must be rolled back atomically"
    );

    Ok(())
}

#[test]
fn add_service_order_item_rolls_back_on_total_overflow() -> TestResult {
    let mut conn = open_in_memory_db()?;
    let client_id = make_client(&conn, "Marcos B")?;
    let vehicle_id = make_vehicle(&conn, client_id, "ROL2L23")?;

    let valid_os = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "OS válida".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Service,
                description: "Base max".to_string(),
                quantity: 1,
                unit_price_cents: i64::MAX,
                discount_cents: Some(0),
                parent_item_id: None,
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            }],
        },
    )?;

    let add_overflow = add_service_order_item_db(
        &mut conn,
        valid_os.order.id,
        ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Part,
            description: "Extra 1 cent".to_string(),
            quantity: 1,
            unit_price_cents: 1,
            discount_cents: Some(0),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        },
    );
    assert!(add_overflow.is_err());
    let detail_after = get_service_order_detail_db(&conn, valid_os.order.id)?;
    assert_eq!(detail_after.items.len(), 1);

    Ok(())
}

#[test]
fn archived_service_order_blocks_item_and_status_mutations() -> TestResult {
    let mut conn = open_in_memory_db()?;
    let client_id = make_client(&conn, "Beatriz")?;
    let vehicle_id = make_vehicle(&conn, client_id, "DEL1A23")?;
    let os = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "Troca de embreagem".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Service,
                description: "Mão de obra".to_string(),
                quantity: 1,
                unit_price_cents: 50_000,
                discount_cents: Some(0),
                parent_item_id: None,
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            }],
        },
    )?;
    let item_id = os.items[0].id;

    archive_service_order_db(&conn, os.order.id)?;
    let Err(err) = archive_service_order_db(&conn, os.order.id) else {
        panic!("expected NOT_FOUND on second archive");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    let Err(err) = add_service_order_item_db(
        &mut conn,
        os.order.id,
        ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Part,
            description: "Rolamento".to_string(),
            quantity: 1,
            unit_price_cents: 8_000,
            discount_cents: Some(0),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        },
    ) else {
        panic!("expected NOT_FOUND adding item to archived OS");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    let Err(err) = update_service_order_item_db(
        &mut conn,
        item_id,
        ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Service,
            description: "Mão de obra alterada".to_string(),
            quantity: 1,
            unit_price_cents: 60_000,
            discount_cents: Some(0),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        },
    ) else {
        panic!("expected NOT_FOUND updating item on archived OS");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    let Err(err) = remove_service_order_item_db(&mut conn, item_id) else {
        panic!("expected NOT_FOUND removing item on archived OS");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    let Err(err) =
        update_service_order_status_db(&conn, os.order.id, ServiceOrderStatus::Completed)
    else {
        panic!("expected NOT_FOUND updating status on archived OS");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    let Err(err) = update_service_order_db(
        &mut conn,
        os.order.id,
        UpdateServiceOrderInput {
            vehicle_id: None,
            status: ServiceOrderStatus::Open,
            description: "Tentativa".to_string(),
            diagnosis: None,
            discount_cents: 0,
            footer_notes: None,
            due_at: None,
            items: None,
        },
    ) else {
        panic!("expected NOT_FOUND updating archived OS");
    };
    assert_eq!(err.payload().code, "NOT_FOUND");

    Ok(())
}

#[test]
fn soft_delete_archival_guard_chain_and_archived_parent_rejections() -> TestResult {
    let mut conn = open_in_memory_db()?;
    let client_id = make_client(&conn, "Beatriz B")?;
    let vehicle_id = make_vehicle(&conn, client_id, "DEL2A23")?;
    let os = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "Revisão".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![],
        },
    )?;

    let Err(err) = archive_client_db(&conn, client_id) else {
        panic!("expected CONFLICT archiving client with active vehicle");
    };
    assert_eq!(err.payload().code, "CONFLICT");

    let Err(err) = archive_vehicle_db(&conn, vehicle_id) else {
        panic!("expected CONFLICT archiving vehicle with active OS");
    };
    assert_eq!(err.payload().code, "CONFLICT");

    archive_service_order_db(&conn, os.order.id)?;
    archive_vehicle_db(&conn, vehicle_id)?;

    let Err(err) = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "OS em veículo arquivado".to_string(),
            diagnosis: None,
            discount_cents: None,
            footer_notes: None,
            due_at: None,
            items: vec![],
        },
    ) else {
        panic!("expected VALIDATION_ERROR creating OS for archived vehicle");
    };
    assert_eq!(err.payload().code, "VALIDATION_ERROR");
    assert_eq!(err.payload().field.as_deref(), Some("vehicleId"));

    archive_client_db(&conn, client_id)?;
    let Err(err) = create_vehicle_db(
        &conn,
        VehicleInput {
            client_id,
            plate: "NEW1A23".to_string(),
            brand: "Ford".to_string(),
            model: "Fiesta".to_string(),
            year: Some(2019),
            color: None,
            mileage: None,
            notes: None,
        },
    ) else {
        panic!("expected VALIDATION_ERROR creating vehicle for archived client");
    };
    assert_eq!(err.payload().code, "VALIDATION_ERROR");
    assert_eq!(err.payload().field.as_deref(), Some("clientId"));

    Ok(())
}

#[test]
fn search_like_wildcards_are_escaped_properly() -> TestResult {
    let mut conn = open_in_memory_db()?;
    let c1 = create_client_db(
        &conn,
        ClientInput {
            name: "Oficina 100% Top".to_string(),
            phone: None,
            document: None,
            email: None,
            notes: None,
        },
    )?;
    let _c2 = create_client_db(
        &conn,
        ClientInput {
            name: "João Normal".to_string(),
            phone: None,
            document: None,
            email: None,
            notes: None,
        },
    )?;
    let v1 = make_vehicle(&conn, c1.id, "ESC1A23")?;
    let _os1 = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id: v1,
            description: "Desconto_50% especial".to_string(),
            diagnosis: None,
            discount_cents: None,
            footer_notes: None,
            due_at: None,
            items: vec![],
        },
    )?;

    let matched_clients = list_clients_db(&conn, Some("%".to_string()))?;
    assert_eq!(matched_clients.len(), 1);
    assert_eq!(matched_clients[0].id, c1.id);

    let matched_vehicles = list_vehicles_db(&conn, None, Some("%".to_string()))?;
    assert_eq!(matched_vehicles.len(), 1);
    assert_eq!(matched_vehicles[0].vehicle.id, v1);

    let matched_orders = list_service_orders_db(&conn, None, Some("_50%".to_string()))?;
    assert_eq!(matched_orders.len(), 1);

    Ok(())
}

#[test]
fn file_backed_wal_concurrent_readers_and_writer_succeed_without_busy() -> TestResult {
    let dir = tempfile::tempdir()?;
    let db_path = Arc::new(dir.path().join("concurrent.db"));

    // Seed initial client + vehicle so all connections open an already-migrated WAL DB
    let (client_id, vehicle_id) = {
        let conn = open_db(&db_path)?;
        let journal: String = conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        assert_eq!(journal.to_lowercase(), "wal");
        let cid = make_client(&conn, "Cliente Concorrente")?;
        let vid = make_vehicle(&conn, cid, "WAL1C23")?;
        (cid, vid)
    };

    let barrier = Arc::new(Barrier::new(4));
    let mut handles = Vec::new();

    // 1 writer thread creating 20 service orders
    {
        let path = Arc::clone(&db_path);
        let b = Arc::clone(&barrier);
        handles.push(thread::spawn(move || -> Result<(), String> {
            let mut conn = open_db(&path).map_err(|e| e.to_string())?;
            b.wait();
            for i in 0..20 {
                create_service_order_db(
                    &mut conn,
                    CreateServiceOrderInput {
                        vehicle_id,
                        description: format!("OS WAL #{i}"),
                        diagnosis: None,
                        discount_cents: Some(0),
                        footer_notes: None,
                        due_at: None,
                        items: vec![ServiceOrderItemInput {
                            kind: ServiceOrderItemKind::Service,
                            description: "Serviço".to_string(),
                            quantity: 1,
                            unit_price_cents: 5_000,
                            discount_cents: Some(0),
                            parent_item_id: None,
                            parent_item_index: None,
                            details: ServiceOrderItemDetails::default(),
                        }],
                    },
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(())
        }));
    }

    // 3 concurrent reader threads listing clients/vehicles/service_orders while writer writes
    for _ in 0..3 {
        let path = Arc::clone(&db_path);
        let b = Arc::clone(&barrier);
        handles.push(thread::spawn(move || -> Result<(), String> {
            let conn = open_db(&path).map_err(|e| e.to_string())?;
            b.wait();
            for _ in 0..30 {
                let clients = list_clients_db(&conn, None).map_err(|e| e.to_string())?;
                assert!(clients.iter().any(|c| c.id == client_id));
                let _orders =
                    list_service_orders_db(&conn, None, None).map_err(|e| e.to_string())?;
            }
            Ok(())
        }));
    }

    for handle in handles {
        let res = handle
            .join()
            .map_err(|_| "worker thread panicked".to_string())?;
        res?;
    }

    let verify_conn = open_db(&db_path)?;
    let orders = list_service_orders_db(&verify_conn, None, None)?;
    assert_eq!(orders.len(), 20);

    Ok(())
}
