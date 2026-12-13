import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { ScopesPage } from "../../pages/scopes-page";

describe("Hierarchical section depth selector on ScopesPage", () => {
  it("filters out auxiliary TOC/answer sections by default, switches depth 1 vs depth 2, and cascades chapter/subsection selection", async () => {
    const user = userEvent.setup();
    const listScopesSpy = vi.spyOn(api, "listExamScopes").mockResolvedValue([]);
    const listBooksSpy = vi.spyOn(api, "listTextbooks").mockResolvedValue([
      {
        id: "book-phys",
        user_id: "u1",
        title: "대학물리학",
        source_filename: "phys.pdf",
        source_format: "pdf",
        file_path: "/app/storage/phys.pdf",
        extracted_markdown_path: "/app/storage/extracted.md",
        extraction_status: "completed",
        total_chunks: 150,
        completed_chunks: 150,
        error_message: null,
      },
    ]);
    const detailSpy = vi.spyOn(api, "getTextbookDetail").mockResolvedValue({
      textbook: {
        id: "book-phys",
        user_id: "u1",
        title: "대학물리학",
        source_filename: "phys.pdf",
        source_format: "pdf",
        file_path: "/app/storage/phys.pdf",
        extracted_markdown_path: "/app/storage/extracted.md",
        extraction_status: "completed",
        total_chunks: 150,
        completed_chunks: 150,
        error_message: null,
      },
      extracted_markdown: "# 대학물리학",
      sections: [
        {
          id: "sec-toc",
          textbook_id: "book-phys",
          parent_section_id: null,
          section_index: 0,
          depth: 1,
          section_kind: "front_matter",
          chapter_label: "차례",
          title: "차례: PART 1 역학",
          start_page: 12,
          end_page: 16,
          content_markdown: "차례",
        },
        {
          id: "sec-ch10",
          textbook_id: "book-phys",
          parent_section_id: null,
          section_index: 1,
          depth: 1,
          section_kind: "content",
          chapter_label: "10",
          title: "고정축에 대한 강체의 회전",
          start_page: 240,
          end_page: 273,
          content_markdown: "10장",
        },
        {
          id: "sec-10-4",
          textbook_id: "book-phys",
          parent_section_id: "sec-ch10",
          section_index: 2,
          depth: 2,
          section_kind: "content",
          chapter_label: "10.4",
          title: "토크",
          start_page: 248,
          end_page: 250,
          content_markdown: "토크",
        },
        {
          id: "sec-10-6",
          textbook_id: "book-phys",
          parent_section_id: "sec-ch10",
          section_index: 3,
          depth: 2,
          section_kind: "content",
          chapter_label: "10.6",
          title: "관성 모멘트 계산",
          start_page: 255,
          end_page: 258,
          content_markdown: "관성 모멘트",
        },
        {
          id: "sec-ans",
          textbook_id: "book-phys",
          parent_section_id: null,
          section_index: 4,
          depth: 1,
          section_kind: "answer_key",
          chapter_label: "Answers 10",
          title: "퀴즈 및 연습문제 해답",
          start_page: 1160,
          end_page: 1162,
          content_markdown: "해답",
        },
      ],
    });
    const createScopeSpy = vi.spyOn(api, "createExamScope").mockResolvedValue({
      id: "scope-new",
      user_id: "u1",
      title: "중간고사",
      description: "",
      output_language: "ko",
      preserve_english_terms: true,
      onboarding_completed: false,
      generation_status: "onboarding",
      onboarding_session_id: "onb-new",
    });

    render(
      <MemoryRouter>
        <ScopesPage locale="ko" />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(listScopesSpy).toHaveBeenCalled();
    });

    await user.click(screen.getByRole("button", { name: /새 시험범위 만들기/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await waitFor(() => {
      expect(listBooksSpy).toHaveBeenCalled();
    });

    await user.click(screen.getByLabelText("대학물리학"));
    await waitFor(() => {
      expect(detailSpy).toHaveBeenCalledWith("book-phys");
    });

    expect(screen.queryByText(/차례: PART 1/)).toBeNull();
    expect(screen.queryByText(/퀴즈 및 연습문제 해답/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: /1단계 \(장\)/ }));
    expect(screen.getByText(/고정축에 대한 강체의 회전/)).toBeInTheDocument();
    expect(screen.queryByText(/관성 모멘트 계산/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: /2단계 \(절\)/ }));
    const expandBtn = screen.queryByRole("button", { name: /하위 단원 펼치기/ });
    if (expandBtn !== null) {
      await user.click(expandBtn);
    }
    expect(screen.getByText(/관성 모멘트 계산/)).toBeInTheDocument();

    await user.click(screen.getByLabelText(/10 · 고정축에 대한 강체의 회전/));
    await user.click(screen.getByLabelText(/10\.6 · 관성 모멘트 계산/));

    await user.type(screen.getByLabelText(/시험 이름/), "중간고사");
    await user.click(screen.getByRole("button", { name: /수준 검증 온보딩 시작/ }));

    await waitFor(() => {
      expect(createScopeSpy).toHaveBeenCalledTimes(1);
    });
    const payload = createScopeSpy.mock.calls[0];
    if (payload === undefined) {
      throw new Error("Expected createExamScope call");
    }
    const submittedSectionIds = payload[0].sources.map((s) => s.section_id);
    expect(submittedSectionIds).toContain("sec-10-4");
    expect(submittedSectionIds).not.toContain("sec-10-6");

    listScopesSpy.mockRestore();
    listBooksSpy.mockRestore();
    detailSpy.mockRestore();
    createScopeSpy.mockRestore();
  });
});
