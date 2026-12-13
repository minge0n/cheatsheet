import {
  BookMarked,
  BookOpen,
  ClipboardList,
  Languages,
  Library,
  Loader2,
  type LucideIcon,
  Monitor,
  Moon,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sun,
} from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { Link, NavLink, useLocation, useMatch } from "react-router";
import { type TranslationKey, t } from "../lib/i18n";
import type { ClaudeSetupStatus, ExamScopeRecord, ThemePreference, UiLocale } from "../lib/types";
import { cn } from "../lib/utils";
import { TooltipIconButton } from "./tooltip-icon-button";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type SidebarMode = "expanded" | "rail";

export type AppSidebarProps = {
  locale: UiLocale;
  theme: ThemePreference;
  claudeStatus: ClaudeSetupStatus | null;
  scopes: Array<ExamScopeRecord>;
  onOpenMemory: () => void;
  onChangePreferences: (nextLocale: UiLocale, nextTheme: ThemePreference) => void;
};

export const PRIMARY_NAV_ITEMS: Array<{ to: string; key: TranslationKey; icon: LucideIcon }> = [
  { to: "/scopes", key: "navExamScopes", icon: BookOpen },
  { to: "/textbooks", key: "navTextbooks", icon: Library },
  { to: "/problem-bank", key: "navProblemBank", icon: ClipboardList },
];

const THEME_ICONS: Record<ThemePreference, LucideIcon> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

const THEME_OPTIONS: Array<{ value: ThemePreference; key: TranslationKey }> = [
  { value: "light", key: "themeLight" },
  { value: "dark", key: "themeDark" },
  { value: "system", key: "themeSystem" },
];

function parseLocaleValue(value: string): UiLocale {
  return value === "en" ? "en" : "ko";
}

function parseThemeValue(value: string): ThemePreference {
  if (value === "light" || value === "dark") {
    return value;
  }

  return "system";
}

function readStoredMode(key: string, fallback: SidebarMode): SidebarMode {
  if (
    typeof window === "undefined" ||
    typeof window.localStorage !== "object" ||
    window.localStorage === null ||
    typeof window.localStorage.getItem !== "function"
  ) {
    return fallback;
  }
  const raw = window.localStorage.getItem(key);
  if (raw === "expanded" || raw === "rail") {
    return raw;
  }

  return fallback;
}

function writeStoredMode(key: string, mode: SidebarMode): void {
  if (
    typeof window === "undefined" ||
    typeof window.localStorage !== "object" ||
    window.localStorage === null ||
    typeof window.localStorage.setItem !== "function"
  ) {
    return;
  }
  window.localStorage.setItem(key, mode);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }

  return target.isContentEditable;
}

export function AppSidebar({
  locale,
  theme,
  claudeStatus,
  scopes,
  onOpenMemory,
  onChangePreferences,
}: AppSidebarProps): ReactElement {
  const location = useLocation();
  const studyMatch = useMatch("/scopes/:scopeId/study");
  const isStudyRoute = studyMatch !== null;
  const storageKey = isStudyRoute ? "cs.sidebar.study" : "cs.sidebar.default";

  const [defaultMode, setDefaultMode] = useState<SidebarMode>(() =>
    readStoredMode("cs.sidebar.default", "expanded")
  );
  const [studyMode, setStudyMode] = useState<SidebarMode>(() =>
    readStoredMode("cs.sidebar.study", "rail")
  );

  const mode = isStudyRoute ? studyMode : defaultMode;

  const toggleMode = useCallback((): void => {
    const next: SidebarMode = mode === "expanded" ? "rail" : "expanded";
    writeStoredMode(storageKey, next);
    if (isStudyRoute) {
      setStudyMode(next);
    } else {
      setDefaultMode(next);
    }
  }, [mode, storageKey, isStudyRoute]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key !== "\\" && event.key.toLowerCase() !== "b") {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }
      event.preventDefault();
      toggleMode();
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [toggleMode]);

  const ActiveThemeIcon = THEME_ICONS[theme];
  const authenticated = claudeStatus !== null && claudeStatus.authenticated;
  const isRail = mode === "rail";

  return (
    <aside
      data-testid="app-sidebar"
      data-mode={mode}
      className={cn(
        "hidden h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out md:flex",
        isRail ? "w-14" : "w-60"
      )}
    >
      <div
        className={cn(
          "flex h-12 shrink-0 items-center border-b border-sidebar-border",
          isRail ? "justify-center px-0" : "gap-2 px-3"
        )}
      >
        {isRail ? (
          <TooltipIconButton
            label={t(locale, "expandSidebar")}
            size="icon"
            onClick={toggleMode}
            className="size-9 text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
          >
            <PanelLeftOpen aria-hidden="true" className="size-4" />
          </TooltipIconButton>
        ) : (
          <>
            <NavLink
              to="/scopes"
              className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
            >
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
                <BookMarked className="size-3.5" aria-hidden="true" />
              </span>
              <span className="truncate">{t(locale, "appName")}</span>
            </NavLink>
            <TooltipIconButton
              label={t(locale, "collapseSidebar")}
              size="icon-sm"
              onClick={toggleMode}
              className="ml-auto text-muted-foreground hover:text-foreground"
            >
              <PanelLeftClose aria-hidden="true" className="size-4" />
            </TooltipIconButton>
          </>
        )}
      </div>

      <nav
        aria-label={t(locale, "mainNavigation")}
        className={cn("flex flex-col pt-2.5", isRail ? "items-center gap-1 px-0" : "gap-0.5 px-2")}
      >
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const label = t(locale, item.key);
          const link = (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/scopes"}
              aria-label={isRail ? label : undefined}
              className={({ isActive }) =>
                cn(
                  "flex items-center rounded-md text-[13px] transition-colors",
                  isRail ? "size-9 justify-center p-0" : "h-8 gap-2.5 px-2.5",
                  isActive
                    ? "bg-foreground/[0.07] font-medium text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                )
              }
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {!isRail ? <span className="truncate">{label}</span> : null}
            </NavLink>
          );

          if (!isRail) {
            return link;
          }

          return (
            <Tooltip key={item.to}>
              <TooltipTrigger asChild>{link}</TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          );
        })}
      </nav>

      {!isRail ? (
        <div className="mt-5 flex min-h-0 flex-1 flex-col px-2">
          <div className="flex h-7 items-center justify-between px-2.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t(locale, "myScopesHeading")}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  asChild
                  variant="ghost"
                  size="icon-sm"
                  className="size-6 text-muted-foreground hover:text-foreground"
                >
                  <Link to="/scopes?new=1" aria-label={t(locale, "createExamScope")}>
                    <Plus aria-hidden="true" className="size-3.5" />
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">{t(locale, "createExamScope")}</TooltipContent>
            </Tooltip>
          </div>
          <div className="mt-0.5 flex-1 overflow-y-auto">
            {scopes.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-muted-foreground/75">
                {t(locale, "scopesEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-0.5">
                {scopes.slice(0, 12).map((scope) => {
                  const dest =
                    scope.generation_status === "ready" || scope.onboarding_completed
                      ? `/scopes/${scope.id}/study`
                      : `/scopes/${scope.id}/onboarding`;
                  const active = location.pathname.startsWith(`/scopes/${scope.id}/`);

                  return (
                    <li key={scope.id}>
                      <Link
                        to={dest}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-7 items-center gap-2 rounded-md px-2.5 text-[13px] transition-colors",
                          active
                            ? "bg-foreground/[0.07] font-medium text-foreground"
                            : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                        )}
                      >
                        {scope.generation_status === "generating" ? (
                          <Loader2
                            aria-hidden="true"
                            className="size-3 shrink-0 animate-spin text-warning"
                          />
                        ) : scope.generation_status === "failed" ? (
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-destructive"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-foreground/25"
                          />
                        )}
                        <span className="truncate">{scope.title}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      <div
        className={cn(
          "mt-auto flex flex-col border-t border-sidebar-border",
          isRail ? "items-center gap-1 px-0 py-2.5" : "gap-0.5 p-2"
        )}
      >
        {isRail ? (
          <TooltipIconButton
            label={t(locale, "globalMemory")}
            size="icon"
            onClick={onOpenMemory}
            className="size-9 text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
          >
            <NotebookPen aria-hidden="true" className="size-4" />
          </TooltipIconButton>
        ) : (
          <button
            type="button"
            onClick={onOpenMemory}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground"
          >
            <NotebookPen className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{t(locale, "globalMemory")}</span>
          </button>
        )}

        {(() => {
          const settingsLabel = t(locale, "navSettings");
          const settingsLink = (
            <NavLink
              to="/settings"
              aria-label={isRail ? settingsLabel : undefined}
              className={({ isActive }) =>
                cn(
                  "relative flex items-center rounded-md text-[13px] transition-colors",
                  isRail ? "size-9 justify-center p-0" : "h-8 gap-2.5 px-2.5",
                  isActive
                    ? "bg-foreground/[0.07] font-medium text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                )
              }
            >
              <Settings className="size-4 shrink-0" aria-hidden="true" />
              {claudeStatus !== null && isRail ? (
                <span
                  role="img"
                  aria-label={
                    authenticated ? t(locale, "claudeConnected") : t(locale, "claudeSetupNeeded")
                  }
                  className={cn(
                    "absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-sidebar",
                    authenticated ? "bg-success" : "bg-warning"
                  )}
                />
              ) : null}
              {!isRail ? <span className="truncate">{settingsLabel}</span> : null}
              {claudeStatus !== null && !isRail ? (
                <span
                  role="img"
                  aria-label={
                    authenticated ? t(locale, "claudeConnected") : t(locale, "claudeSetupNeeded")
                  }
                  className={cn(
                    "ml-auto size-2 shrink-0 rounded-full",
                    authenticated ? "bg-success" : "bg-warning"
                  )}
                />
              ) : null}
            </NavLink>
          );

          if (!isRail) {
            return settingsLink;
          }

          return (
            <Tooltip>
              <TooltipTrigger asChild>{settingsLink}</TooltipTrigger>
              <TooltipContent side="right">{settingsLabel}</TooltipContent>
            </Tooltip>
          );
        })()}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size={isRail ? "icon" : "sm"}
              aria-label={`${t(locale, "localeLabel")} · ${t(locale, "themeLabel")}`}
              className={cn(
                "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                isRail ? "size-9 justify-center p-0" : "h-8 w-full justify-start gap-2.5 px-2.5"
              )}
            >
              <ActiveThemeIcon className="size-4 shrink-0" aria-hidden="true" />
              {!isRail ? (
                <>
                  <span className="text-[13px]">{t(locale, "themeLabel")}</span>
                  <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] uppercase">
                    <Languages className="size-3" aria-hidden="true" />
                    {locale}
                  </span>
                </>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isRail ? "right" : "top"} align="start" className="w-48">
            <DropdownMenuLabel>{t(locale, "localeLabel")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={locale}
              onValueChange={(value) => onChangePreferences(parseLocaleValue(value), theme)}
            >
              <DropdownMenuRadioItem value="ko">{t(locale, "languageKo")}</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="en">{t(locale, "languageEn")}</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t(locale, "themeLabel")}</DropdownMenuLabel>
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
      </div>
    </aside>
  );
}
