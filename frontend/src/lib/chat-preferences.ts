import { readStoredValue } from "./local-storage";
import type { EffortLevel, ModelChoice } from "./types";

export const CHAT_MODEL_STORAGE_KEY = "cheatsheet.chatModel";
export const CHAT_EFFORT_STORAGE_KEY = "cheatsheet.chatEffort";
export const CHAT_WIDTH_STORAGE_KEY = "cheatsheet.chatPanelWidth";

export const DEFAULT_CHAT_MODEL: ModelChoice = "opus";
export const DEFAULT_CHAT_EFFORT: EffortLevel = "high";
export const DEFAULT_CHAT_WIDTH = 420;
export const MIN_CHAT_WIDTH = 320;
export const MAX_CHAT_WIDTH = 760;
export const CHAT_WIDTH_STEP = 24;

export const CHAT_MODEL_OPTIONS: Array<ModelChoice> = ["opus", "sonnet", "haiku", "default"];

export const CHAT_EFFORT_OPTIONS: Array<{ value: EffortLevel; label: string }> = [
  { value: "default", label: "Default" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
  { value: "max", label: "Max" },
];

export function parseChatModel(value: string | null): ModelChoice {
  const found = CHAT_MODEL_OPTIONS.find((option) => option === value);

  return found === undefined ? DEFAULT_CHAT_MODEL : found;
}

export function parseEffortLevel(value: string | null): EffortLevel {
  const found = CHAT_EFFORT_OPTIONS.find((option) => option.value === value);

  return found === undefined ? DEFAULT_CHAT_EFFORT : found.value;
}

export function clampChatWidth(width: number): number {
  const viewportCap = Math.floor(window.innerWidth * 0.62);
  const upper = Math.min(MAX_CHAT_WIDTH, viewportCap);

  return Math.max(MIN_CHAT_WIDTH, Math.min(Math.round(width), upper));
}

export function readStoredChatWidth(): number {
  const raw = readStoredValue(CHAT_WIDTH_STORAGE_KEY);
  const parsed = raw === null ? Number.NaN : Number(raw);

  return clampChatWidth(Number.isFinite(parsed) ? parsed : DEFAULT_CHAT_WIDTH);
}
