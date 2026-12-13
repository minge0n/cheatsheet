import { Maximize2 } from "lucide-react";
import { type ReactElement, useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../lib/i18n";
import {
  buildSandboxedWidgetSrcDoc,
  getThemePalette,
  parseSandboxBridgeMessage,
  type ResolvedTheme,
} from "../lib/open-intelligent-ui-sandbox";
import type { InteractiveUiPayload } from "../lib/study-content-parser";
import type { UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Dialog } from "./ui/dialog";

export type GenerativeSandboxProps = {
  widget: InteractiveUiPayload;
  resolvedTheme: ResolvedTheme;
  onSendPrompt: (text: string) => void;
  variant?: "page" | "inline";
  locale?: UiLocale;
};

export function GenerativeSandbox({
  widget,
  resolvedTheme,
  onSendPrompt,
  variant = "page",
  locale = "ko",
}: GenerativeSandboxProps): ReactElement {
  const reactId = useId();
  const frameId = `cs-frame-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const modalFrameId = `${frameId}-modal`;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const modalIframeRef = useRef<HTMLIFrameElement>(null);
  const themeRef = useRef(resolvedTheme);
  const onSendPromptRef = useRef(onSendPrompt);
  const [initialTheme] = useState(resolvedTheme);
  const [height, setHeight] = useState(widget.initialHeight);
  const [measured, setMeasured] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const srcDoc = useMemo(
    () => buildSandboxedWidgetSrcDoc(widget, initialTheme, frameId),
    [widget, initialTheme, frameId]
  );

  const modalSrcDoc = useMemo(
    () => buildSandboxedWidgetSrcDoc(widget, resolvedTheme, modalFrameId),
    [widget, resolvedTheme, modalFrameId]
  );

  useEffect(() => {
    onSendPromptRef.current = onSendPrompt;
  }, [onSendPrompt]);

  useEffect(() => {
    function handleMessage(event: MessageEvent): void {
      const inlineMsg = parseSandboxBridgeMessage(event.data, frameId);
      if (inlineMsg !== null) {
        const frame = iframeRef.current;
        if (
          frame !== null &&
          frame.contentWindow !== null &&
          event.source !== frame.contentWindow
        ) {
          return;
        }
        if (inlineMsg.type === "resize") {
          setHeight(inlineMsg.height);
          setMeasured(true);

          return;
        }
        onSendPromptRef.current(inlineMsg.text);

        return;
      }

      const modalMsg = parseSandboxBridgeMessage(event.data, modalFrameId);
      if (modalMsg !== null && modalMsg.type === "send_prompt") {
        setExpanded(false);
        onSendPromptRef.current(modalMsg.text);
      }
    }

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [frameId, modalFrameId]);

  useEffect(() => {
    if (!loaded || measured) {
      return;
    }
    const timer = window.setTimeout(() => setMeasured(true), 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [loaded, measured]);

  useEffect(() => {
    themeRef.current = resolvedTheme;
    postTheme(iframeRef.current, resolvedTheme);
    postTheme(modalIframeRef.current, resolvedTheme);
  }, [resolvedTheme]);

  return (
    <>
      <figure className={cn("group/fig", variant === "inline" ? "my-3" : "my-8 lg:-mx-6")}>
        <div className="relative isolate overflow-hidden rounded-xl border border-border bg-card [transform:translateZ(0)]">
          {!measured ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-pulse bg-muted/35"
            />
          ) : null}
          <iframe
            ref={iframeRef}
            title={widget.title}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            onLoad={() => {
              setLoaded(true);
              postTheme(iframeRef.current, themeRef.current);
            }}
            className={cn(
              "block w-full rounded-[inherit] border-0 bg-card",
              measured ? "opacity-100 transition-[height] duration-150 ease-out" : "opacity-0"
            )}
            style={{ height, colorScheme: resolvedTheme }}
          />
          <TooltipIconButton
            label={t(locale, "expandWidget")}
            size="icon-sm"
            onClick={() => setExpanded(true)}
            className="absolute top-2 right-2 bg-background/80 opacity-0 backdrop-blur transition-opacity group-hover/fig:opacity-100 focus-visible:opacity-100"
          >
            <Maximize2 aria-hidden="true" className="size-3.5" />
          </TooltipIconButton>
        </div>
        <figcaption className="mt-2 px-1 text-xs text-muted-foreground">{widget.title}</figcaption>
      </figure>

      <Dialog
        open={expanded}
        onOpenChange={setExpanded}
        title={widget.title}
        closeLabel={t(locale, "close")}
        className="max-w-[min(1120px,94vw)]"
      >
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <iframe
            ref={modalIframeRef}
            title={`${widget.title} (${t(locale, "expandWidget")})`}
            sandbox="allow-scripts"
            srcDoc={modalSrcDoc}
            onLoad={() => postTheme(modalIframeRef.current, themeRef.current)}
            className="block h-[min(72vh,680px)] w-full border-0 bg-card"
            style={{ colorScheme: resolvedTheme }}
          />
        </div>
      </Dialog>
    </>
  );
}

function postTheme(frame: HTMLIFrameElement | null, theme: ResolvedTheme): void {
  if (frame === null || frame.contentWindow === null) {
    return;
  }
  frame.contentWindow.postMessage(
    { source: "cheatsheet-host", type: "theme", theme, palette: getThemePalette(theme) },
    "*"
  );
}
