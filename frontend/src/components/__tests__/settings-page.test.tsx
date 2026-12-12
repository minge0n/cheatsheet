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
      pages_per_chunk: 8,
      extraction_model: "sonnet",
      tutor_model: "default",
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

    const concurrencyInput = screen.getByLabelText(/병렬 추출 동시 워커 수/);
    await user.clear(concurrencyInput);
    await user.type(concurrencyInput, "10");

    await user.click(screen.getByRole("button", { name: /설정 저장/ }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalled();
    });
    const savedArg = updateSpy.mock.calls[0];
    if (savedArg === undefined) {
      throw new Error("Expected updateSettings call");
    }
    expect(savedArg[0].extraction_concurrency).toBe(10);
    expect(onSettingsSaved).toHaveBeenCalledTimes(1);

    getSpy.mockRestore();
    updateSpy.mockRestore();
  });
});
