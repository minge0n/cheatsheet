import {
  Bot,
  Loader2,
  MessageSquarePlus,
  MessageSquareQuote,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Quote,
  Send,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { t } from "../lib/i18n";
import type { ResolvedTheme } from "../lib/open-intelligent-ui-sandbox";
import {
  parseInteractiveUiPayload,
  splitStudyContentSegments,
  type InteractiveUiPayload,
} from "../lib/study-content-parser";
import type {
  ChatMessageRecord,
  ChatSessionRecord,
  ExamScopeRecord,
  ProblemWithAttempts,
  SelectionContext,
  StudyUnitView,
  UiLocale,
} from "../lib/types";
import { cn } from "../lib/utils";
import { GenerativeSandbox } from "./generative-sandbox";
import { MathMarkdown } from "./math-markdown";
import { ProblemCard } from "./problem-card";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/select";
import { Textarea } from "./ui/textarea";

export type StudyWorkspaceViewProps = {
  locale: UiLocale;
  resolvedTheme: ResolvedTheme;
  scope: ExamScopeRecord;
  units: Array<StudyUnitView>;
  problems: Array<ProblemWithAttempts>;
  sessions: Array<ChatSessionRecord>;
  activeSessionId: string | null;
  messages: Array<ChatMessageRecord>;
  chatOpen: boolean;
  onChatOpenChange: (open: boolean) => void;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (title: string) => Promise<void>;
  onSendMessage: (content: string, selection: SelectionContext | null) => Promise<void>;
  onSwitchRevision: (unitId: string, revisionNumber: number) => Promise<void>;
  onSubmitProblemAttempt: (params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }) => Promise<void>;
  onOpenSynthesizeModal: (problem: ProblemWithAttempts) => void;
  onOpenExamScratchpad: () => void;
};

type ProblemFilter = "all" | "recommended";

type FloatingSelection = {
  context: SelectionContext;
  top: number;
  left: number;
};

function closestProblemId(node: Node | null): string | null {
  const element = node instanceof Element ? node : node === null ? null : node.parentElement;
  if (element === null) {
    return null;
  }
  const host = element.closest("[data-problem-id]");
  if (host === null) {
    return null;
  }

  return host.getAttribute("data-problem-id");
}

export function StudyWorkspaceView({
  locale,
  resolvedTheme,
  scope,
  units,
  problems,
  sessions,
  activeSessionId,
  messages,
  chatOpen,
  onChatOpenChange,
  onSelectSession,
  onCreateSession,
  onSendMessage,
  onSwitchRevision,
  onSubmitProblemAttempt,
  onOpenSynthesizeModal,
  onOpenExamScratchpad,
}: StudyWorkspaceViewProps): ReactElement {
  const sortedUnits = useMemo(
    () => [...units].sort((a, b) => a.unit_index - b.unit_index),
    [units]
  );
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProblemFilter>("all");
  const [switchingRevision, setSwitchingRevision] = useState(false);
  const [submittingProblemId, setSubmittingProblemId] = useState<string | null>(null);
  const [floating, setFloating] = useState<FloatingSelection | null>(null);
  const [pendingQuote, setPendingQuote] = useState<SelectionContext | null>(null);
  const [focusComposerTick, setFocusComposerTick] = useState(0);
  const leftPaneRef = useRef<HTMLDivElement>(null);

  const activeUnit =
    sortedUnits.find((unit) => unit.id === selectedUnitId) ?? sortedUnits[0] ?? null;
  const activeRevision =
    activeUnit === null
      ? null
      : activeUnit.revisions.find((rev) => rev.revision_number === activeUnit.active_revision_number) ??
        null;

  const segments = useMemo(
    () => (activeUnit === null ? [] : splitStudyContentSegments(activeUnit.content_markdown)),
    [activeUnit]
  );

  const problemsById = useMemo(() => {
    const map = new Map<string, ProblemWithAttempts>();
    for (const problem of problems) {
      map.set(problem.id, problem);
    }

    return map;
  }, [problems]);

  const visible = (problem: ProblemWithAttempts): boolean =>
    filter === "all" || problem.is_recommended;

  const remainingProblems = useMemo(() => {
    const inline = new Set<string>();
    for (const segment of segments) {
      if (segment.kind === "problem") {
        inline.add(segment.problemId);
      }
    }
    const unitIds = new Set(sortedUnits.map((unit) => unit.id));
    const activeId = activeUnit === null ? null : activeUnit.id;

    return problems
      .filter((problem) => !inline.has(problem.id))
      .filter(
        (problem) =>
          problem.study_unit_id === activeId ||
          problem.study_unit_id === null ||
          !unitIds.has(problem.study_unit_id)
      )
      .sort((a, b) => a.display_order - b.display_order);
  }, [segments, problems, sortedUnits, activeUnit]);

  useEffect(() => {
    function handleSelectionChange(): void {
      const selection = window.getSelection();
      if (selection === null || selection.isCollapsed) {
        setFloating(null);
      }
    }
    document.addEventListener("selectionchange", handleSelectionChange);

    return () => {
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, []);

  function captureSelection(): void {
    const pane = leftPaneRef.current;
    const selection = window.getSelection();
    if (pane === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) {
      setFloating(null);

      return;
    }
    const focused = document.activeElement;
    if (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement) {
      setFloating(null);

      return;
    }
    const text = selection.toString().trim();
    const range = selection.getRangeAt(0);
    if (text.length === 0 || !pane.contains(range.commonAncestorContainer)) {
      setFloating(null);

      return;
    }
    const rect = range.getBoundingClientRect();
    setFloating({
      context: {
        quoted_markdown: text,
        study_unit_id: activeUnit === null ? null : activeUnit.id,
        problem_id: closestProblemId(range.startContainer),
      },
      top: Math.max(rect.top - 44, 8),
      left: rect.left + rect.width / 2,
    });
  }

  function attachQuote(context: SelectionContext): void {
    setPendingQuote(context);
    setFloating(null);
    if (!chatOpen) {
      onChatOpenChange(true);
    }
    setFocusComposerTick((tick) => tick + 1);
  }

  function handleAskAboutProblem(problem: ProblemWithAttempts): void {
    attachQuote({
      quoted_markdown: problem.prompt_markdown,
      study_unit_id: problem.study_unit_id,
      problem_id: problem.id,
    });
  }

  function handleSandboxPrompt(text: string): void {
    if (!chatOpen) {
      onChatOpenChange(true);
    }
    void onSendMessage(text, null);
  }

  async function handleSubmitAttempt(params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }): Promise<void> {
    setSubmittingProblemId(params.problemId);
    try {
      await onSubmitProblemAttempt(params);
    } finally {
      setSubmittingProblemId(null);
    }
  }

  async function handleRevisionChange(value: string): Promise<void> {
    if (activeUnit === null) {
      return;
    }
    const revisionNumber = Number(value);
    if (!Number.isFinite(revisionNumber) || revisionNumber === activeUnit.active_revision_number) {
      return;
    }
    setSwitchingRevision(true);
    try {
      await onSwitchRevision(activeUnit.id, revisionNumber);
    } finally {
      setSwitchingRevision(false);
    }
  }

  function renderProblem(problem: ProblemWithAttempts): ReactNode {
    return (
      <ProblemCard
        key={problem.id}
        locale={locale}
        problem={problem}
        submitting={submittingProblemId === problem.id}
        onSubmitAttempt={handleSubmitAttempt}
        onSynthesizeVariant={onOpenSynthesizeModal}
        onAskAboutProblem={handleAskAboutProblem}
      />
    );
  }

  const visibleRemaining = remainingProblems.filter(visible);

  return (
    <div className="flex h-full min-h-0">
      <section className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col gap-3 border-b border-border bg-background/80 px-6 pt-4 pb-3 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-auto truncate text-lg font-semibold tracking-tight">{scope.title}</h1>
            <Badge variant="outline">
              {scope.output_language === "ko" ? t(locale, "languageKo") : t(locale, "languageEn")}
            </Badge>
            <div
              role="group"
              aria-label={t(locale, "problemFilterLabel")}
              className="inline-flex rounded-md border border-border bg-muted p-0.5"
            >
              {(["all", "recommended"] satisfies Array<ProblemFilter>).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={cn(
                    "h-7 cursor-pointer rounded px-2.5 text-xs font-medium transition-colors",
                    filter === value
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {value === "all" ? t(locale, "allProblems") : t(locale, "recommendedOnly")}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" onClick={onOpenExamScratchpad}>
              <NotebookPen aria-hidden="true" />
              {t(locale, "examMemory")}
            </Button>
          </div>

          {sortedUnits.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="tablist"
                aria-label={t(locale, "unitsLabel")}
                className="-mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto"
              >
                {sortedUnits.map((unit) => {
                  const selected = activeUnit !== null && activeUnit.id === unit.id;

                  return (
                    <button
                      key={unit.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setSelectedUnitId(unit.id)}
                      className={cn(
                        "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                        selected
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      <span className="font-mono text-[11px] tabular-nums opacity-70">
                        {unit.unit_index + 1}
                      </span>
                      {unit.title}
                    </button>
                  );
                })}
              </div>
              {activeUnit !== null && activeUnit.revisions.length > 0 ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  {t(locale, "revisionLabel")}
                  <NativeSelect
                    value={String(activeUnit.active_revision_number)}
                    onChange={(event) => void handleRevisionChange(event.target.value)}
                    disabled={switchingRevision}
                    className="w-40"
                  >
                    {[...activeUnit.revisions]
                      .sort((a, b) => b.revision_number - a.revision_number)
                      .map((rev) => (
                        <option key={rev.revision_number} value={String(rev.revision_number)}>
                          v{rev.revision_number}
                        </option>
                      ))}
                  </NativeSelect>
                  {switchingRevision ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                </label>
              ) : null}
            </div>
          ) : null}
          {activeRevision !== null && activeRevision.change_summary.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">v{activeRevision.revision_number}</span>{" "}
              · {activeRevision.change_summary}
            </p>
          ) : null}
        </div>

        <div
          ref={leftPaneRef}
          onMouseUp={captureSelection}
          onKeyUp={captureSelection}
          onScroll={() => setFloating(null)}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <article className="mx-auto w-full max-w-3xl px-6 py-8">
            {activeUnit === null ? (
              <p className="py-16 text-center text-sm text-muted-foreground">{t(locale, "noUnits")}</p>
            ) : (
              segments.map((segment, index) => {
                if (segment.kind === "markdown") {
                  return <MathMarkdown key={`md-${index}`} markdown={segment.markdown} />;
                }
                if (segment.kind === "interactive_ui") {
                  return (
                    <GenerativeSandbox
                      key={`ui-${index}`}
                      widget={segment.widget}
                      resolvedTheme={resolvedTheme}
                      onSendPrompt={handleSandboxPrompt}
                    />
                  );
                }
                const problem = problemsById.get(segment.problemId);
                if (problem === undefined || !visible(problem)) {
                  return null;
                }

                return renderProblem(problem);
              })
            )}

            {visibleRemaining.length > 0 ? (
              <section className="mt-12 border-t border-border pt-6">
                <h2 className="text-base font-semibold tracking-tight">{t(locale, "moreProblems")}</h2>
                {visibleRemaining.map(renderProblem)}
              </section>
            ) : null}

            {filter === "recommended" && !problems.some((problem) => problem.is_recommended) ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t(locale, "noProblemsForFilter")}
              </p>
            ) : null}
          </article>
        </div>

        {floating !== null ? (
          <div
            className="fixed z-40 animate-[pop-in_140ms_ease-out]"
            style={{ top: floating.top, left: floating.left, transform: "translateX(-50%)" }}
          >
            <Button
              size="sm"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => attachQuote(floating.context)}
              className="shadow-lg"
            >
              <MessageSquareQuote aria-hidden="true" />
              {t(locale, "askInChat")}
            </Button>
          </div>
        ) : null}

        {!chatOpen ? (
          <Button
            variant="default"
            onClick={() => onChatOpenChange(true)}
            aria-label={t(locale, "expandChat")}
            className="absolute right-4 bottom-4 h-11 rounded-full px-4 shadow-lg"
          >
            <PanelRightOpen aria-hidden="true" />
            <span className="hidden sm:inline">{t(locale, "expandChat")}</span>
          </Button>
        ) : null}
      </section>

      {chatOpen ? (
        <ChatPanel
          locale={locale}
          resolvedTheme={resolvedTheme}
          sessions={sessions}
          activeSessionId={activeSessionId}
          messages={messages}
          pendingQuote={pendingQuote}
          onClearQuote={() => setPendingQuote(null)}
          focusTick={focusComposerTick}
          onCollapse={() => onChatOpenChange(false)}
          onSelectSession={onSelectSession}
          onCreateSession={onCreateSession}
          onSendMessage={async (content, selection) => {
            await onSendMessage(content, selection);
            setPendingQuote(null);
          }}
        />
      ) : null}
    </div>
  );
}

type ChatPanelProps = {
  locale: UiLocale;
  resolvedTheme: ResolvedTheme;
  sessions: Array<ChatSessionRecord>;
  activeSessionId: string | null;
  messages: Array<ChatMessageRecord>;
  pendingQuote: SelectionContext | null;
  onClearQuote: () => void;
  focusTick: number;
  onCollapse: () => void;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (title: string) => Promise<void>;
  onSendMessage: (content: string, selection: SelectionContext | null) => Promise<void>;
};

function ChatPanel({
  locale,
  resolvedTheme,
  sessions,
  activeSessionId,
  messages,
  pendingQuote,
  onClearQuote,
  focusTick,
  onCollapse,
  onSelectSession,
  onCreateSession,
  onSendMessage,
}: ChatPanelProps): ReactElement {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages, sending]);

  useEffect(() => {
    const composer = composerRef.current;
    if (focusTick > 0 && composer !== null) {
      composer.focus();
    }
  }, [focusTick]);

  const canSend =
    activeSessionId !== null && !sending && (draft.trim().length > 0 || pendingQuote !== null);

  async function send(): Promise<void> {
    if (!canSend) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      await onSendMessage(draft.trim(), pendingQuote);
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = newTitle.trim();
    if (title.length === 0) {
      return;
    }
    try {
      await onCreateSession(title);
      setNewTitle("");
      setCreating(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <aside className="flex w-full max-w-[440px] min-w-[320px] shrink-0 flex-col border-l border-border bg-card max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:shadow-2xl">
      <header className="flex flex-col gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-accent-foreground" aria-hidden="true" />
          <h2 className="mr-auto text-sm font-semibold">{t(locale, "aiTutorTitle")}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setCreating((open) => !open)}
            aria-label={t(locale, "newChatSession")}
            title={t(locale, "newChatSession")}
          >
            <MessageSquarePlus aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onCollapse}
            aria-label={t(locale, "collapseChat")}
            title={t(locale, "collapseChat")}
          >
            <PanelRightClose aria-hidden="true" />
          </Button>
        </div>
        {sessions.length > 0 ? (
          <NativeSelect
            aria-label={t(locale, "sessionLabel")}
            value={activeSessionId === null ? "" : activeSessionId}
            onChange={(event) => onSelectSession(event.target.value)}
            className="w-full"
          >
            {activeSessionId === null ? <option value="">—</option> : null}
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {creating ? (
          <form onSubmit={(event) => void handleCreate(event)} className="flex gap-2">
            <Input
              autoFocus
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder={t(locale, "newSessionTitlePlaceholder")}
              aria-label={t(locale, "newSessionTitlePlaceholder")}
              className="h-8"
            />
            <Button type="submit" size="sm" disabled={newTitle.trim().length === 0}>
              {t(locale, "create")}
            </Button>
          </form>
        ) : null}
      </header>

      <div ref={listRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <p className="m-auto max-w-64 text-center text-sm text-pretty text-muted-foreground">
            {activeSessionId === null ? t(locale, "noSessionHint") : t(locale, "emptyChat")}
          </p>
        ) : (
          messages.map((message) => (
            <ChatBubble
              key={message.id}
              locale={locale}
              resolvedTheme={resolvedTheme}
              message={message}
              onSendPrompt={(text) => void onSendMessage(text, null)}
            />
          ))
        )}
        {sending ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {t(locale, "aiThinking")}
          </p>
        ) : null}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="flex flex-col gap-2 border-t border-border p-3"
      >
        {pendingQuote !== null ? (
          <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2 text-xs">
            <Quote className="mt-0.5 size-3.5 shrink-0 text-accent-foreground" aria-hidden="true" />
            <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap text-muted-foreground">
              {pendingQuote.quoted_markdown}
            </p>
            <button
              type="button"
              onClick={onClearQuote}
              aria-label={t(locale, "removeQuote")}
              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {error !== null ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex items-end gap-2">
          <Textarea
            ref={composerRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t(locale, "chatInputPlaceholder")}
            rows={2}
            disabled={activeSessionId === null}
            className="max-h-40 min-h-16 resize-none"
          />
          <Button type="submit" size="icon" disabled={!canSend} aria-label={t(locale, "send")}>
            {sending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
          </Button>
        </div>
      </form>
    </aside>
  );
}

function ChatBubble({
  locale,
  resolvedTheme,
  message,
  onSendPrompt,
}: {
  locale: UiLocale;
  resolvedTheme: ResolvedTheme;
  message: ChatMessageRecord;
  onSendPrompt: (text: string) => void;
}): ReactElement {
  const widgets = useMemo(() => {
    const raw = message.interactive_ui_json;
    if (raw === null) {
      return [];
    }

    return raw
      .map(parseInteractiveUiPayload)
      .filter((widget): widget is InteractiveUiPayload => widget !== null);
  }, [message.interactive_ui_json]);

  const isUser = message.role === "user";
  const quote = message.selection_context_json;

  if (message.role === "system") {
    return (
      <p className="self-center rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground">
        {message.content_markdown}
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-1.5", isUser ? "items-end" : "items-start")}>
      {quote !== null && quote.quoted_markdown.length > 0 ? (
        <div
          className="flex max-w-[90%] items-start gap-1.5 rounded-md border-l-2 border-ring bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground"
          aria-label={t(locale, "quotedSelection")}
        >
          <Quote className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span className="line-clamp-3 whitespace-pre-wrap">{quote.quoted_markdown}</span>
        </div>
      ) : null}
      {message.content_markdown.trim().length > 0 ? (
        <div
          className={cn(
            "max-w-[92%] rounded-2xl px-3.5 py-2.5",
            isUser
              ? "rounded-br-md bg-primary text-primary-foreground [&_.markdown-body_code]:bg-transparent"
              : "rounded-bl-md border border-border bg-background"
          )}
        >
          <MathMarkdown markdown={message.content_markdown} compact />
        </div>
      ) : null}
      {widgets.length > 0 ? (
        <div className="w-full">
          {widgets.map((widget, index) => (
            <GenerativeSandbox
              key={`${message.id}-${index}`}
              widget={widget}
              resolvedTheme={resolvedTheme}
              onSendPrompt={onSendPrompt}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
