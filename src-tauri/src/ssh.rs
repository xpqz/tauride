//! SSH behind the shim's `ssh2` module (russh, ring): connecting through a
//! direct-tcpip tunnel, starting a remote interpreter that connects back
//! through a remote port forward, and running commands. Tunnelled channels
//! become ordinary sockets (net::adopt), so RIDE's protocol code reads them
//! like TCP; an exec channel's output arrives as `ride-net` data and its exit
//! as `close` with the exit code or signal, as ssh2 reports them.
//!
//! A server's key is checked against the user's `~/.ssh/known_hosts`, the
//! file OpenSSH keeps. A host with another key on record is refused. A host
//! with none is shown to the user with the key's fingerprint, and recorded
//! there when they accept it.

use crate::net::{adopt, cancelled, emit, register, Net, Out};
use russh::client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Runtime};

pub struct Ssh<R: Runtime> {
    /// Ids whose connection is being made. `ssh_end` takes an id out, and a
    /// connection whose id is gone stops: it accepts no key, sends no
    /// credentials and keeps no client. Locked before `clients`.
    connecting: Mutex<HashSet<String>>,
    clients: Mutex<HashMap<String, Arc<client::Handle<Handler<R>>>>>,
}

impl<R: Runtime> Default for Ssh<R> {
    fn default() -> Self {
        Ssh { connecting: Mutex::new(HashSet::new()), clients: Mutex::new(HashMap::new()) }
    }
}

/// How the user is asked about a key no record names.
enum Ask {
    /// A native box on the window with this id.
    Dialog(u32),
    /// The answer, and a count of the times it was asked for.
    #[cfg(test)]
    Answer(bool, Arc<AtomicU32>),
    /// Ends the connection, as the connecting box's Cancel does, then accepts.
    #[cfg(test)]
    EndThenAccept,
}

/// Where host keys are recorded and how an unknown one is asked about.
pub struct HostKeys {
    path: std::path::PathBuf,
    ask: Ask,
}

pub struct Handler<R: Runtime> {
    app: AppHandle<R>,
    id: String,
    forwarded: Arc<AtomicU32>,
    host: String,
    port: u16,
    host_keys: HostKeys,
    /// Why the server's key was refused, for the connection's error.
    refused: Arc<Mutex<Option<String>>>,
}

impl<R: Runtime> Handler<R> {
    async fn accepts_unknown(&self, algorithm: &str, fingerprint: &str) -> bool {
        match &self.host_keys.ask {
            Ask::Dialog(window) => {
                let options = json!({
                    "type": "warning",
                    "title": "Unknown SSH host",
                    "message": format!("The identity of {} is not known.", self.host),
                    "detail": format!(
                        "Its {algorithm} key has the fingerprint\n{fingerprint}\n\nConnecting records the key in {}; \
                         later connections are refused if it changes.",
                        self.host_keys.path.display()
                    ),
                    "buttons": ["Connect", "Cancel"],
                    "cancelId": 1,
                    "window": window,
                });
                let answer = crate::native_services::native_message(self.app.clone(), options).await;
                answer.is_ok_and(|a| a["response"] == 0)
            }
            #[cfg(test)]
            Ask::EndThenAccept => {
                ssh_end(self.app.clone(), self.id.clone()).await;
                true
            }
            #[cfg(test)]
            Ask::Answer(answer, asked) => {
                asked.fetch_add(1, Ordering::Relaxed);
                *answer
            }
        }
    }

    fn connecting(&self) -> bool {
        self.app.state::<Ssh<R>>().connecting.lock().unwrap().contains(&self.id)
    }

    fn refuse(&self, reason: String) -> Result<bool, russh::Error> {
        *self.refused.lock().unwrap() = Some(reason);
        Ok(false)
    }
}

impl<R: Runtime> client::Handler for Handler<R> {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        use russh::keys::{HashAlg, PublicKey, PublicKeyOrCertificate};
        let key = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(c) => PublicKey::new(c.public_key().clone(), ""),
        };
        let (host, port, path) = (self.host.clone(), self.port, self.host_keys.path.clone());
        let recorded = match recorded_keys(&host, port, &path) {
            Ok(recorded) => recorded,
            Err(e) => return self.refuse(e),
        };
        if recorded.iter().any(|k| k.key_data() == key.key_data()) {
            return Ok(true);
        }
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let algorithm = key.algorithm();
        // A key of another type counts as a change too: the server chooses the type it offers.
        if !recorded.is_empty() {
            return self.refuse(format!(
                "The host key of {host} has changed: its {algorithm} key {fingerprint} is not the one recorded in {}. \
                 The connection may be intercepted, or the server has a new key; remove the host's entry there to accept it.",
                path.display()
            ));
        }
        let accepted = self.accepts_unknown(algorithm.as_str(), &fingerprint).await;
        if !self.connecting() {
            return self.refuse(format!("The connection to {host} was cancelled."));
        }
        if !accepted {
            return self.refuse(format!("The host key of {host} ({algorithm} {fingerprint}) was not accepted."));
        }
        if let Err(e) = record_key(&host, port, &key, &path) {
            eprintln!("tauride: cannot record the host key of {host} in {}: {e}", path.display());
        }
        Ok(true)
    }

    /// A connection to a remote forward (forwardIn): announced as ssh2's
    /// 'tcp connection' before its first bytes, then read as a socket.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        connected_address: &str,
        connected_port: u32,
        originator_address: &str,
        originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        let n = self.forwarded.fetch_add(1, Ordering::Relaxed) + 1;
        let conn = format!("{}/fwd{n}", self.id);
        let _ = tauri::Emitter::emit(&self.app, "ride-ssh", json!({
            "id": self.id, "event": "tcp connection", "conn": conn,
            "info": {
                "destIP": connected_address, "destPort": connected_port,
                "srcIP": originator_address, "srcPort": originator_port,
            },
        }));
        adopt(&self.app, conn, channel.into_stream());
        Ok(())
    }
}

fn ssh_err(message: impl std::fmt::Display) -> Value {
    json!({ "code": "ERR_SSH", "message": message.to_string() })
}

fn handle<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Arc<client::Handle<Handler<R>>>, Value> {
    app.state::<Ssh<R>>()
        .clients
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .ok_or_else(|| ssh_err(format!("ssh client {id} is not connected")))
}

/// The user's `known_hosts`, given their home directory. Without one there is
/// no such file: a relative path would name one in the working directory.
fn known_hosts_file(home: Option<std::ffi::OsString>) -> Result<std::path::PathBuf, Value> {
    match home.filter(|h| !h.is_empty()) {
        Some(home) => Ok(std::path::Path::new(&home).join(".ssh").join("known_hosts")),
        None => Err(ssh_err("ssh: the home directory is not known, so host keys cannot be checked")),
    }
}

/// The keys `path` records for the host. Host names compare without regard
/// to case, and OpenSSH records them in lower case.
fn recorded_keys(host: &str, port: u16, path: &std::path::Path) -> Result<Vec<russh::keys::PublicKey>, String> {
    let unreadable = |e: &dyn std::fmt::Display| format!("ssh {host}: cannot read {}: {e}", path.display());
    // russh reads a file it cannot open as one with no records.
    match std::fs::File::open(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(unreadable(&e)),
        _ => {}
    }
    russh::keys::known_hosts::known_host_keys_path(&host.to_lowercase(), port, path)
        .map(|keys| keys.into_iter().map(|(_, key)| key).collect())
        .map_err(|e| unreadable(&e))
}

/// Appends the host's key to `path`. A directory made for it is the user's alone.
fn record_key(host: &str, port: u16, key: &russh::keys::PublicKey, path: &std::path::Path) -> Result<(), String> {
    if let Some(dir) = path.parent().filter(|d| !d.exists()) {
        let mut builder = std::fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(dir).map_err(|e| e.to_string())?;
    }
    russh::keys::known_hosts::learn_known_hosts_path(&host.to_lowercase(), port, key, path).map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ssh_connect<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::WebviewWindow<R>,
    id: String,
    host: String,
    port: u16,
    username: String,
    password: Option<String>,
    private_key: Option<String>,
    passphrase: Option<String>,
    try_keyboard: bool,
) -> Result<(), Value> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let host_keys = HostKeys {
        path: known_hosts_file(home)?,
        ask: Ask::Dialog(crate::win::id_of(window.label())),
    };
    connect_with(app, id, host, port, username, password, private_key, passphrase, try_keyboard, host_keys).await
}

#[allow(clippy::too_many_arguments)]
async fn connect_with<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    host: String,
    port: u16,
    username: String,
    password: Option<String>,
    private_key: Option<String>,
    passphrase: Option<String>,
    try_keyboard: bool,
    host_keys: HostKeys,
) -> Result<(), Value> {
    let mut config = client::Config::default();
    // A server offers the first key type the client lists that it has, so the
    // types on record for this host go first; otherwise a host recorded under
    // one type would present another and look changed.
    let recorded = recorded_keys(&host, port, &host_keys.path).map_err(ssh_err)?;
    let on_record = |a: &russh::keys::Algorithm| {
        recorded.iter().any(|k| match (a, k.algorithm()) {
            (russh::keys::Algorithm::Rsa { .. }, russh::keys::Algorithm::Rsa { .. }) => true,
            (a, recorded) => *a == recorded,
        })
    };
    let (first, rest): (Vec<_>, Vec<_>) = config.preferred.key.iter().cloned().partition(on_record);
    config.preferred.key = first.into_iter().chain(rest).collect();
    let config = Arc::new(config);
    let refused = Arc::new(Mutex::new(None));
    let cancelled = || ssh_err(format!("The connection to {host} was cancelled."));
    app.state::<Ssh<R>>().connecting.lock().unwrap().insert(id.clone());
    // The id stops being a connection in the making however this returns.
    struct Connecting<R: Runtime>(AppHandle<R>, String);
    impl<R: Runtime> Drop for Connecting<R> {
        fn drop(&mut self) {
            self.0.state::<Ssh<R>>().connecting.lock().unwrap().remove(&self.1);
        }
    }
    let _connecting = Connecting(app.clone(), id.clone());
    let handler = Handler {
        app: app.clone(),
        id: id.clone(),
        forwarded: Arc::new(AtomicU32::new(0)),
        host: host.clone(),
        port,
        host_keys,
        refused: refused.clone(),
    };
    let mut h = client::connect(config, (host.as_str(), port), handler).await.map_err(|e| {
        let refused: Option<String> = refused.lock().unwrap().take();
        ssh_err(refused.unwrap_or_else(|| format!("ssh {host}:{port}: {e}")))
    })?;

    let ok = if let Some(pem) = private_key.filter(|k| !k.is_empty()) {
        let key = russh::keys::decode_secret_key(&pem, passphrase.as_deref().filter(|p| !p.is_empty()))
            .map_err(|e| match e {
                russh::keys::Error::KeyIsEncrypted => ssh_err("Encrypted private key detected, but no passphrase given"),
                e => ssh_err(format!("private key: {e}")),
            })?;
        let hash = h.best_supported_rsa_hash().await.map_err(ssh_err)?.flatten();
        let key = russh::keys::PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        h.authenticate_publickey(&username, key).await.map_err(ssh_err)?.success()
    } else {
        let pass = password.unwrap_or_default();
        let mut ok = h.authenticate_password(&username, &pass).await.map_err(ssh_err)?.success();
        if !ok && try_keyboard {
            // ssh2's tryKeyboard, answered with the password as RIDE does.
            let mut r = h.authenticate_keyboard_interactive_start(&username, None).await.map_err(ssh_err)?;
            loop {
                match r {
                    client::KeyboardInteractiveAuthResponse::Success => { ok = true; break; }
                    client::KeyboardInteractiveAuthResponse::Failure { .. } => break,
                    client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        let answers = prompts.iter().map(|_| pass.clone()).collect();
                        r = h.authenticate_keyboard_interactive_respond(answers).await.map_err(ssh_err)?;
                    }
                }
            }
        }
        ok
    };
    if !ok {
        return Err(ssh_err("All configured authentication methods failed"));
    }
    let h = Arc::new(h);
    let kept = {
        let state = app.state::<Ssh<R>>();
        let mut connecting = state.connecting.lock().unwrap();
        let kept = connecting.remove(&id);
        if kept {
            state.clients.lock().unwrap().insert(id, h.clone());
        }
        kept
    };
    if !kept {
        let _ = h.disconnect(russh::Disconnect::ByApplication, "", "en").await;
        return Err(cancelled());
    }
    Ok(())
}

/// exec(cmd, {pty}): output as data, exit as close(code, signal); writes and
/// end() go through the socket channel registered under `chan`.
#[tauri::command]
pub async fn ssh_exec<R: Runtime>(app: AppHandle<R>, id: String, chan: String, cmd: String, pty: bool, term: String) -> Result<(), Value> {
    let h = handle(&app, &id)?;
    let channel = h.channel_open_session().await.map_err(ssh_err)?;
    if pty {
        channel.request_pty(false, &term, 80, 24, 0, 0, &[]).await.map_err(ssh_err)?;
    }
    channel.exec(true, cmd).await.map_err(ssh_err)?;
    let (mut rd, wr) = channel.split();

    let (mut rx, mut destroyed) = register(&app, &chan);
    let mut write_destroyed = destroyed.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let m = tokio::select! {
                m = rx.recv() => m,
                _ = cancelled(&mut write_destroyed) => {
                    let _ = wr.close().await;
                    break;
                }
            };
            match m {
                Some(Out::Data(d)) => {
                    let sent = tokio::select! {
                        r = wr.data_bytes(d) => r.is_ok(),
                        _ = cancelled(&mut write_destroyed) => {
                            let _ = wr.close().await;
                            false
                        }
                    };
                    if !sent {
                        break;
                    }
                }
                Some(Out::End) => {
                    let _ = wr.eof().await;
                    break;
                }
                None => break,
            }
        }
    });

    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let (mut code, mut signal) = (Value::Null, Value::Null);
        loop {
            // A destroyed channel stops reading without waiting for the
            // server to acknowledge the close.
            let m = tokio::select! {
                m = rd.wait() => m,
                _ = cancelled(&mut destroyed) => None,
            };
            let Some(m) = m else { break };
            match m {
                russh::ChannelMsg::Data { data } | russh::ChannelMsg::ExtendedData { data, .. } => {
                    emit(&app2, json!({ "id": chan, "event": "data", "data": crate::net::B64_encode(&data) }));
                }
                russh::ChannelMsg::Eof => emit(&app2, json!({ "id": chan, "event": "end" })),
                russh::ChannelMsg::ExitStatus { exit_status } => code = json!(exit_status),
                russh::ChannelMsg::ExitSignal { signal_name, .. } => signal = json!(format!("SIG{signal_name:?}").to_uppercase()),
                russh::ChannelMsg::Close => break,
                _ => {}
            }
        }
        app2.state::<Net>().sockets.lock().unwrap().remove(&chan);
        emit(&app2, json!({ "id": chan, "event": "close", "code": code, "signal": signal }));
    });
    Ok(())
}

/// forwardOut: a direct-tcpip channel to dst, read as a socket.
#[tauri::command]
pub async fn ssh_forward_out<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    chan: String,
    dst_host: String,
    dst_port: u32,
    src_host: String,
    src_port: u32,
) -> Result<(), Value> {
    let h = handle(&app, &id)?;
    let channel = h
        .channel_open_direct_tcpip(dst_host, dst_port, src_host, src_port)
        .await
        .map_err(ssh_err)?;
    adopt(&app, chan, channel.into_stream());
    Ok(())
}

/// forwardIn: the remote port the server listens on (it picks one for 0).
#[tauri::command]
pub async fn ssh_forward_in<R: Runtime>(app: AppHandle<R>, id: String, bind_addr: String, bind_port: u32) -> Result<u32, Value> {
    let h = handle(&app, &id)?;
    let port = h.tcpip_forward(bind_addr, bind_port).await.map_err(ssh_err)?;
    Ok(if port == 0 { bind_port } else { port })
}

#[tauri::command]
pub async fn ssh_end<R: Runtime>(app: AppHandle<R>, id: String) {
    let h = {
        let state = app.state::<Ssh<R>>();
        state.connecting.lock().unwrap().remove(&id);
        let h = state.clients.lock().unwrap().remove(&id);
        h
    };
    if let Some(h) = h {
        let _ = h.disconnect(russh::Disconnect::ByApplication, "", "en").await;
    }
    let _ = tauri::Emitter::emit(&app, "ride-ssh", json!({ "id": id, "event": "close" }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::test_support::{run, Harness};
    use crate::net::{net_end, net_write};
    use russh::keys::{Algorithm, PrivateKey, PublicKey};
    use russh::server::{self, Auth, Msg, Session};
    use russh::{Channel, ChannelId};
    use std::borrow::Cow;
    use tauri::test::MockRuntime;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    #[derive(Clone, Default)]
    struct Rules {
        password: Option<String>,
        key: Option<PublicKey>,
        /// Keyboard-interactive accepts when every answer equals this.
        kbd: Option<String>,
        allow_forward: bool,
        /// Attempts in the order the server saw them: "password", "publickey", "kbd:<answers>".
        log: Arc<Mutex<Vec<String>>>,
        ptys: Arc<Mutex<Vec<String>>>,
    }

    impl Rules {
        fn attempts(&self) -> Vec<String> {
            self.log.lock().unwrap().clone()
        }
    }

    impl server::Server for Rules {
        type Handler = Rules;
        fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Rules {
            self.clone()
        }
    }

    impl server::Handler for Rules {
        type Error = russh::Error;

        async fn auth_password(&mut self, _user: &str, password: &str) -> Result<Auth, Self::Error> {
            self.log.lock().unwrap().push("password".into());
            Ok(if self.password.as_deref() == Some(password) { Auth::Accept } else { Auth::reject() })
        }

        async fn auth_publickey(&mut self, _user: &str, key: &PublicKey) -> Result<Auth, Self::Error> {
            self.log.lock().unwrap().push("publickey".into());
            Ok(if self.key.as_ref() == Some(key) { Auth::Accept } else { Auth::reject() })
        }

        async fn auth_keyboard_interactive<'a>(
            &'a mut self,
            _user: &str,
            _submethods: &str,
            response: Option<server::Response<'a>>,
        ) -> Result<Auth, Self::Error> {
            let Some(want) = self.kbd.clone() else { return Ok(Auth::reject()) };
            match response {
                None => Ok(Auth::Partial {
                    name: "".into(),
                    instructions: "".into(),
                    prompts: Cow::Owned(vec![("First: ".into(), false), ("Second: ".into(), false)]),
                }),
                Some(r) => {
                    let answers: Vec<String> = r.map(|b| String::from_utf8_lossy(&b).into_owned()).collect();
                    self.log.lock().unwrap().push(format!("kbd:{}", answers.join(",")));
                    let ok = answers.len() == 2 && answers.iter().all(|a| *a == want);
                    Ok(if ok { Auth::Accept } else { Auth::reject() })
                }
            }
        }

        async fn channel_open_session(
            &mut self,
            _channel: Channel<Msg>,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }

        async fn pty_request(
            &mut self,
            _channel: ChannelId,
            term: &str,
            _: u32,
            _: u32,
            _: u32,
            _: u32,
            _: &[(russh::Pty, u32)],
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            self.ptys.lock().unwrap().push(term.to_string());
            Ok(())
        }

        async fn exec_request(&mut self, channel: ChannelId, cmd: &[u8], session: &mut Session) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            match String::from_utf8_lossy(cmd).as_ref() {
                "status 7" => {
                    session.data(channel, b"out\n".to_vec())?;
                    session.extended_data(channel, 1, b"err\n".to_vec())?;
                    session.exit_status_request(channel, 7)?;
                    session.eof(channel)?;
                    session.close(channel)?;
                }
                "signal" => {
                    session.exit_signal_request(channel, russh::Sig::TERM, false, "", "")?;
                    session.close(channel)?;
                }
                // "cat" echoes until the client sends EOF.
                _ => {}
            }
            Ok(())
        }

        async fn data(&mut self, channel: ChannelId, data: &[u8], session: &mut Session) -> Result<(), Self::Error> {
            session.data(channel, data.to_vec())
        }

        async fn channel_eof(&mut self, channel: ChannelId, session: &mut Session) -> Result<(), Self::Error> {
            session.exit_status_request(channel, 0)?;
            session.close(channel)
        }

        async fn channel_open_direct_tcpip(
            &mut self,
            channel: Channel<Msg>,
            host: &str,
            port: u32,
            _originator: &str,
            _originator_port: u32,
            reply: russh::server::ChannelOpenHandle,
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            match TcpStream::connect((host, port as u16)).await {
                Ok(mut tcp) => {
                    reply.accept().await;
                    tauri::async_runtime::spawn(async move {
                        let mut ch = channel.into_stream();
                        let _ = tokio::io::copy_bidirectional(&mut ch, &mut tcp).await;
                    });
                }
                Err(_) => {
                    reply.reject(russh::ChannelOpenFailure::ConnectFailed).await;
                }
            }
            Ok(())
        }

        async fn tcpip_forward(&mut self, address: &str, port: &mut u32, session: &mut Session) -> Result<bool, Self::Error> {
            if !self.allow_forward {
                return Ok(false);
            }
            if *port == 0 {
                *port = 4242;
            }
            let (address, port, handle) = (address.to_string(), *port, session.handle());
            tauri::async_runtime::spawn(async move {
                let Ok(ch) = handle.channel_open_forwarded_tcpip(address, port, "10.0.0.1", 5555).await else { return };
                let mut s = ch.into_stream();
                let _ = s.write_all(b"fwd-hello").await;
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
            Ok(true)
        }
    }

    fn keypair() -> PrivateKey {
        PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
    }

    fn openssh(k: &PrivateKey) -> String {
        k.to_openssh(russh::keys::ssh_key::LineEnding::LF).unwrap().to_string()
    }

    struct Fixture {
        h: Harness,
        port: u16,
        rules: Rules,
        /// Holds `known_hosts`; the file does not exist until a key is learnt.
        dir: crate::testutil::TempDir,
        /// What the user answers when asked about an unknown key, and how often they were asked.
        accept: bool,
        asked: Arc<AtomicU32>,
        /// The connection is ended while the user is being asked.
        end_while_asked: bool,
        _server: tauri::async_runtime::JoinHandle<()>,
    }

    impl Fixture {
        fn known_hosts(&self) -> std::path::PathBuf {
            self.dir.path().join(".ssh").join("known_hosts")
        }
    }

    async fn fixture(rules: Rules) -> Fixture {
        fixture_with_keys(rules, vec![keypair()]).await
    }

    async fn fixture_with_keys(rules: Rules, keys: Vec<PrivateKey>) -> Fixture {
        let h = Harness::new();
        h.app.manage(Ssh::<MockRuntime>::default());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let config = Arc::new(server::Config {
            keys,
            auth_rejection_time: std::time::Duration::from_millis(1),
            auth_rejection_time_initial: Some(std::time::Duration::ZERO),
            ..Default::default()
        });
        let mut srv = rules.clone();
        let task = tauri::async_runtime::spawn(async move {
            let _ = server::Server::run_on_socket(&mut srv, config, &listener).await;
        });
        let dir = crate::testutil::TempDir::new("ssh");
        Fixture { h, port, rules, dir, accept: true, asked: Arc::new(AtomicU32::new(0)), end_while_asked: false, _server: task }
    }

    #[derive(Default)]
    struct Creds {
        password: Option<&'static str>,
        key: Option<String>,
        passphrase: Option<&'static str>,
        keyboard: bool,
    }

    async fn connect(f: &Fixture, id: &str, c: Creds) -> Result<(), Value> {
        connect_to(f, "127.0.0.1", id, c).await
    }

    async fn connect_to(f: &Fixture, host: &str, id: &str, c: Creds) -> Result<(), Value> {
        let ask = if f.end_while_asked { Ask::EndThenAccept } else { Ask::Answer(f.accept, f.asked.clone()) };
        connect_with(
            f.h.handle(),
            id.into(),
            host.into(),
            f.port,
            "user".into(),
            c.password.map(String::from),
            c.key,
            c.passphrase.map(String::from),
            c.keyboard,
            HostKeys { path: f.known_hosts(), ask },
        )
        .await
    }

    fn password() -> Creds {
        Creds { password: Some("secret"), ..Default::default() }
    }

    #[test]
    fn an_unknown_host_key_is_asked_about_once_and_remembered() {
        run(async {
            let f = fixture(password_rules()).await;
            connect(&f, "a", password()).await.unwrap();
            assert_eq!(f.asked.load(Ordering::Relaxed), 1);
            let recorded = std::fs::read_to_string(f.known_hosts()).unwrap();
            assert!(recorded.contains(&format!("[127.0.0.1]:{}", f.port)), "{recorded}");
            assert!(recorded.contains("ssh-ed25519"), "{recorded}");
            connect(&f, "b", password()).await.unwrap();
            assert_eq!(f.asked.load(Ordering::Relaxed), 1, "a known key is not asked about");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(f.known_hosts().parent().unwrap()).unwrap().permissions().mode();
                assert_eq!(mode & 0o777, 0o700, "the directory made for the record is the user's alone");
            }
        });
    }

    #[test]
    fn known_hosts_is_in_the_home_directory_and_nowhere_without_one() {
        let file = known_hosts_file(Some("/home/me".into())).unwrap();
        assert_eq!(file, std::path::Path::new("/home/me").join(".ssh").join("known_hosts"));
        for home in [None, Some("".into())] {
            let e = known_hosts_file(home).unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
        }
    }

    #[test]
    fn a_host_is_recorded_and_found_whatever_the_case_of_its_name() {
        run(async {
            let f = fixture(password_rules()).await;
            connect_to(&f, "LocalHost", "a", password()).await.unwrap();
            let recorded = std::fs::read_to_string(f.known_hosts()).unwrap();
            assert!(recorded.contains(&format!("[localhost]:{}", f.port)), "{recorded}");
            connect_to(&f, "LOCALHOST", "b", password()).await.unwrap();
            assert_eq!(f.asked.load(Ordering::Relaxed), 1);
        });
    }

    #[test]
    fn a_connection_ended_while_its_key_is_asked_about_goes_no_further() {
        run(async {
            let mut f = fixture(password_rules()).await;
            f.end_while_asked = true;
            let e = connect(&f, "s", password()).await.unwrap_err();
            assert!(e["message"].as_str().unwrap().contains("cancelled"), "{e}");
            assert!(!f.known_hosts().exists(), "the key is not recorded");
            assert!(f.rules.attempts().is_empty(), "{:?}", f.rules.attempts());
            assert!(handle(&f.h.handle(), "s").is_err(), "no client is kept");
        });
    }

    #[cfg(unix)]
    #[test]
    fn a_known_hosts_file_that_cannot_be_read_refuses_the_connection() {
        use std::os::unix::fs::PermissionsExt;
        run(async {
            let f = fixture(password_rules()).await;
            std::fs::create_dir_all(f.known_hosts().parent().unwrap()).unwrap();
            std::fs::write(f.known_hosts(), "").unwrap();
            std::fs::set_permissions(f.known_hosts(), std::fs::Permissions::from_mode(0o000)).unwrap();
            let e = connect(&f, "s", password()).await.unwrap_err();
            assert!(e["message"].as_str().unwrap().contains("cannot read"), "{e}");
            assert_eq!(f.asked.load(Ordering::Relaxed), 0);
            assert!(f.rules.attempts().is_empty(), "{:?}", f.rules.attempts());
        });
    }

    #[test]
    fn declining_an_unknown_host_key_fails_before_the_password_is_sent() {
        run(async {
            let mut f = fixture(password_rules()).await;
            f.accept = false;
            let e = connect(&f, "s", password()).await.unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
            let message = e["message"].as_str().unwrap();
            assert!(message.contains("not accepted") && message.contains("SHA256:"), "{message}");
            assert!(!f.known_hosts().exists());
            assert!(f.rules.attempts().is_empty(), "{:?}", f.rules.attempts());
        });
    }

    #[test]
    fn a_host_recorded_under_one_of_its_key_types_is_asked_for_that_type() {
        run(async {
            let rsa = PrivateKey::random(&mut rand::rng(), Algorithm::Rsa { hash: None }).unwrap();
            let f = fixture_with_keys(password_rules(), vec![keypair(), rsa.clone()]).await;
            russh::keys::known_hosts::learn_known_hosts_path("127.0.0.1", f.port, rsa.public_key(), f.known_hosts()).unwrap();
            connect(&f, "s", password()).await.unwrap();
            assert_eq!(f.asked.load(Ordering::Relaxed), 0);
        });
    }

    #[test]
    fn a_host_whose_recorded_key_differs_is_refused_without_asking() {
        run(async {
            let f = fixture(password_rules()).await;
            // Another key is on record for this host, of the same and of another type.
            for other in [keypair(), PrivateKey::random(&mut rand::rng(), Algorithm::Rsa { hash: None }).unwrap()] {
                std::fs::remove_file(f.known_hosts()).ok();
                russh::keys::known_hosts::learn_known_hosts_path("127.0.0.1", f.port, other.public_key(), f.known_hosts()).unwrap();
                let before = std::fs::read_to_string(f.known_hosts()).unwrap();
                let e = connect(&f, "s", password()).await.unwrap_err();
                let message = e["message"].as_str().unwrap();
                assert!(message.contains("has changed") && !message.contains("line"), "{message}");
                assert_eq!(std::fs::read_to_string(f.known_hosts()).unwrap(), before);
            }
            assert_eq!(f.asked.load(Ordering::Relaxed), 0);
            assert!(f.rules.attempts().is_empty(), "{:?}", f.rules.attempts());
        });
    }

    fn password_rules() -> Rules {
        Rules { password: Some("secret".into()), ..Default::default() }
    }

    #[test]
    fn password_authentication() {
        run(async {
            let f = fixture(password_rules()).await;
            connect(&f, "s", Creds { password: Some("secret"), ..Default::default() }).await.unwrap();
            assert_eq!(f.rules.attempts(), ["password"]);
        });
    }

    #[test]
    fn wrong_password_fails_without_trying_keyboard_unless_asked() {
        run(async {
            let f = fixture(Rules { kbd: Some("secret".into()), ..password_rules() }).await;
            let e = connect(&f, "s", Creds { password: Some("nope"), ..Default::default() }).await.unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
            assert_eq!(e["message"], "All configured authentication methods failed");
            assert_eq!(f.rules.attempts(), ["password"]);
            // A failed connect registers no client.
            assert!(ssh_exec(f.h.handle(), "s".into(), "c".into(), "x".into(), false, String::new()).await.is_err());
        });
    }

    #[test]
    fn keyboard_interactive_answers_every_prompt_with_the_password_after_password_fails() {
        run(async {
            let f = fixture(Rules { password: None, kbd: Some("secret".into()), ..Default::default() }).await;
            connect(&f, "s", Creds { password: Some("secret"), keyboard: true, ..Default::default() }).await.unwrap();
            assert_eq!(f.rules.attempts(), ["password", "kbd:secret,secret"]);
        });
    }

    #[test]
    fn keyboard_interactive_failure_is_reported() {
        run(async {
            let f = fixture(Rules { kbd: Some("other".into()), ..password_rules() }).await;
            let e = connect(&f, "s", Creds { password: Some("nope"), keyboard: true, ..Default::default() }).await.unwrap_err();
            assert_eq!(e["message"], "All configured authentication methods failed");
            assert_eq!(f.rules.attempts(), ["password", "kbd:nope,nope"]);
        });
    }

    #[test]
    fn no_password_is_tried_as_an_empty_password() {
        run(async {
            let f = fixture(Rules { password: Some(String::new()), ..Default::default() }).await;
            connect(&f, "s", Creds::default()).await.unwrap();
        });
    }

    #[test]
    fn private_key_authentication() {
        run(async {
            let k = keypair();
            let f = fixture(Rules { key: Some(k.public_key().clone()), ..Default::default() }).await;
            connect(&f, "s", Creds { key: Some(openssh(&k)), ..Default::default() }).await.unwrap();
            assert_eq!(f.rules.attempts(), ["publickey"]);
        });
    }

    #[test]
    fn a_private_key_replaces_password_authentication() {
        run(async {
            let f = fixture(Rules { key: Some(keypair().public_key().clone()), ..password_rules() }).await;
            let e = connect(&f, "s", Creds { key: Some(openssh(&keypair())), password: Some("secret"), keyboard: true, ..Default::default() })
                .await
                .unwrap_err();
            assert_eq!(e["message"], "All configured authentication methods failed");
            assert!(!f.rules.attempts().iter().any(|a| a == "password" || a.starts_with("kbd")));
        });
    }

    #[test]
    fn empty_private_key_falls_back_to_the_password() {
        run(async {
            let f = fixture(password_rules()).await;
            connect(&f, "s", Creds { key: Some(String::new()), password: Some("secret"), ..Default::default() }).await.unwrap();
        });
    }

    #[test]
    fn encrypted_private_key_needs_its_passphrase() {
        run(async {
            let k = keypair();
            let enc = k.encrypt(&mut rand::rng(), "pass phrase").unwrap();
            let pem = enc.to_openssh(russh::keys::ssh_key::LineEnding::LF).unwrap().to_string();
            let f = fixture(Rules { key: Some(k.public_key().clone()), ..Default::default() }).await;

            let none = connect(&f, "a", Creds { key: Some(pem.clone()), ..Default::default() }).await.unwrap_err();
            assert_eq!(none["message"], "Encrypted private key detected, but no passphrase given");
            let empty = connect(&f, "a", Creds { key: Some(pem.clone()), passphrase: Some(""), ..Default::default() }).await.unwrap_err();
            assert_eq!(empty["message"], "Encrypted private key detected, but no passphrase given");
            let wrong = connect(&f, "a", Creds { key: Some(pem.clone()), passphrase: Some("wrong"), ..Default::default() }).await.unwrap_err();
            assert_eq!(wrong["code"], "ERR_SSH");
            assert!(wrong["message"].as_str().unwrap().starts_with("private key:"), "{wrong}");
            assert!(f.rules.attempts().is_empty(), "key problems are reported before any attempt");

            connect(&f, "a", Creds { key: Some(pem), passphrase: Some("pass phrase"), ..Default::default() }).await.unwrap();
            assert_eq!(f.rules.attempts(), ["publickey"]);
        });
    }

    #[test]
    fn garbage_private_key_is_reported() {
        run(async {
            let f = fixture(Rules::default()).await;
            let e = connect(&f, "s", Creds { key: Some("not a key".into()), ..Default::default() }).await.unwrap_err();
            assert!(e["message"].as_str().unwrap().starts_with("private key:"), "{e}");
        });
    }

    #[test]
    fn connect_to_a_closed_port_is_an_ssh_error() {
        run(async {
            let mut f = fixture(Rules::default()).await;
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            f.port = l.local_addr().unwrap().port();
            drop(l);
            let e = connect(&f, "s", Creds::default()).await.unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
            assert!(e["message"].as_str().unwrap().starts_with("ssh 127.0.0.1:"), "{e}");
        });
    }

    async fn connected(rules: Rules) -> Fixture {
        let f = fixture(rules).await;
        connect(&f, "s", Creds { password: Some("secret"), ..Default::default() }).await.unwrap();
        f
    }

    #[test]
    fn exec_streams_output_and_reports_the_exit_status() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_exec(f.h.handle(), "s".into(), "c".into(), "status 7".into(), false, String::new()).await.unwrap();
            let mut out = vec![];
            while out.len() < 8 {
                out.extend(f.h.read("c", 1).await);
            }
            out.sort();
            let mut want = b"out\nerr\n".to_vec();
            want.sort();
            assert_eq!(out, want, "stdout and stderr both arrive as data");
            f.h.wait_event("c", "end").await;
            let close = f.h.wait_event("c", "close").await;
            assert_eq!(close["code"], 7);
            assert!(close["signal"].is_null());
            assert_eq!(f.h.events("c").iter().filter(|e| *e == "close").count(), 1);
            assert_eq!(f.h.open_sockets(), 0);
        });
    }

    #[test]
    fn exec_reports_a_signal_exit() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_exec(f.h.handle(), "s".into(), "c".into(), "signal".into(), false, String::new()).await.unwrap();
            let close = f.h.wait_event("c", "close").await;
            assert!(close["code"].is_null());
            assert_eq!(close["signal"], "SIGTERM");
        });
    }

    #[test]
    fn exec_writes_reach_the_command_and_end_sends_eof() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_exec(f.h.handle(), "s".into(), "c".into(), "cat".into(), false, String::new()).await.unwrap();
            f.h.write("c", b"abc").unwrap();
            f.h.write("c", b"def").unwrap();
            assert_eq!(f.h.read("c", 6).await, b"abcdef");
            net_end(f.h.handle(), "c".into(), false);
            let close = f.h.wait_event("c", "close").await;
            assert_eq!(close["code"], 0);
        });
    }

    #[test]
    fn exec_with_a_pty_requests_the_terminal() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_exec(f.h.handle(), "s".into(), "c".into(), "cat".into(), true, "vt100".into()).await.unwrap();
            // Round trip: the pty request precedes the exec on the channel.
            f.h.write("c", b"x").unwrap();
            f.h.read("c", 1).await;
            assert_eq!(*f.rules.ptys.lock().unwrap(), ["vt100"]);
        });
    }

    #[test]
    fn exec_destroy_closes_the_channel() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_exec(f.h.handle(), "s".into(), "c".into(), "cat".into(), false, String::new()).await.unwrap();
            net_end(f.h.handle(), "c".into(), true);
            assert!(net_write(f.h.handle(), "c".into(), crate::net::B64_encode(b"x")).is_err());
            f.h.wait_event("c", "close").await;
        });
    }

    #[test]
    fn commands_on_an_unknown_client_fail() {
        run(async {
            let f = fixture(Rules::default()).await;
            let h = f.h.handle();
            let e = ssh_exec(h.clone(), "ghost".into(), "c".into(), "x".into(), false, String::new()).await.unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
            assert!(ssh_forward_out(h.clone(), "ghost".into(), "c".into(), "h".into(), 1, "s".into(), 0).await.is_err());
            assert!(ssh_forward_in(h, "ghost".into(), String::new(), 0).await.is_err());
        });
    }

    #[test]
    fn forward_out_reaches_the_destination_through_the_server() {
        run(async {
            let mut f = connected(password_rules()).await;
            let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = echo.local_addr().unwrap().port();
            tauri::async_runtime::spawn(async move {
                let (mut s, _) = echo.accept().await.unwrap();
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
            ssh_forward_out(f.h.handle(), "s".into(), "f".into(), "127.0.0.1".into(), port as u32, "127.0.0.1".into(), 0)
                .await
                .unwrap();
            f.h.write("f", b"through the tunnel").unwrap();
            assert_eq!(f.h.read("f", 18).await, b"through the tunnel");
            net_end(f.h.handle(), "f".into(), false);
            f.h.wait_event("f", "close").await;
        });
    }

    #[test]
    fn forward_out_to_a_closed_port_fails_and_registers_nothing() {
        run(async {
            let f = connected(password_rules()).await;
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = l.local_addr().unwrap().port();
            drop(l);
            let e = ssh_forward_out(f.h.handle(), "s".into(), "f".into(), "127.0.0.1".into(), port as u32, "127.0.0.1".into(), 0)
                .await
                .unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
            assert_eq!(f.h.open_sockets(), 0);
        });
    }

    #[test]
    fn forward_in_returns_the_port_and_announces_incoming_connections() {
        run(async {
            let mut f = connected(Rules { allow_forward: true, ..password_rules() }).await;
            // The server chooses a port for 0.
            let port = ssh_forward_in(f.h.handle(), "s".into(), "127.0.0.1".into(), 0).await.unwrap();
            assert_eq!(port, 4242);
            let ev = f.h.wait("ride-ssh", "s", |p| p["event"] == "tcp connection").await;
            assert_eq!(ev["conn"], "s/fwd1");
            assert_eq!(ev["info"]["destIP"], "127.0.0.1");
            assert_eq!(ev["info"]["destPort"], 4242);
            assert_eq!(ev["info"]["srcIP"], "10.0.0.1");
            assert_eq!(ev["info"]["srcPort"], 5555);
            assert_eq!(f.h.read("s/fwd1", 9).await, b"fwd-hello");
            f.h.write("s/fwd1", b"back").unwrap();
            assert_eq!(f.h.read("s/fwd1", 4).await, b"back");
        });
    }

    #[test]
    fn forward_in_for_a_fixed_port_returns_that_port() {
        run(async {
            let f = connected(Rules { allow_forward: true, ..password_rules() }).await;
            assert_eq!(ssh_forward_in(f.h.handle(), "s".into(), String::new(), 7000).await.unwrap(), 7000);
        });
    }

    #[test]
    fn refused_forward_in_is_an_error() {
        run(async {
            let f = connected(password_rules()).await;
            let e = ssh_forward_in(f.h.handle(), "s".into(), "127.0.0.1".into(), 0).await.unwrap_err();
            assert_eq!(e["code"], "ERR_SSH");
        });
    }

    #[test]
    fn end_disconnects_forgets_the_client_and_emits_close() {
        run(async {
            let mut f = connected(password_rules()).await;
            ssh_end(f.h.handle(), "s".into()).await;
            f.h.wait("ride-ssh", "s", |p| p["event"] == "close").await;
            let e = ssh_exec(f.h.handle(), "s".into(), "c".into(), "cat".into(), false, String::new()).await.unwrap_err();
            assert!(e["message"].as_str().unwrap().contains("not connected"), "{e}");
            // Ending an unknown client still reports close.
            ssh_end(f.h.handle(), "never".into()).await;
            f.h.wait("ride-ssh", "never", |p| p["event"] == "close").await;
        });
    }
}
