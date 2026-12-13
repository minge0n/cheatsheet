import {
  BookOpen,
  CircleAlert,
  ExternalLink,
  FileText,
  ListTree,
  Loader2,
  MoreHorizontal,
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
import {
  formatPageRange,
  formatSectionLabel,
  SectionDepthTree,
} from "../components/section-depth-tree";
import { TooltipIconButton } from "../components/tooltip-icon-button";
import { Badge, type BadgeProps } from "../components/ui/badge";
import { Button, buttonVariants } from "../components/ui/button";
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
import { api, type UploadProgress } from "../lib/api";
import { errorMessage } from "../lib/format";
import { type TranslationKey, t } from "../lib/i18n";
import { createSectionHierarchy } from "../lib/section-tree";
import type { TextbookDetail, TextbookRecord, TextbookSectionRecord, UiLocale } from "../lib/types";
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
  processing: { key: "statusProcessing", variant: "warning" },
  completed: { key: "extractionCompleted", variant: "outline" },
  failed: { key: "statusFailed", variant: "destructive" },
};

const FULL_MARKDOWN_TAB = "extracted-markdown";

const MEGABYTE = 1024 * 1024;

type UploadTransfer = UploadProgress & { bytesPerSecond: number | null };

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

function isPdf(textbook: TextbookRecord): boolean {
  return textbook.source_format === "pdf";
}

function RawPdfLink({
  href,
  label,
  className,
}: {
  href: string;
  label: string;
  className?: string;
}): ReactElement {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), className)}
    >
      <ExternalLink aria-hidden="true" />
      {label}
    </a>
  );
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

function formatMegabytes(bytes: number): string {
  return `${(bytes / MEGABYTE).toFixed(1)} MB`;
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
  const [uploadTransfer, setUploadTransfer] = useState<UploadTransfer | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pageDragActive, setPageDragActive] = useState(false);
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
    setUploadTransfer({ loaded: 0, total: file.size, percent: 0, bytesPerSecond: null });
    setError(null);
    const startedAt = performance.now();
    try {
      const created = await api.uploadTextbook(finalTitle, file, (progress) => {
        const elapsedSeconds = (performance.now() - startedAt) / 1000;
        setUploadTransfer({
          ...progress,
          bytesPerSecond: elapsedSeconds > 0.3 ? progress.loaded / elapsedSeconds : null,
        });
      });
      setTextbooks((prev) => [created, ...prev.filter((tb) => tb.id !== created.id)]);
      setTitle("");
      setFile(null);
      setFileInputKey((key) => key + 1);
      setUploadOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      setUploadTransfer(null);
    }
  }

  function pickDroppedFile(files: FileList): File | undefined {
    const droppedFiles = Array.from(files);
    const matched = droppedFiles.find(isAcceptedTextbookFile);

    return matched !== undefined ? matched : droppedFiles[0];
  }

  function handlePageDragOver(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    if (!uploading && !uploadOpen) {
      setPageDragActive(true);
    }
  }

  function handlePageDragLeave(event: DragEvent<HTMLElement>): void {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) {
      return;
    }
    setPageDragActive(false);
  }

  function handlePageDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    setPageDragActive(false);
    if (uploading) {
      return;
    }
    const chosen = pickDroppedFile(event.dataTransfer.files);
    if (chosen !== undefined) {
      setFile(chosen);
      setUploadOpen(true);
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
    const chosen = pickDroppedFile(event.dataTransfer.files);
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
    <section
      aria-label={t(locale, "navTextbooks")}
      data-testid="textbooks-page-dropzone"
      onDragEnter={handlePageDragOver}
      onDragOver={handlePageDragOver}
      onDragLeave={handlePageDragLeave}
      onDrop={handlePageDrop}
      className="relative h-full"
    >
      {pageDragActive ? (
        <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-foreground/40 bg-background/85 backdrop-blur-sm sm:inset-5">
          <span className="inline-flex size-11 items-center justify-center rounded-full bg-foreground text-background">
            <Upload className="size-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-foreground">{t(locale, "textbookDropActive")}</p>
        </div>
      ) : null}
      <PageShell
        title={t(locale, "navTextbooks")}
        actions={
          <Button onClick={() => setUploadOpen(true)} className="w-full sm:w-auto">
            <Upload aria-hidden="true" />
            {t(locale, "uploadTextbook")}
          </Button>
        }
      >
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
            <p className="text-xs text-muted-foreground/80">{t(locale, "textbookDropHint")}</p>
          </div>
        ) : (
          <ul
            data-testid="textbook-list"
            className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
          >
            {textbooks.map((textbook) => (
              <TextbookRow
                key={textbook.id}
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
            ))}
          </ul>
        )}

        <Dialog
          open={uploadOpen}
          onOpenChange={(open) => {
            if (!uploading) {
              setUploadOpen(open);
            }
          }}
          title={t(locale, "uploadTextbook")}
          description={t(locale, "uploadTextbookDescription")}
          closeLabel={t(locale, "close")}
          className="max-w-xl"
        >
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
                  ? "border-foreground bg-muted text-foreground"
                  : "border-border bg-muted/30 hover:border-foreground/40 hover:bg-muted/60",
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
                  <FileText className="size-4 text-foreground" aria-hidden="true" />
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

            {uploading && uploadTransfer !== null ? (
              <UploadProgressPanel locale={locale} transfer={uploadTransfer} />
            ) : null}

            <div className="flex flex-col gap-4">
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
              <Button type="submit" disabled={file === null || uploading} className="self-end">
                {uploading ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Upload aria-hidden="true" />
                )}
                {uploading ? t(locale, "uploading") : t(locale, "uploadTextbook")}
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={detailOpen}
          onOpenChange={setDetailOpen}
          side="right"
          title={detail === null ? t(locale, "loading") : detail.textbook.title}
          description={
            detail === null ? undefined : (
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="min-w-0 truncate font-mono text-xs">
                  {detail.textbook.source_filename}
                </span>
                {isPdf(detail.textbook) ? (
                  <RawPdfLink
                    href={`/api/textbooks/${detail.textbook.id}/raw-pdf`}
                    label={t(locale, "rawPdf")}
                    className="h-7 px-2.5"
                  />
                ) : null}
              </span>
            )
          }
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
                  <>
                    {isPdf(detail.textbook) ? (
                      <SectionPdfBar
                        locale={locale}
                        textbookId={detail.textbook.id}
                        section={activeSection}
                      />
                    ) : null}
                    <MathMarkdown markdown={activeSection.content_markdown} />
                  </>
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
    </section>
  );
}

function UploadProgressPanel({
  locale,
  transfer,
}: {
  locale: UiLocale;
  transfer: UploadTransfer;
}): ReactElement {
  const finalizing = transfer.percent >= 100;
  const label = finalizing
    ? t(locale, "uploadProgressFinalizing")
    : t(locale, "uploadProgressSending");

  return (
    <div
      data-testid="textbook-upload-progress"
      aria-live="polite"
      className="flex flex-col gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-3.5"
    >
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </span>
        {finalizing ? null : (
          <span className="font-mono text-sm text-foreground tabular-nums">
            {transfer.percent}%
          </span>
        )}
      </div>
      <Progress value={transfer.percent} aria-label={label} />
      <div className="flex items-center justify-between gap-3 font-mono text-xs text-muted-foreground tabular-nums">
        <span>
          {formatMegabytes(transfer.loaded)} / {formatMegabytes(transfer.total)}
        </span>
        {transfer.bytesPerSecond === null || finalizing ? null : (
          <span>{(transfer.bytesPerSecond / MEGABYTE).toFixed(1)} MB/s</span>
        )}
      </div>
    </div>
  );
}

function SectionPdfBar({
  locale,
  textbookId,
  section,
}: {
  locale: UiLocale;
  textbookId: string;
  section: TextbookSectionRecord;
}): ReactElement {
  const pageRange = formatPageRange(locale, section);

  return (
    <div className="mb-4 flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 py-1.5 pr-1.5 pl-3">
      <span className="min-w-0 truncate font-mono text-xs text-muted-foreground tabular-nums">
        {pageRange === null ? formatSectionLabel(section) : pageRange}
      </span>
      <RawPdfLink
        href={`/api/textbooks/${textbookId}/sections/${section.id}/raw-pdf`}
        label={t(locale, "sectionRawPdf")}
        className="h-7 bg-background px-2.5"
      />
    </div>
  );
}

function TextbookRow({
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
  const completed = textbook.extraction_status === "completed";
  const canReconsolidate = completed || textbook.total_chunks > 0;
  const planning = textbook.total_chunks === 0;
  const percent =
    textbook.total_chunks > 0
      ? Math.round((textbook.completed_chunks / textbook.total_chunks) * 100)
      : 0;

  return (
    <li className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-5 sm:px-5">
      <div className="flex min-w-0 flex-1 items-start gap-3.5">
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border",
            completed
              ? "border-transparent bg-foreground text-background"
              : "border-border bg-muted text-muted-foreground"
          )}
        >
          {isActive(textbook) ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <FileText className="size-4" />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            {completed ? (
              <button
                type="button"
                onClick={onOpen}
                className="min-w-0 cursor-pointer truncate text-left text-[15px] font-medium tracking-tight text-foreground underline-offset-4 outline-none hover:underline focus-visible:underline"
              >
                {textbook.title}
              </button>
            ) : (
              <span className="min-w-0 truncate text-[15px] font-medium tracking-tight text-foreground">
                {textbook.title}
              </span>
            )}
            <Badge variant={status.variant}>{t(locale, status.key)}</Badge>
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {textbook.source_filename} · {textbook.source_format.toUpperCase()}
          </p>
          {isActive(textbook) ? (
            <div className="mt-1.5 flex max-w-md flex-col gap-1.5">
              {planning ? (
                <p className="text-xs text-muted-foreground">{t(locale, "extractionPlanning")}</p>
              ) : (
                <>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t(locale, "extractingChunks")}</span>
                    <span className="font-mono tabular-nums">
                      {textbook.completed_chunks}/{textbook.total_chunks} ({percent}%)
                    </span>
                  </div>
                  <Progress value={percent} aria-label={t(locale, "extractingChunks")} />
                </>
              )}
            </div>
          ) : null}
          {textbook.error_message !== null ? (
            <p className="mt-1 flex items-start gap-1.5 text-xs text-foreground">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="line-clamp-2">{textbook.error_message}</span>
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 pl-12.5 sm:pl-0">
        {textbook.extraction_status === "failed" ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            {t(locale, "retryExtraction")}
          </Button>
        ) : null}
        {isPdf(textbook) ? (
          <RawPdfLink href={`/api/textbooks/${textbook.id}/raw-pdf`} label={t(locale, "rawPdf")} />
        ) : null}
        <Button variant="outline" size="sm" onClick={onOpen} disabled={!completed}>
          <BookOpen aria-hidden="true" />
          {t(locale, "viewDetails")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={t(locale, "moreActions")}
            >
              <MoreHorizontal aria-hidden="true" />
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
            <DropdownMenuItem onSelect={onDelete} className="font-medium">
              <Trash2 aria-hidden="true" />
              {t(locale, "deleteTextbook")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
