export type UiLocale = "ko" | "en";
export type ThemePreference = "light" | "dark" | "system";
export type ModelChoice = "default" | "sonnet" | "opus" | "haiku";
export type EffortLevel = "default" | "low" | "medium" | "high" | "xhigh" | "max";
export type ChatSendOptions = { model: ModelChoice; effort: EffortLevel };

export type UserProfile = {
  id: string;
  handle: string;
  display_name: string;
  ui_locale: UiLocale;
  theme: ThemePreference;
};

export type UserSettings = {
  ui_locale: UiLocale;
  theme: ThemePreference;
  default_output_language: UiLocale;
  default_preserve_english_terms: boolean;
  extraction_concurrency: number;
  main_model: ModelChoice;
  subagent_model: ModelChoice;
  context_window_tokens: number;
};

export type ClaudeSetupStatus = {
  cli_installed: boolean;
  cli_version: string | null;
  authenticated: boolean;
  auth_method: string | null;
  email: string | null;
  subscription_type: string | null;
  api_key_configured: boolean;
  setup_guidance: string | null;
  claude_config_dir?: string | null;
  awaiting_oauth_code?: boolean;
  pending_auth_url?: string | null;
};

export type ClaudeLoginAttempt = {
  started: boolean;
  auth_url: string | null;
  awaiting_code?: boolean;
  message: string;
};

export type ScratchpadDocument = {
  id: string;
  user_id: string;
  scope_type: "user" | "exam_scope";
  exam_scope_id: string | null;
  content_markdown: string;
  version: number;
};

export type TextbookRecord = {
  id: string;
  user_id: string;
  title: string;
  source_filename: string;
  source_format: string;
  file_path: string;
  extracted_markdown_path: string | null;
  extraction_status: "pending" | "processing" | "completed" | "failed";
  total_chunks: number;
  completed_chunks: number;
  error_message: string | null;
};

export type SectionKind = "content" | "front_matter" | "part" | "appendix" | "answer_key";

export type TextbookSectionRecord = {
  id: string;
  textbook_id: string;
  parent_section_id: string | null;
  section_index: number;
  depth: number;
  section_kind: SectionKind;
  chapter_label: string;
  title: string;
  start_page: number | null;
  end_page: number | null;
  content_markdown: string;
};

export type TextbookDetail = {
  textbook: TextbookRecord;
  sections: Array<TextbookSectionRecord>;
  extracted_markdown: string | null;
};

export type ExamScopeSourceInput = {
  textbook_id: string;
  section_id: string | null;
  start_page: number | null;
  end_page: number | null;
  note: string;
};

export type ExamScopeRecord = {
  id: string;
  user_id: string;
  title: string;
  description: string;
  output_language: UiLocale;
  preserve_english_terms: boolean;
  onboarding_completed: boolean;
  generation_status: "draft" | "onboarding" | "generating" | "ready" | "failed";
  onboarding_session_id: string | null;
  total_units?: number;
  completed_units?: number;
  generation_error?: string | null;
};

export type StudyUnitRevisionView = {
  revision_number: number;
  change_summary: string;
  content_markdown: string;
};

export type StudyUnitView = {
  id: string;
  exam_scope_id: string;
  unit_index: number;
  title: string;
  active_revision_number: number;
  content_markdown: string;
  revisions: Array<StudyUnitRevisionView>;
};

export type AttemptImageView = {
  id: string;
  display_order: number;
  url_path: string;
  mime_type: string;
};

export type ProblemAttemptView = {
  id: string;
  problem_id: string;
  submitted_answer_markdown: string;
  transcribed_solution_markdown: string;
  score: number;
  max_score: number;
  verdict: "pending" | "correct" | "partially_correct" | "incorrect";
  feedback_markdown: string;
  weak_concepts: Array<string>;
  chat_session_id: string;
  feedback_message_id: string;
  images: Array<AttemptImageView>;
};

export type ProblemWithAttempts = {
  id: string;
  origin: "textbook_extracted" | "ai_generated";
  textbook_id: string | null;
  exam_scope_id: string | null;
  study_unit_id: string | null;
  parent_problem_id: string | null;
  display_order: number;
  problem_type: "multiple_choice" | "short_answer" | "descriptive" | "derivation";
  difficulty: "easy" | "medium" | "hard";
  prompt_markdown: string;
  choices: Array<string>;
  reference_solution_markdown: string;
  grading_rubric_markdown: string;
  concept_tags: Array<string>;
  is_recommended: boolean;
  recommendation_reason: string | null;
  in_problem_bank: boolean;
  attempts: Array<ProblemAttemptView>;
};

export type PaginatedProblems = {
  items: Array<ProblemWithAttempts>;
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

export type ProblemBankListParams = {
  page?: number;
  pageSize?: number;
  query?: string;
  difficulty?: string;
  textbookId?: string;
  origin?: string;
};

export type SelectionContext = {
  quoted_markdown: string;
  study_unit_id: string | null;
  problem_id: string | null;
};

export type ChatSessionRecord = {
  id: string;
  exam_scope_id: string;
  session_kind: "onboarding" | "study";
  title: string;
};

export type ChatMessageRecord = {
  id: string;
  chat_session_id: string;
  role: "user" | "assistant" | "system";
  content_markdown: string;
  selection_context_json: SelectionContext | null;
  interactive_ui_json: Array<unknown> | null;
  related_problem_id: string | null;
};
