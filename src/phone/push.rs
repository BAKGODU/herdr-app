//! HERDR 한국어 판: 브라우저로 보기의 웹 푸시(Web Push)입니다. https 를 켠 기기가 알림을 받겠다고 하면(구독),
//! 에이전트가 입력을 기다리거나 일을 마쳤을 때 그 기기의 푸시 서비스(Google FCM · Apple · Mozilla · Microsoft)로 알림을 보냅니다.
//!
//! - 내용 암호화: RFC 8291(aes128gcm). 푸시 서비스는 내용(대화 제목)을 읽지 못하고 기기만 엽니다.
//! - 보낸 쪽 확인: RFC 8292(VAPID). 이 컴퓨터의 ECDSA P-256 키로 서명한 JWT 를 붙입니다. 키는 data/phone.json 의 vapid 에 둡니다.
//! - 암호 계산은 앱이 이미 쓰는 ring 으로 하고, 보내기는 reqwest(blocking)입니다.
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use serde::{Deserialize, Serialize};

/// 기기가 보낸 구독입니다(PushSubscription.toJSON 의 endpoint · keys.p256dh · keys.auth).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PushSub {
    pub endpoint: String,
    /// 기기 공개키(P-256, 65바이트 비압축)와 인증 비밀(16바이트)의 base64url 입니다.
    pub p256dh: String,
    pub auth: String,
}

/// 알림이 머무는 시간(초)입니다. 기기가 꺼져 있다가 이 안에 켜지면 받습니다.
const TTL_SECONDS: u32 = 3600;
/// 레코드 크기(RFC 8188)입니다. 알림 하나는 한 레코드에 들어갑니다.
const RECORD_SIZE: u32 = 4096;
/// 푸시 서비스가 받는 본문 크기입니다(FCM 4096바이트). 머리(86바이트)와 태그(16바이트)를 빼면 내용은 3,993바이트까지입니다.
const MAX_BODY: usize = 4096;
/// VAPID JWT 의 sub 입니다. 푸시 서비스가 보낸 쪽에 연락할 곳이라, 개인 정보 대신 프로젝트 주소를 둡니다.
const SUBJECT: &str = "https://github.com/herdrdev/herdr-app";

fn b64url() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
}

/// base64url(패딩 있어도 됨)을 바이트로 바꿉니다.
fn unb64url(text: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    b64url().decode(text.trim().trim_end_matches('=')).ok()
}

/// 새 VAPID 키(PKCS#8)를 만듭니다.
pub fn new_vapid() -> Result<Vec<u8>, String> {
    EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).map(|k| k.as_ref().to_vec()).map_err(|e| e.to_string())
}

fn vapid_key(pkcs8: &[u8]) -> Result<EcdsaKeyPair, String> {
    EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8, &SystemRandom::new()).map_err(|e| e.to_string())
}

/// 기기의 pushManager.subscribe 에 넘기는 공개키(base64url, 65바이트)입니다.
pub fn vapid_public(pkcs8: &[u8]) -> Option<String> {
    use base64::Engine;
    vapid_key(pkcs8).ok().map(|k| b64url().encode(k.public_key().as_ref()))
}

/// 보내도 되는 푸시 서비스 주소면 파싱한 주소를 돌려줍니다. 짝 맺은 기기라도 이 컴퓨터가 아무 주소로나 요청을 보내게 하지 않습니다.
/// 보낼 때도 이 주소(같은 파싱 결과)로 보내, 검사한 호스트와 실제로 붙는 호스트가 달라지지 않게 합니다.
pub fn endpoint_url(endpoint: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(endpoint).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some_and(|p| p != 443) {
        return None;
    }
    // IP 주소가 아닌 이름만 받습니다.
    let host = url.domain()?.to_ascii_lowercase();
    let known = ["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].contains(&host.as_str())
        || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com");
    known.then_some(url)
}

pub fn endpoint_ok(endpoint: &str) -> bool {
    endpoint_url(endpoint).is_some()
}

/// 구독 값이 모양에 맞는지 봅니다(주소 · 공개키 65바이트 · 인증 비밀 16바이트).
pub fn sub_ok(sub: &PushSub) -> bool {
    endpoint_ok(&sub.endpoint) && sub.endpoint.len() <= 1024 && unb64url(&sub.p256dh).is_some_and(|k| k.len() == 65 && k[0] == 4) && unb64url(&sub.auth).is_some_and(|a| a.len() == 16)
}

/// HKDF 출력 길이를 ring 에 알리는 값입니다.
struct Len(usize);

impl ring::hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn hkdf(salt: &[u8], ikm: &[u8], info: &[u8], len: usize) -> Vec<u8> {
    let prk = ring::hkdf::Salt::new(ring::hkdf::HKDF_SHA256, salt).extract(ikm);
    let mut out = vec![0u8; len];
    // 길이는 32 이하로만 부르므로 실패하지 않습니다.
    if let Ok(okm) = prk.expand(&[info], Len(len)) {
        let _ = okm.fill(&mut out);
    }
    out
}

/// RFC 8291 의 계산입니다(ECDH 결과를 받은 뒤). 머리(salt · 레코드 크기 · 보낸 쪽 공개키) + 암호문을 돌려줍니다.
/// ecdh: 보낸 쪽 임시 비밀키와 기기 공개키의 ECDH 값, as_public: 보낸 쪽 임시 공개키(65바이트).
pub fn encrypt_with(ecdh: &[u8], ua_public: &[u8], as_public: &[u8], auth: &[u8], salt: &[u8; 16], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public);
    let ikm = hkdf(auth, ecdh, &key_info, 32);
    let cek = hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", 16);
    let nonce = hkdf(salt, &ikm, b"Content-Encoding: nonce\0", 12);
    // 마지막 레코드 표시(0x02)를 붙이고, 덧붙임(padding)은 두지 않습니다.
    let mut data = plaintext.to_vec();
    data.push(2);
    if 16 + 4 + 1 + as_public.len() + data.len() + 16 > MAX_BODY {
        return Err(crate::i18n::tr("The notification is too long"));
    }
    let key = ring::aead::LessSafeKey::new(ring::aead::UnboundKey::new(&ring::aead::AES_128_GCM, &cek).map_err(|e| e.to_string())?);
    let nonce = ring::aead::Nonce::try_assume_unique_for_key(&nonce).map_err(|e| e.to_string())?;
    key.seal_in_place_append_tag(nonce, ring::aead::Aad::empty(), &mut data).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(16 + 4 + 1 + as_public.len() + data.len());
    out.extend_from_slice(salt);
    out.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    out.push(as_public.len() as u8);
    out.extend_from_slice(as_public);
    out.extend_from_slice(&data);
    Ok(out)
}

/// 기기 공개키 · 인증 비밀로 내용을 암호화합니다. 보낼 때마다 새 임시 키와 salt 를 씁니다.
pub fn encrypt(sub: &PushSub, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let ua_public = unb64url(&sub.p256dh).ok_or_else(|| crate::i18n::tr("Could not read the subscription public key"))?;
    let auth = unb64url(&sub.auth).ok_or_else(|| crate::i18n::tr("Could not read the subscription auth secret"))?;
    let rng = SystemRandom::new();
    let private = ring::agreement::EphemeralPrivateKey::generate(&ring::agreement::ECDH_P256, &rng).map_err(|e| e.to_string())?;
    let as_public = private.compute_public_key().map_err(|e| e.to_string())?.as_ref().to_vec();
    let peer = ring::agreement::UnparsedPublicKey::new(&ring::agreement::ECDH_P256, &ua_public);
    let ecdh = ring::agreement::agree_ephemeral(private, &peer, |k| k.to_vec()).map_err(|_| crate::i18n::tr("Could not do ECDH with the device public key"))?;
    let mut salt = [0u8; 16];
    ring::rand::SecureRandom::fill(&rng, &mut salt).map_err(|e| e.to_string())?;
    encrypt_with(&ecdh, &ua_public, &as_public, &auth, &salt, plaintext)
}

/// VAPID JWT(ES256)입니다. aud 는 푸시 서비스의 origin(https://호스트), exp 는 초 단위 만료 시각입니다.
pub fn jwt(pkcs8: &[u8], aud: &str, exp: u64) -> Result<String, String> {
    use base64::Engine;
    let key = vapid_key(pkcs8)?;
    let head = b64url().encode(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = b64url().encode(serde_json::json!({ "aud": aud, "exp": exp, "sub": SUBJECT }).to_string());
    let signing = format!("{head}.{claims}");
    let signature = key.sign(&SystemRandom::new(), signing.as_bytes()).map_err(|e| e.to_string())?;
    Ok(format!("{signing}.{}", b64url().encode(signature.as_ref())))
}

/// 보낸 결과입니다. Gone 은 기기가 구독을 끊었거나 만료돼 지워야 하는 경우입니다(404 · 410).
#[derive(Debug, PartialEq)]
pub enum Sent {
    Ok,
    Gone,
    Failed(String),
}

/// 알림 하나를 보냅니다(내용은 JSON 글). 푸시 서비스는 201(받음)을 돌려줍니다.
pub fn send(sub: &PushSub, vapid: &[u8], payload: &str) -> Sent {
    let Some(url) = endpoint_url(&sub.endpoint) else {
        return Sent::Failed(crate::i18n::tr("Not a push service address"));
    };
    let body = match encrypt(sub, payload.as_bytes()) {
        Ok(b) => b,
        Err(e) => return Sent::Failed(e),
    };
    let origin = url.origin().ascii_serialization();
    let exp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()) + 12 * 3600;
    let (token, public) = match (jwt(vapid, &origin, exp), vapid_public(vapid)) {
        (Ok(t), Some(k)) => (t, k),
        (Err(e), _) => return Sent::Failed(e),
        _ => return Sent::Failed(crate::i18n::tr("Could not read the VAPID key")),
    };
    static CLIENT: std::sync::OnceLock<Option<reqwest::blocking::Client>> = std::sync::OnceLock::new();
    // 리디렉션은 따라가지 않습니다(검사하지 않은 주소로 가지 않게).
    let Some(client) =
        CLIENT.get_or_init(|| reqwest::blocking::Client::builder().timeout(std::time::Duration::from_secs(15)).redirect(reqwest::redirect::Policy::none()).build().ok())
    else {
        return Sent::Failed(crate::i18n::tr("Could not make the HTTPS client"));
    };
    let reply = client
        .post(url)
        .header("TTL", TTL_SECONDS.to_string())
        .header("Urgency", "high")
        .header("Content-Encoding", "aes128gcm")
        .header("Content-Type", "application/octet-stream")
        .header("Authorization", format!("vapid t={token}, k={public}"))
        .body(body)
        .send();
    match reply {
        Ok(r) if r.status().is_success() => Sent::Ok,
        Ok(r) if matches!(r.status().as_u16(), 404 | 410) => Sent::Gone,
        Ok(r) => {
            let code = r.status().as_u16();
            let text: String = r.text().unwrap_or_default().chars().take(200).collect();
            Sent::Failed(format!("{code} {text}"))
        }
        Err(e) => Sent::Failed(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    fn d(text: &str) -> Vec<u8> {
        unb64url(&text.replace([' ', '\n'], "")).unwrap()
    }

    /// RFC 8291 부록 A 의 값으로 머리 · 암호문이 같게 나오는지 봅니다.
    #[test]
    fn encryption_matches_rfc_8291() {
        let plaintext = d("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24");
        let as_public = d("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
        let ua_public = d("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let salt: [u8; 16] = d("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let auth = d("BTBZMqHH6r4Tts7J_aSIgg");
        let ecdh = d("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs");
        let out = encrypt_with(&ecdh, &ua_public, &as_public, &auth, &salt, &plaintext).unwrap();
        let want = [
            d("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
            d("8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ"),
        ]
        .concat();
        assert_eq!(b64url().encode(&out), b64url().encode(&want));
        // 중간 값도 RFC 와 같습니다(키 결합 IKM · 내용 키 · nonce).
        let mut key_info = b"WebPush: info\0".to_vec();
        key_info.extend_from_slice(&ua_public);
        key_info.extend_from_slice(&as_public);
        let ikm = hkdf(&auth, &ecdh, &key_info, 32);
        assert_eq!(b64url().encode(&ikm), "S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg");
        assert_eq!(b64url().encode(hkdf(&salt, &ikm, b"Content-Encoding: aes128gcm\0", 16)), "oIhVW04MRdy2XN9CiKLxTg");
        assert_eq!(b64url().encode(hkdf(&salt, &ikm, b"Content-Encoding: nonce\0", 12)), "4h_95klXJ5E_qnoN");
    }

    /// 새 임시 키로 암호화한 것을 기기 쪽 계산(받는 쪽 ECDH)으로 다시 열 수 있는지 봅니다.
    #[test]
    fn a_device_opens_what_we_encrypt() {
        let rng = SystemRandom::new();
        let ua_private = ring::agreement::EphemeralPrivateKey::generate(&ring::agreement::ECDH_P256, &rng).unwrap();
        let ua_public = ua_private.compute_public_key().unwrap().as_ref().to_vec();
        let auth = [7u8; 16];
        let sub = PushSub { endpoint: "https://fcm.googleapis.com/fcm/send/x".into(), p256dh: b64url().encode(&ua_public), auth: b64url().encode(auth) };
        let out = encrypt(&sub, "{\"title\":\"Herdr\"}".as_bytes()).unwrap();
        let (salt, rest) = out.split_at(16);
        assert_eq!(u32::from_be_bytes(rest[..4].try_into().unwrap()), RECORD_SIZE);
        let idlen = rest[4] as usize;
        let as_public = &rest[5..5 + idlen];
        let ciphertext = &rest[5 + idlen..];
        let peer = ring::agreement::UnparsedPublicKey::new(&ring::agreement::ECDH_P256, as_public);
        let ecdh = ring::agreement::agree_ephemeral(ua_private, &peer, |k| k.to_vec()).unwrap();
        let mut key_info = b"WebPush: info\0".to_vec();
        key_info.extend_from_slice(&ua_public);
        key_info.extend_from_slice(as_public);
        let ikm = hkdf(&auth, &ecdh, &key_info, 32);
        let cek = hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", 16);
        let nonce = hkdf(salt, &ikm, b"Content-Encoding: nonce\0", 12);
        let key = ring::aead::LessSafeKey::new(ring::aead::UnboundKey::new(&ring::aead::AES_128_GCM, &cek).unwrap());
        let mut data = ciphertext.to_vec();
        let plain = key.open_in_place(ring::aead::Nonce::try_assume_unique_for_key(&nonce).unwrap(), ring::aead::Aad::empty(), &mut data).unwrap();
        assert_eq!(plain, b"{\"title\":\"Herdr\"}\x02");
    }

    /// VAPID JWT 는 ES256 서명이 공개키로 맞고, aud · sub · exp 가 들어갑니다.
    #[test]
    fn the_vapid_token_verifies_with_our_public_key() {
        let pkcs8 = new_vapid().unwrap();
        let public = unb64url(&vapid_public(&pkcs8).unwrap()).unwrap();
        assert_eq!((public.len(), public[0]), (65, 4));
        let token = jwt(&pkcs8, "https://fcm.googleapis.com", 1_900_000_000).unwrap();
        let parts: Vec<&str> = token.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: serde_json::Value = serde_json::from_slice(&unb64url(parts[1]).unwrap()).unwrap();
        assert_eq!(claims, serde_json::json!({ "aud": "https://fcm.googleapis.com", "exp": 1_900_000_000u64, "sub": SUBJECT }));
        let signed = format!("{}.{}", parts[0], parts[1]);
        ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, &public).verify(signed.as_bytes(), &unb64url(parts[2]).unwrap()).unwrap();
    }

    #[test]
    fn only_push_services_are_endpoints() {
        for ok in ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/QK", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"] {
            assert!(endpoint_ok(ok), "{ok}");
        }
        for bad in [
            "http://fcm.googleapis.com/x",
            "https://fcm.googleapis.com.evil.com/x",
            "https://evil.com/fcm.googleapis.com",
            "https://user@fcm.googleapis.com/x",
            "https://fcm.googleapis.com:8443/x",
            "https://192.168.0.1/x",
            // 파싱하는 쪽마다 다르게 읽을 수 있는 주소입니다(역슬래시 · 사용자 정보 · 퍼센트 인코딩).
            "https://evil.com\\@fcm.googleapis.com/x",
            "https://evil.com%2f@fcm.googleapis.com/x",
            "https://[::1]/x",
        ] {
            assert!(!endpoint_ok(bad), "{bad}");
        }
        let good = PushSub { endpoint: "https://fcm.googleapis.com/fcm/send/x".into(), p256dh: b64url().encode([4u8; 65]), auth: b64url().encode([1u8; 16]) };
        assert!(sub_ok(&good));
        assert_eq!(endpoint_url("https://FCM.googleapis.com:443/fcm/send/x?y").unwrap().origin().ascii_serialization(), "https://fcm.googleapis.com");
        // URL 표준은 역슬래시를 경로 구분으로 읽어, 이 주소는 fcm.googleapis.com 으로 갑니다(검사한 그 주소로 보냄).
        assert_eq!(endpoint_url("https://fcm.googleapis.com\\@evil.com/x").unwrap().host_str(), Some("fcm.googleapis.com"));
        // 머리를 더한 본문이 4KB 를 넘으면 보내지 않습니다.
        assert!(encrypt(&good, &vec![b'a'; 3993]).is_ok() || encrypt(&good, &vec![b'a'; 3993]).unwrap_err().contains("ECDH"));
        assert!(encrypt_with(&[1u8; 32], &[4u8; 65], &[4u8; 65], &[1u8; 16], &[0u8; 16], &vec![b'a'; 3994]).is_err());
        assert!(encrypt_with(&[1u8; 32], &[4u8; 65], &[4u8; 65], &[1u8; 16], &[0u8; 16], &vec![b'a'; 3993]).is_ok());
        assert!(!sub_ok(&PushSub { auth: b64url().encode([1u8; 8]), ..good.clone() }));
        assert!(!sub_ok(&PushSub { p256dh: b64url().encode([2u8; 65]), ..good }));
    }
}
