import {
  type ComponentPropsWithoutRef,
  createElement,
  type ReactElement,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "../lib/utils";

export type MathMarkdownProps = {
  markdown: string;
  compact?: boolean;
  className?: string;
};

const REHYPE_KATEX_PLUGINS: NonNullable<Parameters<typeof ReactMarkdown>[0]["rehypePlugins"]> = [
  [rehypeKatex, { strict: false }],
];

const ALLOWED_SVG_TAGS: Record<string, string> = {
  svg: "svg",
  g: "g",
  defs: "defs",
  marker: "marker",
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  stop: "stop",
  clippath: "clipPath",
  pattern: "pattern",
  mask: "mask",
  path: "path",
  rect: "rect",
  circle: "circle",
  ellipse: "ellipse",
  line: "line",
  polyline: "polyline",
  polygon: "polygon",
  text: "text",
  tspan: "tspan",
  title: "title",
  desc: "desc",
};

const SPECIAL_SVG_ATTRS: Record<string, string> = {
  class: "className",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  markerwidth: "markerWidth",
  markerheight: "markerHeight",
  markerunits: "markerUnits",
  refx: "refX",
  refy: "refY",
  patternunits: "patternUnits",
  gradientunits: "gradientUnits",
  gradienttransform: "gradientTransform",
  spreadmethod: "spreadMethod",
  clippathunits: "clipPathUnits",
  maskunits: "maskUnits",
  pathlength: "pathLength",
  startoffset: "startOffset",
  textlength: "textLength",
  lengthadjust: "lengthAdjust",
  "xlink:href": "xlinkHref",
  "xml:space": "xmlSpace",
};

function kebabToCamel(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function normalizeSvgAttrName(rawName: string): string | null {
  const lower = rawName.toLowerCase();
  if (lower.startsWith("on") || lower === "xmlns" || lower === "xmlns:xlink") {
    return null;
  }
  const mapped = SPECIAL_SVG_ATTRS[lower];
  if (mapped !== undefined) {
    return mapped;
  }
  if (rawName.startsWith("data-") || rawName.startsWith("aria-")) {
    return rawName;
  }
  if (rawName.includes("-")) {
    return kebabToCamel(lower);
  }

  return rawName;
}

function parseInlineStyleObject(rawStyle: string): Record<string, string> | null {
  if (/javascript:|expression\s*\(|url\s*\(\s*['"]?\s*(?!#)/i.test(rawStyle)) {
    return null;
  }
  const styleObj: Record<string, string> = {};
  for (const decl of rawStyle.split(";")) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx <= 0) {
      continue;
    }
    const prop = decl.slice(0, colonIdx).trim();
    const val = decl.slice(colonIdx + 1).trim();
    if (prop.length === 0 || val.length === 0) {
      continue;
    }
    const reactProp = prop.startsWith("--") ? prop : kebabToCamel(prop.toLowerCase());
    styleObj[reactProp] = val;
  }

  return Object.keys(styleObj).length > 0 ? styleObj : null;
}

function convertDomSvgNode(node: Node, keyPrefix: string, isRoot: boolean): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  if (!(node instanceof Element)) {
    return null;
  }
  const canonicalTag = ALLOWED_SVG_TAGS[node.tagName.toLowerCase()];
  if (canonicalTag === undefined) {
    return null;
  }

  const props: Record<string, unknown> = { key: keyPrefix };
  for (const attr of Array.from(node.attributes)) {
    const lowerName = attr.name.toLowerCase();
    if (lowerName === "style") {
      const parsedStyle = parseInlineStyleObject(attr.value);
      if (parsedStyle !== null) {
        props.style = parsedStyle;
      }
      continue;
    }
    if (lowerName === "href" || lowerName === "xlink:href") {
      if (!attr.value.trim().startsWith("#")) {
        continue;
      }
    }
    if (/javascript:/i.test(attr.value)) {
      continue;
    }
    const reactAttr = normalizeSvgAttrName(attr.name);
    if (reactAttr === null) {
      continue;
    }
    props[reactAttr] = attr.value;
  }

  if (isRoot) {
    const existingClass = typeof props.className === "string" ? props.className : "";
    props.className = cn(
      "mx-auto block h-auto max-h-[420px] w-full max-w-full text-foreground",
      existingClass
    );
  }

  const childNodes: Array<ReactNode> = [];
  const rawChildren = Array.from(node.childNodes);
  for (let idx = 0; idx < rawChildren.length; idx += 1) {
    const child = rawChildren[idx];
    if (child === undefined) {
      continue;
    }
    const converted = convertDomSvgNode(child, `${keyPrefix}-${idx}`, false);
    if (converted !== null) {
      childNodes.push(converted);
    }
  }

  return createElement(canonicalTag, props, ...childNodes);
}

function renderSanitizedSvgDiagram(rawSource: string): ReactElement | null {
  const trimmed = rawSource.trim();
  const lowered = trimmed.toLowerCase();
  if (!lowered.includes("<svg") || !lowered.includes("</svg>")) {
    return null;
  }
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(trimmed, "image/svg+xml");
  const hasXmlError = xmlDoc.querySelector("parsererror") !== null;
  const svgElement = hasXmlError
    ? parser.parseFromString(trimmed, "text/html").querySelector("svg")
    : xmlDoc.querySelector("svg");

  if (svgElement === null) {
    return null;
  }
  const converted = convertDomSvgNode(svgElement, "svg-root", true);
  if (converted === null) {
    return null;
  }

  return (
    <figure className="markdown-diagram my-4 overflow-x-auto rounded-xl border border-border bg-card p-3.5 sm:p-4">
      {converted}
    </figure>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractHastText(node: unknown): string {
  if (!isRecord(node)) {
    return "";
  }
  if (node.type === "text" && typeof node.value === "string") {
    return node.value;
  }
  if (!Array.isArray(node.children)) {
    return "";
  }

  return node.children.map(extractHastText).join("");
}

function extractSvgSourceFromPreNode(node: unknown): string | null {
  if (!isRecord(node) || !Array.isArray(node.children)) {
    return null;
  }
  const firstChild: unknown = node.children[0];
  if (!isRecord(firstChild) || firstChild.tagName !== "code") {
    return null;
  }
  const properties = firstChild.properties;
  if (!isRecord(properties)) {
    return null;
  }
  const classNames = properties.className;
  const hasSvgLang =
    Array.isArray(classNames) &&
    classNames.some((item) => typeof item === "string" && item === "language-svg");
  if (!hasSvgLang) {
    return null;
  }

  return extractHastText(firstChild);
}

const MARKDOWN_COMPONENTS: Components = {
  pre({ node, children, ...props }: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) {
    const svgSource = extractSvgSourceFromPreNode(node);
    if (svgSource !== null) {
      const diagram = renderSanitizedSvgDiagram(svgSource);
      if (diagram !== null) {
        return diagram;
      }
    }

    return <pre {...props}>{children}</pre>;
  },
};

export function MathMarkdown({
  markdown,
  compact = false,
  className,
}: MathMarkdownProps): ReactElement {
  return (
    <div className={cn("markdown-body", compact ? "markdown-compact" : "", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={REHYPE_KATEX_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
