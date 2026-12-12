---
name: open-intelligent-ui
description: Use when building interactive visual explanations, parameter explorers, graphs, step simulators, or flashcards inside chat replies or study-unit notes.
---

# OpenIntelligentUI Widget Authoring

## Overview

Generate self-contained, sandboxed interactive HTML/CSS/JS widgets that adapt seamlessly to both Light and Dark themes and communicate with the host workspace only through the validated sandbox bridge.

## Payload Contract

Whether calling the `render_interactive_ui` MCP tool in chat or embedding a JSON block inside `:::interactive-ui ... :::` in study notes, provide an object with these fields:

- `title` (string, required): Short widget header shown in the sandbox frame bar.
- `initialHeight` (integer, required): Initial pixel height between `200` and `560`.
- `css` (string, required): Scoped styles using ONLY host theme CSS custom properties for colors (never hardcode white `#fff` backgrounds or `#000` text).
- `html` (string, required): Body fragment markup only (no `<!DOCTYPE>`, `<html>`, `<head>`, or external CDN `<script src>` tags).
- `jsFunctions` (string, optional): Named helper functions and event handlers.
- `jsExpressions` (string, optional): Initialization statements executed after `html` and `jsFunctions` mount.

## Host Theme Tokens & Sandbox Bridge

Always style surfaces, borders, text, and canvas drawings using these pre-injected CSS variables (read via `getComputedStyle(document.documentElement)` when drawing on `<canvas>`):

| Token | Role |
|---|---|
| `var(--cs-bg)` | Widget root background |
| `var(--cs-surface)` | Card / control bar background |
| `var(--cs-fg)` | Primary text & axes label color |
| `var(--cs-muted)` | Secondary caption & gridline color |
| `var(--cs-border)` | Control & card border color |
| `var(--cs-accent)` | Primary curve, active state, & highlight color |
| `var(--cs-danger)` | Error, tangent/contrast curve, or warning highlight |

Available host bridge helpers inside widget JavaScript:
- `window.cheatsheetSandbox.sendPrompt(text)`: Sends a follow-up question from the widget into the right-hand AI tutor chat.
- `window.cheatsheetSandbox.reportHeight()`: Notifies the host iframe to resize smoothly after dynamic DOM expansion.

## Example

```json
{
  "title": "Derivative Secant-to-Tangent Explorer",
  "initialHeight": 300,
  "css": ".wrap{background:var(--cs-surface);color:var(--cs-fg);border:1px solid var(--cs-border);border-radius:10px;padding:12px;font-family:system-ui,sans-serif}.row{display:flex;gap:12px;align-items:center;margin-bottom:8px}canvas{width:100%;height:200px;display:block}",
  "html": "<div class=\"wrap\"><div class=\"row\"><label>h = <strong id=\"hOut\">1.00</strong></label><input id=\"hIn\" type=\"range\" min=\"0.05\" max=\"2\" step=\"0.05\" value=\"1\" /></div><canvas id=\"cv\" width=\"460\" height=\"200\"></canvas></div>",
  "jsFunctions": "function draw(){const h=parseFloat(document.getElementById('hIn').value);document.getElementById('hOut').textContent=h.toFixed(2);const cv=document.getElementById('cv');const ctx=cv.getContext('2d');const st=getComputedStyle(document.documentElement);ctx.clearRect(0,0,cv.width,cv.height);ctx.strokeStyle=st.getPropertyValue('--cs-accent').trim()||'#3b82f6';ctx.lineWidth=2;ctx.beginPath();for(let i=0;i<=100;i++){const x=-1+4*(i/100);const y=x*x;const px=30+(x+1)*100;const py=180-y*18;if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}ctx.stroke();const x0=1,y0=1,x1=1+h,y1=x1*x1,m=(y1-y0)/h;ctx.strokeStyle=st.getPropertyValue('--cs-danger').trim()||'#ef4444';ctx.beginPath();for(const dx of [-1.2,2.2]){const x=x0+dx,y=y0+m*dx;const px=30+(x+1)*100,py=180-y*18;if(dx<0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}ctx.stroke();}",
  "jsExpressions": "document.getElementById('hIn').addEventListener('input', draw); window.addEventListener('cheatsheet-theme-change', draw); draw();"
}
```
