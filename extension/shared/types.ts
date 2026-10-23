export type NavigationTab = 'chat' | 'history' | 'tabs' | 'settings';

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
  executionStatus?: ExecutionStatus;
  error?: string;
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

export type DetailTabType = 'overview' | 'conversation' | 'actions' | 'results' | 'screenshots';

export interface KeyResultItem {
  id: string;
  title: string;
  tags: string[];
  severity: 'High' | 'Medium' | 'Low';
}

export interface HistoryTaskItem {
  id: string;
  title: string;
  url: string;
  siteType: 'github' | 'youtube' | 'portal' | 'globe' | 'doc';
  status: TaskStatus;
  time: string;
  dateGroup: 'Today' | 'Yesterday' | 'Sep 20, 2026' | string;
  fullTimestamp: string;
  summary: string;
  metrics: {
    issuesFound?: number;
    highSeverity?: number;
    completionTime: string;
    taskSuccess: string;
    piiRedacted?: number;
  };
  keyResults: KeyResultItem[];
  targetTab: {
    title: string;
    url: string;
    previewThumb?: string;
  };
  conversationSnippets?: {
    role: 'user' | 'agent';
    text: string;
    time: string;
  }[];
  actionsTrace?: {
    stage: AgentPipelineStage;
    detail: string;
    status: 'ok' | 'failed';
  }[];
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

export interface UserSettings {
  theme: ThemeMode;
  language: string;
  startup: string;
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

export interface AgentSettings {
  mode: AgentModeOption;
  model: string;
  autoSelectTargetTab: boolean;
  confirmBeforeActions: boolean;
  takeScreenshotsDuringTask: boolean;
  verifyTaskCompletion: boolean;
  planningDepth: string;
  executionSpeed: string;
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
  | 'ollama';

export interface IntegrationProvider {
  id: IntegrationProviderId;
  name: string;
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
}

export interface SanitizedElement {
  id: number;
  type: string;
  label?: string | null;
  value?: string | null;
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
  | 'EXECUTED'
  | 'FAILED'
  | 'PRIVACY_REJECTED';

export interface TaskExecutionResult {
  success: boolean;
  taskId: string;
  stage: AgentPipelineStage;
  actionProposal?: ActionProposal;
  provider?: string;
  confidence?: number;
  message: string;
  executionStatus: ExecutionStatus;
  error?: string;
  details?: Record<string, unknown>;
}

export type ExtensionMessage =
  | { type: 'PING' }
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
      };
    };
