import { Loader2, Shuffle } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactElement } from "react";
import { t } from "../lib/i18n";
import type { ProblemWithAttempts, StudyUnitView, UiLocale } from "../lib/types";
import { MathMarkdown } from "./math-markdown";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogFooter } from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { NativeSelect } from "./ui/select";
import { Textarea } from "./ui/textarea";

export type SynthesizeRequest = {
  seed_problem_ids: Array<string>;
  exam_scope_id: string | null;
  attach_to_study_unit_id: string | null;
  count: number;
  variation_goal: string;
};

export type ProblemSynthesizerDialogProps = {
  locale: UiLocale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seedProblem: ProblemWithAttempts | null;
  examScopeId: string | null;
  units: Array<StudyUnitView>;
  onSynthesize: (request: SynthesizeRequest) => Promise<Array<ProblemWithAttempts>>;
  onGenerated: (problems: Array<ProblemWithAttempts>) => void;
};

export function ProblemSynthesizerDialog({
  locale,
  open,
  onOpenChange,
  seedProblem,
  examScopeId,
  units,
  onSynthesize,
  onGenerated,
}: ProblemSynthesizerDialogProps): ReactElement {
  const idPrefix = useId();
  const [goal, setGoal] = useState("");
  const [count, setCount] = useState(2);
  const [attachUnitId, setAttachUnitId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<Array<ProblemWithAttempts>>([]);

  useEffect(() => {
    if (open) {
      setGenerated([]);
      setError(null);
      setAttachUnitId(seedProblem !== null && seedProblem.study_unit_id !== null ? seedProblem.study_unit_id : "");
    }
  }, [open, seedProblem]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (seedProblem === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await onSynthesize({
        seed_problem_ids: [seedProblem.id],
        exam_scope_id: examScopeId,
        attach_to_study_unit_id: attachUnitId === "" ? null : attachUnitId,
        count,
        variation_goal: goal.trim(),
      });
      setGenerated(created);
      onGenerated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const sortedUnits = [...units].sort((a, b) => a.unit_index - b.unit_index);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(locale, "synthesizerTitle")}
      description={t(locale, "synthesizerDescription")}
      closeLabel={t(locale, "close")}
    >
      {seedProblem !== null ? (
        <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4">
          <section className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t(locale, "seedProblem")}</span>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-border bg-muted/40 px-4 py-3">
              <MathMarkdown markdown={seedProblem.prompt_markdown} compact />
            </div>
          </section>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-goal`}>{t(locale, "variationGoalLabel")}</Label>
            <Textarea
              id={`${idPrefix}-goal`}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder={t(locale, "variationGoalPlaceholder")}
              rows={3}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${idPrefix}-count`}>{t(locale, "countLabel")}</Label>
              <Input
                id={`${idPrefix}-count`}
                type="number"
                min={1}
                max={5}
                value={count}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setCount(Number.isFinite(next) ? Math.min(Math.max(Math.round(next), 1), 5) : 1);
                }}
                className="tabular-nums"
              />
            </div>
            {sortedUnits.length > 0 ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${idPrefix}-unit`}>{t(locale, "attachUnitLabel")}</Label>
                <NativeSelect
                  id={`${idPrefix}-unit`}
                  value={attachUnitId}
                  onChange={(event) => setAttachUnitId(event.target.value)}
                  className="w-full"
                >
                  <option value="">{t(locale, "noAttach")}</option>
                  {sortedUnits.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.unit_index + 1}. {unit.title}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
          </div>

          {error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {t(locale, "errorLabel")}: {error}
            </p>
          ) : null}

          {generated.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">
                {t(locale, "generatedProblems")}{" "}
                <span className="font-normal text-muted-foreground tabular-nums">{generated.length}</span>
              </h3>
              {generated.map((problem, index) => (
                <div key={problem.id} className="rounded-lg border border-border px-4 py-3">
                  <div className="mb-2 flex items-center gap-1.5">
                    <Badge variant="outline" className="font-mono">
                      #{index + 1}
                    </Badge>
                    {problem.concept_tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="font-mono text-[11px] font-normal">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                  <MathMarkdown markdown={problem.prompt_markdown} compact />
                </div>
              ))}
            </section>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t(locale, "close")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Shuffle aria-hidden="true" />}
              {busy ? t(locale, "generatingProblems") : t(locale, "generate")}
            </Button>
          </DialogFooter>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">—</p>
      )}
    </Dialog>
  );
}
