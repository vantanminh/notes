use base64::{engine::general_purpose, Engine as _};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use hkdf::Hkdf;
use scrypt::{scrypt, Params};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request, Response};

const KEYRING_SERVICE: &str = "com.dymini.notes";
const KEYRING_USER: &str = "session";

#[derive(Debug, Serialize, Deserialize)]
struct Session {
    token: String,
    email: String,
}

fn session_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn load_session() -> Result<Option<Session>, String> {
    let entry = session_entry()?;
    match entry.get_password() {
        Ok(json) => serde_json::from_str(&json).map(Some).map_err(|e| e.to_string()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
fn save_session(session: Session) -> Result<(), String> {
    if session.token.is_empty() || session.email.is_empty() {
        return Err("invalid_session".into());
    }
    session_entry()?
        .set_password(&serde_json::to_string(&session).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn clear_session() -> Result<(), String> {
    match session_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn b64u_decode(value: &str) -> Result<Vec<u8>, String> {
    general_purpose::URL_SAFE_NO_PAD.decode(value).map_err(|e| e.to_string())
}

fn scrypt_bytes(password: &str, salt_b64: &str, log_n: u8, len: usize) -> Result<Vec<u8>, String> {
    let salt = b64u_decode(salt_b64)?;
    let params = Params::new(log_n, 8, 1).map_err(|e| e.to_string())?;
    let mut output = vec![0u8; len];
    scrypt(password.as_bytes(), &salt, &params, &mut output).map_err(|e| e.to_string())?;
    Ok(output)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PinDerivation {
    auth_key: String,
    pin_key: Vec<u8>,
}

#[tauri::command(async)]
fn derive_pin(pin: String, salt: String) -> Result<PinDerivation, String> {
    let derived = scrypt_bytes(&pin, &salt, 14, 64)?;
    Ok(PinDerivation {
        auth_key: general_purpose::URL_SAFE_NO_PAD.encode(&derived[..32]),
        pin_key: derived[32..].to_vec(),
    })
}

#[tauri::command(async)]
fn derive_password_key_v1(password: String, salt: String) -> Result<Vec<u8>, String> {
    scrypt_bytes(&password, &salt, 14, 32)
}

fn hkdf_key(input: &[u8], salt_b64: &str, info: &[u8]) -> Result<Vec<u8>, String> {
    let salt = b64u_decode(salt_b64)?;
    let hkdf = Hkdf::<Sha256>::new(Some(&salt), input);
    let mut output = vec![0u8; 32];
    hkdf.expand(info, &mut output).map_err(|e| e.to_string())?;
    Ok(output)
}

#[tauri::command(async)]
fn derive_password_key_v2(password: String, salt: String, master_key: Vec<u8>) -> Result<Vec<u8>, String> {
    if master_key.len() != 32 {
        return Err("invalid_master_key".into());
    }
    let stretched = scrypt_bytes(&password, &salt, 11, 32)?;
    let input = [stretched.as_slice(), master_key.as_slice()].concat();
    hkdf_key(&input, &salt, b"note-lock-v2")
}

fn seal_with_key(key: &[u8], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, String> {
    if key.len() != 32 {
        return Err("invalid_key".into());
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|e| e.to_string())?;
    let nonce = rand::random::<[u8; 24]>();
    let encrypted = cipher
        .encrypt(XNonce::from_slice(&nonce), Payload { msg: plaintext, aad })
        .map_err(|e| e.to_string())?;
    Ok([nonce.as_slice(), encrypted.as_slice()].concat())
}

fn open_with_key(key: &[u8], sealed: &[u8], aad: &[u8]) -> Result<Vec<u8>, String> {
    if key.len() != 32 {
        return Err("invalid_key".into());
    }
    if sealed.len() <= 24 {
        return Err("invalid_ciphertext".into());
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher
        .decrypt(XNonce::from_slice(&sealed[..24]), Payload { msg: &sealed[24..], aad })
        .map_err(|e| e.to_string())
}

fn wrap_key(pin_key: &[u8], server_share: &str, salt: &str) -> Result<Vec<u8>, String> {
    if pin_key.len() != 32 {
        return Err("invalid_pin_key".into());
    }
    let share = b64u_decode(server_share)?;
    let input = [pin_key, share.as_slice()].concat();
    hkdf_key(&input, salt, b"notes-wrap-v1")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct KeyBundle {
    salt: String,
    auth_key: String,
    wrapped_key: String,
    master_key: Vec<u8>,
}

#[tauri::command(async)]
fn create_key_bundle(pin: String, server_share: String) -> Result<KeyBundle, String> {
    let salt_bytes = rand::random::<[u8; 16]>();
    let salt = general_purpose::URL_SAFE_NO_PAD.encode(salt_bytes);
    let derived = scrypt_bytes(&pin, &salt, 14, 64)?;
    let master_key = rand::random::<[u8; 32]>().to_vec();
    let wrapping = wrap_key(&derived[32..], &server_share, &salt)?;
    let wrapped = seal_with_key(&wrapping, &master_key, b"mk:v1")?;
    Ok(KeyBundle {
        salt,
        auth_key: general_purpose::URL_SAFE_NO_PAD.encode(&derived[..32]),
        wrapped_key: general_purpose::STANDARD.encode(wrapped),
        master_key,
    })
}

#[tauri::command(async)]
fn unwrap_master_key(pin_key: Vec<u8>, server_share: String, salt: String, wrapped_key: String) -> Result<Vec<u8>, String> {
    let wrapping = wrap_key(&pin_key, &server_share, &salt)?;
    let wrapped = general_purpose::STANDARD.decode(wrapped_key).map_err(|e| e.to_string())?;
    open_with_key(&wrapping, &wrapped, b"mk:v1")
}

fn raw_parts<'a>(request: &'a Request<'a>) -> Result<(&'a [u8], Vec<u8>, String), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected a raw body".into());
    };
    let headers = request.headers();
    let read = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let key = read("x-key")
        .and_then(|v| general_purpose::STANDARD.decode(v).ok())
        .ok_or_else(|| "invalid_key_header".to_string())?;
    let aad = read("x-aad").ok_or_else(|| "missing_aad".to_string())?;
    Ok((bytes, key, aad))
}

#[tauri::command(async)]
fn seal_bytes(request: Request<'_>) -> Result<Response, String> {
    let (plaintext, key, aad) = raw_parts(&request)?;
    Ok(Response::new(seal_with_key(&key, plaintext, aad.as_bytes())?))
}

#[tauri::command(async)]
fn open_bytes(request: Request<'_>) -> Result<Response, String> {
    let (sealed, key, aad) = raw_parts(&request)?;
    Ok(Response::new(open_with_key(&key, sealed, aad.as_bytes())?))
}

#[tauri::command(async)]
fn write_file(request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected a raw body".into());
    };
    let encoded = request
        .headers()
        .get("x-path-b64")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "missing_path".to_string())?;
    let path_bytes = general_purpose::STANDARD.decode(encoded).map_err(|e| e.to_string())?;
    let path = String::from_utf8(path_bytes).map_err(|e| e.to_string())?;
    let path = PathBuf::from(path);
    if path.file_name().is_none() || !path.is_absolute() {
        return Err("invalid_path".into());
    }
    let parent = path.parent().ok_or_else(|| "invalid_path".to_string())?;
    if !parent.is_dir() {
        return Err("parent_missing".into());
    }
    let mut temporary = parent.to_path_buf();
    temporary.push(format!(".{}.download", path.file_name().unwrap().to_string_lossy()));
    std::fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&temporary, &path).map_err(|e| {
        let _ = std::fs::remove_file(&temporary);
        e.to_string()
    })
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            load_session,
            save_session,
            clear_session,
            derive_pin,
            derive_password_key_v1,
            derive_password_key_v2,
            create_key_bundle,
            unwrap_master_key,
            seal_bytes,
            open_bytes,
            write_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dymini Notes");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xchacha_round_trip_uses_nonce_prefix() {
        let key = [7u8; 32];
        let plain = b"ghi chu ma hoa";
        let sealed = seal_with_key(&key, plain, b"note:test").unwrap();
        assert!(sealed.len() > plain.len() + 24);
        assert_eq!(open_with_key(&key, &sealed, b"note:test").unwrap(), plain);
        assert!(open_with_key(&key, &sealed, b"note:other").is_err());
    }

    #[test]
    fn pin_derivation_matches_shared_format() {
        // Generated with app/src/lib/crypto.ts (noble scrypt) for PIN 123456 and this zero salt.
        let derived = scrypt_bytes("123456", "AAAAAAAAAAAAAAAAAAAAAA", 14, 64).unwrap();
        assert_eq!(general_purpose::URL_SAFE_NO_PAD.encode(&derived[..32]), "5krbwR-dKRZf68cftWbulZCxFhNyXK2gTjJGibT3J_Y");
        assert_eq!(hexish(&derived[32..48]), "6d5f86d5c939d2530bc21db632627079");
    }

    fn hexish(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}
