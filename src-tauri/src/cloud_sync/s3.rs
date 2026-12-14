use std::fmt::Write as _;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Method;
use reqwest::header::{
    AUTHORIZATION, CONTENT_TYPE, ETAG, HOST, HeaderMap, HeaderName, HeaderValue,
};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::models::cloud_sync::{CloudSyncConfig, CloudSyncTestResult};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const EMPTY_PAYLOAD_SHA256: &str =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteObjectMeta {
    pub etag: String,
    pub content_length: Option<u64>,
}

pub enum PutCondition<'a> {
    Match(&'a str),
    CreateOnly,
}

pub enum PutResult {
    Uploaded(RemoteObjectMeta),
    Conflict,
}

#[derive(Default)]
struct RequestHeaders<'a> {
    content_type: Option<&'a str>,
    condition: Option<(&'static str, &'a str)>,
}

#[derive(Debug, Clone)]
pub struct S3Credentials {
    pub endpoint_url: String,
    pub region: String,
    pub bucket: String,
    pub object_key: String,
    pub access_key_id: String,
    pub secret_access_key: String,
}

impl S3Credentials {
    pub fn from_config(config: &CloudSyncConfig) -> AppResult<Self> {
        let endpoint_url = config.endpoint_url.trim().trim_end_matches('/').to_string();
        if endpoint_url.is_empty()
            || (!endpoint_url.starts_with("https://") && !endpoint_url.starts_with("http://"))
        {
            return Err(AppError::validation(
                "endpointUrl",
                "Informe uma URL de endpoint válida começando com https:// ou http://.",
            ));
        }

        let bucket = config.bucket.trim().trim_matches('/').to_string();
        if bucket.is_empty() {
            return Err(AppError::validation(
                "bucket",
                "Informe o nome do bucket S3 / R2.",
            ));
        }

        let object_key = config.object_key.trim().trim_start_matches('/').to_string();
        if object_key.is_empty() {
            return Err(AppError::validation(
                "objectKey",
                "Informe o nome do arquivo remoto (ex.: oficina.oficina).",
            ));
        }

        let access_key_id = config.access_key_id.trim().to_string();
        if access_key_id.is_empty() {
            return Err(AppError::validation(
                "accessKeyId",
                "Informe o Access Key ID.",
            ));
        }

        let secret_access_key = config
            .secret_access_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::validation("secretAccessKey", "Informe o Secret Access Key."))?
            .to_string();

        Ok(Self {
            endpoint_url,
            region: config.effective_region().to_string(),
            bucket,
            object_key,
            access_key_id,
            secret_access_key,
        })
    }
}

#[derive(Debug, Clone)]
pub struct S3Client {
    http: reqwest::Client,
    creds: S3Credentials,
}

impl S3Client {
    pub fn new(creds: S3Credentials) -> AppResult<Self> {
        let http = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|err| {
                AppError::internal(format!("Falha ao inicializar cliente HTTP S3: {err}"))
            })?;

        Ok(Self { http, creds })
    }

    pub fn from_config(config: &CloudSyncConfig) -> AppResult<Self> {
        let creds = S3Credentials::from_config(config)?;
        Self::new(creds)
    }

    fn build_object_url(&self) -> AppResult<(String, String, String)> {
        let parsed = reqwest::Url::parse(&self.creds.endpoint_url).map_err(|_| {
            AppError::validation("endpointUrl", "A URL do endpoint S3 / R2 é inválida.")
        })?;

        let host = parsed.host_str().ok_or_else(|| {
            AppError::validation("endpointUrl", "A URL do endpoint não possui host válido.")
        })?;
        let host_header = match parsed.port() {
            Some(port) => format!("{host}:{port}"),
            None => host.to_string(),
        };

        let base_path = parsed.path().trim_end_matches('/');
        let encoded_bucket = encode_uri_segment(&self.creds.bucket);
        let encoded_key = self
            .creds
            .object_key
            .split('/')
            .map(encode_uri_segment)
            .collect::<Vec<_>>()
            .join("/");

        let canonical_uri = if base_path.is_empty() {
            format!("/{encoded_bucket}/{encoded_key}")
        } else {
            format!("{base_path}/{encoded_bucket}/{encoded_key}")
        };

        let full_url = format!("{}://{host_header}{canonical_uri}", parsed.scheme());
        Ok((full_url, host_header, canonical_uri))
    }

    fn sign_headers(
        &self,
        method: &Method,
        host: &str,
        canonical_uri: &str,
        payload_sha256: &str,
        request_headers: RequestHeaders<'_>,
    ) -> AppResult<HeaderMap> {
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|err| AppError::internal(format!("Relógio do sistema inválido: {err}")))?
            .as_secs();

        sign_s3_request_headers(
            &self.creds,
            method.as_str(),
            host,
            canonical_uri,
            payload_sha256,
            request_headers,
            now_secs,
        )
    }

    pub async fn head_object(&self) -> AppResult<Option<RemoteObjectMeta>> {
        let (url, host, canonical_uri) = self.build_object_url()?;
        let headers = self.sign_headers(
            &Method::HEAD,
            &host,
            &canonical_uri,
            EMPTY_PAYLOAD_SHA256,
            RequestHeaders::default(),
        )?;

        let response = self
            .http
            .head(&url)
            .headers(headers)
            .send()
            .await
            .map_err(map_network_error)?;

        let status = response.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(map_http_status_error(status, "verificar arquivo remoto"));
        }

        let etag = extract_etag(response.headers()).unwrap_or_default();
        let content_length = response
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok());

        Ok(Some(RemoteObjectMeta {
            etag,
            content_length,
        }))
    }

    pub async fn get_object(&self) -> AppResult<(Vec<u8>, RemoteObjectMeta)> {
        let (url, host, canonical_uri) = self.build_object_url()?;
        let headers = self.sign_headers(
            &Method::GET,
            &host,
            &canonical_uri,
            EMPTY_PAYLOAD_SHA256,
            RequestHeaders::default(),
        )?;

        let response = self
            .http
            .get(&url)
            .headers(headers)
            .send()
            .await
            .map_err(map_network_error)?;

        let status = response.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(AppError::not_found(
                "Nenhum backup foi encontrado na nuvem para este arquivo ainda.",
            ));
        }
        if !status.is_success() {
            return Err(map_http_status_error(status, "baixar banco de dados"));
        }

        let etag = extract_etag(response.headers()).unwrap_or_default();
        let content_length = response.content_length();
        let bytes = response.bytes().await.map_err(map_network_error)?.to_vec();

        Ok((
            bytes,
            RemoteObjectMeta {
                etag,
                content_length,
            },
        ))
    }

    pub async fn put_object(
        &self,
        bytes: Vec<u8>,
        condition: PutCondition<'_>,
    ) -> AppResult<PutResult> {
        let (url, host, canonical_uri) = self.build_object_url()?;
        let quoted_etag;
        let match_existing = matches!(condition, PutCondition::Match(_));
        let conditional_header = match condition {
            PutCondition::Match(etag) => {
                // Remote metadata stores an unquoted ETag. Send exactly one strong
                // quoted tag; an absent, weak or malformed tag must never become '*'.
                if etag.is_empty()
                    || !etag
                        .bytes()
                        .all(|byte| byte == b'!' || (b'#'..=b'~').contains(&byte))
                {
                    return Err(AppError::external(
                        "CLOUD_SYNC_INVALID_ETAG",
                        "O serviço de nuvem não informou uma versão válida. O banco não foi enviado.",
                    ));
                }
                quoted_etag = format!("\"{etag}\"");
                ("if-match", quoted_etag.as_str())
            }
            PutCondition::CreateOnly => ("if-none-match", "*"),
        };
        let payload_sha256 = sha256_hex(&bytes);
        let content_len = bytes.len() as u64;
        let headers = self.sign_headers(
            &Method::PUT,
            &host,
            &canonical_uri,
            &payload_sha256,
            RequestHeaders {
                content_type: Some("application/x-sqlite3"),
                condition: Some(conditional_header),
            },
        )?;

        let response = self
            .http
            .put(&url)
            .headers(headers)
            .body(bytes)
            .send()
            .await
            .map_err(map_network_error)?;

        let status = response.status();
        if status == reqwest::StatusCode::PRECONDITION_FAILED
            || (match_existing && status == reqwest::StatusCode::NOT_FOUND)
        {
            return Ok(PutResult::Conflict);
        }
        if status == reqwest::StatusCode::CONFLICT {
            // S3 can report a concurrent operation with 409. Other 409s (for
            // example, an R2 bucket lock policy) are not version conflicts.
            let error_body = response.text().await.map_err(map_network_error)?;
            return if error_body.contains("<Code>ConditionalRequestConflict</Code>") {
                Ok(PutResult::Conflict)
            } else {
                Err(map_http_status_error(status, "enviar banco de dados"))
            };
        }
        if !status.is_success() {
            return Err(map_http_status_error(status, "enviar banco de dados"));
        }

        let etag = extract_etag(response.headers()).unwrap_or(payload_sha256);
        Ok(PutResult::Uploaded(RemoteObjectMeta {
            etag,
            content_length: Some(content_len),
        }))
    }

    pub async fn test_connection(&self) -> AppResult<CloudSyncTestResult> {
        match self.head_object().await? {
            Some(meta) => Ok(CloudSyncTestResult {
                ok: true,
                object_exists: true,
                remote_etag: (!meta.etag.is_empty()).then_some(meta.etag),
                message: "Conexão confirmada! Arquivo encontrado na nuvem.".to_string(),
            }),
            None => Ok(CloudSyncTestResult {
                ok: true,
                object_exists: false,
                remote_etag: None,
                message:
                    "Conexão confirmada! O bucket está acessível e pronto para o primeiro envio."
                        .to_string(),
            }),
        }
    }
}

fn map_network_error(err: reqwest::Error) -> AppError {
    if err.is_timeout() {
        return AppError::external(
            "CLOUD_SYNC_TIMEOUT",
            "Tempo esgotado ao conectar ao servidor de nuvem. Verifique sua internet.",
        );
    }
    AppError::external(
        "CLOUD_SYNC_NETWORK",
        format!("Não foi possível conectar ao serviço de nuvem: {err}"),
    )
}

fn map_http_status_error(status: reqwest::StatusCode, action: &str) -> AppError {
    match status {
        reqwest::StatusCode::UNAUTHORIZED | reqwest::StatusCode::FORBIDDEN => AppError::external(
            "CLOUD_SYNC_AUTH",
            "Acesso negado ao bucket. Verifique Access Key ID, Secret Access Key e permissões do bucket.",
        ),
        reqwest::StatusCode::NOT_FOUND => AppError::not_found(
            "Bucket ou endpoint não encontrado. Verifique a URL do endpoint e o nome do bucket.",
        ),
        other => AppError::external(
            "CLOUD_SYNC_HTTP",
            format!("Falha ao {action} na nuvem (HTTP {}).", other.as_u16()),
        ),
    }
}

fn extract_etag(headers: &HeaderMap) -> Option<String> {
    headers
        .get(ETAG)
        .and_then(|value| value.to_str().ok())
        .map(normalize_etag)
        .filter(|etag| !etag.is_empty())
}

#[must_use]
pub fn normalize_etag(raw: &str) -> String {
    raw.trim().trim_matches('"').to_string()
}

#[must_use]
pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    hex_encode(&digest)
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut padded_key = [0_u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let hashed = Sha256::digest(key);
        padded_key[..32].copy_from_slice(&hashed);
    } else {
        padded_key[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36_u8; BLOCK_SIZE];
    let mut opad = [0x5c_u8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= padded_key[i];
        opad[i] ^= padded_key[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(data);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    outer.finalize().into()
}

fn encode_uri_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.as_bytes() {
        let is_unreserved =
            byte.is_ascii_alphanumeric() || matches!(*byte, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(*byte as char);
        } else {
            let _ = write!(&mut out, "%{byte:02X}");
        }
    }
    out
}

#[must_use]
pub fn format_utc_iso8601(unix_secs: u64) -> String {
    let (year, month, day, hour, minute, second) = unix_secs_to_utc_parts(unix_secs);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

#[must_use]
pub fn now_utc_iso8601() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    format_utc_iso8601(secs)
}

fn format_amz_timestamps(unix_secs: u64) -> (String, String) {
    let (year, month, day, hour, minute, second) = unix_secs_to_utc_parts(unix_secs);
    let date_stamp = format!("{year:04}{month:02}{day:02}");
    let amz_date = format!("{date_stamp}T{hour:02}{minute:02}{second:02}Z");
    (amz_date, date_stamp)
}

/// Converts Unix timestamp seconds to `(year, month, day, hour, minute, second)` in UTC.
/// Uses Howard Hinnant's civil-from-days algorithm.
#[allow(
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_possible_truncation
)]
fn unix_secs_to_utc_parts(unix_secs: u64) -> (i64, u32, u32, u32, u32, u32) {
    let days = (unix_secs / 86_400) as i64;
    let secs_of_day = (unix_secs % 86_400) as u32;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = y + i64::from(month <= 2);

    (year, month, day, hour, minute, second)
}

fn sign_s3_request_headers(
    creds: &S3Credentials,
    method: &str,
    host: &str,
    canonical_uri: &str,
    payload_sha256: &str,
    request_headers: RequestHeaders<'_>,
    unix_secs: u64,
) -> AppResult<HeaderMap> {
    let (amz_date, date_stamp) = format_amz_timestamps(unix_secs);

    let mut canonical_headers = String::new();
    let mut signed_headers_list: Vec<&str> = Vec::with_capacity(5);

    if let Some(ct) = request_headers.content_type {
        let _ = writeln!(&mut canonical_headers, "content-type:{ct}");
        signed_headers_list.push("content-type");
    }
    let _ = writeln!(&mut canonical_headers, "host:{host}");
    signed_headers_list.push("host");
    if let Some((name, value)) = request_headers.condition {
        let _ = writeln!(&mut canonical_headers, "{name}:{value}");
        signed_headers_list.push(name);
    }
    let _ = writeln!(
        &mut canonical_headers,
        "x-amz-content-sha256:{payload_sha256}"
    );
    signed_headers_list.push("x-amz-content-sha256");
    let _ = writeln!(&mut canonical_headers, "x-amz-date:{amz_date}");
    signed_headers_list.push("x-amz-date");

    let signed_headers = signed_headers_list.join(";");
    let canonical_request = format!(
        "{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_sha256}"
    );
    let canonical_request_hash = sha256_hex(canonical_request.as_bytes());

    let credential_scope = format!("{date_stamp}/{}/s3/aws4_request", creds.region);
    let string_to_sign =
        format!("AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_request_hash}");

    let k_secret = format!("AWS4{}", creds.secret_access_key);
    let k_date = hmac_sha256(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, creds.region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex_encode(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}",
        creds.access_key_id
    );

    let mut headers = HeaderMap::new();
    headers.insert(
        HOST,
        HeaderValue::from_str(host)
            .map_err(|_| AppError::validation("endpointUrl", "Host do endpoint inválido."))?,
    );
    headers.insert(
        HeaderName::from_static("x-amz-date"),
        HeaderValue::from_str(&amz_date)
            .map_err(|_| AppError::internal("Cabeçalho x-amz-date inválido."))?,
    );
    headers.insert(
        HeaderName::from_static("x-amz-content-sha256"),
        HeaderValue::from_str(payload_sha256)
            .map_err(|_| AppError::internal("Cabeçalho x-amz-content-sha256 inválido."))?,
    );
    headers.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&authorization).map_err(|_| {
            AppError::validation("accessKeyId", "Credenciais S3 contêm caracteres inválidos.")
        })?,
    );
    if let Some(ct) = request_headers.content_type {
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_str(ct)
                .map_err(|_| AppError::internal("Cabeçalho content-type inválido."))?,
        );
    }

    if let Some((name, value)) = request_headers.condition {
        headers.insert(
            HeaderName::from_static(name),
            HeaderValue::from_str(value)
                .map_err(|_| AppError::internal("Cabeçalho condicional S3 inválido."))?,
        );
    }

    Ok(headers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_sha256_matches_rfc4231_test_case_2() {
        // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
        let mac = hmac_sha256(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(
            hex_encode(&mac),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn utc_timestamp_formatting_matches_known_dates() {
        assert_eq!(format_utc_iso8601(0), "1970-01-01T00:00:00Z");
        // 2013-05-24T00:00:00Z (AWS SigV4 test vector date)
        assert_eq!(format_utc_iso8601(1_369_353_600), "2013-05-24T00:00:00Z");
        // 2024-02-29T23:59:59Z (leap year)
        assert_eq!(format_utc_iso8601(1_709_251_199), "2024-02-29T23:59:59Z");
    }

    #[test]
    fn sigv4_produces_deterministic_authorization_header() -> AppResult<()> {
        let creds = S3Credentials {
            endpoint_url: "https://examplebucket.s3.amazonaws.com".to_string(),
            region: "us-east-1".to_string(),
            bucket: "examplebucket".to_string(),
            object_key: "test.txt".to_string(),
            access_key_id: "AKIAIOSFODNN7EXAMPLE".to_string(),
            secret_access_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".to_string(),
        };

        let headers = sign_s3_request_headers(
            &creds,
            "GET",
            "examplebucket.s3.amazonaws.com",
            "/test.txt",
            EMPTY_PAYLOAD_SHA256,
            RequestHeaders::default(),
            1_369_353_600,
        )?;

        let auth = headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        assert!(auth.starts_with(
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        ));
        assert_eq!(
            headers.get("x-amz-date").and_then(|v| v.to_str().ok()),
            Some("20130524T000000Z")
        );
        Ok(())
    }

    #[test]
    fn encodes_uri_segments_per_aws_sigv4() {
        assert_eq!(
            encode_uri_segment("Filial São Paulo.oficina"),
            "Filial%20S%C3%A3o%20Paulo.oficina"
        );
        assert_eq!(
            encode_uri_segment("oficina_2026-01.db"),
            "oficina_2026-01.db"
        );
    }
}
