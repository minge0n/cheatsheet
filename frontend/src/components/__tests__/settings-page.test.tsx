import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { SettingsPage } from "../../pages/settings-page";

describe("SettingsPage", () => {
  it("displays Claude runtime details and saves parallel extraction & model settings", async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(api, "getSettings").mockResolvedValue({
      ui_locale: "ko",
      theme: "dark",
      default_output_language: "ko",
      default_preserve_english_terms: true,
      extraction_concurrency: 6,
      main_model: "opus",
      subagent_model: "sonnet",
      context_window_tokens: 800000,
    });
    const updateSpy = vi.spyOn(api, "updateSettings").mockImplementation(async (next) => next);
    const onSettingsSaved = vi.fn();

    render(
      <SettingsPage
        locale="ko"
        theme="dark"
        claudeStatus={{
          cli_installed: true,
          cli_version: "2.1.346 (Claude Code)",
          authenticated: true,
          auth_method: "claude.ai",
          email: "me@mingeon.me",
          subscription_type: "max",
          api_key_configured: false,
          setup_guidance: null,
        }}
        authUrl={null}
        claudeBusy={false}
        onLoginClick={vi.fn()}
        onSubmitOauthCode={vi.fn()}
        onLogoutClaude={vi.fn()}
        onRecheckClaude={vi.fn()}
        onSaveApiKey={vi.fn()}
        onOpenUserMemory={vi.fn()}
        onSettingsSaved={onSettingsSaved}
      />
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalled();
    });

    expect(screen.getByText(/2\.1\.346/)).toBeInTheDocument();
    expect(screen.getByText(/me@mingeon\.me/)).toBeInTheDocument();
    expect(screen.getByLabelText(/메인 오케스트레이터/)).toBeInTheDocument();
    expect(screen.getByLabelText(/병렬 서브에이전트 워커 모델/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/PDF 청크당 페이지 수/)).toBeNull();

    const concurrencyInput = screen.getByLabelText(/병렬 추출 동시 워커 수/);
    await user.clear(concurrencyInput);
    await user.type(concurrencyInput, "10");

    const contextWindowInput = screen.getByLabelText(/컨텍스트 자동 압축 임계값/);
    await user.clear(contextWindowInput);
    await user.type(contextWindowInput, "900000");

    await user.click(screen.getByRole("button", { name: /설정 저장/ }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalled();
    });
    const savedArg = updateSpy.mock.calls[0];
    if (savedArg === undefined) {
      throw new Error("Expected updateSettings call");
    }
    expect(savedArg[0].extraction_concurrency).toBe(10);
    expect(savedArg[0].main_model).toBe("opus");
    expect(savedArg[0].subagent_model).toBe("sonnet");
    expect(savedArg[0].context_window_tokens).toBe(900000);
    expect(savedArg[0]).not.toHaveProperty("pages_per_chunk");
    expect(savedArg[0]).not.toHaveProperty("extraction_model");
    expect(savedArg[0]).not.toHaveProperty("tutor_model");
    expect(onSettingsSaved).toHaveBeenCalledTimes(1);

    getSpy.mockRestore();
    updateSpy.mockRestore();
  });

  it("submits pasted OAuth authorization code and uses Radix Switch & Select controls", async () => {
    const user = userEvent.setup();
    const getSpy = vi.spyOn(api, "getSettings").mockResolvedValue({
      ui_locale: "ko",
      theme: "dark",
      default_output_language: "ko",
      default_preserve_english_terms: true,
      extraction_concurrency: 6,
      main_model: "default",
      subagent_model: "sonnet",
      context_window_tokens: 800000,
    });
    const onSubmitOauthCode = vi.fn();

    render(
      <SettingsPage
        locale="ko"
        theme="dark"
        claudeStatus={{
          cli_installed: true,
          cli_version: "2.1.346 (Claude Code)",
          authenticated: false,
          auth_method: null,
          email: null,
          subscription_type: null,
          api_key_configured: false,
          setup_guidance: "Sign in",
          claude_config_dir: "/app/storage/claude-auth",
          awaiting_oauth_code: true,
          pending_auth_url: "https://claude.ai/oauth/authorize?pkce=1",
        }}
        authUrl="https://claude.ai/oauth/authorize?pkce=1"
        claudeBusy={false}
        onLoginClick={vi.fn()}
        onSubmitOauthCode={onSubmitOauthCode}
        onLogoutClaude={vi.fn()}
        onRecheckClaude={vi.fn()}
        onSaveApiKey={vi.fn()}
        onOpenUserMemory={vi.fn()}
        onSettingsSaved={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalled();
    });

    expect(screen.getByRole("switch")).toBeInTheDocument();
    expect(screen.getAllByRole("combobox").length).toBeGreaterThanOrEqual(3);

    const codeInput = screen.getByPlaceholderText(/화면에 표시된 코드/);
    await user.type(codeInput, "oauth-code-xyz");
    await user.click(screen.getByRole("button", { name: /인증 코드 제출/ }));
    expect(onSubmitOauthCode).toHaveBeenCalledWith("oauth-code-xyz");

    getSpy.mockRestore();
  });
});
