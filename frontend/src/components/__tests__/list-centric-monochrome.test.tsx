/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { api } from "../../lib/api";
import { getThemePalette, type ResolvedTheme } from "../../lib/open-intelligent-ui-sandbox";
import type { ExamScopeRecord, ProblemWithAttempts, TextbookRecord } from "../../lib/types";
import { ProblemBankPage } from "../../pages/problem-bank-page";
import { ScopesPage } from "../../pages/scopes-page";
import { TextbooksPage } from "../../pages/textbooks-page";
import { alertVariants } from "../ui/alert";
import { badgeVariants } from "../ui/badge";
import { buttonVariants } from "../ui/button";
import { Dialog } from "../ui/dialog";

const indexCss = readFileSync(resolve(__dirname, "../../index.css"), "utf8");

const HUE_CLASS =
  /\b(?:blue|emerald|amber|red|green|sky|indigo|violet|rose|orange|yellow|lime|teal|cyan|purple|pink|fuchsia)-\d/;

function isNeutralHex(hex: string): boolean {
  const body = hex.replace("#", "");
  const full =
    body.length === 3
      ? body
          .split("")
          .map((c) => c + c)
          .join("")
      : body;
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);

  return r === g && g === b;
}

function themeBlock(selector: string): string {
  const start = indexCss.indexOf(`${selector} {`);
  const end = indexCss.indexOf("}", start);

  return indexCss.slice(start, end);
}

function makeProblem(index: number, overrides: Partial<ProblemWithAttempts>): ProblemWithAttempts {
  return {
    id: `prob-${index}`,
    origin: "textbook_extracted",
    textbook_id: "tb-1",
    exam_scope_id: null,
    study_unit_id: null,
    parent_problem_id: null,
    display_order: index,
    problem_type: "descriptive",
    difficulty: "medium",
    prompt_markdown: `문제 본문 ${index}`,
    choices: [],
    reference_solution_markdown: `모범 풀이 본문 ${index}`,
    grading_rubric_markdown: `채점 기준 본문 ${index}`,
    concept_tags: [],
    is_recommended: false,
    recommendation_reason: null,
    in_problem_bank: true,
    attempts: [],
    ...overrides,
  };
}

function makeTextbook(overrides: Partial<TextbookRecord>): TextbookRecord {
  return {
    id: "tb-1",
    user_id: "u1",
    title: "대학물리학",
    source_filename: "phys.pdf",
    source_format: "pdf",
    file_path: "/app/storage/phys.pdf",
    extracted_markdown_path: null,
    extraction_status: "completed",
    total_chunks: 10,
    completed_chunks: 10,
    error_message: null,
    ...overrides,
  };
}

function makeScope(overrides: Partial<ExamScopeRecord>): ExamScopeRecord {
  return {
    id: "scope-1",
    user_id: "u1",
    title: "물리 기말",
    description: "",
    output_language: "ko",
    preserve_english_terms: true,
    onboarding_completed: true,
    generation_status: "ready",
    onboarding_session_id: "onb-1",
    ...overrides,
  };
}

describe("Full B&W monochrome palette", () => {
  it("keeps every light and dark color token a pure neutral grey", () => {
    for (const selector of [":root", ".dark"]) {
      const hexes = themeBlock(selector).match(/#[0-9a-fA-F]{3,6}\b/g);
      expect(hexes).not.toBeNull();
      for (const hex of hexes === null ? [] : hexes) {
        expect({ selector, hex, neutral: isNeutralHex(hex) }).toEqual({
          selector,
          hex,
          neutral: true,
        });
      }
    }
  });

  it("keeps the OpenIntelligentUI sandbox surface tokens neutral monochrome", () => {
    const themes: Array<ResolvedTheme> = ["light", "dark"];
    for (const theme of themes) {
      const palette = getThemePalette(theme);
      const surfaceTokens = [
        palette.bg,
        palette.surface,
        palette.fg,
        palette.muted,
        palette.border,
      ];
      for (const value of surfaceTokens) {
        expect({ theme, value, neutral: isNeutralHex(value) }).toEqual({
          theme,
          value,
          neutral: true,
        });
      }
    }
  });

  it("expresses badge, alert and button status variants without colored hues", () => {
    const badgeStatuses: Array<"success" | "warning" | "destructive" | "accent"> = [
      "success",
      "warning",
      "destructive",
      "accent",
    ];
    for (const variant of badgeStatuses) {
      expect(badgeVariants({ variant })).not.toMatch(HUE_CLASS);
    }
    const alertStatuses: Array<"warning" | "destructive"> = ["warning", "destructive"];
    for (const variant of alertStatuses) {
      expect(alertVariants({ variant })).not.toMatch(HUE_CLASS);
    }
    expect(buttonVariants({ variant: "accent" })).not.toMatch(HUE_CLASS);
  });
});

describe("Balanced collapsed sidebar rail", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("cs.sidebar.default", "rail");
    vi.spyOn(api, "getUser").mockResolvedValue({
      id: "u1",
      handle: "default",
      display_name: "Default",
      ui_locale: "ko",
      theme: "system",
    });
    vi.spyOn(api, "getClaudeStatus").mockResolvedValue({
      cli_installed: true,
      cli_version: "2.1.346",
      authenticated: true,
      auth_method: "claude.ai",
      email: null,
      subscription_type: null,
      api_key_configured: false,
      setup_guidance: null,
    });
    vi.spyOn(api, "listExamScopes").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders uniform size-9 rail items with real class strings, symmetric icons and equal gap-1.5 stacks", async () => {
    render(
      <MemoryRouter initialEntries={["/scopes"]}>
        <App />
      </MemoryRouter>
    );

    const sidebar = await screen.findByTestId("app-sidebar");
    expect(sidebar).toHaveAttribute("data-mode", "rail");

    const nav = within(sidebar).getByRole("navigation", { name: "주 메뉴" });
    const utility = within(sidebar).getByTestId("sidebar-utility-stack");
    expect(nav.className).toContain("gap-1.5");
    expect(utility.className).toContain("gap-1.5");

    const railItems = [
      ...within(sidebar).getAllByRole("link"),
      ...within(utility).getAllByRole("button"),
    ];
    for (const item of railItems) {
      expect(item.className).toContain("size-9");
      expect(item.className).not.toContain("isActive");
      expect(item.className).not.toContain("=>");
    }

    const textbooksLink = within(sidebar).getByRole("link", { name: /교재/ });
    expect(textbooksLink.querySelector("svg.lucide-library")).toBeNull();
    expect(textbooksLink.querySelector("svg.lucide-book-copy")).not.toBeNull();

    const activeLink = within(sidebar).getByRole("link", { name: "시험범위" });
    expect(activeLink).toHaveAttribute("aria-current", "page");
  });
});

describe("Problem bank list-first detail view", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists problems as scannable rows and opens a detail sheet showing every part of the selected problem", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listExamScopes").mockResolvedValue([makeScope({})]);
    vi.spyOn(api, "listTextbooks").mockResolvedValue([makeTextbook({})]);
    vi.spyOn(api, "listProblemBank").mockResolvedValue({
      items: [
        makeProblem(1, {
          problem_type: "multiple_choice",
          choices: ["$x=1$", "$x=2$"],
          attempts: [
            {
              id: "att-1",
              problem_id: "prob-1",
              submitted_answer_markdown: "x=1",
              transcribed_solution_markdown: "",
              score: 7,
              max_score: 10,
              verdict: "partially_correct",
              feedback_markdown: "",
              weak_concepts: [],
              chat_session_id: "chat-1",
              feedback_message_id: "msg-1",
              images: [],
            },
          ],
        }),
        makeProblem(2, { origin: "ai_generated", difficulty: "hard" }),
      ],
      total: 2,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });

    render(
      <MemoryRouter>
        <ProblemBankPage locale="ko" />
      </MemoryRouter>
    );

    const list = await screen.findByTestId("problem-bank-list");
    expect(list.className).toContain("divide-y");
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(2);
    const firstRow = rows[0];
    if (firstRow === undefined) {
      throw new Error("Expected first problem row");
    }
    expect(within(firstRow).getByText("#1")).toBeInTheDocument();
    expect(within(firstRow).getByText("문제 본문 1")).toBeInTheDocument();
    expect(within(firstRow).getByText("대학물리학")).toBeInTheDocument();
    expect(within(firstRow).getByText("7/10")).toBeInTheDocument();
    expect(screen.queryByText("모범 풀이 본문 1")).toBeNull();

    await user.click(firstRow);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("문제 본문 1").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("모범 풀이 본문 1")).toBeInTheDocument();
    expect(within(dialog).getByText("채점 기준 본문 1")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("radio")).toHaveLength(2);
    expect(within(dialog).getByRole("heading", { name: "모범 답안 · 풀이" })).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "채점 기준표" })).toBeInTheDocument();
    expect(within(dialog).getByText("시험범위 단원에 추가")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /유사·변형 문제 생성/ })).toBeInTheDocument();

    expect(within(dialog).getByRole("button", { name: "이전 문제" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "다음 문제" }));
    expect(within(dialog).getByText("모범 풀이 본문 2")).toBeInTheDocument();
    expect(within(dialog).getByText("채점 기준 본문 2")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "다음 문제" })).toBeDisabled();
  });
});

describe("Textbooks list with upload modal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders textbooks as a divided list and keeps the dropzone inside an upload modal", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listTextbooks").mockResolvedValue([
      makeTextbook({}),
      makeTextbook({
        id: "tb-2",
        title: "선형대수",
        extraction_status: "processing",
        total_chunks: 10,
        completed_chunks: 4,
      }),
    ]);

    render(<TextbooksPage locale="ko" />);

    const list = await screen.findByTestId("textbook-list");
    expect(list.className).toContain("divide-y");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByRole("progressbar")).toBeInTheDocument();
    expect(screen.queryByTestId("textbook-dropzone")).toBeNull();

    await user.click(screen.getByRole("button", { name: "교재 업로드" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("textbook-dropzone")).toBeInTheDocument();
  });

  it("omits the legacy section tree rebuild action from a completed textbook's more actions menu", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listTextbooks").mockResolvedValue([makeTextbook({})]);

    render(<TextbooksPage locale="ko" />);

    const list = await screen.findByTestId("textbook-list");
    await user.click(within(list).getByRole("button", { name: "더 보기" }));

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /처음부터 다시 추출/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /교재 삭제/ })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: /단원 트리 재정렬/ })).toBeNull();
  });

  it("opens the upload modal with the file attached when a textbook is dropped onto the page", async () => {
    vi.spyOn(api, "listTextbooks").mockResolvedValue([]);
    render(<TextbooksPage locale="ko" />);

    const page = await screen.findByTestId("textbooks-page-dropzone");
    const pdfFile = new File(["%PDF-1.7"], "calculus.pdf", { type: "application/pdf" });
    fireEvent.dragOver(page, { dataTransfer: { files: [pdfFile] } });
    fireEvent.drop(page, { dataTransfer: { files: [pdfFile] } });

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("calculus.pdf")).toBeInTheDocument();
  });

  it("links PDF textbooks and their active section to the raw PDF in a new tab", async () => {
    const user = userEvent.setup();
    const textbook = makeTextbook({});
    vi.spyOn(api, "listTextbooks").mockResolvedValue([textbook]);
    vi.spyOn(api, "getTextbookDetail").mockResolvedValue({
      textbook,
      sections: [
        {
          id: "sec-1",
          textbook_id: "tb-1",
          parent_section_id: null,
          section_index: 0,
          depth: 1,
          section_kind: "content",
          chapter_label: "1장",
          title: "운동학",
          start_page: 12,
          end_page: 30,
          content_markdown: "단원 본문",
        },
      ],
      extracted_markdown: null,
    });

    render(<TextbooksPage locale="ko" />);

    const list = await screen.findByTestId("textbook-list");
    const rowLink = within(list).getByRole("link", { name: /원본 PDF/ });
    expect(rowLink).toHaveAttribute("href", "/api/textbooks/tb-1/raw-pdf");
    expect(rowLink).toHaveAttribute("target", "_blank");
    expect(rowLink).toHaveAttribute("rel", "noreferrer");

    await user.click(within(list).getByRole("button", { name: /단원 미리보기/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("단원 본문");

    const headerLink = within(dialog).getByRole("link", { name: /^원본 PDF/ });
    expect(headerLink).toHaveAttribute("href", "/api/textbooks/tb-1/raw-pdf");
    expect(headerLink).toHaveAttribute("target", "_blank");

    const sectionLink = within(dialog).getByRole("link", { name: /단원 원본 PDF/ });
    expect(sectionLink).toHaveAttribute("href", "/api/textbooks/tb-1/sections/sec-1/raw-pdf");
    expect(sectionLink).toHaveAttribute("target", "_blank");
    expect(sectionLink).toHaveAttribute("rel", "noreferrer");
    expect(sectionLink.parentElement).toHaveTextContent("쪽 12–30");
  });

  it("frames cropped textbook figures with a neutral outline and a white backing", () => {
    const start = indexCss.indexOf(".markdown-body img {");
    const rule = indexCss.slice(start, indexCss.indexOf("}", start));
    expect(rule).toContain("max-height: 460px");
    expect(rule).toContain("width: auto");
    expect(rule).toContain("background-color: #ffffff");
    expect(rule).toMatch(/outline: 1px solid/);
  });
});

function keyframesBlock(name: string): string {
  const start = indexCss.indexOf(`@keyframes ${name} {`);
  expect(start).toBeGreaterThanOrEqual(0);

  return indexCss.slice(start, indexCss.indexOf("\n}\n", start));
}

describe("Stable modal positioning", () => {
  it("centers the dialog without stacking the translate property on animated translate transforms", async () => {
    render(
      <Dialog open onOpenChange={() => undefined} title="중앙 모달" closeLabel="닫기">
        본문
      </Dialog>
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).not.toMatch(/-translate-[xy]-1\/2/);
    expect(dialog.className).toContain("inset-0");
    expect(dialog.className).toContain("m-auto");
    expect(dialog.className).toContain("h-fit");
    expect(dialog.className).toContain("animate-[dialog-in");
  });

  it("keeps right-side sheets pinned to the right edge with the sheet-in animation", async () => {
    render(
      <Dialog open onOpenChange={() => undefined} title="시트" closeLabel="닫기" side="right">
        본문
      </Dialog>
    );

    const sheet = await screen.findByRole("dialog");
    expect(sheet.className).toContain("inset-y-0");
    expect(sheet.className).toContain("right-0");
    expect(sheet.className).toContain("animate-[sheet-in");
    expect(sheet.className).not.toContain("m-auto");
  });

  it("animates dialog-in and pop-in with opacity and scale only, never translate offsets", () => {
    for (const name of ["dialog-in", "pop-in"]) {
      const block = keyframesBlock(name);
      expect({ name, translates: /translate/.test(block) }).toEqual({ name, translates: false });
      expect(block).toContain("scale(");
      expect(block).toContain("opacity");
    }
  });

  it("centers the floating quote button with the translate property instead of an inline transform the pop-in animation would override", () => {
    const source = readFileSync(resolve(__dirname, "../study-workspace-view.tsx"), "utf8");
    const start = source.indexOf("animate-[pop-in");
    const element = source.slice(source.lastIndexOf("<div", start), source.indexOf(">", start));
    expect(element).toContain("-translate-x-1/2");
    expect(element).not.toMatch(/transform:/);
  });
});

describe("Exam scopes list with creation modal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders scopes as a divided list and opens the creation wizard in a modal", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listExamScopes").mockResolvedValue([
      makeScope({}),
      makeScope({
        id: "scope-2",
        title: "전자기 중간",
        generation_status: "generating",
        total_units: 4,
        completed_units: 1,
      }),
    ]);
    vi.spyOn(api, "listTextbooks").mockResolvedValue([]);

    render(
      <MemoryRouter>
        <ScopesPage locale="ko" />
      </MemoryRouter>
    );

    const list = await screen.findByTestId("scope-list");
    expect(list.className).toContain("divide-y");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByRole("progressbar")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: /새 시험범위 만들기/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/시험 이름/)).toBeInTheDocument();
  });

  it("opens the creation modal when visiting ?new=1", async () => {
    vi.spyOn(api, "listExamScopes").mockResolvedValue([]);
    vi.spyOn(api, "listTextbooks").mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={["/scopes?new=1"]}>
        <ScopesPage locale="ko" />
      </MemoryRouter>
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/시험 이름/)).toBeInTheDocument();
  });
});
