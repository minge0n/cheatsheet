import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { api } from "../../lib/api";
import {
  buildSandboxedWidgetSrcDoc,
  getThemePalette,
  parseSandboxBridgeMessage,
} from "../../lib/open-intelligent-ui-sandbox";
import type {
  ChatMessageRecord,
  ExamScopeRecord,
  ProblemWithAttempts,
  StudyUnitView,
} from "../../lib/types";
import { StudyPage } from "../../pages/study-page";
import { GenerativeSandbox } from "../generative-sandbox";
import { ProblemCard } from "../problem-card";
import { TooltipProvider } from "../ui/tooltip";

const SCOPE: ExamScopeRecord = {
  id: "scope-phys",
  user_id: "u1",
  title: "물리기말2026-2",
  description: "",
  output_language: "ko",
  preserve_english_terms: true,
  onboarding_completed: true,
  generation_status: "ready",
  onboarding_session_id: "onb-1",
  total_units: 2,
  completed_units: 2,
  generation_error: null,
};

const UNITS: Array<StudyUnitView> = [
  {
    id: "unit-31",
    exam_scope_id: "scope-phys",
    unit_index: 0,
    title: "31장 유도 계수",
    active_revision_number: 1,
    content_markdown: "유도 계수 본문",
    revisions: [{ revision_number: 1, change_summary: "", content_markdown: "유도 계수 본문" }],
  },
  {
    id: "unit-32",
    exam_scope_id: "scope-phys",
    unit_index: 1,
    title: "32장 교류 회로",
    active_revision_number: 1,
    content_markdown: "교류 회로 본문",
    revisions: [{ revision_number: 1, change_summary: "", content_markdown: "교류 회로 본문" }],
  },
];

const WIDGET = {
  title: "토크 시각화",
  initialHeight: 320,
  css: "",
  html: "<div>torque</div>",
  jsFunctions: "",
  jsExpressions: "",
};

function mockStudyApis(): void {
  vi.spyOn(api, "getExamScope").mockResolvedValue(SCOPE);
  vi.spyOn(api, "listStudyUnits").mockResolvedValue(UNITS);
  vi.spyOn(api, "listScopeProblems").mockResolvedValue([]);
  vi.spyOn(api, "listChatSessions").mockResolvedValue([
    { id: "sess-1", exam_scope_id: "scope-phys", session_kind: "study", title: "질문" },
  ]);
  vi.spyOn(api, "listChatMessages").mockResolvedValue([]);
}

function renderStudyPage(): void {
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={["/scopes/scope-phys/study"]}>
        <Routes>
          <Route
            path="/scopes/:scopeId/study"
            element={<StudyPage locale="ko" resolvedTheme="dark" />}
          />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
}

describe("Dedicated exam scope workspace shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replaces the global sidebar and bottom nav with a scope sidebar listing clickable units", async () => {
    const user = userEvent.setup();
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
    vi.spyOn(api, "listExamScopes").mockResolvedValue([SCOPE]);
    mockStudyApis();

    render(
      <MemoryRouter initialEntries={["/scopes/scope-phys/study"]}>
        <App />
      </MemoryRouter>
    );

    const sidebar = await screen.findByTestId("scope-sidebar");
    expect(screen.queryByTestId("app-sidebar")).toBeNull();
    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
    expect(sidebar).toHaveAttribute("data-mode", "expanded");
    expect(within(sidebar).getByText("물리기말2026-2")).toBeInTheDocument();
    expect(within(sidebar).getByText("한국어")).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /시험범위/ })).toHaveAttribute(
      "href",
      "/scopes"
    );

    const units = await within(sidebar).findByRole("list", { name: "학습 단원" });
    const first = within(units).getByRole("button", { name: /31장 유도 계수/ });
    const second = within(units).getByRole("button", { name: /32장 교류 회로/ });
    expect(first).toHaveAttribute("aria-current", "true");
    expect(within(units).getByText("01")).toBeInTheDocument();

    await user.click(second);
    expect(second).toHaveAttribute("aria-current", "true");
    expect(first).not.toHaveAttribute("aria-current");
    expect(screen.getByText("교류 회로 본문")).toBeInTheDocument();

    expect(within(sidebar).getByRole("button", { name: "시험범위 메모리" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "유저 메모리" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: /다시 생성/ })).toBeInTheDocument();

    await user.click(within(sidebar).getByRole("button", { name: "사이드바 접기" }));
    expect(sidebar).toHaveAttribute("data-mode", "rail");
    const railUnit = within(sidebar).getByRole("button", { name: /31장 유도 계수/ });
    expect(railUnit.className).toContain("size-9");
    expect(within(sidebar).getByRole("link", { name: /시험범위/ }).className).toContain("size-9");
  });

  it("keeps a back-to-scopes link in the onboarding header without the global sidebar", async () => {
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
    vi.spyOn(api, "getExamScope").mockResolvedValue({
      ...SCOPE,
      generation_status: "onboarding",
      onboarding_completed: false,
    });
    vi.spyOn(api, "listChatMessages").mockResolvedValue([]);
    vi.spyOn(api, "streamOnboardingChat").mockReturnValue(new Promise(() => undefined));

    render(
      <MemoryRouter initialEntries={["/scopes/scope-phys/onboarding"]}>
        <App />
      </MemoryRouter>
    );

    const back = await screen.findByRole("link", { name: /시험범위/ });
    expect(back).toHaveAttribute("href", "/scopes");
    expect(screen.queryByTestId("app-sidebar")).toBeNull();
    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
  });
});

describe("Right-hand AI tutor panel model, effort and resize", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards the selected model and effort to streamChatMessage and persists them", async () => {
    const user = userEvent.setup();
    mockStudyApis();
    const finalMessage: ChatMessageRecord = {
      id: "a1",
      chat_session_id: "sess-1",
      role: "assistant",
      content_markdown: "답변",
      selection_context_json: null,
      interactive_ui_json: null,
      related_problem_id: null,
    };
    const streamSpy = vi.spyOn(api, "streamChatMessage").mockResolvedValue(finalMessage);

    renderStudyPage();
    await screen.findByText("유도 계수 본문");

    const modelSelect = screen.getByRole("combobox", { name: "AI 모델" });
    const effortSelect = screen.getByRole("combobox", { name: "추론 강도" });
    expect(modelSelect).toHaveTextContent("Opus");
    expect(effortSelect).toHaveTextContent("High");

    await user.click(modelSelect);
    await user.click(await screen.findByRole("option", { name: "Sonnet" }));
    await user.click(effortSelect);
    await user.click(await screen.findByRole("option", { name: "XHigh" }));

    await user.type(screen.getByPlaceholderText(/질문하거나/), "교류 임피던스?");
    await user.click(screen.getByRole("button", { name: "전송" }));

    await waitFor(() => {
      expect(streamSpy).toHaveBeenCalledWith("sess-1", "교류 임피던스?", null, expect.any(Object), {
        model: "sonnet",
        effort: "xhigh",
      });
    });
    expect(window.localStorage.getItem("cheatsheet.chatModel")).toBe("sonnet");
    expect(window.localStorage.getItem("cheatsheet.chatEffort")).toBe("xhigh");
  });

  it("clears the composer immediately on Enter while the message is still streaming", async () => {
    const user = userEvent.setup();
    mockStudyApis();
    vi.spyOn(api, "streamChatMessage").mockReturnValue(new Promise<ChatMessageRecord>(() => {}));

    renderStudyPage();
    await screen.findByText("유도 계수 본문");

    const composer = screen.getByPlaceholderText(/질문하거나/);
    await user.type(composer, "교류 임피던스?{Enter}");

    expect(composer).toHaveValue("");
  });

  it("restores the composer draft when sending fails", async () => {
    const user = userEvent.setup();
    mockStudyApis();
    vi.spyOn(api, "streamChatMessage").mockRejectedValue(new Error("network down"));

    renderStudyPage();
    await screen.findByText("유도 계수 본문");

    const composer = screen.getByPlaceholderText(/질문하거나/);
    await user.type(composer, "교류 임피던스?{Enter}");

    await waitFor(() => {
      expect(composer).toHaveValue("교류 임피던스?");
    });
  });

  it("resizes the chat panel by keyboard, pointer drag and double-click reset", async () => {
    mockStudyApis();
    renderStudyPage();
    await screen.findByText("유도 계수 본문");

    const handle = screen.getByRole("separator", { name: "AI 패널 크기 조절" });
    const panel = screen.getByTestId("chat-panel");
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
    expect(handle).toHaveAttribute("aria-valuemin", "320");
    expect(handle).toHaveAttribute("aria-valuemax", "760");
    expect(handle).toHaveAttribute("aria-valuenow", "420");
    expect(handle).toHaveAttribute("tabindex", "0");
    expect(panel.style.getPropertyValue("--chat-width")).toBe("420px");

    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "444");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle).toHaveAttribute("aria-valuenow", "396");

    fireEvent.pointerDown(handle, { clientX: 900, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 800, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 800, pointerId: 1 });
    expect(handle).toHaveAttribute("aria-valuenow", "496");
    expect(panel.style.getPropertyValue("--chat-width")).toBe("496px");
    expect(window.localStorage.getItem("cheatsheet.chatPanelWidth")).toBe("496");

    fireEvent.pointerDown(handle, { clientX: 900, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 100, pointerId: 2 });
    fireEvent.pointerUp(window, { clientX: 100, pointerId: 2 });
    expect(handle).toHaveAttribute("aria-valuenow", String(Math.floor(window.innerWidth * 0.62)));

    fireEvent.doubleClick(handle);
    expect(handle).toHaveAttribute("aria-valuenow", "420");
  });
});

describe("api.streamChatMessage model and effort", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends model and effort in the stream request body", async () => {
    const done = {
      type: "done",
      message: {
        id: "a1",
        chat_session_id: "sess-1",
        role: "assistant",
        content_markdown: "ok",
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(`data: ${JSON.stringify(done)}\n\n`, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })
    );

    await api.streamChatMessage("sess-1", "q", null, {}, { model: "haiku", effort: "max" });

    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/chat-sessions/sess-1/messages/stream",
      expect.objectContaining({
        body: JSON.stringify({ content: "q", selection: null, model: "haiku", effort: "max" }),
      })
    );
  });
});

describe("ProblemCard photo upload copy", () => {
  it("renders write answer, or, and upload photos in the collapsed bar", () => {
    const problem: ProblemWithAttempts = {
      id: "prob-copy-1",
      origin: "textbook_extracted",
      textbook_id: "tb-1",
      exam_scope_id: "scope-1",
      study_unit_id: "unit-1",
      parent_problem_id: null,
      display_order: 0,
      problem_type: "derivation",
      difficulty: "medium",
      prompt_markdown: "운동방정식을 유도하시오.",
      choices: [],
      reference_solution_markdown: "$F = ma$",
      grading_rubric_markdown: "100",
      concept_tags: ["mechanics"],
      is_recommended: false,
      recommendation_reason: null,
      in_problem_bank: false,
      attempts: [],
    };

    render(
      <ProblemCard
        locale="ko"
        problem={problem}
        submitting={false}
        onSubmitAttempt={vi.fn().mockResolvedValue(undefined)}
        onSynthesizeVariant={vi.fn()}
        onAskAboutProblem={vi.fn()}
      />
    );

    const writeButton = screen.getByRole("button", { name: /답안 작성하기/ });
    const collapsedBar = writeButton.parentElement;
    if (collapsedBar === null) {
      throw new Error("expected collapsed bar");
    }
    expect(within(collapsedBar).getByText("또는")).toBeInTheDocument();
    expect(within(collapsedBar).getByText("사진 올리기")).toBeInTheDocument();
    expect(
      within(collapsedBar).getByRole("button", { name: /변형 문제 생성/ })
    ).toBeInTheDocument();
    expect(
      within(collapsedBar).getByRole("button", { name: /채팅에 물어보기/ })
    ).toBeInTheDocument();
    expect(screen.queryByText(/풀이 사진 여러 장 첨부/)).toBeNull();
  });

  it("puts the prompt first in a non-recommended card and keeps actions in the open composer toolbar", async () => {
    const user = userEvent.setup();
    const problem: ProblemWithAttempts = {
      id: "prob-copy-2",
      origin: "textbook_extracted",
      textbook_id: "tb-1",
      exam_scope_id: "scope-1",
      study_unit_id: "unit-1",
      parent_problem_id: null,
      display_order: 0,
      problem_type: "derivation",
      difficulty: "medium",
      prompt_markdown: "에너지 보존을 증명하시오.",
      choices: [],
      reference_solution_markdown: "",
      grading_rubric_markdown: "100",
      concept_tags: [],
      is_recommended: false,
      recommendation_reason: null,
      in_problem_bank: false,
      attempts: [],
    };

    const { container } = render(
      <ProblemCard
        locale="ko"
        problem={problem}
        submitting={false}
        onSubmitAttempt={vi.fn().mockResolvedValue(undefined)}
        onSynthesizeVariant={vi.fn()}
        onAskAboutProblem={vi.fn()}
      />
    );

    const card = container.querySelector('[data-problem-id="prob-copy-2"]');
    if (card === null) {
      throw new Error("expected card");
    }
    const body = card.firstElementChild;
    if (body === null) {
      throw new Error("expected card body");
    }
    const firstBlock = body.firstElementChild;
    if (!(firstBlock instanceof HTMLElement)) {
      throw new Error("expected first block");
    }
    expect(firstBlock).toHaveTextContent("에너지 보존을 증명하시오.");
    expect(within(firstBlock).queryByRole("button")).toBeNull();

    await user.click(screen.getByRole("button", { name: /답안 작성하기/ }));

    const collapseButton = screen.getByRole("button", { name: "접기" });
    const toolbar = collapseButton.parentElement;
    if (toolbar === null) {
      throw new Error("expected toolbar");
    }
    expect(within(toolbar).getByRole("button", { name: /변형 문제 생성/ })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /채팅에 물어보기/ })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /제출 및 AI 채점/ })).toBeInTheDocument();
  });
});

describe("OpenIntelligentUI sandbox height and corner fix", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds an opaque, color-scheme aware srcdoc that measures height with ResizeObserver", () => {
    const srcDoc = buildSandboxedWidgetSrcDoc(WIDGET, "dark", "frame-1");

    expect(srcDoc).toContain('<meta name="color-scheme" content="dark" />');
    expect(srcDoc).toContain("color-scheme: dark;");
    expect(srcDoc).toContain("background: var(--cs-surface);");
    expect(srcDoc).not.toContain("background: transparent");
    expect(srcDoc).toContain("display: flow-root;");
    expect(srcDoc).toContain(
      "#cs-sandbox-root > :only-child { margin: 0; border-radius: 0; border-width: 0; }"
    );
    expect(srcDoc).toContain("new ResizeObserver(reportHeight).observe(root)");
    expect(srcDoc).toContain("document.fonts.ready.then(reportHeight)");
    expect(srcDoc).toContain("requestAnimationFrame(reportHeight)");
    expect(srcDoc).toContain("document.documentElement.style.colorScheme");
    expect(srcDoc).not.toContain("+ 8");
    expect(buildSandboxedWidgetSrcDoc(WIDGET, "light", "frame-1")).toContain(
      '<meta name="color-scheme" content="light" />'
    );
  });

  it("exposes chromatic visualization tokens while keeping sandbox surfaces neutral", () => {
    const dark = getThemePalette("dark");
    expect(dark.bg).toBe("#0a0a0a");
    expect(dark.surface).toBe("#171717");
    expect(dark.accent).toBe("#60a5fa");
    expect(dark.danger).toBe("#f87171");
    expect(getThemePalette("light").blue).toBe("#2563eb");

    const srcDoc = buildSandboxedWidgetSrcDoc(WIDGET, "dark", "frame-1");
    expect(srcDoc).toContain("--cs-accent: #60a5fa;");
    expect(srcDoc).toContain("--cs-danger: #f87171;");
    expect(srcDoc).toContain("--cs-blue: #60a5fa;");
    expect(srcDoc).toContain("--cs-emerald: #34d399;");
    expect(srcDoc).toContain("--cs-amber: #fbbf24;");
    expect(srcDoc).toContain("--cs-cyan: #22d3ee;");
    expect(srcDoc).toContain("r.setProperty('--cs-violet', d.palette.violet);");
    expect(srcDoc).toContain("series: [blue, emerald, amber, rose, violet, cyan]");
  });

  it("clamps bridge resize heights to [120, 1400]", () => {
    function resize(height: number): unknown {
      return parseSandboxBridgeMessage(
        { source: "cheatsheet-sandbox", frameId: "f", type: "resize", height },
        "f"
      );
    }

    expect(resize(40)).toEqual({ type: "resize", height: 120 });
    expect(resize(130)).toEqual({ type: "resize", height: 130 });
    expect(resize(1200)).toEqual({ type: "resize", height: 1200 });
    expect(resize(5000)).toEqual({ type: "resize", height: 1400 });
  });

  it("hides the iframe until measured, syncs color-scheme, and only animates height after measurement", () => {
    const { container, rerender } = render(
      <GenerativeSandbox widget={WIDGET} resolvedTheme="dark" onSendPrompt={vi.fn()} />
    );

    const iframe = screen.getByTitle("토크 시각화");
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error("expected iframe");
    }
    expect(iframe.style.colorScheme).toBe("dark");
    expect(iframe.className).toContain("opacity-0");
    expect(iframe.className).toContain("rounded-[inherit]");
    expect(iframe.className).not.toContain("transition-[height]");
    const wrapper = iframe.parentElement;
    if (wrapper === null) {
      throw new Error("expected wrapper");
    }
    expect(wrapper.className).toContain("isolate");
    expect(wrapper.className).toContain("overflow-hidden");
    expect(wrapper.className).toContain("rounded-xl");
    expect(wrapper.className).toContain("bg-card");
    expect(wrapper.className).toContain("[transform:translateZ(0)]");

    const frameIdMatch = /FRAME_ID = "([^"]+)"/.exec(iframe.getAttribute("srcdoc") ?? "");
    if (frameIdMatch === null) {
      throw new Error("frame id missing");
    }
    const frameId = frameIdMatch[1];
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { source: "cheatsheet-sandbox", frameId, type: "resize", height: 512 },
          source: iframe.contentWindow,
        })
      );
    });

    expect(iframe.style.height).toBe("512px");
    expect(iframe.className).not.toContain("opacity-0");
    expect(iframe.className).toContain("transition-[height]");

    rerender(<GenerativeSandbox widget={WIDGET} resolvedTheme="light" onSendPrompt={vi.fn()} />);
    expect(iframe.style.colorScheme).toBe("light");
    expect(container.querySelector("iframe")).toBe(iframe);
  });
});
