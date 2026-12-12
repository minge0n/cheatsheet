import {
  BookMarked,
  BookOpen,
  CircleAlert,
  ClipboardList,
  Languages,
  Library,
  type LucideIcon,
  Monitor,
  Moon,
  NotebookPen,
  Settings,
  Sun,
} from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { ClaudeSetupBanner } from "./components/claude-setup-banner";
import { ScratchpadDialog } from "./components/scratchpad-dialog";
import { Alert, AlertDescription } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { Separator } from "./components/ui/separator";
import { TooltipProvider } from "./components/ui/tooltip";
import { api } from "./lib/api";
import { errorMessage } from "./lib/format";
import { type TranslationKey, t } from "./lib/i18n";
import type { ClaudeSetupStatus, ThemePreference, UiLocale } from "./lib/types";
import { useResolvedTheme } from "./lib/use-resolved-theme";
import { cn } from "./lib/utils";
import { OnboardingPage } from "./pages/onboarding-page";
import { ProblemBankPage } from "./pages/problem-bank-page";
import { ScopesPage } from "./pages/scopes-page";
import { SettingsPage } from "./pages/settings-page";
import { StudyPage } from "./pages/study-page";
import { TextbooksPage } from "./pages/textbooks-page";

const NAV_ITEMS: Array<{ to: string; key: TranslationKey; icon: LucideIcon }> = [
  { to: "/textbooks", key: "navTextbooks", icon: Library },
  { to: "/scopes", key: "navExamScopes", icon: BookOpen },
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

function mobileNavLinkClass({ isActive }: { isActive: boolean }): string {
  return cn(
    "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] leading-tight transition-colors",
    isActive ? "font-medium text-foreground" : "text-muted-foreground active:text-foreground"
  );
}

function parseLocaleValue(value: string): UiLocale {
  return value === "en" ? "en" : "ko";
}

function parseThemeValue(value: string): ThemePreference {
  if (value === "light" || value === "dark") {
    return value;
  }

  return "system";
}

export function App(): ReactElement {
  const [locale, setLocale] = useState<UiLocale>("ko");
  const [theme, setTheme] = useState<ThemePreference>("system");
  const [claudeStatus, setClaudeStatus] = useState<ClaudeSetupStatus | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const [claudeError, setClaudeError] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const resolvedTheme = useResolvedTheme(theme);

  useEffect(() => {
    api
      .getUser()
      .then((user) => {
        setLocale(user.ui_locale);
        setTheme(user.theme);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const refreshClaude = useCallback(async (): Promise<void> => {
    setClaudeBusy(true);
    try {
      const status = await api.getClaudeStatus();
      setClaudeStatus(status);
      setClaudeError(null);
      if (status.authenticated) {
        setAuthUrl(null);
      }
    } catch (err) {
      setClaudeError(errorMessage(err));
    } finally {
      setClaudeBusy(false);
    }
  }, []);

  useEffect(() => {
    void refreshClaude();
  }, [refreshClaude]);

  const waitingForLogin = authUrl !== null && claudeStatus !== null && !claudeStatus.authenticated;

  useEffect(() => {
    if (!waitingForLogin) {
      return;
    }
    const timer = window.setInterval(() => {
      api
        .getClaudeStatus()
        .then((status) => {
          setClaudeStatus(status);
          if (status.authenticated) {
            setAuthUrl(null);
          }
        })
        .catch(() => undefined);
    }, 4000);

    return () => {
      window.clearInterval(timer);
    };
  }, [waitingForLogin]);

  async function handleLogin(): Promise<void> {
    setClaudeBusy(true);
    try {
      const attempt = await api.startClaudeLogin();
      setAuthUrl(attempt.auth_url);
      setClaudeError(attempt.started ? null : attempt.message);
    } catch (err) {
      setClaudeError(errorMessage(err));
    } finally {
      setClaudeBusy(false);
    }
  }

  async function handleSubmitOauthCode(code: string): Promise<void> {
    setClaudeBusy(true);
    try {
      const status = await api.submitClaudeLoginCode(code);
      setClaudeStatus(status);
      setClaudeError(null);
      if (status.authenticated) {
        setAuthUrl(null);
      }
    } catch (err) {
      setClaudeError(errorMessage(err));
    } finally {
      setClaudeBusy(false);
    }
  }

  async function handleLogout(): Promise<void> {
    setClaudeBusy(true);
    try {
      setClaudeStatus(await api.logoutClaude());
      setAuthUrl(null);
      setClaudeError(null);
    } catch (err) {
      setClaudeError(errorMessage(err));
    } finally {
      setClaudeBusy(false);
    }
  }

  async function handleSaveApiKey(apiKey: string): Promise<void> {
    setClaudeBusy(true);
    try {
      setClaudeStatus(await api.setClaudeApiKey(apiKey));
      setClaudeError(null);
    } catch (err) {
      setClaudeError(errorMessage(err));
    } finally {
      setClaudeBusy(false);
    }
  }

  function persistPreferences(nextLocale: UiLocale, nextTheme: ThemePreference): void {
    setLocale(nextLocale);
    setTheme(nextTheme);
    api.updatePreferences(nextLocale, nextTheme).catch(() => undefined);
  }

  const loadUserScratchpad = useCallback(() => api.getUserScratchpad(), []);
  const saveUserScratchpad = useCallback(
    (version: number, content: string) => api.updateUserScratchpad(version, content),
    []
  );

  const banner =
    claudeStatus === null ? null : (
      <ClaudeSetupBanner
        locale={locale}
        status={claudeStatus}
        authUrl={authUrl}
        busy={claudeBusy}
        onLoginClick={() => void handleLogin()}
        onRecheck={() => void refreshClaude()}
        onSaveApiKey={(apiKey) => void handleSaveApiKey(apiKey)}
        onSubmitOauthCode={(code) => void handleSubmitOauthCode(code)}
      />
    );
  const ActiveThemeIcon = THEME_ICONS[theme];
  const authenticated = claudeStatus !== null && claudeStatus.authenticated;

  return (
    <TooltipProvider>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <header className="z-20 shrink-0 border-b border-border bg-background/85 backdrop-blur">
          <div className="flex h-14 items-center gap-4 px-4 lg:px-6">
            <NavLink to="/scopes" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="inline-flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <BookMarked className="size-4" aria-hidden="true" />
              </span>
              <span className="hidden sm:inline">{t(locale, "appName")}</span>
            </NavLink>
            <nav
              aria-label={t(locale, "mainNavigation")}
              className="hidden min-w-0 items-center gap-1 overflow-x-auto md:flex"
            >
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      "shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors",
                      isActive
                        ? "bg-muted font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )
                  }
                >
                  {t(locale, item.key)}
                </NavLink>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setMemoryOpen(true)}>
                <NotebookPen aria-hidden="true" />
                <span className="hidden md:inline">{t(locale, "globalMemory")}</span>
              </Button>
              <NavLink
                to="/settings"
                className={({ isActive }) =>
                  cn(
                    "hidden h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors md:inline-flex",
                    isActive
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )
                }
              >
                <Settings className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t(locale, "navSettings")}</span>
                {claudeStatus !== null ? (
                  <span
                    role="img"
                    aria-label={
                      authenticated ? t(locale, "claudeConnected") : t(locale, "claudeSetupNeeded")
                    }
                    className={cn(
                      "size-2 rounded-full",
                      authenticated ? "bg-emerald-500" : "bg-amber-500"
                    )}
                  />
                ) : null}
              </NavLink>
              <Separator orientation="vertical" className="hidden h-5 md:block" />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${t(locale, "localeLabel")} · ${t(locale, "themeLabel")}`}
                  >
                    <Languages aria-hidden="true" />
                    <span className="font-mono text-xs uppercase">{locale}</span>
                    <ActiveThemeIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuLabel>{t(locale, "localeLabel")}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={locale}
                    onValueChange={(value) => persistPreferences(parseLocaleValue(value), theme)}
                  >
                    <DropdownMenuRadioItem value="ko">
                      {t(locale, "languageKo")}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="en">
                      {t(locale, "languageEn")}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{t(locale, "themeLabel")}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={theme}
                    onValueChange={(value) => persistPreferences(locale, parseThemeValue(value))}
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
          </div>
          {!authenticated && banner !== null ? (
            <div className="px-4 pb-3 lg:px-6">{banner}</div>
          ) : null}
          {claudeError !== null ? (
            <div className="px-4 pb-3 lg:px-6">
              <Alert variant="destructive" className="py-2 text-xs">
                <CircleAlert aria-hidden="true" />
                <AlertDescription className="text-xs">{claudeError}</AlertDescription>
              </Alert>
            </div>
          ) : null}
        </header>

        <main className="min-h-0 flex-1">
          <Routes>
            <Route path="/" element={<Navigate to="/scopes" replace />} />
            <Route path="/textbooks" element={<TextbooksPage locale={locale} />} />
            <Route path="/scopes" element={<ScopesPage locale={locale} />} />
            <Route
              path="/scopes/:scopeId/onboarding"
              element={<OnboardingPage locale={locale} />}
            />
            <Route
              path="/scopes/:scopeId/study"
              element={<StudyPage locale={locale} resolvedTheme={resolvedTheme} />}
            />
            <Route path="/problem-bank" element={<ProblemBankPage locale={locale} />} />
            <Route
              path="/settings"
              element={
                <SettingsPage
                  locale={locale}
                  theme={theme}
                  claudeStatus={claudeStatus}
                  authUrl={authUrl}
                  claudeBusy={claudeBusy}
                  onLoginClick={() => void handleLogin()}
                  onSubmitOauthCode={(code) => void handleSubmitOauthCode(code)}
                  onLogoutClaude={() => void handleLogout()}
                  onRecheckClaude={() => void refreshClaude()}
                  onSaveApiKey={(apiKey) => void handleSaveApiKey(apiKey)}
                  onOpenUserMemory={() => setMemoryOpen(true)}
                  onSettingsSaved={(updated) => {
                    setLocale(updated.ui_locale);
                    setTheme(updated.theme);
                  }}
                />
              }
            />
            <Route path="*" element={<Navigate to="/scopes" replace />} />
          </Routes>
        </main>

        <nav
          data-testid="mobile-bottom-nav"
          aria-label={t(locale, "mainNavigation")}
          className="z-20 shrink-0 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        >
          <ul className="grid grid-cols-4">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;

              return (
                <li key={item.to} className="min-w-0">
                  <NavLink to={item.to} className={mobileNavLinkClass}>
                    <Icon className="size-5 shrink-0" aria-hidden="true" />
                    <span className="max-w-full truncate">{t(locale, item.key)}</span>
                  </NavLink>
                </li>
              );
            })}
            <li className="min-w-0">
              <NavLink to="/settings" className={mobileNavLinkClass}>
                <span className="relative inline-flex">
                  <Settings className="size-5 shrink-0" aria-hidden="true" />
                  {claudeStatus !== null ? (
                    <span
                      role="img"
                      aria-label={
                        authenticated
                          ? t(locale, "claudeConnected")
                          : t(locale, "claudeSetupNeeded")
                      }
                      className={cn(
                        "absolute -top-0.5 -right-1 size-2 rounded-full ring-2 ring-background",
                        authenticated ? "bg-emerald-500" : "bg-amber-500"
                      )}
                    />
                  ) : null}
                </span>
                <span className="max-w-full truncate">{t(locale, "navSettings")}</span>
              </NavLink>
            </li>
          </ul>
        </nav>

        <ScratchpadDialog
          locale={locale}
          open={memoryOpen}
          onOpenChange={setMemoryOpen}
          title={t(locale, "globalMemory")}
          load={loadUserScratchpad}
          save={saveUserScratchpad}
        />
      </div>
    </TooltipProvider>
  );
}
