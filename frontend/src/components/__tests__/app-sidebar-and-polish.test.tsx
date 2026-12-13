import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { api } from "../../lib/api";
import type { ExamScopeRecord, ProblemWithAttempts, StudyUnitView } from "../../lib/types";
import { StudyWorkspaceView } from "../study-workspace-view";

describe("Left AppSidebar and Opus UI polish", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replaces top header nav with a left sidebar listing primary nav and quick-access exam scopes", async () => {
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
      email: "me@mingeon.me",
      subscription_type: "max",
      api_key_configured: false,
      setup_guidance: null,
    });
    vi.spyOn(api, "listExamScopes").mockResolvedValue([
      {
        id: "scope-phys",
        user_id: "u1",
        title: "물리기말2026-2",
        description: "",
        output_language: "ko",
        preserve_english_terms: true,
        onboarding_completed: true,
        generation_status: "ready",
        onboarding_session_id: "onb-1",
        total_units: 6,
        completed_units: 6,
        generation_error: null,
      },
    ]);

    const { container } = render(
      <MemoryRouter initialEntries={["/scopes"]}>
        <App />
      </MemoryRouter>
    );

    expect(container.querySelector("body > div > div > header")).toBeNull();

    const sidebar = await screen.findByTestId("app-sidebar");
    expect(sidebar).toHaveAttribute("data-mode", "expanded");

    expect(within(sidebar).getByRole("link", { name: "시험범위" })).toHaveAttribute(
      "href",
      "/scopes"
    );
    expect(within(sidebar).getByRole("link", { name: /교재/ })).toHaveAttribute(
      "href",
      "/textbooks"
    );
    expect(within(sidebar).getByRole("link", { name: /문제은행/ })).toHaveAttribute(
      "href",
      "/problem-bank"
    );
    expect(within(sidebar).getByRole("link", { name: /설정/ })).toHaveAttribute(
      "href",
      "/settings"
    );

    await waitFor(() => {
      const quickLink = within(sidebar).getByRole("link", { name: /물리기말2026-2/ });
      expect(quickLink).toHaveAttribute("href", "/scopes/scope-phys/study");
    });

    const toggleBtn = within(sidebar).getByRole("button", { name: /사이드바/ });
    await user.click(toggleBtn);
    expect(sidebar).toHaveAttribute("data-mode", "rail");
  });

  it("replaces the global app-sidebar with a dedicated scope-sidebar on /scopes/:scopeId/study", async () => {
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
      id: "scope-phys",
      user_id: "u1",
      title: "물리기말2026-2",
      description: "",
      output_language: "ko",
      preserve_english_terms: true,
      onboarding_completed: true,
      generation_status: "ready",
      onboarding_session_id: "onb-1",
    });
    vi.spyOn(api, "listStudyUnits").mockResolvedValue([
      {
        id: "u-1",
        exam_scope_id: "scope-phys",
        unit_index: 0,
        title: "1장 운동학",
        active_revision_number: 1,
        content_markdown: "운동학 본문",
        revisions: [{ revision_number: 1, change_summary: "", content_markdown: "운동학 본문" }],
      },
    ]);
    vi.spyOn(api, "listScopeProblems").mockResolvedValue([]);
    vi.spyOn(api, "listChatSessions").mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={["/scopes/scope-phys/study"]}>
        <App />
      </MemoryRouter>
    );

    const sidebar = await screen.findByTestId("scope-sidebar");
    expect(screen.queryByTestId("app-sidebar")).toBeNull();
    expect(sidebar.className).toContain("overflow-hidden");
    expect(within(sidebar).getByText("물리기말2026-2")).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /시험범위/ })).toHaveAttribute(
      "href",
      "/scopes"
    );
    const unitList = within(sidebar).getByRole("list", { name: "학습 단원" });
    expect(within(unitList).getByRole("button", { name: /1장 운동학/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
  });

  it("lets learners type and send immediately in tutor chat even when activeSessionId is null and provides editorial prev/next unit links", async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    const scope: ExamScopeRecord = {
      id: "s1",
      user_id: "u1",
      title: "전자기학 기말",
      description: "",
      output_language: "ko",
      preserve_english_terms: true,
      onboarding_completed: true,
      generation_status: "ready",
      onboarding_session_id: "onb-1",
    };
    const units: Array<StudyUnitView> = [
      {
        id: "u-31",
        exam_scope_id: "s1",
        unit_index: 0,
        title: "31장 유도 계수",
        active_revision_number: 1,
        content_markdown: "# 31장 본문",
        revisions: [{ revision_number: 1, change_summary: "", content_markdown: "# 31장 본문" }],
      },
      {
        id: "u-32",
        exam_scope_id: "s1",
        unit_index: 1,
        title: "32장 교류 회로",
        active_revision_number: 1,
        content_markdown: "# 32장 본문",
        revisions: [{ revision_number: 1, change_summary: "", content_markdown: "# 32장 본문" }],
      },
    ];
    const problems: Array<ProblemWithAttempts> = [];

    render(
      <MemoryRouter>
        <StudyWorkspaceView
          locale="ko"
          resolvedTheme="dark"
          scope={scope}
          units={units}
          problems={problems}
          sessions={[]}
          activeSessionId={null}
          messages={[]}
          streamingMessageId={null}
          streamingTool={null}
          chatOpen={true}
          onChatOpenChange={vi.fn()}
          onSelectSession={vi.fn()}
          onCreateSession={vi.fn().mockResolvedValue(undefined)}
          onSendMessage={onSendMessage}
          onSwitchRevision={vi.fn().mockResolvedValue(undefined)}
          onSubmitProblemAttempt={vi.fn().mockResolvedValue(undefined)}
          onOpenSynthesizeModal={vi.fn()}
          onOpenExamScratchpad={vi.fn()}
        />
      </MemoryRouter>
    );

    const chatInput = screen.getByPlaceholderText(/질문하거나/);
    expect(chatInput).not.toBeDisabled();
    await user.type(chatInput, "인덕터 역기전력이 왜 생기나요?");
    await user.click(screen.getByRole("button", { name: "전송" }));
    expect(onSendMessage).toHaveBeenCalledWith("인덕터 역기전력이 왜 생기나요?", null, {
      model: "opus",
      effort: "high",
    });

    const unitList = within(screen.getByTestId("scope-sidebar")).getByRole("list", {
      name: "학습 단원",
    });
    await user.click(within(unitList).getByRole("button", { name: /32장 교류 회로/ }));
    expect(screen.getByText("# 32장 본문".replace("# ", ""))).toBeInTheDocument();
  });
});
