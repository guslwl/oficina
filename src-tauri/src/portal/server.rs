use std::sync::Arc;

use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, oneshot};
use tokio::task::JoinHandle;

use crate::DbState;
use crate::config::DatabaseConfigState;
use crate::error::{AppError, AppResult};
use crate::models::portal::{
    MAX_PORTAL_PASSWORD_LEN, MIN_PORTAL_PASSWORD_LEN, MIN_PORTAL_PORT, PortalConfig,
    PortalServerStatus, UpdatePortalSettingsInput,
};
use crate::portal::auth::{LoginRateLimiter, SessionStore, hash_password};
use crate::portal::routes::{PortalAppState, build_router};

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

struct PortalRuntime {
    running: Option<RunningServer>,
    last_error: Option<String>,
}

#[derive(Clone)]
pub struct PortalServerState {
    db: DbState,
    config: DatabaseConfigState,
    sessions: SessionStore,
    rate_limiter: LoginRateLimiter,
    runtime: Arc<AsyncMutex<PortalRuntime>>,
}

fn resolve_password_credentials(
    input: &UpdatePortalSettingsInput,
    existing_cfg: &PortalConfig,
) -> AppResult<(Option<String>, Option<String>, bool)> {
    let next_password = input
        .password
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(pw) = next_password {
        let char_count = pw.chars().count();
        if !(MIN_PORTAL_PASSWORD_LEN..=MAX_PORTAL_PASSWORD_LEN).contains(&char_count) {
            return Err(AppError::validation(
                "password",
                "A senha de acesso deve ter entre 4 e 128 caracteres.",
            ));
        }
        let (hash, salt) = hash_password(pw)?;
        Ok((Some(hash), Some(salt), true))
    } else {
        if input.enabled && !existing_cfg.has_password() {
            return Err(AppError::validation(
                "password",
                "Defina uma senha/PIN de acesso antes de ativar o portal externo.",
            ));
        }
        Ok((
            existing_cfg.access_password_hash.clone(),
            existing_cfg.access_password_salt.clone(),
            false,
        ))
    }
}

fn build_portal_status(
    cfg: &PortalConfig,
    running: bool,
    last_error: Option<String>,
) -> PortalServerStatus {
    PortalServerStatus {
        enabled: cfg.enabled,
        port: cfg.port,
        running,
        url: PortalConfig::local_url(cfg.port),
        has_password: cfg.has_password(),
        last_error,
    }
}

impl PortalServerState {
    #[must_use]
    pub fn new(db: DbState, config: DatabaseConfigState) -> Self {
        Self {
            db,
            config,
            sessions: SessionStore::new(),
            rate_limiter: LoginRateLimiter::new(),
            runtime: Arc::new(AsyncMutex::new(PortalRuntime {
                running: None,
                last_error: None,
            })),
        }
    }

    fn build_app_state(&self) -> PortalAppState {
        PortalAppState {
            db: self.db.clone(),
            config: self.config.clone(),
            sessions: self.sessions.clone(),
            rate_limiter: self.rate_limiter.clone(),
        }
    }

    fn spawn_listener(&self, listener: TcpListener, port: u16) -> RunningServer {
        let router = build_router(self.build_app_state());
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
        let cfg = match self.config.portal_config() {
            Ok(cfg) => cfg,
            Err(err) => {
                let mut runtime = self.runtime.lock().await;
                runtime.last_error = Some(err.to_string());
                return;
            }
        };

        let mut runtime = self.runtime.lock().await;

        if !cfg.enabled {
            runtime.last_error = None;
            return;
        }

        if !cfg.has_password() {
            runtime.last_error = Some(
                "Defina uma senha/PIN de acesso antes de ativar o portal externo.".to_string(),
            );
            return;
        }

        if let Ok(mcp_cfg) = self.config.mcp_config()
            && cfg.port == mcp_cfg.port
        {
            runtime.last_error = Some(format!(
                "A porta {} já está configurada para o servidor MCP. Escolha outra porta.",
                cfg.port
            ));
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
                runtime.running = Some(self.spawn_listener(listener, bound_port));
                runtime.last_error = None;
            }
            Err(err) => {
                runtime.last_error = Some(format!(
                    "Não foi possível iniciar o portal externo na porta {}: {err}",
                    cfg.port
                ));
            }
        }
    }

    pub async fn status(&self) -> PortalServerStatus {
        let cfg = self.config.portal_config().unwrap_or_default();
        let runtime = self.runtime.lock().await;
        let running = runtime.running.is_some();
        let active_port = runtime.running.as_ref().map_or(cfg.port, |srv| srv.port);

        PortalServerStatus {
            enabled: cfg.enabled,
            port: active_port,
            running,
            url: PortalConfig::local_url(active_port),
            has_password: cfg.has_password(),
            last_error: runtime.last_error.clone(),
        }
    }

    pub async fn apply_settings(
        &self,
        input: UpdatePortalSettingsInput,
    ) -> AppResult<PortalServerStatus> {
        if input.port < MIN_PORTAL_PORT {
            return Err(AppError::validation(
                "port",
                "A porta do portal externo deve estar entre 1024 e 65535.",
            ));
        }

        if input.enabled {
            let mcp_port = self.config.mcp_config()?.port;
            if input.port == mcp_port {
                return Err(AppError::conflict_field(
                    "port",
                    format!(
                        "A porta {} já está configurada para o servidor MCP. Escolha outra porta.",
                        input.port
                    ),
                ));
            }
        }

        let mut runtime = self.runtime.lock().await;
        let existing_cfg = self.config.portal_config()?;
        let (next_hash, next_salt, password_changed) =
            resolve_password_credentials(&input, &existing_cfg)?;

        if !input.enabled {
            if let Some(existing) = runtime.running.take() {
                existing.stop().await;
            }
            self.sessions.clear();
            let next_cfg = PortalConfig {
                enabled: false,
                port: input.port,
                access_password_hash: next_hash,
                access_password_salt: next_salt,
            };
            self.config.set_portal_config(next_cfg.clone())?;
            runtime.last_error = None;

            return Ok(build_portal_status(&next_cfg, false, None));
        }

        if password_changed {
            self.sessions.clear();
        }

        if let Some(existing) = &runtime.running
            && existing.port == input.port
        {
            let next_cfg = PortalConfig {
                enabled: true,
                port: input.port,
                access_password_hash: next_hash,
                access_password_salt: next_salt,
            };
            self.config.set_portal_config(next_cfg.clone())?;
            runtime.last_error = None;

            return Ok(build_portal_status(&next_cfg, true, None));
        }

        let Ok(listener) = TcpListener::bind(("127.0.0.1", input.port)).await else {
            let message = format!(
                "A porta {} já está em uso por outro aplicativo. Escolha outra porta.",
                input.port
            );
            if runtime.running.is_none() {
                runtime.last_error = Some(message.clone());
            }
            return Err(AppError::conflict_field("port", message));
        };

        let bound_port = listener.local_addr().map_or(input.port, |addr| addr.port());
        let persisted_cfg = PortalConfig {
            enabled: true,
            port: bound_port,
            access_password_hash: next_hash,
            access_password_salt: next_salt,
        };

        if let Err(err) = self.config.set_portal_config(persisted_cfg.clone()) {
            drop(listener);
            return Err(err);
        }

        if let Some(existing) = runtime.running.take() {
            existing.stop().await;
        }

        runtime.running = Some(self.spawn_listener(listener, bound_port));
        runtime.last_error = None;

        Ok(build_portal_status(&persisted_cfg, true, None))
    }

    pub async fn shutdown(&self) {
        let mut runtime = self.runtime.lock().await;
        if let Some(existing) = runtime.running.take() {
            existing.stop().await;
        }
        self.sessions.clear();
    }
}

#[cfg(test)]
mod tests {
    use reqwest::Client;
    use serde_json::{Value, json};
    use tokio::net::TcpListener;

    use super::*;
    use crate::commands::clients::create_client_db;
    use crate::commands::service_orders::create_service_order_db;
    use crate::commands::settings::update_workshop_settings_db;
    use crate::commands::vehicles::create_vehicle_db;
    use crate::db::open_in_memory_db;
    use crate::models::client::ClientInput;
    use crate::models::service_order::{
        CreateServiceOrderInput, ServiceOrderItemDetails, ServiceOrderItemInput,
        ServiceOrderItemKind,
    };
    use crate::models::settings::UpdateWorkshopSettingsInput;
    use crate::models::vehicle::VehicleInput;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    async fn find_free_port() -> Result<u16, std::io::Error> {
        let probe = TcpListener::bind("127.0.0.1:0").await?;
        let port = probe.local_addr()?.port();
        drop(probe);
        Ok(port)
    }

    fn seed_portal_db(order_count: usize) -> Result<DbState, Box<dyn std::error::Error>> {
        let mut conn = open_in_memory_db()?;
        update_workshop_settings_db(
            &conn,
            UpdateWorkshopSettingsInput {
                legal_name: "Oficina Teste Ltda".to_string(),
                trade_name: Some("Auto Center Teste".to_string()),
                cnpj: "12.345.678/0001-90".to_string(),
                address: "Rua Central, 123".to_string(),
                phone: "(11) 99999-0000".to_string(),
                email: None,
            },
        )?;
        let client_rec = create_client_db(
            &conn,
            ClientInput {
                name: "Maria Oliveira".to_string(),
                phone: Some("11988887777".to_string()),
                document: None,
                email: None,
                notes: None,
            },
        )?;
        let vehicle_rec = create_vehicle_db(
            &conn,
            VehicleInput {
                client_id: client_rec.id,
                plate: "ABC1D23".to_string(),
                brand: "Fiat".to_string(),
                model: "Argo".to_string(),
                year: Some(2022),
                color: Some("Branco".to_string()),
                mileage: Some(32000),
                notes: None,
            },
        )?;
        for idx in 1..=order_count {
            create_service_order_db(
                &mut conn,
                CreateServiceOrderInput {
                    vehicle_id: vehicle_rec.id,
                    description: format!("Serviço #{idx}"),
                    diagnosis: None,
                    discount_cents: None,
                    footer_notes: None,
                    due_at: None,
                    items: vec![ServiceOrderItemInput {
                        kind: ServiceOrderItemKind::Service,
                        description: "Mão de obra".to_string(),
                        quantity: 1,
                        unit_price_cents: 10_000,
                        discount_cents: None,
                        parent_item_id: None,
                        parent_item_index: None,
                        details: ServiceOrderItemDetails::default(),
                    }],
                },
            )?;
        }
        Ok(DbState::new(conn))
    }

    #[tokio::test]
    async fn portal_server_lifecycle_and_port_conflict_guards() -> TestResult {
        let dir = tempfile::tempdir()?;
        let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
        let db = seed_portal_db(1)?;
        let portal_state = PortalServerState::new(db.clone(), config.clone());
        let lookup = crate::simples_api::PlateLookupState::init_from_data_dir(dir.path())?;
        let mcp_state =
            crate::mcp::server::McpServerState::new(db, config.clone(), lookup, Arc::new(|_| {}));

        let port = find_free_port().await?;

        // Cannot enable without password
        let Err(err) = portal_state
            .apply_settings(UpdatePortalSettingsInput {
                enabled: true,
                port,
                password: None,
            })
            .await
        else {
            return Err("expected password validation error".into());
        };
        assert_eq!(err.payload().code, "VALIDATION_ERROR");

        // Rejects conflict with configured MCP port
        let mcp_port = config.mcp_config()?.port;
        let Err(conflict_err) = portal_state
            .apply_settings(UpdatePortalSettingsInput {
                enabled: true,
                port: mcp_port,
                password: Some("4321".to_string()),
            })
            .await
        else {
            return Err("expected MCP port conflict error".into());
        };
        assert_eq!(conflict_err.payload().code, "CONFLICT");
        assert_eq!(conflict_err.payload().field.as_deref(), Some("port"));

        // Starts portal on free port
        let status = portal_state
            .apply_settings(UpdatePortalSettingsInput {
                enabled: true,
                port,
                password: Some("4321".to_string()),
            })
            .await?;
        assert!(status.running);
        assert!(status.has_password);
        assert_eq!(status.port, port);

        // Symmetric guard: MCP rejects enabling on active portal port
        let Err(mcp_conflict) = mcp_state
            .apply_settings(crate::models::mcp::UpdateMcpSettingsInput {
                enabled: true,
                port,
                read_only: true,
            })
            .await
        else {
            return Err("expected symmetric portal port conflict in MCP".into());
        };
        assert_eq!(mcp_conflict.payload().code, "CONFLICT");
        assert_eq!(mcp_conflict.payload().field.as_deref(), Some("port"));

        // Disabled MCP can share the portal's port without blocking portal shutdown
        let disabled_mcp = mcp_state
            .apply_settings(crate::models::mcp::UpdateMcpSettingsInput {
                enabled: false,
                port,
                read_only: true,
            })
            .await?;
        assert!(!disabled_mcp.enabled);

        let disabled_portal = portal_state
            .apply_settings(UpdatePortalSettingsInput {
                enabled: false,
                port,
                password: None,
            })
            .await?;
        assert!(!disabled_portal.enabled);
        assert!(!disabled_portal.running);

        portal_state.shutdown().await;
        Ok(())
    }

    async fn login_cookie_pair(
        http: &Client,
        base_url: &str,
        password: &str,
    ) -> Result<String, Box<dyn std::error::Error>> {
        let login = http
            .post(format!("{base_url}/api/auth/login"))
            .json(&json!({ "password": password, "rememberMe": true }))
            .send()
            .await?;
        assert_eq!(login.status(), reqwest::StatusCode::OK);
        let set_cookie = login
            .headers()
            .get(reqwest::header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .ok_or("missing Set-Cookie header")?;
        assert!(set_cookie.contains("HttpOnly"));
        assert!(set_cookie.contains("SameSite=Lax"));
        assert!(set_cookie.contains("Max-Age=2592000"));
        Ok(set_cookie
            .split(';')
            .next()
            .ok_or("malformed Set-Cookie header")?
            .to_string())
    }

    #[tokio::test]
    async fn portal_server_auth_pagination_and_security_headers() -> TestResult {
        let dir = tempfile::tempdir()?;
        let (config, _disk_conn) = DatabaseConfigState::init_from_data_dir(dir.path())?;
        let db = seed_portal_db(18)?;
        let state = PortalServerState::new(db, config.clone());
        let port = find_free_port().await?;

        state
            .apply_settings(UpdatePortalSettingsInput {
                enabled: true,
                port,
                password: Some("4321".to_string()),
            })
            .await?;

        // Verify password is stored hashed, never plaintext
        let saved_cfg = config.portal_config()?;
        assert_ne!(saved_cfg.access_password_hash.as_deref(), Some("4321"));
        assert!(saved_cfg.access_password_salt.is_some());

        let base_url = format!("http://127.0.0.1:{port}");
        let http = Client::new();

        // Public health + defensive headers
        let health_resp = http.get(format!("{base_url}/api/health")).send().await?;
        assert_eq!(health_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            health_resp
                .headers()
                .get("x-robots-tag")
                .and_then(|v| v.to_str().ok()),
            Some("noindex, nofollow")
        );
        assert_eq!(
            health_resp
                .headers()
                .get("x-frame-options")
                .and_then(|v| v.to_str().ok()),
            Some("DENY")
        );
        assert_eq!(
            health_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );

        // Protected route returns 401 before login
        let unauth_resp = http
            .get(format!("{base_url}/api/service-orders"))
            .send()
            .await?;
        assert_eq!(unauth_resp.status(), reqwest::StatusCode::UNAUTHORIZED);

        // Valid login sets cookie
        let cookie_pair = login_cookie_pair(&http, &base_url, "4321").await?;

        // Descending ID order & pagination (18 items -> page 1 has 15 items: IDs 18..=4)
        let page1: Value = http
            .get(format!("{base_url}/api/service-orders"))
            .header(reqwest::header::COOKIE, &cookie_pair)
            .send()
            .await?
            .json()
            .await?;
        assert_eq!(page1["total"], 18);
        assert_eq!(page1["page"], 1);
        assert_eq!(page1["totalPages"], 2);
        assert_eq!(page1["hasNextPage"], true);
        assert_eq!(page1["hasPrevPage"], false);
        let items1 = page1["items"].as_array().ok_or("missing items")?;
        assert_eq!(items1.len(), 15);
        assert_eq!(items1[0]["id"], 18);
        assert_eq!(items1[14]["id"], 4);

        // Page 2 has IDs 3, 2, 1
        let page2: Value = http
            .get(format!("{base_url}/api/service-orders?page=2"))
            .header(reqwest::header::COOKIE, &cookie_pair)
            .send()
            .await?
            .json()
            .await?;
        let items2 = page2["items"].as_array().ok_or("missing items2")?;
        assert_eq!(items2.len(), 3);
        assert_eq!(items2[0]["id"], 3);
        assert_eq!(items2[2]["id"], 1);

        // Unmatched /api/* (including /api and /api/) returns 404 JSON; /mcp does not exist
        let mcp_resp = http.post(format!("{base_url}/mcp")).send().await?;
        assert_eq!(mcp_resp.status(), reqwest::StatusCode::METHOD_NOT_ALLOWED);
        for path in ["/api", "/api/", "/api/unknown"] {
            let resp = http.get(format!("{base_url}{path}")).send().await?;
            assert_eq!(resp.status(), reqwest::StatusCode::NOT_FOUND);
            assert_eq!(
                resp.headers()
                    .get("cache-control")
                    .and_then(|v| v.to_str().ok()),
                Some("no-store")
            );
            let body: Value = resp.json().await?;
            assert_eq!(body["code"], "NOT_FOUND");
        }

        state.shutdown().await;
        Ok(())
    }
}
