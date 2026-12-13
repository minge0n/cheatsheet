import {
  ArrowLeft,
  Loader2,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { t } from "../lib/i18n";
import { readStoredValue, writeStoredValue } from "../lib/local-storage";
import type { ExamScopeRecord, StudyUnitView, ThemePreference, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { parseThemeValue, THEME_ICONS, THEME_OPTIONS } from "./app-sidebar";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Progress } from "./ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const SCOPE_SIDEBAR_STORAGE_KEY = "cs.sidebar.scope";

const OUTPUT_LANGUAGE_LABELS: Record<ExamScopeRecord["output_language"], string> = {
  ko: "한국어",
  en: "English",
};

const RAIL_ITEM =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-lg p-0 text-[13px] text-muted-foreground outline-none transition-colors duration-150 hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

const RAIL_UNIT_ACTIVE =
  "aria-[current=true]:bg-foreground aria-[current=true]:text-background aria-[current=true]:hover:bg-foreground aria-[current=true]:hover:text-background";

const EXPANDED_ACTION =
  "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground outline-none transition-colors duration-150 hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

export type ScopeSidebarProps = {
  locale: UiLocale;
  scope: ExamScopeRecord;
  units: Array<StudyUnitView>;
  activeUnitId: string | null;
  onSelectUnit: (unitId: string) => void;
  onOpenExamScratchpad: () => void;
  onOpenUserMemory?: () => void;
  onRegenerateScope?: () => void;
  theme?: ThemePreference;
  onChangePreferences?: (nextLocale: UiLocale, nextTheme: ThemePreference) => void;
};

function unitNumber(unit: StudyUnitView): string {
  return String(unit.unit_index + 1).padStart(2, "0");
}

function generationPercent(scope: ExamScopeRecord): number {
  const total = scope.total_units === undefined ? 0 : scope.total_units;
  if (total <= 0) {
    return 12;
  }
  const completed = scope.completed_units === undefined ? 0 : scope.completed_units;

  return Math.min(100, Math.round((completed / total) * 100));
}

function readStoredCollapsed(): boolean {
  return readStoredValue(SCOPE_SIDEBAR_STORAGE_KEY) === "rail";
}

export function ScopeSidebar(props: ScopeSidebarProps): ReactElement {
  const { locale } = props;
  const [collapsed, setCollapsed] = useState(readStoredCollapsed);

  function toggleCollapsed(): void {
    const next = !collapsed;
    writeStoredValue(SCOPE_SIDEBAR_STORAGE_KEY, next ? "rail" : "expanded");
    setCollapsed(next);
  }

  return (
    <aside
      data-testid="scope-sidebar"
      data-mode={collapsed ? "rail" : "expanded"}
      className={cn(
        "hidden h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out md:flex",
        collapsed ? "w-14" : "w-64"
      )}
    >
      {collapsed ? (
        <ScopeSidebarRail {...props} onToggle={toggleCollapsed} />
      ) : (
        <>
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-sidebar-border px-2">
            <BackToScopesLink locale={locale} />
            <TooltipIconButton
              label={t(locale, "collapseSidebar")}
              size="icon-sm"
              onClick={toggleCollapsed}
              className="ml-auto text-muted-foreground hover:text-foreground"
            >
              <PanelLeftClose aria-hidden="true" className="size-4" />
            </TooltipIconButton>
          </div>
          <ScopeSidebarBody {...props} />
        </>
      )}
    </aside>
  );
}

export function ScopeSidebarDrawer({
  open,
  onOpenChange,
  ...props
}: ScopeSidebarProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      side="left"
      title={t(props.locale, "unitsLabel")}
      closeLabel={t(props.locale, "close")}
      className="bg-sidebar"
    >
      <div className="-mx-4 -mt-4 flex h-full min-h-0 flex-col sm:-mx-5">
        <div className="px-2 pt-2">
          <BackToScopesLink locale={props.locale} />
        </div>
        <ScopeSidebarBody
          {...props}
          onSelectUnit={(unitId) => {
            props.onSelectUnit(unitId);
            onOpenChange(false);
          }}
        />
      </div>
    </Dialog>
  );
}

function BackToScopesLink({ locale }: { locale: UiLocale }): ReactElement {
  return (
    <Link
      to="/scopes"
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
      <span>{t(locale, "backToScopes")}</span>
    </Link>
  );
}

function ScopeSidebarBody({
  locale,
  scope,
  units,
  activeUnitId,
  onSelectUnit,
  onOpenExamScratchpad,
  onOpenUserMemory,
  onRegenerateScope,
  theme,
  onChangePreferences,
}: ScopeSidebarProps): ReactElement {
  const generating = scope.generation_status === "generating";

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-4 pb-3">
        <p className="text-sm leading-snug font-semibold tracking-tight text-pretty text-foreground">
          {scope.title}
        </p>
        <span className="inline-flex w-fit items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
          {OUTPUT_LANGUAGE_LABELS[scope.output_language]}
        </span>
        {generating ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-1.5 pt-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <Loader2
                  className="size-3.5 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                {t(locale, "generatingUnitsProgress")}
              </span>
              {scope.total_units !== undefined && scope.total_units > 0 ? (
                <span className="font-mono text-muted-foreground tabular-nums">
                  {scope.completed_units === undefined ? 0 : scope.completed_units} /{" "}
                  {scope.total_units} {t(locale, "unitsCountSuffix")}
                </span>
              ) : null}
            </div>
            <Progress
              value={generationPercent(scope)}
              aria-label={t(locale, "generatingUnitsProgress")}
              className="h-1"
            />
          </div>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col px-2">
        <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
          {t(locale, "unitsLabel")}
        </p>
        <ul
          aria-label={t(locale, "unitsLabel")}
          className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-2"
        >
          {units.map((unit) => {
            const active = unit.id === activeUnitId;

            return (
              <li key={unit.id}>
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectUnit(unit.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-foreground/[0.07] font-medium text-foreground"
                      : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                  )}
                >
                  <span className="mt-px font-mono text-[11px] text-muted-foreground tabular-nums">
                    {unitNumber(unit)}
                  </span>
                  <span className="line-clamp-2 min-w-0 flex-1">{unit.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex shrink-0 flex-col gap-0.5 border-t border-sidebar-border p-2">
        <button type="button" onClick={onOpenExamScratchpad} className={EXPANDED_ACTION}>
          <NotebookPen aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{t(locale, "examMemory")}</span>
        </button>
        {onOpenUserMemory !== undefined ? (
          <button type="button" onClick={onOpenUserMemory} className={EXPANDED_ACTION}>
            <UserRound aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">{t(locale, "globalMemory")}</span>
          </button>
        ) : null}
        {onRegenerateScope !== undefined ? (
          <button
            type="button"
            onClick={onRegenerateScope}
            disabled={generating}
            className={EXPANDED_ACTION}
          >
            <RefreshCw aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">{t(locale, "regenerateScope")}</span>
          </button>
        ) : null}
        {theme !== undefined && onChangePreferences !== undefined ? (
          <ThemeMenu
            locale={locale}
            theme={theme}
            onChangePreferences={onChangePreferences}
            isRail={false}
          />
        ) : null}
      </div>
    </>
  );
}

function RailTooltip({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function ScopeSidebarRail({
  locale,
  scope,
  units,
  activeUnitId,
  onSelectUnit,
  onOpenExamScratchpad,
  onOpenUserMemory,
  onRegenerateScope,
  theme,
  onChangePreferences,
  onToggle,
}: ScopeSidebarProps & { onToggle: () => void }): ReactElement {
  const backLabel = t(locale, "backToScopes");

  return (
    <>
      <div className="flex shrink-0 flex-col items-center gap-1.5 py-2">
        <RailTooltip label={backLabel}>
          <Link to="/scopes" aria-label={backLabel} className={RAIL_ITEM}>
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Link>
        </RailTooltip>
        <RailTooltip label={t(locale, "expandSidebar")}>
          <button
            type="button"
            aria-label={t(locale, "expandSidebar")}
            onClick={onToggle}
            className={cn(RAIL_ITEM, "cursor-pointer")}
          >
            <PanelLeftOpen aria-hidden="true" className="size-4" />
          </button>
        </RailTooltip>
      </div>

      <RailDivider />

      <ul
        aria-label={t(locale, "unitsLabel")}
        className="flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto py-3"
      >
        {units.map((unit) => {
          const label = `${unit.unit_index + 1}. ${unit.title}`;

          return (
            <li key={unit.id}>
              <RailTooltip label={label}>
                <button
                  type="button"
                  aria-label={label}
                  aria-current={unit.id === activeUnitId ? "true" : undefined}
                  onClick={() => onSelectUnit(unit.id)}
                  className={cn(
                    RAIL_ITEM,
                    RAIL_UNIT_ACTIVE,
                    "cursor-pointer font-mono text-xs tabular-nums"
                  )}
                >
                  {unit.unit_index + 1}
                </button>
              </RailTooltip>
            </li>
          );
        })}
      </ul>

      <RailDivider />

      <div className="flex shrink-0 flex-col items-center gap-1.5 py-3">
        <RailTooltip label={t(locale, "examMemory")}>
          <button
            type="button"
            aria-label={t(locale, "examMemory")}
            onClick={onOpenExamScratchpad}
            className={cn(RAIL_ITEM, "cursor-pointer")}
          >
            <NotebookPen aria-hidden="true" className="size-4" />
          </button>
        </RailTooltip>
        {onOpenUserMemory !== undefined ? (
          <RailTooltip label={t(locale, "globalMemory")}>
            <button
              type="button"
              aria-label={t(locale, "globalMemory")}
              onClick={onOpenUserMemory}
              className={cn(RAIL_ITEM, "cursor-pointer")}
            >
              <UserRound aria-hidden="true" className="size-4" />
            </button>
          </RailTooltip>
        ) : null}
        {onRegenerateScope !== undefined ? (
          <RailTooltip label={t(locale, "regenerateScope")}>
            <button
              type="button"
              aria-label={t(locale, "regenerateScope")}
              onClick={onRegenerateScope}
              disabled={scope.generation_status === "generating"}
              className={cn(
                RAIL_ITEM,
                "cursor-pointer disabled:pointer-events-none disabled:opacity-50"
              )}
            >
              <RefreshCw aria-hidden="true" className="size-4" />
            </button>
          </RailTooltip>
        ) : null}
        {theme !== undefined && onChangePreferences !== undefined ? (
          <ThemeMenu
            locale={locale}
            theme={theme}
            onChangePreferences={onChangePreferences}
            isRail={true}
          />
        ) : null}
      </div>
    </>
  );
}

function RailDivider(): ReactElement {
  return <div aria-hidden="true" className="mx-auto h-px w-6 shrink-0 bg-sidebar-border" />;
}

function ThemeMenu({
  locale,
  theme,
  onChangePreferences,
  isRail,
}: {
  locale: UiLocale;
  theme: ThemePreference;
  onChangePreferences: (nextLocale: UiLocale, nextTheme: ThemePreference) => void;
  isRail: boolean;
}): ReactElement {
  const ActiveIcon = THEME_ICONS[theme];
  const label = t(locale, "themeLabel");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={isRail ? "icon" : "sm"}
          aria-label={label}
          className={cn(
            "font-normal active:scale-100",
            isRail ? RAIL_ITEM : cn(EXPANDED_ACTION, "justify-start")
          )}
        >
          <ActiveIcon aria-hidden="true" className="size-4 shrink-0" />
          {!isRail ? <span className="truncate">{label}</span> : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={isRail ? "right" : "top"} align="start" className="w-44">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => onChangePreferences(locale, parseThemeValue(value))}
        >
          {THEME_OPTIONS.map((option) => {
            const Icon = THEME_ICONS[option.value];

            return (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <Icon aria-hidden="true" />
                {t(locale, option.key)}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
