import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type ChatStreamHandlers, type OnboardingStreamHandlers } from "../../lib/api";
import type { ChatMessageRecord, ExamScopeRecord } from "../../lib/types";
import { OnboardingPage } from "../../pages/onboarding-page";
import { StudyPage } from "../../pages/study-page";
import { MathMarkdown } from "../math-markdown";
import { TooltipProvider } from "../ui/tooltip";

const WIDGET = {
  title: "토크 시각화",
  initialHeight: 320,
  css: "",
  html: "<div>torque</div>",
  jsFunctions: "",
  jsExpressions: "",
};

function chatMessage(overrides: Partial<ChatMessageRecord>): ChatMessageRecord {
  return {
    id: "msg",
    chat_session_id: "sess-1",
    role: "assistant",
    content_markdown: "",
    selection_context_json: null,
    interactive_ui_json: null,
    related_problem_id: null,
    ...overrides,
  };
}

function examScope(overrides: Partial<ExamScopeRecord>): ExamScopeRecord {
  return {
    id: "scope-1",
    user_id: "u1",
    title: "물리 기말",
    description: "",
    output_language: "ko",
    preserve_english_terms: true,
    onboarding_completed: true,
    generation_status: "ready",
    onboarding_session_id: "onb-1",
    total_units: 1,
    completed_units: 1,
    generation_error: null,
    ...overrides,
  };
}

function sseFrame(payload: unknown, lineEnding = "\n"): string {
  return `data: ${JSON.stringify(payload)}${lineEnding}${lineEnding}`;
}

function sliceBytes(bytes: Uint8Array, size: number): Array<Uint8Array> {
  const chunks: Array<Uint8Array> = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.slice(offset, offset + size));
  }

  return chunks;
}

function controllableSseResponse(): {
  response: Response;
  push: (bytes: Uint8Array) => void;
  close: () => void;
} {
  const queued: Array<Uint8Array> = [];
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      for (const chunk of queued) {
        controller.enqueue(chunk);
      }
    },
  });

  return {
    response: new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    }),
    push(bytes) {
      if (controllerRef === null) {
        queued.push(bytes);

        return;
      }
      controllerRef.enqueue(bytes);
    },
    close() {
      if (controllerRef !== null) {
        controllerRef.close();
      }
    },
  };
}

function staticSseResponse(body: string, status = 200): Response {
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of sliceBytes(bytes, 4)) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  return new Response(stream, { status, headers: { "Content-Type": "text/event-stream" } });
}

function emit<T>(handler: ((value: T) => void) | undefined, value: T): void {
  if (handler === undefined) {
    throw new Error("Streaming handler was not provided");
  }
  act(() => {
    handler(value);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("api SSE streaming parsers", () => {
  it("decodes chunked UTF-8 SSE frames in real time and resolves with the final ChatMessageRecord", async () => {
    const finalRecord = chatMessage({
      id: "assistant-final",
      content_markdown: "토크는 $\\tau = rF$ 입니다.",
      interactive_ui_json: [WIDGET],
    });
    const firstFrame = new TextEncoder().encode(sseFrame({ type: "text_delta", delta: "토크는 " }));
    const rest = new TextEncoder().encode(
      [
        sseFrame({ type: "tool_start", tool: "render_interactive_ui" }, "\r\n"),
        sseFrame({ type: "interactive_ui", widget: WIDGET }),
        sseFrame({ type: "text_delta", delta: "$\\tau = rF$ 입니다." }, "\r\n"),
        sseFrame({ type: "done", message: finalRecord }),
      ].join("")
    );
    const sse = controllableSseResponse();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(sse.response);
    const onTextDelta = vi.fn();
    const onToolStart = vi.fn();
    const onInteractiveUi = vi.fn();
    let settled = false;

    const pending = api
      .streamChatMessage("sess-1", "토크가 뭐야?", null, {
        onTextDelta,
        onToolStart,
        onInteractiveUi,
      })
      .finally(() => {
        settled = true;
      });

    sse.push(firstFrame.slice(0, 38));
    sse.push(firstFrame.slice(38));

    await waitFor(() => {
      expect(onTextDelta).toHaveBeenCalledWith("토크는 ");
    });
    expect(onToolStart).not.toHaveBeenCalled();
    expect(settled).toBe(false);

    for (const chunk of sliceBytes(rest, 5)) {
      sse.push(chunk);
    }
    sse.close();

    await expect(pending).resolves.toEqual(finalRecord);
    expect(onToolStart).toHaveBeenCalledWith("render_interactive_ui");
    expect(onInteractiveUi).toHaveBeenCalledWith(WIDGET);
    expect(onTextDelta.mock.calls).toEqual([["토크는 "], ["$\\tau = rF$ 입니다."]]);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/chat-sessions/sess-1/messages/stream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ content: "토크가 뭐야?", selection: null }),
      })
    );
  });

  it("rejects with the streamed error message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      staticSseResponse(
        sseFrame({ type: "text_delta", delta: "부분 " }) +
          sseFrame({ type: "error", error: "Claude quota exceeded" })
      )
    );
    const onTextDelta = vi.fn();

    await expect(api.streamChatMessage("sess-1", "q", null, { onTextDelta })).rejects.toThrow(
      "Claude quota exceeded"
    );
    expect(onTextDelta).toHaveBeenCalledWith("부분 ");
  });

  it("rejects on a non-2xx HTTP status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(staticSseResponse("boom", 500));

    await expect(api.streamChatMessage("sess-1", "q", null)).rejects.toThrow(/500/);
  });

  it("streams onboarding turns and resolves with messages and scope", async () => {
    const scope = examScope({ id: "scope-onb", generation_status: "generating" });
    const reply = chatMessage({ id: "a1", content_markdown: "안녕하세요!" });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        staticSseResponse(
          sseFrame({ type: "text_delta", delta: "안녕하세요!" }) +
            sseFrame({ type: "tool_start", tool: "start_study_material_generation" }) +
            sseFrame({ type: "done", reply: "안녕하세요!", messages: [reply], scope })
        )
      );
    const onTextDelta = vi.fn();
    const onToolStart = vi.fn();

    await expect(
      api.streamOnboardingChat("scope-onb", null, { onTextDelta, onToolStart })
    ).resolves.toEqual({ reply: "안녕하세요!", messages: [reply], scope });
    expect(onTextDelta).toHaveBeenCalledWith("안녕하세요!");
    expect(onToolStart).toHaveBeenCalledWith("start_study_material_generation");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/exam-scopes/scope-onb/onboarding/chat/stream",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ message: null }) })
    );
  });
});

describe("MathMarkdown while an svg block is still streaming", () => {
  it("does not render a partial svg diagram before the closing tag arrives", () => {
    const { container } = render(
      <MathMarkdown markdown={'```svg\n<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"'} />
    );

    expect(container.querySelector("figure.markdown-diagram")).toBeNull();
    expect(container.querySelector("circle")).toBeNull();
  });
});

describe("StudyPage AI tutor live streaming", () => {
  it("renders streamed text, tool status, and interactive widgets before the stream resolves", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getExamScope").mockResolvedValue(examScope({}));
    vi.spyOn(api, "listStudyUnits").mockResolvedValue([
      {
        id: "unit-1",
        exam_scope_id: "scope-1",
        unit_index: 0,
        title: "회전 운동",
        active_revision_number: 1,
        content_markdown: "회전 운동 본문",
        revisions: [{ revision_number: 1, change_summary: "", content_markdown: "회전 운동 본문" }],
      },
    ]);
    vi.spyOn(api, "listScopeProblems").mockResolvedValue([]);
    vi.spyOn(api, "listChatSessions").mockResolvedValue([
      { id: "sess-1", exam_scope_id: "scope-1", session_kind: "study", title: "토크 질문" },
    ]);
    const finalAssistant = chatMessage({
      id: "assistant-final",
      content_markdown: "토크는 $\\tau = rF$ 입니다. 최종본",
      interactive_ui_json: [WIDGET],
    });
    const listMessagesSpy = vi.spyOn(api, "listChatMessages").mockResolvedValue([]);
    let captured: ChatStreamHandlers | undefined;
    let resolveStream: (message: ChatMessageRecord) => void = () => undefined;
    const streamSpy = vi
      .spyOn(api, "streamChatMessage")
      .mockImplementation((_sessionId, _content, _selection, handlers) => {
        captured = handlers;

        return new Promise<ChatMessageRecord>((resolve) => {
          resolveStream = resolve;
        });
      });

    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={["/scopes/scope-1/study"]}>
          <Routes>
            <Route
              path="/scopes/:scopeId/study"
              element={<StudyPage locale="ko" resolvedTheme="dark" />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );

    await screen.findByText("회전 운동 본문");
    await user.type(screen.getByPlaceholderText(/질문하거나/), "토크가 뭐야?");
    await user.click(screen.getByRole("button", { name: "전송" }));

    await waitFor(() => {
      expect(captured).toBeDefined();
    });
    expect(streamSpy).toHaveBeenCalledWith("sess-1", "토크가 뭐야?", null, expect.any(Object), {
      model: "opus",
      effort: "high",
    });
    expect(screen.getByText("AI가 답변을 작성하는 중...")).toBeInTheDocument();

    const handlers = captured;
    if (handlers === undefined) {
      throw new Error("handlers missing");
    }

    emit(handlers.onTextDelta, "토크는 ");
    expect(screen.getByText(/토크는/)).toBeInTheDocument();
    expect(screen.queryByText("AI가 답변을 작성하는 중...")).toBeNull();

    emit(handlers.onToolStart, "render_interactive_ui");
    expect(screen.getByText("인터랙티브 시각화 생성 중…")).toBeInTheDocument();

    emit(handlers.onInteractiveUi, WIDGET);
    expect(screen.getByTitle("토크 시각화")).toBeInTheDocument();

    emit(handlers.onTextDelta, "$\\tau = rF$ 입니다.");
    expect(screen.queryByText("인터랙티브 시각화 생성 중…")).toBeNull();
    expect(screen.getByText(/입니다\./)).toBeInTheDocument();
    expect(document.querySelector("aside .katex")).not.toBeNull();

    listMessagesSpy.mockResolvedValue([
      chatMessage({ id: "user-1", role: "user", content_markdown: "토크가 뭐야?" }),
      finalAssistant,
    ]);
    await act(async () => {
      resolveStream(finalAssistant);
    });

    expect(await screen.findByText(/최종본/)).toBeInTheDocument();
    expect(screen.queryByText("AI가 답변을 작성하는 중...")).toBeNull();
  });
});

describe("OnboardingPage live streaming", () => {
  it("streams the first diagnostic turn live and transitions into generation progress", async () => {
    vi.spyOn(api, "getExamScope")
      .mockResolvedValueOnce(
        examScope({
          id: "scope-onb",
          generation_status: "onboarding",
          onboarding_completed: false,
          total_units: 0,
          completed_units: 0,
        })
      )
      .mockResolvedValue(
        examScope({
          id: "scope-onb",
          generation_status: "generating",
          total_units: 4,
          completed_units: 1,
        })
      );
    vi.spyOn(api, "listChatMessages").mockResolvedValue([]);
    let captured: OnboardingStreamHandlers | undefined;
    let resolveStream: (result: {
      reply: string;
      messages: Array<ChatMessageRecord>;
      scope: ExamScopeRecord | null;
    }) => void = () => undefined;
    const streamSpy = vi
      .spyOn(api, "streamOnboardingChat")
      .mockImplementation((_scopeId, _message, handlers) => {
        captured = handlers;

        return new Promise((resolve) => {
          resolveStream = resolve;
        });
      });

    render(
      <MemoryRouter initialEntries={["/scopes/scope-onb/onboarding"]}>
        <Routes>
          <Route path="/scopes/:scopeId/onboarding" element={<OnboardingPage locale="ko" />} />
          <Route path="/scopes/:scopeId/study" element={<div>STUDY_READY</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(captured).toBeDefined();
    });
    expect(streamSpy).toHaveBeenCalledWith("scope-onb", null, expect.any(Object));

    const handlers = captured;
    if (handlers === undefined) {
      throw new Error("handlers missing");
    }

    emit(handlers.onTextDelta, "안녕하세요! 선수 지식을 ");
    expect(screen.getByText(/안녕하세요! 선수 지식을/)).toBeInTheDocument();
    expect(screen.queryByText("AI가 답변을 작성하는 중...")).toBeNull();

    emit(handlers.onToolStart, "patch_scratchpad_section");
    expect(screen.getByText("학습 메모리 업데이트 중…")).toBeInTheDocument();

    await act(async () => {
      resolveStream({
        reply: "안녕하세요! 선수 지식을 확인했습니다.",
        messages: [
          chatMessage({
            id: "a1",
            chat_session_id: "onb-1",
            content_markdown: "안녕하세요! 선수 지식을 확인했습니다.",
          }),
        ],
        scope: examScope({
          id: "scope-onb",
          generation_status: "generating",
          total_units: 4,
          completed_units: 1,
        }),
      });
    });

    expect(await screen.findByText(/1\s*\/\s*4/)).toBeInTheDocument();
    expect(screen.getByText("안녕하세요! 선수 지식을 확인했습니다.")).toBeInTheDocument();
    expect(screen.queryByText("학습 메모리 업데이트 중…")).toBeNull();
  });
});
