use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::time::{timeout, Duration};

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
    pub message: String,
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
                "Install Claude Code CLI (`curl -fsSL https://claude.ai/install.sh | bash`) and run `claude auth login`."
                    .to_string(),
            ),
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
            "Sign in with `claude auth login` or configure an Anthropic API key in Setup."
                .to_string(),
        ),
    }
}

pub async fn probe_local_claude_status(
    claude_bin: &str,
    runtime_api_key: Option<&str>,
) -> ClaudeSetupStatus {
    let api_key_present = runtime_api_key
        .map(|key| !key.trim().is_empty())
        .unwrap_or(false)
        || std::env::var("ANTHROPIC_API_KEY")
            .map(|key| !key.trim().is_empty())
            .unwrap_or(false);

    let version_out = Command::new(claude_bin).arg("--version").output().await.ok();
    let version_text = version_out
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).to_string());

    if version_text.is_none() {
        return evaluate_claude_status(None, None, api_key_present);
    }

    let auth_out = Command::new(claude_bin)
        .args(["auth", "status"])
        .output()
        .await
        .ok();
    let auth_text = auth_out.map(|out| String::from_utf8_lossy(&out.stdout).to_string());

    evaluate_claude_status(version_text.as_deref(), auth_text.as_deref(), api_key_present)
}

pub async fn start_claude_oauth_login(claude_bin: &str) -> anyhow::Result<ClaudeLoginAttempt> {
    let mut child = Command::new(claude_bin)
        .args(["auth", "login"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()?;

    let mut discovered_url = None;
    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        let scan = async {
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(idx) = line.find("https://") {
                    let url = line[idx..]
                        .split_whitespace()
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if !url.is_empty() {
                        return Some(url);
                    }
                }
            }
            None
        };
        discovered_url = timeout(Duration::from_secs(3), scan).await.ok().flatten();
    }

    tokio::spawn(async move {
        let _ = timeout(Duration::from_secs(300), child.wait()).await;
    });

    Ok(ClaudeLoginAttempt {
        started: true,
        auth_url: discovered_url,
        message: "Claude login initiated. Complete sign-in in your browser and click Re-check."
            .to_string(),
    })
}
