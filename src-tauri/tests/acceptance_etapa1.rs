use oficina_lib::commands::clients::{
    archive_client_db, create_client_db, get_client_db, list_clients_db, update_client_db,
};
use oficina_lib::commands::dashboard::get_dashboard_summary_db;
use oficina_lib::commands::service_orders::{
    add_service_order_item_db, archive_service_order_db, create_service_order_db,
    get_service_order_detail_db, list_service_orders_db, remove_service_order_item_db,
    update_service_order_db, update_service_order_item_db, update_service_order_status_db,
};
use oficina_lib::commands::settings::{get_workshop_settings_db, update_workshop_settings_db};
use oficina_lib::commands::vehicles::{
    archive_vehicle_db, create_vehicle_db, get_vehicle_db, list_vehicles_db, update_vehicle_db,
};
use oficina_lib::db::{open_db, open_in_memory_db, run_migrations};
use oficina_lib::models::client::ClientInput;
use oficina_lib::models::dashboard::DashboardSummary;
use oficina_lib::models::service_order::{
    CreateServiceOrderInput, ServiceOrderDetail, ServiceOrderItemDetails, ServiceOrderItemInput,
    ServiceOrderItemKind, ServiceOrderStatus, UpdateServiceOrderInput,
};
use oficina_lib::models::settings::UpdateWorkshopSettingsInput;
use oficina_lib::models::vehicle::VehicleInput;
use rusqlite::Connection;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn verify_workshop_settings(conn: &Connection) -> TestResult {
    let updated_settings = update_workshop_settings_db(
        conn,
        UpdateWorkshopSettingsInput {
            legal_name: "  Auto Mecânica Progresso Ltda  ".to_string(),
            trade_name: Some("  Oficina Progresso  ".to_string()),
            cnpj: " 12.345.678/0001-90 ".to_string(),
            address: " Av. Brasil, 1500 - Curitiba/PR ".to_string(),
            phone: " (41) 3333-9999 ".to_string(),
            email: Some(" contato@progresso.com.br ".to_string()),
        },
    )?;
    assert_eq!(updated_settings.legal_name, "Auto Mecânica Progresso Ltda");
    assert_eq!(
        updated_settings.trade_name.as_deref(),
        Some("Oficina Progresso")
    );

    let settings_json = serde_json::to_value(&updated_settings)?;
    assert_eq!(settings_json["legalName"], "Auto Mecânica Progresso Ltda");
    assert_eq!(settings_json["tradeName"], "Oficina Progresso");
    assert_eq!(settings_json["cnpj"], "12.345.678/0001-90");
    assert!(settings_json.get("updatedAt").is_some());
    assert_eq!(get_workshop_settings_db(conn)?, updated_settings);
    Ok(())
}

fn setup_client_and_vehicles(conn: &Connection) -> Result<i64, Box<dyn std::error::Error>> {
    let client = create_client_db(
        conn,
        ClientInput {
            name: "  Ana Beatriz Ferreira  ".to_string(),
            phone: Some("(41) 99999-1234".to_string()),
            document: Some("123.456.789-00".to_string()),
            email: Some("ana@exemplo.com".to_string()),
            notes: Some("Prefere contato por WhatsApp".to_string()),
        },
    )?;
    assert_eq!(list_clients_db(conn, Some("Beatriz".to_string()))?.len(), 1);

    let updated_client = update_client_db(
        conn,
        client.id,
        ClientInput {
            name: "Ana Beatriz F. Lima".to_string(),
            phone: Some("(41) 98888-0000".to_string()),
            document: Some("123.456.789-00".to_string()),
            email: Some("ana.lima@exemplo.com".to_string()),
            notes: None,
        },
    )?;
    assert_eq!(updated_client.name, "Ana Beatriz F. Lima");

    let invalid_plate_res = create_vehicle_db(
        conn,
        VehicleInput {
            client_id: client.id,
            plate: "INVALID1".to_string(),
            brand: "Fiat".to_string(),
            model: "Uno".to_string(),
            year: Some(2015),
            color: None,
            mileage: None,
            notes: None,
        },
    );
    let Err(invalid_err) = invalid_plate_res else {
        panic!("expected invalid plate to fail validation");
    };
    assert_eq!(invalid_err.payload().code, "VALIDATION_ERROR");
    assert_eq!(invalid_err.payload().field.as_deref(), Some("plate"));

    let legacy_vehicle = create_vehicle_db(
        conn,
        VehicleInput {
            client_id: client.id,
            plate: "abc-1234".to_string(),
            brand: "Volkswagen".to_string(),
            model: "Gol 1.6".to_string(),
            year: Some(2018),
            color: Some("Prata".to_string()),
            mileage: Some(65_000),
            notes: None,
        },
    )?;
    assert_eq!(legacy_vehicle.plate, "ABC1234");

    let mercosul_vehicle = create_vehicle_db(
        conn,
        VehicleInput {
            client_id: client.id,
            plate: "bra-2e19".to_string(),
            brand: "Toyota".to_string(),
            model: "Corolla".to_string(),
            year: Some(2023),
            color: Some("Branco".to_string()),
            mileage: Some(18_500),
            notes: Some("Revisão na garantia".to_string()),
        },
    )?;
    assert_eq!(mercosul_vehicle.plate, "BRA2E19");

    let updated_vehicle = update_vehicle_db(
        conn,
        mercosul_vehicle.id,
        VehicleInput {
            client_id: client.id,
            plate: "BRA2E19".to_string(),
            brand: "Toyota".to_string(),
            model: "Corolla XEi".to_string(),
            year: Some(2023),
            color: Some("Branco Pérola".to_string()),
            mileage: Some(19_200),
            notes: None,
        },
    )?;
    assert_eq!(updated_vehicle.mileage, Some(19_200));

    let vehicles_for_client = list_vehicles_db(conn, Some(client.id), Some("BRA2E19".to_string()))?;
    assert_eq!(vehicles_for_client.len(), 1);
    assert_eq!(vehicles_for_client[0].client_name, "Ana Beatriz F. Lima");

    Ok(mercosul_vehicle.id)
}

fn verify_order_items_and_status_transitions(
    conn: &mut Connection,
    order_id: i64,
    vehicle_id: i64,
) -> TestResult {
    let after_add = add_service_order_item_db(
        conn,
        order_id,
        ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Part,
            description: "Óleo 0W20 1L".to_string(),
            quantity: 4,
            unit_price_cents: 6_000,
            discount_cents: Some(0),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        },
    )?;
    assert_eq!(after_add.items.len(), 3);
    assert_eq!(after_add.totals.total_cents, 54_500);

    let added_item_id = after_add.items[2].id;
    let after_item_update = update_service_order_item_db(
        conn,
        added_item_id,
        ServiceOrderItemInput {
            kind: ServiceOrderItemKind::Part,
            description: "Óleo 0W20 Sintético 1L".to_string(),
            quantity: 4,
            unit_price_cents: 6_500,
            discount_cents: Some(1_000),
            parent_item_id: None,
            parent_item_index: None,
            details: ServiceOrderItemDetails::default(),
        },
    )?;
    assert_eq!(after_item_update.totals.total_cents, 55_500);

    let after_remove = remove_service_order_item_db(conn, added_item_id)?;
    assert_eq!(after_remove.items.len(), 2);
    assert_eq!(after_remove.totals.total_cents, 30_500);

    let completed = update_service_order_status_db(conn, order_id, ServiceOrderStatus::Completed)?;
    let Some(first_completed_at) = completed.completed_at else {
        panic!("expected completed_at to be populated on completion");
    };

    let still_completed = update_service_order_db(
        conn,
        order_id,
        UpdateServiceOrderInput {
            vehicle_id: Some(vehicle_id),
            status: ServiceOrderStatus::Completed,
            description: "Revisão dos 20.000 km concluída".to_string(),
            diagnosis: Some("Tudo verificado".to_string()),
            discount_cents: 2_000,
            footer_notes: Some("Garantia de 90 dias para mão de obra.".to_string()),
            due_at: Some("2026-12-10".to_string()),
            items: None,
        },
    )?;
    assert_eq!(
        still_completed.order.completed_at.as_deref(),
        Some(first_completed_at.as_str())
    );

    let reopened =
        update_service_order_status_db(conn, order_id, ServiceOrderStatus::WaitingParts)?;
    assert_eq!(reopened.status, ServiceOrderStatus::WaitingParts);
    assert!(reopened.completed_at.is_none());

    Ok(())
}

#[test]
fn end_to_end_workshop_workflow_in_memory_and_json_roundtrips() -> TestResult {
    let mut conn = open_in_memory_db()?;

    let user_version: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    assert_eq!(user_version, 3);

    let fk_enabled: i64 = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
    assert_eq!(fk_enabled, 1);

    verify_workshop_settings(&conn)?;
    let vehicle_id = setup_client_and_vehicles(&conn)?;

    let created_os = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id,
            description: "Revisão dos 20.000 km".to_string(),
            diagnosis: Some("Filtros saturados e alinhamento fora do padrão".to_string()),
            discount_cents: Some(2_000),
            footer_notes: Some("Garantia de 90 dias para mão de obra.".to_string()),
            due_at: Some("2026-12-10".to_string()),
            items: vec![
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Mão de obra revisão".to_string(),
                    quantity: 1,
                    unit_price_cents: 25_000,
                    discount_cents: Some(1_000),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
                ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Part,
                    description: "Filtro de óleo".to_string(),
                    quantity: 2,
                    unit_price_cents: 4_500,
                    discount_cents: Some(500),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                },
            ],
        },
    )?;
    assert_eq!(created_os.totals.gross_items_cents, 34_000);
    assert_eq!(created_os.totals.items_discount_cents, 1_500);
    assert_eq!(created_os.totals.items_subtotal_cents, 32_500);
    assert_eq!(created_os.totals.order_discount_cents, 2_000);
    assert_eq!(created_os.totals.total_cents, 30_500);
    assert_eq!(created_os.totals.services_total_cents, 24_000);
    assert_eq!(created_os.totals.parts_total_cents, 8_500);
    assert_eq!(created_os.order.status, ServiceOrderStatus::Open);
    assert!(created_os.order.completed_at.is_none());

    verify_order_items_and_status_transitions(&mut conn, created_os.order.id, vehicle_id)?;

    let detail = get_service_order_detail_db(&conn, created_os.order.id)?;
    let detail_json = serde_json::to_string(&detail)?;
    let detail_roundtrip: ServiceOrderDetail = serde_json::from_str(&detail_json)?;
    assert_eq!(detail_roundtrip, detail);

    let summary = get_dashboard_summary_db(&conn)?;
    assert_eq!(summary.active_clients_count, 1);
    assert_eq!(summary.active_vehicles_count, 2);
    assert_eq!(summary.waiting_parts_count, 1);
    assert_eq!(summary.recent_orders.len(), 1);

    let summary_json = serde_json::to_string(&summary)?;
    let summary_roundtrip: DashboardSummary = serde_json::from_str(&summary_json)?;
    assert_eq!(summary_roundtrip, summary);

    let filtered_orders = list_service_orders_db(
        &conn,
        Some(ServiceOrderStatus::WaitingParts),
        Some("BRA2E19".to_string()),
    )?;
    assert_eq!(filtered_orders.len(), 1);
    assert_eq!(filtered_orders[0].total_cents, 30_500);

    Ok(())
}

#[test]
fn plate_uniqueness_and_soft_delete_archival_guards() -> TestResult {
    let mut conn = open_in_memory_db()?;

    let client = create_client_db(
        &conn,
        ClientInput {
            name: "Carlos Mendes".to_string(),
            phone: Some("11999990000".to_string()),
            document: None,
            email: None,
            notes: None,
        },
    )?;
    let vehicle = create_vehicle_db(
        &conn,
        VehicleInput {
            client_id: client.id,
            plate: "XYZ-9876".to_string(),
            brand: "Chevrolet".to_string(),
            model: "Onix".to_string(),
            year: Some(2020),
            color: None,
            mileage: None,
            notes: None,
        },
    )?;
    let os = create_service_order_db(
        &mut conn,
        CreateServiceOrderInput {
            vehicle_id: vehicle.id,
            description: "Troca de correia".to_string(),
            diagnosis: None,
            discount_cents: Some(0),
            footer_notes: None,
            due_at: None,
            items: vec![ServiceOrderItemInput {
                kind: ServiceOrderItemKind::Part,
                description: "Correia dentada".to_string(),
                quantity: 1,
                unit_price_cents: 12_000,
                discount_cents: Some(0),
                parent_item_id: None,
                parent_item_index: None,
                details: ServiceOrderItemDetails::default(),
            }],
        },
    )?;

    let Err(client_guard) = archive_client_db(&conn, client.id) else {
        panic!("expected archiving client with active vehicle to return CONFLICT");
    };
    assert_eq!(client_guard.payload().code, "CONFLICT");

    let Err(vehicle_guard) = archive_vehicle_db(&conn, vehicle.id) else {
        panic!("expected archiving vehicle with active OS to return CONFLICT");
    };
    assert_eq!(vehicle_guard.payload().code, "CONFLICT");

    archive_service_order_db(&conn, os.order.id)?;
    assert_eq!(list_service_orders_db(&conn, None, None)?.len(), 0);
    let Err(os_not_found) = get_service_order_detail_db(&conn, os.order.id) else {
        panic!("expected archived OS to be excluded from get_service_order_detail_db");
    };
    assert_eq!(os_not_found.payload().code, "NOT_FOUND");

    let preserved_items: i64 = conn.query_row(
        "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
        [os.order.id],
        |row| row.get(0),
    )?;
    assert_eq!(preserved_items, 1);

    archive_vehicle_db(&conn, vehicle.id)?;
    assert_eq!(list_vehicles_db(&conn, None, None)?.len(), 0);
    assert!(get_vehicle_db(&conn, vehicle.id).is_err());

    let Err(plate_conflict) = create_vehicle_db(
        &conn,
        VehicleInput {
            client_id: client.id,
            plate: "xyz9876".to_string(),
            brand: "Chevrolet".to_string(),
            model: "Tracker".to_string(),
            year: Some(2024),
            color: None,
            mileage: None,
            notes: None,
        },
    ) else {
        panic!("expected duplicate plate against archived vehicle to fail with CONFLICT");
    };
    assert_eq!(plate_conflict.payload().code, "CONFLICT");
    assert_eq!(plate_conflict.payload().field.as_deref(), Some("plate"));

    archive_client_db(&conn, client.id)?;
    assert_eq!(list_clients_db(&conn, None)?.len(), 0);
    assert!(get_client_db(&conn, client.id).is_err());

    let archived_at: Option<String> = conn.query_row(
        "SELECT archived_at FROM clients WHERE id = ?1",
        [client.id],
        |row| row.get(0),
    )?;
    assert!(archived_at.is_some());

    let summary = get_dashboard_summary_db(&conn)?;
    assert_eq!(summary.active_clients_count, 0);
    assert_eq!(summary.active_vehicles_count, 0);
    assert_eq!(summary.open_count, 0);

    Ok(())
}

#[test]
fn file_backed_wal_persistence_and_cascade_delete() -> TestResult {
    let dir = tempfile::tempdir()?;
    let db_path = dir.path().join("oficina.db");

    let created_order_id = {
        let mut conn = open_db(&db_path)?;

        let journal_mode: String =
            conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let fk_enabled: i64 = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!(fk_enabled, 1);

        update_workshop_settings_db(
            &conn,
            UpdateWorkshopSettingsInput {
                legal_name: "Oficina Persistente Ltda".to_string(),
                trade_name: None,
                cnpj: "99.999.999/0001-99".to_string(),
                address: "Rua Central, 10".to_string(),
                phone: "(11) 4000-1000".to_string(),
                email: None,
            },
        )?;

        let client = create_client_db(
            &conn,
            ClientInput {
                name: "Cliente Persistido".to_string(),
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
                plate: "KLM4N56".to_string(),
                brand: "Hyundai".to_string(),
                model: "HB20".to_string(),
                year: Some(2022),
                color: None,
                mileage: None,
                notes: None,
            },
        )?;
        let order = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: vehicle.id,
                description: "Alinhamento e balanceamento".to_string(),
                diagnosis: None,
                discount_cents: Some(0),
                footer_notes: Some("Retornar após 1.000 km".to_string()),
                due_at: None,
                items: vec![ServiceOrderItemInput {
                    kind: ServiceOrderItemKind::Service,
                    description: "Alinhamento 3D".to_string(),
                    quantity: 1,
                    unit_price_cents: 15_000,
                    discount_cents: Some(0),
                    parent_item_id: None,
                    parent_item_index: None,
                    details: ServiceOrderItemDetails::default(),
                }],
            },
        )?;

        order.order.id
    };

    let mut reopened = open_db(&db_path)?;
    run_migrations(&mut reopened)?;

    let settings = get_workshop_settings_db(&reopened)?;
    assert_eq!(settings.legal_name, "Oficina Persistente Ltda");

    let detail = get_service_order_detail_db(&reopened, created_order_id)?;
    assert_eq!(detail.vehicle.plate, "KLM4N56");
    assert_eq!(detail.totals.total_cents, 15_000);

    reopened.execute(
        "DELETE FROM service_orders WHERE id = ?1",
        [created_order_id],
    )?;
    let remaining_items: i64 = reopened.query_row(
        "SELECT COUNT(*) FROM service_order_items WHERE service_order_id = ?1",
        [created_order_id],
        |row| row.get(0),
    )?;
    assert_eq!(remaining_items, 0);

    Ok(())
}
