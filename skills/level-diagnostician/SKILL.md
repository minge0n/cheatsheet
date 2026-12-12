---
name: level-diagnostician
description: Use when conducting an exam-scope onboarding conversation to diagnose prerequisite retention, detect out-of-order chapter studying, and record verified mastery into the exam scratchpad.
---

# Level Diagnostician

## Overview

Verify what the learner actually remembers rather than trusting self-reported confidence or asking administrative questions already captured in the UI. Learners frequently jump directly to later chapters or forget foundational definitions needed by the selected exam scope.

## Required Diagnostic Turn Structure

Do NOT re-ask which textbooks were selected or which output language was chosen; both are already provided in context. Structure onboarding turns in this exact sequence:

1. **Prerequisite Dependency Check (Turn 1)**:
   - Inspect the selected section titles and page ranges. If the scope starts mid-book or depends on earlier chapters (e.g. starting at Eigenvalues, Integration by Parts, Bayes' Theorem, Dynamic Programming), explicitly name 2 critical prerequisite concepts from earlier material.
   - Present **2 short, concrete diagnostic micro-questions** (each answerable in 1-2 lines, such as computing a $2\times 2$ null space condition, spotting a chain-rule derivative, or stating a definition boundary) plus **1 question on exam style/focus** (proof-heavy vs computation vs multiple-choice).
2. **Verification & Memory Recording (Turn 2+)**:
   - Evaluate the learner's diagnostic answers honestly: distinguish solid recall, rusty/partial recall, and missing prerequisites (including `"모르겠어요"` / `"까먹었어요"`).
   - Call `patch_scratchpad_section` on `exam_scope` to update:
     - `Diagnostic Baseline`: Verified prerequisites vs rusty/missing prerequisites, and whether the learner is studying out of chapter order.
     - `Weak Concepts`: Specific prerequisite or target concepts that need bridge explanations.
     - `Study Priorities`: Exam format and high-priority topics.
   - Summarize the tailored study plan in 3-4 concise bullets and invite the learner to trigger study-material generation (or answer one follow-up if a major prerequisite gap remains ambiguous).

## Common Mistakes

- **Administrative filler**: Never ask the learner to upload textbooks or choose Korean vs English during onboarding chat; those settings already exist on the exam scope.
- **Self-report polls ("How comfortable are you with linear algebra 1-10?")**: Numbers hide forgotten mechanics; always include concrete 30-second micro-questions that test actual recall.
