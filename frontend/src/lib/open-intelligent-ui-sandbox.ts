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
  blue: string;
  emerald: string;
  amber: string;
  rose: string;
  violet: string;
  cyan: string;
};

const LIGHT_PALETTE: ThemePalette = {
  bg: "#ffffff",
  surface: "#fafafa",
  fg: "#0a0a0a",
  muted: "#737373",
  border: "#e5e5e5",
  accent: "#2563eb",
  danger: "#dc2626",
  blue: "#2563eb",
  emerald: "#059669",
  amber: "#d97706",
  rose: "#e11d48",
  violet: "#7c3aed",
  cyan: "#0891b2",
};

const DARK_PALETTE: ThemePalette = {
  bg: "#0a0a0a",
  surface: "#171717",
  fg: "#fafafa",
  muted: "#a3a3a3",
  border: "#262626",
  accent: "#60a5fa",
  danger: "#f87171",
  blue: "#60a5fa",
  emerald: "#34d399",
  amber: "#fbbf24",
  rose: "#fb7185",
  violet: "#a78bfa",
  cyan: "#22d3ee",
};

const SANDBOX_3D_HELPERS_JS = `
  function readTheme() {
    const s = getComputedStyle(document.documentElement);
    function token(name, fallback) {
      const v = s.getPropertyValue(name).trim();
      return v || fallback;
    }
    const blue = token('--cs-blue', '#2563eb');
    const emerald = token('--cs-emerald', '#059669');
    const amber = token('--cs-amber', '#d97706');
    const rose = token('--cs-rose', '#e11d48');
    const violet = token('--cs-violet', '#7c3aed');
    const cyan = token('--cs-cyan', '#0891b2');
    return {
      bg: token('--cs-bg', '#ffffff'),
      surface: token('--cs-surface', '#fafafa'),
      fg: token('--cs-fg', '#0a0a0a'),
      muted: token('--cs-muted', '#737373'),
      border: token('--cs-border', '#e5e5e5'),
      accent: token('--cs-accent', '#2563eb'),
      danger: token('--cs-danger', '#dc2626'),
      blue: blue,
      emerald: emerald,
      amber: amber,
      rose: rose,
      violet: violet,
      cyan: cyan,
      series: [blue, emerald, amber, rose, violet, cyan]
    };
  }
  function setupCanvas(canvas) {
    if (!canvas) { return null; }
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width || Number(canvas.getAttribute('width')) || 560));
    const cssH = Math.max(120, Math.round(rect.height || Number(canvas.getAttribute('height')) || 260));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    return { ctx: ctx, width: cssW, height: cssH, dpr: dpr };
  }
  function createScene3D(canvas, options) {
    const opts = options || {};
    let yaw = typeof opts.yaw === 'number' ? opts.yaw : 0.65;
    let pitch = typeof opts.pitch === 'number' ? opts.pitch : 0.38;
    let distance = typeof opts.distance === 'number' ? Math.max(2.2, opts.distance) : 6.2;
    const zoomScale = typeof opts.scale === 'number' ? opts.scale : 1.0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    if (canvas && canvas.style) {
      canvas.style.touchAction = 'none';
      if (!canvas.style.cursor) { canvas.style.cursor = 'grab'; }
    }
    function projectPoint(pt, w, h) {
      const x = pt[0] || 0, y = pt[1] || 0, z = pt[2] || 0;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x1 = x * cy + z * sy;
      const z1 = -x * sy + z * cy;
      const y2 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      const camZ = distance - z2;
      const safeZ = Math.max(0.35, camZ);
      const focal = Math.min(w, h) * 0.88 * zoomScale;
      const persp = focal / safeZ;
      return {
        x: w * 0.5 + x1 * persp,
        y: h * 0.52 - y2 * persp,
        depth: camZ,
        scale: persp,
        visible: camZ > 0.25
      };
    }
    function redraw() {
      const setup = setupCanvas(canvas);
      if (!setup || !setup.ctx) { return; }
      const ctx = setup.ctx, w = setup.width, h = setup.height;
      const theme = readTheme();
      ctx.clearRect(0, 0, w, h);
      const api = {
        ctx: ctx,
        width: w,
        height: h,
        theme: theme,
        yaw: yaw,
        pitch: pitch,
        project: function(pt) { return projectPoint(pt, w, h); },
        clear: function() { ctx.clearRect(0, 0, w, h); },
        line3D: function(a, b, color, width, dash) {
          const pa = projectPoint(a, w, h), pb = projectPoint(b, w, h);
          if (!pa.visible || !pb.visible) { return; }
          ctx.save();
          if (Array.isArray(dash)) { ctx.setLineDash(dash); }
          ctx.strokeStyle = color || theme.fg;
          ctx.lineWidth = width || 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
          ctx.restore();
        },
        polyline3D: function(points, color, width, closed, dash) {
          if (!Array.isArray(points) || points.length < 2) { return; }
          ctx.save();
          if (Array.isArray(dash)) { ctx.setLineDash(dash); }
          ctx.strokeStyle = color || theme.accent;
          ctx.lineWidth = width || 2.2;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < points.length; i++) {
            const p = projectPoint(points[i], w, h);
            if (!p.visible) { continue; }
            if (!started) { ctx.moveTo(p.x, p.y); started = true; }
            else { ctx.lineTo(p.x, p.y); }
          }
          if (closed && started) { ctx.closePath(); }
          ctx.stroke();
          ctx.restore();
        },
        polygon3D: function(points, fillColor, strokeColor, width) {
          if (!Array.isArray(points) || points.length < 3) { return; }
          ctx.save();
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < points.length; i++) {
            const p = projectPoint(points[i], w, h);
            if (!started) { ctx.moveTo(p.x, p.y); started = true; }
            else { ctx.lineTo(p.x, p.y); }
          }
          ctx.closePath();
          if (fillColor) { ctx.fillStyle = fillColor; ctx.fill(); }
          if (strokeColor) {
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = width || 1.6;
            ctx.stroke();
          }
          ctx.restore();
        },
        sphere3D: function(center, radiusWorld, fillColor, strokeColor) {
          const pc = projectPoint(center, w, h);
          if (!pc.visible) { return; }
          const rPx = Math.max(2, (radiusWorld || 0.12) * pc.scale);
          ctx.save();
          ctx.beginPath();
          ctx.arc(pc.x, pc.y, rPx, 0, Math.PI * 2);
          ctx.fillStyle = fillColor || theme.accent;
          ctx.fill();
          if (strokeColor) { ctx.strokeStyle = strokeColor; ctx.lineWidth = 1.5; ctx.stroke(); }
          ctx.restore();
        },
        arrow3D: function(from, to, color, label, width) {
          const pf = projectPoint(from, w, h), pt = projectPoint(to, w, h);
          if (!pf.visible || !pt.visible) { return; }
          const dx = pt.x - pf.x, dy = pt.y - pf.y;
          const len = Math.hypot(dx, dy);
          const col = color || theme.accent;
          const lw = width || 2.4;
          ctx.save();
          ctx.strokeStyle = col;
          ctx.fillStyle = col;
          ctx.lineWidth = lw;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(pf.x, pf.y);
          ctx.lineTo(pt.x, pt.y);
          ctx.stroke();
          if (len > 4) {
            const ang = Math.atan2(dy, dx);
            const head = Math.min(11, Math.max(6, lw * 3.4));
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.lineTo(pt.x - head * Math.cos(ang - 0.42), pt.y - head * Math.sin(ang - 0.42));
            ctx.lineTo(pt.x - head * Math.cos(ang + 0.42), pt.y - head * Math.sin(ang + 0.42));
            ctx.closePath();
            ctx.fill();
          }
          if (label) {
            const ux = len > 1 ? dx / len : 0, uy = len > 1 ? dy / len : -1;
            ctx.font = '600 12px "Interlude Variable", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(label), pt.x + ux * 13, pt.y + uy * 13);
          }
          ctx.restore();
        },
        label3D: function(pt, text, color, dx, dy) {
          const p = projectPoint(pt, w, h);
          if (!p.visible || !text) { return; }
          ctx.save();
          ctx.fillStyle = color || theme.fg;
          ctx.font = '600 12px "Interlude Variable", system-ui, sans-serif';
          ctx.fillText(String(text), p.x + (dx || 0), p.y + (dy || 0));
          ctx.restore();
        },
        axes3D: function(len, labels) {
          const L = typeof len === 'number' ? len : 2.2;
          const lbs = Array.isArray(labels) ? labels : ['x', 'y', 'z'];
          api.line3D([-L * 0.35, 0, 0], [0, 0, 0], theme.border, 1.2, [3, 3]);
          api.line3D([0, -L * 0.35, 0], [0, 0, 0], theme.border, 1.2, [3, 3]);
          api.line3D([0, 0, -L * 0.35], [0, 0, 0], theme.border, 1.2, [3, 3]);
          api.arrow3D([0, 0, 0], [L, 0, 0], theme.muted, lbs[0] || 'x', 1.5);
          api.arrow3D([0, 0, 0], [0, L, 0], theme.muted, lbs[1] || 'y', 1.5);
          api.arrow3D([0, 0, 0], [0, 0, L], theme.muted, lbs[2] || 'z', 1.5);
        }
      };
      if (typeof opts.render === 'function') { opts.render(api); }
    }
    if (canvas) {
      canvas.addEventListener('pointerdown', function(ev) {
        dragging = true;
        lastX = ev.clientX;
        lastY = ev.clientY;
        if (canvas.setPointerCapture) { try { canvas.setPointerCapture(ev.pointerId); } catch (_) {} }
        if (canvas.style) { canvas.style.cursor = 'grabbing'; }
      });
      canvas.addEventListener('pointermove', function(ev) {
        if (!dragging) { return; }
        const dx = ev.clientX - lastX;
        const dy = ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        yaw -= dx * 0.011;
        pitch = Math.max(-1.45, Math.min(1.45, pitch + dy * 0.011));
        redraw();
      });
      function stopDrag() {
        dragging = false;
        if (canvas.style) { canvas.style.cursor = 'grab'; }
      }
      canvas.addEventListener('pointerup', stopDrag);
      canvas.addEventListener('pointercancel', stopDrag);
      if (opts.wheelZoom) {
        canvas.addEventListener('wheel', function(ev) {
          ev.preventDefault();
          distance = Math.max(2.6, Math.min(14, distance + (ev.deltaY > 0 ? 0.35 : -0.35)));
          redraw();
        }, { passive: false });
      }
    }
    window.addEventListener('resize', redraw);
    window.addEventListener('cheatsheet-theme-change', redraw);
    setTimeout(redraw, 0);
    return {
      redraw: redraw,
      setAngles: function(nextYaw, nextPitch) {
        if (typeof nextYaw === 'number') { yaw = nextYaw; }
        if (typeof nextPitch === 'number') { pitch = Math.max(-1.45, Math.min(1.45, nextPitch)); }
        redraw();
      }
    };
  }
`;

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
    `<meta name="color-scheme" content="${theme}" />`,
    "<style>",
    `:root { color-scheme: ${theme}; --cs-bg: ${palette.bg}; --cs-surface: ${palette.surface}; --cs-fg: ${palette.fg}; --cs-muted: ${palette.muted}; --cs-border: ${palette.border}; --cs-accent: ${palette.accent}; --cs-danger: ${palette.danger}; --cs-blue: ${palette.blue}; --cs-emerald: ${palette.emerald}; --cs-amber: ${palette.amber}; --cs-rose: ${palette.rose}; --cs-violet: ${palette.violet}; --cs-cyan: ${palette.cyan}; }`,
    'html, body { margin: 0; padding: 0; background: var(--cs-surface); color: var(--cs-fg); overflow: hidden; font-family: "Interlude Variable", "Interlude", system-ui, -apple-system, sans-serif; }',
    "#cs-sandbox-root { display: flow-root; width: 100%; box-sizing: border-box; }",
    "#cs-sandbox-root > :only-child { margin: 0; border-radius: 0; border-width: 0; }",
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
    "    const h = root ? Math.ceil(Math.max(root.scrollHeight, root.getBoundingClientRect().height)) : document.documentElement.scrollHeight;",
    "    if (h > 0) { post({ type: 'resize', height: Math.min(Math.max(h, 120), 1400) }); }",
    "  }",
    SANDBOX_3D_HELPERS_JS,
    "  window.cheatsheetSandbox = {",
    "    sendPrompt: function(text) {",
    "      if (typeof text === 'string' && text.trim().length > 0) {",
    "        post({ type: 'send_prompt', text: text.trim() });",
    "      }",
    "    },",
    "    reportHeight: reportHeight,",
    "    theme: readTheme,",
    "    setupCanvas: setupCanvas,",
    "    createScene3D: createScene3D",
    "  };",
    "  window.addEventListener('message', function(ev) {",
    "    const d = ev.data;",
    "    if (d && d.source === 'cheatsheet-host' && d.type === 'theme' && d.palette) {",
    "      const r = document.documentElement.style;",
    "      document.documentElement.style.colorScheme = d.theme === 'dark' ? 'dark' : 'light';",
    "      r.setProperty('--cs-bg', d.palette.bg);",
    "      r.setProperty('--cs-surface', d.palette.surface);",
    "      r.setProperty('--cs-fg', d.palette.fg);",
    "      r.setProperty('--cs-muted', d.palette.muted);",
    "      r.setProperty('--cs-border', d.palette.border);",
    "      r.setProperty('--cs-accent', d.palette.accent);",
    "      r.setProperty('--cs-danger', d.palette.danger);",
    "      r.setProperty('--cs-blue', d.palette.blue);",
    "      r.setProperty('--cs-emerald', d.palette.emerald);",
    "      r.setProperty('--cs-amber', d.palette.amber);",
    "      r.setProperty('--cs-rose', d.palette.rose);",
    "      r.setProperty('--cs-violet', d.palette.violet);",
    "      r.setProperty('--cs-cyan', d.palette.cyan);",
    "      window.dispatchEvent(new CustomEvent('cheatsheet-theme-change'));",
    "    }",
    "  });",
    widget.jsFunctions,
    widget.jsExpressions,
    "  (function() {",
    "    const root = document.getElementById('cs-sandbox-root');",
    "    if (typeof ResizeObserver === 'function' && root) { new ResizeObserver(reportHeight).observe(root); }",
    "  })();",
    "  requestAnimationFrame(reportHeight);",
    "  window.addEventListener('load', reportHeight);",
    "  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(reportHeight); }",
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
  if (data.source !== "cheatsheet-sandbox" || data.frameId !== expectedFrameId) {
    return null;
  }

  const msgType = data.type;
  if (msgType === "resize") {
    const height = data.height;
    if (typeof height === "number" && Number.isFinite(height)) {
      return {
        type: "resize",
        height: Math.min(Math.max(Math.round(height), 120), 1400),
      };
    }

    return null;
  }

  if (msgType === "send_prompt") {
    const text = data.text;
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
