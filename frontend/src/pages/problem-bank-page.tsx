import { Library, Link2, Loader2, Search } from "lucide-react";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { ProblemCard } from "../components/problem-card";
import { ProblemSynthesizerDialog } from "../components/problem-synthesizer-dialog";
import { Button } from "../components/ui/button";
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
import { t } from "../lib/i18n";
import type {
  ExamScopeRecord,
  PaginatedProblems,
  ProblemWithAttempts,
  StudyUnitView,
  TextbookRecord,
  UiLocale,
} from "../lib/types";

type DifficultyFilter = "all" | ProblemWithAttempts["difficulty"];
type OriginFilter = "all" | "textbook_extracted" | "ai_generated";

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

export function ProblemBankPage({ locale }: { locale: UiLocale }): ReactElement {
  const navigate = useNavigate();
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

  function handleAsk(problem: ProblemWithAttempts): void {
    if (problem.exam_scope_id !== null) {
      navigate(`/scopes/${problem.exam_scope_id}/study`);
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
          <Library className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "problemBankEmpty")}</p>
        </div>
      ) : (
        <div
          aria-busy={fetching}
          className="mx-auto flex w-full max-w-3xl flex-col transition-opacity data-[busy=true]:opacity-60"
          data-busy={fetching}
        >
          {problems.map((problem) => (
            <div key={problem.id} className="flex flex-col">
              <ProblemCard
                locale={locale}
                problem={problem}
                submitting={submittingId === problem.id}
                onSubmitAttempt={handleSubmit}
                onSynthesizeVariant={setSynthSeed}
                onAskAboutProblem={handleAsk}
              />
              <AttachControl locale={locale} problem={problem} scopes={scopes} onError={setError} />
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <PaginationBar
          locale={locale}
          page={page}
          totalPages={totalPages}
          onPageChange={handlePageChange}
        />
      ) : null}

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
    <div className="-mt-3 mb-3 flex flex-col gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:px-5">
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Link2 className="size-3.5" aria-hidden="true" />
        {t(locale, "attachToScope")}
      </span>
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
        <span className="text-xs text-emerald-600 dark:text-emerald-400">
          {t(locale, "attached")}
        </span>
      ) : null}
    </div>
  );
}
