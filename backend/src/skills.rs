use anyhow::Context;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutputLanguage {
    Ko,
    En,
}

impl OutputLanguage {
    pub fn from_db(code: &str) -> Self {
        match code {
            "en" => Self::En,
            _ => Self::Ko,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::Ko => "ko",
            Self::En => "en",
        }
    }
}

#[derive(Debug, Clone)]
pub struct PromptLanguageContract {
    pub output_language: OutputLanguage,
    pub preserve_english_terms: bool,
}

#[derive(Debug, Clone)]
pub struct LoadedSkill {
    pub name: String,
    pub description: String,
    pub body: String,
}

pub fn load_skill(skills_dir: &Path, skill_name: &str) -> anyhow::Result<LoadedSkill> {
    let skill_path = skills_dir.join(skill_name).join("SKILL.md");
    let raw = fs::read_to_string(&skill_path)
        .with_context(|| format!("missing skill file at {}", skill_path.display()))?;

    let trimmed = raw.trim_start();
    let after_open = trimmed
        .strip_prefix("---\n")
        .or_else(|| trimmed.strip_prefix("---\r\n"))
        .context("SKILL.md must start with YAML frontmatter `---`")?;

    let (frontmatter, body) = after_open
        .split_once("\n---\n")
        .or_else(|| after_open.split_once("\r\n---\r\n"))
        .context("SKILL.md missing closing YAML frontmatter `---`")?;

    let mut parsed_name = None;
    let mut parsed_description = None;

    for line in frontmatter.lines() {
        if let Some(rest) = line.strip_prefix("name:") {
            parsed_name = Some(rest.trim().trim_matches('"').trim_matches('\'').to_string());
        } else if let Some(rest) = line.strip_prefix("description:") {
            parsed_description = Some(rest.trim().trim_matches('"').trim_matches('\'').to_string());
        }
    }

    let name = parsed_name.context("SKILL.md frontmatter missing `name`")?;
    let description = parsed_description.context("SKILL.md frontmatter missing `description`")?;

    Ok(LoadedSkill {
        name,
        description,
        body: body.trim().to_string(),
    })
}

pub fn compose_extractor_system_prompt(skills: &[LoadedSkill]) -> String {
    let mut sections = Vec::new();
    sections.push(
        "You are a lossless, word-for-word VERBATIM academic textbook extraction agent. Preserve 100% of the printed textbook body, worked examples, problem statements, and figure captions without summarizing, paraphrasing, or translating, while converting math into clean LaTeX and locating every figure + caption bounding box for cropping.".to_string(),
    );
    sections.push(
        "## Source Textbook Word-for-Word VERBATIM Preservation Contract\n- Transcribe every `title`, `content_markdown`, `prompt_markdown`, `choices`, `caption_markdown`, and printed `reference_solution_markdown` **word-for-word VERBATIM in the exact printed language of the source textbook pages**.\n- NEVER summarize, condense, paraphrase, reorder, or omit paragraphs, worked examples, tables, or exercise sub-questions.\n- Extract every unsolved problem statement (`prompt_markdown` and `choices`) verbatim word-for-word including original problem numbers, tags, conditions, symbols, numerical values, and units. Do not invent synthetic prose inside `prompt_markdown`; if no answer is printed in the chunk, leave `reference_solution_markdown` and `grading_rubric_markdown` as empty strings `\"\"`.\n- If a page is printed in Korean, output 100% verbatim Korean text; NEVER translate Korean pages into English or substitute text from an English edition.\n- Keep JSON schema keys, `section_kind` enum values, `chapter_label` numeric identifiers (`1`, `1.1`, `1.1.1`), `figure_key` identifiers, and `concept_tags` slugs in canonical ASCII.".to_string(),
    );
    for skill in skills {
        sections.push(format!(
            "## Active Domain Skill: `{}`\n{}",
            skill.name, skill.body
        ));
    }
    sections.join("\n\n")
}

pub fn markdown_formula_contract_section() -> &'static str {
    r#"## Cheatsheet Markdown, LaTeX & Directive Formula Contract
All study notes, chat replies, problem statements, and grading feedback render through Cheatsheet's Markdown AST + KaTeX + custom directive engine (never runtime MDX/JSX):
1. **LaTeX Mathematics**:
   - Inline math: `$f(x) = \int_0^x g(t)\,dt$`.
   - Display math: `$$\begin{aligned} ... \end{aligned}$$` or `$$\begin{pmatrix} ... \end{pmatrix}$$`.
   - Hangul inside `\text{...}` in formulas is natively supported and automatically rendered in the UI typeface alongside KaTeX math glyphs.
   - Never emit JSX/MDX `import` statements or `<CustomComponent />` tags.
2. **Normalized Problem Embed Formula**:
   ```markdown
   :::problem{id="<PROBLEM_UUID>"}
   :::
   ```
   Reference existing/scope problems exclusively via `:::problem{id="<PROBLEM_UUID>"}` on its own line closed by `:::` so student solution photos, transcriptions, and grading records stay normalized across document revisions.
3. **Primary Interactive & 3D Sandboxed Visualization Formula (`OpenIntelligentUI` — Prefer Over Static Drawings!)**:
   ```markdown
   :::interactive-ui
   {"title":"Widget Title","initialHeight":360,"css":"...","html":"...","jsFunctions":"...","jsExpressions":"..."}
   :::
   ```
   Place a single valid JSON object inside `:::interactive-ui` and `:::` (no `<!DOCTYPE html>` or nested code fences). Style widget surfaces, text, and borders with host Light/Dark CSS variables (`var(--cs-bg)`, `var(--cs-surface)`, `var(--cs-fg)`, `var(--cs-muted)`, `var(--cs-border)`), and use distinct, high-contrast chromatic visualization colors (`var(--cs-accent)`, `var(--cs-danger)`, `var(--cs-blue)`, `var(--cs-emerald)`, `var(--cs-amber)`, `var(--cs-rose)`, `var(--cs-violet)`, `var(--cs-cyan)`, plus translucent `rgba(...)` fills) so multiple 3D vectors, curves, fields, and phases are immediately distinguishable at a glance.
   Every `:::interactive-ui` sandbox pre-injects `window.cheatsheetSandbox` with:
   - `window.cheatsheetSandbox.createScene3D(canvas, { yaw, pitch, distance, scale, wheelZoom, render(api) })`: Zero-boilerplate **mouse & touch drag-to-rotate 3D engine** (`api.axes3D(len, labels)`, `api.arrow3D(from, to, color, label, width)`, `api.line3D(a, b, color, width, dash)`, `api.polyline3D(pts, color, width, closed, dash)`, `api.polygon3D(pts, fill, stroke, width)`, `api.sphere3D(center, radius, fill, stroke)`, `api.label3D(pt, text, color, dx, dy)`, `api.project([x,y,z])`) returning `{ redraw, setAngles }`. Actively use `createScene3D` whenever 3D vectors, fields, coils, waves, cross products, planes, or 3D surfaces appear!
   - `window.cheatsheetSandbox.setupCanvas(canvas)`: HiDPI Retina 2D canvas scaler returning `{ ctx, width, height, dpr }`.
   - `window.cheatsheetSandbox.theme()`: Returns live `{ bg, surface, fg, muted, border, accent, danger, blue, emerald, amber, rose, violet, cyan, series }` color strings tuned for both Light and Dark themes.
   - `window.cheatsheetSandbox.sendPrompt(text)` and `window.cheatsheetSandbox.reportHeight()`.
4. **Lightweight Secondary 2D Schematic Formula (Fenced `svg`)**:
   ````markdown
   ```svg
   <svg viewBox="0 0 560 180" xmlns="http://www.w3.org/2000/svg">...</svg>
   ```
   ````
   Use fenced ```` ```svg ```` (`currentColor`, `var(--primary)`, `var(--destructive)`, `var(--muted-foreground)`, `var(--border)`, `var(--muted)`) only for compact flat 2D schematics when interactivity, animation, or 3D rotation does not apply; prefer `:::interactive-ui` whenever spatial 3D perspective, sliders, or time evolution makes a concept easier to grasp."#
}

pub fn compose_system_prompt(
    base_role_english: &str,
    skills: &[LoadedSkill],
    language: &PromptLanguageContract,
    user_scratchpad: Option<&str>,
    exam_scratchpad: Option<&str>,
) -> String {
    let mut sections = Vec::new();
    sections.push(base_role_english.trim().to_string());

    let lang_directive = match language.output_language {
        OutputLanguage::Ko => {
            let term_rule = if language.preserve_english_terms {
                "When introducing or emphasizing technical terms, annotate canonical English technical terms in parentheses on first mention (for example, `고유값(Eigenvalue)`)."
            } else {
                "Write natural Korean academic prose without redundant parenthetical English translations unless unavoidable."
            };
            format!(
                "## Explicit Output Language Contract\n- Target Output Language: Korean (`ko`).\n- Write every user-facing explanation, diagnostic question, problem statement, rubric comment, and interactive widget label in Korean.\n- {term_rule}\n- Keep LaTeX math syntax, directive identifiers (`:::problem{{id=\"...\"}}`, `:::interactive-ui`), and JSON keys strictly in canonical ASCII/English."
            )
        }
        OutputLanguage::En => {
            "## Explicit Output Language Contract\n- Target Output Language: English (`en`).\n- Write every user-facing explanation, diagnostic question, problem statement, rubric comment, and interactive widget label in clear academic English.\n- Keep LaTeX math syntax, directive identifiers (`:::problem{id=\"...\"}`, `:::interactive-ui`), and JSON keys strictly in canonical ASCII/English.".to_string()
        }
    };
    sections.push(lang_directive);
    sections.push(markdown_formula_contract_section().to_string());

    for skill in skills {
        sections.push(format!(
            "## Active Domain Skill: `{}`\n{}",
            skill.name, skill.body
        ));
    }

    if let Some(user_mem) = user_scratchpad.map(str::trim).filter(|s| !s.is_empty()) {
        sections.push(format!(
            "## Global User Memory Scratchpad\n```markdown\n{user_mem}\n```"
        ));
    }

    if let Some(exam_mem) = exam_scratchpad.map(str::trim).filter(|s| !s.is_empty()) {
        sections.push(format!(
            "## Exam Scope Memory Scratchpad\n```markdown\n{exam_mem}\n```"
        ));
    }

    sections.join("\n\n")
}
