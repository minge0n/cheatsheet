import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useMemo, useState } from "react";
import { type TranslationKey, t } from "../lib/i18n";
import {
  buildSectionTree,
  expandableSectionIds,
  maxTreeLevel,
  type SectionHierarchy,
  type SectionTreeNode,
  visibleTreeRows,
} from "../lib/section-tree";
import type { TextbookSectionRecord, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import { ScrollArea } from "./ui/scroll-area";
import { Switch } from "./ui/switch";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";

const DEPTH_OPTIONS: Array<{ level: number; key: TranslationKey }> = [
  { level: 1, key: "depth1Chapters" },
  { level: 2, key: "depth2Sections" },
  { level: 3, key: "depth3Subsections" },
];

function indentClass(level: number): string {
  if (level <= 1) {
    return "";
  }

  return level === 2 ? "pl-6" : "pl-12";
}

export function formatSectionLabel(section: TextbookSectionRecord): string {
  return section.chapter_label.length > 0
    ? `${section.chapter_label} · ${section.title}`
    : section.title;
}

export function formatPageRange(locale: UiLocale, section: TextbookSectionRecord): string | null {
  if (section.start_page === null) {
    return null;
  }
  const end =
    section.end_page !== null && section.end_page !== section.start_page
      ? `–${section.end_page}`
      : "";

  return `${t(locale, "pagesLabel")} ${section.start_page}${end}`;
}

export function SectionDepthTree({
  locale,
  hierarchy,
  renderNode,
  defaultDepth = 2,
  className,
  viewportClassName,
}: {
  locale: UiLocale;
  hierarchy: SectionHierarchy;
  renderNode: (node: SectionTreeNode) => ReactNode;
  defaultDepth?: number;
  className?: string;
  viewportClassName?: string;
}): ReactElement {
  const switchId = useId();
  const [depth, setDepth] = useState(defaultDepth);
  const [showAuxiliary, setShowAuxiliary] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const roots = useMemo(
    () => buildSectionTree(hierarchy, showAuxiliary),
    [hierarchy, showAuxiliary]
  );
  const maxLevel = maxTreeLevel(roots);
  const options = DEPTH_OPTIONS.filter((option) => option.level === 1 || option.level <= maxLevel);
  const activeDepth = Math.min(depth, options.length);
  const expandable = expandableSectionIds(roots, activeDepth);
  const rows = visibleTreeRows(roots, activeDepth, expanded);

  function toggleExpanded(sectionId: string): void {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }

      return next;
    });
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-2.5", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {options.length > 1 ? (
          <Tabs value={String(activeDepth)} onValueChange={(value) => setDepth(Number(value))}>
            <TabsList aria-label={t(locale, "depthFilterLabel")}>
              {options.map((option) => (
                <TabsTrigger key={option.level} value={String(option.level)}>
                  {t(locale, option.key)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
        {expandable.length > 0 ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => setExpanded(new Set(expandable))}
            >
              <ChevronsUpDown aria-hidden="true" />
              {t(locale, "expandAllChapters")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => setExpanded(new Set())}
            >
              <ChevronsDownUp aria-hidden="true" />
              {t(locale, "collapseAllChapters")}
            </Button>
          </div>
        ) : null}
        <div className="flex items-center gap-2 sm:ml-auto">
          <Switch id={switchId} checked={showAuxiliary} onCheckedChange={setShowAuxiliary} />
          <Label
            htmlFor={switchId}
            className="cursor-pointer text-xs font-normal text-muted-foreground"
          >
            {t(locale, "showAuxiliarySections")}
          </Label>
        </div>
      </div>
      <ScrollArea className="min-h-0" viewportClassName={viewportClassName}>
        <ul className="flex flex-col gap-0.5 pr-3">
          {rows.map((node) => {
            const canExpand = node.children.length > 0 && node.level < activeDepth;
            const isOpen = expanded.has(node.section.id);
            const pageRange = formatPageRange(locale, node.section);

            return (
              <li
                key={node.section.id}
                className={cn("flex min-w-0 items-start gap-1.5 py-0.5", indentClass(node.level))}
              >
                {canExpand ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6 text-muted-foreground"
                    aria-expanded={isOpen}
                    aria-label={t(locale, isOpen ? "collapseChapter" : "expandChapter")}
                    onClick={() => toggleExpanded(node.section.id)}
                  >
                    {isOpen ? (
                      <ChevronDown aria-hidden="true" />
                    ) : (
                      <ChevronRight aria-hidden="true" />
                    )}
                  </Button>
                ) : (
                  <span className="size-6 shrink-0" aria-hidden="true" />
                )}
                <div className="flex min-h-6 min-w-0 flex-1 items-center">{renderNode(node)}</div>
                {pageRange !== null ? (
                  <span className="shrink-0 pt-1 text-xs text-muted-foreground tabular-nums">
                    {pageRange}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </div>
  );
}
