import { ArrowLeft, Bot, Info, Loader2, Send, Sparkles } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MathMarkdown } from "../components/math-markdown";
import { ErrorNotice } from "../components/page-shell";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { ScrollArea } from "../components/ui/scroll-area";
import { Separator } from "../components/ui/separator";
import { Textarea } from "../components/ui/textarea";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { t, toolStatusLabel } from "../lib/i18n";
import type { ChatMessageRecord, ExamScopeRecord, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";

export function OnboardingPage({ locale }: { locale: UiLocale }): ReactElement {
  const params = useParams();
  const scopeId = params.scopeId === undefined ? "" : params.scopeId;
  const navigate = useNavigate();
  const [scope, setScope] = useState<ExamScopeRecord | null>(null);
  const [messages, setMessages] = useState<Array<ChatMessageRecord>>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [triggeringGenerate, setTriggeringGenerate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamingReply, setStreamingReply] = useState<string | null>(null);
  const [streamingTool, setStreamingTool] = useState<string | null>(null);
  const startedRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const applyUpdatedScope = useCallback(
    (nextScope: ExamScopeRecord): void => {
      setScope(nextScope);
      if (nextScope.generation_status === "ready") {
        navigate(`/scopes/${scopeId}/study`, { replace: true });

        return;
      }
      if (nextScope.generation_status === "failed") {
        const reason =
          nextScope.generation_error !== undefined && nextScope.generation_error !== null
            ? nextScope.generation_error
            : t(locale, "generationFailed");
        setError(reason);
      }
    },
    [scopeId, navigate, locale]
  );

  const streamTurn = useCallback(
    async (message: string | null): Promise<void> => {
      setStreamingReply("");
      setStreamingTool(null);
      try {
        const result = await api.streamOnboardingChat(scopeId, message, {
          onTextDelta: (delta) => {
            setStreamingTool(null);
            setStreamingReply((prev) => (prev === null ? delta : prev + delta));
          },
          onToolStart: setStreamingTool,
        });
        setMessages(result.messages);
        if (result.scope !== null) {
          applyUpdatedScope(result.scope);
        }
      } finally {
        setStreamingReply(null);
        setStreamingTool(null);
      }
    },
    [scopeId, applyUpdatedScope]
  );

  useEffect(() => {
    if (scopeId === "" || startedRef.current === scopeId) {
      return;
    }
    startedRef.current = scopeId;
    void (async () => {
      try {
        const loaded = await api.getExamScope(scopeId);
        setScope(loaded);
        if (loaded.generation_status === "ready") {
          navigate(`/scopes/${scopeId}/study`, { replace: true });

          return;
        }
        if (loaded.generation_status === "failed") {
          const reason =
            loaded.generation_error !== undefined && loaded.generation_error !== null
              ? loaded.generation_error
              : t(locale, "generationFailed");
          setError(reason);
        }
        const history =
          loaded.onboarding_session_id === null
            ? []
            : await api.listChatMessages(loaded.onboarding_session_id);
        if (history.length > 0) {
          setMessages(history);

          return;
        }
        if (loaded.generation_status === "generating") {
          return;
        }
        setSending(true);
        await streamTurn(null);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSending(false);
      }
    })();
  }, [scopeId, navigate, locale, streamTurn]);

  const isGenerating =
    triggeringGenerate || (scope !== null && scope.generation_status === "generating");

  useEffect(() => {
    if (scopeId === "" || scope === null || scope.generation_status !== "generating") {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      api
        .getExamScope(scopeId)
        .then((latest) => {
          if (cancelled) {
            return;
          }
          setScope(latest);
          if (latest.generation_status === "ready") {
            navigate(`/scopes/${scopeId}/study`, { replace: true });
          } else if (latest.generation_status === "failed") {
            const reason =
              latest.generation_error !== undefined && latest.generation_error !== null
                ? latest.generation_error
                : t(locale, "generationFailed");
            setError(reason);
          }
        })
        .catch(() => undefined);
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [scopeId, scope, navigate, locale]);

  const streamStatus = !sending
    ? null
    : streamingTool !== null
      ? toolStatusLabel(locale, streamingTool)
      : streamingReply === null || streamingReply.length === 0
        ? t(locale, "aiThinking")
        : null;
  const scrollTrigger = [
    messages.length,
    streamingReply === null ? 0 : streamingReply.length,
    streamStatus === null ? "" : streamStatus,
    isGenerating ? 1 : 0,
  ].join(":");

  useEffect(() => {
    const list = listRef.current;
    if (scrollTrigger.length > 0 && list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [scrollTrigger]);

  async function send(): Promise<void> {
    const text = draft.trim();
    if (text.length === 0 || sending || isGenerating) {
      return;
    }
    setSending(true);
    setError(null);
    setDraft("");
    setMessages((prev) => [
      ...prev,
      {
        id: `pending-${Date.now()}`,
        chat_session_id: "",
        role: "user",
        content_markdown: text,
        selection_context_json: null,
        interactive_ui_json: null,
        related_problem_id: null,
      },
    ]);
    try {
      await streamTurn(text);
    } catch (err) {
      setError(errorMessage(err));
      setDraft(text);
    } finally {
      setSending(false);
    }
  }

  async function generate(): Promise<void> {
    setTriggeringGenerate(true);
    setError(null);
    try {
      const updated = await api.generateScopeMaterials(scopeId);
      setScope(updated);
      if (updated.generation_status === "ready") {
        navigate(`/scopes/${scopeId}/study`);

        return;
      }
      if (updated.generation_status === "failed") {
        const reason =
          updated.generation_error !== undefined && updated.generation_error !== null
            ? updated.generation_error
            : t(locale, "generationFailed");
        setError(reason);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTriggeringGenerate(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void send();
  }

  const totalUnits = scope !== null && scope.total_units !== undefined ? scope.total_units : 0;
  const completedUnits =
    scope !== null && scope.completed_units !== undefined ? scope.completed_units : 0;
  const progressPercent =
    totalUnits > 0 ? Math.min(100, Math.round((completedUnits / totalUnits) * 100)) : 8;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-3 px-3.5 py-3 sm:px-6 sm:py-4">
          <div className="mr-auto flex min-w-0 flex-col gap-0.5">
            <Link
              to="/scopes"
              className="-ml-1 inline-flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ArrowLeft aria-hidden="true" className="size-3.5" />
              {t(locale, "backToScopes")}
            </Link>
            <p className="text-xs font-medium text-muted-foreground">
              {t(locale, "onboardingTitle")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 text-base font-semibold tracking-tight break-words sm:text-lg">
                {scope === null ? "…" : scope.title}
              </h1>
              {scope !== null ? (
                <Badge variant="outline">
                  {scope.output_language === "ko"
                    ? t(locale, "languageKo")
                    : t(locale, "languageEn")}
                </Badge>
              ) : null}
            </div>
          </div>
          <Button
            variant="outline"
            onClick={() => void generate()}
            disabled={isGenerating || sending}
            className="w-full sm:w-auto"
          >
            {isGenerating ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {isGenerating ? t(locale, "statusGenerating") : t(locale, "skipAndGenerate")}
          </Button>
        </div>
      </div>

      <ScrollArea viewportRef={listRef} className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3.5 py-4 sm:px-6 sm:py-6">
          <Alert variant="muted" role="note">
            <Info aria-hidden="true" />
            <AlertDescription>
              {t(locale, "onboardingIntro")} {t(locale, "onboardingAutoHint")}
            </AlertDescription>
          </Alert>
          {messages.map((message) => (
            <div
              key={message.id}
              className={cn(
                "flex min-w-0 gap-2 sm:gap-3",
                message.role === "user" ? "flex-row-reverse" : ""
              )}
            >
              {message.role !== "user" ? (
                <span className="mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
                  <Bot className="size-4" aria-hidden="true" />
                </span>
              ) : null}
              {message.role === "user" ? (
                <div className="max-w-[88%] min-w-0 rounded-2xl rounded-br-md bg-primary px-3.5 py-2.5 text-primary-foreground sm:max-w-[85%] sm:px-4 sm:py-3">
                  <MathMarkdown markdown={message.content_markdown} compact />
                </div>
              ) : (
                <Card className="max-w-[88%] min-w-0 rounded-2xl rounded-bl-md px-3.5 py-2.5 sm:max-w-[85%] sm:px-4 sm:py-3">
                  <MathMarkdown markdown={message.content_markdown} compact />
                </Card>
              )}
            </div>
          ))}
          {streamingReply !== null && streamingReply.length > 0 ? (
            <div className="flex min-w-0 gap-2 sm:gap-3">
              <span className="mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
                <Bot className="size-4" aria-hidden="true" />
              </span>
              <Card
                aria-busy="true"
                className="max-w-[88%] min-w-0 rounded-2xl rounded-bl-md px-3.5 py-2.5 sm:max-w-[85%] sm:px-4 sm:py-3"
              >
                <MathMarkdown markdown={streamingReply} compact />
              </Card>
            </div>
          ) : null}
          {streamStatus !== null ? (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {streamStatus}
            </p>
          ) : null}
          {isGenerating ? (
            <Alert role="status" aria-live="polite">
              <Loader2 className="animate-spin" aria-hidden="true" />
              <AlertDescription className="flex w-full flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{t(locale, "generatingUnitsProgress")}</span>
                  {totalUnits > 0 ? (
                    <span className="font-mono text-xs tabular-nums">
                      {completedUnits} / {totalUnits} {t(locale, "unitsCountSuffix")}
                    </span>
                  ) : null}
                </div>
                <Progress
                  value={progressPercent}
                  aria-label={t(locale, "generatingUnitsProgress")}
                />
              </AlertDescription>
            </Alert>
          ) : null}
          <ErrorNotice message={error} />
        </div>
      </ScrollArea>

      <Separator />

      <form onSubmit={handleSubmit}>
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2 px-3.5 py-3 sm:px-6 sm:py-4">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t(locale, "onboardingInputPlaceholder")}
            rows={2}
            disabled={isGenerating}
            className="resize-none"
          />
          <Button
            type="submit"
            size="icon"
            disabled={sending || isGenerating || draft.trim().length === 0}
            aria-label={t(locale, "send")}
            className="size-11 shrink-0 sm:size-9"
          >
            <Send aria-hidden="true" />
          </Button>
        </div>
      </form>
    </div>
  );
}
