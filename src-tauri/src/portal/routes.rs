use std::str::FromStr;

use axum::Json;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use rust_embed::Embed;
use serde::Deserialize;
use serde_json::json;

use crate::DbState;
use crate::commands::service_orders::{get_service_order_detail_db, list_portal_service_orders_db};
use crate::commands::settings::get_workshop_settings_db;
use crate::config::DatabaseConfigState;
use crate::error::AppError;
use crate::models::service_order::ServiceOrderStatus;
use crate::portal::auth::{
    LoginRateLimiter, SessionStore, build_clear_session_cookie, build_session_cookie,
    extract_client_key, extract_session_token, is_https_request, verify_portal_password,
};

#[derive(Embed)]
#[folder = "portal-dist/"]
struct PortalAssets;

#[derive(Clone)]
pub struct PortalAppState {
    pub db: DbState,
    pub config: DatabaseConfigState,
    pub sessions: SessionStore,
    pub rate_limiter: LoginRateLimiter,
}

pub fn build_router(state: PortalAppState) -> Router {
    Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/auth/session", get(auth_session_handler))
        .route("/api/auth/login", post(auth_login_handler))
        .route("/api/auth/logout", post(auth_logout_handler))
        .route("/api/workshop", get(workshop_handler))
        .route("/api/service-orders", get(service_orders_handler))
        .route(
            "/api/service-orders/{id}",
            get(service_order_detail_handler),
        )
        .route("/api", any(api_not_found_handler))
        .route("/api/", any(api_not_found_handler))
        .route("/api/{*rest}", any(api_not_found_handler))
        .route("/", get(static_index_handler))
        .route("/{*path}", get(static_path_handler))
        .layer(middleware::from_fn(defensive_headers_middleware))
        .with_state(state)
}

async fn defensive_headers_middleware(req: Request, next: Next) -> Response {
    let path = req.uri().path();
    let is_api = path == "/api" || path.starts_with("/api/");

    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        HeaderName::from_static("x-robots-tag"),
        HeaderValue::from_static("noindex, nofollow"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    if is_api {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    resp
}

fn app_error_response(err: &AppError) -> Response {
    let status = match err {
        AppError::Validation { .. } => StatusCode::BAD_REQUEST,
        AppError::NotFound(_) => StatusCode::NOT_FOUND,
        AppError::Conflict { .. } => StatusCode::CONFLICT,
        AppError::Database(_) | AppError::External { .. } | AppError::Internal(_) => {
            StatusCode::INTERNAL_SERVER_ERROR
        }
    };
    (status, Json(err.payload())).into_response()
}

fn unauthorized_response() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        Json(json!({
            "code": "UNAUTHORIZED",
            "message": "Autenticação necessária.",
        })),
    )
        .into_response()
}

fn is_authenticated(state: &PortalAppState, headers: &HeaderMap) -> bool {
    extract_session_token(headers).is_some_and(|token| state.sessions.is_valid(&token))
}

async fn health_handler() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": "oficina-portal",
        "readOnly": true,
    }))
}

async fn auth_session_handler(
    State(state): State<PortalAppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let authenticated = is_authenticated(&state, &headers);
    Json(json!({ "authenticated": authenticated }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginRequest {
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    remember_me: bool,
}

async fn auth_login_handler(
    State(state): State<PortalAppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let client_key = extract_client_key(&headers);

    if let Some(retry_after) = state.rate_limiter.check_locked(&client_key) {
        let mut resp = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "code": "RATE_LIMITED",
                "message": "Muitas tentativas de login. Aguarde alguns instantes e tente novamente.",
                "retryAfterSeconds": retry_after,
            })),
        )
            .into_response();
        if let Ok(val) = HeaderValue::from_str(&retry_after.to_string()) {
            resp.headers_mut().insert(header::RETRY_AFTER, val);
        }
        return resp;
    }

    let Ok(payload) = serde_json::from_slice::<LoginRequest>(&body) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "code": "VALIDATION_ERROR",
                "message": "Informe a senha de acesso.",
            })),
        )
            .into_response();
    };

    let Some(password) = payload
        .password
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "code": "VALIDATION_ERROR",
                "message": "Informe a senha de acesso.",
            })),
        )
            .into_response();
    };

    let portal_cfg = match state.config.portal_config() {
        Ok(cfg) => cfg,
        Err(err) => return app_error_response(&err),
    };

    if !verify_portal_password(password, &portal_cfg) {
        let _ = state.rate_limiter.record_failure(&client_key);
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "code": "INVALID_CREDENTIALS",
                "message": "Senha incorreta.",
            })),
        )
            .into_response();
    }

    state.rate_limiter.record_success(&client_key);

    let token = match state.sessions.create_session(payload.remember_me) {
        Ok(token) => token,
        Err(err) => return app_error_response(&err),
    };

    let secure = is_https_request(&headers);
    let cookie_val = build_session_cookie(&token, payload.remember_me, secure);

    let mut resp = (StatusCode::OK, Json(json!({ "authenticated": true }))).into_response();
    if let Ok(header_val) = HeaderValue::from_str(&cookie_val) {
        resp.headers_mut().insert(header::SET_COOKIE, header_val);
    }
    resp
}

async fn auth_logout_handler(State(state): State<PortalAppState>, headers: HeaderMap) -> Response {
    if let Some(token) = extract_session_token(&headers) {
        state.sessions.remove(&token);
    }

    let secure = is_https_request(&headers);
    let cookie_val = build_clear_session_cookie(secure);

    let mut resp = (StatusCode::OK, Json(json!({ "authenticated": false }))).into_response();
    if let Ok(header_val) = HeaderValue::from_str(&cookie_val) {
        resp.headers_mut().insert(header::SET_COOKIE, header_val);
    }
    resp
}

async fn workshop_handler(State(state): State<PortalAppState>, headers: HeaderMap) -> Response {
    if !is_authenticated(&state, &headers) {
        return unauthorized_response();
    }

    let conn = match state.db.conn() {
        Ok(guard) => guard,
        Err(err) => return app_error_response(&err),
    };
    match get_workshop_settings_db(&conn) {
        Ok(settings) => (StatusCode::OK, Json(settings)).into_response(),
        Err(err) => app_error_response(&err),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceOrdersQuery {
    search: Option<String>,
    status: Option<String>,
    page: Option<u32>,
    limit: Option<u32>,
    include_archived: Option<bool>,
}

async fn service_orders_handler(
    State(state): State<PortalAppState>,
    headers: HeaderMap,
    Query(query): Query<ServiceOrdersQuery>,
) -> Response {
    if !is_authenticated(&state, &headers) {
        return unauthorized_response();
    }

    let parsed_status = match query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => match ServiceOrderStatus::from_str(raw) {
            Ok(st) => Some(st),
            Err(err) => return app_error_response(&err),
        },
        None => None,
    };

    let page = query.page.unwrap_or(1).max(1);
    let limit = query.limit.unwrap_or(15).clamp(1, 50);
    let include_archived = query.include_archived.unwrap_or(false);

    let conn = match state.db.conn() {
        Ok(guard) => guard,
        Err(err) => return app_error_response(&err),
    };
    match list_portal_service_orders_db(
        &conn,
        parsed_status,
        query.search,
        page,
        limit,
        include_archived,
    ) {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(err) => app_error_response(&err),
    }
}

async fn service_order_detail_handler(
    State(state): State<PortalAppState>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> Response {
    if !is_authenticated(&state, &headers) {
        return unauthorized_response();
    }

    let Ok(id) = raw_id.trim().parse::<i64>() else {
        return app_error_response(&AppError::validation(
            "id",
            "Identificador da ordem de serviço inválido.",
        ));
    };

    let conn = match state.db.conn() {
        Ok(guard) => guard,
        Err(err) => return app_error_response(&err),
    };
    match get_service_order_detail_db(&conn, id) {
        Ok(detail) => (StatusCode::OK, Json(detail)).into_response(),
        Err(err) => app_error_response(&err),
    }
}

fn api_not_found_response() -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(json!({
            "code": "NOT_FOUND",
            "message": "Rota não encontrada.",
        })),
    )
        .into_response()
}

async fn api_not_found_handler() -> Response {
    api_not_found_response()
}

fn content_type_for_path(path: &str) -> &'static str {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("webmanifest") => "application/manifest+json; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn cache_control_for_path(path: &str) -> &'static str {
    if path == "index.html" || path == "manifest.webmanifest" {
        "no-cache"
    } else if path.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}

fn serve_embedded_asset(path: &str) -> Response {
    let Some(asset) = PortalAssets::get(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let content_type = content_type_for_path(path);
    let cache_control = cache_control_for_path(path);
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static(content_type)),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static(cache_control),
            ),
        ],
        asset.data.into_owned(),
    )
        .into_response()
}

async fn static_index_handler() -> Response {
    serve_embedded_asset("index.html")
}

async fn static_path_handler(Path(raw_path): Path<String>) -> Response {
    let trimmed = raw_path.trim_start_matches('/');
    if trimmed.is_empty() {
        return serve_embedded_asset("index.html");
    }

    if trimmed == "api" || trimmed.starts_with("api/") {
        return api_not_found_response();
    }

    if PortalAssets::get(trimmed).is_some() {
        return serve_embedded_asset(trimmed);
    }

    let looks_like_file = trimmed
        .rsplit('/')
        .next()
        .is_some_and(|segment| segment.contains('.'));
    if looks_like_file {
        return StatusCode::NOT_FOUND.into_response();
    }

    serve_embedded_asset("index.html")
}
