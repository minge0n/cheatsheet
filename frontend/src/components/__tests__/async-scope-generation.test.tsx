import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { OnboardingPage } from "../../pages/onboarding-page";

describe("Async background scope generation polling on OnboardingPage", () => {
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
});
