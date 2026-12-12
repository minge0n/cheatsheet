import { BookMarked, Languages, Monitor, Moon, NotebookPen, Settings, Sun } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { ClaudeSetupBanner } from "./components/claude-setup-banner";
import { ScratchpadDialog } from "./components/scratchpad-dialog";
import { Button } from "./components/ui/button";
import { api } from "./lib/api";
import { errorMessage } from "./lib/format";
import { t, type TranslationKey } from "./lib/i18n";
import type { ClaudeSetupStatus, ThemePreference, UiLocale } from "./lib/types";
import { useResolvedTheme } from "./lib/use-resolved-theme";
import { cn } from "./lib/utils";
import { OnboardingPage } from "./pages/onboarding-page";
import { ProblemBankPage } from "./pages/problem-bank-page";
import { ScopesPage } from "./pages/scopes-page";
import { SettingsPage } from "./pages/settings-page";
import { StudyPage } from "./pages/study-page";
import { TextbooksPage } from "./pages/textbooks-page";

const NAV_ITEMS: Array<{ to: string; key: TranslationKey }> = [
  { to: "/textbooks", key: "navTextbooks" },
  { to: "/scopes", key: "navExamScopes" },
  { to: "/problem-bank", key: "navProblemBank" },
];

const THEME_OPTIONS: Array<{ value: ThemePreference; key: TranslationKey; icon: typeof Sun }> = [
  { value: "light", key: "themeLight", icon: Sun },
  { value: "dark", key: "themeDark", icon: Moon },
  { value: "system", key: "themeSystem", icon: Monitor },
];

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
      />
    );
  const authenticated = claudeStatus !== null && claudeStatus.authenticated;

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="z-20 shrink-0 border-b border-border bg-background/85 backdrop-blur">
        <div className="flex h-14 items-center gap-4 px-4 lg:px-6">
          <NavLink to="/scopes" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="inline-flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <BookMarked className="size-4" aria-hidden="true" />
            </span>
            <span className="hidden sm:inline">{t(locale, "appName")}</span>
          </NavLink>
          <nav aria-label={t(locale, "mainNavigation")} className="flex min-w-0 items-center gap-1 overflow-x-auto">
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
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors",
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
            <Button
              variant="ghost"
              size="sm"
              onClick={() => persistPreferences(locale === "ko" ? "en" : "ko", theme)}
              aria-label={t(locale, "localeLabel")}
              title={t(locale, "localeLabel")}
            >
              <Languages aria-hidden="true" />
              <span className="font-mono text-xs">{locale === "ko" ? "EN" : "KO"}</span>
            </Button>
            <div
              role="radiogroup"
              aria-label={t(locale, "themeLabel")}
              className="inline-flex rounded-md border border-border bg-muted p-0.5"
            >
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const active = theme === option.value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={t(locale, option.key)}
                    title={t(locale, option.key)}
                    onClick={() => persistPreferences(locale, option.value)}
                    className={cn(
                      "inline-flex size-7 cursor-pointer items-center justify-center rounded transition-colors",
                      active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {!authenticated && banner !== null ? <div className="px-4 pb-3 lg:px-6">{banner}</div> : null}
        {claudeError !== null ? (
          <p role="alert" className="px-4 pb-2 text-xs text-destructive lg:px-6">
            {claudeError}
          </p>
        ) : null}
      </header>

      <main className="min-h-0 flex-1">
        <Routes>
          <Route path="/" element={<Navigate to="/scopes" replace />} />
          <Route path="/textbooks" element={<TextbooksPage locale={locale} />} />
          <Route path="/scopes" element={<ScopesPage locale={locale} />} />
          <Route path="/scopes/:scopeId/onboarding" element={<OnboardingPage locale={locale} />} />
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

      <ScratchpadDialog
        locale={locale}
        open={memoryOpen}
        onOpenChange={setMemoryOpen}
        title={t(locale, "globalMemory")}
        load={loadUserScratchpad}
        save={saveUserScratchpad}
      />
    </div>
  );
}
