use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, oneshot};
use tokio::task::JoinHandle;

use crate::DbState;
use crate::config::DatabaseConfigState;
use crate::error::{AppError, AppResult};
use crate::mcp::protocol::build_router;
use crate::mcp::tools::McpToolContext;
use crate::models::mcp::{DataChangedEvent, McpConfig, McpServerStatus, UpdateMcpSettingsInput};
use crate::simples_api::PlateLookupState;

struct RunningServer {
    port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
    join_handle: JoinHandle<()>,
}

impl RunningServer {
    async fn stop(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        let _ = self.join_handle.await;
    }
}

struct McpRuntime {
    running: Option<RunningServer>,
    last_error: Option<String>,
    read_only: Arc<AtomicBool>,
}

#[derive(Clone)]
pub struct McpServerState {
    db: DbState,
    config: DatabaseConfigState,
    plate_lookup: PlateLookupState,
    on_data_changed: Arc<dyn Fn(DataChangedEvent) + Send + Sync>,
    runtime: Arc<AsyncMutex<McpRuntime>>,
}

impl McpServerState {
    pub fn new(
        db: DbState,
        config: DatabaseConfigState,
        plate_lookup: PlateLookupState,
        on_data_changed: Arc<dyn Fn(DataChangedEvent) + Send + Sync>,
    ) -> Self {
        let initial_read_only = config.mcp_config().map_or(true, |cfg| cfg.read_only);
        Self {
            db,
            config,
            plate_lookup,
            on_data_changed,
            runtime: Arc::new(AsyncMutex::new(McpRuntime {
                running: None,
                last_error: None,
                read_only: Arc::new(AtomicBool::new(initial_read_only)),
            })),
        }
    }

    fn build_tool_context(&self, read_only: Arc<AtomicBool>) -> McpToolContext {
        McpToolContext {
            db: self.db.clone(),
            config: self.config.clone(),
            plate_lookup: self.plate_lookup.clone(),
            read_only,
            on_data_changed: Arc::clone(&self.on_data_changed),
        }
    }

    fn spawn_listener(
        &self,
        listener: TcpListener,
        port: u16,
        read_only: Arc<AtomicBool>,
    ) -> RunningServer {
        let router = build_router(self.build_tool_context(read_only));
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        let join_handle = tokio::spawn(async move {
            let server = axum::serve(listener, router).with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            });
            let _ = server.await;
        });

        RunningServer {
            port,
            shutdown_tx: Some(shutdown_tx),
            join_handle,
        }
    }

    pub async fn start_if_enabled(&self) {
        let cfg = match self.config.mcp_config() {
            Ok(cfg) => cfg,
            Err(err) => {
                let mut runtime = self.runtime.lock().await;
                runtime.last_error = Some(err.to_string());
                return;
            }
        };

        let mut runtime = self.runtime.lock().await;
        runtime.read_only.store(cfg.read_only, Ordering::Relaxed);

        if !cfg.enabled {
            runtime.last_error = None;
            return;
        }

        if let Some(existing) = &runtime.running
            && existing.port == cfg.port
        {
            runtime.last_error = None;
            return;
        }

        if let Some(existing) = runtime.running.take() {
            existing.stop().await;
        }

        match TcpListener::bind(("127.0.0.1", cfg.port)).await {
            Ok(listener) => {
                let bound_port = listener.local_addr().map_or(cfg.port, |addr| addr.port());
                let read_only = Arc::clone(&runtime.read_only);
                runtime.running = Some(self.spawn_listener(listener, bound_port, read_only));
                runtime.last_error = None;
            }
            Err(err) => {
                runtime.last_error = Some(format!(
                    "Não foi possível iniciar o servidor MCP na porta {}: {err}",
                    cfg.port
                ));
            }
        }
    }

    pub async fn status(&self) -> McpServerStatus {
        let cfg = self.config.mcp_config().unwrap_or_default();
        let runtime = self.runtime.lock().await;
        let running = runtime.running.is_some();
        let active_port = runtime.running.as_ref().map_or(cfg.port, |srv| srv.port);

        McpServerStatus {
            enabled: cfg.enabled,
            port: active_port,
            read_only: cfg.read_only,
            running,
            url: McpConfig::endpoint_url(active_port),
            last_error: runtime.last_error.clone(),
        }
    }

    pub async fn apply_settings(
        &self,
        input: UpdateMcpSettingsInput,
    ) -> AppResult<McpServerStatus> {
        let next_cfg = input.validate()?;
        let mut runtime = self.runtime.lock().await;

        if !next_cfg.enabled {
            if let Some(existing) = runtime.running.take() {
                existing.stop().await;
            }
            runtime
                .read_only
                .store(next_cfg.read_only, Ordering::Relaxed);
            self.config.set_mcp_config(next_cfg.clone())?;
            runtime.last_error = None;

            return Ok(McpServerStatus {
                enabled: next_cfg.enabled,
                port: next_cfg.port,
                read_only: next_cfg.read_only,
                running: false,
                url: McpConfig::endpoint_url(next_cfg.port),
                last_error: None,
            });
        }

        let portal_cfg = self.config.portal_config()?;
        if portal_cfg.enabled && next_cfg.port == portal_cfg.port {
            return Err(AppError::conflict_field(
                "port",
                format!(
                    "A porta {} já está em uso pelo Portal Externo. Escolha outra porta.",
                    next_cfg.port
                ),
            ));
        }

        if let Some(existing) = &runtime.running
            && existing.port == next_cfg.port
        {
            runtime
                .read_only
                .store(next_cfg.read_only, Ordering::Relaxed);
            self.config.set_mcp_config(next_cfg.clone())?;
            runtime.last_error = None;

            return Ok(McpServerStatus {
                enabled: next_cfg.enabled,
                port: next_cfg.port,
                read_only: next_cfg.read_only,
                running: true,
                url: McpConfig::endpoint_url(next_cfg.port),
                last_error: None,
            });
        }

        let Ok(listener) = TcpListener::bind(("127.0.0.1", next_cfg.port)).await else {
            let message = format!(
                "A porta {} já está em uso por outro aplicativo. Escolha outra porta.",
                next_cfg.port
            );
            if runtime.running.is_none() {
                runtime.last_error = Some(message.clone());
            }
            return Err(AppError::conflict_field("port", message));
        };

        let bound_port = listener
            .local_addr()
            .map_or(next_cfg.port, |addr| addr.port());
        let persisted_cfg = McpConfig {
            enabled: true,
            port: bound_port,
            read_only: next_cfg.read_only,
        };

        if let Err(err) = self.config.set_mcp_config(persisted_cfg.clone()) {
            drop(listener);
            return Err(err);
        }

        if let Some(existing) = runtime.running.take() {
            existing.stop().await;
        }

        runtime
            .read_only
            .store(persisted_cfg.read_only, Ordering::Relaxed);
        let read_only = Arc::clone(&runtime.read_only);
        runtime.running = Some(self.spawn_listener(listener, bound_port, read_only));
        runtime.last_error = None;

        Ok(McpServerStatus {
            enabled: persisted_cfg.enabled,
            port: bound_port,
            read_only: persisted_cfg.read_only,
            running: true,
            url: McpConfig::endpoint_url(bound_port),
            last_error: None,
        })
    }

    pub async fn shutdown(&self) {
        let mut runtime = self.runtime.lock().await;
        if let Some(existing) = runtime.running.take() {
            existing.stop().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex as StdMutex;

    use serde_json::{Value, json};
    use tokio::net::TcpListener;

    use super::*;
    use crate::db::open_in_memory_db;

    type TestResult = Result<(), Box<dyn std::error::Error>>;
    type EventLog = Arc<StdMutex<Vec<DataChangedEvent>>>;
    type TestSetup = (tempfile::TempDir, McpToolContext, EventLog);
    type SpawnedRouter = (String, oneshot::Sender<()>, JoinHandle<()>);

    fn setup_test_context(read_only: bool) -> Result<TestSetup, Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
        let db = DbState::new(open_in_memory_db()?);
        let plate_lookup = PlateLookupState::init_from_data_dir(dir.path())?;
        let events = Arc::new(StdMutex::new(Vec::new()));
        let events_sink = Arc::clone(&events);
        let ctx = McpToolContext {
            db,
            config,
            plate_lookup,
            read_only: Arc::new(AtomicBool::new(read_only)),
            on_data_changed: Arc::new(move |ev| {
                if let Ok(mut guard) = events_sink.lock() {
                    guard.push(ev);
                }
            }),
        };
        Ok((dir, ctx, events))
    }

    async fn spawn_ephemeral_router(
        ctx: McpToolContext,
    ) -> Result<SpawnedRouter, Box<dyn std::error::Error>> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let router = build_router(ctx);
        let (tx, rx) = oneshot::channel::<()>();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });
        Ok((format!("http://{addr}"), tx, handle))
    }

    async fn call_mcp_tool(
        client: &reqwest::Client,
        base_url: &str,
        id: i64,
        name: &str,
        arguments: Value,
    ) -> Result<Value, Box<dyn std::error::Error>> {
        let resp: Value = client
            .post(format!("{base_url}/mcp"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/call",
                "params": {
                    "name": name,
                    "arguments": arguments
                }
            }))
            .send()
            .await?
            .json()
            .await?;
        Ok(resp)
    }

    fn parse_tool_json(
        resp: &Value,
        expected_error: bool,
    ) -> Result<Value, Box<dyn std::error::Error>> {
        assert_eq!(resp["result"]["isError"], expected_error);
        let text = resp["result"]["content"][0]["text"]
            .as_str()
            .ok_or("missing tool response text")?;
        Ok(serde_json::from_str(text)?)
    }

    fn assert_optional_item_details_in_schema(tools: &[Value]) -> TestResult {
        for tool_name in ["add_service_order_item", "update_service_order_item"] {
            let tool = tools
                .iter()
                .find(|tool| tool["name"] == tool_name)
                .ok_or("missing item tool")?;
            let schema = &tool["inputSchema"];
            for field in ["side", "position", "customerSupplied", "isUsed"] {
                assert!(schema["properties"].get(field).is_some());
                assert!(
                    !schema["required"]
                        .as_array()
                        .is_some_and(|required| { required.iter().any(|value| value == field) })
                );
            }
        }
        Ok(())
    }

    async fn assert_service_order_item_details(
        client: &reqwest::Client,
        base_url: &str,
        order_id: i64,
    ) -> TestResult {
        let details_res = call_mcp_tool(
            client,
            base_url,
            8,
            "get_service_order_detail",
            json!({ "id": order_id }),
        )
        .await?;
        let details = parse_tool_json(&details_res, false)?;
        assert_eq!(details["items"][0]["side"], "both");
        assert_eq!(details["items"][0]["position"], "front");
        let part = &details["items"][1];
        assert_eq!(part["customerSupplied"], true);
        assert_eq!(part["isUsed"], true);

        let updated_res = call_mcp_tool(
            client,
            base_url,
            9,
            "update_service_order_item",
            json!({
                "itemId": part["id"],
                "kind": "part",
                "description": part["description"],
                "quantity": part["quantity"],
                "unitPriceCents": part["unitPriceCents"],
                "customerSupplied": true,
                "isUsed": false
            }),
        )
        .await?;
        let updated = parse_tool_json(&updated_res, false)?;
        assert_eq!(updated["items"][1]["customerSupplied"], true);
        assert_eq!(updated["items"][1]["isUsed"], false);
        Ok(())
    }

    async fn assert_mcp_dashboard_counts(client: &reqwest::Client, base_url: &str) -> TestResult {
        let summary_res =
            call_mcp_tool(client, base_url, 7, "get_dashboard_summary", json!({})).await?;
        let summary = parse_tool_json(&summary_res, false)?;
        assert_eq!(summary["inProgressCount"], 1);
        assert_eq!(summary["activeClientsCount"], 1);
        Ok(())
    }

    #[tokio::test]
    async fn mcp_http_protocol_origin_and_read_only_enforcement() -> TestResult {
        let (_dir, ctx, _events) = setup_test_context(true)?;
        let read_only_flag = Arc::clone(&ctx.read_only);
        let (base_url, shutdown_tx, handle) = spawn_ephemeral_router(ctx).await?;
        let client = reqwest::Client::new();

        let health: Value = client
            .get(format!("{base_url}/health"))
            .send()
            .await?
            .json()
            .await?;
        assert_eq!(health["status"], "ok");
        assert_eq!(health["readOnly"], true);

        let get_resp = client.get(format!("{base_url}/mcp")).send().await?;
        assert_eq!(get_resp.status(), reqwest::StatusCode::METHOD_NOT_ALLOWED);

        let del_resp = client.delete(format!("{base_url}/mcp")).send().await?;
        assert_eq!(del_resp.status(), reqwest::StatusCode::NO_CONTENT);

        let evil_resp = client
            .post(format!("{base_url}/mcp"))
            .header("Origin", "https://evil.example")
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
            .send()
            .await?;
        assert_eq!(evil_resp.status(), reqwest::StatusCode::FORBIDDEN);

        let local_resp = client
            .post(format!("{base_url}/mcp"))
            .header("Origin", "http://localhost:1420")
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
            .send()
            .await?;
        assert_eq!(local_resp.status(), reqwest::StatusCode::OK);

        let init_resp: Value = client
            .post(format!("{base_url}/mcp"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }))
            .send()
            .await?
            .json()
            .await?;
        assert_eq!(init_resp["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init_resp["result"]["serverInfo"]["name"], "oficina");

        let notif_resp = client
            .post(format!("{base_url}/mcp"))
            .json(&json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }))
            .send()
            .await?;
        assert_eq!(notif_resp.status(), reqwest::StatusCode::ACCEPTED);

        let read_only_tools_resp: Value = client
            .post(format!("{base_url}/mcp"))
            .json(&json!({"jsonrpc":"2.0","id":3,"method":"tools/list"}))
            .send()
            .await?
            .json()
            .await?;
        let read_only_list = read_only_tools_resp["result"]["tools"]
            .as_array()
            .ok_or("missing tools array")?;
        assert_eq!(read_only_list.len(), 10);

        let blocked_write = call_mcp_tool(
            &client,
            &base_url,
            4,
            "create_client",
            json!({ "name": "Bloqueado" }),
        )
        .await?;
        assert_eq!(blocked_write["result"]["isError"], true);
        let blocked_text = blocked_write["result"]["content"][0]["text"]
            .as_str()
            .ok_or("missing error text")?;
        assert!(blocked_text.contains("READ_ONLY_MODE"));

        read_only_flag.store(false, Ordering::Relaxed);
        let writable_tools_resp: Value = client
            .post(format!("{base_url}/mcp"))
            .json(&json!({"jsonrpc":"2.0","id":5,"method":"tools/list"}))
            .send()
            .await?
            .json()
            .await?;
        let writable_list = writable_tools_resp["result"]["tools"]
            .as_array()
            .ok_or("missing tools array")?;
        assert_eq!(writable_list.len(), 26);
        assert!(
            !writable_list
                .iter()
                .any(|t| t["name"] == "update_workshop_settings" || t["name"] == "switch_database")
        );
        assert_optional_item_details_in_schema(writable_list)?;

        let _ = shutdown_tx.send(());
        let _ = handle.await;
        Ok(())
    }

    #[tokio::test]
    async fn mcp_end_to_end_workshop_workflow_and_events() -> TestResult {
        let (_dir, ctx, events) = setup_test_context(false)?;
        let (base_url, shutdown_tx, handle) = spawn_ephemeral_router(ctx).await?;
        let client = reqwest::Client::new();

        let client_res = call_mcp_tool(
            &client,
            &base_url,
            1,
            "create_client",
            json!({ "name": "João da Silva", "phone": "(11) 99999-1234" }),
        )
        .await?;
        let client_id = parse_tool_json(&client_res, false)?["id"]
            .as_i64()
            .ok_or("missing client id")?;

        let vehicle_res = call_mcp_tool(
            &client,
            &base_url,
            2,
            "create_vehicle",
            json!({
                "clientId": client_id,
                "plate": "abc-1d23",
                "brand": "Volkswagen",
                "model": "Gol",
                "color": "Prata"
            }),
        )
        .await?;
        let created_vehicle = parse_tool_json(&vehicle_res, false)?;
        assert_eq!(created_vehicle["plate"], "ABC1D23");
        let vehicle_id = created_vehicle["id"].as_i64().ok_or("missing vehicle id")?;

        let order_res = call_mcp_tool(
            &client,
            &base_url,
            3,
            "create_service_order",
            json!({
                "vehicleId": vehicle_id,
                "description": "Revisão completa",
                "items": [
                    { "kind": "service", "description": "Troca dos amortecedores", "quantity": 1,
                      "unitPriceCents": 18000, "side": "both", "position": "front" }
                ]
            }),
        )
        .await?;
        let order_id = parse_tool_json(&order_res, false)?["order"]["id"]
            .as_i64()
            .ok_or("missing order id")?;

        let item_res = call_mcp_tool(
            &client,
            &base_url,
            4,
            "add_service_order_item",
            json!({
                "serviceOrderId": order_id,
                "kind": "part",
                "description": "Amortecedor dianteiro",
                "quantity": 1,
                "unitPriceCents": 4500,
                "customerSupplied": true,
                "isUsed": true
            }),
        )
        .await?;
        assert_eq!(
            parse_tool_json(&item_res, false)?["totals"]["totalCents"],
            22500
        );

        assert_service_order_item_details(&client, &base_url, order_id).await?;

        let status_res = call_mcp_tool(
            &client,
            &base_url,
            5,
            "update_service_order_status",
            json!({ "id": order_id, "status": "in_progress" }),
        )
        .await?;
        assert_eq!(
            parse_tool_json(&status_res, false)?["status"],
            "in_progress"
        );

        let invalid_plate = call_mcp_tool(
            &client,
            &base_url,
            6,
            "create_vehicle",
            json!({ "clientId": client_id, "plate": "INVALID", "brand": "VW", "model": "Gol" }),
        )
        .await?;
        assert_eq!(
            parse_tool_json(&invalid_plate, true)?["code"],
            "VALIDATION_ERROR"
        );

        assert_mcp_dashboard_counts(&client, &base_url).await?;

        let emitted_count = events.lock().map_err(|_| "lock poisoned")?.len();
        assert_eq!(emitted_count, 6);

        let _ = shutdown_tx.send(());
        let _ = handle.await;
        Ok(())
    }

    #[tokio::test]
    async fn mcp_server_state_lifecycle_starts_updates_and_stops() -> TestResult {
        let dir = tempfile::tempdir()?;
        let (config, conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
        let db = DbState::new(conn);
        let plate_lookup = PlateLookupState::init_from_data_dir(dir.path())?;
        let state = McpServerState::new(db, config, plate_lookup, Arc::new(|_| {}));

        // Find a free port on 127.0.0.1
        let probe = TcpListener::bind("127.0.0.1:0").await?;
        let free_port = probe.local_addr()?.port();
        drop(probe);

        let started = state
            .apply_settings(UpdateMcpSettingsInput {
                enabled: true,
                port: free_port,
                read_only: true,
            })
            .await?;
        assert!(started.running);
        assert!(started.enabled);
        assert!(started.read_only);
        assert_eq!(started.port, free_port);

        let client = reqwest::Client::new();
        let health: Value = client
            .get(format!("http://127.0.0.1:{free_port}/health"))
            .send()
            .await?
            .json()
            .await?;
        assert_eq!(health["readOnly"], true);

        // Toggle read_only on the same port without rebinding
        let toggled = state
            .apply_settings(UpdateMcpSettingsInput {
                enabled: true,
                port: free_port,
                read_only: false,
            })
            .await?;
        assert!(toggled.running);
        assert!(!toggled.read_only);

        let health_after: Value = client
            .get(format!("http://127.0.0.1:{free_port}/health"))
            .send()
            .await?
            .json()
            .await?;
        assert_eq!(health_after["readOnly"], false);

        // Disable server
        let stopped = state
            .apply_settings(UpdateMcpSettingsInput {
                enabled: false,
                port: free_port,
                read_only: false,
            })
            .await?;
        assert!(!stopped.running);
        assert!(!stopped.enabled);
        assert!(
            client
                .get(format!("http://127.0.0.1:{free_port}/health"))
                .send()
                .await
                .is_err()
        );

        Ok(())
    }

    #[tokio::test]
    async fn mcp_public_skill_routes_serve_index_and_markdown() -> TestResult {
        let (_dir, ctx, _events) = setup_test_context(true)?;
        let (base_url, shutdown_tx, handle) = spawn_ephemeral_router(ctx).await?;
        let client = reqwest::Client::new();

        let index_resp = client
            .get(format!("{base_url}/skills"))
            .header("Origin", "https://example.com")
            .send()
            .await?;
        assert_eq!(index_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            index_resp
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        let index_json: Value = index_resp.json().await?;
        let skills = index_json["skills"]
            .as_array()
            .ok_or("missing skills array")?;
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0]["name"], "oficina-mcp");
        assert_eq!(skills[0]["skillUrl"], "/skills/oficina-mcp/SKILL.md");
        assert_eq!(
            skills[0]["references"][0],
            "/skills/oficina-mcp/references/tools.md"
        );

        let skill_resp = client
            .get(format!("{base_url}/skills/oficina-mcp/SKILL.md"))
            .send()
            .await?;
        assert_eq!(skill_resp.status(), reqwest::StatusCode::OK);
        assert!(
            skill_resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|ct| ct.contains("text/markdown"))
        );
        let skill_body = skill_resp.text().await?;
        assert!(skill_body.contains("name: oficina-mcp"));

        let tools_resp = client
            .get(format!("{base_url}/skills/oficina-mcp/references/tools.md"))
            .send()
            .await?;
        assert_eq!(tools_resp.status(), reqwest::StatusCode::OK);
        assert!(
            tools_resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|ct| ct.contains("text/markdown"))
        );
        let tools_body = tools_resp.text().await?;
        assert!(tools_body.contains("get_dashboard_summary"));
        assert!(tools_body.contains("create_service_order"));

        let _ = shutdown_tx.send(());
        let _ = handle.await;
        Ok(())
    }
}
