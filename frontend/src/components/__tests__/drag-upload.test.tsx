import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import type { ProblemWithAttempts, TextbookRecord } from "../../lib/types";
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

    expect(uploadSpy).toHaveBeenCalledWith("linear_algebra", pdfFile, expect.any(Function));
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

const MB = 1024 * 1024;

function textbookRecord(overrides: Partial<TextbookRecord>): TextbookRecord {
  return {
    id: "tb-1",
    user_id: "user-1",
    title: "big_book",
    source_filename: "big_book.pdf",
    source_format: "pdf",
    file_path: "/app/storage/textbooks/tb-1/big_book.pdf",
    extracted_markdown_path: null,
    extraction_status: "pending",
    total_chunks: 0,
    completed_chunks: 0,
    error_message: null,
    ...overrides,
  };
}

type ProgressListener = (event: ProgressEvent) => void;

class FakeXhr {
  static instances: Array<FakeXhr> = [];
  method = "";
  url = "";
  body: unknown = null;
  status = 0;
  responseText = "";
  uploadListeners: Array<ProgressListener> = [];
  listeners = new Map<string, Array<() => void>>();
  upload = {
    addEventListener: (type: string, listener: ProgressListener): void => {
      if (type === "progress") {
        this.uploadListeners.push(listener);
      }
    },
  };

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  addEventListener(type: string, listener: () => void): void {
    const existing = this.listeners.get(type);
    this.listeners.set(type, existing === undefined ? [listener] : [...existing, listener]);
  }

  send(body: unknown): void {
    this.body = body;
  }

  emitUpload(loaded: number, total: number): void {
    const event = new ProgressEvent("progress", { lengthComputable: true, loaded, total });
    for (const listener of this.uploadListeners) {
      listener(event);
    }
  }

  emit(type: string): void {
    const listeners = this.listeners.get(type);
    for (const listener of listeners === undefined ? [] : listeners) {
      listener();
    }
  }
}

describe("Textbook upload progress", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    FakeXhr.instances = [];
  });

  it("renders live upload percentage and bytes in the modal, then a server-saving label at 100%", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listTextbooks").mockResolvedValue([]);
    let reportProgress: (progress: { loaded: number; total: number; percent: number }) => void =
      () => undefined;
    let finishUpload: (record: TextbookRecord) => void = () => undefined;
    const uploadSpy = vi
      .spyOn(api, "uploadTextbook")
      .mockImplementation((_title, _file, onProgress) => {
        if (onProgress !== undefined) {
          reportProgress = onProgress;
        }

        return new Promise<TextbookRecord>((resolve) => {
          finishUpload = resolve;
        });
      });

    render(<TextbooksPage locale="ko" />);
    await user.click(screen.getByRole("button", { name: "교재 업로드" }));
    const dialog = await screen.findByRole("dialog");
    const pdfFile = new File(["%PDF-1.7"], "big_book.pdf", { type: "application/pdf" });
    fireEvent.drop(within(dialog).getByTestId("textbook-dropzone"), {
      dataTransfer: { files: [pdfFile] },
    });
    await user.click(within(dialog).getByRole("button", { name: /교재 업로드/ }));

    expect(uploadSpy).toHaveBeenCalledWith("big_book", pdfFile, expect.any(Function));

    act(() => {
      reportProgress({ loaded: 124.5 * MB, total: 780 * MB, percent: 16 });
    });
    const panel = within(dialog).getByTestId("textbook-upload-progress");
    expect(within(panel).getByText("파일 업로드 중")).toBeInTheDocument();
    expect(within(panel).getByText("16%")).toBeInTheDocument();
    expect(within(panel).getByText(/124\.5 MB \/ 780\.0 MB/)).toBeInTheDocument();
    expect(within(panel).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "16");

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    act(() => {
      reportProgress({ loaded: 780 * MB, total: 780 * MB, percent: 100 });
    });
    expect(within(panel).getByText("서버에 저장 · 추출 준비 중…")).toBeInTheDocument();
    expect(within(panel).queryByText("파일 업로드 중")).toBeNull();

    await act(async () => {
      finishUpload(textbookRecord({ id: "tb-big", title: "big_book" }));
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("streams FormData through XMLHttpRequest and reports upload progress events", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const onProgress = vi.fn();
    const file = new File(["%PDF-1.7"], "big_book.pdf", { type: "application/pdf" });

    const pending = api.uploadTextbook("big_book", file, onProgress);
    const xhr = FakeXhr.instances[0];
    if (xhr === undefined) {
      throw new Error("Expected an XMLHttpRequest instance");
    }

    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("/api/textbooks");
    expect(xhr.body).toBeInstanceOf(FormData);
    if (!(xhr.body instanceof FormData)) {
      throw new Error("Expected FormData body");
    }
    expect(xhr.body.get("title")).toBe("big_book");
    expect(xhr.body.get("file")).toBeInstanceOf(File);

    xhr.emitUpload(390 * MB, 780 * MB);
    expect(onProgress).toHaveBeenLastCalledWith({ loaded: 390 * MB, total: 780 * MB, percent: 50 });

    xhr.status = 201;
    xhr.responseText = JSON.stringify(textbookRecord({ id: "tb-xhr", title: "big_book" }));
    xhr.emit("load");

    await expect(pending).resolves.toMatchObject({ id: "tb-xhr", title: "big_book" });
  });

  it("surfaces the server error message when the upload is rejected", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const file = new File(["%PDF-1.7"], "big_book.pdf", { type: "application/pdf" });

    const pending = api.uploadTextbook("big_book", file);
    const xhr = FakeXhr.instances[0];
    if (xhr === undefined) {
      throw new Error("Expected an XMLHttpRequest instance");
    }
    xhr.status = 413;
    xhr.responseText = "payload too large";
    xhr.emit("load");

    await expect(pending).rejects.toThrow("API 413: payload too large");
  });

  it("shows a TOC analysis stage before chunks exist, then chunk progress with percent", async () => {
    vi.spyOn(api, "listTextbooks").mockResolvedValue([
      textbookRecord({ id: "tb-planning", title: "planning_book", total_chunks: 0 }),
      textbookRecord({
        id: "tb-chunking",
        title: "chunking_book",
        extraction_status: "processing",
        total_chunks: 8,
        completed_chunks: 3,
      }),
    ]);

    render(<TextbooksPage locale="en" />);

    expect(await screen.findByText("Analyzing TOC & slicing PDF…")).toBeInTheDocument();
    expect(screen.queryByText("0/0")).toBeNull();
    expect(screen.getByText("3/8 (38%)")).toBeInTheDocument();
  });
});
