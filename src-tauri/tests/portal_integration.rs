use std::fs;
use std::sync::Arc;

use oficina_lib::DbState;
use oficina_lib::commands::clients::create_client_db;
use oficina_lib::commands::service_orders::{
    create_service_order_db, update_service_order_status_db,
};
use oficina_lib::commands::settings::update_workshop_settings_db;
use oficina_lib::commands::vehicles::create_vehicle_db;
use oficina_lib::config::DatabaseConfigState;
use oficina_lib::db::open_in_memory_db;
use oficina_lib::mcp::server::McpServerState;
use oficina_lib::models::client::ClientInput;
use oficina_lib::models::mcp::UpdateMcpSettingsInput;
use oficina_lib::models::portal::{DEFAULT_PORTAL_PORT, UpdatePortalSettingsInput};
use oficina_lib::models::service_order::{
    CreateServiceOrderInput, ServiceOrderItemDetails, ServiceOrderItemInput, ServiceOrderItemKind,
    ServiceOrderStatus,
};
use oficina_lib::models::settings::UpdateWorkshopSettingsInput;
use oficina_lib::models::vehicle::VehicleInput;
use oficina_lib::portal::server::PortalServerState;
use oficina_lib::simples_api::PlateLookupState;
use reqwest::{Client, StatusCode, header};
use serde_json::{Value, json};
use tokio::net::TcpListener;

type TestResult = Result<(), Box<dyn std::error::Error>>;

async fn find_free_port() -> Result<u16, std::io::Error> {
    let probe = TcpListener::bind("127.0.0.1:0").await?;
    let port = probe.local_addr()?.port();
    drop(probe);
    Ok(port)
}

fn seed_clients_and_vehicles(
    conn: &rusqlite::Connection,
) -> Result<(i64, i64), Box<dyn std::error::Error>> {
    update_workshop_settings_db(
        conn,
        UpdateWorkshopSettingsInput {
            legal_name: "Auto Mecânica Horizonte Ltda".to_string(),
            trade_name: Some("Horizonte Motors".to_string()),
            cnpj: "11.222.333/0001-81".to_string(),
            address: "Av. Paulista, 1000 - São Paulo/SP".to_string(),
            phone: "(11) 4004-5005".to_string(),
            email: Some("contato@horizonte.com.br".to_string()),
        },
    )?;

    let client_a = create_client_db(
        conn,
        ClientInput {
            name: "Mariana Costa".to_string(),
            phone: Some("(11) 98765-4321".to_string()),
            document: None,
            email: Some("mariana@exemplo.com".to_string()),
            notes: None,
        },
    )?;
    let client_b = create_client_db(
        conn,
        ClientInput {
            name: "Carlos Eduardo".to_string(),
            phone: Some("(11) 97777-8888".to_string()),
            document: None,
            email: None,
            notes: None,
        },
    )?;

    let vehicle_a = create_vehicle_db(
        conn,
        VehicleInput {
            client_id: client_a.id,
            plate: "ABC1D23".to_string(),
            brand: "Honda".to_string(),
            model: "Civic".to_string(),
            year: Some(2022),
            color: Some("Prata".to_string()),
            mileage: Some(45_200),
            notes: None,
        },
    )?;
    let vehicle_b = create_vehicle_db(
        conn,
        VehicleInput {
            client_id: client_b.id,
            plate: "XYZ-9876".to_string(),
            brand: "Fiat".to_string(),
            model: "Argo".to_string(),
            year: Some(2021),
            color: Some("Branco".to_string()),
            mileage: Some(28_000),
            notes: None,
        },
    )?;

    Ok((vehicle_a.id, vehicle_b.id))
}

fn seed_workshop_db(order_count: usize) -> Result<DbState, Box<dyn std::error::Error>> {
    let mut conn = open_in_memory_db()?;
    let (primary_vehicle_id, special_vehicle_id) = seed_clients_and_vehicles(&conn)?;

    for idx in 1..=order_count {
        let is_special = idx == 7;
        let created = create_service_order_db(
            &mut conn,
            CreateServiceOrderInput {
                vehicle_id: if is_special {
                    special_vehicle_id
                } else {
                    primary_vehicle_id
                },
                description: if is_special {
                    "Troca de embreagem completa".to_string()
                } else {
                    format!("Revisão periódica #{idx}")
                },
                diagnosis: if is_special {
                    Some("Disco desgastado".to_string())
                } else {
                    None
                },
                discount_cents: if is_special { Some(1_000) } else { None },
                footer_notes: if is_special {
                    Some("Garantia de 90 dias".to_string())
                } else {
                    None
                },
                due_at: None,
                items: vec![
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Mão de obra especializada".to_string(),
                        quantity: 1,
                        unit_price_cents: 15_000,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    },
                    ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Part,
                        description: "Kit de peças".to_string(),
                        quantity: 2,
                        unit_price_cents: 5_000,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: Some(0),
                        details: ServiceOrderItemDetails::default(),
                    },
                ],
            },
        )?;

        if idx % 3 == 0 {
            update_service_order_status_db(&conn, created.order.id, ServiceOrderStatus::Completed)?;
        }
    }

    Ok(DbState::new(conn))
}

fn assert_defensive_headers(headers: &header::HeaderMap, expect_no_store: bool) {
    assert_eq!(
        headers.get("x-robots-tag").and_then(|v| v.to_str().ok()),
        Some("noindex, nofollow")
    );
    assert_eq!(
        headers.get("x-frame-options").and_then(|v| v.to_str().ok()),
        Some("DENY")
    );
    assert_eq!(
        headers
            .get(header::X_CONTENT_TYPE_OPTIONS)
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        headers
            .get(header::REFERRER_POLICY)
            .and_then(|v| v.to_str().ok()),
        Some("no-referrer")
    );
    if expect_no_store {
        assert_eq!(
            headers
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
    }
}

async fn login_and_get_cookie(
    http: &Client,
    base_url: &str,
    password: &str,
    remember_me: bool,
) -> Result<String, Box<dyn std::error::Error>> {
    let resp = http
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({ "password": password, "rememberMe": remember_me }))
        .send()
        .await?;
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .ok_or("missing session cookie")?
        .to_string();
    Ok(cookie)
}

#[tokio::test]
async fn portal_validation_and_port_conflict_guards() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(1)?;
    let lookup = PlateLookupState::init_from_data_dir(dir.path())?;
    let portal = PortalServerState::new(db.clone(), config.clone());
    let mcp = McpServerState::new(db, config.clone(), lookup, Arc::new(|_| {}));

    let initial = portal.status().await;
    assert!(!initial.enabled);
    assert!(!initial.running);
    assert!(!initial.has_password);
    assert_eq!(initial.port, DEFAULT_PORTAL_PORT);

    let port = find_free_port().await?;

    let Err(bad_port) = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port: 80,
            password: Some("1234".to_string()),
        })
        .await
    else {
        return Err("expected port range validation error".into());
    };
    assert_eq!(bad_port.payload().code, "VALIDATION_ERROR");
    assert_eq!(bad_port.payload().field.as_deref(), Some("port"));

    let Err(missing_pw) = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: None,
        })
        .await
    else {
        return Err("expected missing password validation error".into());
    };
    assert_eq!(missing_pw.payload().code, "VALIDATION_ERROR");
    assert_eq!(missing_pw.payload().field.as_deref(), Some("password"));

    let mcp_port = config.mcp_config()?.port;
    let Err(mcp_conflict) = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port: mcp_port,
            password: Some("segredo99".to_string()),
        })
        .await
    else {
        return Err("expected conflict with MCP port".into());
    };
    assert_eq!(mcp_conflict.payload().code, "CONFLICT");
    assert_eq!(mcp_conflict.payload().field.as_deref(), Some("port"));

    let started = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: Some("segredo99".to_string()),
        })
        .await?;
    assert!(started.running);
    assert!(started.has_password);

    let Err(sym_conflict) = mcp
        .apply_settings(UpdateMcpSettingsInput {
            enabled: true,
            port,
            read_only: true,
        })
        .await
    else {
        return Err("expected MCP to reject active portal port".into());
    };
    assert_eq!(sym_conflict.payload().code, "CONFLICT");
    assert_eq!(sym_conflict.payload().field.as_deref(), Some("port"));

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_lifecycle_port_change_shutdown_and_hashed_config() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(1)?;
    let portal = PortalServerState::new(db, config.clone());
    let port_one = find_free_port().await?;
    let port_two = find_free_port().await?;
    assert_ne!(port_one, port_two);

    let started = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port: port_one,
            password: Some("segredo99".to_string()),
        })
        .await?;
    assert!(started.running);
    assert_eq!(started.url, format!("http://127.0.0.1:{port_one}"));

    let status_json = serde_json::to_string(&started)?;
    assert!(!status_json.contains("segredo99"));
    assert!(!status_json.contains("accessPasswordHash"));
    assert!(!status_json.contains("accessPasswordSalt"));

    let config_raw = fs::read_to_string(dir.path().join("app-config.json"))?;
    assert!(!config_raw.contains("segredo99"));
    let config_json: Value = serde_json::from_str(&config_raw)?;
    let first_hash = config_json["portal"]["accessPasswordHash"]
        .as_str()
        .ok_or("missing accessPasswordHash in app-config.json")?
        .to_string();
    let first_salt = config_json["portal"]["accessPasswordSalt"]
        .as_str()
        .ok_or("missing accessPasswordSalt in app-config.json")?
        .to_string();
    assert_eq!(first_hash.len(), 64);
    assert_eq!(first_salt.len(), 32);

    // Move to port_two with blank password -> preserves hash & salt
    let moved = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port: port_two,
            password: None,
        })
        .await?;
    assert!(moved.running);
    assert_eq!(moved.port, port_two);
    let saved_cfg = config.portal_config()?;
    assert_eq!(
        saved_cfg.access_password_hash.as_deref(),
        Some(first_hash.as_str())
    );
    assert_eq!(
        saved_cfg.access_password_salt.as_deref(),
        Some(first_salt.as_str())
    );

    let http = Client::new();
    assert!(
        http.get(format!("http://127.0.0.1:{port_one}/api/health"))
            .send()
            .await
            .is_err()
    );
    let new_health = http
        .get(format!("http://127.0.0.1:{port_two}/api/health"))
        .send()
        .await?;
    assert_eq!(new_health.status(), StatusCode::OK);

    // Disable portal -> stops listener
    let stopped = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: false,
            port: port_two,
            password: None,
        })
        .await?;
    assert!(!stopped.enabled);
    assert!(!stopped.running);
    assert!(
        http.get(format!("http://127.0.0.1:{port_two}/api/health"))
            .send()
            .await
            .is_err()
    );

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_auth_enforcement_rate_limiting_and_https_cookies() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(2)?;
    let portal = PortalServerState::new(db, config);
    let port = find_free_port().await?;

    portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: Some("pin4321".to_string()),
        })
        .await?;

    let base_url = format!("http://127.0.0.1:{port}");
    let http = Client::new();

    for path in [
        "/api/workshop",
        "/api/service-orders",
        "/api/service-orders/1",
    ] {
        let resp = http.get(format!("{base_url}{path}")).send().await?;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "path {path}");
        assert_defensive_headers(resp.headers(), true);
    }

    let empty_pw = http
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({ "password": "   ", "rememberMe": false }))
        .send()
        .await?;
    assert_eq!(empty_pw.status(), StatusCode::BAD_REQUEST);

    for _ in 0..5 {
        let wrong = http
            .post(format!("{base_url}/api/auth/login"))
            .header("cf-connecting-ip", "203.0.113.10")
            .json(&json!({ "password": "wrong", "rememberMe": false }))
            .send()
            .await?;
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
    }

    let rate_limited = http
        .post(format!("{base_url}/api/auth/login"))
        .header("cf-connecting-ip", "203.0.113.10")
        .json(&json!({ "password": "pin4321", "rememberMe": false }))
        .send()
        .await?;
    assert_eq!(rate_limited.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(rate_limited.headers().get(header::RETRY_AFTER).is_some());
    let rate_body: Value = rate_limited.json().await?;
    assert_eq!(rate_body["code"], "RATE_LIMITED");
    assert!(rate_body["retryAfterSeconds"].as_u64().unwrap_or(0) > 0);

    let https_login = http
        .post(format!("{base_url}/api/auth/login"))
        .header("cf-connecting-ip", "203.0.113.55")
        .header("x-forwarded-proto", "https")
        .json(&json!({ "password": "pin4321", "rememberMe": true }))
        .send()
        .await?;
    assert_eq!(https_login.status(), StatusCode::OK);
    let https_cookie = https_login
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .ok_or("missing Set-Cookie header")?
        .to_string();
    assert!(https_cookie.contains("HttpOnly"));
    assert!(https_cookie.contains("SameSite=Lax"));
    assert!(https_cookie.contains("Max-Age=2592000"));
    assert!(https_cookie.contains("; Secure"));

    let cf_login = http
        .post(format!("{base_url}/api/auth/login"))
        .header("cf-connecting-ip", "203.0.113.56")
        .header("cf-visitor", r#"{"scheme":"https"}"#)
        .json(&json!({ "password": "pin4321", "rememberMe": false }))
        .send()
        .await?;
    assert_eq!(cf_login.status(), StatusCode::OK);
    let cf_cookie = cf_login
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .ok_or("missing CF Set-Cookie")?;
    assert!(cf_cookie.contains("; Secure"));
    assert!(!cf_cookie.contains("Max-Age="));

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_session_logout_route_isolation_and_static_headers() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(2)?;
    let portal = PortalServerState::new(db, config);
    let port = find_free_port().await?;

    portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: Some("acesso2026".to_string()),
        })
        .await?;

    let base_url = format!("http://127.0.0.1:{port}");
    let http = Client::new();

    let root_resp = http.get(format!("{base_url}/")).send().await?;
    assert_eq!(root_resp.status(), StatusCode::OK);
    assert_defensive_headers(root_resp.headers(), false);
    let content_type = root_resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(content_type.contains("text/html"));
    let html_body = root_resp.text().await?;
    assert!(html_body.to_ascii_lowercase().contains("<html"));

    let cookie_pair = login_and_get_cookie(&http, &base_url, "acesso2026", false).await?;

    let auth_session: Value = http
        .get(format!("{base_url}/api/auth/session"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(auth_session["authenticated"], true);

    // Trailing-slash /api/ must return 404 JSON + Cache-Control: no-store, never 200 HTML SPA fallback
    let trailing_api_resp = http
        .get(format!("{base_url}/api/"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(trailing_api_resp.status(), StatusCode::NOT_FOUND);
    assert_defensive_headers(trailing_api_resp.headers(), true);
    let trailing_api_json: Value = trailing_api_resp.json().await?;
    assert_eq!(trailing_api_json["code"], "NOT_FOUND");

    // No write routes or /mcp exposed
    let forbidden_requests = [
        http.post(format!("{base_url}/api/service-orders"))
            .header(header::COOKIE, &cookie_pair)
            .json(&json!({ "vehicleId": 1, "description": "mutate" })),
        http.put(format!("{base_url}/api/service-orders/1"))
            .header(header::COOKIE, &cookie_pair)
            .json(&json!({ "description": "mutate" })),
        http.delete(format!("{base_url}/api/service-orders/1"))
            .header(header::COOKIE, &cookie_pair),
        http.post(format!("{base_url}/api/clients"))
            .header(header::COOKIE, &cookie_pair)
            .json(&json!({ "name": "Mutate" })),
        http.post(format!("{base_url}/mcp"))
            .header(header::COOKIE, &cookie_pair)
            .json(&json!({ "jsonrpc": "2.0", "method": "tools/list", "id": 1 })),
    ];
    for req in forbidden_requests {
        let resp = req.send().await?;
        assert!(
            resp.status() == StatusCode::NOT_FOUND
                || resp.status() == StatusCode::METHOD_NOT_ALLOWED,
            "unexpected status {} for non-read-only route",
            resp.status()
        );
    }

    // Logout clears cookie and invalidates session
    let logout_resp = http
        .post(format!("{base_url}/api/auth/logout"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(logout_resp.status(), StatusCode::OK);
    let cleared_cookie = logout_resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .ok_or("missing logout Set-Cookie")?;
    assert!(cleared_cookie.contains("Max-Age=0"));

    let post_logout = http
        .get(format!("{base_url}/api/service-orders"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(post_logout.status(), StatusCode::UNAUTHORIZED);

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_service_orders_descending_pagination() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(18)?;
    let portal = PortalServerState::new(db, config);
    let port = find_free_port().await?;

    portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: Some("acesso2026".to_string()),
        })
        .await?;

    let base_url = format!("http://127.0.0.1:{port}");
    let http = Client::new();
    let cookie_pair = login_and_get_cookie(&http, &base_url, "acesso2026", false).await?;

    let workshop_resp = http
        .get(format!("{base_url}/api/workshop"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(workshop_resp.status(), StatusCode::OK);
    assert_defensive_headers(workshop_resp.headers(), true);
    let workshop: Value = workshop_resp.json().await?;
    assert_eq!(workshop["tradeName"], "Horizonte Motors");

    // Page 1: descending ID order (18 down to 4), limit=15 default
    let page1: Value = http
        .get(format!("{base_url}/api/service-orders"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(page1["total"], 18);
    assert_eq!(page1["page"], 1);
    assert_eq!(page1["limit"], 15);
    assert_eq!(page1["totalPages"], 2);
    assert_eq!(page1["hasNextPage"], true);
    assert_eq!(page1["hasPrevPage"], false);
    let ids1: Vec<i64> = page1["items"]
        .as_array()
        .ok_or("missing page1 items")?
        .iter()
        .filter_map(|item| item["id"].as_i64())
        .collect();
    assert_eq!(ids1, (4..=18).rev().collect::<Vec<_>>());

    // Page 2: remaining 3 orders (3, 2, 1); stale page clamps to 2
    let page2: Value = http
        .get(format!("{base_url}/api/service-orders?page=2"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(page2["page"], 2);
    assert_eq!(page2["hasNextPage"], false);
    assert_eq!(page2["hasPrevPage"], true);
    let ids2: Vec<i64> = page2["items"]
        .as_array()
        .ok_or("missing page2 items")?
        .iter()
        .filter_map(|item| item["id"].as_i64())
        .collect();
    assert_eq!(ids2, vec![3, 2, 1]);

    let clamped: Value = http
        .get(format!("{base_url}/api/service-orders?page=99"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(clamped["page"], 2);

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_service_orders_search_status_and_detail() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(18)?;
    let portal = PortalServerState::new(db, config);
    let port = find_free_port().await?;

    portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: true,
            port,
            password: Some("acesso2026".to_string()),
        })
        .await?;

    let base_url = format!("http://127.0.0.1:{port}");
    let http = Client::new();
    let cookie_pair = login_and_get_cookie(&http, &base_url, "acesso2026", false).await?;

    let by_plate: Value = http
        .get(format!("{base_url}/api/service-orders?search=XYZ9876"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(by_plate["total"], 1);
    assert_eq!(by_plate["items"][0]["id"], 7);

    let by_client: Value = http
        .get(format!("{base_url}/api/service-orders?search=Carlos"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(by_client["total"], 1);
    assert_eq!(by_client["items"][0]["id"], 7);

    let completed: Value = http
        .get(format!("{base_url}/api/service-orders?status=completed"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?
        .json()
        .await?;
    let completed_ids: Vec<i64> = completed["items"]
        .as_array()
        .ok_or("missing completed items")?
        .iter()
        .filter_map(|item| item["id"].as_i64())
        .collect();
    assert_eq!(completed_ids, vec![18, 15, 12, 9, 6, 3]);

    let bad_status = http
        .get(format!(
            "{base_url}/api/service-orders?status=invalid_status"
        ))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(bad_status.status(), StatusCode::BAD_REQUEST);

    let detail_resp = http
        .get(format!("{base_url}/api/service-orders/7"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(detail_resp.status(), StatusCode::OK);
    assert_defensive_headers(detail_resp.headers(), true);
    let detail: Value = detail_resp.json().await?;
    assert_eq!(detail["order"]["id"], 7);
    assert_eq!(detail["vehicle"]["plate"], "XYZ9876");
    assert_eq!(detail["client"]["name"], "Carlos Eduardo");
    assert_eq!(detail["items"].as_array().map(Vec::len), Some(2));
    assert_eq!(detail["totals"]["totalCents"], 24_000);

    let not_found = http
        .get(format!("{base_url}/api/service-orders/9999"))
        .header(header::COOKIE, &cookie_pair)
        .send()
        .await?;
    assert_eq!(not_found.status(), StatusCode::NOT_FOUND);

    portal.shutdown().await;
    Ok(())
}

#[tokio::test]
async fn portal_disable_succeeds_even_when_disabled_mcp_shares_port() -> TestResult {
    let dir = tempfile::tempdir()?;
    let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
    let db = seed_workshop_db(1)?;
    let portal = PortalServerState::new(db, config.clone());
    let shared_port = config.mcp_config()?.port;

    let disabled = portal
        .apply_settings(UpdatePortalSettingsInput {
            enabled: false,
            port: shared_port,
            password: None,
        })
        .await?;
    assert!(!disabled.enabled);
    assert!(!disabled.running);
    assert_eq!(disabled.port, shared_port);

    portal.shutdown().await;
    Ok(())
}
