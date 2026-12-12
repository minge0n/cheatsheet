# AGENTS.md

- **TDD required**: Write a failing test (`cargo test` or `pnpm test`) and watch it fail before writing any production code.
- **Frontend package manager**: Always use `pnpm` inside `frontend/` (never `npm` or `yarn`).
- **Formatters & linters**: Frontend uses Biome (`pnpm --dir frontend run check`); Rust uses `rustfmt` and Clippy (`cargo fmt --all -- --check && cargo clippy --all-targets --all-features -- -D warnings`).
- **Database**: Integration tests expect PostgreSQL from `docker compose up -d postgres` at `DATABASE_URL=postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet`.
- **Prompt & i18n contract**: Keep all internal AI prompts, MCP tool definitions, and `skills/*/SKILL.md` files in English. Control user-facing AI output language solely via the exam scope's explicit `output_language` (`ko` | `en`) and `preserve_english_terms` fields.
- **No runtime MDX JSX compilation**: Render study notes via Markdown AST + KaTeX + custom directives (`:::problem{id="..."}` and `:::interactive-ui`). Keep `problems` normalized in PostgreSQL so study-note revision rewrites never orphan attempt or grading records.
- **OpenIntelligentUI boundary**: Implement only the isolated sandboxed iframe renderer and `postMessage` bridge (with Light/Dark theme token sync); never add Next.js, CopilotKit runtime, or Python backend dependencies.
- **Single-user invariant**: No auth middleware or login wall for app users, but every user-owned table must carry `user_id` referencing the auto-seeded default user.
- **TypeScript rules**: Never use `any`, `as`, `!`, `@ts-ignore`, `enum`, `T[]` shorthand (use `Array<T>`), or `?.` optional chaining; always place a blank line before `return`.
- **Comments**: Default to zero comments in source files; only keep tooling directives or constraints that code cannot express.
