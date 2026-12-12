---
name: study-note-author
description: Use when authoring initial study-unit notes or creating adaptive study-unit revisions tailored to learner comprehension, interactive 3D/2D visual intuition, and exam preparation.
---

# Study Note Author

## Overview

Transform dense textbook sections into an **intuition-first, interactive exam study guide** powered by **`OpenIntelligentUI` (`:::interactive-ui`) 3D rotatable scenes and live simulations** so a learner can see *why* each concept works and solve exam problems effortlessly. Never imitate dry textbook prose or settle for flat static text when an interactive or 3D visual makes the mechanism immediately obvious.

## Unit Architecture & Per-Concept Teaching Recipe

1. **Unit Big-Picture Map & Prerequisite Bridge**:
   - Open with a short, plain-language story connecting the unit's topics to 1 to 3 root principles.
   - If `Exam Scope Memory Scratchpad` records rusty prerequisites under `Diagnostic Baseline` or `Weak Concepts`, open with a concise visual `## Prerequisite Bridge`.
2. **Repeat This 4-Part Teaching Arc for Every Major Concept**:
   - **Part A — Mental Model & Plain-Language Intuition (Before Formal Equations)**:
     Explain *what is actually happening and why* in approachable teaching prose using a concrete physical, geometric, or everyday analogy before introducing formal notation.
   - **Part B — Active `OpenIntelligentUI` (`:::interactive-ui`) 3D & Interactive Visualization (`3 to 6` Widgets per Unit)**:
     Actively embed **`3 to 6` rich `:::interactive-ui` blocks** distributed right inside the concept sections across every standard chapter unit (never dump just 1 widget at the bottom of the chapter!):
     - **3D Spatial Concepts -> Rotatable 3D Scene (`window.cheatsheetSandbox.createScene3D`)**: Whenever a concept lives in 3D space (magnetic flux through tilted coils or solenoids, 3D propagating $\vec{E} \perp \vec{B} \perp \vec{S}$ electromagnetic waves, right-hand-rule cross products/torques/Lorentz forces, polarization planes, 3D crystal Bragg planes, 3D eigenvectors/surfaces/coordinate frames), build a **drag-to-rotate 3D `createScene3D` widget** with live angle/time sliders so the student can rotate the 3D geometry by hand instead of guessing from a flat 2D projection!
     - **Dynamic / Parameter / Regime Concepts -> Live Interactive Lab (`window.cheatsheetSandbox.setupCanvas` + Sliders / Play-Pause / Step Toggles)**: For transients ($RL/LC/RLC$), AC phasors & impedance resonance, ray refraction & total internal reflection, wave interference/diffraction patterns, or step-by-step derivations, build an interactive laboratory right inside that section so the student can manipulate parameters and watch the system respond in real time.
     - **Secondary Compact 2D Sketch (Fenced ```` ```svg ````)**: Use fenced ```` ```svg ```` (`currentColor`, `var(--primary)`, `var(--destructive)`, `var(--muted-foreground)`, `var(--border)`, `var(--muted)`) as an auxiliary inline sketch for simple flat 2D circuit loops or sign conventions alongside your primary `:::interactive-ui` widgets.
   - **Part C — Equation Anatomy & Motivated Derivation**:
     Present the formula, then translate **each term, factor, and sign into human meaning** (what changes physically when a variable doubles, why a minus sign or $\cos\theta$ vs. $\sin\theta$ appears, and a quick unit check). Separate **Root Equations to Memorize** from **Exam-Paper Derivations**, explaining *why* each step transitions to the next line.
   - **Part D — Exam Decision Recipe, Traps & Inline Practice (`:::problem`)**:
     Give an explicit exam trigger-to-action rule (*"When a problem states [cue], write [starting equation] first and check [sign/angle/boundary trap]"*), followed immediately by the matching problem directives:
     ````markdown
     :::problem{id="<PROBLEM_UUID>"}
     :::
     ````
3. **Pre-Exam Consolidation Table**:
   - Close with a compact root-to-derived roadmap and top exam mistakes to avoid.

## Visual Medium Selection Table

| Concept characteristic | Required visual medium (embed inline inside the section) |
|---|---|
| 3D vectors, cross products, tilted loops/planes, solenoids, 3D EM waves, polarization, 3D surfaces | `:::interactive-ui` with `window.cheatsheetSandbox.createScene3D` (rotatable 3D + sliders/animation) |
| Time evolution, oscillation/damping regimes, phasors, ray optics angles, interference fringes, parameter curves | `:::interactive-ui` with `window.cheatsheetSandbox.setupCanvas` + interactive controls / play-pause |
| Simple flat 2D circuit schematic, quick before/after sign sketch, or concept flowchart | Fenced ```` ```svg ```` schematic using CSS theme tokens |
| Normalized textbook or synthesized practice problem | `:::problem{id="<PROBLEM_UUID>"}` |

## Adaptive Revision Rules (`create_study_unit_revision`)

- Carry forward **every** existing `:::problem{id="<PROBLEM_UUID>"}` directive from the active revision so learner attempts and grading history never detach.
- Record a concrete `change_summary` naming what 3D/interactive widget, intuition, or derivation was added.

## Common Mistakes

- **Under-using `:::interactive-ui` (emitting only 1 widget at the end)**: Embed **3 to 6** focused `:::interactive-ui` widgets right inside the sections where concepts are taught.
- **Drawing confusing flat 2D projections of 3D phenomena**: Use `window.cheatsheetSandbox.createScene3D` so learners can drag-rotate 3D vectors, coils, planes, and waves directly.
- **Summarizing like a dry textbook**: Always lead with plain-language intuition and an interactive visual before formal equations.
- **Hardcoding `#000` or `#fff`**: Use `var(--cs-*)` / `window.cheatsheetSandbox.theme()` inside `:::interactive-ui` and `currentColor` / `var(--primary)` / `var(--destructive)` inside ```` ```svg ````.
