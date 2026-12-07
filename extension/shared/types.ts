export type NavigationTab = 'chat' | 'history' | 'tabs' | 'settings';

export type WorkspaceMode = 'chat' | 'voice';

export interface ActiveLlmInfo {
  provider: string;
  model: string;
  connected: boolean;
  operatingMode?: 'auto' | 'local_only' | 'cloud_assisted';
  connectedProviders?: string[];
}

export type AgentPipelineStage = 'SEE' | 'PROTECT' | 'REASON' | 'ACT' | 'VERIFY';

export type AgentStatus = 'Ready' | 'Seeing' | 'Protecting' | 'Reasoning' | 'Acting' | 'Verifying' | 'Paused' | 'Error';

export interface PinnedTab {
  id: string;
  title: string;
  url: string;
  iconType: 'github' | 'youtube' | 'portal' | 'globe' | 'custom';
  isActive: boolean;
}

export interface TargetTab {
  id: number | string;
  title: string;
  url: string;
  favicon?: string;
  isLocked?: boolean;
  elementCount?: number;
}

export interface CapabilityItem {
  id: AgentPipelineStage;
  name: string;
  description: string;
  iconName: 'see' | 'protect' | 'reason' | 'act' | 'verify';
  status: 'idle' | 'active' | 'passed';
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'agent' | 'system';
  text: string;
  timestamp: string;
  stage?: AgentPipelineStage;
  isMock?: boolean;
  elementsFound?: number;
  piiRedacted?: number;
  confidence?: number;
  actionProposal?: ActionProposal;
  provider?: string;
  screenshotAttached?: boolean;
  ocrDetectedCount?: number;
  executionStatus?: ExecutionStatus;
  verificationStatus?: VerificationStatus;
  verificationExplanation?: string;
  retryCount?: number;
  maxRetries?: number;
  taskCompletion?: TaskCompletionResult;
  plan?: TaskPlan;
  subgoal?: Subgoal;
  orchestrationStatus?: OrchestrationStatus;
  error?: string;
}

export interface TaskSubmissionOptions {
  autoExecute?: boolean;
  multiStep?: boolean;
  limits?: OrchestrationLimits;
  force?: boolean;
}

export type VoiceAgentLanguage =
  | 'device'
  | 'en-US'
  | 'en-GB'
  | 'es-ES'
  | 'fr-FR'
  | 'de-DE'
  | 'hi-IN';

export interface VoiceAgentSettings {
  enabled: boolean;
  speakReplies: boolean;
  language: VoiceAgentLanguage;
}

export interface QuickAction {
  id: string;
  title: string;
  iconName: 'capture' | 'summarize' | 'analyze';
  prompt: string;
}

export interface ActionCard {
  id: string;
  title: string;
  subtitle: string;
  iconName: 'analyze' | 'summarize' | 'find' | 'automate';
  prompt: string;
}

export type TaskStatus = 'Completed' | 'Paused' | 'Failed';

export interface HistoryTaskItem {
  id: string;
  title: string;
  url: string;
  status: TaskStatus;
  timestamp?: number;
  time?: string;
  fullTimestamp?: string;
}

export type TabStatusFilter = 'all' | 'active' | 'locked' | 'completed' | 'inactive';

export interface BrowserTabItem {
  id: number | string;
  title: string;
  url: string;
  domain: string;
  favicon?: string;
  siteType: 'github' | 'youtube' | 'portal' | 'globe' | 'doc';
  status: 'active' | 'locked' | 'completed' | 'inactive';
  isAgentTarget: boolean;
  windowId: number | string;
  windowName: string;
  elementCount: number;
  piiShielded: boolean;
  lastUpdated: string;
}

export type SettingsCategory =
  | 'general'
  | 'agent'
  | 'privacy'
  | 'integrations'
  | 'performance'
  | 'shortcuts'
  | 'advanced'
  | 'about';

export type ThemeMode = 'light' | 'dark' | 'system';

export type StartupBehavior =
  | 'Start fresh new chat'
  | 'Resume last session'
  | 'Open directly in Voice Live mode';

export type DefaultInteractionMode = 'chat' | 'voice';

export type AgentVoiceOption = 'Nova' | 'Orion' | 'Lyra';

export type ResponseStyleOption = 'Balanced' | 'Concise' | 'Detailed';

export interface UserSettings {
  theme: ThemeMode;
  language: string;
  startup: string;
  defaultInteractionMode?: DefaultInteractionMode;
  autoAttachActiveTab?: boolean;
  agentVoice?: AgentVoiceOption;
  autoReadChatResponses?: boolean;
  responseStyle?: ResponseStyleOption;
  showWelcomeScreen: boolean;
  enableSounds: boolean;
  showNotifications: boolean;
  agentMode: 'Balanced' | 'Fast' | 'Thorough';
  screenshotQuality: string;
  localStorageUsed: string;
  defaultBrowser: string;
  keepDataOnDevice: boolean;
  autoDetectPII: boolean;
  userName: string;
  userEmail: string;
}

export type AgentModeOption = 'Balanced' | 'Fast' | 'Careful' | 'Custom';

export type ActionPermissionLevel = 'ask_every' | 'smart_approval' | 'autonomous';

export interface HighRiskConfirmations {
  formSubmissionsAndLogins: boolean;
  financialAndCheckout: boolean;
  crossDomainNavigation: boolean;
}

export type PagePerceptionMode = 'dom_only' | 'hybrid_vision';

export type ReasoningVisibility = 'collapsed' | 'expanded' | 'hidden';

export interface SiteSpecificRules {
  blockedDomains: string[];
  allowedDomains: string[];
}

export interface AgentSettings {
  mode: AgentModeOption;
  model: string;
  actionPermissionLevel: ActionPermissionLevel;
  confirmations: HighRiskConfirmations;
  perceptionMode: PagePerceptionMode;
  visualHighlightOverlay: boolean;
  autoScrollBelowFold: boolean;
  maxStepsPerTask: number;
  reasoningVisibility: ReasoningVisibility;
  voiceLiveInterruptions: boolean;
  siteRules: SiteSpecificRules;
  autoSelectTargetTab: boolean;
  confirmBeforeActions: boolean;
  takeScreenshotsDuringTask: boolean;
  verifyTaskCompletion: boolean;
  planningDepth: string;
  executionSpeed: string;
}

export type VisualMaskingMode = 'blur_and_redact' | 'strict_block';

export type ProcessingBoundaryMode = 'local_only' | 'hybrid_cloud';

export type RetentionMode = 'ephemeral' | 'session';

export type VoiceListeningMode = 'push_to_talk' | 'continuous';

export interface RedactionEntityFilters {
  passwordsAuthTokens: true;
  creditCardsFinancial: boolean;
  emailPhone: boolean;
  governmentIds: boolean;
  apiKeysSecrets: boolean;
}

export interface AutoPauseCategoriesConfig {
  bankingFinancial: boolean;
  incognitoPrivate: boolean;
  healthcareMedical: boolean;
}

export interface VoicePrivacyConfig {
  listeningMode: VoiceListeningMode;
  localSpeechToText: boolean;
}

export interface RedactionAuditEntry {
  id: string;
  timestamp: string;
  domain: string;
  categories: string[];
  tokensMasked: number;
  visualMaskingMode: VisualMaskingMode;
  processingMode: ProcessingBoundaryMode;
}

export interface SensitiveDataTypesConfig {
  pii: boolean;
  financial: boolean;
  contact: boolean;
  credentials: boolean;
  governmentIds: boolean;
  imagesFaces: boolean;
}

export interface PrivacySecuritySettings {
  autoDetectPII: boolean;
  processScreenshotsLocally: boolean;
  sendOnlyRedactedToAI: boolean;
  sensitiveTypes: SensitiveDataTypesConfig;
  entityFilters: RedactionEntityFilters;
  visualMaskingMode: VisualMaskingMode;
  processingMode: ProcessingBoundaryMode;
  retentionMode: RetentionMode;
  autoPauseCategories: AutoPauseCategoriesConfig;
  excludedDomains: string[];
  voicePrivacy: VoicePrivacyConfig;
  requireConfirmation: boolean;
  blockHarmfulActions: boolean;
  sandboxInteractions: boolean;
}

export type IntegrationProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'together'
  | 'ollama'
  | 'custom';

export type IntegrationKeySource = 'backend_env' | 'browser_storage';

export interface IntegrationProvider {
  id: IntegrationProviderId;
  name: string;
  capabilityTag?: string;
  isConnected: boolean;
  activeModel: string;
  availableModels: string[];
  description: string;
  longDescription: string;
  apiKey: string;
  capabilities: string[];
  isLocal?: boolean;
  baseUrl?: string;
  temperature?: number;
  maxTokens?: number;
}

export type IntegrationFilter = 'all' | 'connected' | 'available';

export interface AdvancedSettings {
  defaultProvider?: string;
  defaultModel: string;
  temperature: number;
  maxOutputTokens: number;
  topP: number;
  requireConfirmationBeforeActions?: boolean;
  captureHighResScreenshots: boolean;
  autoScrollLongPages: boolean;
  highlightDetectedElements: boolean;
  actionDelay: number;
  enableDebugLogs: boolean;
  logLevel: 'Debug' | 'Info' | 'Warn' | 'Error';
  enableExperimentalFeatures: boolean;
  showElementBoundingBoxes: boolean;
  simulateActionsDryRun: boolean;
  allowLocalModel: boolean;
}

// ==========================================
// Backend Reasoning & Action Contracts (Milestone 1 & 2)
// ==========================================

export type ActionKind =
  | 'click'
  | 'type'
  | 'scroll'
  | 'select'
  | 'wait'
  | 'done'
  | 'fail'
  | 'ask_user';

export type ScrollDirection = 'up' | 'down' | 'left' | 'right';

export interface ActionProposal {
  action_id: string;
  action: ActionKind;
  element_id?: number | null;
  value_ref?: string | null;
  direction?: ScrollDirection | null;
  amount?: number | null;
  option?: string | null;
  duration_ms?: number | null;
  reason?: string | null;
  confidence: number;
  privacy_verified?: boolean;
  local_privacy_model?: string | null;
  reasoning_mode?: string;
  fallback_used?: boolean;
  fallback_reason?: string | null;
}

export interface ImagePayload {
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp';
  data_base64: string;
  width: number;
  height: number;
  timestamp?: number;
  tab_id?: string;
  generation?: number;
}

export interface OCRRegion {
  text: string;
  box: [number, number, number, number]; // [x, y, width, height]
  confidence: number;
  region_type?: string;
  mapped_element_id?: number | null;
}

export interface CaptureScreenshotResult {
  ok: boolean;
  screenshot?: ImagePayload;
  isSimulated?: boolean;
  code?: string;
  error?: string;
}

export interface SanitizedElement {
  id: number;
  type: string;
  label?: string | null;
  value?: string | null;
  bounds?: [number, number, number, number] | null;
}

export interface SanitizedContext {
  page_title: string;
  url_sanitized: string;
  elements: SanitizedElement[];
  image_included?: boolean;
}

export interface ReasoningRequest {
  conversation_id: string;
  task_id: string;
  target_tab_id: string;
  task: string;
  context: SanitizedContext;
  screenshot?: ImagePayload | null;
  ocr_regions?: OCRRegion[] | null;
  generation?: number | null;
  previous_action?: ActionProposal | null;
  verification_feedback?: string | null;
}

export interface ReasoningResponse {
  action_id: string;
  action: ActionKind;
  element_id?: number | null;
  value_ref?: string | null;
  direction?: ScrollDirection | null;
  amount?: number | null;
  option?: string | null;
  duration_ms?: number | null;
  reason?: string | null;
  confidence: number;
  provider: string;
  created_at: string;
  privacy_verified?: boolean;
  local_privacy_model?: string | null;
  reasoning_mode?: string;
  fallback_used?: boolean;
  fallback_reason?: string | null;
  inspection_id?: string | null;
  redacted_tokens_count?: number;
}

export interface DualModelPreferences {
  dual_model_enabled: boolean;
  operating_mode: 'auto' | 'local_only' | 'cloud_assisted';
  local_privacy_provider: 'ollama';
  local_privacy_model: string;
  cloud_provider: 'none' | 'gemini' | 'openai' | 'anthropic';
  cloud_model?: string | null;
  local_fallback_enabled: boolean;
  allow_cloud_text_context: boolean;
  allow_remote_screenshots: boolean;
}

export interface DualModelPrivacyStatus {
  status: 'unverified' | 'passed' | 'blocked';
  last_inspection_id?: string | null;
  local_llm_verified: boolean;
  prompt_injection_detected: boolean;
  violations_count: number;
  explanation: string;
}

export interface DualModelConfigResponse {
  preferences: DualModelPreferences;
  configured_models: Record<string, string>;
  cloud_credentials_configured: Record<string, boolean>;
  privacy_status: DualModelPrivacyStatus;
}

export interface DualModelHealthResponse {
  local_privacy_engine: {
    mandatory: boolean;
    provider: 'ollama';
    available: boolean;
    model_available: boolean;
    model: string;
    available_models: string[];
    privacy_engine_status: 'ready' | 'unavailable';
    error?: string | null;
  };
  cloud_reasoning: {
    provider: string;
    connected: boolean;
  };
  operating_mode: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  version: string;
  provider: string;
  provider_connected: boolean;
  uptime_seconds: number;
}

export interface CapabilitiesResponse {
  supported_actions: string[];
  supported_element_types: string[];
  active_provider: string;
  available_providers: string[];
  configured_models?: Record<string, string>;
  configured_providers?: Record<string, boolean>;
  privacy_boundary: string;
  max_elements: number;
  max_task_length: number;
}

export interface BackendClientError {
  code: string;
  message: string;
  status?: number;
  details?: Record<string, unknown>;
}

export interface BackendStatus {
  available: boolean;
  provider?: string;
  providerConnected: boolean;
  serviceVersion?: string;
  lastChecked?: string;
  error?: string;
}

export type ExecutionStatus =
  | 'PROPOSED_NOT_EXECUTED'
  | 'AWAITING_CONFIRMATION'
  | 'EXECUTING'
  | 'EXECUTED_UNVERIFIED'
  | 'VERIFYING'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'RETRY_PENDING'
  | 'TASK_COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'FAILED'
  | 'PRIVACY_REJECTED'
  | 'EXECUTED';

export type VerificationStatus =
  | 'UNVERIFIED'
  | 'VERIFYING'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'INCONCLUSIVE';

export interface VerificationEvidence {
  preSnapshotId: string;
  postSnapshotId: string;
  urlChanged: boolean;
  preUrl?: string;
  postUrl?: string;
  titleChanged: boolean;
  elementStateChanged: boolean;
  observedChanges: string[];
  matchedExpectedOutcome?: boolean;
}

export interface ActionVerificationResult {
  actionId: string;
  taskId: string;
  action: ActionKind;
  targetElementId?: number | null;
  status: VerificationStatus;
  executionStatus: ExecutionStatus;
  isVerified: boolean;
  reasonCode: string;
  explanation: string;
  evidence: VerificationEvidence;
  retryEligible: boolean;
  retryCount: number;
  maxRetries: number;
  verifiedAt: number;
}

export interface TaskSuccessCriterion {
  id: string;
  description: string;
  type:
    | 'url_contains'
    | 'element_visible'
    | 'element_text_matches'
    | 'element_value_matches'
    | 'action_verified'
    | 'custom';
  target?: string | number;
  expected?: string;
  satisfied?: boolean;
}

export interface TaskCompletionResult {
  taskId: string;
  isComplete: boolean;
  status: 'TASK_COMPLETED' | 'INCOMPLETE' | 'UNCERTAIN';
  satisfiedCriteria: string[];
  missingCriteria: string[];
  explanation: string;
  requiresUserClarification?: boolean;
  userQuestion?: string;
}

export interface ExecutionResult {
  success: boolean;
  actionId: string;
  action: ActionKind;
  executionStatus: ExecutionStatus;
  message: string;
  error?: string;
  code?: string;
  executedAt: number;
  targetElementId?: number | null;
  requiresUserConfirmation?: boolean;
  verification?: ActionVerificationResult;
}

export interface TaskExecutionResult {
  success: boolean;
  taskId: string;
  stage: AgentPipelineStage;
  actionProposal?: ActionProposal;
  provider?: string;
  confidence?: number;
  message: string;
  screenshotAttached?: boolean;
  ocrDetectedCount?: number;
  executionStatus: ExecutionStatus;
  verificationStatus?: VerificationStatus;
  verification?: ActionVerificationResult;
  taskCompletion?: TaskCompletionResult;
  error?: string;
  details?: Record<string, unknown>;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PerceptionElement {
  id: number;
  type: string;
  label: string | null;
  value: string | null;
  role?: string;
  bbox?: BoundingBox;
  isInteractive: boolean;
  isVisible: boolean;
  isEnabled: boolean;
  attributes?: Record<string, string>;
  isSensitive?: boolean;
  piiType?: string;
}

export interface PerceptionSnapshot {
  snapshotId: string;
  generationId: number;
  tabId: number;
  url: string;
  urlSanitized: string;
  title: string;
  elements: PerceptionElement[];
  redactedTokensCount: number;
  capturedAt: number;
  viewport?: { width: number; height: number; devicePixelRatio?: number };
}

export type PerceptionResult =
  | { ok: true; snapshot: PerceptionSnapshot }
  | { ok: false; error: string; code: string };

export function toSanitizedContext(snapshot: PerceptionSnapshot): SanitizedContext {
  return {
    page_title: snapshot.title,
    url_sanitized: snapshot.urlSanitized,
    elements: snapshot.elements.map((e) => {
      const el: SanitizedElement = {
        id: e.id,
        type: e.type,
        label: e.label || null,
        value: e.value || null,
      };
      if (e.bbox && (e.bbox.x || e.bbox.y || e.bbox.width || e.bbox.height)) {
        el.bounds = [e.bbox.x, e.bbox.y, e.bbox.width, e.bbox.height];
      }
      return el;
    }),
    image_included: false,
  };
}

export type ExtensionMessage =
  | { type: 'PING' }
  | { type: 'CLEAR_PERCEPTION_CACHE' }
  | { type: 'CLEAR_LOCAL_VAULT' }
  | { type: 'CHECK_BACKEND_HEALTH'; payload?: { baseUrl?: string } }
  | { type: 'GET_CAPABILITIES'; payload?: { baseUrl?: string } }
  | {
      type: 'SUBMIT_TASK';
      payload: {
        conversationId: string;
        taskId: string;
        targetTabId: number | string;
        task: string;
        context?: SanitizedContext;
        isMock?: boolean;
        baseUrl?: string;
        autoExecute?: boolean;
        autoVerify?: boolean;
        userConfirmed?: boolean;
        includeScreenshot?: boolean;
        consentToRemoteVision?: boolean;
        getConsent?: () => boolean;
        screenshot?: ImagePayload;
        criteria?: TaskSuccessCriterion[];
        agentSettings?: Partial<AgentSettings>;
      };
    }
  | { type: 'CAPTURE_SCREENSHOT'; payload: { tabId?: number } }
  | { type: 'INSPECT_PAGE'; payload?: { tabId?: number; autoScrollBelowFold?: boolean } }
  | {
      type: 'HIGHLIGHT_ELEMENT';
      payload: { tabId?: number; elementId: number; label?: string };
    }
  | { type: 'CLEAR_OVERLAY'; payload?: { tabId?: number } }
  | { type: 'PING_CONTENT' }
  | {
      type: 'EXECUTE_ACTION';
      payload: {
        tabId?: number;
        taskId: string;
        proposal: ActionProposal;
        snapshotId: string;
        generationId: number;
        userConfirmed?: boolean;
        highlightOverlay?: boolean;
      };
    }
  | {
      type: 'CONFIRM_ACTION';
      payload: {
        tabId?: number | string;
        taskId?: string;
        actionId: string;
      };
    }
  | {
      type: 'CANCEL_ACTION';
      payload: {
        tabId?: number | string;
        taskId?: string;
        actionId: string;
      };
    }
  | {
      type: 'VERIFY_ACTION';
      payload: {
        tabId?: number | string;
        taskId: string;
        actionId: string;
        proposal: ActionProposal;
        preSnapshot: PerceptionSnapshot;
        targetElementId?: number | null;
        retryCount?: number;
      };
    }
  | {
      type: 'VERIFY_TASK';
      payload: {
        tabId?: number | string;
        taskId: string;
        criteria?: TaskSuccessCriterion[];
      };
    }
  | {
      type: 'RECOVER_ACTION';
      payload: {
        tabId?: number | string;
        taskId: string;
        actionId: string;
        userConfirmed?: boolean;
      };
    }
  | { type: 'GET_REMOTE_VISION_CONSENT' }
  | { type: 'SET_REMOTE_VISION_CONSENT'; payload: { consent: boolean } }
  | { type: 'GET_REMOTE_TEXT_CONSENT' }
  | { type: 'SET_REMOTE_TEXT_CONSENT'; payload: { consent: boolean } }
  | { type: 'GET_DUAL_MODEL_STATUS' }
  | { type: 'UPDATE_DUAL_MODEL_PREFS'; payload: Partial<DualModelPreferences> }
  | {
      type: 'TEST_PROVIDER_CONNECTION';
      payload: {
        provider: 'ollama' | 'gemini' | 'openai' | 'anthropic' | 'rule';
        model?: string;
        baseUrl?: string;
      };
    }
  | {
      type: 'START_ORCHESTRATION';
      payload: {
        conversationId: string;
        taskId: string;
        targetTabId: number | string;
        goal: string;
        limits?: Partial<OrchestrationLimits>;
        isMock?: boolean;
        autoExecute?: boolean;
        agentSettings?: Partial<AgentSettings>;
      };
    }
  | { type: 'PAUSE_ORCHESTRATION'; payload: { taskId: string } }
  | { type: 'RESUME_ORCHESTRATION'; payload: { taskId: string; userConfirmed?: boolean } }
  | { type: 'CANCEL_ORCHESTRATION'; payload: { taskId: string } }
  | { type: 'GET_ORCHESTRATION_STATE'; payload?: { taskId?: string } }
  | { type: 'SWITCH_TASK_TAB'; payload: { taskId?: string; targetTabId: number | string } }
  | {
      type: 'DIRECT_REASON' | 'SUBMIT_REASONING';
      payload?: {
        request?: ReasoningRequest;
        consentToRemoteVision?: boolean;
        getConsent?: () => boolean;
        [key: string]: unknown;
      };
    };

// ==========================================
// Milestone 7 — Autonomous Task Planner & Orchestration
// ==========================================

export type SubgoalStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'skipped';

export interface Subgoal {
  id: string;
  description: string;
  status: SubgoalStatus;
  dependencies: string[];
  targetUrl?: string;
  targetTabId?: number | string;
  successCriteria?: TaskSuccessCriterion[];
  actionIds?: string[];
  error?: string;
  completedAt?: number;
}

export type TaskPlanStatus =
  | 'planning'
  | 'executing'
  | 'replanning'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'awaiting_confirmation';

export interface TaskPlan {
  planId: string;
  taskId: string;
  goal: string;
  subgoals: Subgoal[];
  currentSubgoalId: string | null;
  status: TaskPlanStatus;
  createdAt: number;
  updatedAt: number;
  replanCount: number;
  maxReplans: number;
}

export interface OrchestrationLimits {
  maxIterations: number; // default 15
  maxActions: number; // default 25
  maxRecoveryAttempts: number; // default 2 per action
  maxConsecutiveFailures: number; // default 3
  maxDurationMs: number; // default 300,000 (5 minutes)
  maxNoopThreshold: number; // default 3
}

export const DEFAULT_ORCHESTRATION_LIMITS: OrchestrationLimits = {
  maxIterations: 15,
  maxActions: 25,
  maxRecoveryAttempts: 2,
  maxConsecutiveFailures: 3,
  maxDurationMs: 300000,
  maxNoopThreshold: 3,
};

export type OrchestrationStatus =
  | 'IDLE'
  | 'PLANNING'
  | 'PERCEIVING'
  | 'REASONING'
  | 'VALIDATING'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'REPLANNING'
  | 'AWAITING_CONFIRMATION'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface OrchestratorSession {
  sessionId: string;
  taskId: string;
  conversationId: string;
  targetTabId: number | string;
  goal: string;
  plan: TaskPlan;
  status: OrchestrationStatus;
  iteration: number;
  actionCount: number;
  consecutiveFailures: number;
  startTime: number;
  updatedAt: number;
  currentAction?: ActionProposal;
  lastVerification?: ActionVerificationResult;
  limits: OrchestrationLimits;
  actionHistory: Array<{
    proposal: ActionProposal;
    verification?: ActionVerificationResult;
    timestamp: number;
    tabId: number | string;
  }>;
  pendingConsequentialAction?: {
    proposal: ActionProposal;
    snapshot: PerceptionSnapshot;
    tabId: number;
  };
  reasoningMode?: string;
  localPrivacyModel?: string;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  agentSettings?: AgentSettings;
  error?: string;
}

export interface OrchestrationProgressEvent {
  taskId: string;
  status: OrchestrationStatus;
  plan: TaskPlan;
  currentSubgoal?: Subgoal;
  currentAction?: ActionProposal;
  lastVerification?: ActionVerificationResult;
  iteration: number;
  actionCount: number;
  message: string;
  requiresUserConfirmation?: boolean;
  reasoningMode?: string;
  localPrivacyModel?: string;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
}
