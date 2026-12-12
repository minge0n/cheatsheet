import {
  BookOpen,
  CircleAlert,
  FileText,
  ListTree,
  Loader2,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { MathMarkdown } from "../components/math-markdown";
import { ErrorNotice, PageShell } from "../components/page-shell";
import { formatSectionLabel, SectionDepthTree } from "../components/section-depth-tree";
import { TooltipIconButton } from "../components/tooltip-icon-button";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge, type BadgeProps } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Dialog } from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Progress } from "../components/ui/progress";
import { Separator } from "../components/ui/separator";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { type TranslationKey, t } from "../lib/i18n";
import { createSectionHierarchy } from "../lib/section-tree";
import type { TextbookDetail, TextbookRecord, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";

type ProgressUpdate = Pick<
  TextbookRecord,
  "extraction_status" | "total_chunks" | "completed_chunks" | "error_message"
>;

const STATUS: Record<
  TextbookRecord["extraction_status"],
  { key: TranslationKey; variant: NonNullable<BadgeProps["variant"]> }
> = {
  pending: { key: "statusPending", variant: "secondary" },
  processing: { key: "statusProcessing", variant: "accent" },
  completed: { key: "extractionCompleted", variant: "success" },
  failed: { key: "statusFailed", variant: "destructive" },
};

const FULL_MARKDOWN_TAB = "extracted-markdown";

function parseProgress(raw: unknown): ProgressUpdate | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const status = Reflect.get(raw, "extraction_status");
  const total = Reflect.get(raw, "total_chunks");
  const completed = Reflect.get(raw, "completed_chunks");
  const err = Reflect.get(raw, "error_message");
  if (
    status !== "pending" &&
    status !== "processing" &&
    status !== "completed" &&
    status !== "failed"
  ) {
    return null;
  }

  return {
    extraction_status: status,
    total_chunks: typeof total === "number" ? total : 0,
    completed_chunks: typeof completed === "number" ? completed : 0,
    error_message: typeof err === "string" ? err : null,
  };
}

function isActive(textbook: TextbookRecord): boolean {
  return textbook.extraction_status === "pending" || textbook.extraction_status === "processing";
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAcceptedTextbookFile(candidate: File): boolean {
  const lower = candidate.name.toLowerCase();
  if (
    lower.endsWith(".pdf") ||
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".txt")
  ) {
    return true;
  }

  return (
    candidate.type === "application/pdf" ||
    candidate.type === "text/markdown" ||
    candidate.type === "text/plain"
  );
}

export function TextbooksPage({ locale }: { locale: UiLocale }): ReactElement {
  const formId = useId();
  const [textbooks, setTextbooks] = useState<Array<TextbookRecord>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [detail, setDetail] = useState<TextbookDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string>(FULL_MARKDOWN_TAB);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setTextbooks(await api.listTextbooks());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const activeKey = textbooks
    .filter(isActive)
    .map((tb) => tb.id)
    .join(",");

  useEffect(() => {
    if (activeKey === "" || typeof EventSource === "undefined") {
      return;
    }
    let retryTimer: number | undefined;
    const sources = activeKey.split(",").map((id) => {
      const source = new EventSource(`/api/textbooks/${id}/progress-sse`);
      source.onmessage = (event: MessageEvent<unknown>) => {
        if (typeof event.data !== "string") {
          return;
        }
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        const update = parseProgress(parsed);
        if (update === null) {
          return;
        }
        setTextbooks((prev) => prev.map((tb) => (tb.id === id ? { ...tb, ...update } : tb)));
        if (update.extraction_status === "completed" || update.extraction_status === "failed") {
          source.close();
          void reload();
        }
      };
      source.onerror = () => {
        source.close();
        window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => void reload(), 3000);
      };

      return source;
    });

    return () => {
      window.clearTimeout(retryTimer);
      for (const source of sources) {
        source.close();
      }
    };
  }, [activeKey, reload]);

  async function handleUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (file === null) {
      return;
    }
    const finalTitle = title.trim().length > 0 ? title.trim() : file.name.replace(/\.[^.]+$/, "");
    setUploading(true);
    setError(null);
    try {
      const created = await api.uploadTextbook(finalTitle, file);
      setTextbooks((prev) => [created, ...prev.filter((tb) => tb.id !== created.id)]);
      setTitle("");
      setFile(null);
      setFileInputKey((key) => key + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function openDetail(id: string): Promise<void> {
    setDetailOpen(true);
    setDetail(null);
    setActiveSectionId(FULL_MARKDOWN_TAB);
    try {
      const loaded = await api.getTextbookDetail(id);
      setDetail(loaded);
      const firstContent = loaded.sections.find((section) => section.section_kind === "content");
      const first = firstContent !== undefined ? firstContent : loaded.sections[0];
      setActiveSectionId(first === undefined ? FULL_MARKDOWN_TAB : first.id);
    } catch (err) {
      setDetailOpen(false);
      setError(errorMessage(err));
    }
  }

  function handleTextbookDragOver(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    if (!uploading) {
      setDragActive(true);
    }
  }

  function handleTextbookDragLeave(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
  }

  function handleTextbookDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    if (uploading) {
      return;
    }
    const droppedFiles = Array.from(event.dataTransfer.files);
    const matched = droppedFiles.find(isAcceptedTextbookFile);
    const chosen = matched !== undefined ? matched : droppedFiles[0];
    if (chosen !== undefined) {
      setFile(chosen);
    }
  }

  async function runAndReload(action: () => Promise<void>): Promise<void> {
    try {
      await action();
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleDelete(id: string): Promise<void> {
    try {
      await api.deleteTextbook(id);
      setTextbooks((prev) => prev.filter((tb) => tb.id !== id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const activeSection =
    detail === null ? undefined : detail.sections.find((section) => section.id === activeSectionId);
  const detailHierarchy = useMemo(
    () => (detail === null ? null : createSectionHierarchy(detail.sections)),
    [detail]
  );

  return (
    <PageShell title={t(locale, "navTextbooks")}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="size-4 text-accent-foreground" aria-hidden="true" />
            {t(locale, "uploadTextbook")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void handleUpload(event)} className="flex flex-col gap-4">
            <input
              key={fileInputKey}
              id={`${formId}-file`}
              type="file"
              accept=".pdf,.md,.markdown,.txt,application/pdf,text/markdown,text/plain"
              onChange={(event) => {
                const files = event.target.files;
                setFile(files === null ? null : files.item(0));
              }}
              disabled={uploading}
              className="sr-only"
            />

            <label
              htmlFor={`${formId}-file`}
              data-testid="textbook-dropzone"
              onDragEnter={handleTextbookDragOver}
              onDragOver={handleTextbookDragOver}
              onDragLeave={handleTextbookDragLeave}
              onDrop={handleTextbookDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-5 py-7 text-center transition-colors",
                dragActive
                  ? "border-ring bg-accent/60 text-accent-foreground ring-2 ring-ring/20"
                  : "border-border bg-muted/25 hover:border-ring/60 hover:bg-muted/50",
                uploading ? "pointer-events-none opacity-60" : ""
              )}
            >
              <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
              {file === null ? (
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-foreground">
                    {dragActive ? t(locale, "textbookDropActive") : t(locale, "textbookDropHint")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(locale, "textbookFileLabel")}
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <FileText className="size-4 text-accent-foreground" aria-hidden="true" />
                  <span className="max-w-full min-w-0 font-medium text-sm break-all text-foreground">
                    {file.name}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatFileSize(file.size)}
                  </span>
                  <TooltipIconButton
                    label={t(locale, "clearFile")}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setFile(null);
                      setFileInputKey((key) => key + 1);
                    }}
                    className="size-6 rounded-full text-muted-foreground hover:bg-background [&_svg]:size-3.5"
                  >
                    <X aria-hidden="true" />
                  </TooltipIconButton>
                </div>
              )}
            </label>

            <div className="grid items-end gap-3 md:grid-cols-[1fr_auto]">
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${formId}-title`}>{t(locale, "textbookTitlePlaceholder")}</Label>
                <Input
                  id={`${formId}-title`}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={
                    file === null
                      ? t(locale, "textbookTitlePlaceholder")
                      : file.name.replace(/\.[^.]+$/, "")
                  }
                />
              </div>
              <Button type="submit" disabled={file === null || uploading}>
                {uploading ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Upload aria-hidden="true" />
                )}
                {uploading ? t(locale, "uploading") : t(locale, "uploadTextbook")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <ErrorNotice message={error} />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t(locale, "loading")}
        </p>
      ) : textbooks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <BookOpen className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(locale, "noTextbooks")}</p>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {textbooks.map((textbook) => (
            <li key={textbook.id}>
              <TextbookCard
                locale={locale}
                textbook={textbook}
                onOpen={() => void openDetail(textbook.id)}
                onRetry={() => void runAndReload(() => api.retryTextbookExtraction(textbook.id))}
                onReconsolidate={() =>
                  void runAndReload(() => api.reconsolidateTextbook(textbook.id))
                }
                onReextract={() =>
                  void runAndReload(() => api.retryTextbookExtraction(textbook.id, true))
                }
                onDelete={() => void handleDelete(textbook.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={detailOpen}
        onOpenChange={setDetailOpen}
        side="right"
        title={detail === null ? t(locale, "loading") : detail.textbook.title}
        description={detail === null ? undefined : detail.textbook.source_filename}
        closeLabel={t(locale, "close")}
      >
        {detail === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {t(locale, "loading")}
          </p>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[18rem_1fr] md:gap-6">
            <nav aria-label={t(locale, "sectionsTitle")} className="flex min-w-0 flex-col gap-2">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t(locale, "sectionsTitle")}
              </h3>
              {detailHierarchy !== null && detailHierarchy.byId.size > 0 ? (
                <SectionDepthTree
                  locale={locale}
                  hierarchy={detailHierarchy}
                  viewportClassName="max-h-72 md:max-h-[calc(100dvh-16rem)]"
                  renderNode={(node) => {
                    const active = node.section.id === activeSectionId;

                    return (
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => setActiveSectionId(node.section.id)}
                        className={cn(
                          "w-full min-w-0 cursor-pointer rounded-md px-2 py-1 text-left text-sm leading-snug break-words transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                          node.level === 1 ? "font-medium" : "font-normal",
                          active ? "bg-accent text-accent-foreground hover:bg-accent" : ""
                        )}
                      >
                        {formatSectionLabel(node.section)}
                      </button>
                    );
                  }}
                />
              ) : null}
              {detail.extracted_markdown !== null ? (
                <>
                  <Separator />
                  <Button
                    variant={activeSectionId === FULL_MARKDOWN_TAB ? "accent" : "outline"}
                    size="sm"
                    aria-pressed={activeSectionId === FULL_MARKDOWN_TAB}
                    onClick={() => setActiveSectionId(FULL_MARKDOWN_TAB)}
                    className="justify-start"
                  >
                    <FileText aria-hidden="true" />
                    {t(locale, "extractedMarkdownTitle")}
                  </Button>
                </>
              ) : null}
            </nav>
            <section className="min-w-0">
              {activeSection !== undefined ? (
                <MathMarkdown markdown={activeSection.content_markdown} />
              ) : detail.extracted_markdown !== null ? (
                <MathMarkdown markdown={detail.extracted_markdown} />
              ) : (
                <p className="text-sm text-muted-foreground">—</p>
              )}
            </section>
          </div>
        )}
      </Dialog>
    </PageShell>
  );
}

function TextbookCard({
  locale,
  textbook,
  onOpen,
  onRetry,
  onReconsolidate,
  onReextract,
  onDelete,
}: {
  locale: UiLocale;
  textbook: TextbookRecord;
  onOpen: () => void;
  onRetry: () => void;
  onReconsolidate: () => void;
  onReextract: () => void;
  onDelete: () => void;
}): ReactElement {
  const status = STATUS[textbook.extraction_status];
  const canReconsolidate = textbook.extraction_status === "completed" || textbook.total_chunks > 0;
  const percent =
    textbook.total_chunks > 0
      ? Math.round((textbook.completed_chunks / textbook.total_chunks) * 100)
      : 0;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="line-clamp-2 min-w-0 break-words">{textbook.title}</CardTitle>
          <Badge variant={status.variant} className="shrink-0">
            {isActive(textbook) ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            {t(locale, status.key)}
          </Badge>
        </div>
        <CardDescription className="truncate font-mono text-xs">
          {textbook.source_filename} · {textbook.source_format.toUpperCase()}
        </CardDescription>
      </CardHeader>
      <CardContent className="mt-auto flex flex-col gap-3">
        {isActive(textbook) ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{t(locale, "extractingChunks")}</span>
              <span className="tabular-nums">
                {textbook.completed_chunks}/{textbook.total_chunks}
              </span>
            </div>
            <Progress value={percent} aria-label={t(locale, "extractingChunks")} />
          </div>
        ) : null}
        {textbook.error_message !== null ? (
          <Alert variant="destructive" className="px-3 py-2">
            <CircleAlert aria-hidden="true" />
            <AlertDescription className="line-clamp-3 text-xs">
              {textbook.error_message}
            </AlertDescription>
          </Alert>
        ) : null}
        <Separator />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpen}
            disabled={textbook.extraction_status !== "completed"}
          >
            <BookOpen aria-hidden="true" />
            {t(locale, "viewDetails")}
          </Button>
          {textbook.extraction_status === "failed" ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              {t(locale, "retryExtraction")}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto text-muted-foreground"
                aria-label={t(locale, "moreActions")}
              >
                <MoreVertical aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!canReconsolidate} onSelect={onReconsolidate}>
                <ListTree aria-hidden="true" />
                {t(locale, "reconsolidateSections")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onReextract}>
                <RotateCcw aria-hidden="true" />
                {t(locale, "reextractFromScratch")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={onDelete}
                className="text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive"
              >
                <Trash2 aria-hidden="true" />
                {t(locale, "deleteTextbook")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </CardContent>
    </Card>
  );
}
