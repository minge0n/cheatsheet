import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Link2,
  Loader2,
  Search,
  Shuffle,
  Star,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { MathMarkdown } from "../components/math-markdown";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { ProblemCard, VERDICT } from "../components/problem-card";
import { ProblemSynthesizerDialog } from "../components/problem-synthesizer-dialog";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { PaginationBar } from "../components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { type TranslationKey, t } from "../lib/i18n";
import type {
  ExamScopeRecord,
  PaginatedProblems,
  ProblemWithAttempts,
  StudyUnitView,
  TextbookRecord,
  UiLocale,
} from "../lib/types";
import { cn } from "../lib/utils";

type DifficultyFilter = "all" | ProblemWithAttempts["difficulty"];
type OriginFilter = "all" | "textbook_extracted" | "ai_generated";

type PendingEdge = "first" | "last" | null;

const PROBLEM_TYPE_LABEL: Record<ProblemWithAttempts["problem_type"], TranslationKey> = {
  multiple_choice: "problemTypeMultipleChoice",
  short_answer: "problemTypeShortAnswer",
  descriptive: "problemTypeDescriptive",
  derivation: "problemTypeDerivation",
};

const DIFFICULTY_LABEL: Record<ProblemWithAttempts["difficulty"], TranslationKey> = {
  easy: "difficultyEasy",
  medium: "difficultyMedium",
  hard: "difficultyHard",
};

const DIFFICULTY_LEVEL: Record<ProblemWithAttempts["difficulty"], number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

const PAGE_SIZE_OPTIONS: Array<number> = [10, 15, 30, 50];
const DEFAULT_PAGE_SIZE = 15;
const SEARCH_DEBOUNCE_MS = 220;

function parseDifficulty(value: string): DifficultyFilter {
  if (value === "easy" || value === "medium" || value === "hard") {
    return value;
  }

  return "all";
}

function parseOrigin(value: string): OriginFilter {
  if (value === "textbook_extracted" || value === "ai_generated") {
    return value;
  }

  return "all";
}

function parsePageSize(value: string): number {
  const parsed = Number(value);

  return PAGE_SIZE_OPTIONS.includes(parsed) ? parsed : DEFAULT_PAGE_SIZE;
}

function problemMeta(
  locale: UiLocale,
  problem: ProblemWithAttempts,
  textbookTitles: ReadonlyMap<string, string>
): Array<string> {
  const textbookTitle =
    problem.textbook_id === null ? undefined : textbookTitles.get(problem.textbook_id);

  return [
    textbookTitle === undefined ? null : textbookTitle,
    t(locale, PROBLEM_TYPE_LABEL[problem.problem_type]),
    t(locale, DIFFICULTY_LABEL[problem.difficulty]),
    problem.origin === "ai_generated" ? t(locale, "originAi") : t(locale, "originTextbook"),
  ].filter((item): item is string => item !== null);
}

function latestAttemptOf(
  problem: ProblemWithAttempts
): ProblemWithAttempts["attempts"][number] | null {
  const latest = problem.attempts[problem.attempts.length - 1];

  return latest === undefined ? null : latest;
}

export function ProblemBankPage({ locale }: { locale: UiLocale }): ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);
  const [result, setResult] = useState<PaginatedProblems | null>(null);
  const [scopes, setScopes] = useState<Array<ExamScopeRecord>>([]);
  const [textbooks, setTextbooks] = useState<Array<TextbookRecord>>([]);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [difficulty, setDifficulty] = useState<DifficultyFilter>("all");
  const [textbookId, setTextbookId] = useState("all");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [synthSeed, setSynthSeed] = useState<ProblemWithAttempts | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingEdge, setPendingEdge] = useState<PendingEdge>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(handle);
    };
  }, [query]);

  const reload = useCallback(async (): Promise<void> => {
    requestSeq.current += 1;
    const requestId = requestSeq.current;
    setFetching(true);
    try {
      const next = await api.listProblemBank({
        page,
        pageSize,
        query: debouncedQuery,
        difficulty,
        textbookId,
        origin,
      });
      if (requestId === requestSeq.current) {
        setResult(next);
      }
    } catch (err) {
      if (requestId === requestSeq.current) {
        setError(errorMessage(err));
      }
    } finally {
      if (requestId === requestSeq.current) {
        setFetching(false);
      }
    }
  }, [page, pageSize, debouncedQuery, difficulty, textbookId, origin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    api
      .listExamScopes()
      .then(setScopes)
      .catch((err: unknown) => setError(errorMessage(err)));
    api
      .listTextbooks()
      .then(setTextbooks)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (pendingEdge === null || result === null || result.page !== page) {
      return;
    }
    const target =
      pendingEdge === "first" ? result.items[0] : result.items[result.items.length - 1];
    setSelectedId(target === undefined ? null : target.id);
    setPendingEdge(null);
  }, [pendingEdge, result, page]);

  const textbookTitles = useMemo(
    () => new Map(textbooks.map((textbook) => [textbook.id, textbook.title])),
    [textbooks]
  );

  function handlePageChange(next: number): void {
    setPage(next);
    const container = scrollRef.current;
    if (container !== null) {
      container.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const problems = result === null ? [] : result.items;
  const total = result === null ? 0 : result.total;
  const totalPages = result === null ? 1 : result.total_pages;
  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(total, rangeStart + problems.length - 1);
  const numberFormat = new Intl.NumberFormat(locale);
  const selectedIndex =
    selectedId === null ? -1 : problems.findIndex((problem) => problem.id === selectedId);
  const selectedProblem = selectedIndex < 0 ? undefined : problems[selectedIndex];
  const hasPrevious = selectedIndex > 0 || (selectedIndex === 0 && page > 1);
  const hasNext =
    selectedIndex >= 0 &&
    (selectedIndex < problems.length - 1 ||
      (selectedIndex === problems.length - 1 && page < totalPages));

  function stepSelection(direction: -1 | 1): void {
    const target = problems[selectedIndex + direction];
    if (target !== undefined) {
      setSelectedId(target.id);

      return;
    }
    const nextPage = page + direction;
    if (nextPage < 1 || nextPage > totalPages) {
      return;
    }
    setPendingEdge(direction === 1 ? "first" : "last");
    setPage(nextPage);
  }

  async function handleSubmit(params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }): Promise<void> {
    setSubmittingId(params.problemId);
    try {
      await api.submitProblemAttempt({
        problemId: params.problemId,
        submittedAnswerMarkdown: params.answerText,
        photos: params.photos,
        chatSessionId: null,
      });
      await reload();
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <PageShell
      title={t(locale, "navProblemBank")}
      description={t(locale, "problemBankIntro")}
      scrollRef={scrollRef}
    >
      <div className="flex flex-col gap-2">
        <div className="relative min-w-0">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t(locale, "searchProblems")}
            aria-label={t(locale, "searchProblems")}
            className="pl-8"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Select
            value={textbookId}
            onValueChange={(value) => {
              setTextbookId(value);
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label={t(locale, "allTextbooksFilter")}
              className="col-span-2 w-full sm:w-56"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t(locale, "allTextbooksFilter")}</SelectItem>
              {textbooks.map((textbook) => (
                <SelectItem key={textbook.id} value={textbook.id}>
                  {textbook.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={difficulty}
            onValueChange={(value) => {
              setDifficulty(parseDifficulty(value));
              setPage(1);
            }}
          >
            <SelectTrigger aria-label={t(locale, "allDifficulties")} className="w-full sm:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t(locale, "allDifficulties")}</SelectItem>
              <SelectItem value="easy">{t(locale, "difficultyEasy")}</SelectItem>
              <SelectItem value="medium">{t(locale, "difficultyMedium")}</SelectItem>
              <SelectItem value="hard">{t(locale, "difficultyHard")}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={origin}
            onValueChange={(value) => {
              setOrigin(parseOrigin(value));
              setPage(1);
            }}
          >
            <SelectTrigger aria-label={t(locale, "allOriginsFilter")} className="w-full sm:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t(locale, "allOriginsFilter")}</SelectItem>
              <SelectItem value="textbook_extracted">{t(locale, "originTextbook")}</SelectItem>
              <SelectItem value="ai_generated">{t(locale, "originAi")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Separator />

      <ErrorNotice message={error} />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <p className="flex items-center gap-2 tabular-nums" aria-live="polite">
          {fetching ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          {result === null ? (
            t(locale, "loading")
          ) : (
            <span>
              {t(locale, "showingProblemsCount")}{" "}
              <span className="font-medium text-foreground">{numberFormat.format(total)}</span>
              {total > 0
                ? ` · ${numberFormat.format(rangeStart)}–${numberFormat.format(rangeEnd)}`
                : null}
            </span>
          )}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-xs">{t(locale, "pageSizeLabel")}</span>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              setPageSize(parsePageSize(value));
              setPage(1);
            }}
          >
            <SelectTrigger
              aria-label={t(locale, "pageSizeLabel")}
              className="h-10 w-20 tabular-nums sm:h-8"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZE_OPTIONS.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {result === null ? null : problems.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <ClipboardList className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "problemBankEmpty")}</p>
        </div>
      ) : (
        <ul
          data-testid="problem-bank-list"
          aria-busy={fetching}
          data-busy={fetching}
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card transition-opacity data-[busy=true]:opacity-60"
        >
          {problems.map((problem, index) => (
            <li key={problem.id}>
              <ProblemRow
                locale={locale}
                ordinal={rangeStart + index}
                problem={problem}
                meta={problemMeta(locale, problem, textbookTitles)}
                onOpen={() => setSelectedId(problem.id)}
              />
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <PaginationBar
          locale={locale}
          page={page}
          totalPages={totalPages}
          onPageChange={handlePageChange}
        />
      ) : null}

      <Dialog
        open={selectedProblem !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
          }
        }}
        side="right"
        title={
          selectedProblem === undefined
            ? t(locale, "problemStatementTitle")
            : `${t(locale, "problemStatementTitle")} #${rangeStart + selectedIndex}`
        }
        closeLabel={t(locale, "close")}
        className="max-w-3xl"
      >
        {selectedProblem === undefined ? null : (
          <ProblemDetail
            key={selectedProblem.id}
            locale={locale}
            problem={selectedProblem}
            ordinal={rangeStart + selectedIndex}
            total={total}
            textbookTitles={textbookTitles}
            scopes={scopes}
            submitting={submittingId === selectedProblem.id}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            onPrevious={() => stepSelection(-1)}
            onNext={() => stepSelection(1)}
            onSubmitAttempt={handleSubmit}
            onSynthesizeVariant={setSynthSeed}
            onError={setError}
          />
        )}
      </Dialog>

      <ProblemSynthesizerDialog
        locale={locale}
        open={synthSeed !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSynthSeed(null);
          }
        }}
        seedProblem={synthSeed}
        examScopeId={synthSeed === null ? null : synthSeed.exam_scope_id}
        units={[]}
        onSynthesize={api.synthesizeProblems}
        onGenerated={() => void reload()}
      />
    </PageShell>
  );
}

function ProblemRow({
  locale,
  ordinal,
  problem,
  meta,
  onOpen,
}: {
  locale: UiLocale;
  ordinal: number;
  problem: ProblemWithAttempts;
  meta: Array<string>;
  onOpen: () => void;
}): ReactElement {
  const latest = latestAttemptOf(problem);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full cursor-pointer items-start gap-3 px-4 py-3.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:gap-4 sm:px-5"
    >
      <span className="w-9 shrink-0 pt-0.5 font-mono text-xs text-muted-foreground tabular-nums sm:w-11">
        {`#${ordinal}`}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <MathMarkdown
          markdown={problem.prompt_markdown}
          compact
          className="line-clamp-2 max-h-[3.4em] overflow-hidden text-foreground [&_.katex-display]:my-0 [&_.katex-display]:inline [&_h1]:m-0 [&_h2]:m-0 [&_h3]:m-0 [&_p]:m-0"
        />
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          {problem.is_recommended ? (
            <Star aria-hidden="true" className="size-3 fill-foreground text-foreground" />
          ) : null}
          {meta.map((item, index) => (
            <span key={item} className="inline-flex items-center gap-1.5">
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              {item}
            </span>
          ))}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2 pt-0.5 text-xs">
        {latest === null ? (
          <span className="hidden text-muted-foreground/70 sm:inline">
            {t(locale, "notAttempted")}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-full", VERDICT[latest.verdict].dotClass)}
            />
            <span className="sr-only">{t(locale, VERDICT[latest.verdict].key)}</span>
            <span className="font-mono text-foreground tabular-nums">{`${latest.score}/${latest.max_score}`}</span>
          </span>
        )}
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
        />
      </span>
    </button>
  );
}

function DifficultyMeter({
  difficulty,
  label,
}: {
  difficulty: ProblemWithAttempts["difficulty"];
  label: string;
}): ReactElement {
  const level = DIFFICULTY_LEVEL[difficulty];

  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-flex items-end gap-0.5">
        {[1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={cn(
              "w-1 rounded-[1px]",
              bar === 1 ? "h-1.5" : bar === 2 ? "h-2.5" : "h-3.5",
              bar <= level ? "bg-foreground" : "bg-foreground/15"
            )}
          />
        ))}
      </span>
      {label}
    </span>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-6">
      <h3 className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function ProblemDetail({
  locale,
  problem,
  ordinal,
  total,
  textbookTitles,
  scopes,
  submitting,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onSubmitAttempt,
  onSynthesizeVariant,
  onError,
}: {
  locale: UiLocale;
  problem: ProblemWithAttempts;
  ordinal: number;
  total: number;
  textbookTitles: ReadonlyMap<string, string>;
  scopes: Array<ExamScopeRecord>;
  submitting: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onSubmitAttempt: (params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }) => Promise<void>;
  onSynthesizeVariant: (problem: ProblemWithAttempts) => void;
  onError: (message: string) => void;
}): ReactElement {
  const textbookTitle =
    problem.textbook_id === null ? undefined : textbookTitles.get(problem.textbook_id);
  const hasReference = problem.reference_solution_markdown.trim().length > 0;
  const hasRubric = problem.grading_rubric_markdown.trim().length > 0;

  return (
    <div className="flex flex-col gap-6 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg border border-border p-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            onClick={onPrevious}
            disabled={!hasPrevious}
            aria-label={t(locale, "previousProblem")}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="px-1.5 font-mono text-xs text-muted-foreground tabular-nums">
            {ordinal} / {total}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7"
            onClick={onNext}
            disabled={!hasNext}
            aria-label={t(locale, "nextProblem")}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => onSynthesizeVariant(problem)}>
            <Shuffle aria-hidden="true" />
            {t(locale, "generateVariantProblem")}
          </Button>
          {problem.exam_scope_id !== null ? (
            <Button asChild size="sm">
              <Link to={`/scopes/${problem.exam_scope_id}/study`}>
                {t(locale, "openStudyWorkspace")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-sm sm:grid-cols-4">
        {[
          {
            key: "textbook",
            label: t(locale, "metaTextbook"),
            value: textbookTitle === undefined ? "—" : textbookTitle,
          },
          {
            key: "type",
            label: t(locale, "metaProblemType"),
            value: t(locale, PROBLEM_TYPE_LABEL[problem.problem_type]),
          },
          {
            key: "difficulty",
            label: t(locale, "metaDifficulty"),
            value: (
              <DifficultyMeter
                difficulty={problem.difficulty}
                label={t(locale, DIFFICULTY_LABEL[problem.difficulty])}
              />
            ),
          },
          {
            key: "origin",
            label: t(locale, "metaOrigin"),
            value:
              problem.origin === "ai_generated"
                ? t(locale, "originAi")
                : t(locale, "originTextbook"),
          },
        ].map((item) => (
          <div key={item.key} className="flex min-w-0 flex-col gap-1 bg-card px-3.5 py-2.5">
            <dt className="text-[11px] text-muted-foreground">{item.label}</dt>
            <dd className="truncate font-medium text-foreground">{item.value}</dd>
          </div>
        ))}
      </dl>

      {problem.is_recommended ? (
        <p className="-mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Star
            aria-hidden="true"
            className="mt-px size-3.5 shrink-0 fill-foreground text-foreground"
          />
          <span>
            <span className="font-medium text-foreground">{t(locale, "recommendedBadge")}</span>
            {problem.recommendation_reason !== null &&
            problem.recommendation_reason.trim().length > 0
              ? ` · ${problem.recommendation_reason}`
              : null}
          </span>
        </p>
      ) : null}

      <DetailSection title={t(locale, "problemStatementTitle")}>
        <MathMarkdown markdown={problem.prompt_markdown} />
      </DetailSection>

      <DetailSection title={t(locale, "solveSectionTitle")}>
        <ProblemCard
          locale={locale}
          problem={problem}
          submitting={submitting}
          onSubmitAttempt={onSubmitAttempt}
          onSynthesizeVariant={onSynthesizeVariant}
          variant="embedded"
        />
      </DetailSection>

      <DetailSection title={t(locale, "referenceSolutionTitle")}>
        {hasReference ? (
          <MathMarkdown
            markdown={problem.reference_solution_markdown}
            className="rounded-xl border border-border bg-muted/30 px-4 py-3.5 sm:px-5"
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t(locale, "notProvided")}</p>
        )}
      </DetailSection>

      <DetailSection title={t(locale, "gradingRubricTitle")}>
        {hasRubric ? (
          <MathMarkdown
            markdown={problem.grading_rubric_markdown}
            className="rounded-xl border border-dashed border-foreground/25 px-4 py-3.5 sm:px-5"
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t(locale, "notProvided")}</p>
        )}
      </DetailSection>

      <AttachControl locale={locale} problem={problem} scopes={scopes} onError={onError} />
    </div>
  );
}

function AttachControl({
  locale,
  problem,
  scopes,
  onError,
}: {
  locale: UiLocale;
  problem: ProblemWithAttempts;
  scopes: Array<ExamScopeRecord>;
  onError: (message: string) => void;
}): ReactElement | null {
  const [scopeId, setScopeId] = useState("");
  const [units, setUnits] = useState<Array<StudyUnitView>>([]);
  const [unitId, setUnitId] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setUnits([]);
    setUnitId("");
    setDone(false);
    if (scopeId === "") {
      return;
    }
    let cancelled = false;
    api
      .listStudyUnits(scopeId)
      .then((loaded) => {
        if (!cancelled) {
          const sorted = [...loaded].sort((a, b) => a.unit_index - b.unit_index);
          setUnits(sorted);
          const first = sorted[0];
          setUnitId(first === undefined ? "" : first.id);
        }
      })
      .catch((err: unknown) => onError(errorMessage(err)));

    return () => {
      cancelled = true;
    };
  }, [scopeId, onError]);

  if (scopes.length === 0) {
    return null;
  }

  async function attach(): Promise<void> {
    if (scopeId === "" || unitId === "") {
      return;
    }
    setBusy(true);
    try {
      await api.attachBankProblem(problem.id, scopeId, unitId);
      setDone(true);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-6">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
        <Link2 className="size-3.5" aria-hidden="true" />
        {t(locale, "attachToScope")}
      </h3>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Select value={scopeId} onValueChange={setScopeId}>
          <SelectTrigger
            aria-label={t(locale, "selectScope")}
            className="w-full bg-background sm:h-8 sm:w-48"
          >
            <SelectValue placeholder={t(locale, "selectScope")} />
          </SelectTrigger>
          <SelectContent>
            {scopes.map((scope) => (
              <SelectItem key={scope.id} value={scope.id}>
                {scope.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={unitId} onValueChange={setUnitId} disabled={units.length === 0}>
          <SelectTrigger
            aria-label={t(locale, "selectUnit")}
            className="w-full bg-background sm:h-8 sm:w-48"
          >
            <SelectValue placeholder={t(locale, "selectUnit")} />
          </SelectTrigger>
          <SelectContent>
            {units.map((unit) => (
              <SelectItem key={unit.id} value={unit.id}>
                {unit.unit_index + 1}. {unit.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void attach()}
          disabled={busy || unitId === ""}
          className="h-10 sm:h-8"
        >
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {t(locale, "attach")}
        </Button>
        {done ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
            {t(locale, "attached")}
          </span>
        ) : null}
      </div>
    </section>
  );
}
