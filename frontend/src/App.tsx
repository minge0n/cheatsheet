import { CircleAlert, Settings } from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useMatch } from "react-router";
import { AppSidebar, PRIMARY_NAV_ITEMS } from "./components/app-sidebar";
import { ClaudeSetupBanner } from "./components/claude-setup-banner";
import { ScratchpadDialog } from "./components/scratchpad-dialog";
import { Alert, AlertDescription } from "./components/ui/alert";
import { TooltipProvider } from "./components/ui/tooltip";
import { api } from "./lib/api";
import { errorMessage } from "./lib/format";
import { t } from "./lib/i18n";
import type { ClaudeSetupStatus, ExamScopeRecord, ThemePreference, UiLocale } from "./lib/types";
import { useResolvedTheme } from "./lib/use-resolved-theme";
import { cn } from "./lib/utils";
import { OnboardingPage } from "./pages/onboarding-page";
import { ProblemBankPage } from "./pages/problem-bank-page";
import { ScopesPage } from "./pages/scopes-page";
import { SettingsPage } from "./pages/settings-page";
import { StudyPage } from "./pages/study-page";
import { TextbooksPage } from "./pages/textbooks-page";

function mobileNavLinkClass({ isActive }: { isActive: boolean }): string {
  return cn(
    "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] leading-tight transition-colors",
    isActive ? "font-medium text-foreground" : "text-muted-foreground active:text-foreground"
  );
}

export function App(): ReactElement {
  const location = useLocation();
  const [locale, setLocale] = useState<UiLocale>("ko");
  const [theme, setTheme] = useState<ThemePreference>("system");
  const [claudeStatus, setClaudeStatus] = useState<ClaudeSetupStatus | null>(null);
  const [scopes, setScopes] = useState<Array<ExamScopeRecord>>([]);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const [claudeError, setClaudeError] = useState<string | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const resolvedTheme = useResolvedTheme(theme);
  const scopeWorkspaceMatch = useMatch("/scopes/:scopeId/*");
  const inScopeWorkspace = scopeWorkspaceMatch !== null;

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

  const pathname = location.pathname;

  useEffect(() => {
    let cancelled = false;
    if (pathname.length >= 0) {
      api
        .listExamScopes()
        .then((list) => {
          if (!cancelled) {
            setScopes(list);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [pathname]);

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
  const authenticated = claudeStatus !== null && claudeStatus.authenticated;
  const hasAttentionStrip = (!authenticated && banner !== null) || claudeError !== null;

  return (
    <TooltipProvider>
      <div className="flex h-dvh bg-background text-foreground">
        {inScopeWorkspace ? null : (
          <AppSidebar
            locale={locale}
            theme={theme}
            claudeStatus={claudeStatus}
            scopes={scopes}
            onOpenMemory={() => setMemoryOpen(true)}
            onChangePreferences={persistPreferences}
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {hasAttentionStrip ? (
            <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 py-2.5 lg:px-8">
              {!authenticated && banner !== null ? banner : null}
              {claudeError !== null ? (
                <Alert variant="destructive" className="py-2 text-xs">
                  <CircleAlert aria-hidden="true" />
                  <AlertDescription className="text-xs">{claudeError}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}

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
                element={
                  <StudyPage
                    locale={locale}
                    resolvedTheme={resolvedTheme}
                    theme={theme}
                    onChangePreferences={persistPreferences}
                    onOpenUserMemory={() => setMemoryOpen(true)}
                  />
                }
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

          {inScopeWorkspace ? null : (
            <nav
              data-testid="mobile-bottom-nav"
              aria-label={t(locale, "mainNavigation")}
              className="z-20 shrink-0 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
            >
              <ul className="grid grid-cols-4">
                {PRIMARY_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;

                  return (
                    <li key={item.to} className="min-w-0">
                      <NavLink
                        to={item.to}
                        end={item.to === "/scopes"}
                        className={mobileNavLinkClass}
                      >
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
                            authenticated
                              ? "bg-foreground"
                              : "border border-foreground/60 bg-background"
                          )}
                        />
                      ) : null}
                    </span>
                    <span className="max-w-full truncate">{t(locale, "navSettings")}</span>
                  </NavLink>
                </li>
              </ul>
            </nav>
          )}
        </div>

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
