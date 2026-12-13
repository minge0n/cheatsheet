import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import type { ProblemWithAttempts } from "../../lib/types";
import { TextbooksPage } from "../../pages/textbooks-page";
import { ProblemCard } from "../problem-card";

describe("Drag-to-upload workflows", () => {
  it("accepts a dragged-and-dropped textbook file on TextbooksPage and uploads it", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "listTextbooks").mockResolvedValue([]);
    const uploadSpy = vi.spyOn(api, "uploadTextbook").mockResolvedValue({
      id: "tb-dropped-1",
      user_id: "user-1",
      title: "linear_algebra",
      source_filename: "linear_algebra.pdf",
      source_format: "pdf",
      file_path: "/app/storage/textbooks/tb-dropped-1/linear_algebra.pdf",
      extracted_markdown_path: null,
      extraction_status: "pending",
      total_chunks: 0,
      completed_chunks: 0,
      error_message: null,
    });

    render(<TextbooksPage locale="ko" />);
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalled();
    });

    expect(screen.queryByTestId("textbook-dropzone")).toBeNull();
    await user.click(screen.getByRole("button", { name: "교재 업로드" }));
    const dialog = await screen.findByRole("dialog");

    const dropzone = within(dialog).getByTestId("textbook-dropzone");
    const pdfFile = new File(["%PDF-1.7"], "linear_algebra.pdf", {
      type: "application/pdf",
    });

    fireEvent.dragOver(dropzone, {
      dataTransfer: { files: [pdfFile] },
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [pdfFile] },
    });

    expect(within(dialog).getByText("linear_algebra.pdf")).toBeInTheDocument();

    const submitBtn = within(dialog).getByRole("button", { name: /교재 업로드/ });
    expect(submitBtn).not.toBeDisabled();
    await user.click(submitBtn);

    expect(uploadSpy).toHaveBeenCalledWith("linear_algebra", pdfFile);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByText("linear_algebra")).toBeInTheDocument();

    listSpy.mockRestore();
    uploadSpy.mockRestore();
  });

  it("accepts multiple dragged-and-dropped solution photos on ProblemCard", async () => {
    const user = userEvent.setup();
    const onSubmitAttempt = vi.fn().mockResolvedValue(undefined);
    const problem: ProblemWithAttempts = {
      id: "prob-drop-1",
      origin: "textbook_extracted",
      textbook_id: "tb-1",
      exam_scope_id: "scope-1",
      study_unit_id: "unit-1",
      parent_problem_id: null,
      display_order: 0,
      problem_type: "descriptive",
      difficulty: "medium",
      prompt_markdown: "도함수를 구하시오.",
      choices: [],
      reference_solution_markdown: "$2x$",
      grading_rubric_markdown: "100",
      concept_tags: ["derivative"],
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
        onSubmitAttempt={onSubmitAttempt}
        onSynthesizeVariant={vi.fn()}
        onAskAboutProblem={vi.fn()}
      />
    );

    const dropzone = screen.getByTestId("problem-photo-dropzone-prob-drop-1");
    const photo1 = new File(["p1"], "handwritten_1.png", { type: "image/png" });
    const photo2 = new File(["p2"], "handwritten_2.jpg", { type: "image/jpeg" });

    fireEvent.dragOver(dropzone, {
      dataTransfer: { files: [photo1, photo2] },
    });
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [photo1, photo2] },
    });

    expect(screen.getByText("handwritten_1.png")).toBeInTheDocument();
    expect(screen.getByText("handwritten_2.jpg")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /제출 및 AI 채점 받기/ }));
    expect(onSubmitAttempt).toHaveBeenCalledTimes(1);
    const firstCall = onSubmitAttempt.mock.calls[0];
    if (firstCall === undefined) {
      throw new Error("Expected onSubmitAttempt call");
    }
    expect(firstCall[0].photos).toHaveLength(2);
  });
});
