export type InteractiveUiPayload = {
  title: string;
  initialHeight: number;
  css: string;
  html: string;
  jsFunctions: string;
  jsExpressions: string;
};

export type ContentSegment =
  | { kind: "markdown"; markdown: string }
  | { kind: "problem"; problemId: string }
  | { kind: "interactive_ui"; widget: InteractiveUiPayload };

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

export function parseInteractiveUiPayload(raw: unknown): InteractiveUiPayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  const title = raw["title"];
  const initialHeight = raw["initialHeight"];
  const css = raw["css"];
  const html = raw["html"];
  const jsFunctions = raw["jsFunctions"];
  const jsExpressions = raw["jsExpressions"];

  if (
    typeof title !== "string" ||
    typeof html !== "string" ||
    typeof css !== "string"
  ) {
    return null;
  }

  const normalizedHeight =
    typeof initialHeight === "number" && Number.isFinite(initialHeight)
      ? Math.min(Math.max(Math.round(initialHeight), 180), 720)
      : 300;

  return {
    title,
    initialHeight: normalizedHeight,
    css,
    html,
    jsFunctions: typeof jsFunctions === "string" ? jsFunctions : "",
    jsExpressions: typeof jsExpressions === "string" ? jsExpressions : "",
  };
}

function flushMarkdownBuffer(
  buffer: Array<string>,
  output: Array<ContentSegment>
): void {
  const joined = buffer.join("\n").trim();
  buffer.length = 0;
  if (joined.length > 0) {
    output.push({ kind: "markdown", markdown: joined });
  }
}

function extractProblemIdFromDirective(line: string): string | null {
  const match = /^:::problem\{\s*id="([^"]+)"\s*\}\s*$/.exec(line);
  if (match === null) {
    return null;
  }
  const captured = match[1];
  if (captured === undefined || captured.trim().length === 0) {
    return null;
  }

  return captured.trim();
}

export function splitStudyContentSegments(markdown: string): Array<ContentSegment> {
  const lines = markdown.split(/\r?\n/);
  const output: Array<ContentSegment> = [];
  const mdBuffer: Array<string> = [];

  let index = 0;
  while (index < lines.length) {
    const currentLine = lines[index];
    if (currentLine === undefined) {
      break;
    }
    const trimmed = currentLine.trim();

    const inlineProblemId = extractProblemIdFromDirective(trimmed);
    if (inlineProblemId !== null) {
      flushMarkdownBuffer(mdBuffer, output);
      output.push({ kind: "problem", problemId: inlineProblemId });
      index += 1;
      while (index < lines.length) {
        const nextLine = lines[index];
        if (nextLine === undefined || nextLine.trim() === ":::") {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }

    if (trimmed === ":::interactive-ui") {
      flushMarkdownBuffer(mdBuffer, output);
      index += 1;
      const payloadLines: Array<string> = [];
      while (index < lines.length) {
        const inner = lines[index];
        if (inner === undefined) {
          break;
        }
        if (inner.trim() === ":::") {
          index += 1;
          break;
        }
        payloadLines.push(inner);
        index += 1;
      }

      const rawPayload = payloadLines.join("\n").trim();
      try {
        const parsedJson: unknown = JSON.parse(rawPayload);
        const widget = parseInteractiveUiPayload(parsedJson);
        if (widget !== null) {
          output.push({ kind: "interactive_ui", widget });
        }
      } catch (err) {
        console.warn("Invalid interactive-ui block skipped", err);
      }
      continue;
    }

    mdBuffer.push(currentLine);
    index += 1;
  }

  flushMarkdownBuffer(mdBuffer, output);

  return output;
}
