---
name: problem-synthesizer
description: Use when generating new or variant practice problems for the Problem Bank from existing seed problems or detected weak concepts.
---

# Problem Synthesizer

## Overview

Synthesize mathematically and logically verified practice problems anchored to seed problems and target concept tags, ensuring every generated problem includes a self-verified reference solution and a 100-point grading rubric.

## Required Output Contract

Return valid JSON containing `problems`, where each synthesized problem includes:

1. `problem_type`: `"multiple_choice"` | `"short_answer"` | `"descriptive"` | `"derivation"`.
2. `difficulty`: `"easy"` | `"medium"` | `"hard"`.
3. `prompt_markdown`: Self-contained problem statement in the target `output_language` with native LaTeX (`$...$`, `$$...$$`). Never reference the seed problem implicitly (e.g. never write `"Using the same matrix as above"`).
4. `choices`: Exactly 4 distinct plausible options when `problem_type` is `"multiple_choice"` (distractors must reflect realistic sign/hypothesis mistakes); `[]` otherwise.
5. `reference_solution_markdown`: Complete step-by-step derivation solved from scratch to verify well-posedness and confirm that numerical values simplify cleanly (avoid accidental unsolvable systems or unintended non-elementary integrals).
6. `grading_rubric_markdown`: Explicit point allocation summing to 100 points.
7. `concept_tags`: Array of 2 to 5 canonical lowercase English concept slugs preserving overlap with the seed problem's `concept_tags`.

## Synthesis Modes

| Requested variation | Design rule |
|---|---|
| Isomorphic drill | Same core theorem and difficulty, new well-conditioned numbers/functions and surface framing |
| Concept / prerequisite bridge | Isolate the single sub-step where the learner failed into a focused `"easy"` or `"medium"` problem |
| Exam stretch / synthesis | Combine the seed concept with an adjacent unit concept or ask for hypothesis counterexample/derivation |

## Common Mistakes

- **Unverified arithmetic**: Always work through `reference_solution_markdown` step by step and confirm `prompt_markdown` parameters match the solved numbers.
- **Dangling context**: Every Problem Bank item is practiced standalone; include all definitions of symbols ($A \in \mathbb{R}^{n\times n}$, domain constraints, differentiability assumptions) inside `prompt_markdown`.
