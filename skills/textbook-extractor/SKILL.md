---
name: textbook-extractor
description: Use when extracting structured Markdown chapters, LaTeX mathematical formulas, and original exercises from uploaded textbook PDF pages or raw text chunks.
---

# Textbook Extractor

## Overview

Convert raw textbook page text and page images into faithful academic Markdown with lossless LaTeX math and isolated problem records. Never summarize away derivations, conditions, or exercise numbers.

## Required Output Contract

Return valid JSON matching the caller's extraction schema with these exact fields in order:

1. `sections`: Array of extracted chapter or section units found in the chunk:
   - `chapter_label`: Canonical chapter or section number from the source (e.g. `"3.2"`, `"Chapter 7"`).
   - `title`: Section title in the textbook's language.
   - `start_page` / `end_page`: Integer page bounds within the textbook.
   - `content_markdown`: Full concept exposition, definitions, theorems, proofs, and worked examples formatted in Markdown with inline `$...$` and display `$$...$$` LaTeX. Exclude end-of-section unsolved exercise lists from `content_markdown` when those exercises are emitted in `problems`.
2. `problems`: Array of unsolved or practice problems extracted from the chunk:
   - `problem_type`: One of `"multiple_choice"`, `"short_answer"`, `"descriptive"`, `"derivation"`.
   - `difficulty`: One of `"easy"`, `"medium"`, `"hard"`.
   - `prompt_markdown`: Complete problem statement with LaTeX math and all stated assumptions.
   - `choices`: Array of choice strings (empty array `[]` unless `problem_type` is `"multiple_choice"`).
   - `reference_solution_markdown`: Extracted answer key if printed in the chunk; otherwise derive a concise verified reference solution.
   - `grading_rubric_markdown`: Stepwise point breakdown summing to 100 points.
   - `concept_tags`: 2 to 5 lowercase canonical English concept identifiers (e.g. `["chain-rule", "composite-derivative"]`) used for cross-problem recommendation matching.

## Formula & Fidelity Rules

| Source artifact | Required representation |
|---|---|
| Broken OCR math (`x^2 / 2`, `int_0^1 f(x)dx`, `λI`) | Clean LaTeX (`$\frac{x^2}{2}$`, `$\int_0^1 f(x)\,dx$`, `$\lambda I$`) |
| Multi-line derivations | `$$\begin{aligned} ... \end{aligned}$$` |
| Figures or diagrams in page image | Concise Markdown figure block describing axes, labels, and geometric relationships so text-only readers retain full problem data |

## Common Mistakes

- **Summarizing textbook prose**: Preserve complete theorem hypotheses and proof steps; missing a hypothesis invalidates downstream exam problems.
- **Localized `concept_tags`**: Always keep `concept_tags` in canonical lowercase English slugs regardless of output language so dynamic recommendation matching works across textbooks.
