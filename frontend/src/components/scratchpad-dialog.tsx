import { Check, Eye, Loader2, PencilLine, Save } from "lucide-react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { t } from "../lib/i18n";
import type { ScratchpadDocument, UiLocale } from "../lib/types";
import { MathMarkdown } from "./math-markdown";
import { Button } from "./ui/button";
import { Dialog, DialogFooter } from "./ui/dialog";
import { Textarea } from "./ui/textarea";

export type ScratchpadDialogProps = {
  locale: UiLocale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  load: () => Promise<ScratchpadDocument>;
  save: (expectedVersion: number, contentMarkdown: string) => Promise<ScratchpadDocument>;
};

export function ScratchpadDialog({
  locale,
  open,
  onOpenChange,
  title,
  load,
  save,
}: ScratchpadDialogProps): ReactElement {
  const [doc, setDoc] = useState<ScratchpadDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSavedAt(null);
    load()
      .then((loaded) => {
        if (!cancelled) {
          setDoc(loaded);
          setDraft(loaded.content_markdown);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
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
  }, [open, load]);

  async function handleSave(): Promise<void> {
    if (doc === null) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await save(doc.version, draft);
      setDoc(updated);
      setDraft(updated.content_markdown);
      setSavedAt(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const dirty = doc !== null && draft !== doc.content_markdown;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={t(locale, "scratchpadHint")}
      closeLabel={t(locale, "close")}
      className="max-w-3xl"
    >
      {loading ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t(locale, "loading")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-border bg-muted p-0.5">
              <ModeButton active={mode === "edit"} onClick={() => setMode("edit")}>
                <PencilLine className="size-3.5" aria-hidden="true" />
                {t(locale, "edit")}
              </ModeButton>
              <ModeButton active={mode === "preview"} onClick={() => setMode("preview")}>
                <Eye className="size-3.5" aria-hidden="true" />
                {t(locale, "preview")}
              </ModeButton>
            </div>
            {doc !== null ? (
              <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                {t(locale, "versionLabel")} {doc.version}
              </span>
            ) : null}
          </div>
          {mode === "edit" ? (
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={16}
              spellCheck={false}
              aria-label={title}
              className="min-h-80 font-mono text-[13px] leading-relaxed"
            />
          ) : (
            <div className="min-h-80 rounded-md border border-border px-4 py-3">
              <MathMarkdown markdown={draft} />
            </div>
          )}
          {error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {t(locale, "errorLabel")}: {error}
            </p>
          ) : null}
        </div>
      )}
      <DialogFooter>
        {savedAt !== null && !dirty ? (
          <span className="mr-auto inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5" aria-hidden="true" />
            {t(locale, "saved")}
          </span>
        ) : null}
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t(locale, "close")}
        </Button>
        <Button onClick={() => void handleSave()} disabled={doc === null || saving || !dirty}>
          {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
          {t(locale, "saveMemory")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={
        active
          ? "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded bg-background px-2.5 text-xs font-medium shadow-sm"
          : "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      }
    >
      {children}
    </button>
  );
}
