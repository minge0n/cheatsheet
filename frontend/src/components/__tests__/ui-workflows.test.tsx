import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type {
  ChatMessageRecord,
  ChatSessionRecord,
  ExamScopeRecord,
  ProblemWithAttempts,
  StudyUnitView,
} from "../../lib/types";
import { ClaudeSetupBanner } from "../claude-setup-banner";
import { ProblemCard } from "../problem-card";
import { StudyWorkspaceView } from "../study-workspace-view";

describe("ClaudeSetupBanner", () => {
  it("renders streamlined login and API key fallback when unauthenticated", async () => {
    const user = userEvent.setup();
    const onLoginClick = vi.fn();
    const onRecheck = vi.fn();
    const onSaveApiKey = vi.fn();

    render(
      <ClaudeSetupBanner
        locale="ko"
        status={{
          cli_installed: true,
          cli_version: "2.1.346",
          authenticated: false,
          auth_method: null,
          email: null,
          subscription_type: null,
          api_key_configured: false,
          setup_guidance: "Sign in required",
        }}
        authUrl={null}
        busy={false}
        onLoginClick={onLoginClick}
        onRecheck={onRecheck}
        onSaveApiKey={onSaveApiKey}
      />
    );

    await user.click(screen.getByRole("button", { name: /Claude 계정으로 로그인/ }));
    expect(onLoginClick).toHaveBeenCalledTimes(1);

    const apiInput = screen.getByPlaceholderText(/sk-ant-/);
    await user.type(apiInput, "sk-ant-test-123");
    await user.click(screen.getByRole("button", { name: /API 키 저장/ }));
    expect(onSaveApiKey).toHaveBeenCalledWith("sk-ant-test-123");
  });

  it("lets the user paste the OAuth authorization code from the banner while login awaits it", async () => {
    const user = userEvent.setup();
    const onSubmitOauthCode = vi.fn();

    render(
      <ClaudeSetupBanner
        locale="ko"
        status={{
          cli_installed: true,
          cli_version: "2.1.346",
          authenticated: false,
          auth_method: null,
          email: null,
          subscription_type: null,
          api_key_configured: false,
          setup_guidance: null,
          awaiting_oauth_code: true,
          pending_auth_url: "https://claude.ai/oauth/authorize?pkce=1",
        }}
        authUrl={null}
        busy={false}
        onLoginClick={vi.fn()}
        onRecheck={vi.fn()}
        onSaveApiKey={vi.fn()}
        onSubmitOauthCode={onSubmitOauthCode}
      />
    );

    expect(screen.getByRole("link", { name: /인증 페이지/ })).toHaveAttribute(
      "href",
      "https://claude.ai/oauth/authorize?pkce=1"
    );
    await user.type(screen.getByPlaceholderText(/화면에 표시된 코드/), "  banner-code-1  ");
    await user.click(screen.getByRole("button", { name: /인증 코드 제출/ }));
    expect(onSubmitOauthCode).toHaveBeenCalledWith("banner-code-1");
  });
});

describe("ProblemCard", () => {
  const sampleProblem: ProblemWithAttempts = {
    id: "prob-1",
    origin: "textbook_extracted",
    textbook_id: "book-1",
    exam_scope_id: "scope-1",
    study_unit_id: "unit-1",
    parent_problem_id: null,
    display_order: 0,
    problem_type: "derivation",
    difficulty: "medium",
    prompt_markdown: "정적분 $\\int_0^1 x e^{-x} dx$ 를 구하시오.",
    choices: [],
    reference_solution_markdown: "$1 - 2e^{-1}$",
    grading_rubric_markdown: "부분적분 100점",
    concept_tags: ["integration-by-parts"],
    is_recommended: true,
    recommendation_reason: "핵심 빈출 유형",
    in_problem_bank: false,
    attempts: [
      {
        id: "att-1",
        problem_id: "prob-1",
        submitted_answer_markdown: "-1",
        transcribed_solution_markdown: "**Photo 1** $u = x$",
        score: 65,
        max_score: 100,
        verdict: "partially_correct",
        feedback_markdown: "2번째 사진 3번째 줄 부호 오류",
        weak_concepts: ["integration-by-parts"],
        chat_session_id: "chat-1",
        feedback_message_id: "msg-1",
        images: [
          {
            id: "img-1",
            display_order: 0,
            url_path: "/api/storage/attempts/att-1/page_01.png",
            mime_type: "image/png",
          },
          {
            id: "img-2",
            display_order: 1,
            url_path: "/api/storage/attempts/att-1/page_02.png",
            mime_type: "image/png",
          },
        ],
      },
    ],
  };

  it("uploads multiple solution photos with typed answer and renders previous photo gallery + AI transcription", async () => {
    const user = userEvent.setup();
    const onSubmitAttempt = vi.fn().mockResolvedValue(undefined);

    render(
      <ProblemCard
        locale="ko"
        problem={sampleProblem}
        submitting={false}
        onSubmitAttempt={onSubmitAttempt}
        onSynthesizeVariant={vi.fn()}
        onAskAboutProblem={vi.fn()}
      />
    );

    expect(screen.getByText(/추천 문제/)).toBeInTheDocument();
    expect(screen.queryAllByText("integration-by-parts")).toHaveLength(0);
    expect(screen.queryByText("보통")).toBeNull();
    expect(screen.getAllByRole("img")).toHaveLength(2);
    expect(screen.getByText(/Photo 1/)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/답안이나 수식/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /답안 작성/ }));
    expect(screen.getByPlaceholderText(/답안이나 수식/)).toBeInTheDocument();

    const fileInput = screen.getByTestId("solution-photo-input-prob-1");
    const file1 = new File(["img1"], "sol1.png", { type: "image/png" });
    const file2 = new File(["img2"], "sol2.jpg", { type: "image/jpeg" });
    await user.upload(fileInput, [file1, file2]);

    const textarea = screen.getByPlaceholderText(/답안이나 수식/);
    await user.type(textarea, "1 - 2e^(-1)");

    await user.click(screen.getByRole("button", { name: /제출 및 AI 채점 받기/ }));

    expect(onSubmitAttempt).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText(/답안이나 수식/)).toBeNull();
    const firstCall = onSubmitAttempt.mock.calls[0];
    if (firstCall === undefined) {
      throw new Error("Expected onSubmitAttempt to be called");
    }
    const callArg = firstCall[0];
    expect(callArg.problemId).toBe("prob-1");
    expect(callArg.answerText).toBe("1 - 2e^(-1)");
    expect(callArg.photos).toHaveLength(2);
  });
});

describe("StudyWorkspaceView", () => {
  const scope: ExamScopeRecord = {
    id: "scope-1",
    user_id: "user-1",
    title: "미적분학 중간고사",
    description: "",
    output_language: "ko",
    preserve_english_terms: true,
    onboarding_completed: true,
    generation_status: "ready",
    onboarding_session_id: "onb-1",
  };

  const units: Array<StudyUnitView> = [
    {
      id: "unit-1",
      exam_scope_id: "scope-1",
      unit_index: 0,
      title: "부분적분법",
      active_revision_number: 2,
      content_markdown:
        '# 부분적분법 (직관 보강)\n\n$$\\int u\\,dv = uv - \\int v\\,du$$\n\n:::problem{id="prob-1"}\n:::',
      revisions: [
        { revision_number: 1, change_summary: "초기 생성", content_markdown: "# 초기" },
        {
          revision_number: 2,
          change_summary: "직관 보강",
          content_markdown: "# 부분적분법 (직관 보강)",
        },
      ],
    },
  ];

  const problems: Array<ProblemWithAttempts> = [
    {
      id: "prob-1",
      origin: "textbook_extracted",
      textbook_id: "book-1",
      exam_scope_id: "scope-1",
      study_unit_id: "unit-1",
      parent_problem_id: null,
      display_order: 0,
      problem_type: "short_answer",
      difficulty: "easy",
      prompt_markdown: "기본 적분 문제 1",
      choices: [],
      reference_solution_markdown: "1",
      grading_rubric_markdown: "100",
      concept_tags: ["integral"],
      is_recommended: false,
      recommendation_reason: null,
      in_problem_bank: false,
      attempts: [],
    },
  ];

  const sessions: Array<ChatSessionRecord> = [
    { id: "chat-1", exam_scope_id: "scope-1", session_kind: "study", title: "세션 1" },
    { id: "chat-2", exam_scope_id: "scope-1", session_kind: "study", title: "오답 복습 세션" },
  ];

  const messages: Array<ChatMessageRecord> = [
    {
      id: "m-1",
      chat_session_id: "chat-1",
      role: "assistant",
      content_markdown: "2번째 사진 3번째 줄 부호를 확인해 보세요.",
      selection_context_json: null,
      interactive_ui_json: null,
      related_problem_id: "prob-1",
    },
  ];

  it("supports collapsible multi-session AI chat, tucked-away corner revision menu, and KaTeX rendering", async () => {
    const user = userEvent.setup();
    const onChatOpenChange = vi.fn();
    const onSelectSession = vi.fn();
    const onSwitchRevision = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <StudyWorkspaceView
          locale="ko"
          resolvedTheme="light"
          scope={scope}
          units={units}
          problems={problems}
          sessions={sessions}
          activeSessionId="chat-1"
          messages={messages}
          streamingMessageId={null}
          streamingTool={null}
          chatOpen={true}
          onChatOpenChange={onChatOpenChange}
          onSelectSession={onSelectSession}
          onCreateSession={vi.fn().mockResolvedValue(undefined)}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onSwitchRevision={onSwitchRevision}
          onSubmitProblemAttempt={vi.fn().mockResolvedValue(undefined)}
          onOpenSynthesizeModal={vi.fn()}
          onOpenExamScratchpad={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/부분적분법 \(직관 보강\)/)).toBeInTheDocument();
    expect(screen.getByText(/기본 적분 문제 1/)).toBeInTheDocument();
    expect(screen.getByText(/2번째 사진 3번째 줄 부호를 확인해 보세요/)).toBeInTheDocument();
    expect(screen.queryByText(/v2 · 직관 보강/)).toBeNull();

    const revTrigger = screen.getByRole("button", { name: "노트 버전" });
    await user.click(revTrigger);
    await user.click(await screen.findByRole("menuitemradio", { name: /v1/ }));
    expect(onSwitchRevision).toHaveBeenCalledWith("unit-1", 1);

    await user.click(screen.getByRole("button", { name: /채팅 접기/ }));
    expect(onChatOpenChange).toHaveBeenCalledWith(false);
  });

  it("hides the corner revision trigger completely when a unit only has v1", () => {
    const singleRevUnits: Array<StudyUnitView> = [
      {
        id: "unit-single",
        exam_scope_id: "scope-1",
        unit_index: 0,
        title: "단일 버전 단원",
        active_revision_number: 1,
        content_markdown: "# 단일 버전 단원",
        revisions: [
          { revision_number: 1, change_summary: "초기 생성", content_markdown: "# 초기" },
        ],
      },
    ];

    render(
      <MemoryRouter>
        <StudyWorkspaceView
          locale="ko"
          resolvedTheme="light"
          scope={scope}
          units={singleRevUnits}
          problems={problems}
          sessions={sessions}
          activeSessionId="chat-1"
          messages={messages}
          streamingMessageId={null}
          streamingTool={null}
          chatOpen={false}
          onChatOpenChange={vi.fn()}
          onSelectSession={vi.fn()}
          onCreateSession={vi.fn().mockResolvedValue(undefined)}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onSwitchRevision={vi.fn().mockResolvedValue(undefined)}
          onSubmitProblemAttempt={vi.fn().mockResolvedValue(undefined)}
          onOpenSynthesizeModal={vi.fn()}
          onOpenExamScratchpad={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByRole("button", { name: "노트 버전" })).toBeNull();
  });
});
