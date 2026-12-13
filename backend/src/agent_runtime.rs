use anyhow::Context;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ImageAttachment {
    pub media_type: String,
    pub base64_data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentPromptInput {
    pub text: String,
    pub images: Vec<ImageAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum AgentStreamEvent {
    TextDelta(String),
    ToolStart(String),
    InteractiveUi(Value),
    FinalResult {
        text: String,
        structured_output: Option<Value>,
    },
}

#[derive(Debug, Clone)]
pub struct AgentInvocation {
    pub system_prompt: String,
    pub input: AgentPromptInput,
    pub json_schema: Option<Value>,
    pub mcp_server_url: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub autocompact_tokens: Option<u32>,
}

impl AgentInvocation {
    pub fn new(system_prompt: String, input: AgentPromptInput) -> Self {
        Self {
            system_prompt,
            input,
            json_schema: None,
            mcp_server_url: None,
            model: None,
            effort: None,
            autocompact_tokens: None,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct AgentCompletion {
    pub text: String,
    pub structured_output: Option<Value>,
    pub interactive_ui_blocks: Vec<Value>,
}

#[async_trait]
pub trait AgentRuntime: Send + Sync {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion>;

    async fn run(&self, invocation: AgentInvocation) -> anyhow::Result<AgentCompletion> {
        self.run_streaming(invocation, None).await
    }
}

pub fn build_claude_cli_args(invocation: &AgentInvocation) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        "--permission-mode".to_string(),
        "dontAsk".to_string(),
        "--strict-mcp-config".to_string(),
        "--input-format".to_string(),
        "stream-json".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--verbose".to_string(),
        "--include-partial-messages".to_string(),
        "--no-session-persistence".to_string(),
        "--tools".to_string(),
        "".to_string(),
        "--system-prompt".to_string(),
        invocation.system_prompt.clone(),
    ];

    if let Some(model) = &invocation.model {
        args.push("--model".to_string());
        args.push(model.clone());
    }

    if let Some(effort) = &invocation.effort {
        args.push("--effort".to_string());
        args.push(effort.clone());
    }

    if let Some(tokens) = invocation.autocompact_tokens {
        let clamped = tokens.max(100_000);
        args.push("--autocompact".to_string());
        args.push(clamped.to_string());
    }

    if let Some(schema) = &invocation.json_schema {
        args.push("--json-schema".to_string());
        args.push(schema.to_string());
    }

    if let Some(mcp_url) = &invocation.mcp_server_url {
        let mcp_cfg = json!({
            "mcpServers": {
                "cheatsheet": {
                    "type": "http",
                    "url": mcp_url,
                }
            }
        })
        .to_string();
        args.push("--mcp-config".to_string());
        args.push(mcp_cfg);
        args.push("--allowedTools".to_string());
        args.push("mcp__cheatsheet__*".to_string());
    }

    args
}

pub fn encode_stream_json_user_input(input: &AgentPromptInput) -> anyhow::Result<String> {
    let mut content = Vec::with_capacity(input.images.len() + 1);
    for img in &input.images {
        content.push(json!({
            "type": "image",
            "source": {
                "type": "base64",
                "media_type": img.media_type,
                "data": img.base64_data,
            }
        }));
    }
    content.push(json!({
        "type": "text",
        "text": input.text,
    }));

    let envelope = json!({
        "type": "user",
        "message": {
            "role": "user",
            "content": content,
        }
    });

    Ok(serde_json::to_string(&envelope)?)
}

pub fn parse_stream_json_line(line: &str) -> anyhow::Result<Vec<AgentStreamEvent>> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let payload: Value = serde_json::from_str(trimmed).context("invalid stream-json line")?;
    let mut events = Vec::new();

    match payload.get("type").and_then(Value::as_str) {
        Some("stream_event") => {
            let event_type = payload.pointer("/event/type").and_then(Value::as_str);
            if event_type == Some("content_block_start") {
                if let Some(block) = payload.pointer("/event/content_block") {
                    if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                        if let Some(raw_name) = block.get("name").and_then(Value::as_str) {
                            let clean_name = raw_name
                                .strip_prefix("mcp__cheatsheet__")
                                .unwrap_or(raw_name);
                            if !clean_name.is_empty() {
                                events.push(AgentStreamEvent::ToolStart(clean_name.to_string()));
                            }
                        }
                    }
                }
            }
            if let Some(delta) = payload.pointer("/event/delta") {
                if delta.get("type").and_then(Value::as_str) == Some("text_delta") {
                    if let Some(text) = delta.get("text").and_then(Value::as_str) {
                        if !text.is_empty() {
                            events.push(AgentStreamEvent::TextDelta(text.to_string()));
                        }
                    }
                }
            }
        }
        Some("assistant") => {
            if let Some(blocks) = payload
                .pointer("/message/content")
                .and_then(Value::as_array)
            {
                for block in blocks {
                    if block.get("type").and_then(Value::as_str) == Some("tool_use") {
                        let name = block.get("name").and_then(Value::as_str).unwrap_or("");
                        if name == "render_interactive_ui"
                            || name.ends_with("__render_interactive_ui")
                        {
                            if let Some(input) = block.get("input") {
                                events.push(AgentStreamEvent::InteractiveUi(input.clone()));
                            }
                        }
                    }
                }
            }
        }
        Some("result") => {
            if payload.get("is_error").and_then(Value::as_bool) == Some(true) {
                let err_msg = payload
                    .get("result")
                    .and_then(Value::as_str)
                    .unwrap_or("Claude CLI reported an error");
                anyhow::bail!("{err_msg}");
            }
            let text = payload
                .get("result")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let structured_output = payload
                .get("structured_output")
                .filter(|val| !val.is_null())
                .cloned();
            events.push(AgentStreamEvent::FinalResult {
                text,
                structured_output,
            });
        }
        _ => {}
    }

    Ok(events)
}

#[derive(Debug, Clone)]
pub struct ClaudeCliRuntime {
    pub claude_bin: String,
    pub claude_config_dir: Option<std::path::PathBuf>,
    pub api_key_override: std::sync::Arc<tokio::sync::RwLock<Option<String>>>,
}

impl ClaudeCliRuntime {
    pub fn new(claude_bin: impl Into<String>) -> Self {
        Self {
            claude_bin: claude_bin.into(),
            claude_config_dir: None,
            api_key_override: std::sync::Arc::new(tokio::sync::RwLock::new(None)),
        }
    }

    pub fn with_config_dir(mut self, dir: std::path::PathBuf) -> Self {
        self.claude_config_dir = Some(dir);
        self
    }

    pub async fn set_api_key(&self, api_key: Option<String>) {
        let mut guard = self.api_key_override.write().await;
        *guard = api_key.filter(|k| !k.trim().is_empty());
    }

    pub async fn get_api_key(&self) -> Option<String> {
        self.api_key_override.read().await.clone()
    }
}

#[async_trait]
impl AgentRuntime for ClaudeCliRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let mut cmd = Command::new(&self.claude_bin);
        cmd.args(build_claude_cli_args(&invocation));

        if let Some(cfg_dir) = &self.claude_config_dir {
            cmd.env("CLAUDE_CONFIG_DIR", cfg_dir);
        }

        if let Some(api_key) = self.get_api_key().await {
            cmd.env("ANTHROPIC_API_KEY", api_key);
        }

        cmd.kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd.spawn().context("failed to spawn claude CLI")?;
        let stderr_handle = child.stderr.take().map(|mut err_pipe| {
            tokio::spawn(async move {
                let mut buf = String::new();
                let _ = err_pipe.read_to_string(&mut buf).await;
                buf
            })
        });

        let encoded_input = encode_stream_json_user_input(&invocation.input)?;
        let mut stdin_write_err: Option<std::io::Error> = None;

        if let Some(mut stdin) = child.stdin.take() {
            if let Err(e) = stdin.write_all(encoded_input.as_bytes()).await {
                stdin_write_err = Some(e);
            } else if let Err(e) = stdin.write_all(b"\n").await {
                stdin_write_err = Some(e);
            } else {
                let _ = stdin.shutdown().await;
            }
        }

        let stdout = child.stdout.take().context("missing claude stdout")?;
        let mut lines = BufReader::new(stdout).lines();

        let mut completion = AgentCompletion::default();
        let mut streamed_text = String::new();

        while let Some(line) = lines.next_line().await? {
            if line.contains("\"message_start\"")
                && !streamed_text.is_empty()
                && !streamed_text.ends_with('\n')
            {
                if let Ok(raw_val) = serde_json::from_str::<Value>(line.trim()) {
                    if raw_val.get("type").and_then(Value::as_str) == Some("stream_event")
                        && raw_val.pointer("/event/type").and_then(Value::as_str)
                            == Some("message_start")
                    {
                        streamed_text.push_str("\n\n");
                        if let Some(tx) = &event_tx {
                            let _ = tx
                                .send(AgentStreamEvent::TextDelta("\n\n".to_string()))
                                .await;
                        }
                    }
                }
            }

            let parsed_events = match parse_stream_json_line(&line) {
                Ok(ev) => ev,
                Err(_) => continue,
            };

            for ev in parsed_events {
                match &ev {
                    AgentStreamEvent::TextDelta(chunk) => {
                        streamed_text.push_str(chunk);
                    }
                    AgentStreamEvent::ToolStart(_) => {}
                    AgentStreamEvent::InteractiveUi(ui) => {
                        if completion.interactive_ui_blocks.contains(ui) {
                            continue;
                        }
                        completion.interactive_ui_blocks.push(ui.clone());
                    }
                    AgentStreamEvent::FinalResult {
                        text,
                        structured_output,
                    } => {
                        completion.text = if text.is_empty()
                            || (invocation.json_schema.is_none()
                                && !streamed_text.trim().is_empty()
                                && streamed_text.len() > text.len())
                        {
                            streamed_text.clone()
                        } else {
                            text.clone()
                        };
                        completion.structured_output = structured_output.clone();
                    }
                }

                if let Some(tx) = &event_tx {
                    let _ = tx.send(ev).await;
                }
            }
        }

        let status = child.wait().await?;
        let stderr_text = match stderr_handle {
            Some(handle) => handle.await.unwrap_or_default(),
            None => String::new(),
        };

        if let Some(write_err) = stdin_write_err {
            if !stderr_text.trim().is_empty() {
                anyhow::bail!(
                    "claude CLI exited early: {} ({write_err})",
                    stderr_text.trim()
                );
            }
            return Err(write_err.into());
        }

        if !status.success() && completion.text.is_empty() && completion.structured_output.is_none()
        {
            if !stderr_text.trim().is_empty() {
                anyhow::bail!("claude CLI failed ({status}): {}", stderr_text.trim());
            }
            anyhow::bail!("claude CLI exited with non-zero status: {status}");
        }

        if completion.text.is_empty() {
            completion.text = streamed_text;
        }

        Ok(completion)
    }
}
