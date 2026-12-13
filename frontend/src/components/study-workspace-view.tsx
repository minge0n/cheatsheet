import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleAlert,
  History,
  Loader2,
  MessageSquarePlus,
  MessageSquareQuote,
  MoreHorizontal,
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
  useCallback,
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
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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

  function handleSandboxPrompt(text: string): void {
    onChatOpenChange(true);
    void onSendMessage(text, null);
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
      <section className="relative flex min-w-0 flex-1 flex-col bg-background">
        <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-background/85 px-3 backdrop-blur sm:px-4">
          <h1
            className={cn(
              "truncate text-sm",
              activeUnit !== null
                ? "hidden max-w-[20ch] text-muted-foreground lg:inline"
                : "font-semibold text-foreground"
            )}
          >
            {scope.title}
          </h1>

          {activeUnit !== null ? (
            <>
              <span aria-hidden="true" className="hidden text-muted-foreground/40 lg:inline">
                /
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t(locale, "unitsLabel")}
                    className="h-8 max-w-[min(42ch,56vw)] justify-start gap-1.5 px-2 text-sm font-medium"
                  >
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {activeUnit.unit_index + 1}
                    </span>
                    <span className="truncate">{activeUnit.title}</span>
                    <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-[60vh] w-80 overflow-y-auto">
                  <DropdownMenuLabel>{t(locale, "unitsLabel")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup value={activeUnit.id} onValueChange={handleSelectUnit}>
                    {sortedUnits.map((unit) => (
                      <DropdownMenuRadioItem key={unit.id} value={unit.id} className="gap-2 py-1.5">
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          {unit.unit_index + 1}
                        </span>
                        <span className="line-clamp-2 text-[13px]">{unit.title}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              {sortedUnits.length > 1 ? (
                <div className="hidden items-center sm:flex">
                  <TooltipIconButton
                    label={t(locale, "previousUnit")}
                    size="icon-sm"
                    disabled={prevUnit === null}
                    onClick={() => {
                      if (prevUnit !== null) {
                        handleSelectUnit(prevUnit.id);
                      }
                    }}
                  >
                    <ChevronLeft aria-hidden="true" className="size-4" />
                  </TooltipIconButton>
                  <TooltipIconButton
                    label={t(locale, "nextUnit")}
                    size="icon-sm"
                    disabled={nextUnit === null}
                    onClick={() => {
                      if (nextUnit !== null) {
                        handleSelectUnit(nextUnit.id);
                      }
                    }}
                  >
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </TooltipIconButton>
                </div>
              ) : null}
            </>
          ) : null}

          {filter === "recommended" ? (
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-muted px-2.5 text-xs text-foreground hover:bg-muted/80"
            >
              <span>{t(locale, "recommendedOnly")}</span>
              <X className="size-3 text-muted-foreground" aria-hidden="true" />
            </button>
          ) : null}

          <div className="ml-auto flex items-center gap-0.5">
            <TooltipIconButton
              label={t(locale, "examMemory")}
              size="icon-sm"
              onClick={onOpenExamScratchpad}
            >
              <NotebookPen aria-hidden="true" className="size-4" />
            </TooltipIconButton>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t(locale, "moreActions")}>
                  <MoreHorizontal aria-hidden="true" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>{t(locale, "problemFilterLabel")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={filter} onValueChange={handleFilterChange}>
                  <DropdownMenuRadioItem value="all">
                    {t(locale, "allProblems")}
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="recommended">
                    {t(locale, "recommendedOnly")}
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                {onRegenerateScope !== undefined ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={scope.generation_status === "generating"}
                      onSelect={onRegenerateScope}
                    >
                      <RefreshCw aria-hidden="true" />
                      {t(locale, "regenerateScope")}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>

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
          <div
            role="status"
            aria-live="polite"
            className="flex shrink-0 flex-col gap-1.5 border-b border-border bg-sidebar/75 px-4 py-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <Loader2
                  className="size-3.5 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                {t(locale, "generatingUnitsProgress")}
              </span>
              {scope.total_units !== undefined && scope.total_units > 0 ? (
                <span className="font-mono text-muted-foreground tabular-nums">
                  {scope.completed_units === undefined ? 0 : scope.completed_units} /{" "}
                  {scope.total_units} {t(locale, "unitsCountSuffix")}
                </span>
              ) : null}
            </div>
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
              className="h-1"
            />
          </div>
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

  const canSend = !sending && (draft.trim().length > 0 || pendingQuote !== null);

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
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-sidebar-border bg-sidebar xl:w-[420px] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-full max-lg:max-w-[440px] max-lg:shadow-2xl max-lg:animate-[sheet-in_220ms_cubic-bezier(0.32,0.72,0,1)]">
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
          <div className="flex items-end gap-1.5 p-1.5 pl-3">
            <Textarea
              ref={composerRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t(locale, "chatInputPlaceholder")}
              rows={2}
              className="max-h-40 min-h-12 flex-1 resize-none border-0 bg-transparent px-0 py-1.5 shadow-none focus-visible:ring-0"
            />
            <Button
              type="submit"
              size="icon-sm"
              disabled={!canSend}
              aria-label={t(locale, "send")}
              className="mb-0.5 shrink-0"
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
