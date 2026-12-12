import {
  Bot,
  CircleAlert,
  History,
  Loader2,
  MessageSquarePlus,
  MessageSquareQuote,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Quote,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { t } from "../lib/i18n";
import type { ResolvedTheme } from "../lib/open-intelligent-ui-sandbox";
import {
  type InteractiveUiPayload,
  parseInteractiveUiPayload,
  splitStudyContentSegments,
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
import { TooltipIconButton } from "./tooltip-icon-button";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Input } from "./ui/input";
import { PaginationBar } from "./ui/pagination";
import { ScrollArea } from "./ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Separator } from "./ui/separator";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";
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
  onRegenerateScope?: () => void;
};

type ProblemFilter = "all" | "recommended";

function parseProblemFilter(value: string): ProblemFilter {
  return value === "recommended" ? "recommended" : "all";
}

const FLOATING_EDGE_INSET = 104;
const PRACTICE_PAGE_SIZE = 12;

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
  onRegenerateScope,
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
  const [practicePage, setPracticePage] = useState(1);
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const practiceHeadingRef = useRef<HTMLHeadingElement>(null);

  const activeUnit =
    sortedUnits.find((unit) => unit.id === selectedUnitId) ?? sortedUnits[0] ?? null;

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
    if (
      pane === null ||
      selection === null ||
      selection.isCollapsed ||
      selection.rangeCount === 0
    ) {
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
      left: Math.min(
        Math.max(rect.left + rect.width / 2, FLOATING_EDGE_INSET),
        Math.max(FLOATING_EDGE_INSET, window.innerWidth - FLOATING_EDGE_INSET)
      ),
    });
  }

  function scheduleTouchSelectionCapture(): void {
    window.setTimeout(captureSelection, 80);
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
  const practiceTotalPages = Math.max(1, Math.ceil(visibleRemaining.length / PRACTICE_PAGE_SIZE));
  const currentPracticePage = Math.min(practicePage, practiceTotalPages);
  const practicePageStart = (currentPracticePage - 1) * PRACTICE_PAGE_SIZE;
  const pagedRemaining = visibleRemaining.slice(
    practicePageStart,
    practicePageStart + PRACTICE_PAGE_SIZE
  );

  function handleSelectUnit(unitId: string): void {
    setSelectedUnitId(unitId);
    setPracticePage(1);
  }

  function handleFilterChange(value: string): void {
    setFilter(parseProblemFilter(value));
    setPracticePage(1);
  }

  function handlePracticePageChange(next: number): void {
    setPracticePage(next);
    const heading = practiceHeadingRef.current;
    if (heading !== null) {
      heading.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div className="relative flex h-full min-h-0">
      <section className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col gap-2.5 border-b border-border bg-background/80 px-3.5 pt-3 pb-2.5 backdrop-blur sm:gap-3 sm:px-6 sm:pt-4 sm:pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-auto min-w-0 basis-full truncate text-base font-semibold tracking-tight sm:basis-auto sm:text-lg">
              {scope.title}
            </h1>
            <Badge variant="outline">
              {scope.output_language === "ko" ? t(locale, "languageKo") : t(locale, "languageEn")}
            </Badge>
            <Tabs value={filter} onValueChange={handleFilterChange}>
              <TabsList aria-label={t(locale, "problemFilterLabel")}>
                <TabsTrigger value="all">{t(locale, "allProblems")}</TabsTrigger>
                <TabsTrigger value="recommended">{t(locale, "recommendedOnly")}</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenExamScratchpad}
              aria-label={t(locale, "examMemory")}
              className="ml-auto sm:ml-0"
            >
              <NotebookPen aria-hidden="true" />
              <span className="hidden sm:inline">{t(locale, "examMemory")}</span>
            </Button>
            {onRegenerateScope !== undefined ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onRegenerateScope}
                aria-label={t(locale, "regenerateScope")}
              >
                <RefreshCw aria-hidden="true" />
                <span className="hidden lg:inline">{t(locale, "regenerateScope")}</span>
              </Button>
            ) : null}
          </div>

          {activeUnit !== null ? (
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <Tabs
                value={activeUnit.id}
                onValueChange={handleSelectUnit}
                className="min-w-0 basis-full sm:flex-1 sm:basis-auto"
              >
                <TabsList
                  aria-label={t(locale, "unitsLabel")}
                  className="h-auto w-full max-w-full justify-start gap-1 overflow-x-auto border-0 bg-transparent p-0"
                >
                  {sortedUnits.map((unit) => (
                    <TabsTrigger
                      key={unit.id}
                      value={unit.id}
                      className="h-9 rounded-md px-2.5 text-sm font-normal sm:h-8 text-muted-foreground hover:bg-muted data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-accent-foreground data-[state=active]:shadow-none"
                    >
                      <span className="font-mono text-[11px] tabular-nums opacity-70">
                        {unit.unit_index + 1}
                      </span>
                      {unit.title}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
          ) : null}
        </div>

        <ScrollArea
          viewportRef={leftPaneRef}
          onMouseUp={captureSelection}
          onKeyUp={captureSelection}
          onTouchEnd={scheduleTouchSelectionCapture}
          onViewportScroll={() => setFloating(null)}
          className="min-h-0 flex-1"
        >
          <article className="mx-auto w-full max-w-3xl px-3.5 py-5 sm:px-6 sm:py-8 max-md:pb-20">
            {activeUnit === null ? (
              <p className="py-16 text-center text-sm text-muted-foreground">
                {t(locale, "noUnits")}
              </p>
            ) : (
              segments.map((segment) => {
                if (segment.kind === "markdown") {
                  return (
                    <MathMarkdown
                      key={`md-${activeUnit.id}-${segment.markdown.length}-${segment.markdown.slice(0, 32)}`}
                      markdown={segment.markdown}
                    />
                  );
                }
                if (segment.kind === "interactive_ui") {
                  return (
                    <GenerativeSandbox
                      key={`ui-${activeUnit.id}-${segment.widget.title}-${segment.widget.html.length}`}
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
              <section className="mt-12 flex flex-col">
                <Separator className="mb-6" />
                <h2
                  ref={practiceHeadingRef}
                  className="scroll-mt-4 text-base font-semibold tracking-tight"
                >
                  {t(locale, "moreProblems")}
                </h2>
                {pagedRemaining.map(renderProblem)}
                {visibleRemaining.length > PRACTICE_PAGE_SIZE ? (
                  <PaginationBar
                    locale={locale}
                    page={currentPracticePage}
                    totalPages={practiceTotalPages}
                    onPageChange={handlePracticePageChange}
                    className="mt-2"
                  />
                ) : null}
              </section>
            ) : null}

            {filter === "recommended" && !problems.some((problem) => problem.is_recommended) ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t(locale, "noProblemsForFilter")}
              </p>
            ) : null}

            {activeUnit !== null && activeUnit.revisions.length > 1 ? (
              <div className="mt-8 flex justify-end">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={switchingRevision}
                      aria-label={t(locale, "revisionLabel")}
                      className="h-7 gap-1 px-2 font-mono text-[11px] text-muted-foreground/60 tabular-nums opacity-75 hover:opacity-100 hover:text-foreground"
                    >
                      {switchingRevision ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <History className="size-3" aria-hidden="true" />
                      )}
                      v{activeUnit.active_revision_number}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="end" className="w-64">
                    <DropdownMenuLabel>{t(locale, "revisionLabel")}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuRadioGroup
                      value={String(activeUnit.active_revision_number)}
                      onValueChange={(value) => void handleRevisionChange(value)}
                    >
                      {[...activeUnit.revisions]
                        .sort((a, b) => b.revision_number - a.revision_number)
                        .map((rev) => (
                          <DropdownMenuRadioItem
                            key={rev.revision_number}
                            value={String(rev.revision_number)}
                            className="flex flex-col items-start gap-0.5 py-1.5"
                          >
                            <span className="font-mono text-xs font-medium tabular-nums">
                              v{rev.revision_number}
                            </span>
                            {rev.change_summary.length > 0 ? (
                              <span className="line-clamp-2 text-[11px] text-muted-foreground">
                                {rev.change_summary}
                              </span>
                            ) : null}
                          </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : null}
          </article>
        </ScrollArea>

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
        <div
          data-testid="mobile-chat-backdrop"
          aria-hidden="true"
          onClick={() => onChatOpenChange(false)}
          className="absolute inset-0 z-20 bg-black/40 backdrop-blur-[1px] animate-[fade-in_150ms_ease-out] md:hidden"
        />
      ) : null}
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

  const scrollTrigger = messages.length + (sending ? 1 : 0);

  useEffect(() => {
    const list = listRef.current;
    if (scrollTrigger >= 0 && list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [scrollTrigger]);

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
    <aside className="flex w-full max-w-[440px] min-w-[320px] shrink-0 flex-col border-l border-border bg-card max-md:absolute max-md:inset-0 max-md:z-30 max-md:w-full max-md:max-w-none max-md:min-w-0 max-md:border-l-0 max-md:shadow-2xl max-md:animate-[sheet-in_220ms_cubic-bezier(0.32,0.72,0,1)]">
      <header className="flex flex-col gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-accent-foreground" aria-hidden="true" />
          <h2 className="mr-auto text-sm font-semibold">{t(locale, "aiTutorTitle")}</h2>
          <TooltipIconButton
            label={t(locale, "newChatSession")}
            onClick={() => setCreating((open) => !open)}
          >
            <MessageSquarePlus aria-hidden="true" />
          </TooltipIconButton>
          <TooltipIconButton label={t(locale, "collapseChat")} onClick={onCollapse}>
            <PanelRightClose aria-hidden="true" />
          </TooltipIconButton>
        </div>
        {sessions.length > 0 ? (
          <Select
            value={activeSessionId === null ? "" : activeSessionId}
            onValueChange={onSelectSession}
          >
            <SelectTrigger aria-label={t(locale, "sessionLabel")} className="h-10 sm:h-8">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((session) => (
                <SelectItem key={session.id} value={session.id}>
                  {session.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {creating ? (
          <form onSubmit={(event) => void handleCreate(event)} className="flex gap-2">
            <Input
              autoFocus
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder={t(locale, "newSessionTitlePlaceholder")}
              aria-label={t(locale, "newSessionTitlePlaceholder")}
              className="h-10 sm:h-8"
            />
            <Button type="submit" size="sm" disabled={newTitle.trim().length === 0}>
              {t(locale, "create")}
            </Button>
          </form>
        ) : null}
      </header>

      <ScrollArea viewportRef={listRef} className="min-h-0 flex-1">
        <div className="flex min-h-full flex-col gap-4 px-4 py-4">
          {messages.length === 0 ? (
            <p className="mx-auto max-w-64 py-16 text-center text-sm text-pretty text-muted-foreground">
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
      </ScrollArea>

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
            <TooltipIconButton
              label={t(locale, "removeQuote")}
              onClick={onClearQuote}
              className="size-5 text-muted-foreground hover:bg-background [&_svg]:size-3"
            >
              <X aria-hidden="true" />
            </TooltipIconButton>
          </div>
        ) : null}
        {error !== null ? (
          <Alert variant="destructive" className="py-2">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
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
            {sending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Send aria-hidden="true" />
            )}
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
        <blockquote
          className="flex max-w-[90%] items-start gap-1.5 rounded-md border-l-2 border-ring bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground"
          aria-label={t(locale, "quotedSelection")}
        >
          <Quote className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span className="line-clamp-3 whitespace-pre-wrap">{quote.quoted_markdown}</span>
        </blockquote>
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
          {widgets.map((widget) => (
            <GenerativeSandbox
              key={`${message.id}-${widget.title}-${widget.html.length}`}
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
