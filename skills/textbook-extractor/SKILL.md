---
name: textbook-extractor
description: Use when extracting word-for-word verbatim Markdown chapters, LaTeX formulas, figure-and-caption bounding boxes for image cropping, and verbatim exercises from uploaded textbook PDF pages or raw text chunks.
---

# Textbook Extractor

## Overview

Convert textbook PDF page images and raw page text into a **lossless, word-for-word verbatim digital archive** of the original book:
1. Preserve **100% of printed prose, worked examples, captions, and problem statements word-for-word** in the exact printed language of the source pages (never summarize, paraphrase, condense, or translate).
2. Convert printed mathematical expressions into lossless inline `$...$` and display `$$...$$` LaTeX.
3. Detect **every printed figure, circuit, graph, photograph, geometric diagram, and exercise illustration** along with its printed caption and normalized `0..1000` bounding box (`bbox_1000`) so the backend crops the exact figure + caption image from the raw PDF and embeds it inline.

## Required Output Contract

Return valid JSON matching the caller's extraction schema with these exact fields:

1. `figures`: Array of all visual figures, diagrams, circuits, graphs, or problem illustrations appearing on the attached PDF page images:
   - `figure_key`: Unique ASCII identifier within this chunk, e.g. `"fig_31_1"`, `"fig_p31_11"`, `"fig_p2_1"`.
   - `page_number`: Exact integer **PDF page number** taken from the prompt's `Image #K corresponds to PDF Page N` table (never use the book's corner folio number when it differs from the PDF page number).
   - `figure_label`: Exact printed label verbatim, e.g. `"Figure 31.1"`, or the Korean/localized printed figure number on the page (`""` if unlabeled).
   - `caption_markdown`: **Exact word-for-word verbatim printed caption text** accompanying the figure, with math formatted in `$...$` (`""` if the illustration has no printed caption text).
   - `bbox_1000`: 4-integer array `[xmin, ymin, xmax, ymax]` in `0..=1000` normalized page coordinates (`[0, 0]` = top-left corner of the full page image, `[1000, 1000]` = bottom-right corner) tightly enclosing **both the visual figure/diagram AND its printed caption block** without cutting off axis labels, arrows, or caption lines.
2. `sections`: Array of chapter or section units found in the chunk:
   - `section_kind`: `"content"` | `"front_matter"` | `"part"` | `"appendix"` | `"answer_key"`.
   - `chapter_label`: Canonical bare numeric hierarchy without words or prefixes:
     - Depth 1 (Chapter): bare integer only (`"1"`, `"31"`).
     - Depth 2 (Section): dotted digits only (`"1.1"`, `"31.2"`).
     - Depth 3 (Subsection): `"1.1.1"` only when explicitly numbered. Keep worked examples, quick quizzes, and unnumbered subheadings inside their parent section's `content_markdown` verbatim.
     - Mid-chunk continuation before a new numbered heading: reuse that ongoing section's bare number (e.g. `"31.2"`) or `"__continuation__"`. Never append `"(continued)"`.
   - `title`: Exact printed heading title without leading section numbers or `"(continued)"`.
   - `start_page` / `end_page`: PDF page bounds within the chunk.
   - `content_markdown`: **Complete word-for-word verbatim transcription** of the printed section text, definitions, theorems, proofs, derivations, tables, and worked examples with `$...$` / `$$...$$` LaTeX. At the exact position where an extracted figure belongs, place its placeholder token on its own line:
     ```markdown
     {{figure:fig_31_1}}
     ```
     Exclude end-of-chapter unsolved exercise lists from `content_markdown` when those exercises are emitted in `problems`.
3. `problems`: Array of unsolved or practice exercises extracted from the chunk:
   - `problem_type`: `"multiple_choice"` | `"short_answer"` | `"descriptive"` | `"derivation"`.
   - `difficulty`: `"easy"` | `"medium"` | `"hard"`.
   - `prompt_markdown`: **100% word-for-word verbatim printed problem statement**, including the printed problem number, difficulty/category markers, every sentence, symbol, numerical value, unit, and all sub-parts `(a)`, `(b)`, `(c)`. If the problem has an associated diagram or figure (e.g. `Figure P31.11`), include that figure in `figures` and place `{{figure:fig_p31_11}}` on its own line inside `prompt_markdown`!
   - `choices`: Verbatim choice strings when `problem_type` is `"multiple_choice"`; `[]` otherwise.
   - `reference_solution_markdown`: Verbatim printed answer if printed on the page or answer key; otherwise `""` (do not fabricate unprinted prose).
   - `grading_rubric_markdown`: Verbatim printed rubric/scoring note if printed; otherwise `""`.
   - `concept_tags`: 2 to 5 lowercase ASCII concept slugs (e.g. `["self-inductance", "rl-circuit"]`).

## Common Mistakes

- **Summarizing or paraphrasing long pages**: Never condense paragraphs, skip worked examples, or rewrite problem wording; transcribe the original sentences verbatim.
- **Describing figures only in words instead of emitting `figures` + `bbox_1000` + `{{figure:...}}`**: Always emit `bbox_1000` covering both the graphic and its printed caption so the actual textbook image is cropped and embedded.
- **Using printed book folio numbers instead of the PDF page number in `figures[].page_number`**: Always match `page_number` to `Image #K corresponds to PDF Page N` in the prompt.
- **Emitting a `{{figure:<key>}}` placeholder without a matching entry in `figures`**: Every `{{figure:<key>}}` token referenced anywhere in `sections[].content_markdown` or `problems[].prompt_markdown` MUST have a corresponding object with that exact `figure_key` and `bbox_1000` in the same chunk's `figures` array.
- **Translating Korean textbooks into English**: Transcribe the exact language printed on the page word-for-word.
