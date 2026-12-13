import {
  Camera,
  ChevronDown,
  CircleAlert,
  ImagePlus,
  Loader2,
  MessageSquareQuote,
  PenLine,
  Send,
  Shuffle,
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
  useRef,
  useState,
} from "react";
import { type TranslationKey, t } from "../lib/i18n";
import type { ProblemAttemptView, ProblemWithAttempts, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { MathMarkdown } from "./math-markdown";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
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
  onAskAboutProblem?: (problem: ProblemWithAttempts) => void;
  variant?: "card" | "embedded";
};

export const VERDICT: Record<
  ProblemAttemptView["verdict"],
  { key: TranslationKey; dotClass: string }
> = {
  correct: { key: "verdictCorrect", dotClass: "bg-foreground" },
  partially_correct: {
    key: "verdictPartial",
    dotClass:
      "bg-[linear-gradient(90deg,var(--foreground)_50%,transparent_50%)] ring-1 ring-foreground ring-inset",
  },
  incorrect: { key: "verdictIncorrect", dotClass: "ring-1 ring-foreground ring-inset" },
  pending: { key: "verdictPending", dotClass: "bg-muted-foreground/50" },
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
  variant = "card",
}: ProblemCardProps): ReactElement {
  const embedded = variant === "embedded";
  const inputId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [answerText, setAnswerText] = useState("");
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Array<File>>([]);
  const [photoDragActive, setPhotoDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsOpen, setAttemptsOpen] = useState(() => problem.attempts.length <= 1);

  const hasChoices = problem.choices.length > 0;
  const canSubmit =
    !submitting && (answerText.trim().length > 0 || photos.length > 0 || selectedChoice !== null);
  const attempts = [...problem.attempts].reverse();
  const latestAttempt = attempts[0] ?? null;

  function openComposerAndFocus(): void {
    setComposerOpen(true);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el !== null) {
        el.focus();
      }
    }, 0);
  }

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
    setComposerOpen(true);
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
      setComposerOpen(false);
      setAttemptsOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Card
      data-problem-id={problem.id}
      className={cn(
        "group/prob overflow-hidden shadow-none",
        embedded ? "rounded-none border-0 bg-transparent" : "my-8 border-border/75"
      )}
    >
      <div className={cn("flex flex-col gap-4", embedded ? "p-0" : "p-4 sm:p-6")}>
        {embedded ? null : (
          <div className="flex items-center gap-2">
            {problem.is_recommended ? (
              <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Star
                  aria-hidden="true"
                  className="size-3.5 shrink-0 fill-foreground text-foreground"
                />
                <span className="font-medium text-foreground">{t(locale, "recommendedBadge")}</span>
                {problem.recommendation_reason !== null &&
                problem.recommendation_reason.trim().length > 0 ? (
                  <span className="truncate">· {problem.recommendation_reason}</span>
                ) : null}
              </p>
            ) : null}

            <div className="ml-auto flex shrink-0 items-center gap-0.5 md:opacity-0 md:transition-opacity md:group-hover/prob:opacity-100 md:focus-within:opacity-100">
              <TooltipIconButton
                label={t(locale, "generateVariantProblem")}
                size="icon-sm"
                onClick={() => onSynthesizeVariant(problem)}
                className="text-muted-foreground hover:text-foreground"
              >
                <Shuffle aria-hidden="true" className="size-3.5" />
              </TooltipIconButton>
              {onAskAboutProblem === undefined ? null : (
                <TooltipIconButton
                  label={t(locale, "askInChat")}
                  size="icon-sm"
                  onClick={() => onAskAboutProblem(problem)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MessageSquareQuote aria-hidden="true" className="size-3.5" />
                </TooltipIconButton>
              )}
            </div>
          </div>
        )}

        {embedded ? null : <MathMarkdown markdown={problem.prompt_markdown} />}

        <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-3">
          {hasChoices ? (
            <div className="flex flex-col gap-1.5">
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
                        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm transition-colors",
                        checked ? "border-border bg-muted" : "border-transparent hover:bg-muted/60"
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

          <section
            aria-label={t(locale, "answerPlaceholder")}
            data-testid={`problem-photo-dropzone-${problem.id}`}
            onDragEnter={handlePhotoDragOver}
            onDragOver={handlePhotoDragOver}
            onDragLeave={handlePhotoDragLeave}
            onDrop={handlePhotoDrop}
            className={cn(
              composerOpen
                ? "flex flex-col rounded-lg border transition-colors focus-within:border-ring/50"
                : "flex flex-wrap items-center gap-1.5 rounded-lg transition-colors",
              composerOpen
                ? photoDragActive
                  ? "border-ring bg-accent/40 ring-2 ring-ring/20"
                  : "border-border bg-background"
                : photoDragActive
                  ? "border border-dashed border-ring bg-accent/40 p-2"
                  : ""
            )}
          >
            {composerOpen ? (
              <>
                <Textarea
                  ref={textareaRef}
                  value={answerText}
                  onChange={(event) => setAnswerText(event.target.value)}
                  onPaste={handlePaste}
                  placeholder={t(locale, "answerPlaceholder")}
                  rows={3}
                  disabled={submitting}
                  className="min-h-20 resize-y border-0 bg-transparent font-mono text-base shadow-none focus-visible:ring-0 sm:text-[13px]"
                />

                {photos.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5 px-3 pb-2">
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
                          className="size-7 shrink-0 rounded-full text-muted-foreground hover:bg-background sm:size-5 [&_svg]:size-3"
                        >
                          <X aria-hidden="true" />
                        </TooltipIconButton>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 px-2.5 py-1.5">
                  <label
                    htmlFor={inputId}
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                      submitting ? "pointer-events-none opacity-50" : ""
                    )}
                  >
                    <ImagePlus className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {photoDragActive ? t(locale, "photoDropActive") : t(locale, "uploadPhotos")}
                    </span>
                  </label>

                  <label
                    htmlFor={`${inputId}-camera`}
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:hidden",
                      submitting ? "pointer-events-none opacity-50" : ""
                    )}
                  >
                    <Camera className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t(locale, "takePhoto")}</span>
                  </label>

                  <span className="hidden text-xs text-muted-foreground/70 lg:inline">
                    {t(locale, "photoDropHint")}
                  </span>

                  <div className="ml-auto flex items-center gap-1.5">
                    {!submitting ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setComposerOpen(false)}
                        className="h-8 px-2.5 text-xs text-muted-foreground"
                      >
                        {t(locale, "hideAnswerInput")}
                      </Button>
                    ) : null}
                    <Button type="submit" size="sm" disabled={!canSubmit} className="h-8">
                      {submitting ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Send aria-hidden="true" />
                      )}
                      {submitting
                        ? t(locale, "gradingInProgress")
                        : t(locale, "submitForAiGrading")}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={openComposerAndFocus}
                  className="h-8 gap-1.5 text-xs"
                >
                  <PenLine className="size-3.5" aria-hidden="true" />
                  {t(locale, "writeAnswer")}
                </Button>

                <label
                  htmlFor={inputId}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                    submitting ? "pointer-events-none opacity-50" : ""
                  )}
                >
                  <ImagePlus className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t(locale, "uploadPhotos")}</span>
                </label>

                <label
                  htmlFor={`${inputId}-camera`}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:hidden",
                    submitting ? "pointer-events-none opacity-50" : ""
                  )}
                >
                  <Camera className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{t(locale, "takePhoto")}</span>
                </label>

                {hasChoices && selectedChoice !== null ? (
                  <Button type="submit" size="sm" disabled={!canSubmit} className="ml-auto h-8">
                    {submitting ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Send aria-hidden="true" />
                    )}
                    {submitting ? t(locale, "gradingInProgress") : t(locale, "submitForAiGrading")}
                  </Button>
                ) : null}
              </>
            )}
          </section>

          {error !== null ? (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{t(locale, "submitFailed")}</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </form>

        {attempts.length > 0 ? (
          <section className="flex flex-col border-t border-border/60 pt-3">
            <button
              type="button"
              onClick={() => setAttemptsOpen((open) => !open)}
              aria-expanded={attemptsOpen}
              className="flex cursor-pointer flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ChevronDown
                className={cn("size-3.5 transition-transform", attemptsOpen ? "" : "-rotate-90")}
                aria-hidden="true"
              />
              <span>{t(locale, "pastAttempts")}</span>
              <span className="font-mono tabular-nums">({attempts.length})</span>
              {latestAttempt !== null ? (
                <span className="ml-auto inline-flex items-center gap-1.5 text-foreground">
                  <span
                    aria-hidden="true"
                    className={cn("size-2 rounded-full", VERDICT[latestAttempt.verdict].dotClass)}
                  />
                  <span>{t(locale, VERDICT[latestAttempt.verdict].key)}</span>
                  <span className="font-mono text-muted-foreground tabular-nums">
                    {latestAttempt.score}/{latestAttempt.max_score}
                  </span>
                </span>
              ) : null}
            </button>
            {attemptsOpen ? (
              <div className="mt-2 flex flex-col divide-y divide-border/60">
                {attempts.map((attempt, index) => (
                  <AttemptView
                    key={attempt.id}
                    locale={locale}
                    attempt={attempt}
                    ordinal={attempts.length - index}
                  />
                ))}
              </div>
            ) : null}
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
    <article className="flex min-w-0 flex-col gap-3 py-3.5 first:pt-2 last:pb-0">
      <header className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-muted-foreground">
          {t(locale, "attemptLabel")} #{ordinal}
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span aria-hidden="true" className={cn("size-2 rounded-full", verdict.dotClass)} />
          {t(locale, verdict.key)}
        </span>
        <span className="font-mono text-muted-foreground tabular-nums">
          {attempt.score} / {attempt.max_score}
        </span>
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
            className="rounded-md bg-muted/55 px-3 py-2"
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
    </article>
  );
}
