import { Library, Link2, Loader2, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { useNavigate } from "react-router";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { ProblemCard } from "../components/problem-card";
import { ProblemSynthesizerDialog } from "../components/problem-synthesizer-dialog";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { t } from "../lib/i18n";
import type { ExamScopeRecord, ProblemWithAttempts, StudyUnitView, UiLocale } from "../lib/types";

type DifficultyFilter = "all" | ProblemWithAttempts["difficulty"];

function parseDifficulty(value: string): DifficultyFilter {
  if (value === "easy" || value === "medium" || value === "hard") {
    return value;
  }

  return "all";
}

export function ProblemBankPage({ locale }: { locale: UiLocale }): ReactElement {
  const navigate = useNavigate();
  const [problems, setProblems] = useState<Array<ProblemWithAttempts>>([]);
  const [scopes, setScopes] = useState<Array<ExamScopeRecord>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState<DifficultyFilter>("all");
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [synthSeed, setSynthSeed] = useState<ProblemWithAttempts | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setProblems(await api.listProblemBank());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    api
      .listExamScopes()
      .then(setScopes)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, [reload]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return problems.filter((problem) => {
      if (difficulty !== "all" && problem.difficulty !== difficulty) {
        return false;
      }
      if (needle.length === 0) {
        return true;
      }

      return (
        problem.prompt_markdown.toLowerCase().includes(needle) ||
        problem.concept_tags.some((tag) => tag.toLowerCase().includes(needle))
      );
    });
  }, [problems, query, difficulty]);

  async function handleSubmit(params: { problemId: string; answerText: string; photos: Array<File> }): Promise<void> {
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
    <PageShell title={t(locale, "navProblemBank")} description={t(locale, "problemBankIntro")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 basis-full sm:min-w-60 sm:flex-1 sm:basis-auto">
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
        <Select value={difficulty} onValueChange={(value) => setDifficulty(parseDifficulty(value))}>
          <SelectTrigger aria-label={t(locale, "allDifficulties")} className="w-full sm:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t(locale, "allDifficulties")}</SelectItem>
            <SelectItem value="easy">{t(locale, "difficultyEasy")}</SelectItem>
            <SelectItem value="medium">{t(locale, "difficultyMedium")}</SelectItem>
            <SelectItem value="hard">{t(locale, "difficultyHard")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Separator />

      <ErrorNotice message={error} />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t(locale, "loading")}
        </p>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <Library className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "problemBankEmpty")}</p>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-3xl flex-col">
          {filtered.map((problem) => (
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
        <SelectTrigger aria-label={t(locale, "selectScope")} className="w-full bg-background sm:h-8 sm:w-48">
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
        <SelectTrigger aria-label={t(locale, "selectUnit")} className="w-full bg-background sm:h-8 sm:w-48">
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
      {done ? <span className="text-xs text-emerald-600 dark:text-emerald-400">{t(locale, "attached")}</span> : null}
    </div>
  );
}
