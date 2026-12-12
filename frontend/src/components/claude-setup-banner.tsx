import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LogIn,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { type FormEvent, type ReactElement, useState } from "react";
import { t } from "../lib/i18n";
import type { ClaudeSetupStatus, UiLocale } from "../lib/types";
import {
  ClaudeOauthCodeForm,
  isAwaitingClaudeOauthCode,
  pendingClaudeAuthUrl,
} from "./claude-oauth-code-form";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Separator } from "./ui/separator";

export type ClaudeSetupBannerProps = {
  locale: UiLocale;
  status: ClaudeSetupStatus;
  authUrl: string | null;
  busy: boolean;
  onLoginClick: () => void;
  onRecheck: () => void;
  onSaveApiKey: (apiKey: string) => void;
  onSubmitOauthCode?: (code: string) => void;
};

export function ClaudeSetupBanner({
  locale,
  status,
  authUrl,
  busy,
  onLoginClick,
  onRecheck,
  onSaveApiKey,
  onSubmitOauthCode,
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
  const pendingUrl = pendingClaudeAuthUrl(status, authUrl);
  const awaitingCode =
    onSubmitOauthCode !== undefined && isAwaitingClaudeOauthCode(status, authUrl);

  return (
    <Alert variant="warning" role="region" aria-label={t(locale, "claudeSetupNeeded")}>
      <TriangleAlert aria-hidden="true" />
      <AlertTitle className="flex flex-wrap items-baseline gap-2">
        {t(locale, "claudeSetupNeeded")}
        {status.cli_version !== null ? (
          <span className="font-mono text-xs font-normal text-muted-foreground">
            CLI {status.cli_version}
          </span>
        ) : null}
      </AlertTitle>
      <AlertDescription className="gap-3 text-foreground">
        <p className="text-muted-foreground">{guidance}</p>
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
        {awaitingCode ? (
          <div className="flex w-full max-w-xl flex-col gap-3">
            <Separator className="bg-amber-500/20" />
            <ClaudeOauthCodeForm
              locale={locale}
              authUrl={pendingUrl}
              busy={busy}
              onSubmitCode={onSubmitOauthCode}
            />
          </div>
        ) : pendingUrl !== null ? (
          <a
            href={pendingUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-fit items-center gap-1 text-sm font-medium text-accent-foreground underline-offset-4 hover:underline"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {t(locale, "openAuthUrl")}
          </a>
        ) : null}
        <Separator className="max-w-xl bg-amber-500/20" />
        <form onSubmit={handleSubmit} className="flex w-full max-w-xl items-center gap-2">
          <div className="relative w-full">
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
              className="pl-8 font-mono text-base sm:text-xs"
            />
          </div>
          <Button type="submit" variant="secondary" disabled={busy || apiKey.trim().length === 0}>
            {t(locale, "saveApiKey")}
          </Button>
        </form>
      </AlertDescription>
    </Alert>
  );
}
