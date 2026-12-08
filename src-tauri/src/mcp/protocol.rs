use std::sync::atomic::Ordering;

use axum::Json;
use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::mcp::tools::{McpToolContext, call_tool, list_tools};

const SUPPORTED_PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";

const OFICINA_SKILL_MD: &str = include_str!("../../../.agents/skills/oficina-mcp/SKILL.md");
const OFICINA_TOOLS_MD: &str =
    include_str!("../../../.agents/skills/oficina-mcp/references/tools.md");

const SERVER_INSTRUCTIONS: &str = "Servidor MCP local do sistema Oficina. Regras importantes: \
1) Valores monetários (unitPriceCents, discountCents, totalCents) são sempre inteiros em CENTAVOS (ex.: R$ 150,00 = 15000). \
2) Antes de criar clientes ou veículos, busque com list_clients ou list_vehicles para evitar duplicidade. \
3) Exclusões usam arquivamento reversível (archive_* / unarchive_*); confirme com o usuário antes de arquivar registros, remover itens ou cancelar/concluir uma OS. \
4) Os dados da oficina (get_workshop_settings) são somente leitura neste servidor.";

pub fn build_router(ctx: McpToolContext) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/skills", get(skills_index_handler))
        .route("/skills/oficina-mcp/SKILL.md", get(skill_main_handler))
        .route(
            "/skills/oficina-mcp/references/tools.md",
            get(skill_tools_handler),
        )
        .route(
            "/mcp",
            get(mcp_get_handler)
                .post(mcp_post_handler)
                .delete(mcp_delete_handler),
        )
        .with_state(ctx)
}

#[must_use]
pub fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    if trimmed == "null" {
        return true;
    }

    let prefixes = [
        "http://localhost",
        "https://localhost",
        "http://127.0.0.1",
        "https://127.0.0.1",
        "http://[::1]",
        "https://[::1]",
    ];

    for prefix in prefixes {
        if let Some(rest) = trimmed.strip_prefix(prefix)
            && (rest.is_empty()
                || (rest.starts_with(':')
                    && rest.len() > 1
                    && rest[1..].chars().all(|c| c.is_ascii_digit())))
        {
            return true;
        }
    }

    false
}

fn validate_origin(headers: &HeaderMap) -> Option<Response> {
    if let Some(origin_header) = headers.get(header::ORIGIN) {
        let valid = origin_header.to_str().is_ok_and(is_allowed_origin);
        if !valid {
            return Some(
                (
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "error": "Forbidden",
                        "message": "Origem não permitida para o servidor MCP local."
                    })),
                )
                    .into_response(),
            );
        }
    }
    None
}

async fn health_handler(State(ctx): State<McpToolContext>) -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": "oficina-mcp",
        "readOnly": ctx.read_only.load(Ordering::Relaxed),
    }))
}

async fn skills_index_handler() -> Response {
    let mut resp = Json(json!({
        "skills": [
            {
                "name": "oficina-mcp",
                "description": "Guia de operação e referência das ferramentas do servidor MCP da Oficina.",
                "skillUrl": "/skills/oficina-mcp/SKILL.md",
                "references": ["/skills/oficina-mcp/references/tools.md"],
            }
        ]
    }))
    .into_response();
    resp.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    resp
}

fn markdown_response(content: &'static str) -> Response {
    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/markdown; charset=utf-8"),
            ),
            (
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                HeaderValue::from_static("*"),
            ),
        ],
        content,
    )
        .into_response()
}

async fn skill_main_handler() -> Response {
    markdown_response(OFICINA_SKILL_MD)
}

async fn skill_tools_handler() -> Response {
    markdown_response(OFICINA_TOOLS_MD)
}

async fn mcp_get_handler(headers: HeaderMap) -> Response {
    if let Some(err_resp) = validate_origin(&headers) {
        return err_resp;
    }

    let mut resp = (
        StatusCode::METHOD_NOT_ALLOWED,
        Json(json!({
            "jsonrpc": "2.0",
            "id": null,
            "error": {
                "code": -32000,
                "message": "Method Not Allowed: use POST /mcp para requisições JSON-RPC."
            }
        })),
    )
        .into_response();
    resp.headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static("POST, DELETE"));
    resp
}

async fn mcp_delete_handler(headers: HeaderMap) -> Response {
    if let Some(err_resp) = validate_origin(&headers) {
        return err_resp;
    }
    StatusCode::NO_CONTENT.into_response()
}

#[derive(Debug, Deserialize)]
struct JsonRpcEnvelope {
    jsonrpc: Option<String>,
    id: Option<Value>,
    method: Option<String>,
    params: Option<Value>,
}

fn json_rpc_result(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn json_rpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        }
    })
}

fn negotiate_protocol_version(params: Option<&Value>) -> &'static str {
    let requested = params
        .and_then(|v| v.get("protocolVersion"))
        .and_then(Value::as_str);

    if let Some(req) = requested {
        for supported in SUPPORTED_PROTOCOL_VERSIONS {
            if req == supported {
                return supported;
            }
        }
    }
    DEFAULT_PROTOCOL_VERSION
}

async fn handle_single_message(ctx: &McpToolContext, raw: Value) -> Option<Value> {
    let parsed: JsonRpcEnvelope = match serde_json::from_value(raw) {
        Ok(env) => env,
        Err(err) => {
            return Some(json_rpc_error(
                Value::Null,
                -32600,
                format!("Requisição JSON-RPC inválida: {err}"),
            ));
        }
    };

    if parsed.jsonrpc.as_deref() != Some("2.0") {
        let id = parsed.id.unwrap_or(Value::Null);
        return Some(json_rpc_error(
            id,
            -32600,
            "Campo 'jsonrpc' deve ser '2.0'.",
        ));
    }

    let Some(method) = parsed.method else {
        let id = parsed.id.unwrap_or(Value::Null);
        return Some(json_rpc_error(id, -32600, "Campo 'method' é obrigatório."));
    };

    // Notifications do not carry an `id` and expect no JSON-RPC response payload.
    let id = parsed.id?;

    if !matches!(id, Value::String(_) | Value::Number(_) | Value::Null) {
        return Some(json_rpc_error(Value::Null, -32600, "Campo 'id' inválido."));
    }

    let params = parsed.params.unwrap_or_else(|| json!({}));

    match method.as_str() {
        "initialize" => {
            let protocol_version = negotiate_protocol_version(Some(&params));
            Some(json_rpc_result(
                id,
                json!({
                    "protocolVersion": protocol_version,
                    "capabilities": {
                        "tools": {
                            "listChanged": false
                        }
                    },
                    "serverInfo": {
                        "name": "oficina",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": SERVER_INSTRUCTIONS
                }),
            ))
        }
        "ping" => Some(json_rpc_result(id, json!({}))),
        "tools/list" => {
            let read_only = ctx.read_only.load(Ordering::Relaxed);
            Some(json_rpc_result(
                id,
                json!({
                    "tools": list_tools(read_only)
                }),
            ))
        }
        "tools/call" => {
            let Some(tool_name) = params
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_string)
            else {
                return Some(json_rpc_error(
                    id,
                    -32602,
                    "Parâmetro 'name' da ferramenta é obrigatório.",
                ));
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            match call_tool(ctx, &tool_name, arguments).await {
                Ok(outcome) => Some(json_rpc_result(
                    id,
                    json!({
                        "content": [{
                            "type": "text",
                            "text": outcome.text
                        }],
                        "isError": outcome.is_error
                    }),
                )),
                Err(rpc_err) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": rpc_err.to_value(),
                })),
            }
        }
        other => Some(json_rpc_error(
            id,
            -32601,
            format!("Método não suportado: {other}"),
        )),
    }
}

async fn mcp_post_handler(
    State(ctx): State<McpToolContext>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(err_resp) = validate_origin(&headers) {
        return err_resp;
    }

    let payload: Value = match serde_json::from_slice(&body) {
        Ok(val) => val,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json_rpc_error(
                    Value::Null,
                    -32700,
                    format!("JSON inválido: {err}"),
                )),
            )
                .into_response();
        }
    };

    match payload {
        Value::Object(_) => match handle_single_message(&ctx, payload).await {
            Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
            None => (StatusCode::ACCEPTED, Body::empty()).into_response(),
        },
        Value::Array(items) => {
            if items.is_empty() {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json_rpc_error(Value::Null, -32600, "Lote JSON-RPC vazio.")),
                )
                    .into_response();
            }
            let mut responses = Vec::new();
            for item in items {
                if let Some(resp) = handle_single_message(&ctx, item).await {
                    responses.push(resp);
                }
            }
            if responses.is_empty() {
                (StatusCode::ACCEPTED, Body::empty()).into_response()
            } else {
                (StatusCode::OK, Json(Value::Array(responses))).into_response()
            }
        }
        _ => (
            StatusCode::BAD_REQUEST,
            Json(json_rpc_error(
                Value::Null,
                -32600,
                "Requisição JSON-RPC inválida.",
            )),
        )
            .into_response(),
    }
}
