import { ArrowRight, GraduationCap, Loader2, Plus, RefreshCw } from "lucide-react";
import { type FormEvent, type ReactElement, useEffect, useId, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { formatSectionLabel, SectionDepthTree } from "../components/section-depth-tree";
import { Badge, type BadgeProps } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Dialog } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Progress } from "../components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { type TranslationKey, t } from "../lib/i18n";
import {
  createSectionHierarchy,
  type SectionHierarchy,
  sectionCheckState,
  selectedSourceSectionIds,
  toggleSectionSelection,
} from "../lib/section-tree";
import type { ExamScopeRecord, ExamScopeSourceInput, TextbookRecord, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";

const STATUS: Record<
  ExamScopeRecord["generation_status"],
  { key: TranslationKey; variant: NonNullable<BadgeProps["variant"]> }
> = {
  draft: { key: "statusDraft", variant: "secondary" },
  onboarding: { key: "statusOnboarding", variant: "outline" },
  generating: { key: "statusGenerating", variant: "warning" },
  ready: { key: "statusReady", variant: "success" },
  failed: { key: "statusFailed", variant: "destructive" },
};

const STATUS_GLYPH: Record<ExamScopeRecord["generation_status"], string> = {
  draft: "bg-foreground/20",
  onboarding:
    "bg-[linear-gradient(90deg,var(--foreground)_50%,transparent_50%)] ring-1 ring-foreground ring-inset",
  generating: "bg-foreground/45",
  ready: "bg-foreground",
  failed: "ring-1 ring-foreground ring-inset",
};

export function ScopesPage({ locale }: { locale: UiLocale }): ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const [scopes, setScopes] = useState<Array<ExamScopeRecord>>([]);
  const [loading, setLoading] = useState(true);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(() => searchParams.get("new") === "1");

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setWizardOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  async function handleRegenerate(scopeId: string): Promise<void> {
    setRegeneratingId(scopeId);
    setError(null);
    try {
      const updated = await api.generateScopeMaterials(scopeId);
      setScopes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRegeneratingId(null);
    }
  }

  useEffect(() => {
    api
      .listExamScopes()
      .then(setScopes)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  const hasGeneratingScope = scopes.some((s) => s.generation_status === "generating");

  useEffect(() => {
    if (!hasGeneratingScope) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      api
        .listExamScopes()
        .then((latest) => {
          if (!cancelled) {
            setScopes(latest);
          }
        })
        .catch(() => undefined);
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasGeneratingScope]);

  return (
    <PageShell
      title={t(locale, "navExamScopes")}
      actions={
        <Button onClick={() => setWizardOpen(true)} className="w-full sm:w-auto">
          <Plus aria-hidden="true" />
          {t(locale, "createExamScope")}
        </Button>
      }
    >
      <ErrorNotice message={error} />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t(locale, "loading")}
        </p>
      ) : scopes.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
          <GraduationCap className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "scopesEmpty")}</p>
        </div>
      ) : (
        <ul
          data-testid="scope-list"
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
        >
          {scopes.map((scope) => (
            <ScopeRow
              key={scope.id}
              locale={locale}
              scope={scope}
              regenerating={regeneratingId === scope.id}
              onRegenerate={() => void handleRegenerate(scope.id)}
            />
          ))}
        </ul>
      )}

      <Dialog
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        title={t(locale, "createExamScope")}
        description={t(locale, "createScopeDescription")}
        closeLabel={t(locale, "close")}
        className="max-w-2xl"
      >
        <CreateScopeWizard locale={locale} onCancel={() => setWizardOpen(false)} />
      </Dialog>
    </PageShell>
  );
}

function ScopeRow({
  locale,
  scope,
  regenerating,
  onRegenerate,
}: {
  locale: UiLocale;
  scope: ExamScopeRecord;
  regenerating: boolean;
  onRegenerate: () => void;
}): ReactElement {
  const status = STATUS[scope.generation_status];
  const ready = scope.generation_status === "ready";
  const generating = scope.generation_status === "generating";
  const studyReady = ready || scope.onboarding_completed;
  const destination = studyReady ? `/scopes/${scope.id}/study` : `/scopes/${scope.id}/onboarding`;
  const totalUnits = scope.total_units !== undefined ? scope.total_units : 0;
  const completedUnits = scope.completed_units !== undefined ? scope.completed_units : 0;
  const percent =
    totalUnits > 0 ? Math.min(100, Math.round((completedUnits / totalUnits) * 100)) : 10;
  const meta = [
    scope.output_language === "ko" ? t(locale, "languageKo") : t(locale, "languageEn"),
    scope.preserve_english_terms ? t(locale, "preserveEnglishTermsLabel") : null,
    totalUnits > 0 ? `${totalUnits} ${t(locale, "unitsCountSuffix")}` : null,
  ].filter((item): item is string => item !== null);

  return (
    <li className="group relative flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-5 sm:px-5">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-1.5 flex size-2.5 shrink-0 items-center justify-center">
          {generating ? (
            <Loader2 className="size-3 animate-spin text-foreground" aria-hidden="true" />
          ) : (
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-full", STATUS_GLYPH[scope.generation_status])}
            />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <Link
              to={destination}
              className="min-w-0 truncate text-[15px] font-medium tracking-tight text-foreground underline-offset-4 outline-none hover:underline focus-visible:underline"
            >
              {scope.title}
            </Link>
            <Badge variant={status.variant}>{t(locale, status.key)}</Badge>
          </div>
          {scope.description.length > 0 ? (
            <p className="line-clamp-1 text-sm text-muted-foreground">{scope.description}</p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {meta.map((item, index) => (
              <span key={item} className="inline-flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                {item}
              </span>
            ))}
          </p>
          {generating ? (
            <div className="mt-1.5 flex max-w-md flex-col gap-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{t(locale, "generatingUnitsProgress")}</span>
                {totalUnits > 0 ? (
                  <span className="font-mono tabular-nums">
                    {completedUnits}/{totalUnits}
                  </span>
                ) : null}
              </div>
              <Progress value={percent} aria-label={t(locale, "generatingUnitsProgress")} />
            </div>
          ) : null}
          {scope.generation_error !== undefined && scope.generation_error !== null ? (
            <p className="line-clamp-2 text-xs font-medium text-foreground">
              {scope.generation_error}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pl-5.5 sm:pl-0">
        {ready || scope.generation_status === "failed" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={regenerating}
            onClick={onRegenerate}
            className="text-muted-foreground hover:text-foreground"
          >
            {regenerating ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
            {t(locale, "regenerateScope")}
          </Button>
        ) : null}
        <Button asChild variant={studyReady ? "default" : "outline"} size="sm">
          <Link to={destination}>
            {studyReady ? t(locale, "openStudyWorkspace") : t(locale, "continueOnboarding")}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  );
}

type SelectionState = Record<
  string,
  { hierarchy: SectionHierarchy | null; picked: ReadonlySet<string> }
>;

function CreateScopeWizard({
  locale,
  onCancel,
}: {
  locale: UiLocale;
  onCancel: () => void;
}): ReactElement {
  const formId = useId();
  const navigate = useNavigate();
  const [textbooks, setTextbooks] = useState<Array<TextbookRecord>>([]);
  const [selected, setSelected] = useState<SelectionState>({});
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [outputLanguage, setOutputLanguage] = useState<UiLocale>(locale);
  const [preserveTerms, setPreserveTerms] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listTextbooks()
      .then((list) => setTextbooks(list.filter((tb) => tb.extraction_status === "completed")))
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  async function toggleTextbook(id: string, checked: boolean): Promise<void> {
    if (!checked) {
      setSelected((prev) => {
        const next = { ...prev };
        delete next[id];

        return next;
      });

      return;
    }
    setSelected((prev) => ({ ...prev, [id]: { hierarchy: null, picked: new Set() } }));
    try {
      const detail = await api.getTextbookDetail(id);
      const hierarchy = createSectionHierarchy(detail.sections);
      setSelected((prev) => {
        const current = prev[id];
        if (current === undefined) {
          return prev;
        }

        return { ...prev, [id]: { ...current, hierarchy } };
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggleSection(textbookId: string, sectionId: string, checked: boolean): void {
    setSelected((prev) => {
      const current = prev[textbookId];
      if (current === undefined || current.hierarchy === null) {
        return prev;
      }
      const picked = toggleSectionSelection(current.hierarchy, current.picked, sectionId, checked);

      return { ...prev, [textbookId]: { ...current, picked } };
    });
  }

  const selectedIds = Object.keys(selected);
  const canSubmit = title.trim().length > 0 && selectedIds.length > 0 && !submitting;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    const sources: Array<ExamScopeSourceInput> = [];
    for (const textbookId of selectedIds) {
      const entry = selected[textbookId];
      if (entry === undefined) {
        continue;
      }
      const sectionIds =
        entry.hierarchy === null ? [] : selectedSourceSectionIds(entry.hierarchy, entry.picked);
      if (sectionIds.length === 0) {
        sources.push({
          textbook_id: textbookId,
          section_id: null,
          start_page: null,
          end_page: null,
          note: "",
        });
        continue;
      }
      for (const sectionId of sectionIds) {
        sources.push({
          textbook_id: textbookId,
          section_id: sectionId,
          start_page: null,
          end_page: null,
          note: "",
        });
      }
    }
    setSubmitting(true);
    setError(null);
    try {
      const scope = await api.createExamScope({
        title: title.trim(),
        description: description.trim(),
        output_language: outputLanguage,
        preserve_english_terms: preserveTerms,
        sources,
      });
      navigate(`/scopes/${scope.id}/onboarding`);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${formId}-title`}>{t(locale, "scopeTitlePlaceholder")}</Label>
          <Input
            id={`${formId}-title`}
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t(locale, "scopeTitlePlaceholder")}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${formId}-desc`}>{t(locale, "scopeDescriptionPlaceholder")}</Label>
          <Textarea
            id={`${formId}-desc`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t(locale, "scopeDescriptionPlaceholder")}
            rows={1}
            className="min-h-9"
          />
        </div>
      </div>

      <div className="grid items-end gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${formId}-lang`}>{t(locale, "outputLanguageLabel")}</Label>
          <Select
            value={outputLanguage}
            onValueChange={(value) => setOutputLanguage(value === "en" ? "en" : "ko")}
          >
            <SelectTrigger id={`${formId}-lang`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ko">{t(locale, "languageKo")}</SelectItem>
              <SelectItem value="en">{t(locale, "languageEn")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-h-10 items-center justify-between gap-3 rounded-md border border-border px-3 py-2 sm:min-h-9 sm:py-1.5">
          <Label
            htmlFor={`${formId}-preserve`}
            className="min-w-0 cursor-pointer leading-snug font-normal"
          >
            {t(locale, "preserveEnglishTermsLabel")}
          </Label>
          <Switch
            id={`${formId}-preserve`}
            checked={preserveTerms}
            onCheckedChange={setPreserveTerms}
          />
        </div>
      </div>

      <Separator />

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">{t(locale, "selectSectionsPrompt")}</legend>
        <p className="text-xs text-muted-foreground">{t(locale, "wholeTextbook")}</p>
        {textbooks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {t(locale, "noCompletedTextbooks")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {textbooks.map((textbook) => {
              const entry = selected[textbook.id];
              const textbookCheckboxId = `${formId}-tb-${textbook.id}`;
              const hierarchy = entry === undefined ? null : entry.hierarchy;

              return (
                <li
                  key={textbook.id}
                  className={cn(
                    "rounded-lg border px-4 py-3 transition-colors",
                    entry === undefined ? "border-border" : "border-foreground/60 bg-muted/50"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={textbookCheckboxId}
                      checked={entry !== undefined}
                      onCheckedChange={(checked) =>
                        void toggleTextbook(textbook.id, checked === true)
                      }
                    />
                    <Label htmlFor={textbookCheckboxId} className="cursor-pointer leading-snug">
                      {textbook.title}
                    </Label>
                  </div>
                  {entry !== undefined && hierarchy === null ? (
                    <p className="mt-2 flex items-center gap-2 pl-6 text-xs text-muted-foreground">
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      {t(locale, "loading")}
                    </p>
                  ) : null}
                  {entry !== undefined && hierarchy !== null && hierarchy.byId.size > 0 ? (
                    <>
                      <Separator className="my-2.5" />
                      <SectionDepthTree
                        locale={locale}
                        hierarchy={hierarchy}
                        viewportClassName="max-h-80"
                        renderNode={(node) => {
                          const sectionCheckboxId = `${textbookCheckboxId}-${node.section.id}`;

                          return (
                            <div className="flex min-w-0 items-start gap-2">
                              <Checkbox
                                id={sectionCheckboxId}
                                checked={sectionCheckState(
                                  hierarchy,
                                  entry.picked,
                                  node.section.id
                                )}
                                onCheckedChange={(checked) =>
                                  toggleSection(textbook.id, node.section.id, checked === true)
                                }
                                className="mt-0.5"
                              />
                              <Label
                                htmlFor={sectionCheckboxId}
                                className={cn(
                                  "min-w-0 cursor-pointer leading-snug break-words",
                                  node.level === 1 ? "font-medium" : "font-normal"
                                )}
                              >
                                {formatSectionLabel(node.section)}
                              </Label>
                            </div>
                          );
                        }}
                      />
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <ErrorNotice message={error} />

      <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-col-reverse gap-2 border-t border-border bg-popover px-4 py-3 sm:-mx-5 sm:flex-row sm:justify-end sm:px-5">
        <Button variant="outline" onClick={onCancel}>
          {t(locale, "cancel")}
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {submitting ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <ArrowRight aria-hidden="true" />
          )}
          {t(locale, "startOnboardingChat")}
        </Button>
      </div>
    </form>
  );
}
