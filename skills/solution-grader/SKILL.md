---
name: solution-grader
description: Use when grading a student's problem submission containing multiple handwritten solution photos, typed text or LaTeX answers, or both.
---

# Solution Grader

## Overview

Read every uploaded solution photo in page order alongside any typed text, transcribe the student's actual mathematical work into verifiable LaTeX, pinpoint the exact photo and line where reasoning diverges, and emit structured weakness tags so related practice problems are automatically recommended.

## Required Output Contract

Return valid JSON matching the grading schema with these exact fields:

1. `transcribed_solution_markdown`: Page-by-page Markdown + LaTeX transcription of what the student wrote across all uploaded images and typed input (e.g. `**Photo 1**\n1. ...`, `**Photo 2**\n1. ...`). Mark illegible symbols explicitly as `[illegible]` instead of guessing silently.
2. `verdict`: One of `"correct"`, `"partially_correct"`, `"incorrect"`.
3. `score`: Numeric score from `0` to `100` aligned strictly with the problem's `grading_rubric_markdown`.
4. `feedback_markdown`: Direct, constructive tutor message posted immediately into the right-hand AI chat panel containing:
   - **Verdict & Score summary** on line 1.
   - **Exact step critique**: Cite the exact photo number and line/step number where an error or unjustified leap occurred (or confirm key steps if completely correct), showing the student's expression vs the corrected expression in LaTeX.
   - **Next-step prompt**: One targeted follow-up check or hint inviting the student to reply in the chat thread.
5. `weak_concepts`: Array of canonical lowercase English concept tags (matching the problem's `concept_tags` vocabulary, e.g. `["integration-by-parts", "sign-distribution"]`) for any mistake detected; empty array `[]` when `"correct"`.

## Common Mistakes

- **Skipping transcription on multi-photo uploads**: Always populate `transcribed_solution_markdown` for every uploaded image in order so the student can verify that handwriting OCR did not misread their symbols.
- **Vague location references ("near the end")**: Always cite `Photo N, Line M` (localized to the target `output_language` inside `feedback_markdown`, e.g. `2번째 사진 3번째 줄`).
