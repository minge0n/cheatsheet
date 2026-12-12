import { ExternalLink, Send } from "lucide-react";
import { type FormEvent, type ReactElement, useId, useState } from "react";
import { t } from "../lib/i18n";
import type { ClaudeSetupStatus, UiLocale } from "../lib/types";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function pendingClaudeAuthUrl(
  status: ClaudeSetupStatus | null,
  authUrl: string | null
): string | null {
  if (authUrl !== null) {
    return authUrl;
  }
  if (status === null || status.pending_auth_url === undefined) {
    return null;
  }

  return status.pending_auth_url;
}

export function isAwaitingClaudeOauthCode(
  status: ClaudeSetupStatus | null,
  authUrl: string | null
): boolean {
  if (status !== null && status.authenticated) {
    return false;
  }

  return (
    pendingClaudeAuthUrl(status, authUrl) !== null ||
    (status !== null && status.awaiting_oauth_code === true)
  );
}

export type ClaudeOauthCodeFormProps = {
  locale: UiLocale;
  authUrl: string | null;
  busy: boolean;
  onSubmitCode: (code: string) => void;
};

export function ClaudeOauthCodeForm({
  locale,
  authUrl,
  busy,
  onSubmitCode,
}: ClaudeOauthCodeFormProps): ReactElement {
  const inputId = useId();
  const [code, setCode] = useState("");
  const trimmed = code.trim();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (trimmed.length === 0) {
      return;
    }
    onSubmitCode(trimmed);
    setCode("");
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      {authUrl !== null ? (
        <a
          href={authUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1 text-sm font-medium text-accent-foreground underline underline-offset-4"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
          {t(locale, "openAuthUrl")}
        </a>
      ) : null}
      <Label htmlFor={inputId}>{t(locale, "oauthCodeLabel")}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={inputId}
          value={code}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setCode(event.target.value)}
          placeholder={t(locale, "oauthCodePlaceholder")}
          className="min-w-0 basis-full font-mono text-base sm:min-w-52 sm:flex-1 sm:basis-auto sm:text-xs"
        />
        <Button type="submit" size="sm" className="h-9" disabled={busy || trimmed.length === 0}>
          <Send aria-hidden="true" />
          {t(locale, "submitOauthCode")}
        </Button>
      </div>
    </form>
  );
}
