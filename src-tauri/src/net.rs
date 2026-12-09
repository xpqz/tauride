//! TCP sockets and servers behind the shim's `net` module.
//!
//! The webview names every socket and server with a string id it chooses, so
//! it can attach listeners before the async work finishes. A reader task per
//! socket emits `ride-net` events ({id, event, ...}); writes go through a
//! per-socket channel to a writer task, which keeps them in order. Accepted
//! connections are registered as `<server id>/<n>`.

use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tauri::async_runtime::JoinHandle;

pub(crate) enum Out {
    Data(Vec<u8>),
    End,
}

/// A registered socket: the writer's queue and the destroy signal. Sending
/// `true` on `destroy` stops the reader and the writer at once, without
/// flushing queued writes, whether or not `end()` already ran.
pub(crate) struct Socket {
    tx: mpsc::UnboundedSender<Out>,
    destroy: watch::Sender<bool>,
}

#[derive(Default)]
pub struct Net {
    pub(crate) sockets: Mutex<HashMap<String, Socket>>,
    servers: Mutex<HashMap<String, JoinHandle<()>>>,
}

pub(crate) const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

#[allow(non_snake_case)]
pub(crate) fn B64_encode(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

pub(crate) fn emit<R: Runtime>(app: &AppHandle<R>, payload: Value) {
    let _ = app.emit("ride-net", payload);
}

/// Node's error codes, which RIDE's connect page checks.
fn code(e: &std::io::Error) -> &'static str {
    use std::io::ErrorKind::*;
    match e.kind() {
        ConnectionRefused => "ECONNREFUSED",
        ConnectionReset => "ECONNRESET",
        ConnectionAborted => "ECONNABORTED",
        TimedOut => "ETIMEDOUT",
        AddrInUse => "EADDRINUSE",
        AddrNotAvailable => "EADDRNOTAVAIL",
        BrokenPipe => "EPIPE",
        NotFound => "ENOTFOUND",
        PermissionDenied => "EACCES",
        _ => "EIO",
    }
}

fn err_value(e: &std::io::Error, what: &str) -> Value {
    json!({ "code": code(e), "message": format!("{what}: {e}") })
}

/// Registers `id`: the receiving ends of its write queue and destroy signal.
pub(crate) fn register<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
) -> (mpsc::UnboundedReceiver<Out>, watch::Receiver<bool>) {
    let (tx, rx) = mpsc::unbounded_channel::<Out>();
    let (destroy, destroyed) = watch::channel(false);
    app.state::<Net>().sockets.lock().unwrap().insert(id.to_string(), Socket { tx, destroy });
    (rx, destroyed)
}

/// Completes when the socket is destroyed (or its registration is dropped).
pub(crate) async fn cancelled(destroyed: &mut watch::Receiver<bool>) {
    let _ = destroyed.wait_for(|d| *d).await;
}

/// Registers a connected stream: a reader task emitting data/end/close and a
/// writer task fed by the socket's channel.
pub(crate) fn adopt<R: Runtime, S>(app: &AppHandle<R>, id: String, stream: S)
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Send + 'static,
{
    let (mut rd, mut wr) = tokio::io::split(stream);
    let (mut rx, mut destroyed) = register(app, &id);
    let mut write_destroyed = destroyed.clone();

    tauri::async_runtime::spawn(async move {
        loop {
            let m = tokio::select! {
                m = rx.recv() => m,
                _ = cancelled(&mut write_destroyed) => None,
            };
            match m {
                Some(Out::Data(d)) => {
                    let sent = tokio::select! {
                        r = wr.write_all(&d) => r.is_ok(),
                        _ = cancelled(&mut write_destroyed) => false,
                    };
                    if !sent {
                        break;
                    }
                }
                Some(Out::End) => {
                    let _ = wr.shutdown().await;
                    break;
                }
                None => break,
            }
        }
    });

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let read = tokio::select! {
                r = rd.read(&mut buf) => r,
                _ = cancelled(&mut destroyed) => break,
            };
            match read {
                Ok(0) => {
                    emit(&app, json!({ "id": id, "event": "end" }));
                    break;
                }
                Ok(n) => emit(&app, json!({ "id": id, "event": "data", "data": B64.encode(&buf[..n]) })),
                Err(e) => {
                    emit(&app, json!({ "id": id, "event": "error", "error": err_value(&e, "read") }));
                    break;
                }
            }
        }
        app.state::<Net>().sockets.lock().unwrap().remove(&id);
        emit(&app, json!({ "id": id, "event": "close" }));
    });
}

#[tauri::command]
pub async fn net_connect<R: Runtime>(app: AppHandle<R>, id: String, host: String, port: u16) -> Result<Value, Value> {
    let host = if host.is_empty() { "localhost".to_string() } else { host };
    let stream = TcpStream::connect((host.as_str(), port))
        .await
        .map_err(|e| err_value(&e, &format!("connect {host}:{port}")))?;
    let _ = stream.set_nodelay(true);
    let local = stream.local_addr().ok();
    let remote = stream.peer_addr().ok();
    adopt(&app, id, stream);
    Ok(json!({
        "localAddress": local.map(|a| a.ip().to_string()),
        "localPort": local.map(|a| a.port()),
        "remoteAddress": remote.map(|a| a.ip().to_string()),
        "remotePort": remote.map(|a| a.port()),
    }))
}

/// tls.connect options as RIDE builds them: PEM text of an optional client
/// certificate and key, and of the CA certificates to trust (system roots
/// when none are given).
#[derive(serde::Deserialize, Default)]
#[serde(default)]
pub struct TlsOpts {
    cert: Option<String>,
    key: Option<String>,
    ca: Vec<String>,
}

/// Verifies the chain, and the host name when `names` is set. With CA
/// certificates the connection gave, the name is not checked here: RIDE
/// replaces Node's name check with its own checkServerIdentity (CN against
/// host, only when asked to), which the shim runs on the CN this connection
/// reports, and such certificates are often issued for a name the host is
/// not reached by. With the system roots the name is checked, as otherwise a
/// certificate any public authority issued for any host would do. A server
/// certificate identical to one of the given CA certificates is accepted,
/// as OpenSSL accepts a self-signed certificate listed as a CA.
#[derive(Debug)]
struct ChainOnly {
    inner: std::sync::Arc<rustls::client::WebPkiServerVerifier>,
    pinned: Vec<Vec<u8>>,
    names: bool,
}

fn chain_verifier(
    roots: rustls::RootCertStore,
    pinned: Vec<Vec<u8>>,
    names: bool,
    provider: std::sync::Arc<rustls::crypto::CryptoProvider>,
) -> Result<ChainOnly, Value> {
    let inner = rustls::client::WebPkiServerVerifier::builder_with_provider(std::sync::Arc::new(roots), provider)
        .build()
        .map_err(tls_err)?;
    Ok(ChainOnly { inner, pinned, names })
}

impl rustls::client::danger::ServerCertVerifier for ChainOnly {
    fn verify_server_cert(
        &self,
        end_entity: &rustls::pki_types::CertificateDer<'_>,
        intermediates: &[rustls::pki_types::CertificateDer<'_>],
        server_name: &rustls::pki_types::ServerName<'_>,
        ocsp: &[u8],
        now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        use rustls::{CertificateError as C, Error as E};
        match self.inner.verify_server_cert(end_entity, intermediates, server_name, ocsp, now) {
            Ok(v) => Ok(v),
            Err(E::InvalidCertificate(C::NotValidForName | C::NotValidForNameContext { .. })) if !self.names => {
                Ok(rustls::client::danger::ServerCertVerified::assertion())
            }
            Err(e) if self.pinned.iter().any(|p| p.as_slice() == end_entity.as_ref()) => {
                let _ = e;
                Ok(rustls::client::danger::ServerCertVerified::assertion())
            }
            Err(e) => Err(e),
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.inner.supported_verify_schemes()
    }
}

fn tls_err(message: impl std::fmt::Display) -> Value {
    json!({ "code": "ERR_TLS", "message": message.to_string() })
}

fn tls_config(o: &TlsOpts) -> Result<rustls::ClientConfig, Value> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let mut roots = rustls::RootCertStore::empty();
    let mut pinned = vec![];
    if o.ca.is_empty() {
        for c in rustls_native_certs::load_native_certs().certs {
            let _ = roots.add(c);
        }
    } else {
        for pem in &o.ca {
            for c in CertificateDer::pem_slice_iter(pem.as_bytes()).flatten() {
                pinned.push(c.as_ref().to_vec());
                let _ = roots.add(c);
            }
        }
    }
    let verifier = chain_verifier(roots, pinned, o.ca.is_empty(), provider.clone())?;
    let builder = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(tls_err)?
        .dangerous()
        .with_custom_certificate_verifier(std::sync::Arc::new(verifier));
    match (&o.cert, &o.key) {
        (Some(cert), Some(key)) => {
            let chain: Vec<CertificateDer<'static>> =
                CertificateDer::pem_slice_iter(cert.as_bytes()).collect::<Result<_, _>>().map_err(tls_err)?;
            let key = PrivateKeyDer::from_pem_slice(key.as_bytes()).map_err(tls_err)?;
            builder.with_client_auth_cert(chain, key).map_err(tls_err)
        }
        _ => Ok(builder.with_no_client_auth()),
    }
}

fn common_name(der: &[u8]) -> Option<String> {
    let (_, cert) = x509_parser::parse_x509_certificate(der).ok()?;
    let cn = cert.subject().iter_common_name().next()?.as_str().ok()?.to_string();
    Some(cn)
}

#[tauri::command]
pub async fn net_connect_tls<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    host: String,
    port: u16,
    tls: TlsOpts,
) -> Result<Value, Value> {
    let host = if host.is_empty() { "localhost".to_string() } else { host };
    let config = tls_config(&tls)?;
    let tcp = TcpStream::connect((host.as_str(), port))
        .await
        .map_err(|e| err_value(&e, &format!("connect {host}:{port}")))?;
    let _ = tcp.set_nodelay(true);
    let name = rustls::pki_types::ServerName::try_from(host.clone()).map_err(tls_err)?;
    let stream = tokio_rustls::TlsConnector::from(std::sync::Arc::new(config))
        .connect(name, tcp)
        .await
        .map_err(|e| tls_err(format!("TLS handshake with {host}:{port}: {e}")))?;
    let cn = stream.get_ref().1.peer_certificates().and_then(|c| c.first()).and_then(|c| common_name(c.as_ref()));
    let remote = stream.get_ref().0.peer_addr().ok();
    adopt(&app, id, stream);
    Ok(json!({
        "remoteAddress": remote.map(|a| a.ip().to_string()),
        "remotePort": remote.map(|a| a.port()),
        "peerCertificate": { "subject": { "CN": cn } },
    }))
}

#[tauri::command]
pub fn net_write<R: Runtime>(app: AppHandle<R>, id: String, data: String) -> Result<(), String> {
    let bytes = B64.decode(data).map_err(|e| e.to_string())?;
    let tx = app.state::<Net>().sockets.lock().unwrap().get(&id).map(|s| s.tx.clone());
    tx.ok_or_else(|| format!("socket {id} is closed"))?
        .send(Out::Data(bytes))
        .map_err(|_| format!("socket {id} is closed"))
}

/// end(): half-close after queued writes. destroy(): drop the socket.
#[tauri::command]
pub fn net_end<R: Runtime>(app: AppHandle<R>, id: String, destroy: bool) {
    let net = app.state::<Net>();
    let mut sockets = net.sockets.lock().unwrap();
    if destroy {
        if let Some(s) = sockets.remove(&id) {
            let _ = s.destroy.send(true);
        }
    } else if let Some(s) = sockets.get(&id) {
        let _ = s.tx.send(Out::End);
    }
}

/// `::` accepting IPv4 as well, as Node binds it; Windows and some Linux
/// hosts otherwise default to IPv6 only.
fn bind_dual_stack(port: u16) -> std::io::Result<TcpListener> {
    use socket2::{Domain, Protocol, Socket, Type};
    let socket = Socket::new(Domain::IPV6, Type::STREAM, Some(Protocol::TCP))?;
    socket.set_only_v6(false)?;
    #[cfg(unix)]
    socket.set_reuse_address(true)?;
    socket.bind(&std::net::SocketAddr::from((std::net::Ipv6Addr::UNSPECIFIED, port)).into())?;
    socket.listen(1024)?;
    socket.set_nonblocking(true)?;
    TcpListener::from_std(socket.into())
}

#[tauri::command]
pub async fn net_listen<R: Runtime>(app: AppHandle<R>, id: String, host: String, port: u16) -> Result<Value, Value> {
    // Node's listen(port, '') binds every interface.
    let host = if host.is_empty() { "::".to_string() } else { host };
    let bound = if host == "::" { bind_dual_stack(port) } else { TcpListener::bind((host.as_str(), port)).await };
    let listener = match bound {
        Ok(l) => l,
        Err(_) if host == "::" => TcpListener::bind(("0.0.0.0", port))
            .await
            .map_err(|e| err_value(&e, &format!("listen {port}")))?,
        Err(e) => return Err(err_value(&e, &format!("listen {host}:{port}"))),
    };
    let addr = listener.local_addr().map_err(|e| err_value(&e, "listen"))?;
    let server_app = app.clone();
    let server_id = id.clone();
    let task = tauri::async_runtime::spawn(async move {
        let mut n = 0u32;
        loop {
            match listener.accept().await {
                Ok((stream, peer)) => {
                    n += 1;
                    let cid = format!("{server_id}/{n}");
                    let _ = stream.set_nodelay(true);
                    // Announce the connection before its reader can emit data,
                    // so the webview has the socket when the first bytes arrive.
                    emit(&server_app, json!({
                        "id": server_id, "event": "connection", "conn": cid,
                        "remoteAddress": peer.ip().to_string(), "remotePort": peer.port(),
                    }));
                    adopt(&server_app, cid, stream);
                }
                Err(e) => {
                    emit(&server_app, json!({ "id": server_id, "event": "error", "error": err_value(&e, "accept") }));
                    break;
                }
            }
        }
    });
    app.state::<Net>().servers.lock().unwrap().insert(id, task);
    Ok(json!({
        "address": addr.ip().to_string(),
        "family": if addr.is_ipv4() { "IPv4" } else { "IPv6" },
        "port": addr.port(),
    }))
}

#[tauri::command]
pub fn net_close_server<R: Runtime>(app: AppHandle<R>, id: String) {
    if let Some(task) = app.state::<Net>().servers.lock().unwrap().remove(&id) {
        task.abort();
        emit(&app, json!({ "id": id, "event": "close" }));
    }
}

/// Shared by the net and ssh tests: a mock app that records every `ride-net`
/// and `ride-ssh` event, so the socket tasks run exactly as in the app.
#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;
    use std::time::Duration;

    /// Upper bound for an event that must arrive; a test that waits this long has failed.
    const WAIT: Duration = Duration::from_secs(20);

    pub struct Harness {
        pub app: tauri::App<MockRuntime>,
        rx: mpsc::UnboundedReceiver<(String, Value)>,
        log: Vec<(String, Value, bool)>,
    }

    impl Harness {
        pub fn new() -> Harness {
            let app = mock_app();
            app.manage(Net::default());
            let (tx, rx) = mpsc::unbounded_channel();
            for name in ["ride-net", "ride-ssh"] {
                let tx = tx.clone();
                app.listen(name, move |e| {
                    let payload: Value = serde_json::from_str(e.payload()).unwrap();
                    let _ = tx.send((name.to_string(), payload));
                });
            }
            Harness { app, rx, log: vec![] }
        }

        pub fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn drain(&mut self) {
            while let Ok((n, p)) = self.rx.try_recv() {
                self.log.push((n, p, false));
            }
        }

        /// The first not yet consumed event on `channel` for `id` that satisfies `pred`.
        pub async fn wait(&mut self, channel: &str, id: &str, pred: impl Fn(&Value) -> bool) -> Value {
            loop {
                self.drain();
                for (n, p, taken) in self.log.iter_mut() {
                    if !*taken && n == channel && p["id"] == id && pred(p) {
                        *taken = true;
                        return p.clone();
                    }
                }
                match tokio::time::timeout(WAIT, self.rx.recv()).await {
                    Ok(Some((n, p))) => self.log.push((n, p, false)),
                    _ => panic!("no {channel} event for {id}; saw {:?}", self.log),
                }
            }
        }

        pub async fn wait_event(&mut self, id: &str, event: &str) -> Value {
            self.wait("ride-net", id, |p| p["event"] == event).await
        }

        /// Data events for `id`, consumed until `n` bytes have arrived.
        pub async fn read(&mut self, id: &str, n: usize) -> Vec<u8> {
            let mut got = vec![];
            while got.len() < n {
                let p = self.wait_event(id, "data").await;
                got.extend(B64.decode(p["data"].as_str().unwrap()).unwrap());
            }
            got
        }

        /// Every `ride-net` event recorded so far for `id`, in order.
        pub fn events(&mut self, id: &str) -> Vec<String> {
            self.drain();
            self.log
                .iter()
                .filter(|(n, p, _)| n == "ride-net" && p["id"] == id)
                .map(|(_, p, _)| p["event"].as_str().unwrap().to_string())
                .collect()
        }

        pub fn write(&self, id: &str, bytes: &[u8]) -> Result<(), String> {
            net_write(self.handle(), id.to_string(), B64.encode(bytes))
        }

        pub fn open_sockets(&self) -> usize {
            self.app.state::<Net>().sockets.lock().unwrap().len()
        }
    }

    pub fn run<F: std::future::Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::*;
    use super::*;
    use std::time::Duration;
    const WAIT: Duration = Duration::from_secs(20);
    use rcgen::{
        BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair,
    };
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    struct Pem {
        cert: String,
        key: String,
        der: Vec<u8>,
    }

    fn params(sans: &[&str], cn: Option<&str>) -> CertificateParams {
        let mut p = CertificateParams::new(sans.iter().map(|s| s.to_string()).collect::<Vec<_>>()).unwrap();
        // rcgen names a certificate "rcgen self signed cert" unless told otherwise.
        p.distinguished_name = rcgen::DistinguishedName::new();
        if let Some(cn) = cn {
            p.distinguished_name.push(DnType::CommonName, cn);
        }
        p
    }

    fn self_signed(sans: &[&str], cn: Option<&str>) -> Pem {
        let key = KeyPair::generate().unwrap();
        let cert = params(sans, cn).self_signed(&key).unwrap();
        Pem { cert: cert.pem(), key: key.serialize_pem(), der: cert.der().to_vec() }
    }

    /// A CA and a leaf it signed, the leaf valid for `sans` until `leaf_expiry` when given.
    fn ca_and_leaf(sans: &[&str], leaf_cn: &str, expired: bool) -> (Pem, Pem) {
        let ca_key = KeyPair::generate().unwrap();
        let mut ca_params = params(&[], Some("Test CA"));
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let ca = ca_params.self_signed(&ca_key).unwrap();
        let issuer = Issuer::new(ca_params, &ca_key);
        let leaf_key = KeyPair::generate().unwrap();
        let mut lp = params(sans, Some(leaf_cn));
        if expired {
            lp.not_before = rcgen::date_time_ymd(2000, 1, 1);
            lp.not_after = rcgen::date_time_ymd(2001, 1, 1);
        }
        let leaf = lp.signed_by(&leaf_key, &issuer).unwrap();
        (
            Pem { cert: ca.pem(), key: ca_key.serialize_pem(), der: ca.der().to_vec() },
            Pem { cert: leaf.pem(), key: leaf_key.serialize_pem(), der: leaf.der().to_vec() },
        )
    }

    fn server_config(leaf: &Pem) -> Arc<rustls::ServerConfig> {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let key = rustls::pki_types::PrivatePkcs8KeyDer::from(
            KeyPair::from_pem(&leaf.key).unwrap().serialize_der(),
        );
        Arc::new(
            rustls::ServerConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_no_client_auth()
                .with_single_cert(vec![rustls::pki_types::CertificateDer::from(leaf.der.clone())], key.into())
                .unwrap(),
        )
    }

    /// A TLS echo server on loopback presenting `leaf`; returns its port.
    async fn tls_echo(leaf: &Pem) -> (u16, tauri::async_runtime::JoinHandle<()>) {
        let acceptor = tokio_rustls::TlsAcceptor::from(server_config(leaf));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tauri::async_runtime::spawn(async move {
            loop {
                let Ok((tcp, _)) = listener.accept().await else { return };
                let acceptor = acceptor.clone();
                tauri::async_runtime::spawn(async move {
                    let Ok(mut tls) = acceptor.accept(tcp).await else { return };
                    let mut buf = [0u8; 1024];
                    while let Ok(n) = tls.read(&mut buf).await {
                        if n == 0 || tls.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        (port, task)
    }

    fn opts(ca: &[&Pem]) -> TlsOpts {
        TlsOpts { ca: ca.iter().map(|p| p.cert.clone()).collect(), ..Default::default() }
    }

    async fn connect_tls(h: &Harness, id: &str, port: u16, tls: TlsOpts) -> Result<Value, Value> {
        net_connect_tls(h.handle(), id.into(), "127.0.0.1".into(), port, tls).await
    }

    /// A loopback listener; the first accepted connection is returned through the channel.
    async fn tcp_peer() -> (u16, tokio::sync::oneshot::Receiver<TcpStream>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let (tx, rx) = tokio::sync::oneshot::channel();
        tauri::async_runtime::spawn(async move {
            let _ = tx.send(l.accept().await.unwrap().0);
        });
        (port, rx)
    }

    async fn connect(h: &Harness, id: &str, port: u16) -> Value {
        net_connect(h.handle(), id.into(), "127.0.0.1".into(), port).await.unwrap()
    }

    #[test]
    fn node_error_codes() {
        use std::io::{Error, ErrorKind::*};
        for (kind, want) in [
            (ConnectionRefused, "ECONNREFUSED"),
            (ConnectionReset, "ECONNRESET"),
            (ConnectionAborted, "ECONNABORTED"),
            (TimedOut, "ETIMEDOUT"),
            (AddrInUse, "EADDRINUSE"),
            (AddrNotAvailable, "EADDRNOTAVAIL"),
            (BrokenPipe, "EPIPE"),
            (NotFound, "ENOTFOUND"),
            (PermissionDenied, "EACCES"),
            (InvalidData, "EIO"),
        ] {
            assert_eq!(code(&Error::from(kind)), want);
        }
        let v = err_value(&Error::from(ConnectionRefused), "connect x");
        assert_eq!(v["code"], "ECONNREFUSED");
        assert!(v["message"].as_str().unwrap().starts_with("connect x: "));
    }

    #[test]
    fn common_name_is_read_from_the_subject() {
        let with = self_signed(&["localhost"], Some("ride.example"));
        assert_eq!(common_name(&with.der).as_deref(), Some("ride.example"));
        let without = self_signed(&["localhost"], None);
        assert_eq!(common_name(&without.der), None);
        assert_eq!(common_name(b"not a certificate"), None);
        assert_eq!(common_name(&[]), None);
    }

    #[test]
    fn tls_config_reads_pem_options() {
        let c = self_signed(&["localhost"], Some("c"));
        // No CA given: the system roots are used and nothing is pinned.
        assert!(tls_config(&TlsOpts::default()).is_ok());
        // A client certificate needs its key.
        assert!(tls_config(&TlsOpts { cert: Some(c.cert.clone()), key: Some(c.key.clone()), ..Default::default() }).is_ok());
        assert!(tls_config(&TlsOpts { cert: Some(c.cert.clone()), ..Default::default() }).is_ok());
        let bad_key = tls_config(&TlsOpts { cert: Some(c.cert.clone()), key: Some("junk".into()), ..Default::default() });
        assert_eq!(bad_key.err().unwrap()["code"], "ERR_TLS");
        let other = self_signed(&["localhost"], Some("o"));
        let mismatched = tls_config(&TlsOpts { cert: Some(c.cert), key: Some(other.key), ..Default::default() });
        assert_eq!(mismatched.err().unwrap()["code"], "ERR_TLS");
        let bad_cert = tls_config(&TlsOpts { cert: Some("junk".into()), key: Some(c.key), ..Default::default() });
        assert_eq!(bad_cert.err().unwrap()["code"], "ERR_TLS");
    }

    #[test]
    fn pinned_self_signed_certificate_is_accepted_and_reports_its_cn() {
        run(async {
            let mut h = Harness::new();
            // The certificate names a different host than the one dialled.
            let cert = self_signed(&["other.example"], Some("ride.example"));
            let (port, _srv) = tls_echo(&cert).await;
            let r = connect_tls(&h, "t", port, opts(&[&cert])).await.unwrap();
            assert_eq!(r["peerCertificate"]["subject"]["CN"], "ride.example");
            assert_eq!(r["remoteAddress"], "127.0.0.1");
            assert_eq!(r["remotePort"], port);
            h.write("t", b"ping").unwrap();
            assert_eq!(h.read("t", 4).await, b"ping");
        });
    }

    #[test]
    fn certificate_without_cn_reports_null() {
        run(async {
            let h = Harness::new();
            let cert = self_signed(&["localhost"], None);
            let (port, _srv) = tls_echo(&cert).await;
            let r = connect_tls(&h, "t", port, opts(&[&cert])).await.unwrap();
            assert!(r["peerCertificate"]["subject"]["CN"].is_null());
        });
    }

    #[test]
    fn unpinned_self_signed_certificate_is_rejected() {
        run(async {
            let h = Harness::new();
            let served = self_signed(&["127.0.0.1"], Some("served"));
            let pinned = self_signed(&["127.0.0.1"], Some("pinned"));
            let (port, _srv) = tls_echo(&served).await;
            let e = connect_tls(&h, "t", port, opts(&[&pinned])).await.unwrap_err();
            assert_eq!(e["code"], "ERR_TLS");
            assert!(e["message"].as_str().unwrap().contains("TLS handshake"), "{e}");
            assert_eq!(h.open_sockets(), 0);
        });
    }

    #[test]
    fn default_roots_reject_a_self_signed_certificate() {
        run(async {
            let h = Harness::new();
            let cert = self_signed(&["127.0.0.1"], Some("x"));
            let (port, _srv) = tls_echo(&cert).await;
            let e = connect_tls(&h, "t", port, TlsOpts::default()).await.unwrap_err();
            assert_eq!(e["code"], "ERR_TLS");
        });
    }

    #[test]
    fn any_pinned_certificate_is_accepted() {
        run(async {
            let h = Harness::new();
            let a = self_signed(&["127.0.0.1"], Some("a"));
            let b = self_signed(&["127.0.0.1"], Some("b"));
            let (port, _srv) = tls_echo(&b).await;
            let r = connect_tls(&h, "t", port, opts(&[&a, &b])).await.unwrap();
            assert_eq!(r["peerCertificate"]["subject"]["CN"], "b");
        });
    }

    #[test]
    fn ca_signed_certificate_is_accepted_whatever_its_name() {
        run(async {
            let h = Harness::new();
            let (ca, leaf) = ca_and_leaf(&["other.example"], "leaf", false);
            let (port, _srv) = tls_echo(&leaf).await;
            let r = connect_tls(&h, "t", port, opts(&[&ca])).await.unwrap();
            assert_eq!(r["peerCertificate"]["subject"]["CN"], "leaf");
        });
    }

    /// What the verifier for `ca` as roots says of `leaf` presented for `host`.
    fn verdict(ca: &Pem, leaf: &Pem, host: &str, names: bool) -> Result<(), rustls::Error> {
        use rustls::client::danger::ServerCertVerifier;
        use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
        let mut roots = rustls::RootCertStore::empty();
        roots.add(CertificateDer::from(ca.der.clone())).unwrap();
        let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
        let v = chain_verifier(roots, vec![], names, provider).unwrap();
        let name = ServerName::try_from(host.to_string()).unwrap();
        v.verify_server_cert(&CertificateDer::from(leaf.der.clone()), &[], &name, &[], UnixTime::now()).map(|_| ())
    }

    #[test]
    fn with_the_system_roots_a_certificate_must_be_valid_for_the_host() {
        let (ca, leaf) = ca_and_leaf(&["server.example", "10.0.0.7"], "leaf", false);
        // `names` is what tls_config sets when no CA certificates are given.
        assert!(verdict(&ca, &leaf, "server.example", true).is_ok());
        assert!(verdict(&ca, &leaf, "10.0.0.7", true).is_ok());
        for host in ["other.example", "10.0.0.8"] {
            let e = verdict(&ca, &leaf, host, true).unwrap_err();
            assert!(format!("{e:?}").contains("NotValidForName"), "{host}: {e:?}");
        }
        // With CA certificates the connection gave, the name is Ride's own check.
        assert!(verdict(&ca, &leaf, "other.example", false).is_ok());
    }

    #[test]
    fn ca_signed_certificate_from_another_ca_is_rejected() {
        run(async {
            let h = Harness::new();
            let (_, leaf) = ca_and_leaf(&["127.0.0.1"], "leaf", false);
            let (other_ca, _) = ca_and_leaf(&["127.0.0.1"], "x", false);
            let (port, _srv) = tls_echo(&leaf).await;
            let e = connect_tls(&h, "t", port, opts(&[&other_ca])).await.unwrap_err();
            assert_eq!(e["code"], "ERR_TLS");
        });
    }

    #[test]
    fn expired_ca_signed_certificate_is_rejected() {
        run(async {
            let h = Harness::new();
            let (ca, leaf) = ca_and_leaf(&["127.0.0.1"], "leaf", true);
            let (port, _srv) = tls_echo(&leaf).await;
            let e = connect_tls(&h, "t", port, opts(&[&ca])).await.unwrap_err();
            assert_eq!(e["code"], "ERR_TLS");
            assert!(e["message"].as_str().unwrap().to_lowercase().contains("expired"), "{e}");
        });
    }

    #[test]
    fn expired_certificate_that_is_pinned_is_accepted() {
        // A pinned certificate is accepted whatever the chain check says, as
        // OpenSSL accepts a listed self-signed certificate.
        run(async {
            let h = Harness::new();
            let key = KeyPair::generate().unwrap();
            let mut p = params(&["127.0.0.1"], Some("old"));
            p.not_before = rcgen::date_time_ymd(2000, 1, 1);
            p.not_after = rcgen::date_time_ymd(2001, 1, 1);
            let c = p.self_signed(&key).unwrap();
            let cert = Pem { cert: c.pem(), key: key.serialize_pem(), der: c.der().to_vec() };
            let (port, _srv) = tls_echo(&cert).await;
            let r = connect_tls(&h, "t", port, opts(&[&cert])).await.unwrap();
            assert_eq!(r["peerCertificate"]["subject"]["CN"], "old");
        });
    }

    #[test]
    fn malformed_ca_pem_pins_nothing() {
        run(async {
            let h = Harness::new();
            let cert = self_signed(&["127.0.0.1"], Some("x"));
            let (port, _srv) = tls_echo(&cert).await;
            let o = TlsOpts { ca: vec!["-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----".into()], ..Default::default() };
            let e = connect_tls(&h, "t", port, o).await.unwrap_err();
            assert_eq!(e["code"], "ERR_TLS");
        });
    }

    #[test]
    fn tls_connect_to_a_closed_port_reports_econnrefused() {
        run(async {
            let h = Harness::new();
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = l.local_addr().unwrap().port();
            drop(l);
            let e = connect_tls(&h, "t", port, TlsOpts::default()).await.unwrap_err();
            assert_eq!(e["code"], "ECONNREFUSED");
        });
    }

    #[test]
    fn tls_connect_to_a_plain_tcp_server_fails_the_handshake() {
        run(async {
            let h = Harness::new();
            let (port, peer) = tcp_peer().await;
            let c = self_signed(&["127.0.0.1"], Some("x"));
            let attempt = connect_tls(&h, "t", port, opts(&[&c]));
            let serve = async move {
                let mut s = peer.await.unwrap();
                s.write_all(b"this is not TLS at all\r\n").await.unwrap();
                let _ = s.shutdown().await;
            };
            let (r, _) = tokio::join!(attempt, serve);
            assert_eq!(r.unwrap_err()["code"], "ERR_TLS");
        });
    }

    #[test]
    fn tcp_connect_reports_addresses_and_moves_data_both_ways() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            let r = connect(&h, "c", port).await;
            assert_eq!(r["remoteAddress"], "127.0.0.1");
            assert_eq!(r["remotePort"], port);
            assert_eq!(r["localAddress"], "127.0.0.1");
            let mut s = peer.await.unwrap();

            h.write("c", b"hello ").unwrap();
            h.write("c", b"world").unwrap();
            let mut got = vec![0u8; 11];
            s.read_exact(&mut got).await.unwrap();
            assert_eq!(got, b"hello world");

            s.write_all(&[0, 1, 2, 255]).await.unwrap();
            assert_eq!(h.read("c", 4).await, [0, 1, 2, 255]);
        });
    }

    #[test]
    fn connect_to_a_closed_port_reports_econnrefused() {
        run(async {
            let h = Harness::new();
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = l.local_addr().unwrap().port();
            drop(l);
            let e = net_connect(h.handle(), "c".into(), "127.0.0.1".into(), port).await.unwrap_err();
            assert_eq!(e["code"], "ECONNREFUSED");
            assert_eq!(h.open_sockets(), 0);
        });
    }

    #[test]
    fn empty_host_means_localhost() {
        run(async {
            let h = Harness::new();
            let l = TcpListener::bind("localhost:0").await.unwrap();
            let port = l.local_addr().unwrap().port();
            let accept = tauri::async_runtime::spawn(async move { l.accept().await.is_ok() });
            net_connect(h.handle(), "c".into(), String::new(), port).await.unwrap();
            assert!(accept.await.unwrap());
        });
    }

    #[test]
    fn peer_close_delivers_end_then_close_once_and_frees_the_socket() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            s.write_all(b"bye").await.unwrap();
            drop(s);
            assert_eq!(h.read("c", 3).await, b"bye");
            h.wait_event("c", "end").await;
            h.wait_event("c", "close").await;
            assert_eq!(h.events("c"), ["data", "end", "close"]);
            assert_eq!(h.open_sockets(), 0);
            let e = h.write("c", b"late").unwrap_err();
            assert!(e.contains("closed"), "{e}");
        });
    }

    #[test]
    fn end_flushes_queued_writes_then_half_closes() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            h.write("c", b"last words").unwrap();
            net_end(h.handle(), "c".into(), false);
            let mut all = vec![];
            s.read_to_end(&mut all).await.unwrap();
            assert_eq!(all, b"last words");
            // The read side stays open after a half-close.
            s.write_all(b"reply").await.unwrap();
            assert_eq!(h.read("c", 5).await, b"reply");
            drop(s);
            h.wait_event("c", "close").await;
            assert_eq!(h.events("c").iter().filter(|e| *e == "close").count(), 1);
        });
    }

    #[test]
    fn write_after_end_is_refused_once_the_socket_is_gone() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            net_end(h.handle(), "c".into(), false);
            let mut all = vec![];
            s.read_to_end(&mut all).await.unwrap();
            drop(s);
            h.wait_event("c", "close").await;
            assert!(h.write("c", b"x").is_err());
        });
    }

    #[test]
    fn destroy_closes_the_connection_and_emits_close() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            net_end(h.handle(), "c".into(), true);
            assert!(h.write("c", b"x").is_err());
            let mut all = vec![];
            s.read_to_end(&mut all).await.unwrap();
            h.wait_event("c", "close").await;
            assert_eq!(h.events("c").iter().filter(|e| *e == "close").count(), 1);
        });
    }

    #[test]
    fn destroy_after_end_closes_while_the_peer_stays_open() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            net_end(h.handle(), "c".into(), false);
            let mut all = vec![];
            s.read_to_end(&mut all).await.unwrap();
            // The peer has not closed its side; only destroy() can end the socket.
            net_end(h.handle(), "c".into(), true);
            h.wait_event("c", "close").await;
            assert_eq!(h.events("c"), ["close"]);
            assert_eq!(h.open_sockets(), 0);
        });
    }

    #[test]
    fn destroy_does_not_flush_queued_writes() {
        run(async {
            let mut h = Harness::new();
            let (port, peer) = tcp_peer().await;
            connect(&h, "c", port).await;
            let mut s = peer.await.unwrap();
            // The peer reads nothing, so the writer blocks once the socket
            // buffers fill; the queued tail must never be delivered.
            let chunk = vec![7u8; 1 << 20];
            for _ in 0..64 {
                h.write("c", &chunk).unwrap();
            }
            net_end(h.handle(), "c".into(), true);
            h.wait_event("c", "close").await;
            let mut got = 0usize;
            let mut buf = vec![0u8; 1 << 16];
            loop {
                match s.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => got += n,
                }
            }
            assert!(got < 64 << 20, "queued writes were flushed ({got} bytes)");
        });
    }

    #[test]
    fn write_to_an_unknown_socket_or_with_bad_base64_fails() {
        let h = Harness::new();
        assert!(net_write(h.handle(), "nope".into(), String::new()).unwrap_err().contains("closed"));
        assert!(net_write(h.handle(), "nope".into(), "***".into()).is_err());
    }

    #[test]
    fn server_announces_each_connection_before_its_data() {
        run(async {
            let mut h = Harness::new();
            let r = net_listen(h.handle(), "srv".into(), "127.0.0.1".into(), 0).await.unwrap();
            assert_eq!(r["address"], "127.0.0.1");
            assert_eq!(r["family"], "IPv4");
            let port = r["port"].as_u64().unwrap() as u16;
            assert_ne!(port, 0);

            let mut a = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            let ev = h.wait("ride-net", "srv", |p| p["event"] == "connection").await;
            assert_eq!(ev["conn"], "srv/1");
            assert_eq!(ev["remoteAddress"], "127.0.0.1");
            assert_eq!(ev["remotePort"], a.local_addr().unwrap().port());
            a.write_all(b"one").await.unwrap();
            assert_eq!(h.read("srv/1", 3).await, b"one");

            let mut b = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            let ev = h.wait("ride-net", "srv", |p| p["event"] == "connection").await;
            assert_eq!(ev["conn"], "srv/2");
            b.write_all(b"two").await.unwrap();
            assert_eq!(h.read("srv/2", 3).await, b"two");

            h.write("srv/1", b"to-a").unwrap();
            let mut got = [0u8; 4];
            a.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"to-a");

            // Closing one accepted connection leaves the other and the server.
            drop(a);
            h.wait_event("srv/1", "close").await;
            h.write("srv/2", b"to-b").unwrap();
            b.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"to-b");
            assert_eq!(h.events("srv/1"), ["data", "end", "close"]);

            // The connection event precedes that socket's first data event.
            let log = h.events("srv");
            assert_eq!(log, ["connection", "connection"]);
        });
    }

    #[test]
    fn closing_a_server_stops_accepting_and_emits_close_once() {
        run(async {
            let mut h = Harness::new();
            let r = net_listen(h.handle(), "srv".into(), "127.0.0.1".into(), 0).await.unwrap();
            let port = r["port"].as_u64().unwrap() as u16;
            let mut c = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            h.wait("ride-net", "srv", |p| p["event"] == "connection").await;

            net_close_server(h.handle(), "srv".into());
            net_close_server(h.handle(), "srv".into());
            h.wait_event("srv", "close").await;
            // The aborted accept task released the port, so it can be bound again.
            let rebind = async {
                loop {
                    match TcpListener::bind(("127.0.0.1", port)).await {
                        Ok(l) => break l,
                        Err(_) => tokio::task::yield_now().await,
                    }
                }
            };
            drop(tokio::time::timeout(WAIT, rebind).await.expect("port was not released"));
            assert_eq!(h.events("srv"), ["connection", "close"]);

            // A connection accepted earlier keeps working.
            h.write("srv/1", b"still").unwrap();
            let mut got = [0u8; 5];
            c.read_exact(&mut got).await.unwrap();
            assert_eq!(&got, b"still");
        });
    }

    #[test]
    fn listening_on_a_taken_port_reports_eaddrinuse() {
        run(async {
            let h = Harness::new();
            let r = net_listen(h.handle(), "a".into(), "127.0.0.1".into(), 0).await.unwrap();
            let port = r["port"].as_u64().unwrap() as u16;
            let e = net_listen(h.handle(), "b".into(), "127.0.0.1".into(), port).await.unwrap_err();
            assert_eq!(e["code"], "EADDRINUSE");
        });
    }

    #[test]
    fn empty_listen_host_binds_every_interface() {
        run(async {
            let h = Harness::new();
            let r = net_listen(h.handle(), "all".into(), String::new(), 0).await.unwrap();
            let port = r["port"].as_u64().unwrap() as u16;
            // IPv6 may be unavailable; the listener then falls back to IPv4.
            let address = r["address"].as_str().unwrap();
            assert!(matches!(address, "::" | "0.0.0.0"), "{r}");
            TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            if address == "::" && std::net::TcpListener::bind("[::1]:0").is_ok() {
                TcpStream::connect(("::1", port)).await.unwrap();
            }
        });
    }
}
