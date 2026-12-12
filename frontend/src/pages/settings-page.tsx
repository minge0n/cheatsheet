import {
  Check,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  NotebookPen,
  RefreshCw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactElement } from "react";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/select";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { t } from "../lib/i18n";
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
  onRecheckClaude: () => void;
  onSaveApiKey: (apiKey: string) => void;
  onOpenUserMemory: () => void;
  onSettingsSaved: (updated: UserSettings) => void;
};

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
    tutor_model: "default",
  });
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [concurrencyDraft, setConcurrencyDraft] = useState("6");
  const [pagesDraft, setPagesDraft] = useState("8");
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
          setForm(loaded);
          setConcurrencyDraft(String(loaded.extraction_concurrency));
          setPagesDraft(String(loaded.pages_per_chunk));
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
    const payload: UserSettings = {
      ...form,
      extraction_concurrency: Number.isFinite(parsedConcurrency)
        ? Math.min(Math.max(parsedConcurrency, 1), 16)
        : form.extraction_concurrency,
      pages_per_chunk: Number.isFinite(parsedPages)
        ? Math.min(Math.max(parsedPages, 1), 30)
        : form.pages_per_chunk,
    };
    setSaving(true);
    setSavedNotice(false);
    setError(null);
    try {
      const updated = await api.updateSettings(payload);
      setForm(updated);
      setConcurrencyDraft(String(updated.extraction_concurrency));
      setPagesDraft(String(updated.pages_per_chunk));
      onSettingsSaved(updated);
      setSavedNotice(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const isAuthenticated = claudeStatus !== null && claudeStatus.authenticated;

  return (
    <PageShell title={t(locale, "navSettings")} description={t(locale, "settingsSubtitle")}>
      <ErrorNotice message={error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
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
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3.5 text-sm">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{t(locale, "claudeVersionLabel")}</dt>
                  <dd className="font-mono text-xs">
                    {claudeStatus.cli_version !== null
                      ? claudeStatus.cli_version
                      : t(locale, "claudeCliMissing")}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">
                    {t(locale, "claudeAuthMethodLabel")}
                  </dt>
                  <dd className="font-mono text-xs">
                    {claudeStatus.auth_method !== null ? claudeStatus.auth_method : "—"}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{t(locale, "claudeAccountLabel")}</dt>
                  <dd className="truncate font-mono text-xs">
                    {claudeStatus.email !== null ? claudeStatus.email : "—"}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{t(locale, "claudePlanLabel")}</dt>
                  <dd className="font-mono text-xs uppercase">
                    {claudeStatus.subscription_type !== null ? claudeStatus.subscription_type : "—"}
                  </dd>
                </div>
              </dl>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onLoginClick} disabled={claudeBusy}>
                {claudeBusy ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <LogIn aria-hidden="true" />
                )}
                {t(locale, "loginWithClaude")}
              </Button>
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
              {authUrl !== null ? (
                <a
                  href={authUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent-foreground underline underline-offset-4"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  {t(locale, "openAuthUrl")}
                </a>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Label htmlFor={`${formId}-apikey`}>{t(locale, "apiKeyLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id={`${formId}-apikey`}
                  type="password"
                  value={apiKeyInput}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder={t(locale, "apiKeyPlaceholder")}
                  className="min-w-52 flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  size="sm"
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
                  disabled={loading || saving}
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
                  disabled={loading || saving}
                  onChange={(event) => setPagesDraft(event.target.value)}
                />
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-ext-model`}>{t(locale, "extractionModelLabel")}</Label>
                <NativeSelect
                  id={`${formId}-ext-model`}
                  value={form.extraction_model}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      extraction_model: parseModel(event.target.value),
                    }))
                  }
                >
                  <option value="sonnet">{t(locale, "modelSonnet")}</option>
                  <option value="default">{t(locale, "modelDefault")}</option>
                  <option value="opus">{t(locale, "modelOpus")}</option>
                  <option value="haiku">{t(locale, "modelHaiku")}</option>
                </NativeSelect>
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-tutor-model`}>{t(locale, "tutorModelLabel")}</Label>
                <NativeSelect
                  id={`${formId}-tutor-model`}
                  value={form.tutor_model}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      tutor_model: parseModel(event.target.value),
                    }))
                  }
                >
                  <option value="default">{t(locale, "modelDefault")}</option>
                  <option value="opus">{t(locale, "modelOpus")}</option>
                  <option value="sonnet">{t(locale, "modelSonnet")}</option>
                  <option value="haiku">{t(locale, "modelHaiku")}</option>
                </NativeSelect>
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
                <NativeSelect
                  id={`${formId}-uilocale`}
                  value={form.ui_locale}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      ui_locale: parseLocaleChoice(event.target.value),
                    }))
                  }
                >
                  <option value="ko">{t(locale, "languageKo")}</option>
                  <option value="en">{t(locale, "languageEn")}</option>
                </NativeSelect>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-theme`}>{t(locale, "themeLabel")}</Label>
                <NativeSelect
                  id={`${formId}-theme`}
                  value={form.theme}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      theme: parseThemeChoice(event.target.value),
                    }))
                  }
                >
                  <option value="system">{t(locale, "themeSystem")}</option>
                  <option value="light">{t(locale, "themeLight")}</option>
                  <option value="dark">{t(locale, "themeDark")}</option>
                </NativeSelect>
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor={`${formId}-outlang`}>{t(locale, "defaultOutputLangLabel")}</Label>
                <NativeSelect
                  id={`${formId}-outlang`}
                  value={form.default_output_language}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      default_output_language: parseLocaleChoice(event.target.value),
                    }))
                  }
                >
                  <option value="ko">{t(locale, "languageKo")}</option>
                  <option value="en">{t(locale, "languageEn")}</option>
                </NativeSelect>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.default_preserve_english_terms}
                  disabled={loading || saving}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      default_preserve_english_terms: event.target.checked,
                    }))
                  }
                  className="size-4 accent-[var(--ring)]"
                />
                <span>{t(locale, "preserveEnglishTermsLabel")}</span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 sm:col-span-2">
                <Button type="button" variant="outline" size="sm" onClick={onOpenUserMemory}>
                  <NotebookPen aria-hidden="true" />
                  {t(locale, "globalMemory")}
                </Button>

                <div className="flex items-center gap-2">
                  {savedNotice ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      <Check className="size-3.5" aria-hidden="true" />
                      {t(locale, "saved")}
                    </span>
                  ) : null}
                  <Button type="submit" disabled={loading || saving}>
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
