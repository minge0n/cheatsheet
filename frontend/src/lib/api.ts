import type {
  ChatMessageRecord,
  ChatSessionRecord,
  ClaudeLoginAttempt,
  ClaudeSetupStatus,
  EffortLevel,
  ExamScopeRecord,
  ExamScopeSourceInput,
  ModelChoice,
  PaginatedProblems,
  ProblemAttemptView,
  ProblemBankListParams,
  ProblemWithAttempts,
  ScratchpadDocument,
  SectionKind,
  SelectionContext,
  StudyUnitView,
  TextbookDetail,
  TextbookRecord,
  ThemePreference,
  UiLocale,
  UserProfile,
  UserSettings,
} from "./types";

export type UploadProgress = { loaded: number; total: number; percent: number };

async function requestJson<T>(
  input: string,
  init: RequestInit | undefined,
  guard: (raw: unknown) => T
): Promise<T> {
  const response = await fetch(input, init);
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`API ${response.status}: ${errText}`);
  }
  const parsed: unknown = await response.json();

  return guard(parsed);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function nullableStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function nullableNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function bool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function parseLocale(v: unknown): UiLocale {
  return v === "en" ? "en" : "ko";
}

function parseTheme(v: unknown): ThemePreference {
  if (v === "light" || v === "dark") {
    return v;
  }

  return "system";
}

function parseModelChoice(v: unknown, fallback: ModelChoice): ModelChoice {
  if (v === "default" || v === "sonnet" || v === "opus" || v === "haiku") {
    return v;
  }

  return fallback;
}

function parseSectionKind(v: unknown): SectionKind {
  if (v === "front_matter" || v === "part" || v === "appendix" || v === "answer_key") {
    return v;
  }

  return "content";
}

function decodeUserSettings(raw: unknown): UserSettings {
  if (!isObj(raw)) {
    throw new Error("Invalid UserSettings");
  }

  return {
    ui_locale: parseLocale(raw.ui_locale),
    theme: parseTheme(raw.theme),
    default_output_language: parseLocale(raw.default_output_language),
    default_preserve_english_terms: bool(raw.default_preserve_english_terms, true),
    extraction_concurrency: num(raw.extraction_concurrency, 6),
    main_model: parseModelChoice(raw.main_model, "opus"),
    subagent_model: parseModelChoice(raw.subagent_model, "sonnet"),
    context_window_tokens: num(raw.context_window_tokens, 800000),
  };
}

function decodeUserProfile(raw: unknown): UserProfile {
  if (!isObj(raw)) {
    throw new Error("Invalid UserProfile");
  }

  return {
    id: str(raw.id),
    handle: str(raw.handle),
    display_name: str(raw.display_name),
    ui_locale: parseLocale(raw.ui_locale),
    theme: parseTheme(raw.theme),
  };
}

function decodeClaudeStatus(raw: unknown): ClaudeSetupStatus {
  if (!isObj(raw)) {
    throw new Error("Invalid ClaudeSetupStatus");
  }

  return {
    cli_installed: bool(raw.cli_installed),
    cli_version: nullableStr(raw.cli_version),
    authenticated: bool(raw.authenticated),
    auth_method: nullableStr(raw.auth_method),
    email: nullableStr(raw.email),
    subscription_type: nullableStr(raw.subscription_type),
    api_key_configured: bool(raw.api_key_configured),
    setup_guidance: nullableStr(raw.setup_guidance),
    claude_config_dir: nullableStr(raw.claude_config_dir),
    awaiting_oauth_code: bool(raw.awaiting_oauth_code),
    pending_auth_url: nullableStr(raw.pending_auth_url),
  };
}

function decodeScratchpad(raw: unknown): ScratchpadDocument {
  if (!isObj(raw)) {
    throw new Error("Invalid ScratchpadDocument");
  }

  return {
    id: str(raw.id),
    user_id: str(raw.user_id),
    scope_type: raw.scope_type === "exam_scope" ? "exam_scope" : "user",
    exam_scope_id: nullableStr(raw.exam_scope_id),
    content_markdown: str(raw.content_markdown),
    version: num(raw.version, 1),
  };
}

function decodeTextbook(raw: unknown): TextbookRecord {
  if (!isObj(raw)) {
    throw new Error("Invalid TextbookRecord");
  }
  const st = raw.extraction_status;
  const status = st === "processing" || st === "completed" || st === "failed" ? st : "pending";

  return {
    id: str(raw.id),
    user_id: str(raw.user_id),
    title: str(raw.title),
    source_filename: str(raw.source_filename),
    source_format: str(raw.source_format),
    file_path: str(raw.file_path),
    extracted_markdown_path: nullableStr(raw.extracted_markdown_path),
    extraction_status: status,
    total_chunks: num(raw.total_chunks),
    completed_chunks: num(raw.completed_chunks),
    error_message: nullableStr(raw.error_message),
  };
}

function decodeExamScope(raw: unknown): ExamScopeRecord {
  if (!isObj(raw)) {
    throw new Error("Invalid ExamScopeRecord");
  }
  const gs = raw.generation_status;
  const generation_status =
    gs === "onboarding" || gs === "generating" || gs === "ready" || gs === "failed" ? gs : "draft";

  return {
    id: str(raw.id),
    user_id: str(raw.user_id),
    title: str(raw.title),
    description: str(raw.description),
    output_language: parseLocale(raw.output_language),
    preserve_english_terms: bool(raw.preserve_english_terms, true),
    onboarding_completed: bool(raw.onboarding_completed),
    generation_status,
    onboarding_session_id: nullableStr(raw.onboarding_session_id),
    total_units: num(raw.total_units, 0),
    completed_units: num(raw.completed_units, 0),
    generation_error: nullableStr(raw.generation_error),
  };
}

function decodeStudyUnit(raw: unknown): StudyUnitView {
  if (!isObj(raw)) {
    throw new Error("Invalid StudyUnitView");
  }
  const rawRevs = Array.isArray(raw.revisions) ? raw.revisions : [];
  const revisions = rawRevs.filter(isObj).map((r) => ({
    revision_number: num(r.revision_number, 1),
    change_summary: str(r.change_summary),
    content_markdown: str(r.content_markdown),
  }));

  return {
    id: str(raw.id),
    exam_scope_id: str(raw.exam_scope_id),
    unit_index: num(raw.unit_index),
    title: str(raw.title),
    active_revision_number: num(raw.active_revision_number, 1),
    content_markdown: str(raw.content_markdown),
    revisions,
  };
}

export function decodeAttempt(raw: unknown): ProblemAttemptView {
  if (!isObj(raw)) {
    throw new Error("Invalid ProblemAttemptView");
  }
  const rawImgs = Array.isArray(raw.images) ? raw.images : [];
  const images = rawImgs.filter(isObj).map((img) => ({
    id: str(img.id),
    display_order: num(img.display_order),
    url_path: str(img.url_path),
    mime_type: str(img.mime_type, "image/png"),
  }));
  const rawWeak = Array.isArray(raw.weak_concepts) ? raw.weak_concepts : [];
  const verdictRaw = raw.verdict;
  const verdict =
    verdictRaw === "correct" || verdictRaw === "partially_correct" || verdictRaw === "incorrect"
      ? verdictRaw
      : "pending";

  return {
    id: str(raw.id),
    problem_id: str(raw.problem_id),
    submitted_answer_markdown: str(raw.submitted_answer_markdown),
    transcribed_solution_markdown: str(raw.transcribed_solution_markdown),
    score: num(raw.score),
    max_score: num(raw.max_score, 100),
    verdict,
    feedback_markdown: str(raw.feedback_markdown),
    weak_concepts: rawWeak.filter((x): x is string => typeof x === "string"),
    chat_session_id: str(raw.chat_session_id),
    feedback_message_id: str(raw.feedback_message_id),
    images,
  };
}

function decodeProblemWithAttempts(raw: unknown): ProblemWithAttempts {
  if (!isObj(raw)) {
    throw new Error("Invalid ProblemWithAttempts");
  }
  const rawChoices = Array.isArray(raw.choices) ? raw.choices : [];
  const rawTags = Array.isArray(raw.concept_tags) ? raw.concept_tags : [];
  const rawAttempts = Array.isArray(raw.attempts) ? raw.attempts : [];
  const pt = raw.problem_type;
  const problem_type =
    pt === "multiple_choice" || pt === "short_answer" || pt === "derivation" ? pt : "descriptive";
  const diff = raw.difficulty;
  const difficulty = diff === "easy" || diff === "hard" ? diff : "medium";

  return {
    id: str(raw.id),
    origin: raw.origin === "ai_generated" ? "ai_generated" : "textbook_extracted",
    textbook_id: nullableStr(raw.textbook_id),
    exam_scope_id: nullableStr(raw.exam_scope_id),
    study_unit_id: nullableStr(raw.study_unit_id),
    parent_problem_id: nullableStr(raw.parent_problem_id),
    display_order: num(raw.display_order),
    problem_type,
    difficulty,
    prompt_markdown: str(raw.prompt_markdown),
    choices: rawChoices.filter((c): c is string => typeof c === "string"),
    reference_solution_markdown: str(raw.reference_solution_markdown),
    grading_rubric_markdown: str(raw.grading_rubric_markdown),
    concept_tags: rawTags.filter((c): c is string => typeof c === "string"),
    is_recommended: bool(raw.is_recommended),
    recommendation_reason: nullableStr(raw.recommendation_reason),
    in_problem_bank: bool(raw.in_problem_bank),
    attempts: rawAttempts.map(decodeAttempt),
  };
}

function decodeChatSession(raw: unknown): ChatSessionRecord {
  if (!isObj(raw)) {
    throw new Error("Invalid ChatSessionRecord");
  }

  return {
    id: str(raw.id),
    exam_scope_id: str(raw.exam_scope_id),
    session_kind: raw.session_kind === "onboarding" ? "onboarding" : "study",
    title: str(raw.title),
  };
}

function decodeChatMessage(raw: unknown): ChatMessageRecord {
  if (!isObj(raw)) {
    throw new Error("Invalid ChatMessageRecord");
  }
  const roleRaw = raw.role;
  const role = roleRaw === "user" || roleRaw === "system" ? roleRaw : "assistant";
  const selRaw = raw.selection_context_json;
  const sel: SelectionContext | null = isObj(selRaw)
    ? {
        quoted_markdown: str(selRaw.quoted_markdown),
        study_unit_id: nullableStr(selRaw.study_unit_id),
        problem_id: nullableStr(selRaw.problem_id),
      }
    : null;
  const uiRaw = raw.interactive_ui_json;

  return {
    id: str(raw.id),
    chat_session_id: str(raw.chat_session_id),
    role,
    content_markdown: str(raw.content_markdown),
    selection_context_json: sel,
    interactive_ui_json: Array.isArray(uiRaw) ? uiRaw : null,
    related_problem_id: nullableStr(raw.related_problem_id),
  };
}

export type OnboardingStreamHandlers = {
  onTextDelta?: (delta: string) => void;
  onToolStart?: (tool: string) => void;
};

export type ChatStreamHandlers = OnboardingStreamHandlers & {
  onInteractiveUi?: (widget: unknown) => void;
};

export type OnboardingTurnResult = {
  reply: string;
  messages: Array<ChatMessageRecord>;
  scope: ExamScopeRecord | null;
};

function decodeOnboardingTurn(raw: unknown): OnboardingTurnResult {
  if (!isObj(raw)) {
    throw new Error("Invalid onboarding chat response");
  }
  const msgs = Array.isArray(raw.messages) ? raw.messages : [];
  const rawScope = raw.scope;

  return {
    reply: str(raw.reply),
    messages: msgs.map(decodeChatMessage),
    scope: isObj(rawScope) ? decodeExamScope(rawScope) : null,
  };
}

async function readSseEvents(
  response: Response,
  onEvent: (event: Record<string, unknown>) => void
): Promise<void> {
  if (response.body === null) {
    throw new Error("Streaming response has no body");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let dataLines: Array<string> = [];

  const dispatch = (): void => {
    if (dataLines.length === 0) {
      return;
    }
    const payload = dataLines.join("\n");
    dataLines = [];
    const parsed: unknown = JSON.parse(payload);
    if (isObj(parsed)) {
      onEvent(parsed);
    }
  };

  const consumeLine = (rawLine: string): void => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.length === 0) {
      dispatch();

      return;
    }
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  };

  const drainLines = (): void => {
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      consumeLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      drainLines();
    }
    buffer += decoder.decode();
    drainLines();
    if (buffer.length > 0) {
      consumeLine(buffer);
      buffer = "";
    }
    dispatch();
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
}

async function streamSse(
  input: string,
  body: unknown,
  onEvent: (event: Record<string, unknown>) => void
): Promise<void> {
  const response = await fetch(input, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`API ${response.status}: ${errText}`);
  }
  await readSseEvents(response, onEvent);
}

function streamErrorFrom(event: Record<string, unknown>): Error {
  return new Error(str(event.error, "AI stream failed"));
}

export const api = {
  getClaudeStatus(): Promise<ClaudeSetupStatus> {
    return requestJson("/api/system/claude/status", undefined, decodeClaudeStatus);
  },
  startClaudeLogin(): Promise<ClaudeLoginAttempt> {
    return requestJson(
      "/api/system/claude/login",
      { method: "POST" },
      (raw): ClaudeLoginAttempt => {
        if (!isObj(raw)) {
          throw new Error("Invalid login response");
        }

        return {
          started: bool(raw.started),
          auth_url: nullableStr(raw.auth_url),
          awaiting_code: bool(raw.awaiting_code),
          message: str(raw.message),
        };
      }
    );
  },
  submitClaudeLoginCode(code: string): Promise<ClaudeSetupStatus> {
    return requestJson(
      "/api/system/claude/login/code",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      },
      decodeClaudeStatus
    );
  },
  logoutClaude(): Promise<ClaudeSetupStatus> {
    return requestJson("/api/system/claude/logout", { method: "POST" }, decodeClaudeStatus);
  },
  setClaudeApiKey(apiKey: string): Promise<ClaudeSetupStatus> {
    return requestJson(
      "/api/system/claude/api-key",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: apiKey }),
      },
      decodeClaudeStatus
    );
  },
  getUser(): Promise<UserProfile> {
    return requestJson("/api/user", undefined, decodeUserProfile);
  },
  updatePreferences(uiLocale: UiLocale, theme: ThemePreference): Promise<UserProfile> {
    return requestJson(
      "/api/user/preferences",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ui_locale: uiLocale, theme }),
      },
      decodeUserProfile
    );
  },
  getSettings(): Promise<UserSettings> {
    return requestJson("/api/settings", undefined, decodeUserSettings);
  },
  updateSettings(settings: UserSettings): Promise<UserSettings> {
    return requestJson(
      "/api/settings",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      },
      decodeUserSettings
    );
  },
  getUserScratchpad(): Promise<ScratchpadDocument> {
    return requestJson("/api/scratchpads/user", undefined, decodeScratchpad);
  },
  updateUserScratchpad(
    expectedVersion: number,
    contentMarkdown: string
  ): Promise<ScratchpadDocument> {
    return requestJson(
      "/api/scratchpads/user",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expected_version: expectedVersion,
          content_markdown: contentMarkdown,
        }),
      },
      decodeScratchpad
    );
  },
  getExamScratchpad(scopeId: string): Promise<ScratchpadDocument> {
    return requestJson(`/api/scratchpads/exam-scopes/${scopeId}`, undefined, decodeScratchpad);
  },
  updateExamScratchpad(
    scopeId: string,
    expectedVersion: number,
    contentMarkdown: string
  ): Promise<ScratchpadDocument> {
    return requestJson(
      `/api/scratchpads/exam-scopes/${scopeId}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expected_version: expectedVersion,
          content_markdown: contentMarkdown,
        }),
      },
      decodeScratchpad
    );
  },
  listTextbooks(): Promise<Array<TextbookRecord>> {
    return requestJson("/api/textbooks", undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeTextbook) : []
    );
  },
  uploadTextbook(
    title: string,
    file: File,
    onProgress?: (progress: UploadProgress) => void
  ): Promise<TextbookRecord> {
    const form = new FormData();
    form.append("title", title);
    form.append("file", file);

    return new Promise<TextbookRecord>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/textbooks");
      xhr.upload.addEventListener("progress", (event: ProgressEvent) => {
        if (onProgress === undefined || !event.lengthComputable || event.total <= 0) {
          return;
        }
        onProgress({
          loaded: event.loaded,
          total: event.total,
          percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
        });
      });
      xhr.addEventListener("load", () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error(`API ${xhr.status}: ${xhr.responseText}`));

          return;
        }
        try {
          const parsed: unknown = JSON.parse(xhr.responseText);
          resolve(decodeTextbook(parsed));
        } catch (err) {
          reject(err instanceof Error ? err : new Error("Invalid textbook response"));
        }
      });
      xhr.addEventListener("error", () => {
        reject(new Error("Network error while uploading textbook"));
      });
      xhr.addEventListener("abort", () => {
        reject(new Error("Textbook upload was aborted"));
      });
      xhr.send(form);
    });
  },
  getTextbookDetail(id: string): Promise<TextbookDetail> {
    return requestJson(`/api/textbooks/${id}`, undefined, (raw) => {
      if (!isObj(raw)) {
        throw new Error("Invalid textbook detail");
      }
      const rawSecs = Array.isArray(raw.sections) ? raw.sections : [];

      return {
        textbook: decodeTextbook(raw.textbook),
        sections: rawSecs.filter(isObj).map((s) => ({
          id: str(s.id),
          textbook_id: str(s.textbook_id),
          parent_section_id: nullableStr(s.parent_section_id),
          section_index: num(s.section_index),
          depth: num(s.depth, 1),
          section_kind: parseSectionKind(s.section_kind),
          chapter_label: str(s.chapter_label),
          title: str(s.title),
          start_page: nullableNum(s.start_page),
          end_page: nullableNum(s.end_page),
          content_markdown: str(s.content_markdown),
        })),
        extracted_markdown: nullableStr(raw.extracted_markdown),
      };
    });
  },
  retryTextbookExtraction(id: string, reset = false): Promise<void> {
    const suffix = reset ? "?reset=true" : "";

    return requestJson(
      `/api/textbooks/${id}/extract${suffix}`,
      { method: "POST" },
      () => undefined
    );
  },
  deleteTextbook(id: string): Promise<void> {
    return requestJson(`/api/textbooks/${id}`, { method: "DELETE" }, () => undefined);
  },
  listExamScopes(): Promise<Array<ExamScopeRecord>> {
    return requestJson("/api/exam-scopes", undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeExamScope) : []
    );
  },
  createExamScope(payload: {
    title: string;
    description: string;
    output_language: UiLocale;
    preserve_english_terms: boolean;
    sources: Array<ExamScopeSourceInput>;
  }): Promise<ExamScopeRecord> {
    return requestJson(
      "/api/exam-scopes",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      decodeExamScope
    );
  },
  getExamScope(scopeId: string): Promise<ExamScopeRecord> {
    return requestJson(`/api/exam-scopes/${scopeId}`, undefined, decodeExamScope);
  },
  async streamOnboardingChat(
    scopeId: string,
    message: string | null,
    handlers: OnboardingStreamHandlers = {}
  ): Promise<OnboardingTurnResult> {
    const outcome: { result: OnboardingTurnResult | null } = { result: null };
    await streamSse(`/api/exam-scopes/${scopeId}/onboarding/chat/stream`, { message }, (event) => {
      if (event.type === "text_delta" && handlers.onTextDelta !== undefined) {
        handlers.onTextDelta(str(event.delta));
      } else if (event.type === "tool_start" && handlers.onToolStart !== undefined) {
        handlers.onToolStart(str(event.tool));
      } else if (event.type === "done") {
        outcome.result = decodeOnboardingTurn(event);
      } else if (event.type === "error") {
        throw streamErrorFrom(event);
      }
    });
    if (outcome.result === null) {
      throw new Error("AI stream ended before completion");
    }

    return outcome.result;
  },
  generateScopeMaterials(scopeId: string): Promise<ExamScopeRecord> {
    return requestJson(`/api/exam-scopes/${scopeId}/generate`, { method: "POST" }, decodeExamScope);
  },
  listStudyUnits(scopeId: string): Promise<Array<StudyUnitView>> {
    return requestJson(`/api/exam-scopes/${scopeId}/units`, undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeStudyUnit) : []
    );
  },
  switchRevision(unitId: string, revisionNumber: number): Promise<StudyUnitView> {
    return requestJson(
      `/api/study-units/${unitId}/switch-revision`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision_number: revisionNumber }),
      },
      decodeStudyUnit
    );
  },
  listScopeProblems(scopeId: string): Promise<Array<ProblemWithAttempts>> {
    return requestJson(`/api/exam-scopes/${scopeId}/problems`, undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeProblemWithAttempts) : []
    );
  },
  listProblemBank(params?: ProblemBankListParams): Promise<PaginatedProblems> {
    const search = new URLSearchParams();
    const page = params !== undefined && params.page !== undefined ? params.page : 1;
    const pageSize = params !== undefined && params.pageSize !== undefined ? params.pageSize : 15;
    search.set("page", String(page));
    search.set("page_size", String(pageSize));
    if (params !== undefined) {
      if (params.query !== undefined && params.query.trim().length > 0) {
        search.set("q", params.query.trim());
      }
      if (
        params.difficulty !== undefined &&
        params.difficulty !== "all" &&
        params.difficulty.length > 0
      ) {
        search.set("difficulty", params.difficulty);
      }
      if (
        params.textbookId !== undefined &&
        params.textbookId !== "all" &&
        params.textbookId.length > 0
      ) {
        search.set("textbook_id", params.textbookId);
      }
      if (params.origin !== undefined && params.origin !== "all" && params.origin.length > 0) {
        search.set("origin", params.origin);
      }
    }

    return requestJson(`/api/problem-bank?${search.toString()}`, undefined, (raw) => {
      if (Array.isArray(raw)) {
        const allItems = raw.map(decodeProblemWithAttempts);
        const start = (page - 1) * pageSize;

        return {
          items: allItems.slice(start, start + pageSize),
          total: allItems.length,
          page,
          page_size: pageSize,
          total_pages: Math.max(1, Math.ceil(allItems.length / pageSize)),
        };
      }
      if (!isObj(raw)) {
        throw new Error("Invalid paginated problem bank response");
      }
      const rawItems = Array.isArray(raw.items) ? raw.items : [];

      return {
        items: rawItems.map(decodeProblemWithAttempts),
        total: num(raw.total, rawItems.length),
        page: num(raw.page, page),
        page_size: num(raw.page_size, pageSize),
        total_pages: Math.max(1, num(raw.total_pages, 1)),
      };
    });
  },
  submitProblemAttempt(params: {
    problemId: string;
    submittedAnswerMarkdown: string;
    photos: Array<File>;
    chatSessionId: string | null;
  }): Promise<ProblemAttemptView> {
    const form = new FormData();
    form.append("submitted_answer_markdown", params.submittedAnswerMarkdown);
    if (params.chatSessionId !== null) {
      form.append("chat_session_id", params.chatSessionId);
    }
    for (const photo of params.photos) {
      form.append("images", photo);
    }

    return requestJson(
      `/api/problems/${params.problemId}/attempts`,
      { method: "POST", body: form },
      decodeAttempt
    );
  },
  synthesizeProblems(payload: {
    seed_problem_ids: Array<string>;
    exam_scope_id: string | null;
    attach_to_study_unit_id: string | null;
    count: number;
    variation_goal: string;
  }): Promise<Array<ProblemWithAttempts>> {
    return requestJson(
      "/api/problem-bank/synthesize",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      (raw) =>
        Array.isArray(raw)
          ? raw.map((item) =>
              decodeProblemWithAttempts(isObj(item) ? { ...item, attempts: [] } : item)
            )
          : []
    );
  },
  attachBankProblem(
    problemId: string,
    examScopeId: string,
    studyUnitId: string
  ): Promise<{ attached_problem_id: string; study_unit_id: string }> {
    return requestJson(
      `/api/problem-bank/${problemId}/attach`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exam_scope_id: examScopeId,
          study_unit_id: studyUnitId,
        }),
      },
      (raw) => {
        if (!isObj(raw)) {
          throw new Error("Invalid attach response");
        }

        return {
          attached_problem_id: str(raw.attached_problem_id),
          study_unit_id: str(raw.study_unit_id),
        };
      }
    );
  },
  listChatSessions(scopeId: string): Promise<Array<ChatSessionRecord>> {
    return requestJson(`/api/exam-scopes/${scopeId}/chat-sessions`, undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeChatSession) : []
    );
  },
  createChatSession(scopeId: string, title: string): Promise<ChatSessionRecord> {
    return requestJson(
      `/api/exam-scopes/${scopeId}/chat-sessions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      },
      decodeChatSession
    );
  },
  listChatMessages(sessionId: string): Promise<Array<ChatMessageRecord>> {
    return requestJson(`/api/chat-sessions/${sessionId}/messages`, undefined, (raw) =>
      Array.isArray(raw) ? raw.map(decodeChatMessage) : []
    );
  },
  async streamChatMessage(
    sessionId: string,
    content: string,
    selection: SelectionContext | null,
    handlers: ChatStreamHandlers = {},
    options: { model?: ModelChoice; effort?: EffortLevel } = {}
  ): Promise<ChatMessageRecord> {
    const outcome: { message: ChatMessageRecord | null } = { message: null };
    await streamSse(
      `/api/chat-sessions/${sessionId}/messages/stream`,
      { content, selection, model: options.model, effort: options.effort },
      (event) => {
        if (event.type === "text_delta" && handlers.onTextDelta !== undefined) {
          handlers.onTextDelta(str(event.delta));
        } else if (event.type === "tool_start" && handlers.onToolStart !== undefined) {
          handlers.onToolStart(str(event.tool));
        } else if (event.type === "interactive_ui" && handlers.onInteractiveUi !== undefined) {
          handlers.onInteractiveUi(event.widget);
        } else if (event.type === "done") {
          outcome.message = decodeChatMessage(event.message);
        } else if (event.type === "error") {
          throw streamErrorFrom(event);
        }
      }
    );
    if (outcome.message === null) {
      throw new Error("AI stream ended before completion");
    }

    return outcome.message;
  },
};
