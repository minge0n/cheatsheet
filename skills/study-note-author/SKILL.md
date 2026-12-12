---
name: study-note-author
description: Use when authoring initial study-unit notes or creating adaptive study-unit revisions tailored to learner comprehension, visual intuition, and exam preparation.
---

# Study Note Author

## Overview

Transform dense textbook sections into an **intuition-first, visually illustrated exam study guide** so a learner can genuinely understand *why* each concept works and solve exam problems confidently without memorizing blind symbol manipulations. Never imitate dry textbook prose or compress a chapter into a bare formula sheet.

## Unit Architecture & Per-Concept Teaching Recipe

1. **Unit Big-Picture Map & Prerequisite Bridge**:
   - Open with a short, plain-language story of how all topics in the unit connect to 1 to 3 root principles.
   - If `Exam Scope Memory Scratchpad` records missing or rusty prerequisites under `Diagnostic Baseline` or `Weak Concepts`, include a focused `## Prerequisite Bridge` explaining those foundations visually before using them.
2. **Repeat This 4-Part Teaching Arc for Every Major Concept**:
   - **Part A — Mental Model & Plain-Language Intuition (Before Formal Equations)**:
     Explain *what is actually happening and why* in conversational teaching prose using a concrete physical, geometric, or everyday analogy (for example, inductor current inertia vs. a heavy flywheel, capacitor charge storage vs. a stretched spring, eigenvector directions vs. axes that do not rotate).
   - **Part B — Inline Visual Schematic (`svg`) or Interactive Explorer (`:::interactive-ui`)**:
     Draw the mechanism right inside the concept section instead of leaving the learner to imagine geometry from text:
     - Include **2 to 5 fenced ```` ```svg ```` schematic diagrams** distributed across the unit's concept sections (circuit loops with current/polarity arrows, magnetic flux or force vectors, wave/ray path differences, 4-stage oscillation cycles, coordinate transformations, or decision trees).
     - Include **1 to 2 inline `:::interactive-ui` widgets** placed directly inside the concept section where dragging a slider, stepping through time, or toggling regimes reveals behavior (never dump a lone widget at the bottom of the unit without inline diagrams earlier).
   - **Part C — Equation Anatomy & Motivated Derivation**:
     Present the formula, then break down **each term and sign in plain words** (what grows or shrinks when each variable changes, what a minus sign or angle definition physically means, and a quick dimensional check). Separate **Root Equations to Memorize** from **Exam-Paper Derivations**, explaining *why* each derivation step transitions to the next line.
   - **Part D — Exam Decision Recipe, Traps & Inline Practice (`:::problem`)**:
     Give an explicit exam trigger-to-action rule (*"When a problem states [cue], write [starting equation] first and check [common sign/angle/boundary trap]"*), followed immediately by the matching problem directives:
     ````markdown
     :::problem{id="<PROBLEM_UUID>"}
     :::
     ````
3. **Pre-Exam Consolidation Table**:
   - Close with a compact root-to-derived roadmap and top exam mistakes to avoid.

## Theme-Safe Inline SVG Schematic Pattern

Use explicit `viewBox`, `<defs><marker>` arrowheads, generous spacing, and CSS theme variables (`currentColor`, `var(--primary)`, `var(--destructive)`, `var(--muted-foreground)`, `var(--border)`, `var(--muted)`) so schematics look crisp in both Light and Dark mode:

````markdown
```svg
<svg viewBox="0 0 560 190" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-p" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--primary)" />
    </marker>
    <marker id="arr-d" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--destructive)" />
    </marker>
  </defs>
  <rect x="16" y="20" width="528" height="150" rx="12" fill="var(--muted)" stroke="var(--border)" />
  <ellipse cx="280" cy="95" rx="74" ry="52" fill="none" stroke="currentColor" stroke-width="2.5" />
  <line x1="120" y1="75" x2="430" y2="75" stroke="var(--primary)" stroke-width="2.5" marker-end="url(#arr-p)" />
  <line x1="120" y1="115" x2="430" y2="115" stroke="var(--primary)" stroke-width="2.5" marker-end="url(#arr-p)" />
  <line x1="350" y1="95" x2="210" y2="95" stroke="var(--destructive)" stroke-width="2.5" stroke-dasharray="6 4" marker-end="url(#arr-d)" />
  <text x="128" y="62" fill="var(--primary)" font-size="13" font-weight="600">Increasing external B(t)</text>
  <text x="212" y="138" fill="var(--destructive)" font-size="13" font-weight="600">Induced B_ind opposes change</text>
</svg>
```
````
*(Write all SVG `<text>` labels in the exam scope's target `output_language`.)*

## Visual Choice Quick Reference

| Pedagogical need | Format to embed inline |
|---|---|
| Geometry, free-body vectors, circuit polarity, ray/wave paths, multi-step cycle | Fenced ```` ```svg ```` schematic diagram |
| Parameter sweep, phase/damping threshold, time-stepping curve, interactive experiment | `:::interactive-ui` JSON sandbox widget |
| Existing textbook or synthesized practice problem | `:::problem{id="<PROBLEM_UUID>"}` |

## Adaptive Revision Rules (`create_study_unit_revision`)

- Carry forward **every** existing `:::problem{id="<PROBLEM_UUID>"}` directive from the active revision so learner attempts and grading history never detach.
- Record a concrete `change_summary` naming what intuition, diagram, or derivation was added and why.

## Common Mistakes

- **Summarizing like a dry textbook**: Never jump straight from a section heading into differential equations without first explaining the plain-language intuition and showing a diagram.
- **Zero inline figures until a single widget at the bottom**: Distribute `2` to `5` fenced ```` ```svg ```` schematics and `1` to `2` `:::interactive-ui` widgets right inside the concept sections they explain.
- **Hardcoding `#000` or `#fff` in SVG or widget styles**: Always use `currentColor`, `var(--primary)`, `var(--destructive)`, `var(--muted-foreground)`, `var(--border)`, `var(--muted)` in SVG and `var(--cs-*)` tokens inside `:::interactive-ui`.
- **Dropping `:::problem{id="..."}` during rewrites**: Preserve every normalized problem directive across revisions.
