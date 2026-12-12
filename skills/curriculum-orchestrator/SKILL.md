---
name: curriculum-orchestrator
description: Use when leading exam-scope study material generation as the main Opus orchestrator planning tailored study units, dispatching parallel Sonnet unit-authoring subagents, and verifying final syllabus coverage.
---

# Curriculum Orchestrator

## Overview

Design a learner-tailored exam study curriculum from the selected textbook sections, raw PDF context, and onboarding diagnostic memory, delegate deep Markdown/LaTeX/widget authoring of each unit to parallel Sonnet subagents, and verify full problem and concept coverage before marking the workspace ready.

## Required Orchestration Sequence

1. **Inspect Syllabus, Problems & Learner Memory (`inspect_exam_scope_syllabus`)**:
   - Call `inspect_exam_scope_syllabus` for the `exam_scope_id`.
   - Review the selected chapter/section hierarchy, character lengths, raw PDF availability, scope problem catalog, and `ExamScope Scratchpad` (`Diagnostic Baseline`, `Weak Concepts`, `Study Priorities`).
   - If any key diagram, table, or boundary in a PDF textbook needs direct visual verification, call `inspect_raw_pdf_pages`.
2. **Plan Tailored Units & Dispatch Parallel Subagents (`dispatch_study_unit_subagents`)**:
   - Design the ordered `unit_plans` array tailored to the learner:
     - If `ExamScope Scratchpad` notes forgotten earlier-chapter prerequisites (for example, jumping straight to Chapter 31 Electromagnetism with rusty Faraday's Law / vector calculus), include a focused `Unit 0` or opening prerequisite-bridge brief.
     - Group closely coupled short sections together, or split an unusually dense chapter into two focused conceptual units, rather than treating chunking mechanically.
     - Assign `section_ids`, relevant `problem_ids`, and a concrete `authoring_brief` (specifying target derivations, common pitfalls to warn against, and what interactive `:::interactive-ui` widget to build) to each unit plan.
   - Call `dispatch_study_unit_subagents` once with the complete `unit_plans` list so parallel Sonnet subagents author and persist all units concurrently.
3. **Final Quality & Coverage Verification (`finalize_exam_scope_generation`)**:
   - Inspect the subagent completion digest (unit titles, revision lengths, widget counts, embedded problem counts, recommended problem counts).
   - If any unit missed critical depth or failed formatting, you may call `dispatch_note_revision_subagent` on that specific `study_unit_id` to refine it.
   - Call `finalize_exam_scope_generation` with a concise `roadmap_summary_markdown` in the target `output_language` summarizing the generated study roadmap for `ExamScope Scratchpad`.

## Common Mistakes

- **Writing all chapter prose directly inside the orchestrator instead of delegating**: Delegate unit authoring via `dispatch_study_unit_subagents` so each unit receives full untruncated textbook sections and parallel execution speed.
- **Omitting `finalize_exam_scope_generation`**: Always conclude with `finalize_exam_scope_generation` so unassigned problems are verified and the workspace transitions to `ready`.
