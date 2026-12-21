use crate::error::{AppError, AppResult};
use argon2::Argon2;
use chrono::{DateTime, Duration, Utc};
use password_hash::rand_core::{OsRng, RngCore};
use password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Mutex;
use subtle::ConstantTimeEq;

const DEFAULT_UNLOCK_TTL_MINUTES: i64 = 15;

/// Exact DTO matching `protocol/tauri-ipc.md` §2.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminPinStatusDto {
    pub is_configured: bool,
    pub is_unlocked: bool,
    pub unlock_token: Option<String>,
    pub unlocked_until: Option<String>,
}

/// Validate numeric Admin PIN format (4..=12 ASCII digits).
pub fn validate_pin_format(pin: &str) -> AppResult<()> {
    let trimmed = pin.trim();
    if trimmed.len() < 4 || trimmed.len() > 12 {
        return Err(AppError::InvalidInput(
            "Admin PIN must be 4 to 12 numeric digits".to_string(),
        ));
    }
    if !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Err(AppError::InvalidInput(
            "Admin PIN must contain digits 0-9 only".to_string(),
        ));
    }
    Ok(())
}

/// Hash an Admin PIN using Argon2id with a random OS salt (PHC string format).
pub fn hash_pin(pin: &str) -> AppResult<String> {
    validate_pin_format(pin)?;
    let salt = SaltString::generate(&mut OsRng);
    let hash = Argon2::default()
        .hash_password(pin.trim().as_bytes(), &salt)
        .map_err(|e| AppError::InvalidInput(format!("Failed to hash Admin PIN: {e}")))?
        .to_string();
    Ok(hash)
}

/// Verify a plaintext Admin PIN against its stored Argon2id PHC hash.
pub fn verify_pin(pin: &str, stored_hash: &str) -> bool {
    let parsed = match PasswordHash::new(stored_hash) {
        Ok(h) => h,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(pin.trim().as_bytes(), &parsed)
        .is_ok()
}

fn sha256_bytes(input: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let result = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    out
}

/// Tracks temporary in-memory Admin PIN unlock tokens (never persisted to disk).
pub struct PinUnlockManager {
    tokens: Mutex<HashMap<String, DateTime<Utc>>>,
    ttl: Duration,
}

impl Default for PinUnlockManager {
    fn default() -> Self {
        Self::new(DEFAULT_UNLOCK_TTL_MINUTES)
    }
}

impl PinUnlockManager {
    pub fn new(ttl_minutes: i64) -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
            ttl: Duration::minutes(ttl_minutes.max(1)),
        }
    }

    /// Issue a new cryptographically random unlock token valid for `self.ttl`.
    pub fn issue_token(&self) -> (String, DateTime<Utc>) {
        let mut raw = [0u8; 32];
        OsRng.fill_bytes(&mut raw);
        let token = hex_encode(&raw);
        let expires_at = Utc::now() + self.ttl;
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        let now = Utc::now();
        map.retain(|_, exp| *exp > now);
        map.insert(token.clone(), expires_at);
        (token, expires_at)
    }

    /// Verify an unlock token using constant-time digest comparison and expiry check.
    pub fn is_valid_token(&self, candidate: &str) -> bool {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return false;
        }
        let cand_hash = sha256_bytes(trimmed);
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        let now = Utc::now();
        map.retain(|_, exp| *exp > now);

        let mut matched = false;
        for stored_token in map.keys() {
            let stored_hash = sha256_bytes(stored_token);
            if cand_hash.ct_eq(&stored_hash).into() {
                matched = true;
            }
        }
        matched
    }

    /// Check if any unlock token is currently active, returning the latest expiry timestamp.
    pub fn latest_unlock_expiry(&self) -> Option<DateTime<Utc>> {
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        let now = Utc::now();
        map.retain(|_, exp| *exp > now);
        map.values().copied().max()
    }

    /// Revoke all active unlock tokens (lock immediately / on PIN change).
    pub fn revoke_all(&self) {
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        map.clear();
    }

    /// Guard helper: requires a valid `unlock_token` (or returns `PinNotConfigured` / `PinLocked`).
    pub fn require_unlock_token(
        &self,
        stored_hash: Option<&str>,
        unlock_token: &str,
    ) -> AppResult<()> {
        if stored_hash.is_none() {
            return Err(AppError::PinNotConfigured);
        }
        if self.is_valid_token(unlock_token) {
            return Ok(());
        }
        Err(AppError::PinLocked)
    }

    /// Guard helper supporting either a valid `unlock_token` or plaintext `admin_pin`.
    pub fn verify_authorization(
        &self,
        stored_hash: Option<&str>,
        admin_pin: Option<&str>,
        unlock_token: Option<&str>,
    ) -> AppResult<()> {
        let hash = stored_hash.ok_or(AppError::PinNotConfigured)?;
        if let Some(tok) = unlock_token {
            if self.is_valid_token(tok) {
                return Ok(());
            }
        }
        if let Some(pin) = admin_pin {
            if !pin.trim().is_empty() {
                if verify_pin(pin, hash) {
                    return Ok(());
                }
                return Err(AppError::PinInvalid);
            }
        }
        Err(AppError::PinLocked)
    }
}

pub fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_and_verifies_pin_with_argon2() {
        let hash = hash_pin("123456").unwrap();
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_pin("123456", &hash));
        assert!(!verify_pin("654321", &hash));
        assert!(!verify_pin("", &hash));
    }

    #[test]
    fn rejects_invalid_pin_formats() {
        assert!(validate_pin_format("123").is_err());
        assert!(validate_pin_format("12ab").is_err());
        assert!(validate_pin_format("1234567890123").is_err());
        assert!(validate_pin_format("1234").is_ok());
    }

    #[test]
    fn unlock_token_and_guard_work() {
        let mgr = PinUnlockManager::new(15);
        let hash = hash_pin("2468").unwrap();

        assert!(matches!(
            mgr.require_unlock_token(None, "tok"),
            Err(AppError::PinNotConfigured)
        ));
        assert!(matches!(
            mgr.require_unlock_token(Some(&hash), ""),
            Err(AppError::PinLocked)
        ));
        assert!(matches!(
            mgr.verify_authorization(Some(&hash), Some("0000"), None),
            Err(AppError::PinInvalid)
        ));

        let (tok, _) = mgr.issue_token();
        assert!(mgr.require_unlock_token(Some(&hash), &tok).is_ok());
        assert!(mgr.latest_unlock_expiry().is_some());
        mgr.revoke_all();
        assert!(matches!(
            mgr.require_unlock_token(Some(&hash), &tok),
            Err(AppError::PinLocked)
        ));
    }
}
