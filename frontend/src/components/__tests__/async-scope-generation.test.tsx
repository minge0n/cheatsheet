import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { OnboardingPage } from "../../pages/onboarding-page";
import { ScopesPage } from "../../pages/scopes-page";
import { StudyPage } from "../../pages/study-page";
import { TooltipProvider } from "../ui/tooltip";

describe("Async background scope generation polling on OnboardingPage", () => {
  it("autonomously enters generating progress when AI reply triggers start_study_material_generation without clicking a generate button", async () => {
    const user = userEvent.setup();
    let scopePoll = 0;
    const getScopeSpy = vi.spyOn(api, "getExamScope").mockImplementation(async () => {
      scopePoll += 1;
      if (scopePoll === 1) {
        return {
          id: "scope-auto",
          user_id: "u1",
          title: "물리 자율 전환",
          description: "",
          output_language: "ko",
          preserve_english_terms: true,
          onboarding_completed: false,
          generation_status: "onboarding",
          onboarding_session_id: "onb-auto",
          total_units: 0,
          completed_units: 0,
          generation_error: null,
        };
      }

      return {
        id: "scope-auto",
        user_id: "u1",
        title: "물리 자율 전환",
        description: "",
        output_language: "ko",
        preserve_english_terms: true,
        onboarding_completed: true,
        generation_status: "ready",
        onboarding_session_id: "onb-auto",
        total_units: 4,
        completed_units: 4,
        generation_error: null,
      };
    });
    const listMsgsSpy = vi.spyOn(api, "listChatMessages").mockResolvedValue([
      {
        id: "m1",
        chat_session_id: "onb-auto",
        role: "assistant",
        content_markdown: "패러데이 법칙 기억나시나요?",
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
    ]);
    const advanceSpy = vi.spyOn(api, "advanceOnboardingChat").mockResolvedValue({
      reply: "진단 완료! 지금 바로 노트 생성을 시작합니다.",
      messages: [
        {
          id: "m1",
          chat_session_id: "onb-auto",
          role: "assistant",
          content_markdown: "패러데이 법칙 기억나시나요?",
          selection_context_json: null,
          interactive_ui_json: null,
          related_problem_id: null,
        },
        {
          id: "m2",
          chat_session_id: "onb-auto",
          role: "user",
          content_markdown: "네 잘 기억납니다.",
          selection_context_json: null,
          interactive_ui_json: null,
          related_problem_id: null,
        },
        {
          id: "m3",
          chat_session_id: "onb-auto",
          role: "assistant",
          content_markdown: "진단 완료! 지금 바로 노트 생성을 시작합니다.",
          selection_context_json: null,
          interactive_ui_json: null,
          related_problem_id: null,
        },
      ],
      scope: {
        id: "scope-auto",
        user_id: "u1",
        title: "물리 자율 전환",
        description: "",
        output_language: "ko",
        preserve_english_terms: true,
        onboarding_completed: false,
        generation_status: "generating",
        onboarding_session_id: "onb-auto",
        total_units: 4,
        completed_units: 1,
        generation_error: null,
      },
    });

    render(
      <MemoryRouter initialEntries={["/scopes/scope-auto/onboarding"]}>
        <Routes>
          <Route path="/scopes/:scopeId/onboarding" element={<OnboardingPage locale="ko" />} />
          <Route path="/scopes/:scopeId/study" element={<div>AUTO_STUDY_READY</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/패러데이 법칙/)).toBeInTheDocument();
    });

    await user.type(screen.getByPlaceholderText(/답변을 입력/), "네 잘 기억납니다.");
    await user.click(screen.getByRole("button", { name: /전송/ }));

    await waitFor(() => {
      expect(screen.getByText(/1\s*\/\s*4/)).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.getByText("AUTO_STUDY_READY")).toBeInTheDocument();
      },
      { timeout: 3500 }
    );

    getScopeSpy.mockRestore();
    listMsgsSpy.mockRestore();
    advanceSpy.mockRestore();
  });

  it("shows live unit progress when reopened in generating state and navigates to study when ready", async () => {
    let callCount = 0;
    const getScopeSpy = vi.spyOn(api, "getExamScope").mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          id: "scope-phys",
          user_id: "u1",
          title: "물리기말2026-2",
          description: "",
          output_language: "ko",
          preserve_english_terms: true,
          onboarding_completed: false,
          generation_status: "generating",
          onboarding_session_id: "onb-1",
          total_units: 6,
          completed_units: 2,
          generation_error: null,
        };
      }

      return {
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
      };
    });
    const listMsgsSpy = vi.spyOn(api, "listChatMessages").mockResolvedValue([
      {
        id: "m1",
        chat_session_id: "onb-1",
        role: "assistant",
        content_markdown: "선수 개념 확인 질문입니다.",
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
      {
        id: "m2",
        chat_session_id: "onb-1",
        role: "user",
        content_markdown: "기억납니다.",
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
    ]);

    render(
      <MemoryRouter initialEntries={["/scopes/scope-phys/onboarding"]}>
        <Routes>
          <Route path="/scopes/:scopeId/onboarding" element={<OnboardingPage locale="ko" />} />
          <Route path="/scopes/:scopeId/study" element={<div>STUDY_READY_SCREEN</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/2\s*\/\s*6/)).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.getByText("STUDY_READY_SCREEN")).toBeInTheDocument();
      },
      { timeout: 3500 }
    );

    getScopeSpy.mockRestore();
    listMsgsSpy.mockRestore();
  });

  it("regenerates an already-ready exam scope in-place on ScopesPage without kicking the user to onboarding", async () => {
    const user = userEvent.setup();
    let listCalls = 0;
    const listScopesSpy = vi.spyOn(api, "listExamScopes").mockImplementation(async () => {
      listCalls += 1;
      if (listCalls === 1) {
        return [
          {
            id: "scope-ready-1",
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
        ];
      }

      return [
        {
          id: "scope-ready-1",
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
      ];
    });
    const generateSpy = vi.spyOn(api, "generateScopeMaterials").mockResolvedValue({
      id: "scope-ready-1",
      user_id: "u1",
      title: "물리기말2026-2",
      description: "",
      output_language: "ko",
      preserve_english_terms: true,
      onboarding_completed: true,
      generation_status: "generating",
      onboarding_session_id: "onb-1",
      total_units: 6,
      completed_units: 2,
      generation_error: null,
    });

    render(
      <MemoryRouter initialEntries={["/scopes"]}>
        <Routes>
          <Route path="/scopes" element={<ScopesPage locale="ko" />} />
          <Route
            path="/scopes/:scopeId/onboarding"
            element={<div>UNWANTED_ONBOARDING_REDIRECT</div>}
          />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("물리기말2026-2")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /다시 생성/ }));
    expect(generateSpy).toHaveBeenCalledWith("scope-ready-1");
    expect(screen.queryByText("UNWANTED_ONBOARDING_REDIRECT")).toBeNull();
    expect(screen.getByText("2/6")).toBeInTheDocument();

    listScopesSpy.mockRestore();
    generateSpy.mockRestore();
  });

  it("regenerates in-place on StudyPage showing live progress and reloading units when ready without navigating to onboarding", async () => {
    const user = userEvent.setup();
    let scopePolls = 0;
    const getScopeSpy = vi.spyOn(api, "getExamScope").mockImplementation(async () => {
      scopePolls += 1;
      if (scopePolls === 1) {
        return {
          id: "scope-study-1",
          user_id: "u1",
          title: "물리기말2026-2",
          description: "",
          output_language: "ko",
          preserve_english_terms: true,
          onboarding_completed: true,
          generation_status: "ready",
          onboarding_session_id: "onb-1",
          total_units: 4,
          completed_units: 4,
          generation_error: null,
        };
      }

      return {
        id: "scope-study-1",
        user_id: "u1",
        title: "물리기말2026-2",
        description: "",
        output_language: "ko",
        preserve_english_terms: true,
        onboarding_completed: true,
        generation_status: "ready",
        onboarding_session_id: "onb-1",
        total_units: 4,
        completed_units: 4,
        generation_error: null,
      };
    });

    let unitLoads = 0;
    const listUnitsSpy = vi.spyOn(api, "listStudyUnits").mockImplementation(async () => {
      unitLoads += 1;
      if (unitLoads === 1) {
        return [
          {
            id: "u1",
            exam_scope_id: "scope-study-1",
            unit_index: 0,
            title: "기존 31장 노트",
            active_revision_number: 1,
            content_markdown: "기존 교과서형 본문",
            revisions: [
              { revision_number: 1, change_summary: "", content_markdown: "기존 교과서형 본문" },
            ],
          },
        ];
      }

      return [
        {
          id: "u2",
          exam_scope_id: "scope-study-1",
          unit_index: 0,
          title: "새로 생성된 31장 3D 노트",
          active_revision_number: 1,
          content_markdown: "새로 개편된 직관과 3D 시뮬레이션 본문",
          revisions: [
            {
              revision_number: 1,
              change_summary: "",
              content_markdown: "새로 개편된 직관과 3D 시뮬레이션 본문",
            },
          ],
        },
      ];
    });
    const listProbsSpy = vi.spyOn(api, "listScopeProblems").mockResolvedValue([]);
    const listSessionsSpy = vi.spyOn(api, "listChatSessions").mockResolvedValue([]);
    const generateSpy = vi.spyOn(api, "generateScopeMaterials").mockResolvedValue({
      id: "scope-study-1",
      user_id: "u1",
      title: "물리기말2026-2",
      description: "",
      output_language: "ko",
      preserve_english_terms: true,
      onboarding_completed: true,
      generation_status: "generating",
      onboarding_session_id: "onb-1",
      total_units: 4,
      completed_units: 1,
      generation_error: null,
    });

    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={["/scopes/scope-study-1/study"]}>
          <Routes>
            <Route
              path="/scopes/:scopeId/study"
              element={<StudyPage locale="ko" resolvedTheme="dark" />}
            />
            <Route
              path="/scopes/:scopeId/onboarding"
              element={<div>UNWANTED_ONBOARDING_REDIRECT</div>}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("기존 교과서형 본문")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "더 보기" }));
    await user.click(await screen.findByRole("menuitem", { name: /다시 생성/ }));

    expect(generateSpy).toHaveBeenCalledWith("scope-study-1");
    expect(screen.queryByText("UNWANTED_ONBOARDING_REDIRECT")).toBeNull();
    expect(await screen.findByText(/1\s*\/\s*4/)).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText("새로 개편된 직관과 3D 시뮬레이션 본문")).toBeInTheDocument();
      },
      { timeout: 3500 }
    );

    getScopeSpy.mockRestore();
    listUnitsSpy.mockRestore();
    listProbsSpy.mockRestore();
    listSessionsSpy.mockRestore();
    generateSpy.mockRestore();
  });
});
