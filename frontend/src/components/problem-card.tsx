import {
  Camera,
  ChevronDown,
  CircleAlert,
  ImagePlus,
  Loader2,
  MessageSquareQuote,
  Send,
  Shuffle,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type ReactElement,
  useId,
  useState,
} from "react";
import { type TranslationKey, t } from "../lib/i18n";
import type { ProblemAttemptView, ProblemWithAttempts, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { MathMarkdown } from "./math-markdown";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge, type BadgeProps } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Separator } from "./ui/separator";
import { Textarea } from "./ui/textarea";

export type ProblemCardProps = {
  locale: UiLocale;
  problem: ProblemWithAttempts;
  submitting: boolean;
  onSubmitAttempt: (params: {
    problemId: string;
    answerText: string;
    photos: Array<File>;
  }) => Promise<void>;
  onSynthesizeVariant: (problem: ProblemWithAttempts) => void;
  onAskAboutProblem: (problem: ProblemWithAttempts) => void;
};

type Variant = NonNullable<BadgeProps["variant"]>;

const DIFFICULTY: Record<
  ProblemWithAttempts["difficulty"],
  { key: TranslationKey; variant: Variant }
> = {
  easy: { key: "difficultyEasy", variant: "success" },
  medium: { key: "difficultyMedium", variant: "secondary" },
  hard: { key: "difficultyHard", variant: "destructive" },
};

const VERDICT: Record<ProblemAttemptView["verdict"], { key: TranslationKey; variant: Variant }> = {
  correct: { key: "verdictCorrect", variant: "success" },
  partially_correct: { key: "verdictPartial", variant: "warning" },
  incorrect: { key: "verdictIncorrect", variant: "destructive" },
  pending: { key: "verdictPending", variant: "secondary" },
};

function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProblemCard({
  locale,
  problem,
  submitting,
  onSubmitAttempt,
  onSynthesizeVariant,
  onAskAboutProblem,
}: ProblemCardProps): ReactElement {
  const inputId = useId();
  const [answerText, setAnswerText] = useState("");
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Array<File>>([]);
  const [photoDragActive, setPhotoDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsOpen, setAttemptsOpen] = useState(true);

  const difficulty = DIFFICULTY[problem.difficulty];
  const hasChoices = problem.choices.length > 0;
  const canSubmit =
    !submitting && (answerText.trim().length > 0 || photos.length > 0 || selectedChoice !== null);
  const attempts = [...problem.attempts].reverse();

  function appendPhotoFiles(incoming: Array<File>): void {
    const imageFiles = incoming.filter(
      (candidate) =>
        candidate.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|heic|bmp)$/i.test(candidate.name)
    );
    const accepted = imageFiles.length > 0 ? imageFiles : incoming;
    if (accepted.length === 0) {
      return;
    }
    setPhotos((prev) => {
      const seen = new Set(prev.map(fileKey));

      return [...prev, ...accepted.filter((file) => !seen.has(fileKey(file)))];
    });
  }

  function handleFiles(event: ChangeEvent<HTMLInputElement>): void {
    const list = event.target.files;
    if (list === null) {
      return;
    }
    appendPhotoFiles(Array.from(list));
    event.target.value = "";
  }

  function handlePhotoDragOver(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    if (!submitting) {
      setPhotoDragActive(true);
    }
  }

  function handlePhotoDragLeave(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setPhotoDragActive(false);
  }

  function handlePhotoDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setPhotoDragActive(false);
    if (submitting) {
      return;
    }
    appendPhotoFiles(Array.from(event.dataTransfer.files));
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    if (submitting) {
      return;
    }
    const pastedFiles = Array.from(event.clipboardData.files).filter((item) =>
      item.type.startsWith("image/")
    );
    if (pastedFiles.length > 0) {
      appendPhotoFiles(pastedFiles);
    }
  }

  function removePhoto(target: File): void {
    setPhotos((prev) => prev.filter((file) => file !== target));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    const typed = answerText.trim();
    const composed =
      selectedChoice === null
        ? typed
        : typed.length > 0
          ? `${selectedChoice}\n\n${typed}`
          : selectedChoice;
    setError(null);
    try {
      await onSubmitAttempt({ problemId: problem.id, answerText: composed, photos });
      setAnswerText("");
      setSelectedChoice(null);
      setPhotos([]);
      setAttemptsOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Card
      data-problem-id={problem.id}
      className={cn(
        "my-5 overflow-hidden",
        problem.is_recommended ? "border-amber-500/40 dark:border-amber-400/30" : ""
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-muted/40 px-3.5 py-2.5 sm:px-5">
        <Badge variant={difficulty.variant}>{t(locale, difficulty.key)}</Badge>
        {problem.is_recommended ? (
          <Badge variant="warning">
            <Star aria-hidden="true" className="fill-current" />
            {t(locale, "recommendedBadge")}
          </Badge>
        ) : null}
        {problem.origin === "ai_generated" ? (
          <Badge variant="accent">
            <Sparkles aria-hidden="true" />
            {t(locale, "aiGeneratedBadge")}
          </Badge>
        ) : null}
        {problem.concept_tags.map((tag) => (
          <Badge key={tag} variant="outline" className="font-mono text-[11px] font-normal">
            {tag}
          </Badge>
        ))}
      </div>

      <div className="flex flex-col gap-4 p-3.5 sm:p-5">
        {problem.is_recommended && problem.recommendation_reason !== null ? (
          <Alert variant="warning" role="note" className="py-2">
            <Star aria-hidden="true" />
            <AlertDescription className="text-xs">{problem.recommendation_reason}</AlertDescription>
          </Alert>
        ) : null}

        <MathMarkdown markdown={problem.prompt_markdown} />

        <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
          {hasChoices ? (
            <div className="flex flex-col gap-2">
              <span id={`${inputId}-choices`} className="text-xs font-medium text-muted-foreground">
                {t(locale, "choicesLabel")}
              </span>
              <RadioGroup
                aria-labelledby={`${inputId}-choices`}
                value={selectedChoice === null ? "" : selectedChoice}
                onValueChange={setSelectedChoice}
                disabled={submitting}
              >
                {problem.choices.map((choice, index) => {
                  const checked = selectedChoice === choice;
                  const itemId = `${inputId}-choice-${index}`;

                  return (
                    <label
                      key={`${problem.id}-${choice}`}
                      htmlFor={itemId}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                        checked ? "border-ring bg-accent/60" : "border-border hover:bg-muted/60"
                      )}
                    >
                      <RadioGroupItem id={itemId} value={choice} className="mt-1" />
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {String.fromCharCode(65 + index)}.
                      </span>
                      <MathMarkdown markdown={choice} compact className="min-w-0 flex-1" />
                    </label>
                  );
                })}
              </RadioGroup>
            </div>
          ) : null}

          <Textarea
            value={answerText}
            onChange={(event) => setAnswerText(event.target.value)}
            onPaste={handlePaste}
            placeholder={t(locale, "answerPlaceholder")}
            rows={3}
            className="font-mono text-base sm:text-[13px]"
            disabled={submitting}
          />

          <div className="flex flex-col gap-2">
            <input
              id={inputId}
              data-testid={`solution-photo-input-${problem.id}`}
              type="file"
              multiple
              accept="image/*"
              onChange={handleFiles}
              disabled={submitting}
              className="sr-only"
            />
            <input
              id={`${inputId}-camera`}
              data-testid={`solution-camera-input-${problem.id}`}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFiles}
              disabled={submitting}
              className="sr-only"
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <label
                htmlFor={inputId}
                data-testid={`problem-photo-dropzone-${problem.id}`}
                onDragEnter={handlePhotoDragOver}
                onDragOver={handlePhotoDragOver}
                onDragLeave={handlePhotoDragLeave}
                onDrop={handlePhotoDrop}
                className={cn(
                  "flex min-h-11 min-w-0 flex-1 cursor-pointer flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed px-3.5 py-3 text-xs transition-colors",
                  photoDragActive
                    ? "border-ring bg-accent/60 text-accent-foreground ring-2 ring-ring/20"
                    : "border-border bg-muted/20 text-muted-foreground hover:border-ring/60 hover:bg-muted/50 hover:text-foreground",
                  submitting ? "pointer-events-none opacity-50" : ""
                )}
              >
                <ImagePlus className="size-4 shrink-0" aria-hidden="true" />
                <span className="font-medium">
                  {photoDragActive ? t(locale, "photoDropActive") : t(locale, "uploadPhotos")}
                </span>
                <span className="hidden sm:inline">· {t(locale, "photoDropHint")}</span>
                {photos.length > 0 ? (
                  <span className="rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground tabular-nums">
                    {photos.length}
                  </span>
                ) : null}
              </label>
              <label
                htmlFor={`${inputId}-camera`}
                className={cn(
                  "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium shadow-xs transition-colors hover:bg-muted active:bg-muted sm:text-xs",
                  submitting ? "pointer-events-none opacity-50" : ""
                )}
              >
                <Camera className="size-4 shrink-0" aria-hidden="true" />
                {t(locale, "takePhoto")}
              </label>
            </div>
            {photos.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {photos.map((file) => (
                  <li
                    key={fileKey(file)}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted py-0.5 pr-1 pl-2.5 text-xs"
                  >
                    <span className="min-w-0 max-w-48 truncate">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatBytes(file.size)}
                    </span>
                    <TooltipIconButton
                      label={`${t(locale, "removePhoto")}: ${file.name}`}
                      onClick={() => removePhoto(file)}
                      className="size-7 shrink-0 rounded-full sm:size-5 text-muted-foreground hover:bg-background [&_svg]:size-3"
                    >
                      <X aria-hidden="true" />
                    </TooltipIconButton>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {error !== null ? (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{t(locale, "submitFailed")}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="submit" disabled={!canSubmit} className="h-11 w-full sm:h-9 sm:w-auto">
              {submitting ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Send aria-hidden="true" />
              )}
              {submitting ? t(locale, "gradingInProgress") : t(locale, "submitForAiGrading")}
            </Button>
          </div>
        </form>

        <Separator />

        <div className="-mt-1 flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => onSynthesizeVariant(problem)}>
            <Shuffle aria-hidden="true" />
            {t(locale, "generateVariantProblem")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onAskAboutProblem(problem)}>
            <MessageSquareQuote aria-hidden="true" />
            {t(locale, "askInChat")}
          </Button>
        </div>

        {attempts.length > 0 ? (
          <section className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setAttemptsOpen((open) => !open)}
              aria-expanded={attemptsOpen}
              className="flex cursor-pointer items-center gap-2 text-sm font-semibold"
            >
              <ChevronDown
                className={cn("size-4 transition-transform", attemptsOpen ? "" : "-rotate-90")}
                aria-hidden="true"
              />
              {t(locale, "pastAttempts")}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {attempts.length}
              </span>
            </button>
            {attemptsOpen
              ? attempts.map((attempt, index) => (
                  <AttemptView
                    key={attempt.id}
                    locale={locale}
                    attempt={attempt}
                    ordinal={attempts.length - index}
                  />
                ))
              : null}
          </section>
        ) : null}
      </div>
    </Card>
  );
}

function AttemptView({
  locale,
  attempt,
  ordinal,
}: {
  locale: UiLocale;
  attempt: ProblemAttemptView;
  ordinal: number;
}): ReactElement {
  const verdict = VERDICT[attempt.verdict];
  const images = [...attempt.images].sort((a, b) => a.display_order - b.display_order);

  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:p-4">
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {t(locale, "attemptLabel")} #{ordinal}
        </span>
        <Badge variant={verdict.variant}>{t(locale, verdict.key)}</Badge>
        <Badge variant="outline" className="font-mono">
          {attempt.score} / {attempt.max_score}
        </Badge>
      </header>

      {images.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">
            {t(locale, "submittedPhotosTitle")}
          </h4>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {images.map((image, index) => (
              <a
                key={image.id}
                href={image.url_path}
                target="_blank"
                rel="noreferrer"
                className="group relative block aspect-[3/4] overflow-hidden rounded-md bg-background outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
              >
                <img
                  src={image.url_path}
                  alt={`${t(locale, "submittedPhotosTitle")} ${index + 1}`}
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                />
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white tabular-nums">
                  {index + 1}
                </span>
              </a>
            ))}
          </div>
        </div>
      ) : null}

      {attempt.submitted_answer_markdown.trim().length > 0 ? (
        <div className="flex flex-col gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">
            {t(locale, "submittedAnswerTitle")}
          </h4>
          <MathMarkdown markdown={attempt.submitted_answer_markdown} compact />
        </div>
      ) : null}

      {attempt.transcribed_solution_markdown.trim().length > 0 ? (
        <div className="flex flex-col gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">
            {t(locale, "transcribedSolutionTitle")}
          </h4>
          <MathMarkdown
            markdown={attempt.transcribed_solution_markdown}
            compact
            className="rounded-md border border-border bg-background px-3 py-2"
          />
        </div>
      ) : null}

      {attempt.feedback_markdown.trim().length > 0 ? (
        <div className="flex flex-col gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">
            {t(locale, "feedbackTitle")}
          </h4>
          <MathMarkdown markdown={attempt.feedback_markdown} compact />
        </div>
      ) : null}

      {attempt.weak_concepts.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{t(locale, "weakConceptsTitle")}</span>
          {attempt.weak_concepts.map((concept) => (
            <Badge key={concept} variant="warning" className="font-mono text-[11px] font-normal">
              {concept}
            </Badge>
          ))}
        </div>
      ) : null}
    </article>
  );
}
