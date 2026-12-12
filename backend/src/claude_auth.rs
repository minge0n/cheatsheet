use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;
use tokio::time::{timeout, Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClaudeSetupStatus {
    pub cli_installed: bool,
    pub cli_version: Option<String>,
    pub authenticated: bool,
    pub auth_method: Option<String>,
    pub email: Option<String>,
    pub subscription_type: Option<String>,
    pub api_key_configured: bool,
    pub setup_guidance: Option<String>,
    #[serde(default)]
    pub claude_config_dir: Option<String>,
    #[serde(default)]
    pub awaiting_oauth_code: bool,
    #[serde(default)]
    pub pending_auth_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawClaudeAuthStatus {
    #[serde(default)]
    logged_in: bool,
    auth_method: Option<String>,
    email: Option<String>,
    subscription_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClaudeLoginAttempt {
    pub started: bool,
    pub auth_url: Option<String>,
    pub awaiting_code: bool,
    pub message: String,
}

struct PendingLoginSession {
    child: Child,
    stdin: ChildStdin,
    auth_url: Option<String>,
}

#[derive(Clone)]
pub struct ClaudeAuthManager {
    pub claude_bin: String,
    pub claude_config_dir: PathBuf,
    pending: Arc<Mutex<Option<PendingLoginSession>>>,
}

fn strip_ansi_and_extract_https_url(raw: &str) -> Option<String> {
    let mut cleaned = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            if chars.peek() == Some(&'[') {
                let _ = chars.next();
                while let Some(c) = chars.next() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            continue;
        }
        cleaned.push(ch);
    }

    let idx = cleaned.find("https://")?;
    let candidate = cleaned[idx..]
        .split(|c: char| c.is_whitespace() || c.is_control())
        .next()
        .unwrap_or("")
        .trim();
    if candidate.len() > "https://".len() {
        Some(candidate.to_string())
    } else {
        None
    }
}

fn shell_single_quote(raw: &str) -> String {
    format!("'{}'", raw.replace('\'', "'\\''"))
}

impl ClaudeAuthManager {
    pub fn new(claude_bin: impl Into<String>, claude_config_dir: PathBuf) -> Self {
        Self {
            claude_bin: claude_bin.into(),
            claude_config_dir,
            pending: Arc::new(Mutex::new(None)),
        }
    }

    pub async fn ensure_dedicated_dir(&self) -> anyhow::Result<()> {
        tokio::fs::create_dir_all(&self.claude_config_dir).await?;
        let claude_json = self.claude_config_dir.join(".claude.json");
        if tokio::fs::metadata(&claude_json).await.is_err() {
            tokio::fs::write(&claude_json, "{}\n").await?;
        }
        let settings_json = self.claude_config_dir.join("settings.json");
        if tokio::fs::metadata(&settings_json).await.is_err() {
            tokio::fs::write(
                &settings_json,
                "{\n  \"permissions\": {\n    \"defaultMode\": \"dontAsk\"\n  }\n}\n",
            )
            .await?;
        }
        Ok(())
    }

    async fn clear_finished_or_take_pending_info(&self) -> (bool, Option<String>) {
        let mut guard = self.pending.lock().await;
        if let Some(session) = guard.as_mut() {
            match session.child.try_wait() {
                Ok(Some(_)) | Err(_) => {
                    *guard = None;
                    return (false, None);
                }
                Ok(None) => {
                    return (true, session.auth_url.clone());
                }
            }
        }
        (false, None)
    }

    pub async fn probe_status(&self, runtime_api_key: Option<&str>) -> ClaudeSetupStatus {
        let _ = self.ensure_dedicated_dir().await;

        let api_key_present = runtime_api_key
            .map(|key| !key.trim().is_empty())
            .unwrap_or(false)
            || std::env::var("ANTHROPIC_API_KEY")
                .map(|key| !key.trim().is_empty())
                .unwrap_or(false);

        let version_out = Command::new(&self.claude_bin)
            .arg("--version")
            .env("CLAUDE_CONFIG_DIR", &self.claude_config_dir)
            .output()
            .await
            .ok();
        let version_text = version_out
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).to_string());

        let auth_text = if version_text.is_some() {
            Command::new(&self.claude_bin)
                .args(["auth", "status"])
                .env("CLAUDE_CONFIG_DIR", &self.claude_config_dir)
                .output()
                .await
                .ok()
                .map(|out| String::from_utf8_lossy(&out.stdout).to_string())
        } else {
            None
        };

        let mut status = evaluate_claude_status(
            version_text.as_deref(),
            auth_text.as_deref(),
            api_key_present,
        );
        status.claude_config_dir = Some(self.claude_config_dir.to_string_lossy().to_string());

        let (awaiting, pending_url) = self.clear_finished_or_take_pending_info().await;
        if !status.authenticated && awaiting {
            status.awaiting_oauth_code = true;
            status.pending_auth_url = pending_url;
        }

        status
    }

    pub async fn start_oauth_login(&self) -> anyhow::Result<ClaudeLoginAttempt> {
        self.ensure_dedicated_dir().await?;

        {
            let mut guard = self.pending.lock().await;
            if let Some(mut old) = guard.take() {
                let _ = old.child.kill().await;
            }
        }

        let inner_cmd = format!("{} auth login", shell_single_quote(&self.claude_bin));
        let mut child = Command::new("script")
            .args(["-qfc", &inner_cmd, "/dev/null"])
            .env("CLAUDE_CONFIG_DIR", &self.claude_config_dir)
            .env("BROWSER", "echo")
            .env("DISPLAY", "")
            .env("TERM", "dumb")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow::anyhow!("missing pty stdin"))?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow::anyhow!("missing pty stdout"))?;

        let mut captured = Vec::with_capacity(2048);
        let mut discovered_url: Option<String> = None;
        let deadline = Instant::now() + Duration::from_secs(6);

        while Instant::now() < deadline {
            let mut chunk = [0u8; 1024];
            let remain = deadline.saturating_duration_since(Instant::now());
            let step_timeout = remain.min(Duration::from_millis(350));

            match timeout(step_timeout, stdout.read(&mut chunk)).await {
                Ok(Ok(0)) => break,
                Ok(Ok(n)) => {
                    captured.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&captured);
                    if discovered_url.is_none() {
                        discovered_url = strip_ansi_and_extract_https_url(&text);
                    }
                    if discovered_url.is_some()
                        && (text.contains("Paste code") || text.contains('>'))
                    {
                        break;
                    }
                }
                Ok(Err(_)) => break,
                Err(_) => {
                    if discovered_url.is_some() {
                        break;
                    }
                }
            }
        }

        tokio::spawn(async move {
            let mut sink = [0u8; 1024];
            while let Ok(n) = stdout.read(&mut sink).await {
                if n == 0 {
                    break;
                }
            }
        });

        {
            let mut guard = self.pending.lock().await;
            *guard = Some(PendingLoginSession {
                child,
                stdin,
                auth_url: discovered_url.clone(),
            });
        }

        Ok(ClaudeLoginAttempt {
            started: true,
            auth_url: discovered_url,
            awaiting_code: true,
            message: "Open the authorization URL, sign in, and paste the authorization code below."
                .to_string(),
        })
    }

    pub async fn submit_oauth_code(
        &self,
        code: &str,
        runtime_api_key: Option<&str>,
    ) -> anyhow::Result<ClaudeSetupStatus> {
        let trimmed = code.trim();
        if trimmed.is_empty() {
            anyhow::bail!("authorization code cannot be empty");
        }

        let session_opt = {
            let mut guard = self.pending.lock().await;
            guard.take()
        };

        let mut session = session_opt.ok_or_else(|| {
            anyhow::anyhow!("no active Claude login session; click Sign in with Claude first")
        })?;

        session
            .stdin
            .write_all(format!("{trimmed}\n").as_bytes())
            .await?;
        session.stdin.flush().await?;
        drop(session.stdin);

        let _ = timeout(Duration::from_secs(15), session.child.wait()).await;
        let _ = session.child.kill().await;

        Ok(self.probe_status(runtime_api_key).await)
    }

    pub async fn logout(&self, runtime_api_key: Option<&str>) -> anyhow::Result<ClaudeSetupStatus> {
        {
            let mut guard = self.pending.lock().await;
            if let Some(mut old) = guard.take() {
                let _ = old.child.kill().await;
            }
        }

        let _ = Command::new(&self.claude_bin)
            .args(["auth", "logout"])
            .env("CLAUDE_CONFIG_DIR", &self.claude_config_dir)
            .output()
            .await;

        let cred_file = self.claude_config_dir.join(".credentials.json");
        let _ = tokio::fs::remove_file(cred_file).await;

        Ok(self.probe_status(runtime_api_key).await)
    }
}

pub fn evaluate_claude_status(
    cli_version_output: Option<&str>,
    auth_status_json: Option<&str>,
    api_key_present: bool,
) -> ClaudeSetupStatus {
    let cli_version = cli_version_output
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let cli_installed = cli_version.is_some();

    if !cli_installed {
        return ClaudeSetupStatus {
            cli_installed: false,
            cli_version: None,
            authenticated: false,
            auth_method: None,
            email: None,
            subscription_type: None,
            api_key_configured: api_key_present,
            setup_guidance: Some(
                "Install Claude Code CLI (`curl -fsSL https://claude.ai/install.sh | bash`) and sign in from Settings."
                    .to_string(),
            ),
            claude_config_dir: None,
            awaiting_oauth_code: false,
            pending_auth_url: None,
        };
    }

    let parsed = auth_status_json.and_then(|raw| {
        let slice = match (raw.find('{'), raw.rfind('}')) {
            (Some(s), Some(e)) if s <= e => &raw[s..=e],
            _ => raw,
        };
        serde_json::from_str::<RawClaudeAuthStatus>(slice).ok()
    });
    if let Some(info) = parsed {
        if info.logged_in {
            return ClaudeSetupStatus {
                cli_installed: true,
                cli_version,
                authenticated: true,
                auth_method: info.auth_method.or_else(|| Some("claude.ai".to_string())),
                email: info.email,
                subscription_type: info.subscription_type,
                api_key_configured: api_key_present,
                setup_guidance: None,
                claude_config_dir: None,
                awaiting_oauth_code: false,
                pending_auth_url: None,
            };
        }
    }

    if api_key_present {
        return ClaudeSetupStatus {
            cli_installed: true,
            cli_version,
            authenticated: true,
            auth_method: Some("api_key".to_string()),
            email: None,
            subscription_type: None,
            api_key_configured: true,
            setup_guidance: None,
            claude_config_dir: None,
            awaiting_oauth_code: false,
            pending_auth_url: None,
        };
    }

    ClaudeSetupStatus {
        cli_installed: true,
        cli_version,
        authenticated: false,
        auth_method: None,
        email: None,
        subscription_type: None,
        api_key_configured: false,
        setup_guidance: Some(
            "Sign in with your Claude account or configure an Anthropic API key in Settings."
                .to_string(),
        ),
        claude_config_dir: None,
        awaiting_oauth_code: false,
        pending_auth_url: None,
    }
}
