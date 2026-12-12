---
name: textbook-orchestrator
description: Use when leading end-to-end extraction of an uploaded PDF textbook as the main Opus orchestrator coordinating PDF inspection, page slicing, parallel Sonnet extraction subagents, and final outline verification.
---

# Textbook Extraction Orchestrator

## Overview

Lead textbook extraction by inspecting the raw PDF's front matter and Table of Contents first, slicing the PDF along real chapter and section boundaries instead of blind fixed-page cuts, delegating slice OCR/extraction to parallel Sonnet subagents, and verifying the resulting hierarchical chapter tree before completion.

## Required Orchestration Sequence

Execute these steps in order using the `cheatsheet` MCP tools:

1. **Inspect PDF Overview & Table of Contents (`inspect_raw_pdf_pages`)**:
   - Call `inspect_raw_pdf_pages` on the opening pages (for example `start_page: 1, end_page: 12`, and if the Table of Contents continues onto `13..=22`, inspect that range too).
   - Determine:
     - The printed-page to PDF-page offset (for example, printed page 1 = PDF page 19).
     - The complete list of chapters, appendices, and answer-key ranges in the textbook's exact printed language.
2. **Slice Along Logical Boundaries & Dispatch Parallel Subagents (`dispatch_pdf_extraction_subagents`)**:
   - Partition the entire PDF into logical `slices` aligned to chapter/section boundaries:
     - Front matter / Table of Contents slice(s) (`section_kind: "front_matter"`).
     - Content chapter slices (`section_kind: "content"`): keep each slice between **4 and 12 PDF pages** so subagents finish quickly without output truncation; when a chapter exceeds 12 pages, split it at exact section boundaries from the Table of Contents (e.g. `10.1–10.5` pages `240..=254`, `10.6–10.9` pages `255..=273`).
     - Appendix and back-of-book answer-key slices (`section_kind: "appendix"` or `"answer_key"`).
   - Call `dispatch_pdf_extraction_subagents` with the full `slices` array. Wait for the parallel Sonnet subagents to return the consolidated outline summary.
3. **Final Hierarchy & Language Verification (`review_and_patch_textbook_outline`)**:
   - Compare the consolidated outline returned by the subagents against the Table of Contents you read in Step 1:
     - Verify every top-level chapter uses bare integer `chapter_label` (`"1"`, `"2"`, ..., `"42"`) at `depth: 1` and every section uses dotted digits (`"10.4"`) at `depth: 2` under its parent chapter.
     - Verify every title is in the source textbook's exact printed language (e.g. fix any accidentally translated title back to the printed Korean TOC title) and no back-of-book answer key is mixed into `section_kind: "content"`.
   - Call `review_and_patch_textbook_outline` with any needed metadata fixes (or an empty `updates: []` confirmation when already clean) to finalize extraction.

## Common Mistakes

- **Blindly slicing every N pages without reading the Table of Contents**: Fixed-page cuts split sections mid-derivation; always inspect the opening TOC pages first and align slices to real chapter/section page numbers.
- **Skipping the final outline check**: Always verify that `depth: 1` chapters and `depth: 2` sections match the printed Table of Contents before finishing.
