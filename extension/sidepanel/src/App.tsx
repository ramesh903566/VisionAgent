import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatCenter } from './components/ChatCenter';
import { VoiceAgentView } from './components/VoiceAgentView';
import { RightPanel } from './components/RightPanel';
import { HistoryView } from './components/HistoryView';
import { TabsView } from './components/TabsView';
import { SettingsView } from './components/SettingsView';
import { readThemeMode } from '@/shared/theme';
import { readGeneralSettings } from '@/shared/general-settings';
import { speakAgentResponse } from './voice-agent';
import {
  ActionProposal,
  ActiveLlmInfo,
  AgentPipelineStage,
  AgentSettings,
  AgentStatus,
  BackendStatus,
  ChatMessage,
  HistoryTaskItem,
  NavigationTab,
  PinnedTab,
  SettingsCategory,
  TargetTab,
  TaskExecutionResult,
  TaskSubmissionOptions,
  ExecutionResult,
  OrchestrationProgressEvent,
  OrchestratorSession,
  PrivacySecuritySettings,
  ThemeMode,
  UserSettings,
  VoiceAgentSettings,
  WorkspaceMode,
} from '@/shared/types';
import { persistVoiceAgentSettings, readVoiceAgentSettings } from '@/shared/voice-agent-settings';
import { readAgentSettings } from '@/shared/agent-settings';
import { recordPipelineTiming } from '@/shared/debug-logs';
import {
  persistRuntimeMode,
  readPowerUserSettings,
  readRuntimeMode,
  RuntimeMode,
} from '@/shared/power-user-settings';
import {
  PRIVACY_SETTINGS_UPDATED_EVENT,
  readPrivacySettings,
} from '@/shared/privacy-settings';
import { TokenVault } from '@/shared/privacy-pipeline';
import { BackendClient } from '@/shared/backend-client';
import { DEFAULT_PROVIDER_MODELS, STORAGE_KEYS } from '@/shared/constants';
import { ArrowLeft, Menu, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';

function sanitizeHistoryText(input: string): string {
  return input
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL_REDACTED]')
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[PHONE_REDACTED]')
    .replace(/\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[PHONE_REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[SECRET_REDACTED]')
    .replace(/\bAIza[0-9A-Za-z-_]{35}\b/g, '[SECRET_REDACTED]');
}

function sanitizeHistoryUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0];
  }
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const LAST_CHAT_SESSION_KEY = 'visionagent_last_chat_session';

function readInitialChatSession(startup: string): { title: string; messages: ChatMessage[] } {
  if (startup !== 'Resume last session' && startup !== 'Open last session') {
    return { title: 'New Chat', messages: [] };
  }
  try {
    const raw = localStorage.getItem(LAST_CHAT_SESSION_KEY);
    if (!raw) return { title: 'New Chat', messages: [] };
    const parsed = JSON.parse(raw) as { title?: unknown; messages?: unknown };
    return {
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : 'New Chat',
      messages: Array.isArray(parsed.messages) ? (parsed.messages as ChatMessage[]) : [],
    };
  } catch {
    return { title: 'New Chat', messages: [] };
  }
}

export const App: React.FC = () => {
  const [generalSettings, setGeneralSettings] = useState<UserSettings>(readGeneralSettings);
  const [initialChatSession] = useState(() => readInitialChatSession(generalSettings.startup));
  const [activeNav, setActiveNav] = useState<NavigationTab>('chat');
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory | undefined>(undefined);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() =>
    generalSettings.startup === 'Open directly in Voice Live mode' ||
    generalSettings.defaultInteractionMode === 'voice'
      ? 'voice'
      : 'chat'
  );
  const [activeLlm, setActiveLlm] = useState<ActiveLlmInfo>({
    provider: 'offline',
    model: '',
    connected: false,
    connectedProviders: [],
  });
  const [chatTitle, setChatTitle] = useState(initialChatSession.title);
  const [status, setStatus] = useState<AgentStatus>('Ready');
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemeMode);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark'
  );
  const [currentStage, setCurrentStageState] = useState<AgentPipelineStage | undefined>(undefined);
  const pipelineStageRef = useRef<{ stage: AgentPipelineStage; startedAt: number } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(initialChatSession.messages);
  const lastAutoReadChatMessageIdRef = useRef<string | null>(
    [...initialChatSession.messages].reverse().find((m) => m.sender === 'agent')?.id ?? null
  );
  const setCurrentStage = (stage: AgentPipelineStage | undefined) => {
    const now = Date.now();
    if (pipelineStageRef.current) {
      recordPipelineTiming(
        pipelineStageRef.current.stage,
        now - pipelineStageRef.current.startedAt
      );
    }
    pipelineStageRef.current = stage ? { stage, startedAt: now } : null;
    setCurrentStageState(stage);
  };
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(readRuntimeMode);
  const useLiveBackend = runtimeMode !== 'mock_mode';
  const [multiStepMode, setMultiStepMode] = useState<boolean>(true);
  const [activeSession, setActiveSession] = useState<OrchestratorSession | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryTaskItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CHAT_HISTORY);
      if (saved) return JSON.parse(saved) as HistoryTaskItem[];
    } catch {
      // ignore invalid storage
    }
    return [];
  });
  const [remoteVisionConsent, setRemoteVisionConsent] = useState<boolean>(false);
  const [voiceAgentSettings, setVoiceAgentSettings] =
    useState<VoiceAgentSettings>(readVoiceAgentSettings);
  const [privacySettings, setPrivacySettings] =
    useState<PrivacySecuritySettings>(readPrivacySettings);

  useEffect(() => {
    const handlePrivacyUpdate = (event: Event) => {
      const custom = event as CustomEvent<PrivacySecuritySettings>;
      if (custom.detail) {
        setPrivacySettings(custom.detail);
      } else {
        setPrivacySettings(readPrivacySettings());
      }
    };
    window.addEventListener(PRIVACY_SETTINGS_UPDATED_EVENT, handlePrivacyUpdate);
    return () => window.removeEventListener(PRIVACY_SETTINGS_UPDATED_EVENT, handlePrivacyUpdate);
  }, []);
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(readAgentSettings);

  useEffect(() => {
    persistRuntimeMode(runtimeMode);
  }, [runtimeMode]);

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['visionagent_remote_vision_consent'], (items) => {
        setRemoteVisionConsent(items?.visionagent_remote_vision_consent === true);
      });
      const listener = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
        if (areaName === 'local' && changes['visionagent_remote_vision_consent']) {
          setRemoteVisionConsent(changes['visionagent_remote_vision_consent'].newValue === true);
        }
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    }
  }, []);

  // Restore unfinished orchestration sessions on mount & listen for real-time progress events
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime) return;

    if (chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'GET_ORCHESTRATION_STATE', payload: {} },
        (res?: { success?: boolean; sessions?: OrchestratorSession[] }) => {
          if (chrome.runtime.lastError) return;
          if (res?.success && Array.isArray(res.sessions) && res.sessions.length > 0) {
            const latest = [...res.sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0];
            if (
              latest &&
              latest.status !== 'COMPLETED' &&
              latest.status !== 'FAILED' &&
              latest.status !== 'CANCELLED'
            ) {
              setActiveSession(latest);
            }
          }
        }
      );
    }

    if (chrome.storage?.local) {
      chrome.storage.local.get([STORAGE_KEYS.CHAT_HISTORY], (data) => {
        if (chrome.runtime.lastError) return;
        const stored = data?.[STORAGE_KEYS.CHAT_HISTORY];
        if (Array.isArray(stored)) {
          setHistoryItems(stored as HistoryTaskItem[]);
        }
      });
    }

    if (chrome.runtime.onMessage) {
      const progressListener = (msg: { type?: string; payload?: OrchestrationProgressEvent }) => {
        if (msg?.type === 'ORCHESTRATION_PROGRESS' && msg.payload) {
          const ev = msg.payload;
          setActiveSession((prev) =>
            prev && prev.taskId === ev.taskId
              ? {
                  ...prev,
                  status: ev.status,
                  plan: ev.plan,
                  currentAction: ev.currentAction,
                  lastVerification: ev.lastVerification,
                  iteration: ev.iteration,
                  actionCount: ev.actionCount,
                  updatedAt: Date.now(),
                }
              : prev
          );

          if (ev.status === 'PERCEIVING') {
            setStatus('Seeing');
            setCurrentStage('SEE');
          } else if (ev.status === 'REASONING' || ev.status === 'REPLANNING') {
            setStatus('Reasoning');
            setCurrentStage('REASON');
          } else if (ev.status === 'EXECUTING') {
            setStatus('Acting');
            setCurrentStage('ACT');
          } else if (ev.status === 'VERIFYING') {
            setStatus('Verifying');
            setCurrentStage('VERIFY');
          } else if (
            ev.status === 'COMPLETED' ||
            ev.status === 'FAILED' ||
            ev.status === 'CANCELLED' ||
            ev.status === 'PAUSED' ||
            ev.status === 'AWAITING_CONFIRMATION'
          ) {
            setStatus('Ready');
            setCurrentStage(undefined);
          }
        }
      };
      chrome.runtime.onMessage.addListener(progressListener);
      return () => chrome.runtime.onMessage.removeListener(progressListener);
    }
  }, []);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>({
    available: false,
    provider: 'offline',
    providerConnected: false,
    error: 'Checking backend status...',
  });

  const [pinnedTabs, setPinnedTabs] = useState<PinnedTab[]>([]);
  const [targetTabs, setTargetTabs] = useState<TargetTab[]>([]);
  const [selectedTabId, setSelectedTabId] = useState<number | string | null>(null);
  const [selectedContextTabIds, setSelectedContextTabIds] = useState<Array<number | string>>([]);
  const extensionTabsAvailable =
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime?.sendMessage === 'function' &&
    typeof chrome.tabs?.query === 'function';

  const handleChatWithSelectedTabs = useCallback((tabIds: Array<number | string>) => {
    if (tabIds.length === 0) return;
    setSelectedContextTabIds(tabIds);
    setSelectedTabId(tabIds[0]);
    setWorkspaceMode('chat');
    setActiveNav('chat');
  }, []);

  const syncActiveLlmFromBackend = useCallback(async () => {
    try {
      const client = new BackendClient();
      const [cfgRes, healthRes] = await Promise.all([
        client.getModelConfig(),
        client.getModelsHealth(),
      ]);
      if (!cfgRes.ok) return;

      const cfg = cfgRes.data;
      const prefs = cfg.preferences;
      const cloudCreds = cfg.cloud_credentials_configured || {};
      const ollamaReady = Boolean(healthRes.ok && healthRes.data.local_privacy_engine.available);
      const connectedList: string[] = [];
      if (ollamaReady) connectedList.push('ollama');
      if (cloudCreds.gemini) connectedList.push('gemini');
      if (cloudCreds.openai) connectedList.push('openai');
      if (cloudCreds.anthropic) connectedList.push('anthropic');

      let provider = 'ollama';
      let model =
        prefs.local_privacy_model || cfg.configured_models?.ollama || DEFAULT_PROVIDER_MODELS.ollama;
      let connected = ollamaReady;

      if (
        prefs.operating_mode !== 'local_only' &&
        (prefs.cloud_provider === 'gemini' ||
          prefs.cloud_provider === 'openai' ||
          prefs.cloud_provider === 'anthropic')
      ) {
        provider = prefs.cloud_provider;
        model =
          prefs.cloud_model ||
          cfg.configured_models?.[prefs.cloud_provider] ||
          DEFAULT_PROVIDER_MODELS[prefs.cloud_provider];
        connected = Boolean(cloudCreds[prefs.cloud_provider]);
      }

      setActiveLlm({
        provider,
        model,
        connected,
        operatingMode: prefs.operating_mode,
        connectedProviders: connectedList,
      });
    } catch {
      // ignore if backend is offline
    }
  }, []);

  // Poll or check backend health
  const checkHealth = useCallback(async () => {
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      chrome.runtime.sendMessage &&
      selectedTabId !== null
    ) {
      try {
        chrome.runtime.sendMessage({ type: 'CHECK_BACKEND_HEALTH' }, (response) => {
          if (chrome.runtime.lastError || !response) {
            checkDirectHealth();
            return;
          }
          if (response.success && response.data) {
            setBackendStatus({
              available: true,
              provider: response.data.provider,
              providerConnected: response.data.provider_connected,
              serviceVersion: response.data.version,
              lastChecked: new Date().toLocaleTimeString(),
            });
            void syncActiveLlmFromBackend();
          } else {
            setBackendStatus({
              available: false,
              provider: 'offline',
              providerConnected: false,
              error: response.error || 'Backend unreachable',
              lastChecked: new Date().toLocaleTimeString(),
            });
          }
        });
        return;
      } catch {
        // Fallback to direct client
      }
    }
    await checkDirectHealth();
  }, [syncActiveLlmFromBackend]);

  const checkDirectHealth = async () => {
    try {
      const client = new BackendClient();
      const st = await client.getStatus();
      setBackendStatus(st);
      if (st.available) {
        await syncActiveLlmFromBackend();
      }
    } catch {
      setBackendStatus({
        available: false,
        provider: 'offline',
        providerConnected: false,
        error: 'Backend connection refused (127.0.0.1:8000)',
        lastChecked: new Date().toLocaleTimeString(),
      });
    }
  };

  useEffect(() => {
    checkHealth();
    const interval = setInterval(checkHealth, 15000);
    return () => clearInterval(interval);
  }, [checkHealth]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
    const updateSystemTheme = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? 'light' : 'dark');
    };

    mediaQuery.addEventListener('change', updateSystemTheme);
    return () => mediaQuery.removeEventListener('change', updateSystemTheme);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme =
      themeMode === 'system' ? systemTheme : themeMode;
  }, [themeMode, systemTheme]);

  useEffect(() => {
    try {
      localStorage.setItem(
        LAST_CHAT_SESSION_KEY,
        JSON.stringify({ title: chatTitle, messages: messages.slice(-30) })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [chatTitle, messages]);

  useEffect(() => {
    const latestAgentMessage = [...messages].reverse().find((m) => m.sender === 'agent');
    if (!latestAgentMessage || latestAgentMessage.id === lastAutoReadChatMessageIdRef.current) {
      return;
    }
    lastAutoReadChatMessageIdRef.current = latestAgentMessage.id;

    if (workspaceMode === 'chat' && generalSettings.autoReadChatResponses) {
      speakAgentResponse(latestAgentMessage.text, voiceAgentSettings.language, {
        voice: generalSettings.agentVoice,
      });
    }
  }, [
    messages,
    workspaceMode,
    generalSettings.autoReadChatResponses,
    generalSettings.agentVoice,
    voiceAgentSettings.language,
  ]);

  // Keep the task target and navigation list in sync with real browser tabs only.
  useEffect(() => {
    if (typeof chrome === 'undefined' || typeof chrome.tabs === 'undefined') {
      setPinnedTabs([]);
      setTargetTabs([]);
      setSelectedTabId(null);
      return;
    }

    const syncChromeTabs = () => {
      chrome.tabs.query({}, (tabs) => {
        if (chrome.runtime?.lastError || !tabs) {
          setPinnedTabs([]);
          setTargetTabs([]);
          setSelectedTabId(null);
          return;
        }

        const availableTabs = tabs.filter(
          (tab): tab is chrome.tabs.Tab & { id: number } =>
            tab.id !== undefined && Boolean(tab.title)
        );
        const loadedTabs: TargetTab[] = availableTabs.map((tab) => ({
          id: tab.id,
          title: tab.title || 'Untitled Tab',
          url: tab.url || '',
          favicon: tab.favIconUrl,
          isLocked: false,
        }));
        const activeTab = availableTabs.find((tab) => tab.active);

        setTargetTabs((prev) =>
          loadedTabs.map((tab) => ({
            ...tab,
            isLocked: prev.find((existing) => existing.id === tab.id)?.isLocked ?? false,
          }))
        );
        setPinnedTabs(
          availableTabs.map((tab) => {
            let hostname = '';
            try {
              hostname = new URL(tab.url || '').hostname.replace(/^www\./, '');
            } catch {
              hostname = '';
            }
            return {
              id: String(tab.id),
              title: tab.title || 'Untitled Tab',
              url: hostname || tab.url || 'Browser tab',
              iconType: hostname.includes('github.com')
                ? 'github'
                : hostname.includes('youtube.com')
                  ? 'youtube'
                  : 'globe',
              isActive: tab.active === true,
            };
          })
        );
        setSelectedTabId(activeTab?.id ?? null);
      });
    };

    syncChromeTabs();
    chrome.tabs.onCreated?.addListener(syncChromeTabs);
    chrome.tabs.onRemoved?.addListener(syncChromeTabs);
    chrome.tabs.onUpdated?.addListener(syncChromeTabs);
    chrome.tabs.onActivated?.addListener(syncChromeTabs);

    return () => {
      chrome.tabs.onCreated?.removeListener(syncChromeTabs);
      chrome.tabs.onRemoved?.removeListener(syncChromeTabs);
      chrome.tabs.onUpdated?.removeListener(syncChromeTabs);
      chrome.tabs.onActivated?.removeListener(syncChromeTabs);
    };
  }, []);

  const handleSelectPinnedTab = (tabId: string) => {
    const selectedTab = targetTabs.find((tab) => String(tab.id) === tabId);
    if (selectedTab) {
      setSelectedTabId(selectedTab.id);
      if (
        typeof chrome !== 'undefined' &&
        typeof chrome.tabs !== 'undefined' &&
        typeof selectedTab.id === 'number'
      ) {
        chrome.tabs.update(selectedTab.id, { active: true });
      }
    }
    setPinnedTabs((prev) =>
      prev.map((t) => ({
        ...t,
        isActive: t.id === tabId,
      }))
    );
  };

  const executeTaskViaExtension = (
    text: string,
    tabId?: number | string,
    options: TaskSubmissionOptions = {}
  ): Promise<TaskExecutionResult> => {
    const taskId = generateUuid();
    const conversationId = generateUuid();
    const targetTabId = tabId ?? selectedTabId;

    if (targetTabId === null || targetTabId === undefined) {
      return Promise.resolve({
        success: false,
        taskId,
        stage: 'SEE',
        message: 'Select a browser tab before sending a task.',
        executionStatus: 'FAILED',
        error: 'NO_ACTIVE_TAB',
      });
    }

    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return Promise.resolve({
        success: false,
        taskId,
        stage: 'SEE',
        message: 'Load VisionAgent in Chrome to inspect and act on browser tabs.',
        executionStatus: 'FAILED',
        error: 'EXTENSION_RUNTIME_UNAVAILABLE',
      });
    }

    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'SUBMIT_TASK',
          payload: {
            conversationId,
            taskId,
            targetTabId,
            task: text,
            includeScreenshot:
              remoteVisionConsent && agentSettings.perceptionMode === 'hybrid_vision',
            autoExecute: options.autoExecute,
            agentSettings,
          },
        },
        (response: TaskExecutionResult) => {
          if (chrome.runtime.lastError || !response) {
            resolve({
              success: false,
              taskId,
              stage: 'SEE',
              message:
                chrome.runtime.lastError?.message ||
                'The VisionAgent extension service worker did not respond.',
              executionStatus: 'FAILED',
              error: 'EXTENSION_RUNTIME_UNAVAILABLE',
            });
            return;
          }
          resolve(response);
        }
      );
    });
  };

  const handleSendMessage = async (
    text: string,
    options: TaskSubmissionOptions = {}
  ) => {
    if ((!options.force && status !== 'Ready') || !text.trim()) return;

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (chatTitle === 'New Chat') {
      const generated = text.slice(0, 24) + (text.length > 24 ? '...' : '');
      setChatTitle(generated);
    }

    if (options.autoExecute && !useLiveBackend) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-voice-blocked`,
          sender: 'agent',
          text: 'Voice task execution requires Live Backend Mode. This task was not run.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          executionStatus: 'FAILED',
          error: 'LIVE_BACKEND_REQUIRED',
        },
      ]);
      return;
    }

    if (useLiveBackend && selectedTabId === null) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-no-active-tab`,
          sender: 'agent',
          text: extensionTabsAvailable
            ? 'Select a browser tab in Tabs before sending a task. Your request was not sent.'
            : 'Preview mode is not connected to a browser tab. Open VisionAgent in Chrome to run this task.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          stage: 'SEE',
          executionStatus: 'FAILED',
          error: 'NO_ACTIVE_TAB',
        },
      ]);
      return;
    }

    // Lock the selected target tab during execution
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: true } : t))
      );
    }

    const activeContextTabs =
      selectedContextTabIds.length > 1
        ? targetTabs.filter((t) => selectedContextTabIds.includes(t.id))
        : [];
    const persistentInstructions = readPowerUserSettings().customSystemPrompt.trim();
    const taskText = persistentInstructions
      ? `${text}\n\n[Persistent user instructions]\n${persistentInstructions}`
      : text;
    const taskPromptWithTabContext =
      activeContextTabs.length > 1
        ? `${taskText}\n\n[Selected browser tabs context: ${activeContextTabs
            .map((t) => `${t.title} (${sanitizeHistoryUrl(t.url)})`)
            .join('; ')}]`
        : taskText;

    if (
      runtimeMode === 'rule_engine' &&
      !backendStatus?.provider?.toLowerCase().includes('rule')
    ) {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: 'agent',
          text: 'Rule Engine mode is selected, but the backend is not reporting a Rule Engine provider. Configure the backend provider, then try again.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          executionStatus: 'FAILED',
          error: 'RULE_ENGINE_UNAVAILABLE',
        },
      ]);
      return;
    }

    if (!useLiveBackend) {
      // Mock simulation mode
      setStatus('Seeing');
      setCurrentStage('SEE');

      setTimeout(() => {
        setStatus('Protecting');
        setCurrentStage('PROTECT');
      }, 600);

      setTimeout(() => {
        setStatus('Reasoning');
        setCurrentStage('REASON');
      }, 1200);

      setTimeout(() => {
        setStatus('Acting');
        setCurrentStage('ACT');
      }, 1800);

      setTimeout(() => {
        setStatus('Verifying');
        setCurrentStage('VERIFY');
      }, 2400);

      setTimeout(() => {
        setStatus('Ready');
        setCurrentStage(undefined);

        if (selectedTabId) {
          setTargetTabs((prev) =>
            prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
          );
        }

        const agentReply: ChatMessage = {
          id: (Date.now() + 1).toString(),
          sender: 'agent',
          text: `[Mock Mode] Completed workflow for: "${text}". Perception identified interactive controls, sensitive data was protected locally, and simulated actions completed.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          stage: 'VERIFY',
          isMock: true,
          confidence: 0.95,
          elementsFound: 8,
          piiRedacted: 1,
        };

        setMessages((prev) => [...prev, agentReply]);
      }, 3000);
      return;
    }

    // Multi-step Autonomous Orchestrator Path (Milestone 7)
    const shouldRunMultiStep =
      (options.multiStep !== undefined ? options.multiStep : multiStepMode) && !options.autoExecute;

    if (
      shouldRunMultiStep &&
      selectedTabId !== null &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.sendMessage
    ) {
      const taskId = generateUuid();
      const conversationId = generateUuid();
      const targetTabId = selectedTabId;

      setStatus('Reasoning');
      setCurrentStage('REASON');

      const res = await new Promise<{ success?: boolean; session?: OrchestratorSession; error?: string }>(
        (resolve) => {
          chrome.runtime.sendMessage(
            {
              type: 'START_ORCHESTRATION',
              payload: {
                conversationId,
                taskId,
                targetTabId,
                goal: taskPromptWithTabContext,
                limits: {
                  maxIterations: agentSettings.maxStepsPerTask,
                  maxActions: agentSettings.maxStepsPerTask,
                  ...(options.limits || {}),
                },
                autoExecute: true,
                agentSettings,
              },
            },
            (response) => {
              if (chrome.runtime.lastError || !response) {
                resolve({
                  success: false,
                  error:
                    chrome.runtime.lastError?.message ||
                    'Service worker did not respond to START_ORCHESTRATION.',
                });
                return;
              }
              resolve(response);
            }
          );
        }
      );

      setStatus('Ready');
      setCurrentStage(undefined);
      if (selectedTabId) {
        setTargetTabs((prev) =>
          prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
        );
      }

      if (res.success && res.session) {
        const s = res.session;
        setActiveSession(s);
        const completedCount = s.plan.subgoals.filter((sg) => sg.status === 'completed').length;
        const summaryText =
          s.status === 'COMPLETED'
            ? `Autonomous task completed (${completedCount}/${s.plan.subgoals.length} subgoals verified across ${s.iteration} iterations).`
            : s.status === 'AWAITING_CONFIRMATION'
              ? `Task paused before consequential action '${s.pendingConsequentialAction?.proposal.action}'. Please confirm or cancel in the plan panel.`
              : s.error || `Task stopped with status: ${s.status}`;

        setMessages((prev) => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'agent',
            text: summaryText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            stage: s.status === 'COMPLETED' ? 'VERIFY' : 'ACT',
            isMock: false,
            actionProposal: s.currentAction,
            plan: s.plan,
            orchestrationStatus: s.status,
            executionStatus:
              s.status === 'COMPLETED'
                ? 'TASK_COMPLETED'
                : s.status === 'AWAITING_CONFIRMATION'
                  ? 'AWAITING_CONFIRMATION'
                  : s.status === 'CANCELLED'
                    ? 'CANCELLED'
                    : 'FAILED',
            verificationStatus: s.lastVerification?.status,
            verificationExplanation: s.lastVerification?.explanation,
            error: s.error,
          },
        ]);
        recordSanitizedTaskHistory({
          id: s.taskId,
          goal: s.goal,
          status:
            s.status === 'COMPLETED'
              ? 'Completed'
              : s.status === 'PAUSED' || s.status === 'AWAITING_CONFIRMATION'
                ? 'Paused'
                : 'Failed',
          tabId: s.targetTabId,
        });
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'agent',
            text: `Orchestration failed: ${res.error || 'Unknown error'}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            stage: 'REASON',
            isMock: false,
            executionStatus: 'FAILED',
            error: res.error,
          },
        ]);
      }
      return;
    }

    // Single-step Live Backend Mode: SEE -> PROTECT -> REASON -> ACT (Proposed)
    setStatus('Seeing');
    setCurrentStage('SEE');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Protecting');
    setCurrentStage('PROTECT');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Reasoning');
    setCurrentStage('REASON');

    const result = await executeTaskViaExtension(
      taskPromptWithTabContext,
      selectedTabId ?? undefined,
      options
    );

    // Advance to ACT stage
    setStatus('Acting');
    setCurrentStage('ACT');
    await new Promise((r) => setTimeout(r, 400));

    // Finish
    setStatus('Ready');
    setCurrentStage(undefined);

    // Unlock tab and store grounded element count if reported
    const groundedCount =
      typeof result.details?.elementsCount === 'number'
        ? result.details.elementsCount
        : undefined;
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) =>
          t.id === selectedTabId
            ? {
                ...t,
                isLocked: false,
                ...(groundedCount !== undefined ? { elementCount: groundedCount } : {}),
              }
            : t
        )
      );
    }

    if (result.success && result.actionProposal && selectedTabId !== null) {
      const isVerified = result.details?.verified === true;
      const isFailedVerification = result.executionStatus === 'VERIFICATION_FAILED';
      const agentReply: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'agent',
        text:
          result.message ||
          `Backend generated validated proposal: ${result.actionProposal.action}.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        stage: result.stage || 'ACT',
        isMock: false,
        confidence: result.confidence ?? 1.0,
        actionProposal: result.actionProposal,
        provider: result.provider,
        screenshotAttached: result.screenshotAttached,
        executionStatus: result.executionStatus || 'PROPOSED_NOT_EXECUTED',
        verificationStatus: isVerified ? 'VERIFIED' : isFailedVerification ? 'VERIFICATION_FAILED' : undefined,
        verificationExplanation: typeof result.details?.verificationExplanation === 'string' ? result.details.verificationExplanation : undefined,
        elementsFound:
          typeof result.details?.elementsCount === 'number'
            ? result.details.elementsCount
            : result.actionProposal?.element_id ? 1 : 2,
        piiRedacted:
          typeof result.details?.redactedTokensCount === 'number'
            ? result.details.redactedTokensCount
            : 0,
      };
      setMessages((prev) => [...prev, agentReply]);
      recordSanitizedTaskHistory({
        id: result.taskId,
        goal: text,
        status:
          result.executionStatus === 'AWAITING_CONFIRMATION'
            ? 'Paused'
            : result.success
              ? 'Completed'
              : 'Failed',
        tabId: selectedTabId,
      });
    } else {
      const agentReply: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'agent',
        text: `Request failed: ${result.message || result.error || 'Unknown reasoning failure'}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        stage: result.stage || 'REASON',
        isMock: false,
        provider: result.provider || 'unknown',
        executionStatus: result.executionStatus || 'FAILED',
        error: result.error,
      };
      setMessages((prev) => [...prev, agentReply]);
    }
  };

  const handleRetryAction = async (messageId: string, proposal: ActionProposal) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, executionStatus: 'RETRY_PENDING' } : m
      )
    );

    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      chrome.runtime.sendMessage &&
      selectedTabId !== null
    ) {
      chrome.runtime.sendMessage(
        {
          type: 'RECOVER_ACTION',
          payload: {
            failedAction: proposal,
            tabId: selectedTabId,
          },
        },
        (res?: { success: boolean; proposal?: ActionProposal; error?: string }) => {
          if (res?.success && res.proposal) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      executionStatus: 'EXECUTING',
                      actionProposal: res.proposal,
                      retryCount: (m.retryCount || 0) + 1,
                      text: `Recovered action with re-grounded target element #${res.proposal?.element_id}. Re-executing...`,
                    }
                  : m
              )
            );
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      executionStatus: 'FAILED',
                      text: `Action recovery failed: ${res?.error || 'Unable to re-ground target element.'}`,
                    }
                  : m
              )
            );
          }
        }
      );
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                executionStatus: 'FAILED',
                text: 'Retry requires the VisionAgent Chrome extension to re-ground the action on the target tab.',
              }
            : m
        )
      );
    }
  };

  const handleConfirmAction = async (messageId: string, proposal: ActionProposal) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, executionStatus: 'EXECUTING' } : m
      )
    );

    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      chrome.runtime.sendMessage &&
      selectedTabId !== null
    ) {
      chrome.runtime.sendMessage(
        {
          type: 'CONFIRM_ACTION',
          payload: {
            actionId: proposal.action_id,
            tabId: selectedTabId,
          },
        },
        (res?: ExecutionResult) => {
          const status = res?.executionStatus || (res?.success ? 'EXECUTED_UNVERIFIED' : 'FAILED');
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    executionStatus: status,
                    text:
                      res?.message ||
                      (res?.success
                        ? `Confirmed and executed action '${proposal.action}'.`
                        : `Action execution failed: ${res?.code || 'Unknown error'}`),
                  }
                : m
            )
          );
        }
      );
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                executionStatus: 'FAILED',
                text: 'Confirmation requires the VisionAgent Chrome extension to execute against the target tab.',
              }
            : m
        )
      );
    }
  };

  const handleCancelAction = async (messageId: string, proposal: ActionProposal) => {
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      chrome.runtime.sendMessage &&
      selectedTabId !== null
    ) {
      chrome.runtime.sendMessage({
        type: 'CANCEL_ACTION',
        payload: {
          actionId: proposal.action_id,
          tabId: selectedTabId,
        },
      });
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              executionStatus: 'CANCELLED',
              text: `Action '${proposal.action}' was cancelled by user.`,
            }
          : m
      )
    );
  };

  const handleRunQuickAction = (actionType: 'capture' | 'summarize') => {
    if (status !== 'Ready') return;

    if (actionType === 'summarize') {
      handleSendMessage('Summarize key points on the active page without leaking sensitive data');
      return;
    }

    const addCaptureMessage = (text: string, success: boolean) => {
      setMessages((prev) => [
        ...prev,
        {
          id: generateUuid(),
          sender: 'agent',
          text,
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          stage: 'SEE',
          screenshotAttached: success,
          executionStatus: success ? 'PROPOSED_NOT_EXECUTED' : 'FAILED',
          error: success ? undefined : 'SCREENSHOT_CAPTURE_FAILED',
        },
      ]);
    };

    if (
      typeof chrome === 'undefined' ||
      !chrome.runtime?.sendMessage ||
      typeof chrome.tabs === 'undefined' ||
      selectedTabId === null ||
      typeof selectedTabId !== 'number'
    ) {
      return;
    }

    chrome.runtime.sendMessage(
      { type: 'CAPTURE_SCREENSHOT', payload: { tabId: selectedTabId } },
      (response?: { ok?: boolean; error?: string }) => {
        if (chrome.runtime.lastError) {
          addCaptureMessage(
            chrome.runtime.lastError.message ||
              'The screenshot could not be captured. Check the target tab and try again.',
            false
          );
          return;
        }
        addCaptureMessage(
          response?.ok
            ? 'The current page screenshot was captured and sanitized locally.'
            : response?.error ||
                'The screenshot could not be captured. Check the target tab and try again.',
          response?.ok === true
        );
      }
    );
  };

  const handlePauseOrchestration = (taskId: string) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'PAUSE_ORCHESTRATION', payload: { taskId } },
        (res?: { success?: boolean; session?: OrchestratorSession }) => {
          if (res?.success && res.session) {
            setActiveSession(res.session);
            setStatus('Ready');
            setCurrentStage(undefined);
          }
        }
      );
    }
  };

  const handleResumeOrchestration = (taskId: string, userConfirmed = false) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      setStatus('Reasoning');
      setCurrentStage('REASON');
      chrome.runtime.sendMessage(
        { type: 'RESUME_ORCHESTRATION', payload: { taskId, userConfirmed } },
        (res?: { success?: boolean; session?: OrchestratorSession; error?: string }) => {
          setStatus('Ready');
          setCurrentStage(undefined);
          if (res?.success && res.session) {
            setActiveSession(res.session);
          }
        }
      );
    }
  };

  const handleCancelOrchestration = (taskId: string) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'CANCEL_ORCHESTRATION', payload: { taskId } },
        (res?: { success?: boolean; session?: OrchestratorSession }) => {
          if (res?.success && res.session) {
            setActiveSession(res.session);
          }
          setStatus('Ready');
          setCurrentStage(undefined);
          if (selectedTabId) {
            setTargetTabs((prev) =>
              prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
            );
          }
        }
      );
    }
  };

  useEffect(() => {
    const isActive =
      activeSession &&
      activeSession.status !== 'COMPLETED' &&
      activeSession.status !== 'FAILED' &&
      activeSession.status !== 'CANCELLED';
    if (!isActive || !activeSession) return;

    const stopOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleCancelOrchestration(activeSession.taskId);
      }
    };
    window.addEventListener('keydown', stopOnEscape);
    return () => window.removeEventListener('keydown', stopOnEscape);
  }, [activeSession]);

  const persistHistory = useCallback((next: HistoryTaskItem[]) => {
    setHistoryItems(next);
    try {
      localStorage.setItem(STORAGE_KEYS.CHAT_HISTORY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEYS.CHAT_HISTORY]: next });
    }
  }, []);

  const recordSanitizedTaskHistory = useCallback(
    (entry: {
      id: string;
      goal: string;
      status: 'Completed' | 'Failed' | 'Paused';
      tabId: number | string;
    }) => {
      const targetTab = targetTabs.find((t) => t.id === entry.tabId);
      const safeGoal = sanitizeHistoryText(entry.goal);
      const safeUrl = targetTab?.url
        ? sanitizeHistoryUrl(targetTab.url)
        : `tab://${entry.tabId}`;
      const timestamp = Date.now();
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const newItem: HistoryTaskItem = {
        id: entry.id,
        title: safeGoal.slice(0, 60) + (safeGoal.length > 60 ? '...' : ''),
        url: safeUrl,
        status: entry.status,
        timestamp,
        time: nowTime,
      };

      setHistoryItems((prev) => {
        const filtered = prev.filter((i) => i.id !== entry.id);
        const next = [newItem, ...filtered].slice(0, 50);
        try {
          localStorage.setItem(STORAGE_KEYS.CHAT_HISTORY, JSON.stringify(next));
        } catch {
          // ignore
        }
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.set({ [STORAGE_KEYS.CHAT_HISTORY]: next });
        }
        return next;
      });
    },
    [targetTabs]
  );

  const handleResetChat = () => {
    setMessages([]);
    setActiveSession(null);
    setChatTitle('New Chat');
    setStatus('Ready');
    setCurrentStage(undefined);
    try {
      localStorage.removeItem(LAST_CHAT_SESSION_KEY);
    } catch {
      // ignore
    }
  };

  const handleClearAllHistory = () => {
    persistHistory([]);
    handleResetChat();
    TokenVault.getInstance().clear();
    if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  };

  return (
    <div className="app-shell flex h-screen w-screen overflow-hidden bg-obsidian-950 font-sans text-ivory-100 antialiased">
      {/* 1. Collapsible Left Session & Navigation Drawer */}
      <Sidebar
        isOpen={leftDrawerOpen}
        onClose={() => setLeftDrawerOpen(false)}
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        onNewSession={() => {
          handleResetChat();
          setActiveNav('chat');
          setWorkspaceMode('chat');
        }}
        historyItems={historyItems}
        pinnedTabs={pinnedTabs}
        onSelectPinnedTab={handleSelectPinnedTab}
        onOpenPrivacyModal={() => setShowPrivacyModal(true)}
      />

      {/* 2. Collapsible Right Agent Inspector Drawer */}
      <RightPanel
        isOpen={rightDrawerOpen}
        onClose={() => setRightDrawerOpen(false)}
        status={status}
        currentStage={currentStage}
        targetTabs={targetTabs}
        selectedTabId={selectedTabId}
        onSelectTargetTab={setSelectedTabId}
        backendStatus={backendStatus}
        activeLlm={activeLlm}
        onOpenSettings={() => {
          setSettingsCategory('agent');
          setActiveNav('settings');
        }}
        useLiveBackend={useLiveBackend}
        multiStepMode={multiStepMode}
        onToggleMultiStepMode={setMultiStepMode}
      />

      {/* 3. Main Content Area */}
      {activeNav !== 'chat' ? (
        <div className="flex-1 h-full min-w-0 flex flex-col overflow-hidden bg-[#08090d]">
          <div className="h-12 border-b border-white/[0.06] px-4 flex items-center justify-between shrink-0 bg-[#08090d]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLeftDrawerOpen(true)}
                aria-label="Open navigation drawer"
                title="Open navigation"
                className="min-h-9 min-w-9 px-2 flex items-center justify-center gap-2 rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors"
              >
                <Menu className="w-4 h-4" />
                <span className="hidden sm:inline text-xs font-medium">Menu</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveNav('chat')}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-ivory-100 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to {workspaceMode === 'voice' ? 'Voice' : 'Chat'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setRightDrawerOpen(true)}
              aria-label="Open agent inspector"
              className="min-h-9 min-w-9 flex items-center justify-center rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {activeNav === 'history' ? (
              <HistoryView
                historyItems={historyItems}
                onDeleteTask={(id) =>
                  persistHistory(historyItems.filter((item) => item.id !== id))
                }
              />
            ) : activeNav === 'tabs' ? (
              <TabsView
                selectedTargetTabId={selectedTabId}
                onSelectTargetTab={(tabId) => setSelectedTabId(tabId)}
                onChatWithSelected={handleChatWithSelectedTabs}
                targetTabs={targetTabs}
                lockedTabIds={
                  activeSession &&
                  activeSession.status !== 'COMPLETED' &&
                  activeSession.status !== 'FAILED' &&
                  activeSession.status !== 'CANCELLED'
                    ? [activeSession.targetTabId]
                    : []
                }
              />
            ) : (
              <SettingsView
                onClearHistory={handleClearAllHistory}
                onThemeChange={setThemeMode}
                onGeneralSettingsChange={setGeneralSettings}
                agentSettings={agentSettings}
                onAgentSettingsChange={setAgentSettings}
                voiceAgentSettings={voiceAgentSettings}
                onVoiceAgentSettingsChange={setVoiceAgentSettings}
                backendStatus={backendStatus}
                initialCategory={settingsCategory}
                onActiveLlmChange={setActiveLlm}
                runtimeMode={runtimeMode}
                onRuntimeModeChange={setRuntimeMode}
              />
            )}
          </div>
        </div>
      ) : workspaceMode === 'voice' ? (
        <VoiceAgentView
          onSwitchToChat={() => setWorkspaceMode('chat')}
          onOpenLeftDrawer={() => setLeftDrawerOpen(true)}
          onOpenInspector={() => setRightDrawerOpen(true)}
          status={status}
          messages={messages}
          onSendMessage={handleSendMessage}
          voiceExecutionEnabled={useLiveBackend}
          voiceAgentSettings={voiceAgentSettings}
          agentVoice={generalSettings.agentVoice}
          autoStartListening={generalSettings.defaultInteractionMode === 'voice'}
          onVoiceAgentSettingsChange={(next) => {
            setVoiceAgentSettings(next);
            persistVoiceAgentSettings(next);
          }}
          activeLlm={activeLlm}
          backendStatus={backendStatus}
          targetTabs={targetTabs}
          selectedTabId={selectedTabId}
          onOpenSettings={(cat) => {
            setSettingsCategory(cat || 'agent');
            setActiveNav('settings');
          }}
          activeSession={activeSession}
          onConfirmAction={handleConfirmAction}
          onCancelAction={handleCancelAction}
          onResumeOrchestration={handleResumeOrchestration}
          onCancelOrchestration={handleCancelOrchestration}
          voiceLiveInterruptions={agentSettings.voiceLiveInterruptions}
          voicePrivacy={privacySettings.voicePrivacy}
          isBusy={status !== 'Ready'}
        />
      ) : (
        <ChatCenter
          chatTitle={chatTitle}
          onRenameTitle={setChatTitle}
          status={status}
          currentStage={currentStage}
          messages={messages}
          onSendMessage={handleSendMessage}
          onResetChat={handleResetChat}
          onSwitchToVoice={() => setWorkspaceMode('voice')}
          onOpenLeftDrawer={() => setLeftDrawerOpen(true)}
          onOpenInspector={() => setRightDrawerOpen(true)}
          onOpenPrivacyModal={() => setShowPrivacyModal(true)}
          onOpenTabs={() => setActiveNav('tabs')}
          activeLlm={activeLlm}
          backendStatus={backendStatus}
          targetTabs={targetTabs}
          selectedTabId={selectedTabId}
          selectedContextTabIds={selectedContextTabIds}
          autoAttachActiveTab={generalSettings.autoAttachActiveTab !== false}
          responseStyle={generalSettings.responseStyle || 'Balanced'}
          onClearContextTabs={() => setSelectedContextTabIds([])}
          onConfirmAction={handleConfirmAction}
          onCancelAction={handleCancelAction}
          onRetryAction={handleRetryAction}
          onCapturePage={() => handleRunQuickAction('capture')}
          activeSession={activeSession}
          onPauseOrchestration={handlePauseOrchestration}
          onResumeOrchestration={handleResumeOrchestration}
          onCancelOrchestration={handleCancelOrchestration}
          reasoningVisibility={agentSettings.reasoningVisibility}
          isBusy={status !== 'Ready'}
          extensionTabsAvailable={extensionTabsAvailable}
        />
      )}

      {/* Privacy Guarantee Modal */}
      {showPrivacyModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-3xl p-6 shadow-2xl relative">
            <button
              onClick={() => setShowPrivacyModal(false)}
              className="absolute top-5 right-5 text-ivory-muted hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-gold/15 border border-gold/30 flex items-center justify-center text-gold-light">
                <ShieldCheck className="w-6 h-6 text-ivory-200" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-ivory-100">Privacy Boundary Guarantee</h3>
                <p className="text-xs text-ivory-muted/70">Local-first on-device enforcement</p>
              </div>
            </div>

            <div className="space-y-3 text-xs text-ivory-200 leading-relaxed mb-6">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Local Perception & Redaction:</strong>
                Screenshots, DOM metadata, OCR tokens, and sensitive values (passwords, emails, phone numbers) are processed 100% locally on your machine.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Independent Leak Scanner:</strong>
                Before anything crosses the network boundary, an independent sanitizer verifies zero raw PII is present. Only abstract schema context is transmitted.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Local Credential Store:</strong>
                Real values remain in your browser storage; the reasoner only manipulates references like <code>[EMAIL_1]</code>.
              </div>
            </div>

            <button
              onClick={() => setShowPrivacyModal(false)}
              className="w-full py-2.5 rounded-xl bg-[#f4efe6] text-black font-medium text-xs hover:bg-white transition-all shadow-md"
            >
              Got it, keep my session safe
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
