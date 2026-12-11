use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::DbState;
use crate::commands::clients::{
    archive_client_db, create_client_db, get_client_db, list_clients_filtered_db,
    unarchive_client_db, update_client_db,
};
use crate::commands::dashboard::get_dashboard_summary_db;
use crate::commands::service_orders::{
    add_service_order_item_db, archive_service_order_db, create_service_order_db,
    get_service_order_detail_db, list_service_orders_filtered_db, remove_service_order_item_db,
    search_service_history_db, unarchive_service_order_db, update_service_order_db,
    update_service_order_item_db, update_service_order_status_db,
};
use crate::commands::settings::get_workshop_settings_db;
use crate::commands::vehicles::{
    archive_vehicle_db, create_vehicle_db, get_vehicle_db, list_vehicles_filtered_db,
    unarchive_vehicle_db, update_vehicle_db,
};
use crate::config::DatabaseConfigState;
use crate::error::{AppError, AppResult, ErrorPayload};
use crate::mcp::JsonRpcError;
use crate::models::client::ClientInput;
use crate::models::mcp::DataChangedEvent;
use crate::models::service_order::{
    CreateServiceOrderInput, ServiceOrderItemDetails, ServiceOrderItemInput, ServiceOrderItemKind,
    ServiceOrderStatus, UpdateServiceOrderInput,
};
use crate::models::vehicle::VehicleInput;
use crate::simples_api::PlateLookupState;

#[derive(Clone)]
pub struct McpToolContext {
    pub db: DbState,
    pub config: DatabaseConfigState,
    pub plate_lookup: PlateLookupState,
    pub read_only: Arc<AtomicBool>,
    pub on_data_changed: Arc<dyn Fn(DataChangedEvent) + Send + Sync>,
}

impl McpToolContext {
    pub fn emit_change(&self, entity: &str, action: &str, entity_id: Option<i64>) {
        (self.on_data_changed)(DataChangedEvent {
            entity: entity.to_string(),
            action: action.to_string(),
            entity_id,
            source: "mcp".to_string(),
        });
    }
}

#[derive(Debug, Clone)]
pub struct ToolCallOutcome {
    pub text: String,
    pub is_error: bool,
}

impl ToolCallOutcome {
    fn success<T: Serialize>(value: &T) -> Self {
        let text = serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string());
        Self {
            text,
            is_error: false,
        }
    }

    fn success_message(message: &str, id: Option<i64>) -> Self {
        let payload = json!({
            "ok": true,
            "message": message,
            "id": id,
        });
        Self::success(&payload)
    }

    fn error_payload(payload: &ErrorPayload) -> Self {
        let text = serde_json::to_string_pretty(payload).unwrap_or_else(|_| {
            format!(
                r#"{{"code":"{}","message":"{}"}}"#,
                payload.code, payload.message
            )
        });
        Self {
            text,
            is_error: true,
        }
    }

    fn error_app(err: &AppError) -> Self {
        Self::error_payload(&err.payload())
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct ListClientsParams {
    /// Termo opcional de busca por nome, telefone, CPF/CNPJ ou e-mail.
    search: Option<String>,
    /// Se verdadeiro, inclui clientes arquivados na listagem. Padrão: false.
    include_archived: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct IdParams {
    /// Identificador numérico único do registro.
    id: i64,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct ListVehiclesParams {
    /// ID opcional do cliente para filtrar os veículos vinculados.
    client_id: Option<i64>,
    /// Termo opcional de busca por placa, marca, modelo ou nome do cliente.
    search: Option<String>,
    /// Se verdadeiro, inclui veículos arquivados na listagem. Padrão: false.
    include_archived: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct LookupPlateParams {
    /// Placa do veículo no formato antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).
    plate: String,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct ListServiceOrdersParams {
    /// Filtro opcional de status: `open`, `in_progress`, `waiting_parts`, `completed` ou `canceled`.
    status: Option<ServiceOrderStatus>,
    /// Termo opcional de busca por número da OS, placa, modelo, descrição ou cliente.
    search: Option<String>,
    /// Se verdadeiro, inclui ordens de serviço arquivadas. Padrão: false.
    include_archived: Option<bool>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct SearchServiceHistoryParams {
    /// Texto de busca do serviço (mínimo 2 caracteres), ex.: "troca de óleo".
    query: String,
    /// ID opcional do veículo atual para priorizar histórico do mesmo veículo/modelo/marca.
    vehicle_id: Option<i64>,
    /// ID opcional de OS para excluir dos resultados.
    exclude_order_id: Option<i64>,
    /// Quantidade máxima de sugestões retornadas (1 a 50). Padrão: 8.
    limit: Option<i64>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct CreateClientParams {
    /// Nome completo do cliente (obrigatório).
    name: String,
    /// Telefone/WhatsApp do cliente.
    phone: Option<String>,
    /// CPF ou CNPJ do cliente.
    document: Option<String>,
    /// E-mail do cliente.
    email: Option<String>,
    /// Observações internas sobre o cliente.
    notes: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct UpdateClientParams {
    /// ID do cliente ativo a atualizar.
    id: i64,
    /// Nome completo do cliente (obrigatório).
    name: String,
    /// Telefone/WhatsApp do cliente.
    phone: Option<String>,
    /// CPF ou CNPJ do cliente.
    document: Option<String>,
    /// E-mail do cliente.
    email: Option<String>,
    /// Observações internas sobre o cliente.
    notes: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct CreateVehicleParams {
    /// ID do cliente ativo proprietário do veículo.
    client_id: i64,
    /// Placa no formato antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).
    plate: String,
    /// Marca do veículo (obrigatório), ex.: "Volkswagen".
    brand: String,
    /// Modelo do veículo (obrigatório), ex.: "Gol 1.6".
    model: String,
    /// Ano de fabricação/modelo (1900 a 2100).
    year: Option<i32>,
    /// Cor do veículo.
    color: Option<String>,
    /// Quilometragem atual (não negativa).
    mileage: Option<i64>,
    /// Observações sobre o veículo.
    notes: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct UpdateVehicleParams {
    /// ID do veículo ativo a atualizar.
    id: i64,
    /// ID do cliente ativo proprietário do veículo.
    client_id: i64,
    /// Placa no formato antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).
    plate: String,
    /// Marca do veículo (obrigatório).
    brand: String,
    /// Modelo do veículo (obrigatório).
    model: String,
    /// Ano de fabricação/modelo (1900 a 2100).
    year: Option<i32>,
    /// Cor do veículo.
    color: Option<String>,
    /// Quilometragem atual (não negativa).
    mileage: Option<i64>,
    /// Observações sobre o veículo.
    notes: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct McpServiceOrderItemInput {
    /// Tipo do item: "service" (mão de obra) ou "part" (peça).
    kind: ServiceOrderItemKind,
    /// Descrição do serviço ou peça (obrigatório).
    description: String,
    /// Quantidade (inteiro maior que zero).
    quantity: i64,
    /// Preço unitário em CENTAVOS (ex.: 15000 = R$ 150,00).
    unit_price_cents: i64,
    /// Desconto opcional do item em CENTAVOS (ex.: 500 = R$ 5,00).
    discount_cents: Option<i64>,
    /// ID de um serviço existente na OS para vincular uma peça.
    parent_item_id: Option<i64>,
    /// Índice (0-based) de um item "service" anterior na mesma lista para vincular uma peça.
    parent_item_index: Option<usize>,
    #[serde(flatten)]
    details: ServiceOrderItemDetails,
}

impl From<McpServiceOrderItemInput> for ServiceOrderItemInput {
    fn from(value: McpServiceOrderItemInput) -> Self {
        Self {
            kind: value.kind,
            description: value.description,
            quantity: value.quantity,
            unit_price_cents: value.unit_price_cents,
            discount_cents: value.discount_cents,
            parent_item_id: value.parent_item_id,
            parent_item_index: value.parent_item_index,
            details: value.details,
        }
    }
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct CreateServiceOrderParams {
    /// ID do veículo ativo para o qual a OS será aberta.
    vehicle_id: i64,
    /// Descrição principal da solicitação/revisão (obrigatório).
    description: String,
    /// Diagnóstico técnico opcional.
    diagnosis: Option<String>,
    /// Desconto geral da OS em CENTAVOS (ex.: 1000 = R$ 10,00).
    discount_cents: Option<i64>,
    /// Observações de rodapé/garantia exibidas na impressão da OS.
    footer_notes: Option<String>,
    /// Previsão de entrega em formato ISO (ex.: "2026-12-10").
    due_at: Option<String>,
    /// Lista opcional de serviços e peças iniciais da OS.
    #[serde(default)]
    items: Vec<McpServiceOrderItemInput>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct UpdateServiceOrderParams {
    /// ID da ordem de serviço ativa a atualizar.
    id: i64,
    /// ID opcional do veículo (se desejar reatribuir).
    vehicle_id: Option<i64>,
    /// Novo status: `open`, `in_progress`, `waiting_parts`, `completed` ou `canceled`.
    status: ServiceOrderStatus,
    /// Descrição principal da OS (obrigatório).
    description: String,
    /// Diagnóstico técnico opcional.
    diagnosis: Option<String>,
    /// Desconto geral da OS em CENTAVOS (0 ou positivo).
    discount_cents: i64,
    /// Observações de rodapé/garantia.
    footer_notes: Option<String>,
    /// Previsão de entrega em formato ISO (ex.: "2026-12-10").
    due_at: Option<String>,
    /// Se informado, substitui integralmente os itens da OS por esta lista. Se omitido, mantém os itens atuais.
    items: Option<Vec<McpServiceOrderItemInput>>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct UpdateServiceOrderStatusParams {
    /// ID da ordem de serviço ativa.
    id: i64,
    /// Novo status: `open`, `in_progress`, `waiting_parts`, `completed` ou `canceled`.
    status: ServiceOrderStatus,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct AddServiceOrderItemParams {
    /// ID da ordem de serviço ativa.
    service_order_id: i64,
    /// Tipo do item: "service" (mão de obra) ou "part" (peça).
    kind: ServiceOrderItemKind,
    /// Descrição do serviço ou peça (obrigatório).
    description: String,
    /// Quantidade (inteiro maior que zero).
    quantity: i64,
    /// Preço unitário em CENTAVOS (ex.: 18000 = R$ 180,00).
    unit_price_cents: i64,
    /// Desconto opcional do item em CENTAVOS.
    discount_cents: Option<i64>,
    /// ID opcional de um item "service" da mesma OS para vincular esta peça.
    parent_item_id: Option<i64>,
    #[serde(flatten)]
    details: ServiceOrderItemDetails,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct UpdateServiceOrderItemParams {
    /// ID do item da ordem de serviço a atualizar.
    item_id: i64,
    /// Tipo do item: "service" (mão de obra) ou "part" (peça).
    kind: ServiceOrderItemKind,
    /// Descrição do serviço ou peça (obrigatório).
    description: String,
    /// Quantidade (inteiro maior que zero).
    quantity: i64,
    /// Preço unitário em CENTAVOS (ex.: 18000 = R$ 180,00).
    unit_price_cents: i64,
    /// Desconto opcional do item em CENTAVOS.
    discount_cents: Option<i64>,
    /// ID opcional de um item "service" da mesma OS para vincular esta peça.
    parent_item_id: Option<i64>,
    #[serde(flatten)]
    details: ServiceOrderItemDetails,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct RemoveServiceOrderItemParams {
    /// ID do item da ordem de serviço a remover (se for um serviço com peças vinculadas, as peças também serão removidas).
    item_id: i64,
}

#[derive(Clone, Copy)]
enum ToolKind {
    ReadLocal,
    ReadExternal,
    WriteCreate,
    WriteUpdate,
    WriteDestructive,
}

impl ToolKind {
    const fn annotations(self) -> (bool, bool, bool, bool) {
        match self {
            Self::ReadLocal => (true, false, true, false),
            Self::ReadExternal => (true, false, true, true),
            Self::WriteCreate => (false, false, false, false),
            Self::WriteUpdate => (false, false, true, false),
            Self::WriteDestructive => (false, true, true, false),
        }
    }
}

fn empty_object_schema() -> Value {
    json!({
        "type": "object",
        "properties": {},
        "additionalProperties": false
    })
}

fn schema_for_params<T: JsonSchema>() -> Value {
    let schema = schemars::schema_for!(T);
    let mut value = serde_json::to_value(schema).unwrap_or_else(|_| empty_object_schema());
    if let Some(obj) = value.as_object_mut() {
        obj.entry("type").or_insert_with(|| json!("object"));
    }
    value
}

fn tool_def(name: &str, description: &str, input_schema: Value, kind: ToolKind) -> Value {
    let (read_only_hint, destructive_hint, idempotent_hint, open_world_hint) = kind.annotations();
    json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema,
        "annotations": {
            "readOnlyHint": read_only_hint,
            "destructiveHint": destructive_hint,
            "idempotentHint": idempotent_hint,
            "openWorldHint": open_world_hint,
        }
    })
}

fn read_tool_defs() -> Vec<Value> {
    vec![
        tool_def(
            "get_dashboard_summary",
            "Retorna o resumo do painel da oficina: contadores de ordens de serviço por status, totais de clientes/veículos ativos e as 5 OS mais recentes.",
            empty_object_schema(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "get_workshop_settings",
            "Retorna os dados cadastrais da mecânica (razão social, nome fantasia, CNPJ, endereço, telefone e e-mail). Somente leitura.",
            empty_object_schema(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "list_clients",
            "Lista clientes cadastrados, com busca opcional por nome, telefone, CPF/CNPJ ou e-mail.",
            schema_for_params::<ListClientsParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "get_client",
            "Obtém os detalhes de um cliente ativo pelo ID.",
            schema_for_params::<IdParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "list_vehicles",
            "Lista veículos cadastrados, com filtro opcional por clientId ou busca por placa, marca, modelo ou nome do cliente.",
            schema_for_params::<ListVehiclesParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "get_vehicle",
            "Obtém os detalhes de um veículo ativo pelo ID.",
            schema_for_params::<IdParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "lookup_vehicle_by_plate",
            "Consulta os dados básicos (marca, modelo, ano, cor) de uma placa usando o cache local e a integração configurada.",
            schema_for_params::<LookupPlateParams>(),
            ToolKind::ReadExternal,
        ),
        tool_def(
            "list_service_orders",
            "Lista ordens de serviço (OS), com filtro opcional por status ou busca por número, placa, veículo, cliente ou descrição.",
            schema_for_params::<ListServiceOrdersParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "get_service_order_detail",
            "Obtém os detalhes completos de uma ordem de serviço pelo ID, incluindo veículo, cliente, itens e totais em centavos.",
            schema_for_params::<IdParams>(),
            ToolKind::ReadLocal,
        ),
        tool_def(
            "search_service_history",
            "Busca sugestões de serviços e peças no histórico de OS anteriores com base na descrição e veículo.",
            schema_for_params::<SearchServiceHistoryParams>(),
            ToolKind::ReadLocal,
        ),
    ]
}

fn client_and_vehicle_write_tool_defs() -> Vec<Value> {
    vec![
        tool_def(
            "create_client",
            "Cadastra um novo cliente na oficina. Busque antes com list_clients para evitar duplicidade.",
            schema_for_params::<CreateClientParams>(),
            ToolKind::WriteCreate,
        ),
        tool_def(
            "update_client",
            "Atualiza os dados cadastrais de um cliente ativo.",
            schema_for_params::<UpdateClientParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "archive_client",
            "Arquiva um cliente ativo (soft delete). Falha se houver veículos ativos vinculados.",
            schema_for_params::<IdParams>(),
            ToolKind::WriteDestructive,
        ),
        tool_def(
            "unarchive_client",
            "Restaura um cliente arquivado.",
            schema_for_params::<IdParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "create_vehicle",
            "Cadastra um novo veículo vinculado a um cliente ativo.",
            schema_for_params::<CreateVehicleParams>(),
            ToolKind::WriteCreate,
        ),
        tool_def(
            "update_vehicle",
            "Atualiza os dados de um veículo ativo (placa, marca, modelo, ano, cor, quilometragem, cliente).",
            schema_for_params::<UpdateVehicleParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "archive_vehicle",
            "Arquiva um veículo ativo (soft delete). Falha se houver ordens de serviço ativas vinculadas.",
            schema_for_params::<IdParams>(),
            ToolKind::WriteDestructive,
        ),
        tool_def(
            "unarchive_vehicle",
            "Restaura um veículo arquivado.",
            schema_for_params::<IdParams>(),
            ToolKind::WriteUpdate,
        ),
    ]
}

fn service_order_write_tool_defs() -> Vec<Value> {
    vec![
        tool_def(
            "create_service_order",
            "Cria uma nova ordem de serviço (status inicial 'open') para um veículo ativo, podendo incluir serviços e peças com valores em centavos.",
            schema_for_params::<CreateServiceOrderParams>(),
            ToolKind::WriteCreate,
        ),
        tool_def(
            "update_service_order",
            "Atualiza uma ordem de serviço ativa (status, descrição, diagnóstico, desconto em centavos, previsão e opcionalmente lista completa de itens).",
            schema_for_params::<UpdateServiceOrderParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "update_service_order_status",
            "Altera apenas o status de uma ordem de serviço ativa (open, in_progress, waiting_parts, completed, canceled).",
            schema_for_params::<UpdateServiceOrderStatusParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "archive_service_order",
            "Arquiva uma ordem de serviço ativa (soft delete).",
            schema_for_params::<IdParams>(),
            ToolKind::WriteDestructive,
        ),
        tool_def(
            "unarchive_service_order",
            "Restaura uma ordem de serviço arquivada.",
            schema_for_params::<IdParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "add_service_order_item",
            "Adiciona um item (serviço ou peça) a uma ordem de serviço ativa. Valores em centavos.",
            schema_for_params::<AddServiceOrderItemParams>(),
            ToolKind::WriteCreate,
        ),
        tool_def(
            "update_service_order_item",
            "Atualiza um item existente de uma ordem de serviço ativa. Valores em centavos.",
            schema_for_params::<UpdateServiceOrderItemParams>(),
            ToolKind::WriteUpdate,
        ),
        tool_def(
            "remove_service_order_item",
            "Remove um item de uma ordem de serviço ativa (serviços com peças vinculadas também removem as peças).",
            schema_for_params::<RemoveServiceOrderItemParams>(),
            ToolKind::WriteDestructive,
        ),
    ]
}

#[must_use]
pub fn list_tools(read_only: bool) -> Vec<Value> {
    let mut tools = read_tool_defs();
    if !read_only {
        tools.extend(client_and_vehicle_write_tool_defs());
        tools.extend(service_order_write_tool_defs());
    }
    tools
}

fn is_write_tool(name: &str) -> bool {
    matches!(
        name,
        "create_client"
            | "update_client"
            | "archive_client"
            | "unarchive_client"
            | "create_vehicle"
            | "update_vehicle"
            | "archive_vehicle"
            | "unarchive_vehicle"
            | "create_service_order"
            | "update_service_order"
            | "update_service_order_status"
            | "archive_service_order"
            | "unarchive_service_order"
            | "add_service_order_item"
            | "update_service_order_item"
            | "remove_service_order_item"
    )
}

fn is_read_tool(name: &str) -> bool {
    matches!(
        name,
        "get_dashboard_summary"
            | "get_workshop_settings"
            | "list_clients"
            | "get_client"
            | "list_vehicles"
            | "get_vehicle"
            | "lookup_vehicle_by_plate"
            | "list_service_orders"
            | "get_service_order_detail"
            | "search_service_history"
    )
}

fn parse_params<T: for<'de> Deserialize<'de>>(arguments: Value) -> Result<T, JsonRpcError> {
    let normalized = if arguments.is_null() {
        json!({})
    } else {
        arguments
    };
    serde_json::from_value(normalized)
        .map_err(|err| JsonRpcError::invalid_params(format!("Parâmetros inválidos: {err}")))
}

async fn run_db<T, F>(db: DbState, op: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce(&mut Connection) -> AppResult<T> + Send + 'static,
{
    tokio::task::spawn_blocking(move || {
        let mut conn = db.conn()?;
        op(&mut conn)
    })
    .await
    .map_err(|err| {
        AppError::internal(format!("Falha ao executar tarefa no banco de dados: {err}"))
    })?
}

fn map_outcome<T: Serialize>(result: AppResult<T>) -> ToolCallOutcome {
    match result {
        Ok(value) => ToolCallOutcome::success(&value),
        Err(err) => ToolCallOutcome::error_app(&err),
    }
}

async fn call_read_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    match name {
        "get_dashboard_summary" => {
            let res = run_db(ctx.db.clone(), |conn| get_dashboard_summary_db(conn)).await;
            Ok(map_outcome(res))
        }
        "get_workshop_settings" => {
            let res = run_db(ctx.db.clone(), |conn| get_workshop_settings_db(conn)).await;
            Ok(map_outcome(res))
        }
        "list_clients" => {
            let params: ListClientsParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                list_clients_filtered_db(
                    conn,
                    params.search,
                    params.include_archived.unwrap_or(false),
                )
            })
            .await;
            Ok(map_outcome(res))
        }
        "get_client" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| get_client_db(conn, params.id)).await;
            Ok(map_outcome(res))
        }
        "list_vehicles" => {
            let params: ListVehiclesParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                list_vehicles_filtered_db(
                    conn,
                    params.client_id,
                    params.search,
                    params.include_archived.unwrap_or(false),
                )
            })
            .await;
            Ok(map_outcome(res))
        }
        "get_vehicle" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| get_vehicle_db(conn, params.id)).await;
            Ok(map_outcome(res))
        }
        "lookup_vehicle_by_plate" => {
            let params: LookupPlateParams = parse_params(arguments)?;
            let res = ctx
                .plate_lookup
                .lookup_plate(&ctx.config, &params.plate)
                .await;
            Ok(map_outcome(res))
        }
        "list_service_orders" => {
            let params: ListServiceOrdersParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                list_service_orders_filtered_db(
                    conn,
                    params.status,
                    params.search,
                    params.include_archived.unwrap_or(false),
                )
            })
            .await;
            Ok(map_outcome(res))
        }
        "get_service_order_detail" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                get_service_order_detail_db(conn, params.id)
            })
            .await;
            Ok(map_outcome(res))
        }
        "search_service_history" => {
            let params: SearchServiceHistoryParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                search_service_history_db(
                    conn,
                    &params.query,
                    params.vehicle_id,
                    params.exclude_order_id,
                    params.limit,
                )
            })
            .await;
            Ok(map_outcome(res))
        }
        _ => Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        ))),
    }
}

async fn call_client_write_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    match name {
        "create_client" => {
            let params: CreateClientParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                create_client_db(
                    conn,
                    ClientInput {
                        name: params.name,
                        phone: params.phone,
                        document: params.document,
                        email: params.email,
                        notes: params.notes,
                    },
                )
            })
            .await;
            if let Ok(ref client) = res {
                ctx.emit_change("client", "create", Some(client.id));
            }
            Ok(map_outcome(res))
        }
        "update_client" => {
            let params: UpdateClientParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                update_client_db(
                    conn,
                    params.id,
                    ClientInput {
                        name: params.name,
                        phone: params.phone,
                        document: params.document,
                        email: params.email,
                        notes: params.notes,
                    },
                )
            })
            .await;
            if let Ok(ref client) = res {
                ctx.emit_change("client", "update", Some(client.id));
            }
            Ok(map_outcome(res))
        }
        "archive_client" => {
            let params: IdParams = parse_params(arguments)?;
            let client_id = params.id;
            let res = run_db(ctx.db.clone(), move |conn| {
                archive_client_db(conn, client_id)
            })
            .await;
            Ok(match res {
                Ok(()) => {
                    ctx.emit_change("client", "archive", Some(client_id));
                    ToolCallOutcome::success_message(
                        "Cliente arquivado com sucesso.",
                        Some(client_id),
                    )
                }
                Err(err) => ToolCallOutcome::error_app(&err),
            })
        }
        "unarchive_client" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                unarchive_client_db(conn, params.id)
            })
            .await;
            if let Ok(ref client) = res {
                ctx.emit_change("client", "unarchive", Some(client.id));
            }
            Ok(map_outcome(res))
        }
        _ => Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        ))),
    }
}

async fn call_vehicle_write_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    match name {
        "create_vehicle" => {
            let params: CreateVehicleParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                create_vehicle_db(
                    conn,
                    VehicleInput {
                        client_id: params.client_id,
                        plate: params.plate,
                        brand: params.brand,
                        model: params.model,
                        year: params.year,
                        color: params.color,
                        mileage: params.mileage,
                        notes: params.notes,
                    },
                )
            })
            .await;
            if let Ok(ref vehicle) = res {
                ctx.emit_change("vehicle", "create", Some(vehicle.id));
            }
            Ok(map_outcome(res))
        }
        "update_vehicle" => {
            let params: UpdateVehicleParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                update_vehicle_db(
                    conn,
                    params.id,
                    VehicleInput {
                        client_id: params.client_id,
                        plate: params.plate,
                        brand: params.brand,
                        model: params.model,
                        year: params.year,
                        color: params.color,
                        mileage: params.mileage,
                        notes: params.notes,
                    },
                )
            })
            .await;
            if let Ok(ref vehicle) = res {
                ctx.emit_change("vehicle", "update", Some(vehicle.id));
            }
            Ok(map_outcome(res))
        }
        "archive_vehicle" => {
            let params: IdParams = parse_params(arguments)?;
            let vehicle_id = params.id;
            let res = run_db(ctx.db.clone(), move |conn| {
                archive_vehicle_db(conn, vehicle_id)
            })
            .await;
            Ok(match res {
                Ok(()) => {
                    ctx.emit_change("vehicle", "archive", Some(vehicle_id));
                    ToolCallOutcome::success_message(
                        "Veículo arquivado com sucesso.",
                        Some(vehicle_id),
                    )
                }
                Err(err) => ToolCallOutcome::error_app(&err),
            })
        }
        "unarchive_vehicle" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                unarchive_vehicle_db(conn, params.id)
            })
            .await;
            if let Ok(ref vehicle) = res {
                ctx.emit_change("vehicle", "unarchive", Some(vehicle.id));
            }
            Ok(map_outcome(res))
        }
        _ => Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        ))),
    }
}

async fn call_service_order_crud_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    match name {
        "create_service_order" => {
            let params: CreateServiceOrderParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                create_service_order_db(
                    conn,
                    CreateServiceOrderInput {
                        vehicle_id: params.vehicle_id,
                        description: params.description,
                        diagnosis: params.diagnosis,
                        discount_cents: params.discount_cents,
                        footer_notes: params.footer_notes,
                        due_at: params.due_at,
                        items: params.items.into_iter().map(Into::into).collect(),
                    },
                )
            })
            .await;
            if let Ok(ref detail) = res {
                ctx.emit_change("service_order", "create", Some(detail.order.id));
            }
            Ok(map_outcome(res))
        }
        "update_service_order" => {
            let params: UpdateServiceOrderParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                update_service_order_db(
                    conn,
                    params.id,
                    UpdateServiceOrderInput {
                        vehicle_id: params.vehicle_id,
                        status: params.status,
                        description: params.description,
                        diagnosis: params.diagnosis,
                        discount_cents: params.discount_cents,
                        footer_notes: params.footer_notes,
                        due_at: params.due_at,
                        items: params
                            .items
                            .map(|list| list.into_iter().map(Into::into).collect()),
                    },
                )
            })
            .await;
            if let Ok(ref detail) = res {
                ctx.emit_change("service_order", "update", Some(detail.order.id));
            }
            Ok(map_outcome(res))
        }
        "update_service_order_status" => {
            let params: UpdateServiceOrderStatusParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                update_service_order_status_db(conn, params.id, params.status)
            })
            .await;
            if let Ok(ref order) = res {
                ctx.emit_change("service_order", "update_status", Some(order.id));
            }
            Ok(map_outcome(res))
        }
        "archive_service_order" => {
            let params: IdParams = parse_params(arguments)?;
            let order_id = params.id;
            let res = run_db(ctx.db.clone(), move |conn| {
                archive_service_order_db(conn, order_id)
            })
            .await;
            Ok(match res {
                Ok(()) => {
                    ctx.emit_change("service_order", "archive", Some(order_id));
                    ToolCallOutcome::success_message(
                        "Ordem de serviço arquivada com sucesso.",
                        Some(order_id),
                    )
                }
                Err(err) => ToolCallOutcome::error_app(&err),
            })
        }
        "unarchive_service_order" => {
            let params: IdParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                unarchive_service_order_db(conn, params.id)
            })
            .await;
            if let Ok(ref order) = res {
                ctx.emit_change("service_order", "unarchive", Some(order.id));
            }
            Ok(map_outcome(res))
        }
        _ => Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        ))),
    }
}

async fn call_service_order_item_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    match name {
        "add_service_order_item" => {
            let params: AddServiceOrderItemParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                add_service_order_item_db(
                    conn,
                    params.service_order_id,
                    ServiceOrderItemInput {
                        kind: params.kind,
                        description: params.description,
                        quantity: params.quantity,
                        unit_price_cents: params.unit_price_cents,
                        discount_cents: params.discount_cents,
                        parent_item_id: params.parent_item_id,
                        parent_item_index: None,
                        details: params.details,
                    },
                )
            })
            .await;
            if let Ok(ref detail) = res {
                ctx.emit_change("service_order", "add_item", Some(detail.order.id));
            }
            Ok(map_outcome(res))
        }
        "update_service_order_item" => {
            let params: UpdateServiceOrderItemParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                update_service_order_item_db(
                    conn,
                    params.item_id,
                    ServiceOrderItemInput {
                        kind: params.kind,
                        description: params.description,
                        quantity: params.quantity,
                        unit_price_cents: params.unit_price_cents,
                        discount_cents: params.discount_cents,
                        parent_item_id: params.parent_item_id,
                        parent_item_index: None,
                        details: params.details,
                    },
                )
            })
            .await;
            if let Ok(ref detail) = res {
                ctx.emit_change("service_order", "update_item", Some(detail.order.id));
            }
            Ok(map_outcome(res))
        }
        "remove_service_order_item" => {
            let params: RemoveServiceOrderItemParams = parse_params(arguments)?;
            let res = run_db(ctx.db.clone(), move |conn| {
                remove_service_order_item_db(conn, params.item_id)
            })
            .await;
            if let Ok(ref detail) = res {
                ctx.emit_change("service_order", "remove_item", Some(detail.order.id));
            }
            Ok(map_outcome(res))
        }
        _ => Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        ))),
    }
}

pub async fn call_tool(
    ctx: &McpToolContext,
    name: &str,
    arguments: Value,
) -> Result<ToolCallOutcome, JsonRpcError> {
    let is_write = is_write_tool(name);
    if !is_write && !is_read_tool(name) {
        return Err(JsonRpcError::method_not_found(format!(
            "Ferramenta desconhecida: {name}"
        )));
    }

    if is_write && ctx.read_only.load(Ordering::Relaxed) {
        return Ok(ToolCallOutcome::error_payload(&ErrorPayload {
            code: "READ_ONLY_MODE".to_string(),
            message: "O servidor MCP está em modo somente leitura. Desative o modo somente leitura nas Configurações para permitir alterações.".to_string(),
            field: None,
        }));
    }

    match name {
        _ if !is_write => call_read_tool(ctx, name, arguments).await,
        "create_client" | "update_client" | "archive_client" | "unarchive_client" => {
            call_client_write_tool(ctx, name, arguments).await
        }
        "create_vehicle" | "update_vehicle" | "archive_vehicle" | "unarchive_vehicle" => {
            call_vehicle_write_tool(ctx, name, arguments).await
        }
        "add_service_order_item" | "update_service_order_item" | "remove_service_order_item" => {
            call_service_order_item_tool(ctx, name, arguments).await
        }
        _ => call_service_order_crud_tool(ctx, name, arguments).await,
    }
}
