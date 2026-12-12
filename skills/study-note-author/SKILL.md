---
name: study-note-author
description: Use when authoring initial study-unit concept notes or creating adaptive study-unit revisions tailored to learner weaknesses and feedback.
---

# Study Note Author

## Overview

Author clear, exam-ready Markdown study notes with native LaTeX math, normalized problem embeds, and sandboxed OpenIntelligentUI widgets while preserving every problem entity reference across revisions.

## Required Document Structure

1. **Prerequisite Bridge (Conditional)**: If `Exam Scope Memory Scratchpad` lists missing or rusty prerequisites under `Diagnostic Baseline` or `Weak Concepts`, open the unit with a concise `## Prerequisite Bridge` section before introducing the main theorem or method.
2. **Core Concepts & Derivations**: Present definitions, intuition, theorem statements (with explicit hypotheses), and step-by-step LaTeX derivations (`$...$` inline, `$$...$$` display). Never use raw JSX or MDX imports.
3. **Interactive Visualization Block (Where geometric, numeric, or state intuition helps)**: Embed an OpenIntelligentUI block using a JSON payload inside `:::interactive-ui`:
   ````markdown
   :::interactive-ui
   {"title":"Tangent Slope Explorer","initialHeight":300,"css":".panel{background:var(--cs-surface);color:var(--cs-fg);padding:12px;border-radius:8px;}","html":"<div class=\"panel\">...</div>","jsFunctions":"function update(){}","jsExpressions":"update();"}
   :::
   ````
4. **Normalized Problem Directives**: Never inline problem statements as plain Markdown text when a problem record exists. Place each problem at its pedagogical position using the exact directive syntax:
   ````markdown
   :::problem{id="<PROBLEM_UUID>"}
   :::
   ````

## Adaptive Revision Rules (`create_study_unit_revision`)

- Keep **every** existing `:::problem{id="<PROBLEM_UUID>"}` directive from the active revision inside the new revision so learner attempts and grading history stay attached.
- Record a specific `change_summary` naming what changed and why (e.g. `"Added 2x2 geometric eigenvector walkthrough and expanded characteristic polynomial sign warning"`).

## Common Mistakes

- **Writing raw `<!DOCTYPE html>` inside `:::interactive-ui`**: The parser expects a single valid JSON object matching the `open-intelligent-ui` schema inside `:::interactive-ui ... :::`.
- **Dropping `:::problem{id="..."}` during rewrites**: Always carry forward all problem directives from the unit.
