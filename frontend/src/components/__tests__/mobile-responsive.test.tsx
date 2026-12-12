import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { api } from "../../lib/api";
import type { ProblemWithAttempts } from "../../lib/types";
import { ProblemCard } from "../problem-card";
import { Input } from "../ui/input";

describe("Mobile responsiveness and touch workflows", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders mobile bottom navigation bar and 16px mobile text-base on Input to prevent iOS Safari zoom", async () => {
    vi.spyOn(api, "getUser").mockResolvedValue({
      id: "user-1",
      handle: "default",
      display_name: "Default",
      ui_locale: "ko",
      theme: "system",
    });
    vi.spyOn(api, "getClaudeStatus").mockResolvedValue({
      cli_installed: true,
      cli_version: "1.0.0",
      authenticated: true,
      auth_method: "oauth",
      email: null,
      subscription_type: null,
      api_key_configured: false,
      setup_guidance: null,
    });
    vi.spyOn(api, "listExamScopes").mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={["/scopes"]}>
        <App />
      </MemoryRouter>
    );

    await screen.findByText("아직 시험범위가 없습니다. 새 시험범위를 만들어 보세요.");
    const mobileNav = screen.getByTestId("mobile-bottom-nav");
    expect(await within(mobileNav).findByLabelText("Claude 연결됨")).toBeInTheDocument();
    expect(within(mobileNav).getByRole("link", { name: /설정/ })).toHaveAttribute(
      "href",
      "/settings"
    );

    const { container: inputContainer } = render(<Input placeholder="mobile check" />);
    const inputEl = inputContainer.querySelector("input");
    expect(inputEl).not.toBeNull();
    if (inputEl !== null) {
      expect(inputEl.className).toContain("text-base");
    }
  });

  it("provides direct mobile camera capture input alongside multi-photo gallery input on ProblemCard", () => {
    const problem: ProblemWithAttempts = {
      id: "prob-mobile-1",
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

    const cameraInput = screen.getByTestId("solution-camera-input-prob-mobile-1");
    expect(cameraInput).toHaveAttribute("capture", "environment");
  });
});
