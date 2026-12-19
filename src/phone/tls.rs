//! HERDR 한국어 판: 브라우저로 보기의 https(설정에서 고르면 켬)입니다. 도메인 · 공인 인증서 없이 쓰려고, 이 컴퓨터가 자기 인증 기관(CA)을 만들고
//! 그 CA 로 이 컴퓨터의 주소(사설 IP · .local 이름)용 인증서를 발급합니다. 기기는 CA 를 한 번 설치해 믿게 합니다.
//!
//! - CA 는 이름 제약(Name Constraints)으로 사설 · 연결 로컬 IPv4, IPv6 유니캐스트, .local 이름에만 쓰이게 합니다.
//!   기기에 설치한 CA 의 키가 새어도 공개 도메인(google.com 등)의 인증서는 만들지 못합니다.
//! - 서버 인증서는 접속한 주소가 들어 있지 않거나 만료가 30일 안이면 다시 발급합니다(397일, 아이폰 · Chrome 의 서버 인증서 기한 안).
//! - 키는 ECDSA P-256 이고, CA 비밀키는 data/phone.json(0600)에 둡니다.
use std::net::IpAddr;
use std::sync::Arc;

use rcgen::{
    BasicConstraints, CertificateParams, CidrSubnet, DistinguishedName, DnType, ExtendedKeyUsagePurpose, GeneralSubtree, IsCa, Issuer, KeyPair, KeyUsagePurpose,
    NameConstraints, SanType,
};
use rustls::ServerConfig;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use serde::{Deserialize, Serialize};

const DAY: i64 = 86_400;
/// CA 는 10년, 서버 인증서는 397일입니다. 서버 인증서는 30일 남으면 새로 만듭니다.
const CA_DAYS: i64 = 3650;
const LEAF_DAYS: i64 = 397;
const RENEW_DAYS: i64 = 30;

/// 저장하는 CA 입니다. 이름(cn)은 발급할 때 발급자 이름으로 다시 씁니다.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Ca {
    pub cn: String,
    pub key_pem: String,
    /// CA 인증서(DER)의 base64 입니다.
    pub cert: String,
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

impl Ca {
    pub fn der(&self) -> Vec<u8> {
        use base64::Engine;
        b64().decode(&self.cert).unwrap_or_default()
    }

    /// 기기 설정에서 맞춰 볼 수 있는 SHA-256 지문(대문자 16진, 두 글자씩 쌍점)입니다.
    pub fn fingerprint(&self) -> String {
        let digest = ring::digest::digest(&ring::digest::SHA256, &self.der());
        digest.as_ref().iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
    }
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn now() -> time::OffsetDateTime {
    time::OffsetDateTime::now_utc()
}

/// CA 가 발급할 수 있는 이름입니다.
fn permitted() -> Vec<GeneralSubtree> {
    let v4 = |a: [u8; 4], p: u8| GeneralSubtree::IpAddress(CidrSubnet::from_v4_prefix(a, p));
    let v6 = |first: u16, p: u8| {
        let mut a = [0u8; 16];
        a[..2].copy_from_slice(&first.to_be_bytes());
        GeneralSubtree::IpAddress(CidrSubnet::from_v6_prefix(a, p))
    };
    vec![
        v4([10, 0, 0, 0], 8),
        v4([172, 16, 0, 0], 12),
        v4([192, 168, 0, 0], 16),
        v4([169, 254, 0, 0], 16),
        // 통신사 공유 주소(CGNAT)입니다. 일부 테더링이 이 대역을 줍니다.
        v4([100, 64, 0, 0], 10),
        // IPv6 는 통신사 테더링이 공인 주소를 나눠 줘 유니캐스트 전체(2000::/3)와 ULA · 연결 로컬을 둡니다.
        // 공개 사이트는 IP 가 아니라 이름으로 열므로, 이름 제약(.local)이 가로채기를 막는 주된 칸입니다.
        v6(0x2000, 3),
        v6(0xfc00, 7),
        v6(0xfe80, 10),
        GeneralSubtree::DnsName("local".into()),
    ]
}

/// CA 의 이름 · 용도 · 제약입니다. 발급할 때 발급자 정보로 같은 값을 다시 만듭니다.
fn ca_params(cn: &str) -> CertificateParams {
    let mut p = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, cn);
    dn.push(DnType::OrganizationName, "Herdr");
    p.distinguished_name = dn;
    p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign, KeyUsagePurpose::DigitalSignature];
    p.name_constraints = Some(NameConstraints { permitted_subtrees: permitted(), excluded_subtrees: Vec::new() });
    p
}

/// 새 CA 를 만듭니다. 이름에는 이 컴퓨터 이름과 짧은 무작위 값을 넣어, 기기에서 여러 컴퓨터 · 다시 만든 CA 를 나눠 봅니다.
pub fn new_ca(host: &str) -> Result<Ca, String> {
    let host: String = host.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
    let tag: String = ring::digest::digest(&ring::digest::SHA256, &super::random_bytes::<16>()).as_ref()[..3].iter().map(|b| format!("{b:02x}")).collect();
    let cn = if host.is_empty() { format!("Herdr local CA {tag}") } else { format!("Herdr local CA {host} {tag}") };
    let key = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).map_err(err)?;
    let mut params = ca_params(&cn);
    params.not_before = now() - time::Duration::seconds(DAY);
    params.not_after = now() + time::Duration::seconds(CA_DAYS * DAY);
    let cert = params.self_signed(&key).map_err(err)?;
    use base64::Engine;
    Ok(Ca { cn, key_pem: key.serialize_pem(), cert: b64().encode(cert.der()) })
}

/// CA 이름 제약 안의 주소인지 봅니다. 밖의 주소를 넣으면 기기가 인증서 전체를 거부합니다.
pub fn covered(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private() || v4.is_link_local() || (o[0] == 100 && (o[1] & 0xc0) == 64)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return covered(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            (first & 0xe000) == 0x2000 || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

/// .local 이름인지(이름 제약 안) 봅니다.
fn local_name(name: &str) -> bool {
    name.len() <= 253 && name.ends_with(".local") && name.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// 이 컴퓨터의 서버 인증서와 키(PKCS#8 DER)를 발급합니다. 이름 제약 밖의 주소 · 이름은 뺍니다.
pub fn issue(ca: &Ca, ips: &[IpAddr], names: &[String]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let ca_key = KeyPair::from_pem(&ca.key_pem).map_err(err)?;
    let issuer = Issuer::new(ca_params(&ca.cn), ca_key);
    let mut p = CertificateParams::default();
    let mut sans = Vec::new();
    for name in names.iter().filter(|n| local_name(n)) {
        sans.push(SanType::DnsName(name.as_str().try_into().map_err(err)?));
    }
    for ip in ips.iter().filter(|ip| covered(**ip)) {
        sans.push(SanType::IpAddress(*ip));
    }
    if sans.is_empty() {
        return Err(crate::i18n::tr("No address to put in the certificate").into());
    }
    p.subject_alt_names = sans;
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, names.iter().find(|n| local_name(n)).cloned().unwrap_or_else(|| "Herdr".into()));
    p.distinguished_name = dn;
    p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    p.use_authority_key_identifier_extension = true;
    p.not_before = now() - time::Duration::seconds(DAY);
    p.not_after = now() + time::Duration::seconds(LEAF_DAYS * DAY);
    let key = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).map_err(err)?;
    let cert = p.signed_by(&key, &issuer).map_err(err)?;
    Ok((cert.der().to_vec(), key.serialize_der()))
}

/// 발급한 서버 인증서를 쓰는 TLS 설정입니다(HTTP/1.1 만, WebSocket 을 같은 연결로 씀).
pub fn server_config(ca: &Ca, ips: &[IpAddr], names: &[String]) -> Result<Arc<ServerConfig>, String> {
    let (cert, key) = issue(ca, ips, names)?;
    // ring 제공자는 양자 내성 키 교환(ML-KEM)이 없어 rustls 0.23.48 이 쓰지 말라고 표시합니다. 같은 네트워크 안 연결이라 기존 키 교환(X25519)으로 두고,
    // aws-lc(C 빌드, 윈도우에 cmake · nasm 필요)는 들이지 않습니다.
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(err)?
        .with_no_client_auth()
        .with_single_cert(vec![CertificateDer::from(cert), CertificateDer::from(ca.der())], PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)))
        .map_err(err)?;
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Arc::new(config))
}

/// 발급해 둔 TLS 설정입니다. 접속한 주소가 들어 있지 않거나 갱신할 때가 되면 지금 주소로 다시 발급합니다.
pub struct Issued {
    pub ips: Vec<IpAddr>,
    pub made: i64,
    pub config: Arc<ServerConfig>,
}

impl Issued {
    /// 갱신할 때(만료 30일 전)가 지났는지입니다. 접속한 주소와 상관없이 봅니다.
    pub fn stale(&self) -> bool {
        now().unix_timestamp() - self.made >= (LEAF_DAYS - RENEW_DAYS) * DAY
    }

    /// 접속한 주소가 들어 있고 아직 갱신할 때가 아닌지입니다.
    pub fn fits(&self, local: IpAddr) -> bool {
        self.ips.contains(&local) && !self.stale()
    }
}

/// 지금 이 컴퓨터의 주소(이름 제약 안)와 접속한 주소로 새로 발급합니다.
pub fn issue_for(ca: &Ca, local: IpAddr, names: &[String]) -> Result<Issued, String> {
    let mut ips: Vec<IpAddr> = if_addrs::get_if_addrs().unwrap_or_default().iter().map(|i| i.ip()).filter(|ip| !ip.is_loopback() && covered(*ip)).collect();
    if covered(local) && !ips.contains(&local) {
        ips.push(local);
    }
    ips.sort();
    ips.dedup();
    let config = server_config(ca, &ips, names)?;
    Ok(Issued { ips, made: now().unix_timestamp(), config })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    /// CA 로 발급한 인증서로 TLS 를 맺고, 그 CA 를 믿는 클라이언트가 주소 · .local 이름으로 붙는지 봅니다.
    /// 이름 제약 밖 이름(example.com)으로 발급한 인증서는 클라이언트가 거부합니다.
    #[test]
    fn a_client_that_trusts_the_ca_connects_and_constraints_hold() {
        let ca = new_ca("test-mac").unwrap();
        assert!(ca.cn.starts_with("Herdr local CA test-mac "));
        assert_eq!(ca.fingerprint().len(), 32 * 3 - 1);
        let ip: IpAddr = "127.0.0.1".parse().unwrap();
        // 루프백은 이름 제약 밖이라 서버 인증서에 넣지 않습니다. 시험은 .local 이름과 사설 주소로 봅니다.
        assert!(!covered(ip));
        let private: IpAddr = "192.168.7.20".parse().unwrap();
        let config = server_config(&ca, &[private], &["test-mac.local".into()]).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let (sock, _) = listener.accept().unwrap();
                let mut tls = rustls::StreamOwned::new(rustls::ServerConnection::new(config.clone()).unwrap(), sock);
                let mut buf = [0u8; 5];
                if tls.read_exact(&mut buf).is_ok() {
                    let _ = tls.write_all(b"pong!");
                    let _ = tls.flush();
                }
            }
        });
        let mut roots = rustls::RootCertStore::empty();
        roots.add(CertificateDer::from(ca.der())).unwrap();
        #[allow(deprecated)]
        let client = Arc::new(
            rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        );
        for name in ["test-mac.local", "192.168.7.20"] {
            let sock = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            let server_name = rustls::pki_types::ServerName::try_from(name.to_owned()).unwrap();
            let mut tls = rustls::StreamOwned::new(rustls::ClientConnection::new(client.clone(), server_name).unwrap(), sock);
            tls.write_all(b"ping!").unwrap();
            let mut buf = [0u8; 5];
            tls.read_exact(&mut buf).unwrap();
            assert_eq!(&buf, b"pong!", "{name}");
        }
        server.join().unwrap();
        // 이름 제약 밖의 이름 · 주소는 발급하지 않습니다.
        assert!(issue(&ca, &["8.8.8.8".parse().unwrap()], &["example.com".into()]).is_err());
    }

    /// CA 가 이름 제약을 어기는 인증서를 직접 만들어도(키가 새어 rcgen 으로 서명) 클라이언트가 거부합니다.
    #[test]
    fn a_leaked_ca_cannot_vouch_for_public_names() {
        let ca = new_ca("x").unwrap();
        let ca_key = KeyPair::from_pem(&ca.key_pem).unwrap();
        let issuer = Issuer::new(ca_params(&ca.cn), ca_key);
        let mut p = CertificateParams::new(vec!["example.com".to_owned()]).unwrap();
        p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let key = KeyPair::generate().unwrap();
        let cert = p.signed_by(&key, &issuer).unwrap();
        let mut roots = rustls::RootCertStore::empty();
        roots.add(CertificateDer::from(ca.der())).unwrap();
        #[allow(deprecated)]
        let verifier = rustls::client::WebPkiServerVerifier::builder_with_provider(Arc::new(roots), Arc::new(rustls::crypto::ring::default_provider())).build().unwrap();
        let name = rustls::pki_types::ServerName::try_from("example.com").unwrap();
        let result = rustls::client::danger::ServerCertVerifier::verify_server_cert(
            verifier.as_ref(),
            &CertificateDer::from(cert.der().to_vec()),
            &[],
            &name,
            &[],
            rustls::pki_types::UnixTime::now(),
        );
        assert!(result.is_err(), "{result:?}");
    }

    #[test]
    fn covered_addresses_follow_the_constraints() {
        for ip in ["10.1.2.3", "172.20.10.2", "192.168.0.5", "169.254.1.1", "100.64.0.1", "2001:db8::1", "fd00::1", "fe80::1", "::ffff:192.168.0.5"] {
            assert!(covered(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "127.0.0.1", "::1", "100.128.0.1", "ff02::1"] {
            assert!(!covered(ip.parse().unwrap()), "{ip}");
        }
        assert!(local_name("my-mac.local") && !local_name("evil.com") && !local_name("x..local"));
    }
}
