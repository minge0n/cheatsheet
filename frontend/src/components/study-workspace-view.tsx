import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  History,
  Loader2,
  MessageSquarePlus,
  MessageSquareQuote,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Quote,
  Send,
  X,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEventHandler,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CHAT_EFFORT_OPTIONS,
  CHAT_EFFORT_STORAGE_KEY,
  CHAT_MODEL_OPTIONS,
  CHAT_MODEL_STORAGE_KEY,
  CHAT_WIDTH_STEP,
  CHAT_WIDTH_STORAGE_KEY,
  clampChatWidth,
  DEFAULT_CHAT_WIDTH,
  MAX_CHAT_WIDTH,
  MIN_CHAT_WIDTH,
  parseChatModel,
  parseEffortLevel,
  readStoredChatWidth,
} from "../lib/chat-preferences";
import { type TranslationKey, t, toolStatusLabel } from "../lib/i18n";
import { readStoredValue, writeStoredValue } from "../lib/local-storage";
import type { ResolvedTheme } from "../lib/open-intelligent-ui-sandbox";
import {
  type InteractiveUiPayload,
  parseInteractiveUiPayload,
  splitStudyContentSegments,
} from "../lib/study-content-parser";
import type {
  ChatMessageRecord,
  ChatSendOptions,
  ChatSessionRecord,
  EffortLevel,
  ExamScopeRecord,
  ModelChoice,
  ProblemWithAttempts,
  SelectionContext,
  StudyUnitView,
  ThemePreference,
  UiLocale,
} from "../lib/types";
import { cn } from "../lib/utils";
import { GenerativeSandbox } from "./generative-sandbox";
import { MathMarkdown } from "./math-markdown";
import { ProblemCard } from "./problem-card";
import { ScopeSidebar, ScopeSidebarDrawer } from "./scope-sidebar";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Alert, AlertDescription } from "./ui/alert";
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
import { Progress } from "./ui/progress";
import { ScrollArea } from "./ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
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
  streamingMessageId: string | null;
  streamingTool: string | null;
  chatOpen: boolean;
  onChatOpenChange: (open: boolean) => void;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (title: string) => Promise<void>;
  onSendMessage: (
    content: string,
    selection: SelectionContext | null,
    options: ChatSendOptions
  ) => Promise<void>;
  onSwitchRevision: (unitId: string, revisionNumber: number) => Promise<void>;
  onSubmitProblemAttempt: (params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }) => Promise<void>;
  onOpenSynthesizeModal: (problem: ProblemWithAttempts) => void;
  onOpenExamScratchpad: () => void;
  onRegenerateScope?: () => void;
  onOpenUserMemory?: () => void;
  theme?: ThemePreference;
  onChangePreferences?: (nextLocale: UiLocale, nextTheme: ThemePreference) => void;
};

type ProblemFilter = "all" | "recommended";

const PROBLEM_FILTER_OPTIONS: Array<{ value: ProblemFilter; key: TranslationKey }> = [
  { value: "all", key: "allProblems" },
  { value: "recommended", key: "recommendedOnly" },
];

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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }

  return target.isContentEditable;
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
  streamingMessageId,
  streamingTool,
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
  onOpenUserMemory,
  theme,
  onChangePreferences,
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
  const [scopeDrawerOpen, setScopeDrawerOpen] = useState(false);
  const [chatModel, setChatModel] = useState<ModelChoice>(() =>
    parseChatModel(readStoredValue(CHAT_MODEL_STORAGE_KEY))
  );
  const [chatEffort, setChatEffort] = useState<EffortLevel>(() =>
    parseEffortLevel(readStoredValue(CHAT_EFFORT_STORAGE_KEY))
  );
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const practiceHeadingRef = useRef<HTMLHeadingElement>(null);

  const activeUnitIndex = useMemo(() => {
    const idx = sortedUnits.findIndex((unit) => unit.id === selectedUnitId);

    return Math.max(idx, 0);
  }, [sortedUnits, selectedUnitId]);

  const activeUnit = sortedUnits[activeUnitIndex] ?? null;
  const prevUnit = activeUnitIndex > 0 ? (sortedUnits[activeUnitIndex - 1] ?? null) : null;
  const nextUnit =
    activeUnitIndex + 1 < sortedUnits.length ? (sortedUnits[activeUnitIndex + 1] ?? null) : null;

  const handleSelectUnit = useCallback((unitId: string): void => {
    setSelectedUnitId(unitId);
    setPracticePage(1);
    const pane = leftPaneRef.current;
    if (pane !== null) {
      pane.scrollTop = 0;
    }
  }, []);

  useEffect(() => {
    function handleUnitHotkeys(event: globalThis.KeyboardEvent): void {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      if (event.key === "ArrowLeft" && prevUnit !== null) {
        event.preventDefault();
        handleSelectUnit(prevUnit.id);
      } else if (event.key === "ArrowRight" && nextUnit !== null) {
        event.preventDefault();
        handleSelectUnit(nextUnit.id);
      }
    }

    window.addEventListener("keydown", handleUnitHotkeys);

    return () => {
      window.removeEventListener("keydown", handleUnitHotkeys);
    };
  }, [prevUnit, nextUnit, handleSelectUnit]);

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
      if (selection === null || selection.isCollapsed || selection.toString().trim().length === 0) {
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
    const text = selection.toString().trim();
    if (text.length === 0) {
      setFloating(null);

      return;
    }
    if (
      (selection.anchorNode !== null && !pane.contains(selection.anchorNode)) ||
      (selection.focusNode !== null && !pane.contains(selection.focusNode))
    ) {
      setFloating(null);

      return;
    }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return;
    }
    const problemId =
      closestProblemId(selection.anchorNode) ?? closestProblemId(selection.focusNode);
    const viewportWidth = window.innerWidth > 0 ? window.innerWidth : 375;
    const clampedLeft = Math.min(
      Math.max(rect.left + rect.width / 2, FLOATING_EDGE_INSET),
      Math.max(FLOATING_EDGE_INSET, viewportWidth - FLOATING_EDGE_INSET)
    );
    setFloating({
      context: {
        quoted_markdown: text.slice(0, 1200),
        study_unit_id: activeUnit === null ? null : activeUnit.id,
        problem_id: problemId,
      },
      top: Math.max(12, rect.top - 44),
      left: clampedLeft,
    });
  }

  function scheduleTouchSelectionCapture(): void {
    window.setTimeout(captureSelection, 80);
  }

  function attachQuote(context: SelectionContext): void {
    setPendingQuote(context);
    setFloating(null);
    onChatOpenChange(true);
    setFocusComposerTick((tick) => tick + 1);
  }

  async function handleRevisionChange(value: string): Promise<void> {
    if (activeUnit === null) {
      return;
    }
    const rev = Number(value);
    if (!Number.isFinite(rev) || rev === activeUnit.active_revision_number) {
      return;
    }
    setSwitchingRevision(true);
    try {
      await onSwitchRevision(activeUnit.id, rev);
    } finally {
      setSwitchingRevision(false);
    }
  }

  function handleChatModelChange(value: string): void {
    const next = parseChatModel(value);
    writeStoredValue(CHAT_MODEL_STORAGE_KEY, next);
    setChatModel(next);
  }

  function handleChatEffortChange(value: string): void {
    const next = parseEffortLevel(value);
    writeStoredValue(CHAT_EFFORT_STORAGE_KEY, next);
    setChatEffort(next);
  }

  function sendWithChatOptions(content: string, selection: SelectionContext | null): Promise<void> {
    return onSendMessage(content, selection, { model: chatModel, effort: chatEffort });
  }

  function handleSandboxPrompt(text: string): void {
    onChatOpenChange(true);
    void sendWithChatOptions(text, null);
  }

  function renderProblem(problem: ProblemWithAttempts): ReactNode {
    return (
      <ProblemCard
        key={problem.id}
        locale={locale}
        problem={problem}
        submitting={submittingProblemId === problem.id}
        onSubmitAttempt={async (params) => {
          setSubmittingProblemId(problem.id);
          try {
            await onSubmitProblemAttempt(params);
          } finally {
            setSubmittingProblemId(null);
          }
        }}
        onSynthesizeVariant={onOpenSynthesizeModal}
        onAskAboutProblem={(target) =>
          attachQuote({
            quoted_markdown: target.prompt_markdown.slice(0, 800),
            study_unit_id: activeUnit === null ? null : activeUnit.id,
            problem_id: target.id,
          })
        }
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

  const unitHasRecommended = useMemo(() => {
    const activeId = activeUnit === null ? null : activeUnit.id;

    return problems.some(
      (problem) =>
        problem.is_recommended &&
        (problem.study_unit_id === activeId || problem.study_unit_id === null)
    );
  }, [problems, activeUnit]);

  return (
    <div className="relative flex h-full min-h-0">
      <ScopeSidebar
        locale={locale}
        scope={scope}
        units={sortedUnits}
        activeUnitId={activeUnit === null ? null : activeUnit.id}
        onSelectUnit={handleSelectUnit}
        onOpenExamScratchpad={onOpenExamScratchpad}
        onOpenUserMemory={onOpenUserMemory}
        onRegenerateScope={onRegenerateScope}
        theme={theme}
        onChangePreferences={onChangePreferences}
      />
      <ScopeSidebarDrawer
        open={scopeDrawerOpen}
        onOpenChange={setScopeDrawerOpen}
        locale={locale}
        scope={scope}
        units={sortedUnits}
        activeUnitId={activeUnit === null ? null : activeUnit.id}
        onSelectUnit={handleSelectUnit}
        onOpenExamScratchpad={onOpenExamScratchpad}
        onOpenUserMemory={onOpenUserMemory}
        onRegenerateScope={onRegenerateScope}
        theme={theme}
        onChangePreferences={onChangePreferences}
      />
      <section className="relative flex min-w-0 flex-1 flex-col bg-background">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur sm:px-4">
          <TooltipIconButton
            label={t(locale, "openScopeNavigation")}
            size="icon-sm"
            onClick={() => setScopeDrawerOpen(true)}
            className="md:hidden"
          >
            <PanelLeft aria-hidden="true" className="size-4" />
          </TooltipIconButton>

          <h1 className="flex min-w-0 items-baseline gap-2 text-sm font-medium text-foreground">
            {activeUnit !== null ? (
              <>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {String(activeUnit.unit_index + 1).padStart(2, "0")}
                </span>
                <span className="truncate">{activeUnit.title}</span>
              </>
            ) : (
              <span className="truncate">{scope.title}</span>
            )}
          </h1>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <fieldset
              aria-label={t(locale, "problemFilterLabel")}
              className="inline-flex h-7 items-center rounded-full border border-border p-0.5"
            >
              {PROBLEM_FILTER_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={filter === option.value}
                  onClick={() => handleFilterChange(option.value)}
                  className={cn(
                    "h-full cursor-pointer rounded-full px-2.5 text-xs whitespace-nowrap transition-colors",
                    filter === option.value
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t(locale, option.key)}
                </button>
              ))}
            </fieldset>

            {!chatOpen ? (
              <TooltipIconButton
                label={t(locale, "expandChat")}
                size="icon-sm"
                onClick={() => onChatOpenChange(true)}
                className="max-lg:hidden"
              >
                <PanelRightOpen aria-hidden="true" className="size-4" />
              </TooltipIconButton>
            ) : null}
          </div>
        </header>

        {scope.generation_status === "generating" ? (
          <Progress
            value={
              scope.total_units !== undefined && scope.total_units > 0
                ? Math.min(
                    100,
                    Math.round(
                      ((scope.completed_units === undefined ? 0 : scope.completed_units) /
                        scope.total_units) *
                        100
                    )
                  )
                : 12
            }
            aria-label={t(locale, "generatingUnitsProgress")}
            className="h-0.5 shrink-0 rounded-none md:hidden"
          />
        ) : null}

        <ScrollArea
          viewportRef={leftPaneRef}
          onMouseUp={captureSelection}
          onKeyUp={captureSelection}
          onTouchEnd={scheduleTouchSelectionCapture}
          onViewportScroll={() => setFloating(null)}
          className="min-h-0 flex-1"
        >
          <article className="mx-auto w-full max-w-[44rem] px-5 pt-8 pb-20 sm:px-8 lg:pt-12 max-md:pb-24">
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
                      locale={locale}
                      onSendPrompt={handleSandboxPrompt}
                    />
                  );
                }
                const problem = problemsById.get(segment.problemId);
                if (problem === undefined) {
                  return null;
                }

                return renderProblem(problem);
              })
            )}

            {visibleRemaining.length > 0 ? (
              <section className="mt-16 flex flex-col">
                <h2
                  ref={practiceHeadingRef}
                  className="scroll-mt-4 text-lg font-semibold tracking-tight"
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

            {filter === "recommended" && !unitHasRecommended ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t(locale, "noProblemsForFilter")}
              </p>
            ) : null}

            {sortedUnits.length > 1 ? (
              <nav
                aria-label={t(locale, "unitsLabel")}
                className="mt-16 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-sm"
              >
                {prevUnit !== null ? (
                  <button
                    type="button"
                    onClick={() => handleSelectUnit(prevUnit.id)}
                    className="group inline-flex max-w-[46%] cursor-pointer items-center gap-2 text-left text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      <span className="font-mono text-xs tabular-nums opacity-70">
                        {prevUnit.unit_index + 1} ·{" "}
                      </span>
                      {prevUnit.title}
                    </span>
                  </button>
                ) : (
                  <span />
                )}
                {nextUnit !== null ? (
                  <button
                    type="button"
                    onClick={() => handleSelectUnit(nextUnit.id)}
                    className="group ml-auto inline-flex max-w-[46%] cursor-pointer items-center gap-2 text-right font-medium text-foreground transition-colors hover:text-foreground/70"
                  >
                    <span className="truncate">
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {nextUnit.unit_index + 1} ·{" "}
                      </span>
                      {nextUnit.title}
                    </span>
                    <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                  </button>
                ) : null}
              </nav>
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
            className="fixed z-40 -translate-x-1/2 animate-[pop-in_140ms_ease-out]"
            style={{ top: floating.top, left: floating.left }}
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
            className="absolute right-4 bottom-4 h-10 rounded-full px-4 shadow-lg lg:hidden"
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
          className="absolute inset-0 z-20 bg-black/40 backdrop-blur-[1px] animate-[fade-in_150ms_ease-out] lg:hidden"
        />
      ) : null}
      {chatOpen ? (
        <ChatPanel
          locale={locale}
          resolvedTheme={resolvedTheme}
          sessions={sessions}
          activeSessionId={activeSessionId}
          messages={messages}
          streamingMessageId={streamingMessageId}
          streamingTool={streamingTool}
          pendingQuote={pendingQuote}
          onClearQuote={() => setPendingQuote(null)}
          focusTick={focusComposerTick}
          onCollapse={() => onChatOpenChange(false)}
          onSelectSession={onSelectSession}
          onCreateSession={onCreateSession}
          chatModel={chatModel}
          chatEffort={chatEffort}
          onChatModelChange={handleChatModelChange}
          onChatEffortChange={handleChatEffortChange}
          onSendMessage={sendWithChatOptions}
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
  streamingMessageId: string | null;
  streamingTool: string | null;
  pendingQuote: SelectionContext | null;
  onClearQuote: () => void;
  focusTick: number;
  onCollapse: () => void;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (title: string) => Promise<void>;
  chatModel: ModelChoice;
  chatEffort: EffortLevel;
  onChatModelChange: (value: string) => void;
  onChatEffortChange: (value: string) => void;
  onSendMessage: (content: string, selection: SelectionContext | null) => Promise<void>;
};

const CHAT_MODEL_LABELS: Record<Exclude<ModelChoice, "default">, string> = {
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

function chatModelLabel(locale: UiLocale, model: ModelChoice): string {
  return model === "default" ? t(locale, "chatModelCliDefault") : CHAT_MODEL_LABELS[model];
}

const COMPOSER_PILL =
  "h-7 w-auto gap-1 rounded-full border-border/70 bg-transparent px-2.5 text-xs text-muted-foreground shadow-none hover:bg-foreground/[0.04] hover:text-foreground sm:h-7 sm:text-xs [&_svg]:size-3";

function useResizableChatWidth(): {
  width: number;
  dragging: boolean;
  startDrag: PointerEventHandler<HTMLDivElement>;
  nudge: (delta: number) => void;
  reset: () => void;
} {
  const [width, setWidth] = useState(readStoredChatWidth);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    writeStoredValue(CHAT_WIDTH_STORAGE_KEY, String(width));
  }, [width]);

  useEffect(() => {
    if (!dragging) {
      return;
    }
    document.body.classList.add("cursor-col-resize", "select-none");

    return () => {
      document.body.classList.remove("cursor-col-resize", "select-none");
    };
  }, [dragging]);

  const startDrag: PointerEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = width;
    if (typeof handle.setPointerCapture === "function") {
      handle.setPointerCapture(pointerId);
    }
    setDragging(true);

    function handleMove(moveEvent: PointerEvent): void {
      if (Number.isFinite(moveEvent.clientX)) {
        setWidth(clampChatWidth(startWidth + startX - moveEvent.clientX));
      }
    }

    function handleUp(): void {
      setDragging(false);
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  return {
    width,
    dragging,
    startDrag,
    nudge: (delta) => setWidth((current) => clampChatWidth(current + delta)),
    reset: () => setWidth(clampChatWidth(DEFAULT_CHAT_WIDTH)),
  };
}

function ChatPanel({
  locale,
  resolvedTheme,
  sessions,
  activeSessionId,
  messages,
  streamingMessageId,
  streamingTool,
  pendingQuote,
  onClearQuote,
  focusTick,
  onCollapse,
  onSelectSession,
  onCreateSession,
  chatModel,
  chatEffort,
  onChatModelChange,
  onChatEffortChange,
  onSendMessage,
}: ChatPanelProps): ReactElement {
  const resize = useResizableChatWidth();
  const panelRef = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const streamingMessage =
    streamingMessageId === null
      ? undefined
      : messages.find((message) => message.id === streamingMessageId);
  const awaitingFirstOutput =
    streamingMessage !== undefined &&
    streamingMessage.content_markdown.length === 0 &&
    streamingMessage.interactive_ui_json === null;
  const streamStatus =
    streamingTool !== null
      ? toolStatusLabel(locale, streamingTool)
      : awaitingFirstOutput || (sending && streamingMessage === undefined)
        ? t(locale, "aiThinking")
        : null;
  const lastMessage = messages[messages.length - 1];
  const scrollTrigger = [
    messages.length,
    lastMessage === undefined ? 0 : lastMessage.content_markdown.length,
    lastMessage === undefined || lastMessage.interactive_ui_json === null
      ? 0
      : lastMessage.interactive_ui_json.length,
    streamStatus === null ? "" : streamStatus,
  ].join(":");

  useEffect(() => {
    const list = listRef.current;
    if (scrollTrigger.length > 0 && list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [scrollTrigger]);

  useEffect(() => {
    const composer = composerRef.current;
    if (focusTick > 0 && composer !== null) {
      composer.focus();
    }
  }, [focusTick]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (panel !== null) {
      panel.style.setProperty("--chat-width", `${resize.width}px`);
    }
  }, [resize.width]);

  function handleResizeKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      resize.nudge(CHAT_WIDTH_STEP);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      resize.nudge(-CHAT_WIDTH_STEP);
    }
  }

  const canSend = !sending && (draft.trim().length > 0 || pendingQuote !== null);

  async function send(): Promise<void> {
    if (!canSend) {
      return;
    }
    const text = draft.trim();
    const quote = pendingQuote;
    setSending(true);
    setError(null);
    setDraft("");
    if (quote !== null) {
      onClearQuote();
    }
    try {
      await onSendMessage(text, quote);
    } catch (err) {
      setDraft(text);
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
    <aside
      ref={panelRef}
      data-testid="chat-panel"
      className="relative flex shrink-0 flex-col border-l border-sidebar-border bg-sidebar lg:w-[var(--chat-width)] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-full max-lg:max-w-[440px] max-lg:shadow-2xl max-lg:animate-[sheet-in_220ms_cubic-bezier(0.32,0.72,0,1)]"
    >
      {/* biome-ignore lint/a11y/useSemanticElements: focusable window splitter; <hr> cannot take focus or children */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t(locale, "resizeChatPanel")}
        aria-valuemin={MIN_CHAT_WIDTH}
        aria-valuemax={MAX_CHAT_WIDTH}
        aria-valuenow={resize.width}
        tabIndex={0}
        onPointerDown={resize.startDrag}
        onDoubleClick={resize.reset}
        onKeyDown={handleResizeKeyDown}
        className="group/resize absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none outline-none lg:block"
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors duration-150 group-hover/resize:bg-foreground/25 group-focus-visible/resize:bg-foreground/50",
            resize.dragging ? "bg-foreground/50" : "bg-transparent"
          )}
        />
      </div>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-sidebar-border px-2.5">
        <h2 className="sr-only">{t(locale, "aiTutorTitle")}</h2>
        {sessions.length > 0 ? (
          <Select
            value={activeSessionId === null ? "" : activeSessionId}
            onValueChange={onSelectSession}
          >
            <SelectTrigger
              aria-label={t(locale, "sessionLabel")}
              className="h-8 min-w-0 flex-1 border-0 bg-transparent px-2 text-sm font-medium shadow-none hover:bg-foreground/[0.04]"
            >
              <SelectValue placeholder={t(locale, "aiTutorTitle")} />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((session) => (
                <SelectItem key={session.id} value={session.id}>
                  {session.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="mr-auto px-2 text-sm font-medium text-foreground">
            {t(locale, "aiTutorTitle")}
          </span>
        )}
        <TooltipIconButton
          label={t(locale, "newChatSession")}
          size="icon-sm"
          onClick={() => setCreating((open) => !open)}
        >
          <MessageSquarePlus aria-hidden="true" className="size-4" />
        </TooltipIconButton>
        <TooltipIconButton label={t(locale, "collapseChat")} size="icon-sm" onClick={onCollapse}>
          <PanelRightClose aria-hidden="true" className="size-4" />
        </TooltipIconButton>
      </header>

      {creating ? (
        <form
          onSubmit={(event) => void handleCreate(event)}
          className="flex gap-2 border-b border-sidebar-border px-3 py-2"
        >
          <Input
            autoFocus
            value={newTitle}
            onChange={(event) => setNewTitle(event.target.value)}
            placeholder={t(locale, "newSessionTitlePlaceholder")}
            aria-label={t(locale, "newSessionTitlePlaceholder")}
            className="h-8 bg-background"
          />
          <Button type="submit" size="sm" className="h-8" disabled={newTitle.trim().length === 0}>
            {t(locale, "create")}
          </Button>
        </form>
      ) : null}

      <ScrollArea viewportRef={listRef} className="min-h-0 flex-1">
        <div className="flex min-h-full flex-col gap-4 px-4 py-4">
          {messages.length === 0 ? (
            <p className="mx-auto max-w-64 py-16 text-center text-sm text-pretty text-muted-foreground">
              {t(locale, "emptyChat")}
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
          {streamStatus !== null ? (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {streamStatus}
            </p>
          ) : null}
        </div>
      </ScrollArea>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="flex flex-col gap-2 p-3"
      >
        {error !== null ? (
          <Alert variant="destructive" className="py-2">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-col rounded-xl border border-border bg-background transition-colors focus-within:border-ring/50">
          {pendingQuote !== null ? (
            <div className="flex items-start gap-2 border-b border-border/60 px-3 py-2 text-xs">
              <Quote
                className="mt-0.5 size-3.5 shrink-0 text-accent-foreground"
                aria-hidden="true"
              />
              <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap text-muted-foreground">
                {pendingQuote.quoted_markdown}
              </p>
              <TooltipIconButton
                label={t(locale, "removeQuote")}
                onClick={onClearQuote}
                className="size-5 text-muted-foreground hover:bg-muted [&_svg]:size-3"
              >
                <X aria-hidden="true" />
              </TooltipIconButton>
            </div>
          ) : null}
          <Textarea
            ref={composerRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t(locale, "chatInputPlaceholder")}
            rows={2}
            className="max-h-40 min-h-12 resize-none border-0 bg-transparent px-3 pt-2.5 pb-1 shadow-none focus-visible:ring-0"
          />
          <div className="flex items-center gap-1 px-1.5 pb-1.5">
            <Select value={chatModel} onValueChange={onChatModelChange}>
              <SelectTrigger aria-label={t(locale, "chatModelLabel")} className={COMPOSER_PILL}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHAT_MODEL_OPTIONS.map((model) => (
                  <SelectItem key={model} value={model}>
                    {chatModelLabel(locale, model)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={chatEffort} onValueChange={onChatEffortChange}>
              <SelectTrigger aria-label={t(locale, "chatEffortLabel")} className={COMPOSER_PILL}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHAT_EFFORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="submit"
              size="icon-sm"
              disabled={!canSend}
              aria-label={t(locale, "send")}
              className="ml-auto shrink-0"
            >
              {sending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Send aria-hidden="true" />
              )}
            </Button>
          </div>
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
      <p className="self-center py-1 text-center text-xs text-muted-foreground">
        {message.content_markdown}
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-1.5", isUser ? "items-end" : "items-start")}>
      {quote !== null && quote.quoted_markdown.length > 0 ? (
        <blockquote
          className="flex max-w-[92%] items-start gap-1.5 rounded-md border-l-2 border-border bg-background/60 px-2.5 py-1.5 text-xs text-muted-foreground"
          aria-label={t(locale, "quotedSelection")}
        >
          <Quote className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span className="line-clamp-3 whitespace-pre-wrap">{quote.quoted_markdown}</span>
        </blockquote>
      ) : null}
      {message.content_markdown.trim().length > 0 ? (
        <div
          className={cn(
            isUser
              ? "max-w-[90%] rounded-2xl rounded-br-md bg-foreground/[0.07] px-3.5 py-2 text-foreground"
              : "w-full py-0.5 text-foreground"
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
              locale={locale}
              variant="inline"
              onSendPrompt={onSendPrompt}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
