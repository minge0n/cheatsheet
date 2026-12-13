import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import type { ProblemWithAttempts } from "../../lib/types";
import { ProblemBankPage } from "../../pages/problem-bank-page";
import { StudyWorkspaceView } from "../study-workspace-view";

function makeProblem(index: number): ProblemWithAttempts {
  return {
    id: `prob-pg-${index}`,
    origin: "textbook_extracted",
    textbook_id: "tb-1",
    exam_scope_id: "scope-1",
    study_unit_id: "unit-1",
    parent_problem_id: null,
    display_order: index,
    problem_type: "short_answer",
    difficulty: "medium",
    prompt_markdown: `연습 문제 번호 ${index}`,
    choices: [],
    reference_solution_markdown: "1",
    grading_rubric_markdown: "100",
    concept_tags: ["physics"],
    is_recommended: false,
    recommendation_reason: null,
    in_problem_bank: true,
    attempts: [],
  };
}

describe("Problem Bank and Study Workspace pagination", () => {
  it("fetches server-paginated pages in ProblemBankPage using shadcn Pagination controls", async () => {
    const user = userEvent.setup();
    const listScopesSpy = vi.spyOn(api, "listExamScopes").mockResolvedValue([]);
    const listBooksSpy = vi.spyOn(api, "listTextbooks").mockResolvedValue([]);
    const bankSpy = vi.spyOn(api, "listProblemBank").mockImplementation(async (params) => {
      const p = params !== undefined && params.page !== undefined ? params.page : 1;

      return {
        items: [makeProblem(p * 10 + 1), makeProblem(p * 10 + 2)],
        total: 1570,
        page: p,
        page_size: 15,
        total_pages: 105,
      };
    });

    render(
      <MemoryRouter>
        <ProblemBankPage locale="ko" />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(bankSpy).toHaveBeenCalled();
    });

    expect(screen.getByText(/연습 문제 번호 11/)).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /페이지 이동/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /다음/ }));

    await waitFor(() => {
      expect(screen.getByText(/연습 문제 번호 21/)).toBeInTheDocument();
    });

    listScopesSpy.mockRestore();
    listBooksSpy.mockRestore();
    bankSpy.mockRestore();
  });

  it("paginates additional practice problems in StudyWorkspaceView so large scopes render at most 12 cards per page", async () => {
    const user = userEvent.setup();
    const twentyProblems = Array.from({ length: 20 }, (_, i) => makeProblem(i + 1));

    render(
      <MemoryRouter>
        <StudyWorkspaceView
          locale="ko"
          resolvedTheme="light"
          scope={{
            id: "scope-1",
            user_id: "u1",
            title: "물리학 중간",
            description: "",
            output_language: "ko",
            preserve_english_terms: true,
            onboarding_completed: true,
            generation_status: "ready",
            onboarding_session_id: "onb-1",
          }}
          units={[
            {
              id: "unit-1",
              exam_scope_id: "scope-1",
              unit_index: 0,
              title: "1장 역학",
              active_revision_number: 1,
              content_markdown: "# 1장 역학 개념",
              revisions: [
                { revision_number: 1, change_summary: "초기", content_markdown: "# 1장 역학 개념" },
              ],
            },
          ]}
          problems={twentyProblems}
          sessions={[]}
          activeSessionId={null}
          messages={[]}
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

    expect(screen.getByText("연습 문제 번호 1")).toBeInTheDocument();
    expect(screen.queryByText("연습 문제 번호 15")).toBeNull();

    await user.click(screen.getByRole("button", { name: /다음/ }));
    expect(screen.getByText("연습 문제 번호 15")).toBeInTheDocument();
  });
});
