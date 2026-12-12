---
name: curriculum-orchestrator
description: Use when leading exam-scope study material generation as the main Opus orchestrator planning tailored study units, dispatching parallel Sonnet unit-authoring subagents, and verifying final interactive/3D visual and syllabus coverage.
---

# Curriculum Orchestrator

## Overview

Design a learner-tailored, intuition-first exam study curriculum from the selected textbook sections, raw PDF pages, and onboarding diagnostic memory, delegate richly interactive Markdown/LaTeX/`OpenIntelligentUI` (3D & 2D) authoring of each unit to parallel Sonnet subagents, and verify interactive widget density, conceptual clarity, and problem coverage before marking the workspace ready.

## Required Orchestration Sequence

1. **Inspect Syllabus, Problems & Learner Memory (`inspect_exam_scope_syllabus`)**:
   - Call `inspect_exam_scope_syllabus` for the `exam_scope_id`.
   - Review the selected chapter/section hierarchy, character lengths, localized scope problem catalog, and `ExamScope Scratchpad` (`Diagnostic Baseline`, `Weak Concepts`, `Study Priorities`).
   - When a PDF textbook section contains key printed figures, 3D geometries, circuits, or tables, call `inspect_raw_pdf_pages` on representative pages so your authoring briefs accurately target them.
2. **Plan Interactive, Learner-Friendly Units & Dispatch Parallel Subagents (`dispatch_study_unit_subagents`)**:
   - Design the ordered `unit_plans` array around making exam studying genuinely intuitive:
     - If `ExamScope Scratchpad` notes forgotten earlier-chapter prerequisites, include an opening prerequisite-bridge unit or explicit bridge brief.
     - Group coupled short sections or split an unusually heavy chapter into two digestible conceptual units.
     - Write a concrete `authoring_brief` for each unit specifying:
       1. **Core Mental Models & Analogies**: Plain-language intuition explaining *why* each mechanism behaves as it does.
       2. **3 to 6 Inline `:::interactive-ui` (`OpenIntelligentUI`) Widgets**: Explicitly design **3 to 6** interactive widgets distributed across the unit's sections — specifically naming which widgets use **`window.cheatsheetSandbox.createScene3D` for drag-to-rotate 3D visualizations** (3D fields, coils, cross products, EM waves, polarized planes, Bragg crystal lattices, 3D surfaces) and which widgets provide **interactive animated / slider laboratories** (transients, phasors, ray tracing, interference patterns).
       3. **Supplementary 2D Schematics (```` ```svg ````) & Equation Anatomy**: Flat 2D circuit/sign sketches plus which root equations to dissect term-by-term and derive step-by-step.
   - Call `dispatch_study_unit_subagents` once with the complete `unit_plans` list so parallel Sonnet subagents author and persist all units concurrently.
3. **Final Interactive Density, Pedagogical & Coverage Verification (`finalize_exam_scope_generation`)**:
   - Inspect the subagent completion digest (`markdown_chars`, `interactive_widget_count`, `svg_diagram_count`, `assigned_problem_count`, `recommended_problem_count`).
   - Verify that standard chapter units actively leverage `OpenIntelligentUI` (`interactive_widget_count >= 3`); if any unit under-used interactive/3D widgets (`interactive_widget_count < 2`) or reads like a dry summary, call `dispatch_note_revision_subagent` on that `study_unit_id` to enrich it with 3D/interactive `:::interactive-ui` explorers.
   - Call `finalize_exam_scope_generation` with a concise `roadmap_summary_markdown` in the target `output_language` summarizing the study roadmap for `ExamScope Scratchpad`.

## Common Mistakes

- **Treating `:::interactive-ui` as a single token widget at the end of a unit**: Plan **3 to 6** focused `:::interactive-ui` widgets (including rotatable 3D `createScene3D` scenes!) distributed right inside the concept sections of every unit.
- **Vague `authoring_brief` strings (`"Cover chapter 33"`)**: Always name the exact 3D scenes, interactive simulators, mental models, and derivation targets in each `authoring_brief`.
- **Omitting `finalize_exam_scope_generation`**: Always conclude with `finalize_exam_scope_generation` so unassigned problems are attached and the workspace transitions to `ready`.
