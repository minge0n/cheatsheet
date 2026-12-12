# cheatsheet

An AI-centric exam study workspace built with **Rust**, **React (React Router + shadcn/ui)**, **PostgreSQL**, and the local **Claude CLI / Agent runtime**.

## Highlights

- **Streamlined Local Claude Onboarding**: Instant health & authentication verification against the local `claude` CLI (`claude auth status` / guided login & setup) so open-source self-hosters can start immediately.
- **Parallel Textbook Extraction**: Upload PDF or Markdown/text textbooks and extract structured chapters, native LaTeX formulas, and original problems with bounded parallel Claude workers.
- **Multi-Textbook Exam Scopes & Diagnostic Onboarding**: Combine sections across multiple textbooks, explicitly configure output language (`en` / `ko` with optional English technical term annotations), and run an initial diagnostic chat that checks prerequisite mastery before generating tailored materials.
- **Split-Screen Study Workspace**:
  - **Left Pane**: Revision-tracked concept notes + native KaTeX/LaTeX + embedded **OpenIntelligentUI** sandboxed interactive widgets + problem cards (all problems shown by default, with dynamic recommended-problem badges) + drag-to-ask selection toolbar.
  - **Multi-Photo & Text Solution Grading**: Upload multiple photos of handwritten work alongside text/LaTeX answers; submitting opens the right AI panel directly with step-by-step feedback and solution review.
  - **Right Pane**: Collapsible multi-session AI tutor chat supporting adaptive study-note rewrites (saved as switchable revisions) and interactive Generative UI responses.
- **Problem Bank & Variant Generator**: Automatically promotes related problems when weaknesses are detected and generates new practice problems from existing ones into a persistent Problem Bank.
- **Two-Tier Scratchpad Memory & Curated AI Skills**: User-level and ExamScope-level editable Markdown scratchpads paired with task-specific AI skills (`skills/`) for consistent extraction, grading, UI generation, and problem synthesis.
- **Light & Dark Mode + Bilingual (`en` / `ko`) UI**.

## Tech Stack

- **Backend**: Rust (Axum, Tokio, SQLx, local MCP server + `claude` CLI `stream-json` runtime)
- **Frontend**: React, React Router, TypeScript, Tailwind CSS, shadcn/ui, KaTeX, Sandboxed Generative UI (`OpenIntelligentUI` protocol)
- **Database & Deployment**: PostgreSQL, Docker Compose

## License & Contributing

- Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE).
- External contributions require signing our [Contributor License Agreement (CLA)](./CLA.md) — see [CONTRIBUTING.md](./CONTRIBUTING.md) for instructions.
