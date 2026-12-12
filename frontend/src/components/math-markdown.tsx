import type { ReactElement } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "../lib/utils";

export type MathMarkdownProps = {
  markdown: string;
  compact?: boolean;
  className?: string;
};

export function MathMarkdown({ markdown, compact = false, className }: MathMarkdownProps): ReactElement {
  return (
    <div className={cn("markdown-body", compact ? "markdown-compact" : "", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
