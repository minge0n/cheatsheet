import { Loader2 } from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { ErrorNotice } from "../components/page-shell";
import { ProblemSynthesizerDialog } from "../components/problem-synthesizer-dialog";
import { ScratchpadDialog } from "../components/scratchpad-dialog";
import { StudyWorkspaceView } from "../components/study-workspace-view";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { t } from "../lib/i18n";
import type { ResolvedTheme } from "../lib/open-intelligent-ui-sandbox";
import type {
  ChatMessageRecord,
  ChatSendOptions,
  ChatSessionRecord,
  ExamScopeRecord,
  ProblemWithAttempts,
  SelectionContext,
  StudyUnitView,
  ThemePreference,
  UiLocale,
} from "../lib/types";

function prefersDesktopChat(): boolean {
  if (typeof window.matchMedia !== "function") {
    return true;
  }

  return !window.matchMedia("(max-width: 1023px)").matches;
}

export function StudyPage({
  locale,
  resolvedTheme,
  theme,
  onChangePreferences,
  onOpenUserMemory,
}: {
  locale: UiLocale;
  resolvedTheme: ResolvedTheme;
  theme?: ThemePreference;
  onChangePreferences?: (nextLocale: UiLocale, nextTheme: ThemePreference) => void;
  onOpenUserMemory?: () => void;
}): ReactElement {
  const params = useParams();
  const scopeId = params.scopeId === undefined ? "" : params.scopeId;
  const [scope, setScope] = useState<ExamScopeRecord | null>(null);
  const [units, setUnits] = useState<Array<StudyUnitView>>([]);
  const [problems, setProblems] = useState<Array<ProblemWithAttempts>>([]);
  const [sessions, setSessions] = useState<Array<ChatSessionRecord>>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Array<ChatMessageRecord>>([]);
  const [chatOpen, setChatOpen] = useState(prefersDesktopChat);
  const [error, setError] = useState<string | null>(null);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [synthSeed, setSynthSeed] = useState<ProblemWithAttempts | null>(null);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [streamingTool, setStreamingTool] = useState<string | null>(null);

  const reloadProblems = useCallback(async (): Promise<void> => {
    setProblems(await api.listScopeProblems(scopeId));
  }, [scopeId]);

  const reloadUnits = useCallback(async (): Promise<void> => {
    setUnits(await api.listStudyUnits(scopeId));
  }, [scopeId]);

  const loadMessages = useCallback(async (sessionId: string): Promise<void> => {
    setMessages(await api.listChatMessages(sessionId));
  }, []);

  useEffect(() => {
    if (scopeId === "") {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [loadedScope, loadedUnits, loadedProblems, loadedSessions] = await Promise.all([
          api.getExamScope(scopeId),
          api.listStudyUnits(scopeId),
          api.listScopeProblems(scopeId),
          api.listChatSessions(scopeId),
        ]);
        if (cancelled) {
          return;
        }
        setScope(loadedScope);
        setUnits(loadedUnits);
        setProblems(loadedProblems);
        const studySessions = loadedSessions.filter((session) => session.session_kind === "study");
        setSessions(studySessions);
        const first = studySessions[0];
        setActiveSessionId(first === undefined ? null : first.id);
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scopeId]);

  useEffect(() => {
    if (activeSessionId === null) {
      setMessages([]);

      return;
    }
    loadMessages(activeSessionId).catch((err: unknown) => setError(errorMessage(err)));
  }, [activeSessionId, loadMessages]);

  async function createSession(title: string): Promise<string> {
    const created = await api.createChatSession(scopeId, title);
    setSessions((prev) => [...prev, created]);
    setActiveSessionId(created.id);

    return created.id;
  }

  async function handleSendMessage(
    content: string,
    selection: SelectionContext | null,
    options: ChatSendOptions
  ): Promise<void> {
    const sessionId =
      activeSessionId !== null ? activeSessionId : await createSession(t(locale, "newChatSession"));
    const sentAt = Date.now();
    const streamId = `streaming-${sentAt}`;
    setMessages((prev) => [
      ...prev,
      {
        id: `pending-${sentAt}`,
        chat_session_id: sessionId,
        role: "user",
        content_markdown: content,
        selection_context_json: selection,
        interactive_ui_json: null,
        related_problem_id: selection === null ? null : selection.problem_id,
      },
      {
        id: streamId,
        chat_session_id: sessionId,
        role: "assistant",
        content_markdown: "",
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
    ]);
    setStreamingMessageId(streamId);
    setStreamingTool(null);

    function patchStreamingMessage(
      update: (message: ChatMessageRecord) => ChatMessageRecord
    ): void {
      setMessages((prev) =>
        prev.map((message) => (message.id === streamId ? update(message) : message))
      );
    }

    try {
      const finalMessage = await api.streamChatMessage(
        sessionId,
        content,
        selection,
        {
          onTextDelta: (delta) => {
            setStreamingTool(null);
            patchStreamingMessage((message) => ({
              ...message,
              content_markdown: message.content_markdown + delta,
            }));
          },
          onToolStart: setStreamingTool,
          onInteractiveUi: (widget) => {
            patchStreamingMessage((message) => ({
              ...message,
              interactive_ui_json: [...(message.interactive_ui_json ?? []), widget],
            }));
          },
        },
        options
      );
      patchStreamingMessage(() => finalMessage);
    } catch (err) {
      setMessages((prev) =>
        prev.filter(
          (message) =>
            message.id !== streamId ||
            message.content_markdown.trim().length > 0 ||
            message.interactive_ui_json !== null
        )
      );
      throw err;
    } finally {
      setStreamingMessageId(null);
      setStreamingTool(null);
    }
    await Promise.all([loadMessages(sessionId), reloadUnits()]).catch((err: unknown) =>
      setError(errorMessage(err))
    );
  }

  async function handleSubmitAttempt(params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }): Promise<void> {
    const attempt = await api.submitProblemAttempt({
      problemId: params.problemId,
      submittedAnswerMarkdown: params.answerText,
      photos: params.photos,
      chatSessionId: activeSessionId,
    });
    if (prefersDesktopChat()) {
      setChatOpen(true);
    }
    if (attempt.chat_session_id.length > 0) {
      if (!sessions.some((session) => session.id === attempt.chat_session_id)) {
        const refreshed = await api.listChatSessions(scopeId);
        setSessions(refreshed.filter((session) => session.session_kind === "study"));
      }
      setActiveSessionId(attempt.chat_session_id);
      await loadMessages(attempt.chat_session_id);
    }
    await reloadProblems();
  }

  async function handleSwitchRevision(unitId: string, revisionNumber: number): Promise<void> {
    try {
      const updated = await api.switchRevision(unitId, revisionNumber);
      setUnits((prev) => prev.map((unit) => (unit.id === updated.id ? updated : unit)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const isScopeGenerating = scope !== null && scope.generation_status === "generating";

  useEffect(() => {
    if (scopeId === "" || !isScopeGenerating) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      api
        .getExamScope(scopeId)
        .then((latest) => {
          if (cancelled) {
            return;
          }
          setScope(latest);
          if (latest.generation_status === "ready") {
            void Promise.all([reloadUnits(), reloadProblems()]).catch((err: unknown) =>
              setError(errorMessage(err))
            );
          } else if (latest.generation_status === "failed") {
            const reason =
              latest.generation_error !== undefined && latest.generation_error !== null
                ? latest.generation_error
                : t(locale, "generationFailed");
            setError(reason);
          }
        })
        .catch(() => undefined);
    }, 1200);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [scopeId, isScopeGenerating, reloadUnits, reloadProblems, locale]);

  async function handleRegenerateScope(): Promise<void> {
    try {
      setError(null);
      const updated = await api.generateScopeMaterials(scopeId);
      setScope(updated);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const loadScratchpad = useCallback(() => api.getExamScratchpad(scopeId), [scopeId]);
  const saveScratchpad = useCallback(
    (version: number, content: string) => api.updateExamScratchpad(scopeId, version, content),
    [scopeId]
  );

  if (scope === null) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        {error !== null ? (
          <ErrorNotice message={error} />
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t(locale, "loading")}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      {error !== null ? (
        <div className="absolute top-3 left-1/2 z-40 w-full max-w-lg -translate-x-1/2 px-4">
          <button
            type="button"
            onClick={() => setError(null)}
            className="w-full cursor-pointer text-left"
          >
            <ErrorNotice message={error} />
          </button>
        </div>
      ) : null}
      <StudyWorkspaceView
        locale={locale}
        resolvedTheme={resolvedTheme}
        scope={scope}
        units={units}
        problems={problems}
        sessions={sessions}
        activeSessionId={activeSessionId}
        messages={messages}
        streamingMessageId={streamingMessageId}
        streamingTool={streamingTool}
        chatOpen={chatOpen}
        onChatOpenChange={setChatOpen}
        onSelectSession={setActiveSessionId}
        onCreateSession={async (title) => {
          await createSession(title);
        }}
        onSendMessage={handleSendMessage}
        onSwitchRevision={handleSwitchRevision}
        onSubmitProblemAttempt={handleSubmitAttempt}
        onOpenSynthesizeModal={setSynthSeed}
        onOpenExamScratchpad={() => setScratchpadOpen(true)}
        onRegenerateScope={() => void handleRegenerateScope()}
        onOpenUserMemory={onOpenUserMemory}
        theme={theme}
        onChangePreferences={onChangePreferences}
      />
      <ScratchpadDialog
        locale={locale}
        open={scratchpadOpen}
        onOpenChange={setScratchpadOpen}
        title={`${t(locale, "examMemory")} · ${scope.title}`}
        load={loadScratchpad}
        save={saveScratchpad}
      />
      <ProblemSynthesizerDialog
        locale={locale}
        open={synthSeed !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSynthSeed(null);
          }
        }}
        seedProblem={synthSeed}
        examScopeId={scope.id}
        units={units}
        onSynthesize={api.synthesizeProblems}
        onGenerated={() => {
          void Promise.all([reloadProblems(), reloadUnits()]).catch((err: unknown) =>
            setError(errorMessage(err))
          );
        }}
      />
    </div>
  );
}
