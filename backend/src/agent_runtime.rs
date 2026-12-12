use anyhow::Context;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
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
            if let Some(blocks) = payload.pointer("/message/content").and_then(Value::as_array) {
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
    pub api_key_override: std::sync::Arc<tokio::sync::RwLock<Option<String>>>,
}

impl ClaudeCliRuntime {
    pub fn new(claude_bin: impl Into<String>) -> Self {
        Self {
            claude_bin: claude_bin.into(),
            api_key_override: std::sync::Arc::new(tokio::sync::RwLock::new(None)),
        }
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
        cmd.args([
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--no-session-persistence",
            "--tools",
            "",
            "--system-prompt",
            &invocation.system_prompt,
        ]);

        if let Some(model) = &invocation.model {
            cmd.args(["--model", model]);
        }

        if let Some(schema) = &invocation.json_schema {
            cmd.args(["--json-schema", &schema.to_string()]);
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
            cmd.args([
                "--strict-mcp-config",
                "--mcp-config",
                &mcp_cfg,
                "--allowedTools",
                "mcp__cheatsheet__*",
            ]);
        }

        if let Some(api_key) = self.get_api_key().await {
            cmd.env("ANTHROPIC_API_KEY", api_key);
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd.spawn().context("failed to spawn claude CLI")?;
        let encoded_input = encode_stream_json_user_input(&invocation.input)?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(encoded_input.as_bytes()).await?;
            stdin.write_all(b"\n").await?;
            stdin.shutdown().await?;
        }

        let stdout = child.stdout.take().context("missing claude stdout")?;
        let mut lines = BufReader::new(stdout).lines();

        let mut completion = AgentCompletion::default();
        let mut streamed_text = String::new();

        while let Some(line) = lines.next_line().await? {
            let parsed_events = match parse_stream_json_line(&line) {
                Ok(ev) => ev,
                Err(_) => continue,
            };

            for ev in parsed_events {
                match &ev {
                    AgentStreamEvent::TextDelta(chunk) => {
                        streamed_text.push_str(chunk);
                    }
                    AgentStreamEvent::InteractiveUi(ui) => {
                        completion.interactive_ui_blocks.push(ui.clone());
                    }
                    AgentStreamEvent::FinalResult {
                        text,
                        structured_output,
                    } => {
                        completion.text = if text.is_empty() {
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
        if !status.success() && completion.text.is_empty() && completion.structured_output.is_none()
        {
            anyhow::bail!("claude CLI exited with non-zero status: {status}");
        }

        if completion.text.is_empty() {
            completion.text = streamed_text;
        }

        Ok(completion)
    }
}
