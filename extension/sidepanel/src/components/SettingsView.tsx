import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Sun,
  Globe,
  Power,
  ChevronDown,
  ChevronRight,
  Shield,
  Bot,
  Link as LinkIcon,
  Gauge,
  Keyboard,
  Sliders,
  Info,
  Edit2,
  Database,
  Lock,
  Eye,
  EyeOff,
  Trash2,
  AlertTriangle,
  Check,
  Settings as SettingsIcon,
  Scale,
  ShieldCheck,
  CheckCircle2,
  Sparkles,
  RotateCcw,
  FileText,
  Cloud,
  Download,
  Layers,
  X,
  Box,
  Folder,
  Plus,
  MousePointer,
  CircleDot,
  Mic,
  Volume2,
  RefreshCw,
  Cpu,
  MessageSquare,
  AudioLines,
  Play,
  Square,
  Compass,
  SlidersHorizontal,
  Ban,
  WifiOff,
  Clock,
  Server,
  ExternalLink,
} from 'lucide-react';
import {
  ActiveLlmInfo,
  AdvancedSettings,
  AgentSettings,
  AgentVoiceOption,
  BackendStatus,
  DefaultInteractionMode,
  DualModelConfigResponse,
  DualModelHealthResponse,
  DualModelPreferences,
  DualModelPrivacyStatus,
  IntegrationFilter,
  IntegrationKeySource,
  IntegrationProvider,
  IntegrationProviderId,
  PrivacySecuritySettings,
  ProcessingBoundaryMode,
  RedactionAuditEntry,
  RedactionEntityFilters,
  ResponseStyleOption,
  RetentionMode,
  SettingsCategory,
  StartupBehavior,
  ThemeMode,
  UserSettings,
  VisualMaskingMode,
  VoiceAgentSettings,
  VoiceListeningMode,
} from '@/shared/types';
import { BackendClient } from '@/shared/backend-client';
import { sendRuntimeMessage } from '@/shared/messages';
import { DEFAULT_PROVIDER_MODELS, STORAGE_KEYS } from '@/shared/constants';
import {
  clearRedactionAuditLog,
  DEFAULT_PRIVACY_SECURITY_SETTINGS,
  formatAuditLogAsCsv,
  formatAuditLogAsJson,
  normalizeDomainEntry,
  persistPrivacySettings,
  readPrivacySettings,
  readRedactionAuditLog,
  REDACTION_AUDIT_UPDATED_EVENT,
} from '@/shared/privacy-settings';
import { AgentPreviewOrb } from './AgentPreviewOrb';
import { AgentSettingsTab } from './AgentSettingsTab';
import { ConnectAIProviderModal } from './ConnectAIProviderModal';
import {
  DEFAULT_AGENT_SETTINGS,
  mergeAgentSettings,
  persistAgentSettings,
  readAgentSettings,
} from '@/shared/agent-settings';
import {
  AGENT_VOICE_OPTIONS,
  DEFAULT_GENERAL_SETTINGS,
  GENERAL_LANGUAGE_OPTIONS,
  RESPONSE_STYLE_OPTIONS,
  STARTUP_BEHAVIOR_OPTIONS,
  languageLabelToVoiceLanguage,
  persistGeneralSettings,
  readGeneralSettings,
  normalizeGeneralSettings,
} from '@/shared/general-settings';
import {
  DEFAULT_VOICE_AGENT_SETTINGS,
  isVoiceAgentLanguage,
  persistVoiceAgentSettings,
} from '@/shared/voice-agent-settings';
import { TokenVault } from '@/shared/privacy-pipeline';
import { readPipelineTimingLogs } from '@/shared/debug-logs';
import {
  DEFAULT_POWER_USER_SETTINGS,
  normalizePowerUserSettings,
  persistPowerUserSettings,
  PowerUserSettings,
  readPowerUserSettings,
  RuntimeMode,
} from '@/shared/power-user-settings';
import { normalizePrivacySettings } from '@/shared/privacy-settings';
import { speakAgentResponse } from '../voice-agent';

interface SettingsViewProps {
  onClearHistory?: () => void;
  onThemeChange?: (theme: ThemeMode) => void;
  onGeneralSettingsChange?: (settings: UserSettings) => void;
  agentSettings?: AgentSettings;
  onAgentSettingsChange?: (settings: AgentSettings) => void;
  voiceAgentSettings: VoiceAgentSettings;
  onVoiceAgentSettingsChange: (settings: VoiceAgentSettings) => void;
  backendStatus?: BackendStatus;
  initialCategory?: SettingsCategory;
  onActiveLlmChange?: (info: ActiveLlmInfo) => void;
  runtimeMode?: RuntimeMode;
  onRuntimeModeChange?: (mode: RuntimeMode) => void;
}

const defaultProviders: IntegrationProvider[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    capabilityTag: 'Multimodal & Vision',
    isConnected: false,
    activeModel: DEFAULT_PROVIDER_MODELS.gemini,
    availableModels: [DEFAULT_PROVIDER_MODELS.gemini, 'gemini-2.5-pro', 'gemini-2.5-flash'],
    description: 'State-of-the-art multimodal model with strong vision and reasoning capabilities.',
    longDescription:
      'Google Gemini offers powerful multimodal capabilities, ideal for vision-based browser understanding and complex task reasoning.',
    apiKey: '',
    capabilities: [
      'Vision understanding (screenshots)',
      'Multimodal reasoning',
      'Function/tool calling',
      'Fast responses',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    capabilityTag: 'Reasoning & Tool Use',
    isConnected: false,
    activeModel: DEFAULT_PROVIDER_MODELS.openai,
    availableModels: [DEFAULT_PROVIDER_MODELS.openai, 'gpt-4o-mini', 'gpt-4.1'],
    description: 'Powerful models for advanced reasoning, planning and tool use.',
    longDescription:
      'Powerful models for advanced reasoning, planning and tool use in complex web environments.',
    apiKey: '',
    capabilities: [
      'Vision understanding (screenshots)',
      'Multimodal reasoning',
      'Function/tool calling',
      'Fast responses',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    capabilityTag: 'Safety & Computer Use',
    isConnected: false,
    activeModel: DEFAULT_PROVIDER_MODELS.anthropic,
    availableModels: [DEFAULT_PROVIDER_MODELS.anthropic, 'claude-haiku-4-5', 'claude-opus-4-1'],
    description: 'Claude models with excellent reasoning and safety.',
    longDescription:
      'Claude provides nuanced DOM reasoning, safety-first alignment, and structured tool-use execution.',
    apiKey: '',
    capabilities: [
      'Vision understanding (screenshots)',
      'Multimodal reasoning',
      'Function/tool calling',
      'Fast responses',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
  {
    id: 'groq',
    name: 'Groq',
    capabilityTag: 'Ultra-Fast Open Models',
    isConnected: false,
    activeModel: 'Llama 3.3 70B Versatile',
    availableModels: ['Llama 3.3 70B Versatile', 'Llama 3.2 90B Vision', 'Mixtral 8x7B'],
    description: 'High-speed inference with open models (Llama, Mixtral, etc.).',
    longDescription:
      'Groq delivers sub-second LPUs for ultra-fast reaction times during high-frequency browser interactions.',
    apiKey: '',
    capabilities: [
      'Fast responses',
      'Multimodal reasoning',
      'Function/tool calling',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
  {
    id: 'together',
    name: 'Together AI',
    capabilityTag: 'Open-Weight Serverless',
    isConnected: false,
    activeModel: 'Meta-Llama 3.1 70B Instruct',
    availableModels: ['Meta-Llama 3.1 70B Instruct', 'Qwen 2.5 72B Instruct', 'Llama 3.2 11B Vision'],
    description: 'Access to powerful open-source models.',
    longDescription:
      'Together AI provides cost-effective, scalable access to open weights foundation models.',
    apiKey: '',
    capabilities: [
      'Multimodal reasoning',
      'Function/tool calling',
      'Fast responses',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
  {
    id: 'ollama',
    name: 'Ollama',
    capabilityTag: 'Local Runtime',
    isConnected: false,
    activeModel: DEFAULT_PROVIDER_MODELS.ollama,
    availableModels: [DEFAULT_PROVIDER_MODELS.ollama, 'llava:latest', 'qwen2.5:latest'],
    description: 'Run open-source models locally on your device.',
    longDescription:
      'Run open-source models locally on your device with 100% data residency and zero cloud transmission.',
    apiKey: '',
    baseUrl: 'http://localhost:11434',
    isLocal: true,
    capabilities: [
      'Local on-device inference',
      'Vision understanding (screenshots)',
      'Privacy preserved',
      'High accuracy for web tasks',
    ],
    temperature: 0.2,
    maxTokens: 4096,
  },
];

const providerOptions = [
  {
    name: 'Google Gemini',
    iconId: 'gemini' as IntegrationProviderId,
    models: [DEFAULT_PROVIDER_MODELS.gemini, 'gemini-2.5-pro', 'gemini-2.5-flash'],
  },
  {
    name: 'OpenAI',
    iconId: 'openai' as IntegrationProviderId,
    models: [DEFAULT_PROVIDER_MODELS.openai, 'gpt-4o-mini', 'gpt-4.1'],
  },
  {
    name: 'Anthropic',
    iconId: 'anthropic' as IntegrationProviderId,
    models: [DEFAULT_PROVIDER_MODELS.anthropic, 'claude-haiku-4-5', 'claude-opus-4-1'],
  },
  {
    name: 'Groq',
    iconId: 'groq' as IntegrationProviderId,
    models: ['Llama 3.3 70B Versatile', 'Llama 3.2 90B Vision', 'Mixtral 8x7B'],
  },
  {
    name: 'Together AI',
    iconId: 'together' as IntegrationProviderId,
    models: ['Meta-Llama 3.1 70B Instruct', 'Qwen 2.5 72B Instruct'],
  },
  {
    name: 'Ollama',
    iconId: 'ollama' as IntegrationProviderId,
    models: [DEFAULT_PROVIDER_MODELS.ollama, 'llava:latest', 'qwen2.5:latest'],
  },
];

const defaultAdvancedSettings: AdvancedSettings = {
  defaultProvider: 'Google Gemini',
  defaultModel: DEFAULT_PROVIDER_MODELS.gemini,
  temperature: 0.7,
  maxOutputTokens: 2048,
  topP: 0.9,
  requireConfirmationBeforeActions: true,
  captureHighResScreenshots: true,
  autoScrollLongPages: true,
  highlightDetectedElements: true,
  actionDelay: 500,
  enableDebugLogs: false,
  logLevel: 'Info',
  enableExperimentalFeatures: false,
  showElementBoundingBoxes: false,
  simulateActionsDryRun: false,
  allowLocalModel: false,
};

const SettingSwitch: React.FC<{
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}> = ({ checked, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6] ${
      checked ? 'bg-[#3B82F6]' : 'bg-white/15'
    }`}
  >
    <span
      className={`block w-5 h-5 rounded-full transition-transform ${
        checked ? 'translate-x-5 bg-white' : 'translate-x-0 bg-white/70'
      }`}
    />
  </button>
);

function normalizeAdvancedSettings(raw: unknown): AdvancedSettings {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const numberSetting = (key: string, fallback: number, min: number, max: number) =>
    typeof value[key] === 'number' && Number.isFinite(value[key])
      ? Math.min(max, Math.max(min, value[key] as number))
      : fallback;
  const booleanSetting = (key: string, fallback: boolean) =>
    typeof value[key] === 'boolean' ? value[key] : fallback;
  const logLevel =
    value.logLevel === 'Debug' ||
    value.logLevel === 'Info' ||
    value.logLevel === 'Warn' ||
    value.logLevel === 'Error'
      ? value.logLevel
      : defaultAdvancedSettings.logLevel;

  return {
    defaultProvider:
      typeof value.defaultProvider === 'string'
        ? value.defaultProvider.slice(0, 100)
        : defaultAdvancedSettings.defaultProvider,
    defaultModel:
      typeof value.defaultModel === 'string' && value.defaultModel.trim()
        ? value.defaultModel.slice(0, 150)
        : defaultAdvancedSettings.defaultModel,
    temperature: numberSetting('temperature', defaultAdvancedSettings.temperature, 0, 1),
    maxOutputTokens: numberSetting(
      'maxOutputTokens',
      defaultAdvancedSettings.maxOutputTokens,
      512,
      8192
    ),
    topP: numberSetting('topP', defaultAdvancedSettings.topP, 0, 1),
    requireConfirmationBeforeActions: booleanSetting(
      'requireConfirmationBeforeActions',
      defaultAdvancedSettings.requireConfirmationBeforeActions ?? true
    ),
    captureHighResScreenshots: booleanSetting(
      'captureHighResScreenshots',
      defaultAdvancedSettings.captureHighResScreenshots
    ),
    autoScrollLongPages: booleanSetting(
      'autoScrollLongPages',
      defaultAdvancedSettings.autoScrollLongPages
    ),
    highlightDetectedElements: booleanSetting(
      'highlightDetectedElements',
      defaultAdvancedSettings.highlightDetectedElements
    ),
    actionDelay: numberSetting('actionDelay', defaultAdvancedSettings.actionDelay, 0, 2000),
    enableDebugLogs: booleanSetting('enableDebugLogs', defaultAdvancedSettings.enableDebugLogs),
    logLevel,
    enableExperimentalFeatures: booleanSetting(
      'enableExperimentalFeatures',
      defaultAdvancedSettings.enableExperimentalFeatures
    ),
    showElementBoundingBoxes: booleanSetting(
      'showElementBoundingBoxes',
      defaultAdvancedSettings.showElementBoundingBoxes
    ),
    simulateActionsDryRun: booleanSetting(
      'simulateActionsDryRun',
      defaultAdvancedSettings.simulateActionsDryRun
    ),
    allowLocalModel: booleanSetting('allowLocalModel', defaultAdvancedSettings.allowLocalModel),
  };
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onClearHistory,
  onThemeChange,
  onGeneralSettingsChange,
  agentSettings: externalAgentSettings,
  onAgentSettingsChange,
  voiceAgentSettings,
  onVoiceAgentSettingsChange,
  backendStatus,
  initialCategory,
  onActiveLlmChange,
  runtimeMode = 'live_backend',
  onRuntimeModeChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  // User requested: Highlight Advanced
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    initialCategory || 'advanced'
  );
  const settingsLayoutRef = useRef<HTMLDivElement>(null);
  const settingsContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialCategory) {
      setActiveCategory(initialCategory);
    }
  }, [initialCategory]);

  useEffect(() => {
    if (typeof settingsLayoutRef.current?.scrollTo === 'function') {
      settingsLayoutRef.current.scrollTo({ top: 0 });
    }
    const activeCategoryButton =
      settingsLayoutRef.current?.querySelector<HTMLButtonElement>(
        '.settings-nav-item-active'
      );
    if (typeof activeCategoryButton?.scrollIntoView === 'function') {
      activeCategoryButton.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      });
    }
    if (typeof settingsContentRef.current?.scrollTo === 'function') {
      settingsContentRef.current.scrollTo({ top: 0 });
    }
    setIsLangOpen(false);
    setIsStartupOpen(false);
    setIsAgentVoiceOpen(false);
    setIsIntegrationsDrawerOpen(false);
  }, [activeCategory]);

  // General settings state
  const [settings, setSettings] = useState<UserSettings>(() => readGeneralSettings());
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState(settings.userName);
  const [previewingVoice, setPreviewingVoice] = useState<AgentVoiceOption | null>(null);

  const updateGeneralSettings = (updates: Partial<UserSettings>) => {
    setSettings((previous) => {
      const next = { ...previous, ...updates };
      onGeneralSettingsChange?.(next);
      return next;
    });
  };

  const updateTheme = (theme: ThemeMode) => {
    updateGeneralSettings({ theme });
    onThemeChange?.(theme);
  };

  // Agent settings state
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(() =>
    externalAgentSettings ? mergeAgentSettings(externalAgentSettings) : readAgentSettings()
  );

  const updateAgentSettings = (updater: (prev: AgentSettings) => AgentSettings) => {
    setAgentSettings((prev) => {
      const next = mergeAgentSettings(updater(prev));
      onAgentSettingsChange?.(next);
      return next;
    });
  };

  // Privacy & Security settings state
  const [privacySettings, setPrivacySettings] = useState<PrivacySecuritySettings>(
    readPrivacySettings
  );
  const [domainInput, setDomainInput] = useState<string>('');
  const [domainInputError, setDomainInputError] = useState<string | null>(null);
  const [auditLogEntries, setAuditLogEntries] = useState<RedactionAuditEntry[]>(
    readRedactionAuditLog
  );
  const [auditExportFormat, setAuditExportFormat] = useState<'json' | 'csv'>('json');

  // Remote vision & remote sanitized-text consent states (both default strictly to false)
  const [remoteVisionConsent, setRemoteVisionConsent] = useState<boolean>(false);
  const [remoteTextConsent, setRemoteTextConsent] = useState<boolean>(false);

  // Dual-model configuration & health state from backend
  const [dualModelConfig, setDualModelConfig] = useState<DualModelConfigResponse | null>(null);
  const [dualModelHealth, setDualModelHealth] = useState<DualModelHealthResponse | null>(null);
  const [dualModelPrivacy, setDualModelPrivacy] = useState<DualModelPrivacyStatus | null>(null);
  const [dualModelLoading, setDualModelLoading] = useState<boolean>(false);
  const [connectionTestStatus, setConnectionTestStatus] = useState<string | null>(null);

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(
        [STORAGE_KEYS.REMOTE_VISION_CONSENT, STORAGE_KEYS.REMOTE_TEXT_CONSENT],
        (result) => {
          setRemoteVisionConsent(result?.[STORAGE_KEYS.REMOTE_VISION_CONSENT] === true);
          setRemoteTextConsent(result?.[STORAGE_KEYS.REMOTE_TEXT_CONSENT] === true);
        }
      );
    } else {
      try {
        const savedVision = localStorage.getItem(STORAGE_KEYS.REMOTE_VISION_CONSENT);
        if (savedVision) setRemoteVisionConsent(JSON.parse(savedVision) === true);
        const savedText = localStorage.getItem(STORAGE_KEYS.REMOTE_TEXT_CONSENT);
        if (savedText) setRemoteTextConsent(JSON.parse(savedText) === true);
      } catch {
        // default false
      }
    }
  }, []);

  const refreshDualModelStatus = async () => {
    setDualModelLoading(true);
    try {
      const client = new BackendClient();
      const [cfgRes, healthRes, privRes] = await Promise.all([
        client.getModelConfig(),
        client.getModelsHealth(),
        client.getPrivacyStatus(),
      ]);
      if (cfgRes.ok) {
        setDualModelConfig(cfgRes.data);
        const prefs = cfgRes.data.preferences;
        if (prefs.operating_mode === 'local_only') {
          setLocalActiveReasoning('local_only');
        } else if (prefs.cloud_provider && prefs.cloud_provider !== 'none') {
          setLocalActiveReasoning(prefs.cloud_provider);
        } else {
          setLocalActiveReasoning('auto');
        }
      }
      if (healthRes.ok) setDualModelHealth(healthRes.data);
      if (privRes.ok) setDualModelPrivacy(privRes.data);
    } finally {
      setDualModelLoading(false);
    }
  };

  useEffect(() => {
    void refreshDualModelStatus();
  }, [backendStatus?.provider, backendStatus?.providerConnected]);

  // Keep connected provider flags & active LLM info synchronized with backend
  useEffect(() => {
    const cloudCreds = dualModelConfig?.cloud_credentials_configured;
    const ollamaReady = Boolean(dualModelHealth?.local_privacy_engine.available);
    const configuredModels = dualModelConfig?.configured_models;

    if (cloudCreds || dualModelHealth) {
      setProviders((prev) =>
        prev.map((p) => {
          const isBackendConnected =
            p.id === 'ollama'
              ? ollamaReady
              : p.id === 'gemini' || p.id === 'openai' || p.id === 'anthropic'
                ? Boolean(cloudCreds?.[p.id])
                : p.isConnected;
          const configuredModel = configuredModels?.[p.id];
          return {
            ...p,
            isConnected: isBackendConnected,
            activeModel: configuredModel || p.activeModel,
          };
        })
      );
    }

    if (onActiveLlmChange) {
      const prefs = dualModelConfig?.preferences;
      const connectedList: string[] = [];
      if (ollamaReady) connectedList.push('ollama');
      if (cloudCreds?.gemini) connectedList.push('gemini');
      if (cloudCreds?.openai) connectedList.push('openai');
      if (cloudCreds?.anthropic) connectedList.push('anthropic');

      let activeProvider = backendStatus?.provider || 'offline';
      let activeModel =
        configuredModels?.[activeProvider] ||
        DEFAULT_PROVIDER_MODELS[activeProvider as keyof typeof DEFAULT_PROVIDER_MODELS] ||
        '';
      let isConnected = Boolean(backendStatus?.providerConnected);

      if (prefs) {
        if (prefs.operating_mode === 'local_only' || prefs.cloud_provider === 'none') {
          activeProvider = 'ollama';
          activeModel =
            prefs.local_privacy_model ||
            configuredModels?.ollama ||
            DEFAULT_PROVIDER_MODELS.ollama;
          isConnected = ollamaReady;
        } else if (
          prefs.cloud_provider === 'gemini' ||
          prefs.cloud_provider === 'openai' ||
          prefs.cloud_provider === 'anthropic'
        ) {
          activeProvider = prefs.cloud_provider;
          activeModel =
            prefs.cloud_model ||
            configuredModels?.[prefs.cloud_provider] ||
            DEFAULT_PROVIDER_MODELS[prefs.cloud_provider];
          isConnected = Boolean(cloudCreds?.[prefs.cloud_provider]);
        }
      }

      onActiveLlmChange({
        provider: activeProvider,
        model: activeModel,
        connected: isConnected,
        operatingMode: prefs?.operating_mode,
        connectedProviders: connectedList,
      });
    }
  }, [dualModelConfig, dualModelHealth, backendStatus, onActiveLlmChange]);

  const handleToggleRemoteVisionConsent = (val: boolean) => {
    setRemoteVisionConsent(val);
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [STORAGE_KEYS.REMOTE_VISION_CONSENT]: val });
    }
    try {
      localStorage.setItem(STORAGE_KEYS.REMOTE_VISION_CONSENT, JSON.stringify(val));
    } catch {
      // ignore
    }
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({
        type: 'SET_REMOTE_VISION_CONSENT',
        payload: { consent: val },
      });
    } else {
      new BackendClient().updateModelPreferences({ allow_remote_screenshots: val }).catch(() => null);
    }
  };

  const handleToggleRemoteTextConsent = (val: boolean) => {
    setRemoteTextConsent(val);
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [STORAGE_KEYS.REMOTE_TEXT_CONSENT]: val });
    }
    try {
      localStorage.setItem(STORAGE_KEYS.REMOTE_TEXT_CONSENT, JSON.stringify(val));
    } catch {
      // ignore
    }
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({
        type: 'SET_REMOTE_TEXT_CONSENT',
        payload: { consent: val },
      });
    } else {
      new BackendClient().updateModelPreferences({ allow_cloud_text_context: val }).catch(() => null);
    }
  };

  const handleUpdateDualModelPrefs = async (patch: Partial<DualModelPreferences>) => {
    setConnectionTestStatus(null);
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        {
          type: 'UPDATE_DUAL_MODEL_PREFS',
          payload: patch,
        },
        (res) => {
          if (res?.success && res?.config) {
            setDualModelConfig(res.config);
            if (res.config.privacy_status) setDualModelPrivacy(res.config.privacy_status);
          } else {
            void refreshDualModelStatus();
          }
        }
      );
    } else {
      const res = await new BackendClient().updateModelPreferences(patch);
      if (res.ok) {
        setDualModelConfig((prev) =>
          prev
            ? { ...prev, preferences: res.data.preferences }
            : prev
        );
        void refreshDualModelStatus();
      }
    }
  };

  const handleTestDualConnection = async (
    provider: 'ollama' | 'gemini' | 'openai' | 'anthropic',
    model?: string
  ) => {
    setConnectionTestStatus(`Testing ${provider}...`);
    const res = await new BackendClient().testProviderConnection(provider, model);
    if (res.ok) {
      setConnectionTestStatus(
        res.data.connected
          ? `${provider} (${res.data.model || 'default'}): Connected`
          : `${provider}: Unavailable`
      );
    } else {
      setConnectionTestStatus(`${provider}: ${res.error.message}`);
    }
    await refreshDualModelStatus();
  };

  // Integrations state wired dynamically to FastAPI backend /v1/capabilities
  const [providers, setProviders] = useState<IntegrationProvider[]>(defaultProviders);
  const [backendModels, setBackendModels] = useState<Record<string, string>>(DEFAULT_PROVIDER_MODELS);

  useEffect(() => {
    const client = new BackendClient();
    client.getCapabilities().then((res) => {
      if (!res.ok) return;
      const caps = res.data;
      const models = caps.configured_models || {};
      const configured = caps.configured_providers || {};
      setBackendModels((prev) => ({ ...prev, ...models }));

      setProviders((prev) =>
        prev.map((p) => {
          const envModel = models[p.id];
          const isServerConfigured = configured[p.id] === true;
          const isActiveAndConnected =
            caps.active_provider === p.id
              ? backendStatus?.providerConnected ?? isServerConfigured
              : isServerConfigured;

          return {
            ...p,
            activeModel: envModel || p.activeModel,
            availableModels:
              envModel && !p.availableModels.includes(envModel)
                ? [envModel, ...p.availableModels]
                : p.availableModels,
            isConnected: isActiveAndConnected,
          };
        })
      );

      const activeModelId = models[caps.active_provider] || DEFAULT_PROVIDER_MODELS.gemini;
      setAgentSettings((prev) => ({
        ...prev,
        model: `${activeModelId} (Backend active: ${caps.active_provider})`,
      }));
    });
  }, [backendStatus?.provider, backendStatus?.providerConnected]);

  const [selectedProviderId, setSelectedProviderId] = useState<IntegrationProviderId>('gemini');
  const [isIntegrationsDrawerOpen, setIsIntegrationsDrawerOpen] = useState(false);
  const [keySource, setKeySource] = useState<IntegrationKeySource>('backend_env');
  const [localActiveReasoning, setLocalActiveReasoning] = useState<string>('auto');
  const [integrationFilter, setIntegrationFilter] = useState<IntegrationFilter>('all');
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<string, string>>({});
  const [isIntegrationModelOpen, setIsIntegrationModelOpen] = useState(false);
  const [showDisconnectModal, setShowDisconnectModal] = useState(false);
  const [showAdvancedModal, setShowAdvancedModal] = useState(false);
  const [advancedParams, setAdvancedParams] = useState({
    temperature: 0.2,
    maxTokens: 4096,
    customEndpoint: '',
  });

  // Persist settings
  useEffect(() => {
    persistGeneralSettings(settings);
  }, [settings]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    persistAgentSettings(agentSettings);
  }, [agentSettings]);

  useEffect(() => {
    persistPrivacySettings(privacySettings);
  }, [privacySettings]);

  useEffect(() => {
    const syncAuditLog = () => {
      setAuditLogEntries(readRedactionAuditLog());
    };
    window.addEventListener(REDACTION_AUDIT_UPDATED_EVENT, syncAuditLog);
    return () => window.removeEventListener(REDACTION_AUDIT_UPDATED_EVENT, syncAuditLog);
  }, []);

  useEffect(() => {
    try {
      // Never persist API keys in ordinary settings storage (T6.10 privacy boundary)
      const sanitizedProviders = providers.map(({ apiKey: _secret, ...rest }) => ({
        ...rest,
        apiKey: '',
      }));
      localStorage.setItem('visionagent_integrations_providers', JSON.stringify(sanitizedProviders));
    } catch {
      // ignore
    }
  }, [providers]);

  // Dropdown states
  const [isLangOpen, setIsLangOpen] = useState(false);
  const [isStartupOpen, setIsStartupOpen] = useState(false);
  const [isAgentVoiceOpen, setIsAgentVoiceOpen] = useState(false);
  const [isProviderDropdownOpen, setIsProviderDropdownOpen] = useState(false);
  const [isAdvModelDropdownOpen, setIsAdvModelDropdownOpen] = useState(false);

  // Advanced settings state
  const [advancedSettings, setAdvancedSettings] = useState<AdvancedSettings>(() => {
    try {
      const saved = localStorage.getItem('visionagent_advanced_settings');
      if (saved) return normalizeAdvancedSettings(JSON.parse(saved));
    } catch {
      // fallback
    }
    return defaultAdvancedSettings;
  });

  useEffect(() => {
    try {
      localStorage.setItem('visionagent_advanced_settings', JSON.stringify(advancedSettings));
    } catch {
      // ignore
    }
  }, [advancedSettings]);

  // Modals & Dialogs
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showResetAgentConfirm, setShowResetAgentConfirm] = useState(false);
  const [showResetPrivacyConfirm, setShowResetPrivacyConfirm] = useState(false);
  const [showResetAdvancedConfirm, setShowResetAdvancedConfirm] = useState(false);
  const [showWipeHistoryConfirm, setShowWipeHistoryConfirm] = useState(false);
  const [powerSettings, setPowerSettings] = useState<PowerUserSettings>(readPowerUserSettings);
  const importSettingsInputRef = useRef<HTMLInputElement>(null);
  const [showExportDiagnosticModal, setShowExportDiagnosticModal] = useState(false);
  const [showLogsFolderModal, setShowLogsFolderModal] = useState(false);
  const [showModelConfigModal, setShowModelConfigModal] = useState(false);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [connectModalProviderId, setConnectModalProviderId] = useState<IntegrationProviderId>('gemini');
  const [showConnectProviderSwitcher, setShowConnectProviderSwitcher] = useState(true);
  const [notificationToast, setNotificationToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setNotificationToast(msg);
    setTimeout(() => setNotificationToast(null), 2500);
  };

  const updatePowerSettings = (updates: Partial<PowerUserSettings>) => {
    setPowerSettings((previous) => {
      const next = normalizePowerUserSettings({ ...previous, ...updates });
      if (!persistPowerUserSettings(next)) {
        showToast('Power-user settings could not be saved. Check browser storage and try again.');
      }
      return next;
    });
  };

  const updateShortcut = (
    key: keyof PowerUserSettings['shortcuts'],
    value: string
  ) => {
    updatePowerSettings({
      shortcuts: { ...powerSettings.shortcuts, [key]: value },
    });
  };

  const applyComputeProfile = (profile: PowerUserSettings['computeProfile']) => {
    updatePowerSettings({ computeProfile: profile });
    updateAgentSettings((previous) => ({
      ...previous,
      perceptionMode: profile === 'power_saver' ? 'dom_only' : 'hybrid_vision',
      takeScreenshotsDuringTask: profile !== 'power_saver',
      autoScrollBelowFold: profile !== 'power_saver',
    }));
    updateGeneralSettings({
      screenshotQuality:
        profile === 'power_saver'
          ? '720p (1280x720)'
          : profile === 'balanced'
            ? '1080p (1920x1080)'
            : 'Full viewport',
    });
  };

  const updateVoiceAgentSettings = (updates: Partial<VoiceAgentSettings>) => {
    const nextSettings = { ...voiceAgentSettings, ...updates };
    onVoiceAgentSettingsChange(nextSettings);
    if (!persistVoiceAgentSettings(nextSettings)) {
      showToast('Voice settings could not be saved. Check browser storage and try again.');
    }
  };

  const categories = [
    {
      id: 'general' as SettingsCategory,
      name: 'General',
      desc: 'Appearance, language, startup',
      icon: SettingsIcon,
    },
    {
      id: 'agent' as SettingsCategory,
      name: 'Agent',
      desc: 'Behavior and automation',
      icon: Bot,
    },
    {
      id: 'privacy' as SettingsCategory,
      name: 'Privacy & Security',
      desc: 'Data, permissions',
      icon: Shield,
    },
    {
      id: 'integrations' as SettingsCategory,
      name: 'Integrations',
      desc: 'LLM providers',
      icon: LinkIcon,
    },
    {
      id: 'performance' as SettingsCategory,
      name: 'Performance',
      desc: 'Resource usage, speed',
      icon: Gauge,
    },
    {
      id: 'shortcuts' as SettingsCategory,
      name: 'Shortcuts',
      desc: 'Keyboard shortcuts',
      icon: Keyboard,
    },
    {
      id: 'advanced' as SettingsCategory,
      name: 'Advanced',
      desc: 'Model, safety, diagnostics',
      icon: Sliders,
    },
    {
      id: 'about' as SettingsCategory,
      name: 'About',
      desc: 'Version, licenses',
      icon: Info,
    },
  ];

  const filteredCategories = categories.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.desc.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const activeCategoryDetails = categories.find(
    (category) => category.id === activeCategory
  );
  const hasSettingsSummary =
    activeCategory === 'privacy' ||
    activeCategory === 'agent' ||
    activeCategory === 'advanced' ||
    (activeCategory === 'integrations' && isIntegrationsDrawerOpen);

  const handleResetPrivacySettings = () => {
    setPrivacySettings({
      ...DEFAULT_PRIVACY_SECURITY_SETTINGS,
      sensitiveTypes: { ...DEFAULT_PRIVACY_SECURITY_SETTINGS.sensitiveTypes },
      entityFilters: { ...DEFAULT_PRIVACY_SECURITY_SETTINGS.entityFilters },
      autoPauseCategories: { ...DEFAULT_PRIVACY_SECURITY_SETTINGS.autoPauseCategories },
      excludedDomains: [],
      voicePrivacy: { ...DEFAULT_PRIVACY_SECURITY_SETTINGS.voicePrivacy },
    });
    handleToggleRemoteTextConsent(false);
    handleToggleRemoteVisionConsent(false);
    setDomainInput('');
    setDomainInputError(null);
    setShowResetPrivacyConfirm(false);
    showToast('Privacy & Security settings restored to defaults.');
  };

  const handleSelectProcessingMode = (mode: ProcessingBoundaryMode) => {
    setPrivacySettings((prev) => ({
      ...prev,
      processingMode: mode,
      processScreenshotsLocally: true,
      sendOnlyRedactedToAI: true,
    }));
    if (mode === 'local_only') {
      handleToggleRemoteTextConsent(false);
      handleToggleRemoteVisionConsent(false);
      void handleUpdateDualModelPrefs({
        operating_mode: 'local_only',
        cloud_provider: 'none',
        allow_cloud_text_context: false,
        allow_remote_screenshots: false,
      });
      showToast('Switched to 100% Local / Offline Mode (zero external data egress).');
    } else {
      void handleUpdateDualModelPrefs({
        operating_mode: 'auto',
        local_fallback_enabled: true,
      });
      showToast('Switched to Hybrid / Cloud Fallback Mode.');
    }
  };

  const toggleEntityFilter = (
    key: Exclude<keyof RedactionEntityFilters, 'passwordsAuthTokens'>
  ) => {
    setPrivacySettings((prev) => {
      const nextVal = !prev.entityFilters[key];
      const nextEntity = {
        ...prev.entityFilters,
        passwordsAuthTokens: true as const,
        [key]: nextVal,
      };
      return {
        ...prev,
        entityFilters: nextEntity,
        sensitiveTypes: {
          ...prev.sensitiveTypes,
          financial: nextEntity.creditCardsFinancial,
          contact: nextEntity.emailPhone,
          governmentIds: nextEntity.governmentIds,
          pii: nextEntity.governmentIds,
          credentials: true,
        },
      };
    });
  };

  const handleAddExcludedDomain = (rawCandidate?: string) => {
    const candidate = normalizeDomainEntry(rawCandidate ?? domainInput);
    if (!candidate) {
      setDomainInputError('Enter a valid domain such as mail.google.com or 1password.com');
      return;
    }
    if (privacySettings.excludedDomains.includes(candidate)) {
      setDomainInput('');
      setDomainInputError(null);
      showToast(`${candidate} is already excluded.`);
      return;
    }
    setPrivacySettings((prev) => ({
      ...prev,
      excludedDomains: [...prev.excludedDomains, candidate],
    }));
    setDomainInput('');
    setDomainInputError(null);
    showToast(`Excluded ${candidate} from capture and reading.`);
  };

  const handleRemoveExcludedDomain = (domain: string) => {
    setPrivacySettings((prev) => ({
      ...prev,
      excludedDomains: prev.excludedDomains.filter((d) => d !== domain),
    }));
  };

  const handleExportRedactionAuditLog = (format: 'json' | 'csv' = auditExportFormat) => {
    const entries = auditLogEntries;
    const isCsv = format === 'csv';
    const content = isCsv
      ? formatAuditLogAsCsv(entries)
      : formatAuditLogAsJson(entries, privacySettings);
    const blob = new Blob([content], {
      type: isCsv ? 'text/csv;charset=utf-8' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visionagent-redaction-audit-${Date.now()}.${isCsv ? 'csv' : 'json'}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(
      `Exported redaction audit log (${entries.length} event${entries.length === 1 ? '' : 's'}) as ${format.toUpperCase()}.`
    );
  };

  const handleClearChatAndVoiceHistory = () => {
    if (onClearHistory) onClearHistory();
    void clearRedactionAuditLog();
    setAuditLogEntries([]);
    setSettings((prev) => ({ ...prev, localStorageUsed: '0 MB used' }));
    showToast('Chat, voice session history, and local token cache cleared.');
  };

  const handleClearData = () => {
    if (onClearHistory) onClearHistory();
    setSettings((prev) => ({ ...prev, localStorageUsed: '0 MB used' }));
    setShowClearConfirm(false);
    showToast('Local cache and session storage cleared.');
  };

  const selectedProvider =
    providers.find((p) => p.id === selectedProviderId) || providers[0];

  const connectedCount = providers.filter((p) => p.isConnected).length;
  const availableCount = providers.filter((p) => !p.isConnected).length;

  const filteredProviders = providers.filter((p) => {
    if (integrationFilter === 'connected') return p.isConnected;
    if (integrationFilter === 'available') return !p.isConnected;
    return true;
  });

  const applyActingLlmSelection = async (
    providerId: 'gemini' | 'openai' | 'anthropic' | 'ollama',
    modelName?: string
  ) => {
    const provObj = providers.find((p) => p.id === providerId);
    const chosenModel =
      modelName ||
      provObj?.activeModel ||
      backendModels[providerId] ||
      DEFAULT_PROVIDER_MODELS[providerId];

    const displayName =
      providerId === 'gemini'
        ? 'Google Gemini'
        : providerId === 'openai'
          ? 'OpenAI'
          : providerId === 'anthropic'
            ? 'Anthropic'
            : 'Local Ollama';

    setProviders((prev) =>
      prev.map((p) => (p.id === providerId ? { ...p, activeModel: chosenModel } : p))
    );
    updateAgentSettings((prev) => ({
      ...prev,
      model: `${chosenModel} (${displayName})`,
    }));
    setAdvancedSettings((prev) => ({
      ...prev,
      defaultProvider: displayName,
      defaultModel: chosenModel,
    }));

    const patch: Partial<DualModelPreferences> =
      providerId === 'ollama'
        ? {
            operating_mode: 'local_only',
            cloud_provider: 'none',
            local_privacy_model: chosenModel,
          }
        : {
            operating_mode: 'cloud_assisted',
            cloud_provider: providerId,
            cloud_model: chosenModel,
          };

    await handleUpdateDualModelPrefs(patch);
    showToast(`Active LLM brain set to ${displayName} (${chosenModel})`);
  };

  const handleSelectProviderModel = (providerId: IntegrationProviderId, modelName: string) => {
    setProviders((prev) =>
      prev.map((p) => (p.id === providerId ? { ...p, activeModel: modelName } : p))
    );
    if (
      providerId === 'gemini' ||
      providerId === 'openai' ||
      providerId === 'anthropic' ||
      providerId === 'ollama'
    ) {
      const currentActive =
        dualModelConfig?.preferences.operating_mode === 'local_only' ||
        dualModelConfig?.preferences.cloud_provider === 'none'
          ? 'ollama'
          : dualModelConfig?.preferences.cloud_provider;
      if (currentActive === providerId) {
        void applyActingLlmSelection(providerId, modelName);
        return;
      }
    }
    showToast(`Active model updated to ${modelName}`);
  };

  const handleDisconnectProvider = (providerId: IntegrationProviderId) => {
    setProviders((prev) =>
      prev.map((p) => (p.id === providerId ? { ...p, isConnected: false, apiKey: '' } : p))
    );
    setApiKeyInputs((prev) => ({ ...prev, [providerId]: '' }));
    if (localActiveReasoning === providerId) {
      setLocalActiveReasoning('auto');
      handleToggleRemoteTextConsent(false);
      handleToggleRemoteVisionConsent(false);
      void handleUpdateDualModelPrefs({
        operating_mode: 'auto',
        cloud_provider: 'none',
      });
    }
    setShowDisconnectModal(false);
    showToast(`${selectedProvider.name} disconnected.`);
  };

  const handleConnectProvider = (
    providerId: IntegrationProviderId,
    apiKey?: string,
    model?: string,
    baseUrl?: string
  ) => {
    const prov = providers.find((p) => p.id === providerId);
    const isCustom = providerId === 'custom';
    const isLocalOrCustom = prov?.isLocal || isCustom;
    const inputVal = apiKey ?? apiKeyInputs[providerId] ?? prov?.apiKey ?? '';

    if (
      keySource === 'browser_storage' &&
      !isLocalOrCustom &&
      !inputVal.trim()
    ) {
      showToast('Please enter an API key to connect.');
      return;
    }

    if (isCustom && !prov) {
      const endpoint = baseUrl?.trim() || 'http://localhost:1234/v1';
      const customModel = model?.trim() || 'local-model';
      const newCustomProvider: IntegrationProvider = {
        id: 'custom',
        name: 'Custom OpenAI-Compatible',
        capabilityTag: 'OpenAI-Compatible API',
        isConnected: true,
        activeModel: customModel,
        availableModels: [customModel],
        description: `Custom OpenAI-compatible endpoint (${endpoint}).`,
        longDescription:
          'Connect LM Studio, vLLM, OpenRouter, or any OpenAI-compatible HTTP endpoint.',
        apiKey: '',
        baseUrl: endpoint,
        isLocal: true,
        capabilities: [
          'OpenAI-compatible chat API',
          'Custom local or remote endpoint',
          'Flexible model selection',
        ],
        temperature: 0.2,
        maxTokens: 4096,
      };
      setProviders((prev) => [...prev, newCustomProvider]);
      if (inputVal.trim()) {
        setApiKeyInputs((prev) => ({ ...prev, custom: inputVal.trim() }));
      }
      setSelectedProviderId('custom');
      setIsIntegrationsDrawerOpen(false);
      showToast(`Custom OpenAI-Compatible (${customModel}) connected!`);
      return;
    }

    if (!prov) return;

    setProviders((prev) =>
      prev.map((p) =>
        p.id === providerId
          ? {
              ...p,
              isConnected: true,
              apiKey: '',
              activeModel: model || p.activeModel,
              availableModels:
                model && !p.availableModels.includes(model)
                  ? [model, ...p.availableModels]
                  : p.availableModels,
              baseUrl: baseUrl || p.baseUrl,
            }
          : p
      )
    );
    if (inputVal.trim()) {
      setApiKeyInputs((prev) => ({ ...prev, [providerId]: inputVal.trim() }));
    }
    setSelectedProviderId(providerId);
    showToast(`${prov.name} connected successfully!`);
  };

  const isCloudReasoningActive =
    localActiveReasoning !== 'auto' &&
    localActiveReasoning !== 'local_only' &&
    localActiveReasoning !== 'ollama' &&
    providers.some((p) => p.id === localActiveReasoning && p.isConnected);

  const handleActiveReasoningChange = async (value: string) => {
    setLocalActiveReasoning(value);
    if (value === 'auto') {
      handleToggleRemoteTextConsent(false);
      handleToggleRemoteVisionConsent(false);
      await handleUpdateDualModelPrefs({
        operating_mode: 'auto',
        cloud_provider: 'none',
      });
      showToast('Active reasoning set to Auto (Local Ollama).');
      return;
    }
    if (value === 'local_only' || value === 'ollama') {
      handleToggleRemoteTextConsent(false);
      handleToggleRemoteVisionConsent(false);
      await applyActingLlmSelection('ollama');
      return;
    }
    if (value === 'gemini' || value === 'openai' || value === 'anthropic') {
      await applyActingLlmSelection(value);
      return;
    }
    const chosen = providers.find((p) => p.id === value);
    if (chosen) {
      updateAgentSettings((prev) => ({
        ...prev,
        model: `${chosen.activeModel} (${chosen.name})`,
      }));
      setAdvancedSettings((prev) => ({
        ...prev,
        defaultProvider: chosen.name,
        defaultModel: chosen.activeModel,
      }));
      showToast(`Active LLM brain set to ${chosen.name} (${chosen.activeModel})`);
    }
  };

  const handleConnectFromModal = (
    providerId: IntegrationProviderId,
    apiKey: string,
    model: string,
    baseUrl?: string
  ) => {
    handleConnectProvider(providerId, apiKey, model, baseUrl);
  };

  const openProviderConnectModal = (
    providerId: IntegrationProviderId,
    showSwitcher: boolean
  ) => {
    setConnectModalProviderId(providerId);
    setShowConnectProviderSwitcher(showSwitcher);
    setIsIntegrationsDrawerOpen(false);
    setShowConnectModal(true);
  };

  const testProviderFromModal = async (
    providerId: IntegrationProviderId,
    model: string,
    baseUrl?: string
  ): Promise<{ status: 'success' | 'error' | 'info'; message: string }> => {
    const providerName = providers.find((provider) => provider.id === providerId)?.name ?? providerId;
    if (keySource === 'browser_storage' && providerId !== 'ollama') {
      return {
        status: 'info',
        message: 'Session API keys stay in the browser and are not sent for backend tests.',
      };
    }

    let testableProvider: 'ollama' | 'gemini' | 'openai' | 'anthropic';
    switch (providerId) {
      case 'ollama':
      case 'gemini':
      case 'openai':
      case 'anthropic':
        testableProvider = providerId;
        break;
      default:
        return {
          status: 'info',
          message: `Backend connection testing is not available for ${providerName}.`,
        };
    }

    const startedAt = performance.now();
    const response = await sendRuntimeMessage<{
      success?: boolean;
      error?: string;
      data?: {
        details?: {
          available?: boolean;
          model_available?: boolean;
          available_models?: unknown[];
          error?: string | null;
        };
      };
    }>({
      type: 'TEST_PROVIDER_CONNECTION',
      payload: {
        provider: testableProvider,
        model,
        ...(providerId === 'ollama' && baseUrl ? { baseUrl } : {}),
      },
    });

    if (!response) {
      return {
        status: 'error',
        message: 'Cannot reach the VisionAgent backend. Start it and try again.',
      };
    }
    if (response.error) {
      return { status: 'error', message: response.error };
    }

    const elapsedMs = Math.round(performance.now() - startedAt);
    const details = response.data?.details;
    if (providerId === 'ollama') {
      if (details?.available === false) {
        const endpoint = new URL(baseUrl || 'http://localhost:11434').host;
        return { status: 'error', message: `Cannot reach ${endpoint}.` };
      }

      const availableModels = Array.isArray(details?.available_models)
        ? details.available_models.filter((entry): entry is string => typeof entry === 'string')
        : [];
      if (response.success) {
        const visionModelCount = availableModels.filter((name) =>
          /vision|llava|moondream|bakllava|qwen2-vl/i.test(name)
        ).length;
        const modelSummary = `${availableModels.length} model${availableModels.length === 1 ? '' : 's'} found`;
        const visionSummary = visionModelCount
          ? ` · ${visionModelCount} vision model${visionModelCount === 1 ? '' : 's'}`
          : '';
        return {
          status: 'success',
          message: `Connected in ${elapsedMs} ms · ${modelSummary}${visionSummary}`,
        };
      }

      return {
        status: 'error',
        message:
          details?.error || 'Ollama is reachable, but the selected model is not installed.',
      };
    }

    return response.success
      ? { status: 'success', message: `Connected in ${elapsedMs} ms.` }
      : { status: 'error', message: response.error || `Could not connect to ${providerName}.` };
  };

  const renderProviderIcon = (id: IntegrationProviderId) => {
    switch (id) {
      case 'gemini':
        return (
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 2C12 7.52285 7.52285 12 2 12C7.52285 12 12 16.4771 12 22C12 16.4771 16.4771 12 22 12C16.4771 12 12 7.52285 12 2Z"
              fill="url(#geminiGrad)"
            />
            <defs>
              <linearGradient id="geminiGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
                <stop stopColor="#4da9ff" />
                <stop offset="0.5" stopColor="#9b62ff" />
                <stop offset="1" stopColor="#ff629e" />
              </linearGradient>
            </defs>
          </svg>
        );
      case 'openai':
        return (
          <svg className="w-5 h-5 shrink-0 fill-white" viewBox="0 0 24 24">
            <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1683a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4947zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1683a.0757.0757 0 0 1-.071 0l-4.8303-2.7866A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.7948.7948 0 0 0-.407-.6669zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1635a.0804.0804 0 0 1-.038-.0567V6.0748a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.4598a.7948.7948 0 0 0-.3927.6813l-.0048 6.7219zm1.1449-1.9775l2.5484-1.4725 2.5531 1.4725v2.9304l-2.5484 1.4725-2.5531-1.4725z"/>
          </svg>
        );
      case 'anthropic':
        return (
          <div className="w-5 h-5 rounded-md bg-[#241d1a] border border-[#e07a5f]/40 flex items-center justify-center font-serif font-black text-[#e07a5f] text-xs shrink-0 shadow-sm">
            A\
          </div>
        );
      case 'groq':
        return (
          <div className="w-5 h-5 rounded-md bg-[#f55036] flex items-center justify-center font-bold text-white text-[11px] font-mono shrink-0 shadow-sm">
            g
          </div>
        );
      case 'together':
        return (
          <svg className="w-5 h-5 text-[#818cf8] shrink-0 fill-current" viewBox="0 0 24 24">
            <circle cx="5" cy="6" r="2.5" />
            <circle cx="19" cy="6" r="2.5" />
            <circle cx="12" cy="12" r="2.5" />
            <circle cx="5" cy="18" r="2.5" />
            <circle cx="19" cy="18" r="2.5" />
            <path d="M5 6L12 12L19 6M5 18L12 12L19 18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        );
      case 'ollama':
        return (
          <svg className="w-5 h-5 shrink-0 stroke-white fill-none" viewBox="0 0 24 24" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 3v4M16 3v4M8 7h8a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V9a2 2 0 0 1 2-2z" />
            <circle cx="10" cy="12" r="1" fill="white" />
            <circle cx="14" cy="12" r="1" fill="white" />
            <path d="M10 16h4" />
          </svg>
        );
      case 'custom':
        return <Server className="w-5 h-5 text-[#3B82F6] shrink-0" />;
    }
  };

  const handleResetAdvancedSettings = () => {
    setAdvancedSettings(defaultAdvancedSettings);
    setShowResetAdvancedConfirm(false);
    showToast('Advanced settings restored to default values.');
  };

  const handleExportDiagnostics = () => {
    const diagnosticPayload = {
      timestamp: new Date().toISOString(),
      agentVersion: '0.1.0 (SIH26171)',
      environment: 'Chromium Side Panel / Manifest V3',
      currentConfiguration: {
        model: advancedSettings.defaultModel,
        temperature: advancedSettings.temperature,
        maxTokens: advancedSettings.maxOutputTokens,
        topP: advancedSettings.topP,
        actionDelayMs: advancedSettings.actionDelay,
        screenshotQuality: advancedSettings.captureHighResScreenshots
          ? 'High (1920x1080)'
          : 'Standard',
        debugLogsEnabled: advancedSettings.enableDebugLogs,
        logLevel: advancedSettings.logLevel,
      },
      developerFlags: {
        experimentalFeatures: advancedSettings.enableExperimentalFeatures,
        elementBoundingBoxes: advancedSettings.showElementBoundingBoxes,
        simulateActionsDryRun: advancedSettings.simulateActionsDryRun,
        allowLocalModel: advancedSettings.allowLocalModel,
      },
      systemDiagnostics: {
        userAgent: navigator.userAgent,
        online: navigator.onLine,
        screenResolution: `${window.innerWidth}x${window.innerHeight}`,
        devicePixelRatio: window.devicePixelRatio,
        hardwareConcurrency: navigator.hardwareConcurrency || 8,
      },
      pipelineTimings: readPipelineTimingLogs(),
      privacyBoundary: {
        rawPiiExported: false,
        sanitizerEnforced: true,
      },
    };

    const blob = new Blob([JSON.stringify(diagnosticPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visionagent-diagnostic-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setShowExportDiagnosticModal(false);
    showToast('Diagnostic report exported successfully.');
  };

  const handleExportSettings = () => {
    const backup = {
      format: 'visionagent-settings',
      version: 1,
      exportedAt: new Date().toISOString(),
      general: settings,
      agent: agentSettings,
      privacy: privacySettings,
      voice: voiceAgentSettings,
      advanced: advancedSettings,
      power: powerSettings,
      runtimeMode,
      credentialsIncluded: false,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `visionagent-settings-${Date.now()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    showToast('Settings exported. Provider credentials were not included.');
  };

  const handleImportSettings = async (file?: File) => {
    if (!file) return;
    try {
      const imported: unknown = JSON.parse(await file.text());
      if (
        !imported ||
        typeof imported !== 'object' ||
        (imported as Record<string, unknown>).format !== 'visionagent-settings' ||
        (imported as Record<string, unknown>).version !== 1
      ) {
        throw new Error('Unsupported settings file. Choose a VisionAgent settings export.');
      }

      const backup = imported as Record<string, unknown>;
      if (backup.general) {
        const next = normalizeGeneralSettings(backup.general);
        setSettings(next);
        setProfileNameDraft(next.userName);
        onGeneralSettingsChange?.(next);
        onThemeChange?.(next.theme);
      }
      if (backup.agent) {
        updateAgentSettings(() => mergeAgentSettings(backup.agent));
      }
      if (backup.privacy) {
        setPrivacySettings(normalizePrivacySettings(backup.privacy));
      }
      if (backup.voice && typeof backup.voice === 'object') {
        const value = backup.voice as Record<string, unknown>;
        const nextVoice = {
          enabled:
            typeof value.enabled === 'boolean'
              ? value.enabled
              : DEFAULT_VOICE_AGENT_SETTINGS.enabled,
          speakReplies:
            typeof value.speakReplies === 'boolean'
              ? value.speakReplies
              : DEFAULT_VOICE_AGENT_SETTINGS.speakReplies,
          language:
            typeof value.language === 'string' && isVoiceAgentLanguage(value.language)
              ? value.language
              : DEFAULT_VOICE_AGENT_SETTINGS.language,
        };
        onVoiceAgentSettingsChange(nextVoice);
        persistVoiceAgentSettings(nextVoice);
      }
      if (backup.advanced && typeof backup.advanced === 'object') {
        setAdvancedSettings(normalizeAdvancedSettings(backup.advanced));
      }
      if (backup.power) {
        updatePowerSettings(normalizePowerUserSettings(backup.power));
      }
      if (
        backup.runtimeMode === 'live_backend' ||
        backup.runtimeMode === 'rule_engine' ||
        backup.runtimeMode === 'mock_mode'
      ) {
        onRuntimeModeChange?.(backup.runtimeMode);
      }
      showToast('Settings imported. Provider credentials were not changed.');
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Settings could not be imported.'
      );
    } finally {
      if (importSettingsInputRef.current) importSettingsInputRef.current.value = '';
    }
  };

  const handleClearTabGroundings = () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      showToast('Tab grounding cache is only available in the browser extension.');
      return;
    }
    chrome.runtime.sendMessage({ type: 'CLEAR_PERCEPTION_CACHE' }, (response) => {
      if (chrome.runtime.lastError || !response?.success) {
        showToast('Could not clear tab grounding cache. Try again.');
        return;
      }
      showToast('Cached tab groundings and thumbnails cleared.');
    });
  };

  const handleWipeLocalHistoryAndVault = () => {
    handleClearChatAndVoiceHistory();
    TokenVault.getInstance().clear();
    setShowWipeHistoryConfirm(false);
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      showToast('History cleared, but the browser vault could not be reached from this preview.');
      return;
    }
    chrome.runtime.sendMessage(
      { type: 'CLEAR_LOCAL_VAULT' },
      (response?: { success?: boolean; error?: string }) => {
        if (chrome.runtime.lastError || !response?.success) {
          showToast(
            response?.error ||
              'History cleared, but vault tokens could not be cleared from every open tab.'
          );
          return;
        }
        showToast('Local history, audit entries, and open-tab vault keys cleared.');
      }
    );
  };

  return (
    <div className="settings-view flex-1 h-full flex flex-col text-ivory-100 font-sans overflow-hidden">
      {/* 1. Header Bar */}
      <header className="settings-header px-6 pt-5 pb-4 flex items-center justify-between border-b border-white/[0.06] shrink-0">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white font-sans">
            Settings
          </h1>
          <p className="text-xs text-ivory-muted/70 mt-0.5">
            Customize VisionAgent to work the way you want.
          </p>
        </div>

        {/* Search stays beside the title on wide layouts and moves below it in narrow containers. */}
        <div className="settings-search relative flex items-center">
          <Search className="w-3.5 h-3.5 text-ivory-muted/60 absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search settings"
            placeholder="Search settings..."
            className="settings-search-input bg-[#11141d] border border-white/10 rounded-full pl-9 pr-3.5 py-1.5 text-xs text-ivory-100 placeholder:text-ivory-muted/50 outline-none focus:border-white/25 transition-all"
          />
        </div>
      </header>

      {/* 2. Main Three-Column Layout */}
      <div ref={settingsLayoutRef} className="settings-layout flex-1 flex overflow-hidden">
        {/* Left Inner Navigation Rail */}
      <nav
        aria-label="Settings categories"
        className="settings-nav w-64 border-r border-white/[0.06] p-4 space-y-1.5 shrink-0 overflow-y-auto"
      >
          {filteredCategories.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;

            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveCategory(cat.id)}
                className={`settings-nav-item w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start gap-3 group ${
                  isActive
                    ? 'settings-nav-item-active'
                    : 'hover:bg-[#182232]'
                }`}
              >
                <div
                  className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                    isActive ? 'text-[#93c5fd]' : 'text-ivory-muted'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="truncate">
                  <div
                    className={`text-xs font-semibold leading-tight ${
                      isActive ? 'text-white' : 'text-ivory-100 group-hover:text-white'
                    }`}
                  >
                    {cat.name}
                  </div>
                  <div className="text-[10px] leading-tight truncate mt-0.5 text-ivory-muted/80">
                    {cat.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Center Panel */}
        <div
          ref={settingsContentRef}
          className={`settings-content flex-1 overflow-y-auto p-6 bg-[#0a0c10] ${
            hasSettingsSummary ? 'border-r border-white/[0.06]' : ''
          }`}
        >
          {activeCategory === 'privacy' ? (
            /* PRIVACY & SECURITY VIEW — 4 Transparent Sections (PROTECT Pillar) */
            <div className="max-w-xl space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-white">Privacy &amp; Security</h2>
                  <p className="text-xs text-ivory-muted/70 mt-0.5">
                    Control what stays local and what is redacted before any LLM sees it.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/10 text-[10px] font-medium tracking-wide text-ivory-muted">
                  See · <strong className="text-gold-light">Protect</strong> · Reason · Act · Verify
                </span>
              </div>

              {/* Privacy Guarantee Banner */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.08] shadow-card-glow flex items-center gap-4">
                <div className="w-12 h-12 rounded-full border border-gold/40 bg-black/50 flex items-center justify-center shrink-0">
                  <div className="w-7 h-7 rounded-full bg-gold/15 border border-gold/30 flex items-center justify-center text-gold-light">
                    <Lock className="w-4 h-4 text-ivory-100" />
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      Your privacy, in your control
                    </h3>
                    {privacySettings.processingMode === 'local_only' ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
                        <span className="text-emerald-400">●</span> Zero external data egress
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-[10px] font-medium text-amber-300">
                        Hybrid / Cloud Fallback
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-ivory-muted/70 leading-relaxed mt-1">
                    Local vision inspection ({dualModelConfig?.preferences.local_privacy_model || DEFAULT_PROVIDER_MODELS.ollama}) and on-device PII scrubbing run before reasoning.
                  </p>
                </div>
              </div>

              {/* SECTION 1: Local Data & PII Redaction (PROTECT Engine) */}
              <section
                data-testid="privacy-section-redaction"
                className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 mb-0.5">
                      <ShieldCheck className="w-4 h-4 text-gold-light" />
                      <h3 className="text-xs font-semibold text-white">
                        1. Local Data &amp; PII Redaction
                      </h3>
                      <span className="px-2 py-0.5 rounded-full bg-gold/15 border border-gold/30 text-[10px] font-semibold tracking-wider text-gold-light">
                        PROTECT
                      </span>
                    </div>
                    <p className="text-[11px] text-ivory-muted/70">
                      Scrub sensitive data on webpages locally before the LLM sees DOM or screenshots.
                    </p>
                  </div>
                </div>

                {/* Master Toggle: On-Device PII Redaction */}
                <div className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#0e1017] border border-white/[0.06]">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-6 h-6 rounded-md bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                      <EyeOff className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <div className="text-xs font-medium text-white">On-Device PII Redaction</div>
                      <div className="text-[11px] text-ivory-muted/70 mt-0.5">
                        Automatically mask sensitive personal information in DOM and screenshots before processing.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="On-Device PII Redaction"
                    aria-checked={privacySettings.autoDetectPII}
                    data-testid="toggle-on-device-pii-redaction"
                    onClick={() =>
                      setPrivacySettings((prev) => ({
                        ...prev,
                        autoDetectPII: !prev.autoDetectPII,
                      }))
                    }
                    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                      privacySettings.autoDetectPII ? 'bg-[#f4efe6]' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full transition-transform ${
                        privacySettings.autoDetectPII
                          ? 'translate-x-5 bg-black'
                          : 'translate-x-0 bg-white/70'
                      }`}
                    />
                  </button>
                </div>

                {/* Granular Entity Filters */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-ivory-100">
                      Granular Entity Filters
                    </span>
                    <span className="text-[10px] text-ivory-muted/60">
                      {privacySettings.autoDetectPII ? 'Active on-device' : 'Passwords remain locked'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {/* Locked On: Passwords & Auth Tokens */}
                    <button
                      type="button"
                      disabled
                      aria-label="Passwords & Auth Tokens (Locked On)"
                      data-testid="entity-filter-passwords"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-xs font-medium text-emerald-300 opacity-95 cursor-not-allowed"
                    >
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>Passwords &amp; Auth Tokens</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] uppercase tracking-wider">
                        Locked On
                      </span>
                    </button>

                    {(
                      [
                        {
                          key: 'creditCardsFinancial',
                          label: 'Credit Cards & Financial Numbers',
                        },
                        {
                          key: 'emailPhone',
                          label: 'Email Addresses & Phone Numbers',
                        },
                        {
                          key: 'governmentIds',
                          label: 'Government IDs & SSNs',
                        },
                        {
                          key: 'apiKeysSecrets',
                          label: 'API Keys & Secrets',
                          hint: 'GitHub & cloud consoles',
                        },
                      ] as const
                    ).map((item) => {
                      const active = privacySettings.entityFilters[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={active}
                          data-testid={`entity-filter-${item.key}`}
                          onClick={() => toggleEntityFilter(item.key)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs transition-all ${
                            active
                              ? 'border-gold/50 bg-gold/10 text-white font-medium'
                              : 'border-white/10 bg-[#0e1017] text-ivory-muted hover:border-white/20'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                              active
                                ? 'bg-gold border-gold text-black'
                                : 'border-white/25 bg-transparent'
                            }`}
                          >
                            {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span>{item.label}</span>
                          {'hint' in item && item.hint && (
                            <span className="text-[10px] text-ivory-muted/60 hidden sm:inline">
                              ({item.hint})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Visual Masking Mode (Segmented Pill) */}
                <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                  <div className="text-xs font-medium text-ivory-100">Visual Masking Mode</div>
                  <div
                    role="radiogroup"
                    aria-label="Visual Masking Mode"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-[#0e1017] border border-white/[0.06]"
                  >
                    {(
                      [
                        {
                          id: 'blur_and_redact' as VisualMaskingMode,
                          label: 'Blur in Screenshots + [REDACTED] in DOM',
                          badge: 'Recommended',
                          desc: 'Masks sensitive boxes locally before capture & tokenizes DOM text.',
                        },
                        {
                          id: 'strict_block' as VisualMaskingMode,
                          label: 'Strict Block',
                          desc: 'Refuse to capture pages containing detected sensitive inputs (type="password", payment forms).',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = privacySettings.visualMaskingMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-testid={`visual-masking-${opt.id}`}
                          onClick={() =>
                            setPrivacySettings((prev) => ({
                              ...prev,
                              visualMaskingMode: opt.id,
                            }))
                          }
                          className={`text-left p-2.5 rounded-lg transition-all border ${
                            selected
                              ? 'bg-[#181c28] border-gold/50 text-white'
                              : 'bg-transparent border-transparent text-ivory-muted hover:bg-white/[0.03] hover:text-ivory-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-medium leading-snug">{opt.label}</span>
                            {'badge' in opt && opt.badge && (
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[9px] font-medium shrink-0">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-ivory-muted/70 mt-1 leading-relaxed">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* SECTION 2: Processing & Network Boundary */}
              <section
                data-testid="privacy-section-network"
                className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
              >
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <WifiOff className="w-4 h-4 text-ivory-muted" />
                    <h3 className="text-xs font-semibold text-white">
                      2. Processing &amp; Network Boundary
                    </h3>
                  </div>
                  <p className="text-[11px] text-ivory-muted/70">
                    Choose whether data stays 100% local on your machine or can fall back to an external endpoint.
                  </p>
                </div>

                {/* Processing Mode Indicator & Selector (2-Card Choice) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    aria-pressed={privacySettings.processingMode === 'local_only'}
                    data-testid="processing-mode-local"
                    onClick={() => handleSelectProcessingMode('local_only')}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                      privacySettings.processingMode === 'local_only'
                        ? 'border-emerald-500/60 bg-emerald-500/10'
                        : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          100% Local / Offline Mode
                        </span>
                        {privacySettings.processingMode === 'local_only' && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-ivory-muted/75 leading-relaxed">
                        Runs strictly on local runtime (Ollama / WebGPU) with zero external network requests.
                      </p>
                    </div>
                    <span className="inline-flex w-fit items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300">
                      <span className="text-emerald-400">●</span> Zero external data egress
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={privacySettings.processingMode === 'hybrid_cloud'}
                    data-testid="processing-mode-hybrid"
                    onClick={() => handleSelectProcessingMode('hybrid_cloud')}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 ${
                      privacySettings.processingMode === 'hybrid_cloud'
                        ? 'border-gold/60 bg-gold/10'
                        : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">
                          Hybrid / Cloud Fallback
                        </span>
                        {privacySettings.processingMode === 'hybrid_cloud' && (
                          <CheckCircle2 className="w-4 h-4 text-gold-light shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-ivory-muted/75 leading-relaxed">
                        Allows encrypted requests to configured external endpoints when local hardware is unavailable.
                      </p>
                    </div>
                    <span className="inline-flex w-fit items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-medium text-ivory-muted">
                      <Cloud className="w-3 h-3" /> Sanitized egress only
                    </span>
                  </button>
                </div>

                {/* Independent Cloud Egress Consents */}
                <div
                  className={`p-3 rounded-xl bg-[#0e1017] border border-white/[0.06] space-y-2.5 ${
                    privacySettings.processingMode === 'local_only' ? 'opacity-75' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-ivory-muted">
                      External Endpoint Consents
                    </span>
                    {privacySettings.processingMode === 'local_only' && (
                      <span className="text-[10px] text-emerald-300">
                        Blocked in 100% Local Mode
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white">
                        Allow sanitized text context to cloud provider
                      </div>
                      <div className="text-[10px] text-ivory-muted/60">
                        Only local Ollama-inspected &amp; redacted task/DOM context leaves your device when enabled
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="toggle-remote-text-consent"
                      disabled={privacySettings.processingMode === 'local_only'}
                      onClick={() => handleToggleRemoteTextConsent(!remoteTextConsent)}
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                        remoteTextConsent && privacySettings.processingMode === 'hybrid_cloud'
                          ? 'bg-[#f4efe6]'
                          : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full transition-transform ${
                          remoteTextConsent && privacySettings.processingMode === 'hybrid_cloud'
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-0 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white">
                        Allow sanitized screenshots to be processed remotely
                      </div>
                      <div className="text-[10px] text-ivory-muted/60">
                        Transmit locally masked viewport screenshots to remote AI providers when enabled
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="toggle-remote-vision-consent"
                      disabled={privacySettings.processingMode === 'local_only'}
                      onClick={() => handleToggleRemoteVisionConsent(!remoteVisionConsent)}
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                        remoteVisionConsent && privacySettings.processingMode === 'hybrid_cloud'
                          ? 'bg-[#f4efe6]'
                          : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full transition-transform ${
                          remoteVisionConsent && privacySettings.processingMode === 'hybrid_cloud'
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-0 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-2 text-ivory-muted">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        Local Privacy Inspection:{' '}
                        <strong className="text-white">
                          {dualModelPrivacy?.status
                            ? dualModelPrivacy.status.toUpperCase()
                            : 'UNVERIFIED'}
                        </strong>
                        {dualModelPrivacy?.last_inspection_id
                          ? ` • ${dualModelPrivacy.violations_count} violation(s)`
                          : ''}
                      </span>
                    </div>
                    <span className="text-[10px] text-ivory-muted/60">
                      {dualModelPrivacy?.status === 'blocked'
                        ? 'Blocked'
                        : dualModelPrivacy?.status === 'passed'
                          ? 'Passed'
                          : 'Fail-Closed'}
                    </span>
                  </div>
                </div>

                {/* Screenshot & DOM Retention (Segmented Pill) */}
                <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-ivory-muted" />
                    <span className="text-xs font-medium text-ivory-100">
                      Screenshot &amp; DOM Retention
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Screenshot & DOM Retention"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-[#0e1017] border border-white/[0.06]"
                  >
                    {(
                      [
                        {
                          id: 'ephemeral' as RetentionMode,
                          label: 'Ephemeral (In-Memory Only)',
                          badge: 'Recommended',
                          desc: 'Discards page screenshots and DOM snapshots immediately after the response completes.',
                        },
                        {
                          id: 'session' as RetentionMode,
                          label: 'Session-Only',
                          desc: 'Keeps captures until the browser tab or side panel closes.',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = privacySettings.retentionMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-testid={`retention-mode-${opt.id}`}
                          onClick={() =>
                            setPrivacySettings((prev) => ({
                              ...prev,
                              retentionMode: opt.id,
                            }))
                          }
                          className={`text-left p-2.5 rounded-lg transition-all border ${
                            selected
                              ? 'bg-[#181c28] border-gold/50 text-white'
                              : 'bg-transparent border-transparent text-ivory-muted hover:bg-white/[0.03] hover:text-ivory-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-medium leading-snug">{opt.label}</span>
                            {'badge' in opt && opt.badge && (
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[9px] font-medium shrink-0">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-ivory-muted/70 mt-1 leading-relaxed">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* SECTION 3: Sensitive Site & Tab Exclusions */}
              <section
                data-testid="privacy-section-exclusions"
                className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
              >
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <Ban className="w-4 h-4 text-ivory-muted" />
                    <h3 className="text-xs font-semibold text-white">
                      3. Sensitive Site &amp; Tab Exclusions
                    </h3>
                  </div>
                  <p className="text-[11px] text-ivory-muted/70">
                    Prevent VisionAgent from accidentally reading private tabs in the background.
                  </p>
                </div>

                {/* Auto-Pause on Sensitive Categories */}
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-ivory-100">
                    Auto-Pause on Sensitive Categories
                  </div>
                  {(
                    [
                      {
                        key: 'bankingFinancial',
                        label: 'Pause automatically on Banking & Financial sites',
                        desc: 'Pauses perception and screenshots on banking, payment, and brokerage portals.',
                      },
                      {
                        key: 'incognitoPrivate',
                        label: 'Pause automatically on Incognito / Private windows',
                        desc: 'Blocks capture and DOM reading inside private browsing windows.',
                      },
                      {
                        key: 'healthcareMedical',
                        label: 'Pause automatically on Healthcare & Medical portals',
                        desc: 'Pauses reading on patient portals, telehealth, and medical record websites.',
                      },
                    ] as const
                  ).map((item) => {
                    const enabled = privacySettings.autoPauseCategories[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-4 p-2.5 rounded-xl bg-[#0e1017] border border-white/[0.05]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-white">{item.label}</div>
                          <div className="text-[10px] text-ivory-muted/65 mt-0.5">{item.desc}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label={item.label}
                          aria-checked={enabled}
                          data-testid={`toggle-autopause-${item.key}`}
                          onClick={() =>
                            setPrivacySettings((prev) => ({
                              ...prev,
                              autoPauseCategories: {
                                ...prev.autoPauseCategories,
                                [item.key]: !prev.autoPauseCategories[item.key],
                              },
                            }))
                          }
                          className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                            enabled ? 'bg-[#f4efe6]' : 'bg-white/15'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full transition-transform ${
                              enabled
                                ? 'translate-x-5 bg-black'
                                : 'translate-x-0 bg-white/70'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Excluded Domains List (Tag Input) */}
                <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                  <div>
                    <label
                      htmlFor="excluded-domains-input"
                      className="text-xs font-medium text-ivory-100 block"
                    >
                      Excluded Domains List
                    </label>
                    <p className="text-[10px] text-ivory-muted/65 mt-0.5">
                      Domains VisionAgent is never allowed to read or capture.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      id="excluded-domains-input"
                      type="text"
                      value={domainInput}
                      onChange={(e) => {
                        setDomainInput(e.target.value);
                        if (domainInputError) setDomainInputError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          handleAddExcludedDomain();
                        }
                      }}
                      placeholder="e.g. mail.google.com, 1password.com"
                      className="flex-1 min-w-0 bg-[#0e1017] border border-white/10 rounded-xl px-3 py-2 text-xs text-ivory-100 placeholder:text-ivory-muted/50 outline-none focus:border-gold/50 transition-all"
                    />
                    <button
                      type="button"
                      data-testid="add-excluded-domain-btn"
                      onClick={() => handleAddExcludedDomain()}
                      className="px-3 py-2 rounded-xl bg-[#181c28] border border-white/10 hover:border-white/25 text-xs font-medium text-ivory-100 inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </div>

                  {domainInputError && (
                    <p className="text-[11px] text-rose-400">{domainInputError}</p>
                  )}

                  {privacySettings.excludedDomains.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1" data-testid="excluded-domains-tags">
                      {privacySettings.excludedDomains.map((domain) => (
                        <span
                          key={domain}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-xs text-ivory-100"
                        >
                          <Globe className="w-3 h-3 text-ivory-muted shrink-0" />
                          <span>{domain}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${domain}`}
                            onClick={() => handleRemoveExcludedDomain(domain)}
                            className="text-ivory-muted hover:text-rose-400 transition-colors"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-ivory-muted/60">
                      <span>Quick add:</span>
                      {['mail.google.com', '1password.com'].map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => handleAddExcludedDomain(suggestion)}
                          className="px-2 py-0.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-ivory-muted hover:text-white transition-colors"
                        >
                          + {suggestion}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* SECTION 4: Voice & Microphone Privacy (For Voice Live Mode) */}
              <section
                data-testid="privacy-section-voice"
                className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 mb-0.5">
                      <Mic className="w-4 h-4 text-ivory-muted" />
                      <h3 className="text-xs font-semibold text-white">
                        4. Voice &amp; Microphone Privacy
                      </h3>
                    </div>
                    <p className="text-[11px] text-ivory-muted/70">
                      Controls microphone activation and audio processing in Voice Live Mode.
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] text-ivory-muted shrink-0">
                    Voice Live Mode
                  </span>
                </div>

                {/* Push-to-Talk vs Continuous Listening (Segmented Pill) */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-ivory-100">
                    Microphone Activation
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Voice Microphone Activation Mode"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-[#0e1017] border border-white/[0.06]"
                  >
                    {(
                      [
                        {
                          id: 'push_to_talk' as VoiceListeningMode,
                          label: 'Push-to-Talk',
                          desc: 'Require holding Space or clicking the orb to capture audio instead of open-mic listening.',
                        },
                        {
                          id: 'continuous' as VoiceListeningMode,
                          label: 'Continuous Listening',
                          desc: 'Keep listening hands-free and allow automatic voice barge-in during live sessions.',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = privacySettings.voicePrivacy.listeningMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-testid={`voice-mode-${opt.id}`}
                          onClick={() =>
                            setPrivacySettings((prev) => ({
                              ...prev,
                              voicePrivacy: {
                                ...prev.voicePrivacy,
                                listeningMode: opt.id,
                              },
                            }))
                          }
                          className={`text-left p-2.5 rounded-lg transition-all border ${
                            selected
                              ? 'bg-[#181c28] border-gold/50 text-white'
                              : 'bg-transparent border-transparent text-ivory-muted hover:bg-white/[0.03] hover:text-ivory-100'
                          }`}
                        >
                          <div className="text-xs font-medium">{opt.label}</div>
                          <p className="text-[10px] text-ivory-muted/70 mt-1 leading-relaxed">
                            {opt.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Local Speech-to-Text Toggle */}
                <div className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#0e1017] border border-white/[0.05]">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white">Local Speech-to-Text</div>
                    <div className="text-[10px] text-ivory-muted/65 mt-0.5">
                      Process voice transcription on-device (Whisper/WebSpeech) without cloud audio streaming.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="Local Speech-to-Text"
                    aria-checked={privacySettings.voicePrivacy.localSpeechToText}
                    data-testid="toggle-local-stt"
                    onClick={() =>
                      setPrivacySettings((prev) => ({
                        ...prev,
                        voicePrivacy: {
                          ...prev.voicePrivacy,
                          localSpeechToText: !prev.voicePrivacy.localSpeechToText,
                        },
                      }))
                    }
                    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                      privacySettings.voicePrivacy.localSpeechToText
                        ? 'bg-[#f4efe6]'
                        : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full transition-transform ${
                        privacySettings.voicePrivacy.localSpeechToText
                          ? 'translate-x-5 bg-black'
                          : 'translate-x-0 bg-white/70'
                      }`}
                    />
                  </button>
                </div>

                {/* Clear Session & Audit Data (Compact Action Row) */}
                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
                  <button
                    type="button"
                    data-testid="clear-chat-voice-history-btn"
                    onClick={handleClearChatAndVoiceHistory}
                    className="px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Chat &amp; Voice History</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded-lg bg-[#0e1017] border border-white/10 p-0.5">
                      {(['json', 'csv'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setAuditExportFormat(fmt)}
                          className={`px-2 py-1 rounded-md text-[10px] font-medium uppercase transition-colors ${
                            auditExportFormat === fmt
                              ? 'bg-white/15 text-white'
                              : 'text-ivory-muted hover:text-white'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      data-testid="export-redaction-audit-btn"
                      onClick={() => handleExportRedactionAuditLog(auditExportFormat)}
                      className="px-3 py-2 rounded-xl bg-[#181c28] border border-white/10 hover:border-white/25 text-ivory-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Redaction Audit Log</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>
          ) : activeCategory === 'agent' ? (
            <AgentSettingsTab
              agentSettings={agentSettings}
              onUpdateAgentSettings={updateAgentSettings}
              voiceAgentSettings={voiceAgentSettings}
              onUpdateVoiceAgentSettings={updateVoiceAgentSettings}
              providers={providers}
              backendModels={backendModels}
              dualModelConfig={dualModelConfig}
              onSelectActingLlm={(providerId, modelName) => {
                void applyActingLlmSelection(providerId, modelName);
              }}
              onOpenModelConfigModal={() => setShowModelConfigModal(true)}
              onToast={showToast}
            />
          ) : activeCategory === 'general' ? (
            /* GENERAL SETTINGS VIEW (Focused Single Column) */
            <div className="max-w-xl space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">General</h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  Appearance, language, side-panel startup, voice output, and response style
                </p>
              </div>

              {/* Compact Horizontal Profile Banner */}
              <div className="p-3.5 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-full border border-[#3B82F6]/40 bg-[#3B82F6]/10 flex items-center justify-center shrink-0">
                    <div className="w-3.5 h-3.5 rounded-full bg-[#3B82F6]" />
                  </div>
                  {isEditingProfile ? (
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <input
                        type="text"
                        aria-label="Profile name"
                        value={profileNameDraft}
                        onChange={(e) => setProfileNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const trimmed = profileNameDraft.trim();
                            if (trimmed) {
                              updateGeneralSettings({ userName: trimmed });
                              showToast('Profile name updated.');
                            }
                            setIsEditingProfile(false);
                          } else if (e.key === 'Escape') {
                            setProfileNameDraft(settings.userName);
                            setIsEditingProfile(false);
                          }
                        }}
                        className="min-w-0 flex-1 bg-[#181c28] border border-[#3B82F6]/60 rounded-lg px-2.5 py-1 text-xs text-ivory-100 outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = profileNameDraft.trim();
                          if (trimmed) {
                            updateGeneralSettings({ userName: trimmed });
                            showToast('Profile name updated.');
                          }
                          setIsEditingProfile(false);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium accent-blue-pill bg-[#3B82F6] text-white shrink-0"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfileNameDraft(settings.userName);
                          setIsEditingProfile(false);
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] text-ivory-muted hover:text-white border border-white/10 shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        {settings.userName}
                      </div>
                      <div className="text-[11px] text-ivory-muted/65 truncate">
                        {settings.userEmail || 'Local profile · On-device preferences'}
                      </div>
                    </div>
                  )}
                </div>
                {!isEditingProfile && (
                  <button
                    type="button"
                    aria-label="Edit profile name"
                    onClick={() => {
                      setProfileNameDraft(settings.userName);
                      setIsEditingProfile(true);
                    }}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-ivory-muted hover:text-white transition-colors shrink-0"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Appearance */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow">
                <div className="flex items-center gap-2.5 mb-1">
                  <Sun className="w-4 h-4 text-ivory-muted" />
                  <h3 className="text-xs font-semibold text-white">Appearance</h3>
                </div>
                <p className="text-[11px] text-ivory-muted/70 mb-3.5">
                  Choose your preferred theme and visual style.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <button
                    type="button"
                    aria-pressed={settings.theme === 'light'}
                    onClick={() => updateTheme('light')}
                    className={`p-2 rounded-xl cursor-pointer transition-colors border text-center ${
                      settings.theme === 'light'
                        ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                        : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                    }`}
                  >
                    <div className="aspect-[16/10] rounded-lg bg-[#f0f2f5] border border-black/10 p-2 flex flex-col justify-between mb-2">
                      <div className="h-1.5 w-8 rounded bg-black/30" />
                      <div className="space-y-1">
                        <div className="h-1 w-full rounded bg-black/15" />
                        <div className="h-1 w-2/3 rounded bg-black/15" />
                      </div>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 text-xs text-ivory-200">
                      <span>Light</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={settings.theme === 'dark'}
                    onClick={() => updateTheme('dark')}
                    className={`p-2 rounded-xl cursor-pointer transition-colors border text-center ${
                      settings.theme === 'dark'
                        ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                        : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                    }`}
                  >
                    <div className="aspect-[16/10] rounded-lg bg-[#07080a] border border-white/10 p-2 flex flex-col justify-between mb-2">
                      <div className="h-1.5 w-8 rounded bg-white/40" />
                      <div className="space-y-1">
                        <div className="h-1 w-full rounded bg-white/15" />
                        <div className="h-1 w-2/3 rounded bg-white/15" />
                      </div>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 text-xs text-ivory-100 font-medium">
                      <span>Dark</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={settings.theme === 'system'}
                    onClick={() => updateTheme('system')}
                    className={`p-2 rounded-xl cursor-pointer transition-colors border text-center ${
                      settings.theme === 'system'
                        ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                        : 'border-white/10 bg-[#0e1017] hover:border-white/20'
                    }`}
                  >
                    <div className="theme-preview-system aspect-[16/10] rounded-lg border border-white/15 p-2 flex flex-col justify-between mb-2">
                      <div className="h-1.5 w-8 rounded bg-black/40" />
                      <div className="space-y-1">
                        <div className="h-1 w-full rounded bg-white/20" />
                        <div className="h-1 w-2/3 rounded bg-white/20" />
                      </div>
                    </div>
                    <div className="flex items-center justify-center gap-1.5 text-xs text-ivory-200">
                      <span>System</span>
                    </div>
                  </button>
                </div>
              </div>

              {/* Language */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between shadow-card-glow relative">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <Globe className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Language</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Controls UI display and default Voice Live language.
                    </p>
                    <p className="text-[10px] text-ivory-muted/55 mt-0.5">
                      Used for voice recognition and responses
                    </p>
                  </div>
                </div>
                <div className="relative self-start sm:self-center shrink-0">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={isLangOpen}
                    onClick={() => {
                      setIsLangOpen(!isLangOpen);
                      setIsStartupOpen(false);
                      setIsAgentVoiceOpen(false);
                    }}
                    className="flex items-center justify-between gap-2 bg-[#181c28] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 hover:border-white/20 min-w-[148px]"
                  >
                    <span>{settings.language}</span>
                    <ChevronDown className="w-3 h-3 text-ivory-muted shrink-0" />
                  </button>
                  {isLangOpen && (
                    <div
                      role="listbox"
                      aria-label="Language options"
                      className="absolute right-0 mt-1 w-48 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs"
                    >
                      {GENERAL_LANGUAGE_OPTIONS.map((option) => {
                        const isSelected = settings.language === option.label;
                        return (
                          <button
                            key={option.voiceLanguage}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              updateGeneralSettings({ language: option.label });
                              updateVoiceAgentSettings({ language: option.voiceLanguage });
                              setIsLangOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                              isSelected
                                ? 'bg-[#3B82F6]/15 text-white font-medium'
                                : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            <span>{option.label}</span>
                            {isSelected && <Check className="w-3 h-3 text-[#3B82F6] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Startup */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between shadow-card-glow relative">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <Power className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Startup</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Choose what happens when VisionAgent opens in the side panel.
                    </p>
                  </div>
                </div>
                <div className="relative self-start sm:self-center shrink-0">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={isStartupOpen}
                    onClick={() => {
                      setIsStartupOpen(!isStartupOpen);
                      setIsLangOpen(false);
                      setIsAgentVoiceOpen(false);
                    }}
                    className="flex items-center justify-between gap-2 bg-[#181c28] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 hover:border-white/20 min-w-[205px]"
                  >
                    <span className="truncate">{settings.startup}</span>
                    <ChevronDown className="w-3 h-3 text-ivory-muted shrink-0" />
                  </button>
                  {isStartupOpen && (
                    <div
                      role="listbox"
                      aria-label="Startup options"
                      className="absolute right-0 mt-1 w-60 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs"
                    >
                      {STARTUP_BEHAVIOR_OPTIONS.map((option: StartupBehavior) => {
                        const isSelected = settings.startup === option;
                        return (
                          <button
                            key={option}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              updateGeneralSettings({ startup: option });
                              setIsStartupOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-[#3B82F6]/15 text-white font-medium'
                                : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            <span>{option}</span>
                            {isSelected && <Check className="w-3 h-3 text-[#3B82F6] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Default Interaction Mode */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <Compass className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Default Interaction Mode</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Choose whether clicking the extension opens the text composer or immediately starts listening in Voice Live mode.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0e1017] border border-white/[0.06]">
                  {(
                    [
                      { id: 'chat' as DefaultInteractionMode, label: 'Chat', Icon: MessageSquare },
                      {
                        id: 'voice' as DefaultInteractionMode,
                        label: 'Voice Live',
                        Icon: AudioLines,
                      },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const isSelected = (settings.defaultInteractionMode || 'chat') === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => updateGeneralSettings({ defaultInteractionMode: id })}
                        className={`py-2 px-3 rounded-lg text-xs flex items-center justify-center gap-1.5 transition-colors ${
                          isSelected
                            ? 'accent-blue-pill bg-[#3B82F6] text-white font-medium'
                            : 'text-ivory-muted hover:text-white hover:bg-white/[0.04]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Side Panel Auto-Context */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] flex items-center justify-between gap-4 shadow-card-glow">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <Layers className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Auto-attach active tab</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Automatically share active tab context when opening VisionAgent.
                    </p>
                    <p className="text-[10px] text-ivory-muted/55 mt-0.5">
                      Turn off for a blank-slate chat without reading the current page first.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Auto-attach active tab"
                  aria-checked={settings.autoAttachActiveTab !== false}
                  onClick={() =>
                    updateGeneralSettings({
                      autoAttachActiveTab: !(settings.autoAttachActiveTab !== false),
                    })
                  }
                  className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                    settings.autoAttachActiveTab !== false ? 'bg-[#3B82F6]' : 'bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full transition-transform ${
                      settings.autoAttachActiveTab !== false
                        ? 'translate-x-5 bg-[#ffffff]'
                        : 'translate-x-0 bg-white/70'
                    }`}
                  />
                </button>
              </div>

              {/* Voice & Audio Output */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-3.5">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <Volume2 className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Voice &amp; Audio Output</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Pick an assistant voice and choose whether Chat replies are read aloud.
                    </p>
                  </div>
                </div>

                {/* Agent Voice */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pt-1">
                  <div>
                    <div className="text-xs font-medium text-ivory-100">Agent Voice</div>
                    <div className="text-[10px] text-ivory-muted/60">
                      {AGENT_VOICE_OPTIONS.find(
                        (v) => v.id === (settings.agentVoice || 'Nova')
                      )?.description || 'Warm & balanced'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <button
                        type="button"
                        aria-haspopup="listbox"
                        aria-expanded={isAgentVoiceOpen}
                        aria-label="Agent Voice"
                        onClick={() => {
                          setIsAgentVoiceOpen(!isAgentVoiceOpen);
                          setIsLangOpen(false);
                          setIsStartupOpen(false);
                        }}
                        className="flex items-center justify-between gap-2 bg-[#181c28] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 hover:border-white/20 min-w-[110px]"
                      >
                        <span>{settings.agentVoice || 'Nova'}</span>
                        <ChevronDown className="w-3 h-3 text-ivory-muted shrink-0" />
                      </button>
                      {isAgentVoiceOpen && (
                        <div
                          role="listbox"
                          aria-label="Agent voice options"
                          className="absolute right-0 mt-1 w-44 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs"
                        >
                          {AGENT_VOICE_OPTIONS.map((voiceProfile) => {
                            const isSelected =
                              (settings.agentVoice || 'Nova') === voiceProfile.id;
                            return (
                              <button
                                key={voiceProfile.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => {
                                  updateGeneralSettings({ agentVoice: voiceProfile.id });
                                  setIsAgentVoiceOpen(false);
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                                  isSelected
                                    ? 'bg-[#3B82F6]/15 text-white font-medium'
                                    : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                                }`}
                              >
                                <div>
                                  <div>{voiceProfile.label}</div>
                                  <div className="text-[10px] text-ivory-muted/60">
                                    {voiceProfile.description}
                                  </div>
                                </div>
                                {isSelected && (
                                  <Check className="w-3 h-3 text-[#3B82F6] shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const activeVoice = settings.agentVoice || 'Nova';
                        if (previewingVoice === activeVoice) {
                          if (typeof window !== 'undefined' && window.speechSynthesis) {
                            window.speechSynthesis.cancel();
                          }
                          setPreviewingVoice(null);
                          return;
                        }
                        const profile =
                          AGENT_VOICE_OPTIONS.find((v) => v.id === activeVoice) ||
                          AGENT_VOICE_OPTIONS[0];
                        setPreviewingVoice(profile.id);
                        const started = speakAgentResponse(
                          profile.previewText,
                          languageLabelToVoiceLanguage(settings.language),
                          {
                            voice: profile.id,
                            onEnd: () => setPreviewingVoice(null),
                          }
                        );
                        if (!started) {
                          setPreviewingVoice(null);
                          showToast('Speech synthesis preview is unavailable in this browser.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs text-ivory-100 transition-colors shrink-0"
                    >
                      {previewingVoice === (settings.agentVoice || 'Nova') ? (
                        <>
                          <Square className="w-3 h-3 fill-current text-[#3B82F6]" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current text-[#3B82F6]" />
                          <span>Preview</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Auto-read responses in Chat */}
                <div className="flex items-center justify-between gap-4 pt-2 border-t border-white/[0.06]">
                  <div>
                    <div className="text-xs font-medium text-ivory-100">
                      Auto-read responses in Chat
                    </div>
                    <div className="text-[11px] text-ivory-muted/70">
                      Speak agent replies aloud even when typing in Chat.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="Auto-read responses in Chat"
                    aria-checked={Boolean(settings.autoReadChatResponses)}
                    onClick={() =>
                      updateGeneralSettings({
                        autoReadChatResponses: !settings.autoReadChatResponses,
                      })
                    }
                    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                      settings.autoReadChatResponses ? 'bg-[#3B82F6]' : 'bg-white/20'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full transition-transform ${
                        settings.autoReadChatResponses
                          ? 'translate-x-5 bg-[#ffffff]'
                          : 'translate-x-0 bg-white/70'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Response Style / Conciseness */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0 mt-0.5">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">Response Style</h3>
                    <p className="text-[11px] text-ivory-muted/70">
                      Choose between quick summaries or detailed step-by-step explanations in the side panel.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-[#0e1017] border border-white/[0.06]">
                  {RESPONSE_STYLE_OPTIONS.map((styleOpt) => {
                    const isSelected =
                      (settings.responseStyle || 'Balanced') === styleOpt.id;
                    return (
                      <button
                        key={styleOpt.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() =>
                          updateGeneralSettings({
                            responseStyle: styleOpt.id as ResponseStyleOption,
                          })
                        }
                        className={`py-2 px-2.5 rounded-lg text-xs transition-colors text-center ${
                          isSelected
                            ? 'accent-blue-pill bg-[#3B82F6] text-white font-medium'
                            : 'text-ivory-muted hover:text-white hover:bg-white/[0.04]'
                        }`}
                      >
                        {styleOpt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-ivory-muted/65">
                  {
                    RESPONSE_STYLE_OPTIONS.find(
                      (s) => s.id === (settings.responseStyle || 'Balanced')
                    )?.summary
                  }
                </p>
              </div>
            </div>
          ) : activeCategory === 'integrations' ? (
            /* INTEGRATIONS VIEW (Streamlined Dual-LLM & Provider Grid) */
            <div className="max-w-2xl space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Integrations</h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  Connect LLM providers and configure VisionAgent&apos;s active reasoning brain.
                </p>
              </div>

              {/* Dual-LLM Architecture & Key Source Banner */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.08] shadow-card-glow relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2.5 z-10 min-w-0 flex-1">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Dual-LLM Architecture &amp; AI Models
                    </h3>
                    <p className="text-xs text-ivory-muted/70 leading-relaxed mt-1">
                      {keySource === 'backend_env'
                        ? 'All page perception is inspected locally by Ollama first. Cloud API credentials stay strictly in the backend .env environment and are never stored in browser extension storage.'
                        : 'All page perception is inspected locally by Ollama first. Browser Storage mode keeps session BYOK credentials strictly in memory (never written to plain localStorage).'}
                    </p>
                  </div>

                  {/* Key Source Selector (Resolves Backend .env vs Browser Storage contradiction) */}
                  <div className="inline-flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-medium text-ivory-muted">Key Source:</span>
                    <div className="inline-flex p-0.5 rounded-xl bg-[#0e1017] border border-white/10">
                      <button
                        type="button"
                        aria-pressed={keySource === 'backend_env'}
                        onClick={() => setKeySource('backend_env')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] transition-colors ${
                          keySource === 'backend_env'
                            ? 'accent-blue-pill bg-[#3B82F6] text-white font-medium'
                            : 'text-ivory-muted hover:text-white'
                        }`}
                      >
                        Backend .env
                      </button>
                      <button
                        type="button"
                        aria-pressed={keySource === 'browser_storage'}
                        onClick={() => setKeySource('browser_storage')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] transition-colors ${
                          keySource === 'browser_storage'
                            ? 'accent-blue-pill bg-[#3B82F6] text-white font-medium'
                            : 'text-ivory-muted hover:text-white'
                        }`}
                      >
                        Browser Storage
                      </button>
                    </div>
                  </div>
                </div>

                <div className="relative shrink-0 w-20 h-20 hidden sm:flex items-center justify-center">
                  <AgentPreviewOrb size={80} mode="Careful" />
                </div>
              </div>

              {/* Compact 2-Row AI Model Configuration Card */}
              <div
                data-testid="ai-model-configuration"
                className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.08] shadow-card-glow space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-[#3B82F6]" />
                      <span>AI Model Configuration</span>
                    </h3>
                    <p className="text-[11px] text-ivory-muted/70 mt-0.5">
                      Mandatory local Ollama inspection paired with your active reasoning brain.
                    </p>
                  </div>
                </div>

                {/* Row 1 — Local Privacy Engine (Mandatory) */}
                <div className="p-3 rounded-xl bg-[#0e1017] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-white">Local Privacy Model</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Mandatory • Ollama
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-ivory-muted mt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            dualModelHealth?.local_privacy_engine.available
                              ? 'bg-emerald-400'
                              : 'bg-amber-400'
                          }`}
                        />
                        <span
                          className={
                            dualModelHealth?.local_privacy_engine.available
                              ? 'text-emerald-400 font-medium'
                              : 'text-amber-400 font-medium'
                          }
                        >
                          {dualModelHealth?.local_privacy_engine.available
                            ? 'Connected'
                            : 'Unavailable'}
                        </span>
                      </span>
                      <span className="text-ivory-muted/40">·</span>
                      <span className="truncate font-mono text-[11px] text-ivory-200">
                        Ollama ·{' '}
                        {dualModelConfig?.preferences.local_privacy_model ||
                          dualModelHealth?.local_privacy_engine.model ||
                          'llama3.2-vision'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label="Local Privacy Model"
                      value={
                        dualModelConfig?.preferences.local_privacy_model ||
                        dualModelHealth?.local_privacy_engine.model ||
                        'llama3.2-vision'
                      }
                      onChange={(e) =>
                        void handleUpdateDualModelPrefs({ local_privacy_model: e.target.value })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-[#11141d] border border-white/15 text-xs text-white"
                    >
                      {Array.from(
                        new Set([
                          dualModelConfig?.preferences.local_privacy_model || 'llama3.2-vision',
                          ...(dualModelHealth?.local_privacy_engine.available_models || []),
                          'llama3.2-vision',
                        ])
                      ).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      aria-label="Refresh Ollama status"
                      title="Refresh model status"
                      onClick={() => void refreshDualModelStatus()}
                      disabled={dualModelLoading}
                      className="p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] border border-white/10 text-ivory-200 transition-colors"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${dualModelLoading ? 'animate-spin' : ''}`}
                      />
                    </button>

                    {(dualModelHealth?.local_privacy_engine.error ||
                      (dualModelHealth && !dualModelHealth.local_privacy_engine.available)) && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleTestDualConnection(
                            'ollama',
                            dualModelConfig?.preferences.local_privacy_model
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-[11px] font-medium text-amber-300"
                      >
                        Check Health
                      </button>
                    )}
                  </div>
                </div>

                {/* Row 2 — Active Reasoning Model (Single Selector Driven by Connected Providers) */}
                <div className="p-3 rounded-xl bg-[#0e1017] border border-white/10 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">Task Reasoning Model</div>
                      <div className="text-[11px] text-ivory-muted/70 mt-0.5">
                        Select Auto (Local Ollama) or any connected provider below.
                      </div>
                    </div>

                    <select
                      aria-label="Active Reasoning Model"
                      value={localActiveReasoning}
                      onChange={(e) => void handleActiveReasoningChange(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#11141d] border border-white/15 text-xs text-white sm:min-w-[210px]"
                    >
                      <option value="auto">Auto (Local Ollama)</option>
                      <option value="local_only">Local Only (Ollama)</option>
                      {providers
                        .filter((p) => p.isConnected && p.id !== 'ollama')
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.activeModel}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/[0.06]">
                    <span className="text-ivory-muted">Fallback to Local Ollama</span>
                    <button
                      type="button"
                      aria-label="Toggle Local Fallback"
                      onClick={() =>
                        void handleUpdateDualModelPrefs({
                          local_fallback_enabled: !(
                            dualModelConfig?.preferences.local_fallback_enabled ?? true
                          ),
                        })
                      }
                      className={`w-9 h-5 rounded-full transition-colors relative p-0.5 ${
                        (dualModelConfig?.preferences.local_fallback_enabled ?? true)
                          ? 'bg-[#3B82F6]'
                          : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full transition-transform ${
                          (dualModelConfig?.preferences.local_fallback_enabled ?? true)
                            ? 'translate-x-4 bg-[#ffffff]'
                            : 'translate-x-0 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Independent Cloud Privacy Consent Summary (Strictly Default OFF until Cloud Model Active) */}
                <div className="p-3 rounded-xl bg-[#0e1017] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold text-white">
                      Cloud Transmission Consents (Both Default OFF)
                    </div>
                    {!isCloudReasoningActive && (
                      <span className="text-[10px] text-ivory-muted/60">
                        Activate a cloud model above to configure
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                    <label
                      className={`flex items-center gap-2 ${
                        isCloudReasoningActive
                          ? 'cursor-pointer text-ivory-muted'
                          : 'cursor-not-allowed text-ivory-muted/45'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!isCloudReasoningActive}
                        checked={isCloudReasoningActive && remoteTextConsent}
                        onChange={(e) => handleToggleRemoteTextConsent(e.target.checked)}
                      />
                      <span>Allow sanitized text context to cloud provider</span>
                    </label>
                    <label
                      className={`flex items-center gap-2 ${
                        isCloudReasoningActive
                          ? 'cursor-pointer text-ivory-muted'
                          : 'cursor-not-allowed text-ivory-muted/45'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!isCloudReasoningActive}
                        checked={isCloudReasoningActive && remoteVisionConsent}
                        onChange={(e) => handleToggleRemoteVisionConsent(e.target.checked)}
                      />
                      <span>Allow sanitized screenshots to be processed remotely</span>
                    </label>
                  </div>
                  {connectionTestStatus && (
                    <div className="text-[11px] text-emerald-300 pt-1">
                      {connectionTestStatus}
                    </div>
                  )}
                </div>
              </div>

              {/* Filter Chips & Connect Action */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setIntegrationFilter('all')}
                    className={`px-4 py-1.5 rounded-full text-xs font-medium transition-all ${
                      integrationFilter === 'all'
                        ? 'accent-blue-pill bg-[#3B82F6] text-white'
                        : 'bg-white/[0.08] border border-white/10 text-ivory-muted hover:text-white hover:border-white/20'
                    }`}
                  >
                    All
                  </button>

                  <button
                    type="button"
                    onClick={() => setIntegrationFilter('connected')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all flex items-center gap-2 ${
                      integrationFilter === 'connected'
                        ? 'accent-blue-pill bg-[#3B82F6] text-white'
                        : 'bg-white/[0.08] border border-white/10 text-ivory-muted hover:text-white hover:border-white/20'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        integrationFilter === 'connected' ? 'bg-white' : 'bg-emerald-400'
                      }`}
                    />
                    <span>Connected</span>
                    <span
                      className={`text-[11px] ${
                        integrationFilter === 'connected' ? 'text-white/80' : 'text-ivory-muted/60'
                      }`}
                    >
                      {connectedCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIntegrationFilter('available')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all flex items-center gap-2 ${
                      integrationFilter === 'available'
                        ? 'accent-blue-pill bg-[#3B82F6] text-white'
                        : 'bg-white/[0.08] border border-white/10 text-ivory-muted hover:text-white hover:border-white/20'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full border ${
                        integrationFilter === 'available' ? 'border-white/80' : 'border-white/40'
                      }`}
                    />
                    <span>Available</span>
                    <span
                      className={`text-[11px] ${
                        integrationFilter === 'available' ? 'text-white/80' : 'text-ivory-muted/60'
                      }`}
                    >
                      {availableCount}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => openProviderConnectModal('custom', true)}
                  className="px-3.5 py-1.5 rounded-xl accent-blue-pill bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium text-xs flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Connect Provider</span>
                </button>
              </div>

              {/* Compact 2-Column LLM Providers Grid */}
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <h3 className="text-xs font-semibold text-white">LLM Providers</h3>
                  <span className="text-[11px] text-ivory-muted/60">
                    Click a provider to configure
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredProviders.map((provider) => {
                    const isSelected = isIntegrationsDrawerOpen && selectedProviderId === provider.id;
                    return (
                      <button
                        key={provider.id}
                        type="button"
                        onClick={() => {
                          setSelectedProviderId(provider.id);
                          setIsIntegrationsDrawerOpen(true);
                        }}
                        className={`p-3.5 rounded-2xl bg-[#11141d] border transition-all flex items-center gap-3 text-left cursor-pointer group ${
                          isSelected
                            ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                            : 'border-white/[0.06] hover:border-white/20 hover:bg-[#131722]'
                        }`}
                      >
                        <div className="w-9 h-9 rounded-xl bg-black/40 border border-white/[0.08] flex items-center justify-center shrink-0">
                          {renderProviderIcon(provider.id)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-semibold text-white truncate">
                              {provider.name}
                            </h4>
                            {provider.isConnected ? (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-medium border border-emerald-500/20 shrink-0">
                                Connected
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-white/[0.05] text-ivory-muted/70 text-[10px] font-medium border border-white/[0.08] shrink-0">
                                Available
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-ivory-muted/70 truncate mt-0.5">
                            {provider.capabilityTag || provider.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : activeCategory === 'performance' ? (
            <div className="max-w-xl space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Performance</h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  Balance capture detail, local compute, and responsiveness.
                </p>
              </div>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-white">Hardware &amp; compute profile</h3>
                  <p className="text-[11px] text-ivory-muted/70 mt-1">
                    Adjusts screenshot detail, perception, and scrolling for new tasks.
                  </p>
                </div>
                <div className="setting-row">
                  <div className="setting-row-copy">
                    <label htmlFor="compute-profile" className="text-xs font-medium text-white">
                      Compute profile
                    </label>
                    <p className="text-[10px] text-ivory-muted/60 mt-0.5">
                      Resolution remains limited by the active browser viewport.
                    </p>
                  </div>
                  <select
                    id="compute-profile"
                    value={powerSettings.computeProfile}
                    onChange={(event) =>
                      applyComputeProfile(event.target.value as PowerUserSettings['computeProfile'])
                    }
                    className="max-w-[220px] rounded-lg border border-white/10 bg-[#181c28] px-2.5 py-2 text-xs text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    <option value="power_saver">Power Saver - 720p / DOM first</option>
                    <option value="balanced">Balanced - 1080p / Hybrid</option>
                    <option value="max_accuracy">Max Accuracy - Full viewport</option>
                  </select>
                </div>
                <div className="setting-row border-t border-white/[0.06] pt-3">
                  <div className="setting-row-copy">
                    <label htmlFor="model-unload-delay" className="text-xs font-medium text-white">
                      Local model memory
                    </label>
                    <p className="text-[10px] text-ivory-muted/60 mt-0.5">
                      Ollama may keep the model loaded; the current backend does not enforce an unload timer.
                    </p>
                  </div>
                  <select
                    id="model-unload-delay"
                    value={powerSettings.modelUnloadDelay}
                    onChange={(event) => updatePowerSettings({ modelUnloadDelay: event.target.value as PowerUserSettings['modelUnloadDelay'] })}
                    className="max-w-[155px] rounded-lg border border-white/10 bg-[#181c28] px-2.5 py-2 text-xs text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    <option value="5">Unload after 5 min</option>
                    <option value="15">Unload after 15 min</option>
                    <option value="never">Never (keep warm)</option>
                  </select>
                </div>
              </section>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4 space-y-4">
                <h3 className="text-xs font-semibold text-white">Acceleration &amp; response</h3>
                {([
                  ['hardwareAcceleration', 'WebGPU / hardware acceleration', 'Use browser GPU features where available; Ollama selects its own backend.'],
                  ['streamResponses', 'Stream responses token-by-token', 'Preferred for compatible reasoning providers.'],
                  ['lowLatencyVoice', 'Low-latency voice buffer', 'Prefer faster turn-taking where the speech engine supports it.'],
                  ['showResourceStrip', 'Show compact runtime status', 'Keep a small status row visible; detailed VRAM telemetry is not available in every runtime.'],
                ] as const).map(([key, label, description]) => (
                  <div key={key} className="setting-row">
                    <div className="setting-row-copy">
                      <div className="text-xs font-medium text-white">{label}</div>
                      <div className="text-[10px] text-ivory-muted/60 mt-0.5">{description}</div>
                    </div>
                    <SettingSwitch
                      checked={powerSettings[key]}
                      label={label}
                      onChange={(checked) => updatePowerSettings({ [key]: checked })}
                    />
                  </div>
                ))}
                {powerSettings.showResourceStrip && (
                  <div
                    data-testid="runtime-resource-strip"
                    className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-[10px] text-ivory-muted"
                  >
                    Runtime: {backendStatus?.provider || 'not connected'} · Detailed VRAM and model latency telemetry unavailable
                  </div>
                )}
              </section>
            </div>
          ) : activeCategory === 'shortcuts' ? (
            <div className="max-w-xl space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Shortcuts</h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  Keep common actions close, whether you&apos;re in chat or working across tabs.
                </p>
              </div>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4 space-y-1">
                <h3 className="text-xs font-semibold text-white mb-3">Browser shortcuts</h3>
                {([
                  ['toggleSidePanel', 'Open / toggle side panel'],
                  ['toggleVoiceLive', 'Start / stop Voice Live'],
                  ['pushToTalk', 'Push-to-talk (hold)'],
                  ['quickCapture', 'Quick capture & ask active tab'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between gap-3 py-2 border-t border-white/[0.05]">
                    <span className="text-xs text-ivory-100">{label}</span>
                    <input
                      type="text"
                      aria-label={`${label} shortcut reference`}
                      value={powerSettings.shortcuts[key]}
                      onChange={(event) => updateShortcut(key, event.target.value)}
                      className="mono-data w-36 rounded-lg border border-white/10 bg-[#181c28] px-2 py-1.5 text-center text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                    />
                  </label>
                ))}
                <div className="flex items-center justify-between gap-3 border-t border-white/[0.05] py-2">
                  <span className="text-xs text-ivory-100">Emergency stop agent action</span>
                  <kbd className="rounded-md border border-white/10 bg-[#181c28] px-2 py-1 font-mono text-[11px] text-white">Esc</kbd>
                </div>
                <p className="pt-2 text-[10px] leading-relaxed text-ivory-muted/60">
                  Keycaps are a local reference. Chrome controls active global extension bindings.
                </p>
                <a
                  href="chrome://extensions/shortcuts"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-[#93c5fd] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                >
                  Configure in Chrome extensions shortcuts
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </section>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4">
                <h3 className="text-xs font-semibold text-white mb-3">In-app composer</h3>
                <dl className="space-y-2.5 text-xs">
                  {[
                    ['Enter', 'Send message'],
                    ['Shift + Enter', 'Insert a new line'],
                    ['⌘ / Ctrl + K', 'New session / search history'],
                    ['⌘ / Ctrl + /', 'Toggle Agent Inspector'],
                  ].map(([keys, action]) => (
                    <div key={keys} className="flex items-center justify-between gap-3">
                      <dt className="text-ivory-muted">{action}</dt>
                      <dd><kbd className="mono-data rounded-md border border-white/10 bg-[#181c28] px-2 py-1 text-white">{keys}</kbd></dd>
                    </div>
                  ))}
                </dl>
              </section>
            </div>
          ) : activeCategory === 'advanced' ? (
            /* ADVANCED SETTINGS VIEW (Matching Reference) */
            <div className="max-w-xl space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Advanced Settings</h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  Runtime controls, diagnostics, and local configuration tools.
                </p>
              </div>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-white">Runtime mode</h3>
                  <p className="text-[11px] text-ivory-muted/70 mt-1">
                    Choose how tasks are handled. Mock mode never sends tasks to the backend.
                  </p>
                </div>
                <select
                  aria-label="Backend mode override"
                  value={runtimeMode}
                  onChange={(event) => onRuntimeModeChange?.(event.target.value as RuntimeMode)}
                  className="w-full rounded-lg border border-white/10 bg-[#181c28] px-3 py-2 text-xs text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                >
                  <option value="live_backend">Live Backend</option>
                  <option
                    value="rule_engine"
                    disabled={!backendStatus?.provider?.toLowerCase().includes('rule')}
                  >
                    Rule Engine{backendStatus?.provider?.toLowerCase().includes('rule') ? ' · active' : ' · configure backend first'}
                  </option>
                  <option value="mock_mode">UI Demo / Mock Mode</option>
                </select>

                <details className="border-t border-white/[0.06] pt-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]">
                    Custom system prompt / persona
                    <ChevronDown className="h-4 w-4 text-ivory-muted" />
                  </summary>
                  <p className="text-[10px] leading-relaxed text-ivory-muted/60 mt-2">
                    Appended to each task as persistent user instructions. It may be sent to your selected reasoning provider.
                  </p>
                  <textarea
                    aria-label="Custom system prompt"
                    maxLength={4000}
                    rows={5}
                    value={powerSettings.customSystemPrompt}
                    onChange={(event) => updatePowerSettings({ customSystemPrompt: event.target.value })}
                    placeholder="For example: Prefer TypeScript examples and concise explanations."
                    className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-[#0b0d13] px-3 py-2.5 text-xs leading-relaxed text-white placeholder:text-ivory-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  />
                  <div className="mt-1 text-right text-[10px] text-ivory-muted/60">
                    {powerSettings.customSystemPrompt.length}/4000
                  </div>
                </details>
              </section>

              <section className="rounded-2xl bg-[#11141d] border border-white/[0.06] p-4">
                <h3 className="text-xs font-semibold text-white">Configuration backup</h3>
                <p className="text-[11px] text-ivory-muted/70 mt-1">
                  Export or restore local preferences. API keys and provider credentials are always excluded.
                </p>
                <input
                  ref={importSettingsInputRef}
                  type="file"
                  accept="application/json,.json"
                  aria-label="Import VisionAgent settings file"
                  className="hidden"
                  onChange={(event) => void handleImportSettings(event.target.files?.[0])}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExportSettings}
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-white hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => importSettingsInputRef.current?.click()}
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-white hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    <Folder className="h-3.5 w-3.5" />
                    Import Settings (.json)
                  </button>
                </div>
              </section>

              {/* 1. Model & Inference Card */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <div className="w-5 h-5 rounded-md bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0">
                      <Box className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-semibold text-white">Model & Inference</h3>
                  </div>
                  <p className="text-[11px] text-ivory-muted/70">
                    Choose the model and set inference parameters.
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  {/* Model Provider */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Model Provider</span>
                    <div className="relative">
                      <button
                        onClick={() => {
                          setIsProviderDropdownOpen(!isProviderDropdownOpen);
                          setIsAdvModelDropdownOpen(false);
                        }}
                        className="flex items-center gap-2 bg-[#161a26] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 hover:border-white/20 transition-all w-48 justify-between"
                      >
                        <div className="flex items-center gap-2 truncate">
                          {renderProviderIcon(
                            (providerOptions.find((p) => p.name === (advancedSettings.defaultProvider || 'Google Gemini'))?.iconId || 'gemini') as IntegrationProviderId
                          )}
                          <span className="truncate">{advancedSettings.defaultProvider || 'Google Gemini'}</span>
                        </div>
                        <ChevronDown className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                      </button>

                      {isProviderDropdownOpen && (
                        <div className="absolute right-0 mt-1 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs w-48">
                          {providerOptions.map((prov) => {
                            const isCur = (advancedSettings.defaultProvider || 'Google Gemini') === prov.name;
                            return (
                              <button
                                key={prov.name}
                                onClick={() => {
                                  setIsProviderDropdownOpen(false);
                                  if (
                                    prov.iconId === 'gemini' ||
                                    prov.iconId === 'openai' ||
                                    prov.iconId === 'anthropic' ||
                                    prov.iconId === 'ollama'
                                  ) {
                                    void applyActingLlmSelection(prov.iconId, prov.models[0]);
                                  } else {
                                    setAdvancedSettings({
                                      ...advancedSettings,
                                      defaultProvider: prov.name,
                                      defaultModel: prov.models[0],
                                    });
                                    showToast(`Provider set to ${prov.name}`);
                                  }
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                                  isCur
                                    ? 'bg-white/10 text-white font-medium'
                                    : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                                }`}
                              >
                                <div className="flex items-center gap-2 truncate">
                                  {renderProviderIcon(prov.iconId)}
                                  <span className="truncate">{prov.name}</span>
                                </div>
                                {isCur && <Check className="w-3 h-3 text-gold-light shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Model */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Model</span>
                    <div className="relative">
                      <button
                        onClick={() => {
                          setIsAdvModelDropdownOpen(!isAdvModelDropdownOpen);
                          setIsProviderDropdownOpen(false);
                        }}
                        className="flex items-center gap-2 bg-[#161a26] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-ivory-100 hover:border-white/20 transition-all w-48 justify-between"
                      >
                        <span className="truncate">{advancedSettings.defaultModel}</span>
                        <ChevronDown className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                      </button>

                      {isAdvModelDropdownOpen && (
                        <div className="absolute right-0 mt-1 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs w-48">
                          {(
                            providerOptions.find((p) => p.name === (advancedSettings.defaultProvider || 'Google Gemini'))?.models || [
                              backendModels.gemini || DEFAULT_PROVIDER_MODELS.gemini,
                              backendModels.openai || DEFAULT_PROVIDER_MODELS.openai,
                              backendModels.anthropic || DEFAULT_PROVIDER_MODELS.anthropic,
                            ]
                          ).map((m) => (
                            <button
                              key={m}
                              onClick={() => {
                                setIsAdvModelDropdownOpen(false);
                                const curIcon = providerOptions.find(
                                  (p) => p.name === (advancedSettings.defaultProvider || 'Google Gemini')
                                )?.iconId;
                                if (
                                  curIcon === 'gemini' ||
                                  curIcon === 'openai' ||
                                  curIcon === 'anthropic' ||
                                  curIcon === 'ollama'
                                ) {
                                  void applyActingLlmSelection(curIcon, m);
                                } else {
                                  setAdvancedSettings({
                                    ...advancedSettings,
                                    defaultModel: m,
                                  });
                                  showToast(`Default model set to ${m}`);
                                }
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                                advancedSettings.defaultModel === m
                                  ? 'bg-white/10 text-white font-medium'
                                  : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                              }`}
                            >
                              <span className="truncate">{m}</span>
                              {advancedSettings.defaultModel === m && (
                                <Check className="w-3 h-3 text-gold-light shrink-0" />
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Temperature */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-white">Temperature</span>
                      <div className="group relative">
                        <Info className="w-3.5 h-3.5 text-ivory-muted/60 cursor-pointer hover:text-ivory-200" />
                        <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 hidden group-hover:block bg-[#161a26] border border-white/10 text-[10px] text-ivory-muted px-2 py-1 rounded shadow-lg whitespace-nowrap z-30 pointer-events-none">
                          Controls randomness: 0.0 is deterministic, 1.0 is creative
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0.0"
                        max="1.0"
                        step="0.05"
                        value={advancedSettings.temperature}
                        onChange={(e) =>
                          setAdvancedSettings({
                            ...advancedSettings,
                            temperature: parseFloat(e.target.value),
                          })
                        }
                        className="w-36 accent-[#e7d9bf] h-1.5 bg-white/10 rounded-lg cursor-pointer"
                      />
                      <div className="w-14 text-center py-1 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-mono text-ivory-100">
                        {advancedSettings.temperature.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {/* Max Output Tokens */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Max Output Tokens</span>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="512"
                        max="8192"
                        step="128"
                        value={advancedSettings.maxOutputTokens}
                        onChange={(e) =>
                          setAdvancedSettings({
                            ...advancedSettings,
                            maxOutputTokens: parseInt(e.target.value),
                          })
                        }
                        className="w-36 accent-[#e7d9bf] h-1.5 bg-white/10 rounded-lg cursor-pointer"
                      />
                      <div className="w-14 text-center py-1 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-mono text-ivory-100">
                        {advancedSettings.maxOutputTokens}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Browser Interaction Card */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <div className="w-5 h-5 rounded-md bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0">
                      <MousePointer className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-semibold text-white">Browser Interaction</h3>
                  </div>
                  <p className="text-[11px] text-ivory-muted/70">
                    Configure safety settings for browser actions.
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  {/* Require confirmation before actions */}
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-white">
                        Require confirmation before actions
                      </div>
                      <div className="text-[10px] text-ivory-muted/60">
                        Ask for confirmation before clicking, typing or submitting.
                      </div>
                    </div>
                    <button
                      onClick={() =>
                        setAdvancedSettings({
                          ...advancedSettings,
                          requireConfirmationBeforeActions:
                            advancedSettings.requireConfirmationBeforeActions === undefined
                              ? false
                              : !advancedSettings.requireConfirmationBeforeActions,
                        })
                      }
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                        advancedSettings.requireConfirmationBeforeActions !== false
                          ? 'bg-[#f4efe6]'
                          : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full transition-transform ${
                          advancedSettings.requireConfirmationBeforeActions !== false
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-0 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Action delay */}
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-white">Action delay</span>
                        <div className="group relative">
                          <Info className="w-3.5 h-3.5 text-ivory-muted/60 cursor-pointer hover:text-ivory-200" />
                          <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 hidden group-hover:block bg-[#161a26] border border-white/10 text-[10px] text-ivory-muted px-2 py-1 rounded shadow-lg whitespace-nowrap z-30 pointer-events-none">
                            Wait before performing each action (helps with stability)
                          </div>
                        </div>
                      </div>
                      <div className="text-[10px] text-ivory-muted/60">
                        Wait before performing each action (helps with stability).
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0"
                        max="2000"
                        step="50"
                        value={advancedSettings.actionDelay}
                        onChange={(e) =>
                          setAdvancedSettings({
                            ...advancedSettings,
                            actionDelay: parseInt(e.target.value),
                          })
                        }
                        className="w-36 accent-[#e7d9bf] h-1.5 bg-white/10 rounded-lg cursor-pointer"
                      />
                      <div className="w-16 text-center py-1 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-mono text-ivory-100">
                        {advancedSettings.actionDelay} ms
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. Diagnostics Card */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-4">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <div className="w-5 h-5 rounded-md bg-white/[0.04] flex items-center justify-center text-ivory-muted shrink-0">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <h3 className="text-xs font-semibold text-white">Diagnostics</h3>
                  </div>
                  <p className="text-[11px] text-ivory-muted/70">
                    Basic logging for debugging issues.
                  </p>
                </div>

                <div className="space-y-3.5 pt-1">
                  {/* Enable debug logs */}
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-white">Enable debug logs</div>
                      <div className="text-[10px] text-ivory-muted/60">
                        Store logs locally on this device.
                      </div>
                    </div>
                    <button
                      onClick={() =>
                        setAdvancedSettings({
                          ...advancedSettings,
                          enableDebugLogs: !advancedSettings.enableDebugLogs,
                        })
                      }
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                        advancedSettings.enableDebugLogs ? 'bg-[#f4efe6]' : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full transition-transform ${
                          advancedSettings.enableDebugLogs
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-0 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px]">
                    <span className="text-ivory-muted">Client Perception Adapter</span>
                    <span className="font-mono text-ivory-200">
                      {backendStatus?.available ? 'Live Backend Connected' : 'Local Adapter Ready'}
                    </span>
                  </div>
                  <p className="text-[10px] leading-relaxed text-ivory-muted/60">
                    Export contains runtime diagnostics and configuration only; page content and credentials are excluded.
                  </p>
                  <button
                    type="button"
                    onClick={handleExportDiagnostics}
                    className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-white hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Diagnostics (.json)
                  </button>
                </div>
              </div>

              {/* Destructive and cleanup actions */}
              <div className="pt-1">
                <h3 className="text-xs font-semibold text-rose-400 mb-2">Danger Zone</h3>
                <div className="rounded-2xl bg-[#191114] border border-rose-500/20 divide-y divide-rose-500/10">
                  <button
                    type="button"
                    onClick={handleClearTabGroundings}
                    className="w-full text-left p-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    Clear cached tab groundings &amp; thumbnails
                    <span className="block text-[10px] font-normal text-rose-300/60 mt-1">
                      Clears in-memory page grounding. Screenshots are not retained as thumbnails.
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowResetConfirm(true)}
                    className="w-full text-left p-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    Reset all settings to default
                    <span className="block text-[10px] font-normal text-rose-300/60 mt-1">
                      Restore VisionAgent preferences. Chat history and provider credentials are kept.
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWipeHistoryConfirm(true)}
                    className="w-full text-left p-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                  >
                    Wipe local history &amp; vault keys
                    <span className="block text-[10px] font-normal text-rose-300/60 mt-1">
                      Permanently removes saved conversations and in-memory privacy tokens.
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Other categories fallback */
            <div className="max-w-xl space-y-3">
              <div>
                <h2 className="text-base font-semibold text-white capitalize">
                  {activeCategoryDetails?.name ?? activeCategory} Settings
                </h2>
                <p className="text-xs text-ivory-muted/70 mt-0.5">
                  {activeCategoryDetails?.desc ?? 'Preferences for this section.'}
                </p>
              </div>

              <div className="inline-status-banner flex items-center gap-2.5 rounded-lg border border-white/[0.08] bg-[#141923] px-3 py-2.5 text-xs text-ivory-muted">
                <SettingsIcon className="w-4 h-4 shrink-0 text-ivory-muted/70" />
                <span>No additional preferences are available in this section yet.</span>
              </div>
            </div>
          )}
        </div>

        {/* Right Panel (omitted on General and hidden on Integrations until a provider is clicked) */}
        {hasSettingsSummary && (
          <div className="settings-summary w-80 p-5 space-y-5 shrink-0 bg-[#07080a] overflow-y-auto">
          {activeCategory === 'privacy' ? (
            /* PRIVACY & SECURITY RIGHT PANEL */
            <>
              {/* Card 1: Privacy Status */}
              <div>
                <h3 className="text-xs font-semibold text-ivory-muted/70 mb-2">
                  Privacy Status
                </h3>

                <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-emerald-400">
                        {privacySettings.processingMode === 'local_only'
                          ? 'Zero External Egress'
                          : 'Hybrid Guardrails Active'}
                      </div>
                      <div className="text-[10px] text-ivory-muted/70">
                        {privacySettings.processingMode === 'local_only'
                          ? '● All reasoning stays on this device'
                          : 'Sanitized context only with explicit consent'}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 pt-1 border-t border-white/[0.06] text-xs">
                    <div className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {privacySettings.autoDetectPII
                          ? 'On-device PII redaction active'
                          : 'Passwords & tokens still locked'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {privacySettings.visualMaskingMode === 'strict_block'
                          ? 'Strict Block on sensitive forms'
                          : 'Blur screenshots + [REDACTED] DOM'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {privacySettings.retentionMode === 'ephemeral'
                          ? 'Ephemeral in-memory captures'
                          : 'Session-only capture retention'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {privacySettings.excludedDomains.length > 0
                          ? `${privacySettings.excludedDomains.length} excluded domain${privacySettings.excludedDomains.length === 1 ? '' : 's'}`
                          : 'Auto-pause rules configured'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        {privacySettings.voicePrivacy.listeningMode === 'push_to_talk'
                          ? 'Push-to-Talk microphone privacy'
                          : 'Continuous mic with local STT'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Card 2: Redaction Audit Summary */}
              <div>
                <div className="flex items-center gap-1.5 mb-2">
                  <Database className="w-3.5 h-3.5 text-ivory-muted/70" />
                  <h3 className="text-xs font-semibold text-ivory-muted/70">
                    PROTECT Audit &amp; Storage
                  </h3>
                </div>

                <div className="space-y-1.5">
                  <div className="p-3 rounded-2xl bg-[#11141d] border border-white/[0.06] flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div>
                        <div className="text-xs font-medium text-white">Redaction Audit Events</div>
                        <div className="text-[10px] text-ivory-muted/60">
                          {auditLogEntries.length} logged event{auditLogEntries.length === 1 ? '' : 's'} • {settings.localStorageUsed}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div
                    onClick={() => setShowClearConfirm(true)}
                    className="p-3 rounded-2xl bg-[#11141d] border border-white/[0.06] hover:border-rose-500/30 transition-all flex items-center justify-between cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Trash2 className="w-4 h-4 text-ivory-muted group-hover:text-rose-400 shrink-0" />
                      <div>
                        <div className="text-xs font-medium text-ivory-100 group-hover:text-rose-300">
                          Clear local data
                        </div>
                        <div className="text-[10px] text-ivory-muted/60">
                          Delete screenshots, cache and logs
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-ivory-muted/50" />
                  </div>

                  <div
                    onClick={() => handleExportRedactionAuditLog(auditExportFormat)}
                    className="p-3 rounded-2xl bg-[#11141d] border border-white/[0.06] hover:border-white/15 transition-all flex items-center justify-between cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Download className="w-4 h-4 text-ivory-muted group-hover:text-white shrink-0" />
                      <div>
                        <div className="text-xs font-medium text-ivory-100 group-hover:text-white">
                          Export redaction audit
                        </div>
                        <div className="text-[10px] text-ivory-muted/60">
                          Download {auditExportFormat.toUpperCase()} summary of masked data
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-ivory-muted/50" />
                  </div>
                </div>
              </div>

              {/* Card 3: Danger Zone */}
              <div>
                <h3 className="text-xs font-semibold text-rose-400 mb-2">
                  Danger Zone
                </h3>

                <div
                  onClick={() => setShowResetPrivacyConfirm(true)}
                  className="p-3.5 rounded-2xl bg-[#191114] border border-rose-500/20 hover:border-rose-500/40 transition-all flex items-center justify-between cursor-pointer group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <div>
                      <div className="text-xs font-medium text-rose-300 group-hover:text-rose-200">
                        Reset privacy settings
                      </div>
                      <div className="text-[10px] text-rose-400/60">
                        This will restore default privacy settings
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-rose-400/60" />
                </div>
              </div>
            </>
          ) : activeCategory === 'agent' ? (
            /* AGENT RIGHT PANEL */
            <>
              <div>
                <h3 className="text-xs font-semibold text-ivory-muted/70 mb-2">
                  Agent Preview
                </h3>
                <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow flex flex-col items-center text-center">
                  <div className="mb-2">
                    <AgentPreviewOrb mode={agentSettings.mode} size={130} />
                  </div>
                  <div className="w-full p-3 rounded-xl bg-[#0d1017] border border-white/[0.06] text-left mb-3">
                    <div className="flex items-center gap-2 mb-1">
                      <Scale className="w-3.5 h-3.5 text-gold-light" />
                      <span className="text-xs font-semibold text-white">
                        {agentSettings.actionPermissionLevel === 'ask_every'
                          ? 'Ask Before Every Action'
                          : agentSettings.actionPermissionLevel === 'autonomous'
                            ? 'Autonomous Mode'
                            : 'Smart Approval'}
                      </span>
                    </div>
                    <p className="text-[11px] text-ivory-muted/70 leading-relaxed">
                      {agentSettings.actionPermissionLevel === 'ask_every'
                        ? 'Highlights targets and pauses for your approval before clicking or typing.'
                        : agentSettings.actionPermissionLevel === 'autonomous'
                          ? 'Runs multi-step workflows end-to-end while respecting blocked domains.'
                          : 'Auto-runs safe reading and navigation, while pausing on high-risk actions.'}
                    </p>
                  </div>
                  <div className="w-full space-y-2 text-left text-xs">
                    <div className="flex items-center gap-2 text-ivory-100">
                      <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5] shrink-0" />
                      <span>
                        {agentSettings.perceptionMode === 'dom_only'
                          ? 'Fast DOM + accessibility reading'
                          : 'Hybrid visual + DOM grounding'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5] shrink-0" />
                      <span>Capped at {agentSettings.maxStepsPerTask} steps per task</span>
                    </div>
                    <div className="flex items-center gap-2 text-ivory-100">
                      <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5] shrink-0" />
                      <span>
                        {agentSettings.siteRules.blockedDomains.length > 0
                          ? `${agentSettings.siteRules.blockedDomains.length} blocked site rule${agentSettings.siteRules.blockedDomains.length === 1 ? '' : 's'} active`
                          : 'Keeps your data private on-device'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-ivory-muted/70 mb-2">
                  Reset Agent Settings
                </h3>
                <div className="p-3.5 rounded-2xl bg-[#191114] border border-rose-500/20 shadow-card-glow space-y-3">
                  <div className="flex items-start gap-2.5">
                    <RotateCcw className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <p className="text-[11px] text-rose-300/80 leading-relaxed">
                      This will restore all agent settings to default values.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowResetAgentConfirm(true)}
                    className="w-full py-1.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 transition-colors text-xs font-medium"
                  >
                    Reset to Default
                  </button>
                </div>
              </div>
            </>
          ) : activeCategory === 'integrations' ? (
            /* INTEGRATIONS RIGHT DRAWER (Shown when a provider card is selected) */
            <>
              {/* Header Identity */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white truncate">
                    {selectedProvider.name}
                  </h3>
                  <button
                    type="button"
                    aria-label="Close provider configuration"
                    onClick={() => setIsIntegrationsDrawerOpen(false)}
                    className="p-1 rounded-lg text-ivory-muted hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-black/50 border border-white/10 flex items-center justify-center shrink-0">
                    {renderProviderIcon(selectedProvider.id)}
                  </div>
                  <div className="min-w-0">
                    {selectedProvider.isConnected ? (
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-xs font-medium border border-emerald-500/20">
                        Connected
                      </span>
                    ) : (
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/[0.05] text-ivory-muted/70 text-xs font-medium border border-white/[0.08]">
                        Available
                      </span>
                    )}
                    <div className="text-[11px] text-ivory-muted/70 mt-1 truncate">
                      {selectedProvider.isConnected
                        ? `Using ${selectedProvider.activeModel}`
                        : selectedProvider.isLocal
                        ? 'Local endpoint'
                        : keySource === 'backend_env'
                        ? 'Managed by backend .env'
                        : 'Session BYOK credential'}
                    </div>
                  </div>
                </div>

                <p className="text-xs text-ivory-muted/80 leading-relaxed pt-1">
                  {selectedProvider.longDescription}
                </p>
              </div>

              {/* Configuration Section */}
              <div className="space-y-3 pt-1">
                <h4 className="text-xs font-semibold text-white">Configuration</h4>

                {/* Model */}
                <div>
                  <label className="text-[11px] text-ivory-muted/70 block mb-1">Model</label>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsIntegrationModelOpen(!isIntegrationModelOpen)}
                      className="w-full flex items-center justify-between bg-[#11141d] border border-white/10 rounded-xl px-3 py-2 text-xs text-ivory-100 hover:border-white/20 transition-all"
                    >
                      <span className="truncate">{selectedProvider.activeModel}</span>
                      <ChevronDown className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                    </button>

                    {isIntegrationModelOpen && (
                      <div className="absolute left-0 right-0 mt-1 bg-[#161a26] border border-white/15 rounded-xl p-1 shadow-2xl z-30 space-y-0.5 text-xs">
                        {selectedProvider.availableModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              handleSelectProviderModel(selectedProvider.id, m);
                              setIsIntegrationModelOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between ${
                              selectedProvider.activeModel === m
                                ? 'bg-[#3B82F6]/15 text-white font-medium'
                                : 'text-ivory-muted hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            <span>{m}</span>
                            {selectedProvider.activeModel === m && (
                              <Check className="w-3 h-3 text-[#3B82F6]" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Credential / Endpoint Section aligned with Key Source */}
                {selectedProvider.isLocal || keySource === 'browser_storage' ? (
                  <div>
                    <label className="text-[11px] text-ivory-muted/70 block mb-1">
                      {selectedProvider.isLocal ? 'Endpoint URL' : 'Session API Key (BYOK)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showApiKey || selectedProvider.isLocal ? 'text' : 'password'}
                        value={
                          selectedProvider.isLocal
                            ? selectedProvider.baseUrl || ''
                            : apiKeyInputs[selectedProvider.id] ?? selectedProvider.apiKey
                        }
                        onChange={(e) => {
                          if (selectedProvider.isLocal) {
                            const nextUrl = e.target.value;
                            setProviders((prev) =>
                              prev.map((p) =>
                                p.id === selectedProvider.id ? { ...p, baseUrl: nextUrl } : p
                              )
                            );
                          } else {
                            setApiKeyInputs((prev) => ({
                              ...prev,
                              [selectedProvider.id]: e.target.value,
                            }));
                          }
                        }}
                        placeholder={
                          selectedProvider.isLocal
                            ? 'http://localhost:11434'
                            : 'Enter API key (e.g. sk-...)'
                        }
                        className="w-full bg-[#11141d] border border-white/10 rounded-xl pl-3 pr-9 py-2 text-xs text-ivory-100 placeholder:text-ivory-muted/40 outline-none focus:border-white/25 transition-all font-mono"
                      />
                      {!selectedProvider.isLocal && (
                        <button
                          type="button"
                          onClick={() => setShowApiKey(!showApiKey)}
                          className="absolute right-2.5 top-2.5 text-ivory-muted/60 hover:text-white transition-colors"
                        >
                          {showApiKey ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-ivory-muted/60 mt-1">
                      {selectedProvider.isLocal
                        ? 'Local or OpenAI-compatible HTTP endpoint URL.'
                        : 'Held in memory for this session only (never stored in plain localStorage).'}
                    </p>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-[#11141d] border border-white/[0.06] space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-ivory-muted">Backend .env Credential</span>
                      <span
                        className={
                          dualModelConfig?.cloud_credentials_configured?.[selectedProvider.id]
                            ? 'text-emerald-400 font-medium'
                            : 'text-amber-300 font-medium'
                        }
                      >
                        {dualModelConfig?.cloud_credentials_configured?.[selectedProvider.id]
                          ? 'Configured'
                          : 'Not detected'}
                      </span>
                    </div>
                    <p className="text-[10px] text-ivory-muted/60 leading-relaxed">
                      Credentials are managed on the backend .env environment, or switch Key Source to Browser Storage above.
                    </p>
                  </div>
                )}

                {/* Advanced Settings Button */}
                <button
                  type="button"
                  onClick={() => setShowAdvancedModal(true)}
                  className="w-full p-2.5 rounded-xl bg-white/[0.06] border border-white/[0.08] hover:bg-white/[0.1] transition-all flex items-center justify-between text-xs text-ivory-100 group"
                >
                  <div className="flex items-center gap-2">
                    <SettingsIcon className="w-3.5 h-3.5 text-ivory-muted group-hover:text-white" />
                    <span>Advanced Settings</span>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-ivory-muted/50 group-hover:text-white" />
                </button>
              </div>

              {/* Capabilities */}
              <div className="space-y-2 pt-1">
                <h4 className="text-xs font-semibold text-white">Capabilities</h4>
                <div className="space-y-2 text-xs">
                  {selectedProvider.capabilities.map((cap) => (
                    <div key={cap} className="flex items-center gap-2 text-ivory-100">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="text-xs">{cap}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2 space-y-2">
                {selectedProvider.isConnected && (
                  <button
                    type="button"
                    onClick={() => void handleActiveReasoningChange(selectedProvider.id)}
                    className="w-full py-2.5 rounded-xl accent-blue-pill bg-[#3B82F6] hover:bg-[#2563EB] text-white transition-all flex items-center justify-center gap-2 text-xs font-semibold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Use as Active Brain</span>
                  </button>
                )}
                {selectedProvider.isConnected ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => openProviderConnectModal(selectedProvider.id, false)}
                      className="w-full py-2.5 rounded-xl accent-blue-pill bg-[#3B82F6] hover:bg-[#2563EB] text-white transition-all text-xs font-medium"
                    >
                      Configure
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDisconnectModal(true)}
                      className="w-full py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10 text-rose-400 hover:text-rose-300 transition-colors flex items-center justify-center gap-2 text-xs font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                ) : (
                  <div>
                    <button
                      type="button"
                      onClick={() => openProviderConnectModal(selectedProvider.id, false)}
                      className="w-full py-2.5 rounded-xl accent-blue-pill bg-[#3B82F6] hover:bg-[#2563EB] text-white transition-all text-xs font-medium"
                    >
                      Connect
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : activeCategory === 'advanced' ? (
            /* ADVANCED RIGHT PANEL (Matching Reference Image) */
            <>
              {/* Card 1: Current Configuration */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow space-y-3.5">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <CircleDot className="w-4 h-4 text-ivory-muted" />
                    <h3 className="text-xs font-semibold text-white">Current Configuration</h3>
                  </div>
                  <p className="text-[10px] text-ivory-muted/70">
                    Your active settings for VisionAgent.
                  </p>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-ivory-muted">Provider</span>
                    <div className="flex items-center gap-1.5 text-white font-medium">
                      {renderProviderIcon(
                        (providerOptions.find((p) => p.name === (advancedSettings.defaultProvider || 'Google Gemini'))?.iconId || 'gemini') as IntegrationProviderId
                      )}
                      <span>{advancedSettings.defaultProvider || 'Google Gemini'}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-ivory-muted">Model</span>
                    <span className="text-white font-medium">{advancedSettings.defaultModel}</span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-ivory-muted">Temperature</span>
                    <span className="text-white font-medium">{advancedSettings.temperature.toFixed(1)}</span>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <span className="text-ivory-muted">Max Tokens</span>
                    <span className="text-white font-medium">{advancedSettings.maxOutputTokens}</span>
                  </div>
                </div>
              </div>

              {/* Card 2: Optimized for real-world use */}
              <div className="p-4 rounded-2xl bg-[#11141d] border border-white/[0.06] shadow-card-glow flex flex-col items-center">
                <div className="w-full flex items-center justify-center py-2 overflow-hidden">
                  <AgentPreviewOrb size={170} mode="Balanced" />
                </div>
                <div className="w-full pt-2">
                  <h4 className="text-xs font-semibold text-white">
                    Optimized for real-world use
                  </h4>
                  <p className="text-[11px] text-ivory-muted/70 leading-relaxed mt-1">
                    These settings control how VisionAgent understands, reasons, and interacts with the web. Keep them simple for the best experience.
                  </p>
                </div>
              </div>
            </>
          ) : null}
          </div>
        )}
      </div>

      {/* Reset Privacy Settings Confirmation Modal */}
      {showResetPrivacyConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">
              Reset Privacy Settings?
            </h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              All data protection toggles, sensitive data type filters, and action confirmation constraints will be restored to strict default values.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowResetPrivacyConfirm(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleResetPrivacySettings}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 text-white font-medium hover:bg-rose-600 shadow-md"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Model Configuration Modal */}
      {showModelConfigModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-2xl p-6 shadow-2xl relative">
            <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-4">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-gold-light" />
                <h3 className="text-sm font-semibold text-white">Configure Reasoner Model</h3>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono">
                LOCAL ADAPTER
              </span>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="text-ivory-muted/80 block mb-1">Selected Engine</label>
                <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-white font-mono text-[11px]">
                  {agentSettings.model}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] text-[11px] text-ivory-muted/70">
                <strong className="text-white block mb-0.5">Privacy Boundary Invariant:</strong>
                API keys are never stored in browser memory or extension scripts. Only sanitized visual context with PII redaction crosses to the reasoner.
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowModelConfigModal(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white text-xs"
              >
                Close
              </button>
              <button
                onClick={() => {
                  setShowModelConfigModal(false);
                  showToast('Reasoner parameters saved.');
                }}
                className="px-3.5 py-1.5 rounded-xl bg-[#f4efe6] text-black font-semibold text-xs hover:bg-white shadow-md"
              >
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Data Confirmation Modal */}
      {showClearConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-white mb-2">Clear All Local Data?</h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              This will remove all stored conversation transcripts, temporary perception caches, and offline metrics from this browser. This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleClearData}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 text-white font-medium hover:bg-rose-600 shadow-md"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Agent Settings Confirm Modal */}
      {showResetAgentConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">Reset Agent Settings?</h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              Agent mode, voice preferences, reasoner model selection, automation toggles, and planning parameters will be reverted to default values.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowResetAgentConfirm(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  updateAgentSettings(() => ({
                    ...DEFAULT_AGENT_SETTINGS,
                    confirmations: { ...DEFAULT_AGENT_SETTINGS.confirmations },
                    siteRules: { blockedDomains: [], allowedDomains: [] },
                    model: `${backendModels.gemini || DEFAULT_PROVIDER_MODELS.gemini} (Backend default)`,
                  }));
                  onVoiceAgentSettingsChange({ ...DEFAULT_VOICE_AGENT_SETTINGS });
                  const voiceSettingsSaved = persistVoiceAgentSettings(
                    DEFAULT_VOICE_AGENT_SETTINGS
                  );
                  setShowResetAgentConfirm(false);
                  showToast(
                    voiceSettingsSaved
                      ? 'Agent settings restored to defaults.'
                      : 'Agent settings restored, but voice preferences could not be saved.'
                  );
                }}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 text-white font-medium hover:bg-rose-600 shadow-md"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset all settings confirmation modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">Reset All Settings?</h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              VisionAgent preferences, agent behavior, privacy choices, and performance settings will return to defaults. Chat history and provider credentials are kept.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const resetValues = { ...DEFAULT_GENERAL_SETTINGS };
                  setSettings(resetValues);
                  setProfileNameDraft(resetValues.userName);
                  setIsEditingProfile(false);
                  onThemeChange?.(resetValues.theme);
                  onGeneralSettingsChange?.(resetValues);
                  updateAgentSettings(() => ({
                    ...DEFAULT_AGENT_SETTINGS,
                    confirmations: { ...DEFAULT_AGENT_SETTINGS.confirmations },
                    siteRules: { blockedDomains: [], allowedDomains: [] },
                  }));
                  const defaultPrivacy = normalizePrivacySettings(null);
                  setPrivacySettings(defaultPrivacy);
                  handleToggleRemoteTextConsent(false);
                  handleToggleRemoteVisionConsent(false);
                  const defaultVoice = {
                    ...DEFAULT_VOICE_AGENT_SETTINGS,
                    language: languageLabelToVoiceLanguage(resetValues.language),
                  };
                  onVoiceAgentSettingsChange(defaultVoice);
                  const voiceSaved = persistVoiceAgentSettings(defaultVoice);
                  setAdvancedSettings(defaultAdvancedSettings);
                  setPowerSettings({ ...DEFAULT_POWER_USER_SETTINGS });
                  persistPowerUserSettings(DEFAULT_POWER_USER_SETTINGS);
                  onRuntimeModeChange?.('live_backend');
                  setShowResetConfirm(false);
                  showToast(
                    voiceSaved
                      ? 'VisionAgent settings restored to defaults.'
                      : 'Settings reset, but voice preferences could not be saved.'
                  );
                }}
                className="px-4 py-2 rounded-xl bg-[#3B82F6] text-white font-medium accent-blue-pill"
              >
                Reset to Defaults
              </button>
            </div>
          </div>
        </div>
      )}

      {showWipeHistoryConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wipe-history-title"
            className="w-full max-w-sm rounded-2xl border border-rose-500/25 bg-[#121622] p-5 shadow-2xl"
          >
            <h3 id="wipe-history-title" className="mb-2 text-sm font-semibold text-rose-300">
              Wipe local history and vault keys?
            </h3>
            <p className="mb-5 text-xs leading-relaxed text-ivory-muted/70">
              This permanently deletes saved conversation history and clears in-memory privacy tokens and the redaction audit log. Settings and provider credentials are not changed.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowWipeHistoryConfirm(false)}
                className="rounded-xl border border-white/10 px-3 py-1.5 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleWipeLocalHistoryAndVault}
                className="rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-1.5 font-medium text-rose-200 hover:bg-rose-500/25"
              >
                Wipe local data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Disconnect Provider Confirmation Modal */}
      {showDisconnectModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">
              Disconnect {selectedProvider.name}?
            </h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              VisionAgent will no longer use {selectedProvider.name} for browser perception or reasoning workflows. Cached session credentials will be cleared immediately.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowDisconnectModal(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDisconnectProvider(selectedProvider.id)}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 text-white font-medium hover:bg-rose-600 shadow-md"
              >
                Confirm Disconnect
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Advanced Settings Modal */}
      {showAdvancedModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-2xl p-6 shadow-2xl relative">
            <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-4">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-gold-light" />
                <h3 className="text-sm font-semibold text-white">
                  Advanced Settings — {selectedProvider.name}
                </h3>
              </div>
              <button
                onClick={() => setShowAdvancedModal(false)}
                className="p-1 rounded-lg text-ivory-muted/60 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Temperature */}
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-ivory-muted/80">Temperature</label>
                  <span className="text-gold-light font-mono font-medium">
                    {advancedParams.temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min="0.0"
                  max="1.0"
                  step="0.05"
                  value={advancedParams.temperature}
                  onChange={(e) =>
                    setAdvancedParams({
                      ...advancedParams,
                      temperature: parseFloat(e.target.value),
                    })
                  }
                  className="w-full accent-gold h-1 bg-white/10 rounded-lg cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-ivory-muted/50 mt-1">
                  <span>Precise (0.0)</span>
                  <span>Creative (1.0)</span>
                </div>
              </div>

              {/* Max Tokens */}
              <div>
                <label className="text-ivory-muted/80 block mb-1">Max Output Tokens</label>
                <input
                  type="number"
                  value={advancedParams.maxTokens}
                  onChange={(e) =>
                    setAdvancedParams({
                      ...advancedParams,
                      maxTokens: parseInt(e.target.value) || 2048,
                    })
                  }
                  className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-white font-mono text-xs focus:border-white/20 outline-none"
                />
              </div>

              {/* Custom Endpoint */}
              <div>
                <label className="text-ivory-muted/80 block mb-1">
                  Custom Endpoint / Base URL (Optional)
                </label>
                <input
                  type="text"
                  placeholder={
                    selectedProvider.isLocal
                      ? 'http://localhost:11434'
                      : 'https://api.custom-proxy.com/v1'
                  }
                  value={advancedParams.customEndpoint}
                  onChange={(e) =>
                    setAdvancedParams({
                      ...advancedParams,
                      customEndpoint: e.target.value,
                    })
                  }
                  className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-white font-mono text-xs focus:border-white/20 outline-none"
                />
              </div>

              {/* Security Boundary Notice */}
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] text-[11px] text-ivory-muted/70">
                <strong className="text-white block mb-0.5">Privacy Invariant:</strong>
                All requests to {selectedProvider.name} undergo on-device PII masking before crossing the network boundary. Raw user credentials are never logged or exported.
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowAdvancedModal(false)}
                className="px-3.5 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowAdvancedModal(false);
                  showToast('Advanced inference parameters applied.');
                }}
                className="px-4 py-1.5 rounded-xl bg-[#f4efe6] text-black font-semibold text-xs hover:bg-white shadow-md"
              >
                Apply Parameters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Advanced Settings Confirmation Modal */}
      {showResetAdvancedConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative">
            <h3 className="text-sm font-semibold text-rose-300 mb-2">
              Reset Advanced Settings?
            </h3>
            <p className="text-xs text-ivory-muted/70 leading-relaxed mb-5">
              This will restore all model inference parameters, browser interaction delays, screenshot quality, and developer options to their default factory settings.
            </p>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                onClick={() => setShowResetAdvancedConfirm(false)}
                className="px-3 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleResetAdvancedSettings}
                className="px-4 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30 font-medium"
              >
                Reset to Default
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Open Logs Folder Modal */}
      {showLogsFolderModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-ivory-muted" />
                <h3 className="text-sm font-semibold text-white">Local Diagnostic Logs</h3>
              </div>
              <button
                onClick={() => setShowLogsFolderModal(false)}
                className="text-ivory-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-ivory-muted/70 leading-relaxed">
              VisionAgent stores localized debug traces, execution timelines, and DOM inspection snapshots directly on your device.
            </p>

            <div className="p-3 rounded-xl bg-black/40 border border-white/10 font-mono text-[11px] text-ivory-100 flex items-center justify-between select-all">
              <span className="truncate mr-2">chrome-extension://visionagent-storage/logs/</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText('chrome-extension://visionagent-storage/logs/');
                  showToast('Path copied to clipboard!');
                }}
                className="text-gold-light hover:underline shrink-0 text-xs"
              >
                Copy
              </button>
            </div>

            <div className="space-y-1.5 text-xs text-ivory-muted/60">
              <div className="flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Zero telemetry sent to external tracking servers</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>PII and credential masking applied before log persistence</span>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setShowLogsFolderModal(false)}
                className="px-4 py-1.5 rounded-xl bg-[#f4efe6] text-black font-semibold text-xs hover:bg-white shadow-md"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Diagnostic Report Modal */}
      {showExportDiagnosticModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-2xl p-5 shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-ivory-muted" />
                <h3 className="text-sm font-semibold text-white">Export Diagnostic Report</h3>
              </div>
              <button
                onClick={() => setShowExportDiagnosticModal(false)}
                className="text-ivory-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-ivory-muted/70 leading-relaxed">
              Generates a comprehensive sanitized diagnostic report file (.json) containing model inference settings, timing parameters, and extension capabilities.
            </p>

            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs space-y-1.5">
              <div className="text-[11px] font-semibold text-white">Report Invariants:</div>
              <div className="text-[11px] text-ivory-muted/70 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Passwords, cookies, and tokens are automatically omitted</span>
              </div>
              <div className="text-[11px] text-ivory-muted/70 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Includes current latency benchmarks and active provider config</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowExportDiagnosticModal(false)}
                className="px-3.5 py-1.5 rounded-xl border border-white/10 text-ivory-muted hover:text-white text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleExportDiagnostics}
                className="px-4 py-1.5 rounded-xl bg-[#f4efe6] text-black font-semibold text-xs hover:bg-white shadow-md flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Report (.json)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Connect AI Provider Modal */}
      {showConnectModal && (
        <ConnectAIProviderModal
          isOpen
          onClose={() => setShowConnectModal(false)}
          providers={providers}
          initialProviderId={connectModalProviderId}
          showProviderSwitcher={showConnectProviderSwitcher}
          keySource={keySource}
          onConnect={handleConnectFromModal}
          onTestConnection={testProviderFromModal}
        />
      )}

      {/* Toast Notification */}
      {notificationToast && (
        <div className="fixed bottom-6 right-6 bg-[#181d2a] border border-white/20 text-white text-xs px-4 py-2 rounded-xl shadow-2xl flex items-center gap-2 z-50">
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>{notificationToast}</span>
        </div>
      )}
    </div>
  );
};
