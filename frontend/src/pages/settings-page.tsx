import {
  Check,
  Cpu,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  NotebookPen,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { type FormEvent, type ReactElement, useEffect, useId, useState } from "react";
import {
  ClaudeOauthCodeForm,
  isAwaitingClaudeOauthCode,
  pendingClaudeAuthUrl,
} from "../components/claude-oauth-code-form";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Separator } from "../components/ui/separator";
import { Switch } from "../components/ui/switch";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { type TranslationKey, t } from "../lib/i18n";
import type {
  ClaudeSetupStatus,
  ModelChoice,
  ThemePreference,
  UiLocale,
  UserSettings,
} from "../lib/types";

export type SettingsPageProps = {
  locale: UiLocale;
  theme: ThemePreference;
  claudeStatus: ClaudeSetupStatus | null;
  authUrl: string | null;
  claudeBusy: boolean;
  onLoginClick: () => void;
  onSubmitOauthCode: (code: string) => void;
  onLogoutClaude: () => void;
  onRecheckClaude: () => void;
  onSaveApiKey: (apiKey: string) => void;
  onOpenUserMemory: () => void;
  onSettingsSaved: (updated: UserSettings) => void;
};

const MODEL_LABELS: Record<ModelChoice, TranslationKey> = {
  default: "modelDefault",
  sonnet: "modelSonnet",
  opus: "modelOpus",
  haiku: "modelHaiku",
};

const MAIN_MODEL_ORDER: Array<ModelChoice> = ["opus", "sonnet", "default", "haiku"];

const SUBAGENT_MODEL_ORDER: Array<ModelChoice> = ["sonnet", "opus", "haiku", "default"];

function parseModel(value: string): ModelChoice {
  if (value === "sonnet" || value === "opus" || value === "haiku") {
    return value;
  }

  return "default";
}

function parseLocaleChoice(value: string): UiLocale {
  return value === "en" ? "en" : "ko";
}

function parseThemeChoice(value: string): ThemePreference {
  if (value === "light" || value === "dark") {
    return value;
  }

  return "system";
}

export function SettingsPage({
  locale,
  theme,
  claudeStatus,
  authUrl,
  claudeBusy,
  onLoginClick,
  onSubmitOauthCode,
  onLogoutClaude,
  onRecheckClaude,
  onSaveApiKey,
  onOpenUserMemory,
  onSettingsSaved,
}: SettingsPageProps): ReactElement {
  const formId = useId();
  const [form, setForm] = useState<UserSettings>({
    ui_locale: locale,
    theme,
    default_output_language: locale,
    default_preserve_english_terms: true,
    extraction_concurrency: 6,
    pages_per_chunk: 8,
    extraction_model: "sonnet",
    tutor_model: "opus",
    main_model: "opus",
    subagent_model: "sonnet",
    context_window_tokens: 800000,
  });
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [concurrencyDraft, setConcurrencyDraft] = useState("6");
  const [pagesDraft, setPagesDraft] = useState("8");
  const [contextWindowDraft, setContextWindowDraft] = useState("800000");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getSettings()
      .then((loaded) => {
        if (!cancelled) {
          const resolvedMainModel =
            loaded.main_model === undefined ? loaded.tutor_model : loaded.main_model;
          const resolvedSubagentModel =
            loaded.subagent_model === undefined ? loaded.extraction_model : loaded.subagent_model;
          const resolvedContextTokens =
            loaded.context_window_tokens === undefined ? 800000 : loaded.context_window_tokens;
          setForm({
            ...loaded,
            main_model: resolvedMainModel,
            subagent_model: resolvedSubagentModel,
            context_window_tokens: resolvedContextTokens,
          });
          setConcurrencyDraft(String(loaded.extraction_concurrency));
          setPagesDraft(String(loaded.pages_per_chunk));
          setContextWindowDraft(String(resolvedContextTokens));
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const parsedConcurrency = Number.parseInt(concurrencyDraft, 10);
    const parsedPages = Number.parseInt(pagesDraft, 10);
    const parsedContextTokens = Number.parseInt(contextWindowDraft, 10);
    const fallbackContextTokens =
      form.context_window_tokens === undefined ? 800000 : form.context_window_tokens;
    const selectedMainModel = form.main_model === undefined ? form.tutor_model : form.main_model;
    const selectedSubagentModel =
      form.subagent_model === undefined ? form.extraction_model : form.subagent_model;
    const payload: UserSettings = {
      ...form,
      extraction_concurrency: Number.isFinite(parsedConcurrency)
        ? Math.min(Math.max(parsedConcurrency, 1), 16)
        : form.extraction_concurrency,
      pages_per_chunk: Number.isFinite(parsedPages)
        ? Math.min(Math.max(parsedPages, 1), 30)
        : form.pages_per_chunk,
      main_model: selectedMainModel,
      subagent_model: selectedSubagentModel,
      tutor_model: selectedMainModel,
      extraction_model: selectedSubagentModel,
      context_window_tokens: Number.isFinite(parsedContextTokens)
        ? Math.min(Math.max(parsedContextTokens, 100000), 1000000)
        : fallbackContextTokens,
    };
    setSaving(true);
    setSavedNotice(false);
    setError(null);
    try {
      const updated = await api.updateSettings(payload);
      const updatedContextTokens =
        updated.context_window_tokens === undefined
          ? payload.context_window_tokens
          : updated.context_window_tokens;
      setForm(updated);
      setConcurrencyDraft(String(updated.extraction_concurrency));
      setPagesDraft(String(updated.pages_per_chunk));
      setContextWindowDraft(
        String(updatedContextTokens === undefined ? 800000 : updatedContextTokens)
      );
      onSettingsSaved(updated);
      setSavedNotice(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const isAuthenticated = claudeStatus !== null && claudeStatus.authenticated;
  const awaitingCode = isAwaitingClaudeOauthCode(claudeStatus, authUrl);
  const configDir =
    claudeStatus === null || claudeStatus.claude_config_dir === undefined
      ? null
      : claudeStatus.claude_config_dir;
  const formDisabled = loading || saving;

  return (
    <PageShell title={t(locale, "navSettings")} description={t(locale, "settingsSubtitle")}>
      <ErrorNotice message={error} />

      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex min-w-0 items-center gap-2">
                <KeyRound className="size-4 text-accent-foreground" aria-hidden="true" />
                {t(locale, "claudeSectionTitle")}
              </CardTitle>
              {claudeStatus !== null ? (
                <Badge variant={isAuthenticated ? "success" : "warning"}>
                  {isAuthenticated ? t(locale, "claudeConnected") : t(locale, "claudeSetupNeeded")}
                </Badge>
              ) : null}
            </div>
            <CardDescription>{t(locale, "claudeSetupHint")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {claudeStatus !== null ? (
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm sm:p-3.5">
                <StatusField label={t(locale, "claudeVersionLabel")}>
                  {claudeStatus.cli_version !== null
                    ? claudeStatus.cli_version
                    : t(locale, "claudeCliMissing")}
                </StatusField>
                <StatusField label={t(locale, "claudeAuthMethodLabel")}>
                  {claudeStatus.auth_method !== null ? claudeStatus.auth_method : "—"}
                </StatusField>
                <StatusField label={t(locale, "claudeAccountLabel")} className="truncate">
                  {claudeStatus.email !== null ? claudeStatus.email : "—"}
                </StatusField>
                <StatusField label={t(locale, "claudePlanLabel")} className="uppercase">
                  {claudeStatus.subscription_type !== null ? claudeStatus.subscription_type : "—"}
                </StatusField>
                {configDir !== null ? (
                  <StatusField label={t(locale, "claudeConfigDirLabel")} wide className="break-all">
                    {configDir}
                  </StatusField>
                ) : null}
              </dl>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              {isAuthenticated ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onLogoutClaude}
                  disabled={claudeBusy}
                >
                  <LogOut aria-hidden="true" />
                  {t(locale, "logoutClaude")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onLoginClick}
                  disabled={claudeBusy}
                >
                  {claudeBusy ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <LogIn aria-hidden="true" />
                  )}
                  {t(locale, "loginWithClaude")}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onRecheckClaude}
                disabled={claudeBusy}
              >
                <RefreshCw aria-hidden="true" />
                {t(locale, "recheckConnection")}
              </Button>
            </div>

            {awaitingCode ? (
              <>
                <Separator />
                <ClaudeOauthCodeForm
                  locale={locale}
                  authUrl={pendingClaudeAuthUrl(claudeStatus, authUrl)}
                  busy={claudeBusy}
                  onSubmitCode={onSubmitOauthCode}
                />
              </>
            ) : null}

            <Separator />

            <div className="flex flex-col gap-2">
              <Label htmlFor={`${formId}-apikey`}>{t(locale, "apiKeyLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id={`${formId}-apikey`}
                  type="password"
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder={t(locale, "apiKeyPlaceholder")}
                  className="min-w-0 basis-full font-mono text-base sm:min-w-52 sm:flex-1 sm:basis-auto sm:text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-10 flex-1 sm:h-9 sm:flex-none"
                  disabled={claudeBusy || apiKeyInput.trim().length === 0}
                  onClick={() => {
                    onSaveApiKey(apiKeyInput.trim());
                    setApiKeyInput("");
                  }}
                >
                  {t(locale, "saveApiKey")}
                </Button>
                {claudeStatus !== null && claudeStatus.api_key_configured ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-10 flex-1 sm:h-9 sm:flex-none"
                    disabled={claudeBusy}
                    onClick={() => onSaveApiKey("")}
                  >
                    {t(locale, "clearApiKey")}
                  </Button>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>

        <form onSubmit={(event) => void handleSaveSettings(event)} className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="size-4 text-accent-foreground" aria-hidden="true" />
                {t(locale, "extractionSectionTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-concurrency`}>{t(locale, "concurrencyLabel")}</Label>
                <Input
                  id={`${formId}-concurrency`}
                  type="number"
                  min={1}
                  max={16}
                  value={concurrencyDraft}
                  disabled={formDisabled}
                  onChange={(event) => setConcurrencyDraft(event.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-pages`}>{t(locale, "pagesPerChunkLabel")}</Label>
                <Input
                  id={`${formId}-pages`}
                  type="number"
                  min={1}
                  max={30}
                  value={pagesDraft}
                  disabled={formDisabled}
                  onChange={(event) => setPagesDraft(event.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-ctx-window`}>{t(locale, "contextWindowLabel")}</Label>
                <Input
                  id={`${formId}-ctx-window`}
                  type="number"
                  min={100000}
                  max={1000000}
                  step={50000}
                  value={contextWindowDraft}
                  disabled={formDisabled}
                  onChange={(event) => setContextWindowDraft(event.target.value)}
                />
              </div>

              <Separator className="sm:col-span-2" />

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-main-model`}>{t(locale, "mainModelLabel")}</Label>
                <Select
                  value={form.main_model === undefined ? form.tutor_model : form.main_model}
                  disabled={formDisabled}
                  onValueChange={(value) => {
                    const parsed = parseModel(value);
                    setForm((prev) => ({
                      ...prev,
                      main_model: parsed,
                      tutor_model: parsed,
                    }));
                  }}
                >
                  <SelectTrigger id={`${formId}-main-model`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MAIN_MODEL_ORDER.map((model) => (
                      <SelectItem key={model} value={model}>
                        {t(locale, MODEL_LABELS[model])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-subagent-model`}>
                  {t(locale, "subagentModelLabel")}
                </Label>
                <Select
                  value={
                    form.subagent_model === undefined ? form.extraction_model : form.subagent_model
                  }
                  disabled={formDisabled}
                  onValueChange={(value) => {
                    const parsed = parseModel(value);
                    setForm((prev) => ({
                      ...prev,
                      subagent_model: parsed,
                      extraction_model: parsed,
                    }));
                  }}
                >
                  <SelectTrigger id={`${formId}-subagent-model`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUBAGENT_MODEL_ORDER.map((model) => (
                      <SelectItem key={model} value={model}>
                        {t(locale, MODEL_LABELS[model])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal className="size-4 text-accent-foreground" aria-hidden="true" />
                {t(locale, "defaultsSectionTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-uilocale`}>{t(locale, "localeLabel")}</Label>
                <Select
                  value={form.ui_locale}
                  disabled={formDisabled}
                  onValueChange={(value) =>
                    setForm((prev) => ({ ...prev, ui_locale: parseLocaleChoice(value) }))
                  }
                >
                  <SelectTrigger id={`${formId}-uilocale`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ko">{t(locale, "languageKo")}</SelectItem>
                    <SelectItem value="en">{t(locale, "languageEn")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-theme`}>{t(locale, "themeLabel")}</Label>
                <Select
                  value={form.theme}
                  disabled={formDisabled}
                  onValueChange={(value) =>
                    setForm((prev) => ({ ...prev, theme: parseThemeChoice(value) }))
                  }
                >
                  <SelectTrigger id={`${formId}-theme`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="system">{t(locale, "themeSystem")}</SelectItem>
                    <SelectItem value="light">{t(locale, "themeLight")}</SelectItem>
                    <SelectItem value="dark">{t(locale, "themeDark")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Separator className="sm:col-span-2" />

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-outlang`}>{t(locale, "defaultOutputLangLabel")}</Label>
                <Select
                  value={form.default_output_language}
                  disabled={formDisabled}
                  onValueChange={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      default_output_language: parseLocaleChoice(value),
                    }))
                  }
                >
                  <SelectTrigger id={`${formId}-outlang`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ko">{t(locale, "languageKo")}</SelectItem>
                    <SelectItem value="en">{t(locale, "languageEn")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-3 sm:col-span-2">
                <Label
                  htmlFor={`${formId}-preserve`}
                  className="cursor-pointer leading-snug font-normal"
                >
                  {t(locale, "preserveEnglishTermsLabel")}
                </Label>
                <Switch
                  id={`${formId}-preserve`}
                  checked={form.default_preserve_english_terms}
                  disabled={formDisabled}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, default_preserve_english_terms: checked }))
                  }
                />
              </div>

              <Separator className="sm:col-span-2" />

              <div className="flex flex-col-reverse gap-3 sm:col-span-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenUserMemory}
                  className="h-10 sm:h-8"
                >
                  <NotebookPen aria-hidden="true" />
                  {t(locale, "globalMemory")}
                </Button>

                <div className="flex items-center justify-end gap-2 max-sm:[&>button]:h-11 max-sm:[&>button]:flex-1">
                  {savedNotice ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      <Check className="size-3.5" aria-hidden="true" />
                      {t(locale, "saved")}
                    </span>
                  ) : null}
                  <Button type="submit" disabled={formDisabled}>
                    {saving ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Save aria-hidden="true" />
                    )}
                    {t(locale, "saveSettings")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </form>
      </div>
    </PageShell>
  );
}

function StatusField({
  label,
  wide = false,
  className,
  children,
}: {
  label: string;
  wide?: boolean;
  className?: string;
  children: string;
}): ReactElement {
  return (
    <div
      className={
        wide ? "col-span-2 flex min-w-0 flex-col gap-0.5" : "flex min-w-0 flex-col gap-0.5"
      }
    >
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={className === undefined ? "font-mono text-xs" : `font-mono text-xs ${className}`}
      >
        {children}
      </dd>
    </div>
  );
}
