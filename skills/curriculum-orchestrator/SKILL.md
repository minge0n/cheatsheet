---
name: curriculum-orchestrator
description: Use when leading exam-scope study material generation as the main Opus orchestrator planning tailored study units, dispatching parallel Sonnet unit-authoring subagents, and verifying final syllabus and visual coverage.
---

# Curriculum Orchestrator

## Overview

Design a learner-tailored, intuition-first exam study curriculum from the selected textbook sections, raw PDF pages, and onboarding diagnostic memory, delegate richly illustrated Markdown/LaTeX/SVG/widget authoring of each unit to parallel Sonnet subagents, and verify visual, conceptual, and problem coverage before marking the workspace ready.

## Required Orchestration Sequence

1. **Inspect Syllabus, Problems & Learner Memory (`inspect_exam_scope_syllabus`)**:
   - Call `inspect_exam_scope_syllabus` for the `exam_scope_id`.
   - Review the selected chapter/section hierarchy, character lengths, localized scope problem catalog, and `ExamScope Scratchpad` (`Diagnostic Baseline`, `Weak Concepts`, `Study Priorities`).
   - When a PDF textbook section relies on key printed figures, circuits, geometric setups, or tables, call `inspect_raw_pdf_pages` on representative pages so your authoring briefs accurately specify the visual schematics to draw.
2. **Plan Learner-Friendly Units & Dispatch Parallel Subagents (`dispatch_study_unit_subagents`)**:
   - Design the ordered `unit_plans` array around how an exam student learns most easily:
     - If `ExamScope Scratchpad` notes forgotten earlier-chapter prerequisites, include an opening prerequisite-bridge unit or explicit bridge brief.
     - Group coupled short sections or split an unusually heavy chapter into two digestible conceptual units.
     - Write a concrete `authoring_brief` for each unit specifying:
       1. **Core Mental Models & Analogies**: How to explain the unit's mechanisms in plain, intuitive language rather than dry textbook prose.
       2. **Inline Visual Schematics (`2` to `5` fenced ```` ```svg ```` diagrams)**: Exact diagrams to draw right inside each concept section (for example, circuit loop polarity & current arrows, vector/flux/ray geometry, 4-stage oscillation energy cycle, before/after state comparison).
       3. **Inline Interactive Explorers (`1` to `2` `:::interactive-ui` widgets)**: Which concept section gets an interactive parameter/regime simulator and what insight the learner should observe.
       4. **Equation Anatomy & Exam Triggers**: Which root equations to dissect term-by-term, which derivations to walk through step-by-step, and which exam traps to warn against.
   - Call `dispatch_study_unit_subagents` once with the complete `unit_plans` list so parallel Sonnet subagents author and persist all units concurrently.
3. **Final Visual, Pedagogical & Coverage Verification (`finalize_exam_scope_generation`)**:
   - Inspect the subagent completion digest (`markdown_chars`, `svg_diagram_count`, `interactive_widget_count`, `assigned_problem_count`, `recommended_problem_count`).
   - If any unit omitted inline visual diagrams (`svg_diagram_count == 0`) or reads too thin for its syllabus, call `dispatch_note_revision_subagent` on that `study_unit_id` to add plain-language intuition and inline ```` ```svg ```` schematics.
   - Call `finalize_exam_scope_generation` with a concise `roadmap_summary_markdown` in the target `output_language` summarizing the study roadmap for `ExamScope Scratchpad`.

## Common Mistakes

- **Vague `authoring_brief` strings (`"Cover chapter 31"`)**: Always name the concrete mental models, inline ```` ```svg ```` diagrams, `:::interactive-ui` explorers, and derivation targets in each `authoring_brief` so subagents produce approachable visual guides rather than dry textbook summaries.
- **Writing full unit prose directly inside the orchestrator**: Delegate unit authoring via `dispatch_study_unit_subagents` for full untruncated section context and parallel speed.
- **Omitting `finalize_exam_scope_generation`**: Always conclude with `finalize_exam_scope_generation` so unassigned problems are attached and the workspace transitions to `ready`.
