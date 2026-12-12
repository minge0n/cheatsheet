import type { InteractiveUiPayload } from "./study-content-parser";

export type ResolvedTheme = "light" | "dark";

export type SandboxBridgeMessage =
  | { type: "resize"; height: number }
  | { type: "send_prompt"; text: string };

type ThemePalette = {
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
  danger: string;
};

const LIGHT_PALETTE: ThemePalette = {
  bg: "#ffffff",
  surface: "#f8fafc",
  fg: "#0f172a",
  muted: "#64748b",
  border: "#e2e8f0",
  accent: "#2563eb",
  danger: "#dc2626",
};

const DARK_PALETTE: ThemePalette = {
  bg: "#09090b",
  surface: "#18181b",
  fg: "#f4f4f5",
  muted: "#a1a1aa",
  border: "#27272a",
  accent: "#60a5fa",
  danger: "#f87171",
};

export function getThemePalette(theme: ResolvedTheme): ThemePalette {
  if (theme === "dark") {
    return DARK_PALETTE;
  }

  return LIGHT_PALETTE;
}

export function buildSandboxedWidgetSrcDoc(
  widget: InteractiveUiPayload,
  theme: ResolvedTheme,
  frameId: string
): string {
  const palette = getThemePalette(theme);
  const safeFrameId = JSON.stringify(frameId);

  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8" />',
    "<style>",
    `:root { --cs-bg: ${palette.bg}; --cs-surface: ${palette.surface}; --cs-fg: ${palette.fg}; --cs-muted: ${palette.muted}; --cs-border: ${palette.border}; --cs-accent: ${palette.accent}; --cs-danger: ${palette.danger}; }`,
    'html, body { margin: 0; padding: 0; background: transparent; color: var(--cs-fg); font-family: "Interlude Variable", "Interlude", system-ui, -apple-system, sans-serif; }',
    widget.css,
    "</style>",
    "</head>",
    "<body>",
    `<div id="cs-sandbox-root">${widget.html}</div>`,
    "<script>",
    "(function(){",
    `  const FRAME_ID = ${safeFrameId};`,
    "  function post(payload) {",
    "    window.parent.postMessage(Object.assign({ source: 'cheatsheet-sandbox', frameId: FRAME_ID }, payload), '*');",
    "  }",
    "  function reportHeight() {",
    "    const root = document.getElementById('cs-sandbox-root');",
    "    const h = root ? Math.ceil(root.getBoundingClientRect().height) + 8 : document.body.scrollHeight;",
    "    if (h > 0) { post({ type: 'resize', height: Math.min(Math.max(h, 160), 900) }); }",
    "  }",
    "  window.cheatsheetSandbox = {",
    "    sendPrompt: function(text) {",
    "      if (typeof text === 'string' && text.trim().length > 0) {",
    "        post({ type: 'send_prompt', text: text.trim() });",
    "      }",
    "    },",
    "    reportHeight: reportHeight",
    "  };",
    "  window.addEventListener('message', function(ev) {",
    "    const d = ev.data;",
    "    if (d && d.source === 'cheatsheet-host' && d.type === 'theme' && d.palette) {",
    "      const r = document.documentElement.style;",
    "      r.setProperty('--cs-bg', d.palette.bg);",
    "      r.setProperty('--cs-surface', d.palette.surface);",
    "      r.setProperty('--cs-fg', d.palette.fg);",
    "      r.setProperty('--cs-muted', d.palette.muted);",
    "      r.setProperty('--cs-border', d.palette.border);",
    "      r.setProperty('--cs-accent', d.palette.accent);",
    "      r.setProperty('--cs-danger', d.palette.danger);",
    "      window.dispatchEvent(new CustomEvent('cheatsheet-theme-change'));",
    "    }",
    "  });",
    widget.jsFunctions,
    widget.jsExpressions,
    "  window.addEventListener('load', reportHeight);",
    "  setTimeout(reportHeight, 60);",
    "})();",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

export function parseSandboxBridgeMessage(
  data: unknown,
  expectedFrameId: string
): SandboxBridgeMessage | null {
  if (!isRecord(data)) {
    return null;
  }
  if (data["source"] !== "cheatsheet-sandbox" || data["frameId"] !== expectedFrameId) {
    return null;
  }

  const msgType = data["type"];
  if (msgType === "resize") {
    const height = data["height"];
    if (typeof height === "number" && Number.isFinite(height)) {
      return {
        type: "resize",
        height: Math.min(Math.max(Math.round(height), 160), 900),
      };
    }

    return null;
  }

  if (msgType === "send_prompt") {
    const text = data["text"];
    if (typeof text === "string" && text.trim().length > 0) {
      return {
        type: "send_prompt",
        text: text.trim(),
      };
    }

    return null;
  }

  return null;
}
