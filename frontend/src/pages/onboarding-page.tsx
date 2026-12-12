import { Bot, Info, Loader2, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { useNavigate, useParams } from "react-router";
import { MathMarkdown } from "../components/math-markdown";
import { ErrorNotice } from "../components/page-shell";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { ScrollArea } from "../components/ui/scroll-area";
import { Separator } from "../components/ui/separator";
import { Textarea } from "../components/ui/textarea";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { t } from "../lib/i18n";
import type { ChatMessageRecord, ExamScopeRecord, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";

export function OnboardingPage({ locale }: { locale: UiLocale }): ReactElement {
  const params = useParams();
  const scopeId = params["scopeId"] === undefined ? "" : params["scopeId"];
  const navigate = useNavigate();
  const [scope, setScope] = useState<ExamScopeRecord | null>(null);
  const [messages, setMessages] = useState<Array<ChatMessageRecord>>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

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
        const history =
          loaded.onboarding_session_id === null ? [] : await api.listChatMessages(loaded.onboarding_session_id);
        if (history.length > 0) {
          setMessages(history);

          return;
        }
        setSending(true);
        const result = await api.advanceOnboardingChat(scopeId, null);
        setMessages(result.messages);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSending(false);
      }
    })();
  }, [scopeId, navigate]);

  useEffect(() => {
    const list = listRef.current;
    if (list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages, sending]);

  async function send(): Promise<void> {
    const text = draft.trim();
    if (text.length === 0 || sending) {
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
      const result = await api.advanceOnboardingChat(scopeId, text);
      setMessages(result.messages);
    } catch (err) {
      setError(errorMessage(err));
      setDraft(text);
    } finally {
      setSending(false);
    }
  }

  async function generate(): Promise<void> {
    setGenerating(true);
    setError(null);
    try {
      const updated = await api.generateScopeMaterials(scopeId);
      setScope(updated);
      if (updated.generation_status === "failed") {
        setError(t(locale, "generationFailed"));

        return;
      }
      navigate(`/scopes/${scopeId}/study`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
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

  const hasUserAnswer = messages.some((message) => message.role === "user");

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-3 px-3.5 py-3 sm:px-6 sm:py-4">
          <div className="mr-auto flex min-w-0 flex-col gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">{t(locale, "onboardingTitle")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 text-base font-semibold tracking-tight break-words sm:text-lg">{scope === null ? "…" : scope.title}</h1>
              {scope !== null ? (
                <Badge variant="outline">
                  {scope.output_language === "ko" ? t(locale, "languageKo") : t(locale, "languageEn")}
                </Badge>
              ) : null}
            </div>
          </div>
          <Button
            onClick={() => void generate()}
            disabled={generating || sending || !hasUserAnswer}
            className="w-full sm:w-auto"
          >
            {generating ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
            {t(locale, "generateStudyWorkspace")}
          </Button>
        </div>
      </div>

      <ScrollArea viewportRef={listRef} className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3.5 py-4 sm:px-6 sm:py-6">
          <Alert variant="muted" role="note">
            <Info aria-hidden="true" />
            <AlertDescription>{t(locale, "onboardingIntro")}</AlertDescription>
          </Alert>
          {messages.map((message) => (
            <div
              key={message.id}
              className={cn("flex min-w-0 gap-2 sm:gap-3", message.role === "user" ? "flex-row-reverse" : "")}
            >
              {message.role !== "user" ? (
                <span className="mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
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
          {sending ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {t(locale, "aiThinking")}
            </p>
          ) : null}
          {generating ? (
            <Alert role="status" aria-live="polite">
              <Loader2 className="animate-spin" aria-hidden="true" />
              <AlertDescription>{t(locale, "generatingMaterials")}</AlertDescription>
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
            disabled={generating}
            className="resize-none"
          />
          <Button
            type="submit"
            size="icon"
            disabled={sending || generating || draft.trim().length === 0}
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
