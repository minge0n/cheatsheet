import { CheckCircle2, ExternalLink, KeyRound, LogIn, RefreshCw, TriangleAlert } from "lucide-react";
import { useState, type FormEvent, type ReactElement } from "react";
import { t } from "../lib/i18n";
import type { ClaudeSetupStatus, UiLocale } from "../lib/types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/input";

export type ClaudeSetupBannerProps = {
  locale: UiLocale;
  status: ClaudeSetupStatus;
  authUrl: string | null;
  busy: boolean;
  onLoginClick: () => void;
  onRecheck: () => void;
  onSaveApiKey: (apiKey: string) => void;
};

export function ClaudeSetupBanner({
  locale,
  status,
  authUrl,
  busy,
  onLoginClick,
  onRecheck,
  onSaveApiKey,
}: ClaudeSetupBannerProps): ReactElement {
  const [apiKey, setApiKey] = useState("");

  if (status.authenticated) {
    const detail = status.email !== null ? status.email : status.auth_method;

    return (
      <Badge variant="success" className="h-7 px-2.5" title={detail === null ? undefined : detail}>
        <CheckCircle2 aria-hidden="true" />
        {t(locale, "claudeConnected")}
      </Badge>
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = apiKey.trim();
    if (trimmed.length === 0) {
      return;
    }
    onSaveApiKey(trimmed);
    setApiKey("");
  }

  const guidance = status.cli_installed
    ? status.setup_guidance !== null
      ? status.setup_guidance
      : t(locale, "claudeSetupHint")
    : t(locale, "claudeCliMissing");

  return (
    <Card className="flex flex-col gap-4 border-amber-500/30 bg-amber-50/60 p-4 lg:flex-row lg:items-center dark:border-amber-400/20 dark:bg-amber-950/20">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
          <TriangleAlert className="size-4" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm font-semibold">
            {t(locale, "claudeSetupNeeded")}
            {status.cli_version !== null ? (
              <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">
                CLI {status.cli_version}
              </span>
            ) : null}
          </p>
          <p className="text-sm text-pretty text-muted-foreground">{guidance}</p>
          {authUrl !== null ? (
            <a
              href={authUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex w-fit items-center gap-1 text-sm font-medium text-accent-foreground underline-offset-4 hover:underline"
            >
              <ExternalLink className="size-3.5" aria-hidden="true" />
              {t(locale, "openAuthUrl")}
            </a>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onLoginClick} disabled={busy || !status.cli_installed}>
          <LogIn aria-hidden="true" />
          {t(locale, "loginWithClaude")}
        </Button>
        <Button variant="outline" onClick={onRecheck} disabled={busy}>
          <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />
          {t(locale, "recheckConnection")}
        </Button>
      </div>
      <form onSubmit={handleSubmit} className="flex w-full items-center gap-2 lg:w-auto">
        <div className="relative w-full lg:w-72">
          <KeyRound
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={t(locale, "apiKeyLabel")}
            placeholder={t(locale, "apiKeyPlaceholder")}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            className="pl-8 font-mono text-xs"
          />
        </div>
        <Button type="submit" variant="secondary" disabled={busy || apiKey.trim().length === 0}>
          {t(locale, "saveApiKey")}
        </Button>
      </form>
    </Card>
  );
}
