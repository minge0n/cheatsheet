# cheatsheet

An AI-centric exam study workspace built with **Rust (Axum + SQLx)**, **React (React Router + shadcn/ui + pnpm)**, **PostgreSQL**, and the local **Claude CLI / Agent runtime**.

## Core Features

1. **Streamlined Local Claude Onboarding**:
   - Automatic detection of local `claude` CLI installation and authentication (`claude auth status`) with one-click browser sign-in (`claude auth login`) or runtime API key fallback directly from the web UI.
2. **Parallel Textbook Extraction**:
   - Upload PDF, Markdown, or plain-text textbooks.
   - Bounded parallel Claude workers (Semaphore-controlled) extract chapter hierarchies, lossless LaTeX equations (`$...$`, `$$...$$`), standalone Markdown text files, and original exercises.
3. **Multi-Textbook Exam Scopes & Diagnostic Onboarding Chat**:
   - Combine sections or page ranges across multiple textbooks into a single exam scope.
   - Explicitly configure AI output language (`ko` / `en`) and canonical English technical-term annotations (`고유값(Eigenvalue)`) per exam scope while keeping all internal prompts and skills 100% in English.
   - Pre-study diagnostic onboarding chat verifies actual prerequisite recall (especially when studying later chapters out of order) and records baseline gaps into the scope's memory scratchpad.
4. **Split-Screen Study Workspace**:
   - **Left Pane**: Revision-versioned Markdown study notes (`v1`, `v2`, ...) + native KaTeX math + sandboxed **OpenIntelligentUI** interactive HTML/CSS/JS widgets (synced with Light & Dark themes) + inline problem cards (showing all problems by default with dynamic recommended-problem badges) + floating drag-to-ask selection toolbar.
   - **Multi-Photo & Text Solution Grading**: Upload multiple photos of handwritten solutions alongside typed/LaTeX answers, inspect your uploaded photo gallery next to the AI's LaTeX handwriting transcription, and automatically transition focus to the right-hand AI chat panel for line-by-line feedback (`2번째 사진 3번째 줄...`).
   - **Right Pane**: Collapsible multi-session AI tutor chat capable of interactive Generative UI responses and reshaping the left-pane study notes into new switchable revisions tailored to your weak spots.
5. **Dynamic Recommendations & Problem Bank**:
   - Mistakes detected during grading automatically promote related unsolved problems in the exam scope to recommended status.
   - Synthesize new or variant practice problems from existing seed problems directly into the persistent **Problem Bank** and attach them to study units on demand.
6. **Two-Tier Scratchpad Memory & Curated Domain Skills**:
   - User-global and ExamScope-specific Markdown scratchpads editable by both the AI tutor (via local MCP tools) and the learner in the UI.
   - Six dedicated domain skills under [`skills/`](./skills) (`textbook-extractor`, `level-diagnostician`, `study-note-author`, `open-intelligent-ui`, `solution-grader`, `problem-synthesizer`) enforce consistent pedagogical and structural output.

## Quick Start

### Option A: Docker Compose

Ensure your host machine is signed into Claude Code (`claude auth login`) or provide `ANTHROPIC_API_KEY`:

```bash
cp .env.example .env
docker compose up --build -d
```

Open `http://localhost:3000`.

### Option B: Local Development (`cargo` + `pnpm`)

```bash
# 1. Start PostgreSQL
docker compose up -d --wait postgres

# 2. Run the Rust backend (port 8080)
cargo run -p cheatsheet-backend

# 3. Run the React frontend (port 5173, proxies /api to :8080)
pnpm --dir frontend install
pnpm --dir frontend dev
```

## Running Tests (TDD)

```bash
# Backend integration & unit tests (requires Postgres container running)
cargo test

# Frontend unit/component tests, strict TypeScript check, and production bundle
pnpm --dir frontend run typecheck
pnpm --dir frontend test
pnpm --dir frontend run build
```

## License & Mandatory CLA

- Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE).
- All external Pull Requests require signing our [Contributor License Agreement (CLA)](./CLA.md) via PR comment — see [CONTRIBUTING.md](./CONTRIBUTING.md).
