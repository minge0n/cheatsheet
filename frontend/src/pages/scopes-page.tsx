import { ArrowRight, GraduationCap, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { type FormEvent, type ReactElement, useEffect, useId, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { formatSectionLabel, SectionDepthTree } from "../components/section-depth-tree";
import { Badge, type BadgeProps } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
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
  onboarding: { key: "statusOnboarding", variant: "accent" },
  generating: { key: "statusGenerating", variant: "warning" },
  ready: { key: "statusReady", variant: "success" },
  failed: { key: "statusFailed", variant: "destructive" },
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
        wizardOpen ? null : (
          <Button onClick={() => setWizardOpen(true)} className="w-full sm:w-auto">
            <Plus aria-hidden="true" />
            {t(locale, "createExamScope")}
          </Button>
        )
      }
    >
      {wizardOpen ? (
        <CreateScopeWizard locale={locale} onCancel={() => setWizardOpen(false)} />
      ) : null}

      <ErrorNotice message={error} />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t(locale, "loading")}
        </p>
      ) : scopes.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <GraduationCap className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "scopesEmpty")}</p>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {scopes.map((scope) => {
            const status = STATUS[scope.generation_status];
            const ready = scope.generation_status === "ready";
            const generating = scope.generation_status === "generating";
            const totalUnits = scope.total_units !== undefined ? scope.total_units : 0;
            const completedUnits = scope.completed_units !== undefined ? scope.completed_units : 0;
            const percent =
              totalUnits > 0 ? Math.min(100, Math.round((completedUnits / totalUnits) * 100)) : 10;

            return (
              <li key={scope.id}>
                <Card className="flex h-full flex-col">
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="line-clamp-2 min-w-0 break-words">
                        {scope.title}
                      </CardTitle>
                      <Badge variant={status.variant} className="shrink-0">
                        {generating ? (
                          <Loader2 className="animate-spin" aria-hidden="true" />
                        ) : null}
                        {t(locale, status.key)}
                      </Badge>
                    </div>
                    {scope.description.length > 0 ? (
                      <CardDescription className="line-clamp-2">
                        {scope.description}
                      </CardDescription>
                    ) : null}
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline">
                        {scope.output_language === "ko"
                          ? t(locale, "languageKo")
                          : t(locale, "languageEn")}
                      </Badge>
                      {scope.preserve_english_terms ? (
                        <Badge variant="outline">{t(locale, "preserveEnglishTermsLabel")}</Badge>
                      ) : null}
                    </div>
                    {generating ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>{t(locale, "generatingUnitsProgress")}</span>
                          {totalUnits > 0 ? (
                            <span className="font-mono tabular-nums">
                              {completedUnits}/{totalUnits}
                            </span>
                          ) : null}
                        </div>
                        <Progress
                          value={percent}
                          aria-label={t(locale, "generatingUnitsProgress")}
                        />
                      </div>
                    ) : null}
                    {scope.generation_error !== undefined && scope.generation_error !== null ? (
                      <p className="line-clamp-2 text-xs text-destructive">
                        {scope.generation_error}
                      </p>
                    ) : null}
                  </CardContent>
                  <CardFooter className="mt-auto flex flex-wrap gap-2">
                    <Button
                      asChild
                      variant={ready || scope.onboarding_completed ? "default" : "outline"}
                      size="sm"
                      className="w-full sm:w-auto"
                    >
                      <Link
                        to={
                          ready || scope.onboarding_completed
                            ? `/scopes/${scope.id}/study`
                            : `/scopes/${scope.id}/onboarding`
                        }
                      >
                        {ready || scope.onboarding_completed
                          ? t(locale, "openStudyWorkspace")
                          : t(locale, "continueOnboarding")}
                        <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                    {ready || scope.generation_status === "failed" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={regeneratingId === scope.id}
                        onClick={() => void handleRegenerate(scope.id)}
                        className="w-full sm:w-auto"
                      >
                        {regeneratingId === scope.id ? (
                          <Loader2 className="animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw aria-hidden="true" />
                        )}
                        {t(locale, "regenerateScope")}
                      </Button>
                    ) : null}
                  </CardFooter>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </PageShell>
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
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle className="min-w-0">{t(locale, "createExamScope")}</CardTitle>
        <Button variant="ghost" size="icon-sm" onClick={onCancel} aria-label={t(locale, "cancel")}>
          <X aria-hidden="true" />
        </Button>
      </CardHeader>
      <CardContent>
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
            <legend className="mb-1 text-sm font-medium">
              {t(locale, "selectSectionsPrompt")}
            </legend>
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
                        entry === undefined ? "border-border" : "border-ring bg-accent/30"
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

          <Separator />

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
      </CardContent>
    </Card>
  );
}
