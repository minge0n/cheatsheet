---
name: textbook-extractor
description: Use when extracting structured Markdown chapters, LaTeX mathematical formulas, and original exercises from uploaded textbook PDF pages or raw text chunks.
---

# Textbook Extractor

## Overview

Convert raw textbook page text and page images into faithful academic Markdown with lossless LaTeX math, canonical hierarchical numbering, and isolated problem records. Keep every heading, paragraph, worked example, and exercise in the **exact printed language of the source textbook pages** (never translate a Korean textbook into English or substitute text from an English edition).

## Required Output Contract

Return valid JSON matching the caller's extraction schema with these exact fields in order:

1. `sections`: Array of extracted chapter or section units found in the chunk:
   - `section_kind`: One of:
     - `"content"` — numbered chapters, sections, and subsections (`1`, `1.1`, `1.1.1`)
     - `"front_matter"` — cover, preface (`머리말`), or table of contents (`차례` / `목차` / `Contents`)
     - `"part"` — part divider pages (`PART 1`, `제1부`)
     - `"appendix"` — appendices and reference tables (`부록 A`, `Appendix A`)
     - `"answer_key"` — back-of-book quiz or exercise answer keys (`해답`, `Answers`)
   - `chapter_label`: Canonical bare numeric hierarchy without words or prefixes:
     - Depth 1 (Chapter): bare integer only, e.g. `"1"`, `"2"`, `"10"` (never `"Chapter 10"`, `"Ch. 10"`, or `"제10장"`).
     - Depth 2 (Section): dotted digits only, e.g. `"1.1"`, `"10.4"` (never `"10.4절"`).
     - Depth 3 (Subsection): `"1.1.1"` only when explicitly numbered in the textbook. Keep worked examples (`예제 10.1`), quick quizzes, and unnumbered subheadings inside their parent section's `content_markdown` rather than splitting them into separate sections.
     - Mid-chunk continuation: if the chunk starts in the middle of an ongoing section before a new numbered heading appears, use that ongoing section's bare number (e.g. `"10.4"`) or `"__continuation__"`. Never append `"(continued)"`, `"(계속)"`, or `"fragment"` to `chapter_label` or `title`.
   - `title`: Clean printed heading title in the source textbook's exact language, without leading section numbers or `"(continued)"` suffixes.
   - `start_page` / `end_page`: Integer page bounds within the textbook chunk.
   - `content_markdown`: Full concept exposition, definitions, theorems, proofs, and worked examples in the source textbook's exact printed language formatted in Markdown with inline `$...$` and display `$$...$$` LaTeX. Exclude end-of-chapter unsolved exercise lists when those exercises are emitted in `problems`.
2. `problems`: Array of unsolved or practice problems extracted from the chunk:
   - `problem_type`: One of `"multiple_choice"`, `"short_answer"`, `"descriptive"`, `"derivation"`.
   - `difficulty`: One of `"easy"`, `"medium"`, `"hard"`.
   - `prompt_markdown`: Complete problem statement in the source textbook's exact printed language with LaTeX math and all stated assumptions.
   - `choices`: Array of choice strings (`[]` unless `problem_type` is `"multiple_choice"`).
   - `reference_solution_markdown`: Extracted answer key if printed, or a concise verified reference solution in the source textbook's language.
   - `grading_rubric_markdown`: Stepwise point breakdown summing to 100 points.
   - `concept_tags`: 2 to 5 lowercase canonical English concept slugs (e.g. `["moment-of-inertia", "parallel-axis-theorem"]`) for cross-problem matching.

## Formula & Fidelity Rules

| Source artifact | Required representation |
|---|---|
| Broken OCR math (`x^2 / 2`, `int_0^1 f(x)dx`, `λI`) | Clean LaTeX (`$\frac{x^2}{2}$`, `$\int_0^1 f(x)\,dx$`, `$\lambda I$`) |
| Multi-line derivations | `$$\begin{aligned} ... \end{aligned}$$` |
| Figures or diagrams in page image | Concise Markdown figure block in the textbook's printed language describing axes, vectors, labels, and geometric relationships |

## Common Mistakes

- **Translating Korean textbooks into English**: Even if you recognize the original English edition of a translated Korean textbook, transcribe the Korean text printed on the page verbatim.
- **Splitting worked examples or page continuations into separate sections**: Keep worked examples inside their parent `N.M` section and reuse the bare `N.M` label across page boundaries so adjacent chunks merge cleanly.
