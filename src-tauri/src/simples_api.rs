use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::header::HeaderMap;
use serde::{Deserialize, Serialize};

use crate::config::{DatabaseConfigState, clean_path_buf};
use crate::error::{AppError, AppResult};
use crate::models::vehicle::normalize_plate;

pub const SIMPLES_API_BASE_URL: &str = "https://api.simplesapi.com.br";
pub const PLATE_CACHE_FILE_NAME: &str = "plate-lookup-cache.json";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const BALANCE_CHECK_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ATTEMPTS: u32 = 3;
const MAX_RATE_LIMIT_WAIT_SECS: f64 = 60.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlateVehicleInfo {
    pub plate: String,
    pub brand: Option<String>,
    pub model: Option<String>,
    pub year: Option<i32>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationBalance {
    pub balance_cents: i64,
    pub balance_formatted: String,
    pub low_balance_threshold_cents: Option<i64>,
    pub low_balance_alert_enabled: bool,
    pub is_low_balance: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum IntegrationBalanceResult {
    Ok {
        #[serde(flatten)]
        balance: IntegrationBalance,
    },
    NotConfigured,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum PlateLookupResult {
    Found {
        #[serde(flatten)]
        vehicle: PlateVehicleInfo,
        cached: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        balance: Option<IntegrationBalance>,
    },
    NotFound {
        plate: String,
        cached: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        balance: Option<IntegrationBalance>,
    },
    NotConfigured,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
enum CachedPlateEntry {
    Found(PlateVehicleInfo),
    NotFound,
}

#[derive(Debug, Serialize)]
struct SimplesPlateRequest<'a> {
    plate: &'a str,
}

#[derive(Debug, Default, Deserialize)]
struct SimplesPlateResponse {
    #[serde(default)]
    plate: Option<String>,
    #[serde(default)]
    vehicle_info: Option<SimplesVehicleInfo>,
}

#[derive(Debug, Default, Deserialize)]
struct SimplesVehicleInfo {
    #[serde(default)]
    brand: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    year: Option<i32>,
    #[serde(default)]
    model_year: Option<i32>,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct SimplesErrorBody {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    message: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct SimplesBalanceResponse {
    #[serde(default)]
    balance_cents: i64,
    #[serde(default)]
    balance_formatted: Option<String>,
    #[serde(default)]
    low_balance_threshold_cents: Option<i64>,
    #[serde(default)]
    low_balance_alert_enabled: Option<bool>,
}

fn normalize_non_empty(raw: Option<String>) -> Option<String> {
    raw.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn combine_model_and_version(model: Option<String>, version: Option<String>) -> Option<String> {
    match (normalize_non_empty(model), normalize_non_empty(version)) {
        (Some(m), Some(v)) => {
            if m.to_lowercase().contains(&v.to_lowercase()) {
                Some(m)
            } else {
                Some(format!("{m} {v}"))
            }
        }
        (Some(m), None) => Some(m),
        (None, Some(v)) => Some(v),
        (None, None) => None,
    }
}

fn normalize_year(model_year: Option<i32>, year: Option<i32>) -> Option<i32> {
    model_year
        .filter(|yr| (1900..=2100).contains(yr))
        .or_else(|| year.filter(|yr| (1900..=2100).contains(yr)))
}

fn map_response_to_vehicle_info(
    normalized_plate: &str,
    payload: SimplesPlateResponse,
) -> PlateVehicleInfo {
    let info = payload.vehicle_info.unwrap_or_default();
    let plate = normalize_non_empty(payload.plate)
        .map_or_else(|| normalized_plate.to_string(), |p| p.to_ascii_uppercase());

    PlateVehicleInfo {
        plate,
        brand: normalize_non_empty(info.brand),
        model: combine_model_and_version(info.model, info.version),
        year: normalize_year(info.model_year, info.year),
        color: normalize_non_empty(info.color),
    }
}

fn parse_error_code(body: &str) -> (String, Option<String>) {
    if let Ok(parsed) = serde_json::from_str::<SimplesErrorBody>(body)
        && let Some(code) = normalize_non_empty(parsed.code)
    {
        return (code, normalize_non_empty(parsed.message));
    }
    ("HTTP_ERROR".to_string(), None)
}

fn format_brl_cents(cents: i64) -> String {
    let abs = cents.unsigned_abs();
    let reais = (abs / 100).to_string();
    let centavos = abs % 100;

    let mut grouped = String::with_capacity(reais.len() + reais.len() / 3);
    for (idx, ch) in reais.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let formatted_reais: String = grouped.chars().rev().collect();
    let sign = if cents < 0 { "-" } else { "" };
    format!("{sign}R$ {formatted_reais},{centavos:02}")
}

fn map_balance_response(payload: SimplesBalanceResponse) -> IntegrationBalance {
    let threshold = payload.low_balance_threshold_cents.filter(|&v| v > 0);
    let alert_enabled = payload.low_balance_alert_enabled.unwrap_or(true);
    let is_low_balance = payload.balance_cents <= 0
        || (alert_enabled && threshold.is_some_and(|min| payload.balance_cents <= min));
    let balance_formatted = normalize_non_empty(payload.balance_formatted)
        .unwrap_or_else(|| format_brl_cents(payload.balance_cents));

    IntegrationBalance {
        balance_cents: payload.balance_cents,
        balance_formatted,
        low_balance_threshold_cents: threshold,
        low_balance_alert_enabled: alert_enabled,
        is_low_balance,
    }
}

fn map_api_error_message(code: &str, _api_message: Option<&str>) -> AppError {
    let user_message = match code {
        "INVALID_API_KEY" => "Chave da integração inválida. Verifique a chave nas Configurações.",
        "INSUFFICIENT_BALANCE" => {
            "Saldo insuficiente na integração. Recarregue créditos para continuar consultando placas."
        }
        "EMAIL_NOT_VERIFIED" => "E-mail da conta da integração ainda não foi confirmado.",
        "TERMS_NOT_ACCEPTED" => {
            "Aceite os Termos de Uso no painel da integração para consultar placas."
        }
        "VALIDATION_ERROR" => "Placa inválida para consulta.",
        "RATE_LIMIT_EXCEEDED" => {
            "Limite de consultas por minuto da integração atingido. Tente novamente em instantes."
        }
        "VEHICLE_API_UNAVAILABLE" => {
            "Consulta de placa temporariamente indisponível na integração."
        }
        _ => "Não foi possível consultar a integração no momento.",
    };

    match code {
        "VALIDATION_ERROR" => AppError::validation("plate", user_message),
        "INVALID_API_KEY"
        | "INSUFFICIENT_BALANCE"
        | "EMAIL_NOT_VERIFIED"
        | "TERMS_NOT_ACCEPTED"
        | "RATE_LIMIT_EXCEEDED"
        | "VEHICLE_API_UNAVAILABLE" => AppError::external(code, user_message),
        _ => AppError::internal(user_message),
    }
}

fn compute_rate_limit_wait(headers: &HeaderMap, min_wait: Duration) -> Duration {
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |dur| dur.as_secs_f64());

    let parsed_reset = headers
        .get("X-RateLimit-Reset")
        .and_then(|val| val.to_str().ok())
        .and_then(|raw| raw.trim().parse::<f64>().ok())
        .filter(|secs| secs.is_finite());

    if let Some(reset_secs) = parsed_reset {
        let diff = (reset_secs - now_secs).clamp(0.0, MAX_RATE_LIMIT_WAIT_SECS);
        return Duration::from_secs_f64(diff).max(min_wait);
    }

    min_wait
}

fn load_plate_cache(cache_path: &Path) -> HashMap<String, CachedPlateEntry> {
    if !cache_path.exists() {
        return HashMap::new();
    }

    let Ok(content) = std::fs::read_to_string(cache_path) else {
        return HashMap::new();
    };

    serde_json::from_str::<HashMap<String, CachedPlateEntry>>(&content).unwrap_or_default()
}

fn save_plate_cache(cache_path: &Path, cache: &HashMap<String, CachedPlateEntry>) -> AppResult<()> {
    if let Some(parent) = cache_path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::internal(format!(
                "Não foi possível preparar a pasta do cache de placas: {err}"
            ))
        })?;
    }

    let mut json = serde_json::to_string_pretty(cache)
        .map_err(|err| AppError::internal(format!("Falha ao serializar cache de placas: {err}")))?;
    json.push('\n');

    let tmp_path = cache_path.with_extension("json.tmp");
    std::fs::write(&tmp_path, json.as_bytes()).map_err(|err| {
        AppError::internal(format!("Não foi possível gravar o cache de placas: {err}"))
    })?;
    std::fs::rename(&tmp_path, cache_path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp_path);
        AppError::internal(format!(
            "Não foi possível finalizar a gravação do cache de placas: {err}"
        ))
    })?;

    Ok(())
}

pub fn resolve_api_key(config_state: &DatabaseConfigState) -> AppResult<Option<String>> {
    if let Some(configured) = config_state.simples_api_key()? {
        return Ok(Some(configured));
    }
    Ok(normalize_non_empty(std::env::var("SIMPLES_API_KEY").ok()))
}

#[derive(Clone)]
pub struct PlateLookupState {
    client: reqwest::Client,
    base_url: String,
    cache_path: PathBuf,
    cache: Arc<Mutex<HashMap<String, CachedPlateEntry>>>,
    retry_base_delay: Duration,
}

impl PlateLookupState {
    pub fn init_from_data_dir(data_dir: &Path) -> AppResult<Self> {
        Self::with_options(
            data_dir,
            SIMPLES_API_BASE_URL.to_string(),
            Duration::from_secs(1),
        )
    }

    pub fn with_options(
        data_dir: &Path,
        base_url: String,
        retry_base_delay: Duration,
    ) -> AppResult<Self> {
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|err| {
                AppError::internal(format!(
                    "Não foi possível inicializar o cliente HTTP para consulta de placas: {err}"
                ))
            })?;

        let cache_path = clean_path_buf(&data_dir.join(PLATE_CACHE_FILE_NAME));
        let initial_cache = load_plate_cache(&cache_path);

        Ok(Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
            cache_path,
            cache: Arc::new(Mutex::new(initial_cache)),
            retry_base_delay,
        })
    }

    fn check_cache(&self, normalized_plate: &str) -> AppResult<Option<PlateLookupResult>> {
        let guard = self
            .cache
            .lock()
            .map_err(|_| AppError::internal("Falha ao acessar o cache de placas."))?;

        Ok(guard.get(normalized_plate).map(|entry| match entry {
            CachedPlateEntry::Found(vehicle) => PlateLookupResult::Found {
                vehicle: vehicle.clone(),
                cached: true,
                balance: None,
            },
            CachedPlateEntry::NotFound => PlateLookupResult::NotFound {
                plate: normalized_plate.to_string(),
                cached: true,
                balance: None,
            },
        }))
    }

    fn store_cache_entry(&self, normalized_plate: &str, entry: CachedPlateEntry) {
        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(normalized_plate.to_string(), entry);
            // Ignore disk write failures so an already-paid API response is still returned
            let _ = save_plate_cache(&self.cache_path, &guard);
        }
    }

    async fn fetch_from_api(
        &self,
        normalized_plate: &str,
        api_key: &str,
    ) -> AppResult<CachedPlateEntry> {
        let url = format!("{}/v1/vehicle/plate", self.base_url);

        for attempt in 1..=MAX_ATTEMPTS {
            let Ok(response) = self
                .client
                .post(&url)
                .bearer_auth(api_key)
                .json(&SimplesPlateRequest {
                    plate: normalized_plate,
                })
                .send()
                .await
            else {
                return Err(AppError::internal(
                    "Não foi possível consultar a integração no momento.",
                ));
            };

            let status = response.status();
            let headers = response.headers().clone();

            if status.is_success() {
                let payload: SimplesPlateResponse = response
                    .json()
                    .await
                    .map_err(|_| AppError::internal("Resposta inválida recebida da integração."))?;
                let vehicle = map_response_to_vehicle_info(normalized_plate, payload);
                return Ok(CachedPlateEntry::Found(vehicle));
            }

            if status == reqwest::StatusCode::NOT_FOUND {
                return Ok(CachedPlateEntry::NotFound);
            }

            if attempt < MAX_ATTEMPTS && status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                let wait = compute_rate_limit_wait(&headers, self.retry_base_delay);
                tokio::time::sleep(wait).await;
                continue;
            }

            if attempt < MAX_ATTEMPTS && status == reqwest::StatusCode::SERVICE_UNAVAILABLE {
                let wait = self.retry_base_delay.saturating_mul(attempt);
                tokio::time::sleep(wait).await;
                continue;
            }

            let body = response.text().await.unwrap_or_default();
            let (code, api_message) = parse_error_code(&body);
            return Err(map_api_error_message(&code, api_message.as_deref()));
        }

        Err(AppError::internal(
            "Não foi possível consultar a integração no momento.",
        ))
    }

    async fn fetch_balance(
        &self,
        api_key: &str,
        timeout: Duration,
    ) -> AppResult<IntegrationBalance> {
        let url = format!("{}/v1/billing/balance", self.base_url);
        let Ok(response) = self
            .client
            .get(&url)
            .bearer_auth(api_key)
            .timeout(timeout)
            .send()
            .await
        else {
            return Err(AppError::internal(
                "Não foi possível consultar o saldo da integração no momento.",
            ));
        };

        if response.status().is_success() {
            let payload: SimplesBalanceResponse = response.json().await.map_err(|_| {
                AppError::internal("Resposta de saldo inválida recebida da integração.")
            })?;
            return Ok(map_balance_response(payload));
        }

        let body = response.text().await.unwrap_or_default();
        let (code, api_message) = parse_error_code(&body);
        Err(map_api_error_message(&code, api_message.as_deref()))
    }

    pub async fn get_balance(
        &self,
        config_state: &DatabaseConfigState,
        api_key_override: Option<String>,
    ) -> AppResult<IntegrationBalanceResult> {
        let api_key = match normalize_non_empty(api_key_override) {
            Some(key) => key,
            None => match resolve_api_key(config_state)? {
                Some(key) => key,
                None => return Ok(IntegrationBalanceResult::NotConfigured),
            },
        };

        let balance = self.fetch_balance(&api_key, REQUEST_TIMEOUT).await?;
        Ok(IntegrationBalanceResult::Ok { balance })
    }

    pub async fn lookup_plate(
        &self,
        config_state: &DatabaseConfigState,
        raw_plate: &str,
    ) -> AppResult<PlateLookupResult> {
        let normalized_plate = normalize_plate(raw_plate)?;

        if let Some(cached_result) = self.check_cache(&normalized_plate)? {
            return Ok(cached_result);
        }

        let Some(api_key) = resolve_api_key(config_state)? else {
            return Ok(PlateLookupResult::NotConfigured);
        };

        let entry = self.fetch_from_api(&normalized_plate, &api_key).await?;
        self.store_cache_entry(&normalized_plate, entry.clone());

        let balance = self
            .fetch_balance(&api_key, BALANCE_CHECK_TIMEOUT)
            .await
            .ok();

        Ok(match entry {
            CachedPlateEntry::Found(vehicle) => PlateLookupResult::Found {
                vehicle,
                cached: false,
                balance,
            },
            CachedPlateEntry::NotFound => PlateLookupResult::NotFound {
                plate: normalized_plate,
                cached: false,
                balance,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    #[derive(Clone)]
    struct MockHttpResponse {
        status_line: &'static str,
        headers: Vec<(String, String)>,
        body: String,
    }

    impl MockHttpResponse {
        fn json(status_line: &'static str, body: impl Into<String>) -> Self {
            Self {
                status_line,
                headers: vec![("Content-Type".to_string(), "application/json".to_string())],
                body: body.into(),
            }
        }
    }

    struct MockServer {
        base_url: String,
        plate_hits: Arc<AtomicUsize>,
        balance_hits: Arc<AtomicUsize>,
        handle: tokio::task::JoinHandle<()>,
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.handle.abort();
        }
    }

    fn ok_balance_response(balance_cents: i64, threshold_cents: i64) -> MockHttpResponse {
        MockHttpResponse::json(
            "200 OK",
            format!(
                r#"{{"balance_cents":{balance_cents},"balance_formatted":"{}","low_balance_threshold_cents":{threshold_cents},"low_balance_alert_enabled":true}}"#,
                format_brl_cents(balance_cents)
            ),
        )
    }

    async fn spawn_mock_server_with_balance(
        plate_responses: Vec<MockHttpResponse>,
        balance_responses: Vec<MockHttpResponse>,
    ) -> Result<MockServer, Box<dyn std::error::Error>> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let base_url = format!("http://{addr}");
        let plate_hits = Arc::new(AtomicUsize::new(0));
        let balance_hits = Arc::new(AtomicUsize::new(0));
        let plate_hits_clone = Arc::clone(&plate_hits);
        let balance_hits_clone = Arc::clone(&balance_hits);

        let handle = tokio::spawn(async move {
            let plate_queue =
                std::sync::Mutex::new(std::collections::VecDeque::from(plate_responses));
            let balance_queue =
                std::sync::Mutex::new(std::collections::VecDeque::from(balance_responses));

            while let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = [0_u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req_head = String::from_utf8_lossy(&buf[..n]);
                let is_balance = req_head.starts_with("GET /v1/billing/balance");

                let resp = if is_balance {
                    balance_hits_clone.fetch_add(1, Ordering::SeqCst);
                    let next = balance_queue.lock().ok().and_then(|mut q| q.pop_front());
                    next.unwrap_or_else(|| ok_balance_response(1000, 200))
                } else {
                    plate_hits_clone.fetch_add(1, Ordering::SeqCst);
                    let next = plate_queue.lock().ok().and_then(|mut q| q.pop_front());
                    let Some(r) = next else {
                        break;
                    };
                    r
                };

                let mut raw = format!(
                    "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                    resp.status_line,
                    resp.body.len()
                );
                for (name, value) in &resp.headers {
                    raw.push_str(name);
                    raw.push_str(": ");
                    raw.push_str(value);
                    raw.push_str("\r\n");
                }
                raw.push_str("\r\n");
                raw.push_str(&resp.body);

                let _ = stream.write_all(raw.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        Ok(MockServer {
            base_url,
            plate_hits,
            balance_hits,
            handle,
        })
    }

    async fn spawn_mock_server(
        responses: Vec<MockHttpResponse>,
    ) -> Result<MockServer, Box<dyn std::error::Error>> {
        spawn_mock_server_with_balance(responses, vec![]).await
    }

    fn setup_config_with_key(
        data_dir: &Path,
        key: Option<&str>,
    ) -> Result<DatabaseConfigState, Box<dyn std::error::Error>> {
        let (config_state, _conn) = DatabaseConfigState::init_from_data_dir(data_dir)?;
        if let Some(k) = key {
            config_state.set_simples_api_key(Some(k.to_string()))?;
        }
        Ok(config_state)
    }

    #[tokio::test]
    async fn lookup_returns_found_and_caches_subsequent_calls() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_test"))?;
        let server = spawn_mock_server_with_balance(
            vec![MockHttpResponse::json(
                "200 OK",
                r#"{
                  "plate": "ABC1D23",
                  "vehicle_info": {
                    "brand": "VOLKSWAGEN",
                    "model": "GOL",
                    "version": "1.0 MPI TOTALFLEX",
                    "year": 2020,
                    "model_year": 2021,
                    "color": "BRANCO"
                  },
                  "fipe": null,
                  "battery": null
                }"#,
            )],
            vec![ok_balance_response(150, 200)],
        )
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let first = lookup_state.lookup_plate(&config_state, "abc-1d23").await?;
        assert_eq!(
            first,
            PlateLookupResult::Found {
                vehicle: PlateVehicleInfo {
                    plate: "ABC1D23".to_string(),
                    brand: Some("VOLKSWAGEN".to_string()),
                    model: Some("GOL 1.0 MPI TOTALFLEX".to_string()),
                    year: Some(2021),
                    color: Some("BRANCO".to_string()),
                },
                cached: false,
                balance: Some(IntegrationBalance {
                    balance_cents: 150,
                    balance_formatted: "R$ 1,50".to_string(),
                    low_balance_threshold_cents: Some(200),
                    low_balance_alert_enabled: true,
                    is_low_balance: true,
                }),
            }
        );
        assert_eq!(server.balance_hits.load(Ordering::SeqCst), 1);

        let second = lookup_state.lookup_plate(&config_state, "ABC1D23").await?;
        assert_eq!(
            second,
            PlateLookupResult::Found {
                vehicle: PlateVehicleInfo {
                    plate: "ABC1D23".to_string(),
                    brand: Some("VOLKSWAGEN".to_string()),
                    model: Some("GOL 1.0 MPI TOTALFLEX".to_string()),
                    year: Some(2021),
                    color: Some("BRANCO".to_string()),
                },
                cached: true,
                balance: None,
            }
        );
        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 1);
        assert_eq!(server.balance_hits.load(Ordering::SeqCst), 1);

        // Reloading state from disk still serves from persistent cache
        let reloaded_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;
        let third = reloaded_state
            .lookup_plate(&config_state, "ABC1D23")
            .await?;
        assert!(matches!(
            third,
            PlateLookupResult::Found {
                cached: true,
                balance: None,
                ..
            }
        ));
        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 1);

        Ok(())
    }

    #[tokio::test]
    async fn lookup_handles_nullable_fields_and_avoids_duplicate_version() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_test"))?;
        let server = spawn_mock_server(vec![
            MockHttpResponse::json(
                "200 OK",
                r#"{
                  "plate": "XYZ1234",
                  "vehicle_info": {
                    "brand": "FIAT",
                    "model": "UNO MILLE",
                    "version": null,
                    "year": 2012,
                    "model_year": null,
                    "color": null
                  },
                  "fipe": null,
                  "battery": null
                }"#,
            ),
            MockHttpResponse::json(
                "200 OK",
                r#"{
                  "plate": "DEF5678",
                  "vehicle_info": {
                    "brand": "HONDA",
                    "model": "CIVIC EXL 2.0",
                    "version": "exl 2.0",
                    "year": 2020,
                    "model_year": 2020,
                    "color": "PRATA"
                  }
                }"#,
            ),
        ])
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let first = lookup_state.lookup_plate(&config_state, "XYZ-1234").await?;
        assert_eq!(
            first,
            PlateLookupResult::Found {
                vehicle: PlateVehicleInfo {
                    plate: "XYZ1234".to_string(),
                    brand: Some("FIAT".to_string()),
                    model: Some("UNO MILLE".to_string()),
                    year: Some(2012),
                    color: None,
                },
                cached: false,
                balance: Some(IntegrationBalance {
                    balance_cents: 1000,
                    balance_formatted: "R$ 10,00".to_string(),
                    low_balance_threshold_cents: Some(200),
                    low_balance_alert_enabled: true,
                    is_low_balance: false,
                }),
            }
        );

        let second = lookup_state.lookup_plate(&config_state, "DEF5678").await?;
        assert_eq!(
            second,
            PlateLookupResult::Found {
                vehicle: PlateVehicleInfo {
                    plate: "DEF5678".to_string(),
                    brand: Some("HONDA".to_string()),
                    model: Some("CIVIC EXL 2.0".to_string()),
                    year: Some(2020),
                    color: Some("PRATA".to_string()),
                },
                cached: false,
                balance: Some(IntegrationBalance {
                    balance_cents: 1000,
                    balance_formatted: "R$ 10,00".to_string(),
                    low_balance_threshold_cents: Some(200),
                    low_balance_alert_enabled: true,
                    is_low_balance: false,
                }),
            }
        );

        Ok(())
    }

    #[tokio::test]
    async fn lookup_caches_404_not_found_and_tolerates_balance_failure() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_test"))?;
        let server = spawn_mock_server_with_balance(
            vec![MockHttpResponse::json(
                "404 Not Found",
                r#"{"error":true,"code":"VEHICLE_NOT_FOUND","message":"Nenhum dado encontrado"}"#,
            )],
            vec![MockHttpResponse::json(
                "503 Service Unavailable",
                r#"{"error":true,"code":"SERVICE_UNAVAILABLE","message":"Indisponível"}"#,
            )],
        )
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let first = lookup_state.lookup_plate(&config_state, "QWE1R23").await?;
        assert_eq!(
            first,
            PlateLookupResult::NotFound {
                plate: "QWE1R23".to_string(),
                cached: false,
                balance: None,
            }
        );

        let second = lookup_state.lookup_plate(&config_state, "QWE1R23").await?;
        assert_eq!(
            second,
            PlateLookupResult::NotFound {
                plate: "QWE1R23".to_string(),
                cached: true,
                balance: None,
            }
        );
        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 1);

        Ok(())
    }

    #[tokio::test]
    async fn lookup_retries_503_and_429_and_succeeds() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_test"))?;
        let server = spawn_mock_server(vec![
            MockHttpResponse::json(
                "503 Service Unavailable",
                r#"{"error":true,"code":"VEHICLE_API_UNAVAILABLE","message":"Indisponível"}"#,
            ),
            MockHttpResponse {
                status_line: "429 Too Many Requests",
                headers: vec![
                    ("Content-Type".to_string(), "application/json".to_string()),
                    ("X-RateLimit-Reset".to_string(), "0".to_string()),
                ],
                body: r#"{"error":true,"code":"RATE_LIMIT_EXCEEDED","message":"Limite"}"#
                    .to_string(),
            },
            MockHttpResponse::json(
                "200 OK",
                r#"{"plate":"RTY2U34","vehicle_info":{"brand":"FORD","model":"KA","model_year":2019,"color":"PRETO"}}"#,
            ),
        ])
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let result = lookup_state.lookup_plate(&config_state, "RTY2U34").await?;
        assert!(matches!(
            result,
            PlateLookupResult::Found { cached: false, .. }
        ));
        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 3);

        Ok(())
    }

    #[tokio::test]
    async fn lookup_maps_non_retryable_errors_without_caching_and_preserves_codes() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_secret_value"))?;
        let server = spawn_mock_server(vec![
            MockHttpResponse::json(
                "401 Unauthorized",
                r#"{"error":true,"code":"INVALID_API_KEY","message":"Chave inválida"}"#,
            ),
            MockHttpResponse::json(
                "402 Payment Required",
                r#"{"error":true,"code":"INSUFFICIENT_BALANCE","message":"Sem saldo"}"#,
            ),
            MockHttpResponse::json(
                "403 Forbidden",
                r#"{"error":true,"code":"EMAIL_NOT_VERIFIED","message":"Confirme e-mail"}"#,
            ),
            MockHttpResponse::json(
                "403 Forbidden",
                r#"{"error":true,"code":"TERMS_NOT_ACCEPTED","message":"Aceite os termos"}"#,
            ),
            MockHttpResponse {
                status_line: "502 Bad Gateway",
                headers: vec![("Content-Type".to_string(), "text/html".to_string())],
                body: "<html>Bad Gateway</html>".to_string(),
            },
        ])
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let cases = [
            ("AAA1111", "INVALID_API_KEY", "Chave da integração inválida"),
            (
                "AAA1111",
                "INSUFFICIENT_BALANCE",
                "Saldo insuficiente na integração",
            ),
            (
                "AAA1111",
                "EMAIL_NOT_VERIFIED",
                "E-mail da conta da integração ainda não foi confirmado",
            ),
            (
                "AAA1111",
                "TERMS_NOT_ACCEPTED",
                "Aceite os Termos de Uso no painel da integração",
            ),
            (
                "AAA1111",
                "INTERNAL_ERROR",
                "Não foi possível consultar a integração no momento",
            ),
        ];

        for (plate, expected_code, expected_substr) in cases {
            let Err(err) = lookup_state.lookup_plate(&config_state, plate).await else {
                return Err(format!("expected error for plate {plate}").into());
            };
            let payload = err.payload();
            assert_eq!(payload.code, expected_code);
            let msg = err.to_string();
            assert!(
                msg.contains(expected_substr),
                "expected '{msg}' to contain '{expected_substr}'"
            );
            assert!(!msg.contains("Simples API"));
            assert!(!msg.contains("sk_live_secret_value"));
        }

        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 5);
        assert!(!dir.path().join(PLATE_CACHE_FILE_NAME).exists());

        Ok(())
    }

    #[tokio::test]
    async fn lookup_fails_after_three_503_attempts_without_caching() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), Some("sk_live_test"))?;
        let server = spawn_mock_server(vec![
            MockHttpResponse::json(
                "503 Service Unavailable",
                r#"{"error":true,"code":"VEHICLE_API_UNAVAILABLE","message":"Indisponível"}"#,
            ),
            MockHttpResponse::json(
                "503 Service Unavailable",
                r#"{"error":true,"code":"VEHICLE_API_UNAVAILABLE","message":"Indisponível"}"#,
            ),
            MockHttpResponse::json(
                "503 Service Unavailable",
                r#"{"error":true,"code":"VEHICLE_API_UNAVAILABLE","message":"Indisponível"}"#,
            ),
        ])
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        let Err(err) = lookup_state.lookup_plate(&config_state, "ZZZ9999").await else {
            return Err("expected 503 error after 3 attempts".into());
        };
        assert_eq!(err.payload().code, "VEHICLE_API_UNAVAILABLE");
        assert!(err.to_string().contains("temporariamente indisponível"));
        assert!(!err.to_string().contains("Simples API"));
        assert_eq!(server.plate_hits.load(Ordering::SeqCst), 3);
        assert!(!dir.path().join(PLATE_CACHE_FILE_NAME).exists());

        Ok(())
    }

    #[tokio::test]
    async fn get_balance_handles_ok_low_balance_override_and_errors() -> TestResult {
        let dir = tempfile::tempdir()?;
        let config_state = setup_config_with_key(dir.path(), None)?;
        let server = spawn_mock_server_with_balance(
            vec![],
            vec![
                ok_balance_response(180, 200),
                MockHttpResponse::json(
                    "401 Unauthorized",
                    r#"{"error":true,"code":"INVALID_API_KEY","message":"Inválida"}"#,
                ),
            ],
        )
        .await?;

        let lookup_state = PlateLookupState::with_options(
            dir.path(),
            server.base_url.clone(),
            Duration::from_millis(5),
        )?;

        // Without key (note: only if SIMPLES_API_KEY env is unset)
        if std::env::var("SIMPLES_API_KEY")
            .ok()
            .is_none_or(|v| v.trim().is_empty())
        {
            let not_configured = lookup_state.get_balance(&config_state, None).await?;
            assert_eq!(not_configured, IntegrationBalanceResult::NotConfigured);
        }

        // With explicit override key -> low balance flagged
        let ok_res = lookup_state
            .get_balance(&config_state, Some("sk_live_override".to_string()))
            .await?;
        assert_eq!(
            ok_res,
            IntegrationBalanceResult::Ok {
                balance: IntegrationBalance {
                    balance_cents: 180,
                    balance_formatted: "R$ 1,80".to_string(),
                    low_balance_threshold_cents: Some(200),
                    low_balance_alert_enabled: true,
                    is_low_balance: true,
                }
            }
        );

        // 401 error from balance endpoint
        let Err(err) = lookup_state
            .get_balance(&config_state, Some("sk_live_bad".to_string()))
            .await
        else {
            return Err("expected 401 error on get_balance".into());
        };
        assert_eq!(err.payload().code, "INVALID_API_KEY");
        assert!(err.to_string().contains("Chave da integração inválida"));

        Ok(())
    }
}
