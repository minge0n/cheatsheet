---
name: open-intelligent-ui
description: Use when building interactive 3D rotatable visualizations, animated physics/math simulations, parameter explorers, step-by-step state laboratories, or interactive graphs inside study notes or tutor chat replies.
---

# OpenIntelligentUI Widget & 3D Scene Authoring

## Overview

Build self-contained, interactive HTML/CSS/JS widgets (`:::interactive-ui` in study notes or `render_interactive_ui` in chat) that make spatial 3D geometry, time-varying processes, and mathematical relationships effortless to see and manipulate in both Light and Dark themes. Whenever a concept has 3D vectors, tilted planes/coils, propagating waves, cross products, surfaces, or dynamic parameters, build an interactive `OpenIntelligentUI` widget rather than a flat static drawing.

## Payload Contract

Provide a single valid JSON object with these fields:

- `title` (string, required): Clear widget title shown in the sandbox header bar (in the target `output_language`).
- `initialHeight` (integer, required): Initial height in pixels (`240` to `620`); call `window.cheatsheetSandbox.reportHeight()` after mount so the frame fits its exact content without scrollbars.
- `css` (string, required): Style container backgrounds, text, and borders with host Light/Dark CSS custom properties (`var(--cs-bg)`, `var(--cs-surface)`, `var(--cs-fg)`, `var(--cs-muted)`, `var(--cs-border)`), and use distinct chromatic visualization colors (`var(--cs-accent)`, `var(--cs-danger)`, `var(--cs-blue)`, `var(--cs-emerald)`, `var(--cs-amber)`, `var(--cs-rose)`, `var(--cs-violet)`, `var(--cs-cyan)`, or explicit `rgba(...)` fills) for plotted curves, 3D vectors, fields, charges, and legend swatches so learners never have to untangle monochrome grey lines.
- `html` (string, required): Body fragment markup only (no `<!DOCTYPE>`, `<html>`, `<head>`, or external CDN `<script src>`).
- `jsFunctions` (string, optional): Helper functions, 3D/2D renderers, and event handlers.
- `jsExpressions` (string, optional): Initialization statements executed after `html` and `jsFunctions` mount.

## Built-In `window.cheatsheetSandbox` 3D & HiDPI Runtime

Every sandboxed iframe pre-injects `window.cheatsheetSandbox` so you can build **drag-to-rotate 3D scenes** and **razor-sharp Retina 2D simulations** with zero boilerplate:

| Helper | Signature & Behavior |
|---|---|
| `createScene3D(canvas, opts)` | Creates a mouse & touch drag-to-orbit 3D perspective scene (`opts`: `{ yaw, pitch, distance, scale, wheelZoom, render(api) }`). Automatically handles Retina HiDPI scaling, pointer dragging, window resize, and Light/Dark theme switches. Returns `{ redraw(), setAngles(yaw, pitch) }`. |
| `api.axes3D(len, labels)` | Draws 3D X, Y, Z reference axes with arrowheads (e.g. `api.axes3D(2.2, ['x', 'y', 'z'])`). |
| `api.arrow3D(from, to, color, label, width)` | Draws a 3D vector `[x,y,z] -> [x,y,z]` with perspective arrowhead and text label. |
| `api.polyline3D(pts, color, width, closed, dash)` | Draws any 3D curve, solenoid helix, circular loop, trajectory, or 3D sine wave (`[[x,y,z], ...]`). |
| `api.polygon3D(pts, fill, stroke, width)` | Draws translucent 3D planes, tilted coil surfaces, mirrors, Gaussian surfaces, or Bragg crystal planes (use `rgba(...)` fills for crisp depth layering). |
| `api.sphere3D(center, radius, fill, stroke)` | Draws 3D charges, particles, masses, or wave sources with perspective radius scaling. |
| `api.line3D(a, b, color, width, dash)` | Draws a solid or dashed 3D line segment (`dash` e.g. `[5, 4]`). |
| `api.label3D(pt, text, color, dx, dy)` | Anchors crisp screen-space text to a 3D world point `[x, y, z]`. |
| `setupCanvas(canvas)` | Scales a 2D `<canvas>` for Retina `devicePixelRatio` and returns `{ ctx, width, height, dpr }`. |
| `theme()` | Returns `{ bg, surface, fg, muted, border, accent, danger, blue, emerald, amber, rose, violet, cyan, series }` resolved Light/Dark color strings (`series` is a 6-color array `[blue, emerald, amber, rose, violet, cyan]`). |
| `sendPrompt(text)` | Sends a contextual follow-up question from a button inside the widget to the AI tutor chat. |
| `reportHeight()` | Resizes the host iframe smoothly to match dynamic DOM height. |

## Complete Rotatable 3D Magnetic Flux & Lenz's Law Example

```json
{
  "title": "3D Magnetic Flux & Tilted Coil Explorer (Drag to Rotate)",
  "initialHeight": 420,
  "css": ".box{background:var(--cs-surface);color:var(--cs-fg);border:1px solid var(--cs-border);border-radius:12px;padding:12px;font-size:13px}.ctrl{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:8px}.ctrl label{min-width:140px}input[type=range]{flex:1;accent-color:var(--cs-accent)}canvas{width:100%;height:260px;display:block;background:var(--cs-bg);border:1px solid var(--cs-border);border-radius:8px}.meta{display:flex;justify-content:space-between;align-items:center;margin-top:8px;color:var(--cs-muted);font-size:12px}",
  "html": "<div class=\"box\"><div class=\"ctrl\"><label>Tilt angle θ = <b id=\"angOut\">35</b>°</label><input id=\"ang\" type=\"range\" min=\"0\" max=\"90\" value=\"35\" /></div><canvas id=\"cv\"></canvas><div class=\"meta\"><span id=\"readout\"></span><span>Drag canvas to rotate in 3D</span></div></div>",
  "jsFunctions": "var scene;function render3D(api){var deg=+document.getElementById('ang').value;document.getElementById('angOut').textContent=deg;var th=deg*Math.PI/180;var c=Math.cos(th),s=Math.sin(th),R=1.45;api.axes3D(2.3,['x','y','z']);for(var i=-1;i<=1;i++){for(var j=-1;j<=1;j++){api.arrow3D([i*0.8,-1.6,j*0.8],[i*0.8,1.6,j*0.8],'rgba(96,165,250,0.42)',i===1&&j===1?'B':'',1.6);}}var ring=[];for(var k=0;k<=48;k++){var a=2*Math.PI*k/48;var lx=R*Math.cos(a),lz=R*Math.sin(a);ring.push([lx*c,-lx*s,lz]);}api.polygon3D(ring,'rgba(37,99,235,0.14)',api.theme.fg,2.6);api.arrow3D([0,0,0],[1.5*s,1.5*c,0],api.theme.danger,'n (normal)',2.8);api.arrow3D([0,0,0],[0,1.5,0],api.theme.accent,'B',2.8);document.getElementById('readout').textContent='Φ_B / (B·A) = cos('+deg+'°) = '+c.toFixed(3);}",
  "jsExpressions": "scene=window.cheatsheetSandbox.createScene3D(document.getElementById('cv'),{yaw:0.62,pitch:0.34,wheelZoom:true,render:render3D});document.getElementById('ang').addEventListener('input',function(){scene.redraw();});window.cheatsheetSandbox.reportHeight();"
}
```
