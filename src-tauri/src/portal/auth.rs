use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::http::{HeaderMap, header};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::error::{AppError, AppResult};
use crate::models::portal::PortalConfig;

pub const SESSION_COOKIE_NAME: &str = "oficina_portal_session";
pub const PASSWORD_HASH_ITERATIONS: usize = 10_000;
pub const SALT_BYTE_LEN: usize = 16;
pub const SESSION_TOKEN_BYTE_LEN: usize = 32;
pub const MAX_SESSIONS: usize = 256;
pub const SESSION_TTL_SHORT_SECS: u64 = 43_200; // 12 hours
pub const SESSION_TTL_REMEMBER_SECS: u64 = 2_592_000; // 30 days

pub const MAX_RATE_LIMIT_ENTRIES: usize = 256;
pub const RATE_LIMIT_WINDOW_SECS: u64 = 300;
pub const RATE_LIMIT_LOCKOUT_SECS: u64 = 60;
pub const RATE_LIMIT_MAX_ATTEMPTS: u32 = 5;

const HASH_DOMAIN_PREFIX: &[u8] = b"oficina-portal-v1:";

#[must_use]
pub fn encode_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

#[must_use]
pub fn decode_hex(hex: &str) -> Option<Vec<u8>> {
    let trimmed = hex.trim();
    if !trimmed.len().is_multiple_of(2) {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for &[hi_byte, lo_byte] in bytes.as_chunks::<2>().0 {
        let hi = hex_nibble(hi_byte)?;
        let lo = hex_nibble(lo_byte)?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

const fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn fill_random_bytes(buf: &mut [u8]) -> AppResult<()> {
    getrandom::fill(buf).map_err(|err| {
        AppError::internal(format!(
            "Falha ao gerar bytes aleatórios seguros para autenticação: {err}"
        ))
    })
}

fn compute_password_digest(password: &str, salt: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(HASH_DOMAIN_PREFIX);
    hasher.update(salt);
    hasher.update(b":");
    hasher.update(password.as_bytes());
    let mut digest: [u8; 32] = hasher.finalize().into();

    for _ in 1..PASSWORD_HASH_ITERATIONS {
        let mut round = Sha256::new();
        round.update(digest);
        round.update(salt);
        digest = round.finalize().into();
    }

    digest
}

pub fn hash_password(password: &str) -> AppResult<(String, String)> {
    let mut salt = [0u8; SALT_BYTE_LEN];
    fill_random_bytes(&mut salt)?;
    let digest = compute_password_digest(password, &salt);
    Ok((encode_hex(&digest), encode_hex(&salt)))
}

#[must_use]
pub fn verify_password(password: &str, expected_hash_hex: &str, salt_hex: &str) -> bool {
    let Some(expected_bytes) = decode_hex(expected_hash_hex) else {
        return false;
    };
    let Some(salt_bytes) = decode_hex(salt_hex) else {
        return false;
    };
    if expected_bytes.len() != 32 || salt_bytes.is_empty() {
        return false;
    }

    let computed = compute_password_digest(password, &salt_bytes);
    bool::from(expected_bytes.as_slice().ct_eq(&computed))
}

#[must_use]
pub fn verify_portal_password(password: &str, config: &PortalConfig) -> bool {
    let (Some(hash), Some(salt)) = (
        config.access_password_hash.as_deref(),
        config.access_password_salt.as_deref(),
    ) else {
        return false;
    };
    verify_password(password, hash, salt)
}

#[must_use]
pub fn is_https_request(headers: &HeaderMap) -> bool {
    if let Some(proto_val) = headers.get("x-forwarded-proto")
        && let Ok(proto_str) = proto_val.to_str()
        && proto_str
            .split(',')
            .next()
            .is_some_and(|first| first.trim().eq_ignore_ascii_case("https"))
    {
        return true;
    }

    if let Some(cf_visitor) = headers.get("cf-visitor")
        && let Ok(visitor_str) = cf_visitor.to_str()
        && visitor_str.to_ascii_lowercase().contains("\"https\"")
    {
        return true;
    }

    false
}

#[must_use]
pub fn build_session_cookie(token: &str, remember_me: bool, secure: bool) -> String {
    let mut cookie = format!("{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Lax");
    if remember_me {
        let _ = write!(cookie, "; Max-Age={SESSION_TTL_REMEMBER_SECS}");
    }
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

#[must_use]
pub fn build_clear_session_cookie(secure: bool) -> String {
    let mut cookie = format!("{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

#[must_use]
pub fn extract_session_token(headers: &HeaderMap) -> Option<String> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(cookie_header) = value.to_str() else {
            continue;
        };
        for pair in cookie_header.split(';') {
            let trimmed = pair.trim();
            if let Some((name, val)) = trimmed.split_once('=')
                && name.trim() == SESSION_COOKIE_NAME
            {
                let token = val.trim();
                if !token.is_empty() {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

#[must_use]
pub fn extract_client_key(headers: &HeaderMap) -> String {
    if let Some(cf_ip) = headers.get("cf-connecting-ip")
        && let Ok(raw) = cf_ip.to_str()
    {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    if let Some(xff) = headers.get("x-forwarded-for")
        && let Ok(raw) = xff.to_str()
        && let Some(first) = raw.split(',').next()
    {
        let trimmed = first.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    "local".to_string()
}

#[derive(Debug, Clone)]
struct SessionEntry {
    expires_at: Instant,
}

#[derive(Debug, Clone, Default)]
pub struct SessionStore {
    inner: Arc<Mutex<HashMap<String, SessionEntry>>>,
}

impl SessionStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create_session(&self, remember_me: bool) -> AppResult<String> {
        self.create_session_at(remember_me, Instant::now())
    }

    pub(crate) fn create_session_at(&self, remember_me: bool, now: Instant) -> AppResult<String> {
        let mut raw_token = [0u8; SESSION_TOKEN_BYTE_LEN];
        fill_random_bytes(&mut raw_token)?;
        let token = encode_hex(&raw_token);

        let ttl = if remember_me {
            Duration::from_secs(SESSION_TTL_REMEMBER_SECS)
        } else {
            Duration::from_secs(SESSION_TTL_SHORT_SECS)
        };
        let expires_at = now + ttl;

        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.retain(|_, entry| entry.expires_at > now);
        while entries.len() >= MAX_SESSIONS {
            let Some(oldest_key) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.expires_at)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            entries.remove(&oldest_key);
        }
        entries.insert(token.clone(), SessionEntry { expires_at });

        Ok(token)
    }

    #[must_use]
    pub fn is_valid(&self, token: &str) -> bool {
        self.is_valid_at(token, Instant::now())
    }

    pub(crate) fn is_valid_at(&self, token: &str, now: Instant) -> bool {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.retain(|_, entry| entry.expires_at > now);
        entries
            .get(token)
            .is_some_and(|entry| entry.expires_at > now)
    }

    pub fn remove(&self, token: &str) {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.remove(token);
    }

    pub fn clear(&self) {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.clear();
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .len()
    }
}

#[derive(Debug, Clone)]
struct RateLimitEntry {
    failures: u32,
    window_started_at: Instant,
    locked_until: Option<Instant>,
    last_seen_at: Instant,
}

impl RateLimitEntry {
    fn is_expired(&self, now: Instant) -> bool {
        if let Some(until) = self.locked_until {
            now >= until
        } else {
            now.saturating_duration_since(self.window_started_at)
                >= Duration::from_secs(RATE_LIMIT_WINDOW_SECS)
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct LoginRateLimiter {
    inner: Arc<Mutex<HashMap<String, RateLimitEntry>>>,
}

impl LoginRateLimiter {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn check_locked(&self, client_key: &str) -> Option<u64> {
        self.check_locked_at(client_key, Instant::now())
    }

    pub(crate) fn check_locked_at(&self, client_key: &str, now: Instant) -> Option<u64> {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.retain(|_, entry| !entry.is_expired(now));

        let entry = entries.get(client_key)?;
        let until = entry.locked_until?;
        if now >= until {
            return None;
        }
        let remaining = until.saturating_duration_since(now);
        let secs = remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0);
        Some(secs.max(1))
    }

    #[must_use]
    pub fn record_failure(&self, client_key: &str) -> Option<u64> {
        self.record_failure_at(client_key, Instant::now())
    }

    pub(crate) fn record_failure_at(&self, client_key: &str, now: Instant) -> Option<u64> {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.retain(|_, entry| !entry.is_expired(now));

        if !entries.contains_key(client_key)
            && entries.len() >= MAX_RATE_LIMIT_ENTRIES
            && let Some(oldest_key) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_seen_at)
                .map(|(k, _)| k.clone())
        {
            entries.remove(&oldest_key);
        }

        let entry = entries
            .entry(client_key.to_string())
            .or_insert_with(|| RateLimitEntry {
                failures: 0,
                window_started_at: now,
                locked_until: None,
                last_seen_at: now,
            });

        entry.failures = entry.failures.saturating_add(1);
        entry.last_seen_at = now;

        if entry.failures >= RATE_LIMIT_MAX_ATTEMPTS {
            entry.locked_until = Some(now + Duration::from_secs(RATE_LIMIT_LOCKOUT_SECS));
            Some(RATE_LIMIT_LOCKOUT_SECS)
        } else {
            None
        }
    }

    pub fn record_success(&self, client_key: &str) {
        let mut entries = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.remove(client_key);
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .len()
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    #[test]
    fn password_hashing_and_constant_time_verification() -> TestResult {
        let (hash1, salt1) = hash_password("1234")?;
        let (hash2, salt2) = hash_password("1234")?;

        assert_eq!(salt1.len(), SALT_BYTE_LEN * 2);
        assert_eq!(hash1.len(), 64);
        assert_ne!(salt1, salt2);
        assert_ne!(hash1, hash2);

        assert!(verify_password("1234", &hash1, &salt1));
        assert!(verify_password("1234", &hash2, &salt2));
        assert!(!verify_password("1235", &hash1, &salt1));
        assert!(!verify_password("1234", "invalid-hex", &salt1));
        assert!(!verify_password("1234", &hash1, "bad"));

        Ok(())
    }

    #[test]
    fn https_detection_and_cookie_formatting() {
        let mut headers = HeaderMap::new();
        assert!(!is_https_request(&headers));

        headers.insert("x-forwarded-proto", HeaderValue::from_static("https, http"));
        assert!(is_https_request(&headers));

        headers.clear();
        headers.insert(
            "cf-visitor",
            HeaderValue::from_static(r#"{"scheme":"https"}"#),
        );
        assert!(is_https_request(&headers));

        headers.clear();
        headers.insert("x-forwarded-proto", HeaderValue::from_static("http"));
        assert!(!is_https_request(&headers));

        let short_http = build_session_cookie("tok123", false, false);
        assert!(short_http.contains("oficina_portal_session=tok123"));
        assert!(short_http.contains("HttpOnly"));
        assert!(short_http.contains("SameSite=Lax"));
        assert!(!short_http.contains("Max-Age="));
        assert!(!short_http.contains("Secure"));

        let remember_https = build_session_cookie("tok456", true, true);
        assert!(remember_https.contains("Max-Age=2592000"));
        assert!(remember_https.contains("; Secure"));

        let cleared = build_clear_session_cookie(true);
        assert!(cleared.contains("Max-Age=0"));
        assert!(cleared.contains("; Secure"));
    }

    #[test]
    fn session_store_enforces_ttl_and_max_capacity() -> TestResult {
        let store = SessionStore::new();
        let t0 = Instant::now();

        let short = store.create_session_at(false, t0)?;
        let long = store.create_session_at(true, t0)?;
        assert!(store.is_valid_at(&short, t0 + Duration::from_secs(60)));
        assert!(!store.is_valid_at(&short, t0 + Duration::from_secs(SESSION_TTL_SHORT_SECS + 1)));
        assert!(store.is_valid_at(&long, t0 + Duration::from_secs(SESSION_TTL_SHORT_SECS + 1)));
        assert!(!store.is_valid_at(
            &long,
            t0 + Duration::from_secs(SESSION_TTL_REMEMBER_SECS + 1)
        ));

        for idx in 0..(MAX_SESSIONS + 20) {
            let step = u64::try_from(idx)?;
            let _ = store.create_session_at(false, t0 + Duration::from_secs(step))?;
        }
        assert!(store.len() <= MAX_SESSIONS);

        store.clear();
        assert_eq!(store.len(), 0);
        Ok(())
    }

    #[test]
    fn rate_limiter_locks_after_five_failures_and_resets_cleanly_after_expiry() {
        let limiter = LoginRateLimiter::new();
        let t0 = Instant::now();

        for i in 0..4 {
            assert!(
                limiter
                    .record_failure_at("198.51.100.10", t0 + Duration::from_secs(i))
                    .is_none()
            );
            assert!(
                limiter
                    .check_locked_at("198.51.100.10", t0 + Duration::from_secs(i))
                    .is_none()
            );
        }

        // 5th failure triggers 60s lockout
        assert_eq!(
            limiter.record_failure_at("198.51.100.10", t0 + Duration::from_secs(4)),
            Some(RATE_LIMIT_LOCKOUT_SECS)
        );
        assert!(
            limiter
                .check_locked_at("198.51.100.10", t0 + Duration::from_secs(30))
                .is_some()
        );

        // After 60s lockout expires, a single failure does NOT immediately re-lock
        let after_lockout = t0 + Duration::from_secs(4 + RATE_LIMIT_LOCKOUT_SECS + 1);
        assert!(
            limiter
                .check_locked_at("198.51.100.10", after_lockout)
                .is_none()
        );
        assert!(
            limiter
                .record_failure_at("198.51.100.10", after_lockout)
                .is_none()
        );
        assert!(
            limiter
                .check_locked_at("198.51.100.10", after_lockout)
                .is_none()
        );

        // Window expiry also resets failure count cleanly
        let after_window = after_lockout + Duration::from_secs(RATE_LIMIT_WINDOW_SECS + 1);
        assert!(
            limiter
                .record_failure_at("198.51.100.10", after_window)
                .is_none()
        );

        // Bounded capacity prevents unbounded growth
        for i in 0..(MAX_RATE_LIMIT_ENTRIES + 25) {
            let ip = format!("10.0.{}.{}", i / 256, i % 256);
            let _ = limiter.record_failure_at(
                &ip,
                after_window + Duration::from_secs(u64::try_from(i).unwrap_or(0)),
            );
        }
        assert!(limiter.len() <= MAX_RATE_LIMIT_ENTRIES);
    }
}
