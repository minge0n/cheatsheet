import { Sparkles } from "lucide-react";
import { type ReactElement, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  buildSandboxedWidgetSrcDoc,
  getThemePalette,
  parseSandboxBridgeMessage,
  type ResolvedTheme,
} from "../lib/open-intelligent-ui-sandbox";
import type { InteractiveUiPayload } from "../lib/study-content-parser";

export type GenerativeSandboxProps = {
  widget: InteractiveUiPayload;
  resolvedTheme: ResolvedTheme;
  onSendPrompt: (text: string) => void;
};

export function GenerativeSandbox({
  widget,
  resolvedTheme,
  onSendPrompt,
}: GenerativeSandboxProps): ReactElement {
  const reactId = useId();
  const frameId = `cs-frame-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const themeRef = useRef(resolvedTheme);
  const onSendPromptRef = useRef(onSendPrompt);
  const [initialTheme] = useState(resolvedTheme);
  const [height, setHeight] = useState(widget.initialHeight);

  const srcDoc = useMemo(
    () => buildSandboxedWidgetSrcDoc(widget, initialTheme, frameId),
    [widget, initialTheme, frameId]
  );

  useEffect(() => {
    onSendPromptRef.current = onSendPrompt;
  }, [onSendPrompt]);

  useEffect(() => {
    function handleMessage(event: MessageEvent): void {
      const message = parseSandboxBridgeMessage(event.data, frameId);
      if (message === null) {
        return;
      }
      const frame = iframeRef.current;
      if (frame !== null && frame.contentWindow !== null && event.source !== frame.contentWindow) {
        return;
      }
      if (message.type === "resize") {
        setHeight(message.height);

        return;
      }
      onSendPromptRef.current(message.text);
    }

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [frameId]);

  useEffect(() => {
    themeRef.current = resolvedTheme;
    postTheme(iframeRef.current, resolvedTheme);
  }, [resolvedTheme]);

  return (
    <figure className="my-5 overflow-hidden rounded-xl border border-border bg-card">
      <figcaption className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs font-medium text-muted-foreground">
        <Sparkles className="size-3.5 text-accent-foreground" aria-hidden="true" />
        <span className="truncate">{widget.title}</span>
      </figcaption>
      <iframe
        ref={iframeRef}
        title={widget.title}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        onLoad={() => postTheme(iframeRef.current, themeRef.current)}
        className="block w-full border-0 bg-transparent transition-[height] duration-200 ease-out"
        style={{ height }}
      />
    </figure>
  );
}

function postTheme(frame: HTMLIFrameElement | null, theme: ResolvedTheme): void {
  if (frame === null || frame.contentWindow === null) {
    return;
  }
  frame.contentWindow.postMessage(
    { source: "cheatsheet-host", type: "theme", palette: getThemePalette(theme) },
    "*"
  );
}
