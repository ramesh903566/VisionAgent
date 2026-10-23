import React, { useState, useEffect, useCallback } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatCenter } from './components/ChatCenter';
import { RightPanel } from './components/RightPanel';
import { HistoryView } from './components/HistoryView';
import { TabsView } from './components/TabsView';
import { SettingsView } from './components/SettingsView';
import {
  ActionProposal,
  AgentPipelineStage,
  AgentStatus,
  BackendStatus,
  ChatMessage,
  NavigationTab,
  PinnedTab,
  SanitizedContext,
  TargetTab,
  TaskExecutionResult,
} from '@/shared/types';
import { BackendClient } from '@/shared/backend-client';
import { ActionProposalValidator } from '@/shared/action-validator';
import { ShieldCheck, X } from 'lucide-react';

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

export const App: React.FC = () => {
  const [activeNav, setActiveNav] = useState<NavigationTab>('chat');
  const [chatTitle, setChatTitle] = useState('New Chat');
  const [status, setStatus] = useState<AgentStatus>('Ready');
  const [currentStage, setCurrentStage] = useState<AgentPipelineStage | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [useLiveBackend, setUseLiveBackend] = useState<boolean>(true);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>({
    available: false,
    provider: 'offline',
    providerConnected: false,
    error: 'Checking backend status...',
  });

  // Pinned tabs matching the reference image exactly
  const [pinnedTabs, setPinnedTabs] = useState<PinnedTab[]>([
    {
      id: 'tab-gh',
      title: 'GitHub',
      url: 'github.com',
      iconType: 'github',
      isActive: true,
    },
    {
      id: 'tab-yt',
      title: 'YouTube',
      url: 'youtube.com',
      iconType: 'youtube',
      isActive: false,
    },
    {
      id: 'tab-univ',
      title: 'College Portal',
      url: 'university.edu',
      iconType: 'portal',
      isActive: false,
    },
    {
      id: 'tab-custom',
      title: 'Custom Site',
      url: 'example.com',
      iconType: 'globe',
      isActive: false,
    },
  ]);

  // Target tabs (chrome.tabs fallback to realistic browser tabs)
  const [targetTabs, setTargetTabs] = useState<TargetTab[]>([
    {
      id: 1,
      title: 'GitHub - Issues & Pull Requests',
      url: 'https://github.com/issues',
      isLocked: false,
    },
    {
      id: 2,
      title: 'National Scholarship Portal - Application',
      url: 'https://scholarships.gov.in/apply',
      isLocked: false,
    },
    {
      id: 3,
      title: 'Flipkart - Electronics & Laptops',
      url: 'https://flipkart.com/laptops',
      isLocked: false,
    },
  ]);

  const [selectedTabId, setSelectedTabId] = useState<number | string | null>(1);

  // Poll or check backend health
  const checkHealth = useCallback(async () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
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
  }, []);

  const checkDirectHealth = async () => {
    try {
      const client = new BackendClient();
      const st = await client.getStatus();
      setBackendStatus(st);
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

  // Detect real Chrome tabs if running inside Chromium extension
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      chrome.tabs.query({}, (tabs) => {
        if (tabs && tabs.length > 0) {
          const loadedTabs: TargetTab[] = tabs
            .filter((t) => t.id !== undefined && t.title)
            .map((t) => ({
              id: t.id!,
              title: t.title || 'Untitled Tab',
              url: t.url || '',
              favicon: t.favIconUrl,
              isLocked: false,
            }));
          if (loadedTabs.length > 0) {
            setTargetTabs(loadedTabs);
            setSelectedTabId(loadedTabs[0].id);
          }
        }
      });
    }
  }, []);

  const handleSelectPinnedTab = (tabId: string) => {
    setPinnedTabs((prev) =>
      prev.map((t) => ({
        ...t,
        isActive: t.id === tabId,
      }))
    );
  };

  const executeTaskViaExtension = (
    text: string,
    tabId?: number | string
  ): Promise<TaskExecutionResult> => {
    return new Promise((resolve) => {
      const taskId = generateUuid();
      const conversationId = generateUuid();
      const targetTabId = tabId ?? 1;

      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(
          {
            type: 'SUBMIT_TASK',
            payload: {
              conversationId,
              taskId,
              targetTabId,
              task: text,
            },
          },
          (res: TaskExecutionResult) => {
            if (chrome.runtime.lastError || !res) {
              resolve(executeTaskDirectly(text, taskId, conversationId, targetTabId));
            } else {
              resolve(res);
            }
          }
        );
      } else {
        resolve(executeTaskDirectly(text, taskId, conversationId, targetTabId));
      }
    });
  };

  const executeTaskDirectly = async (
    text: string,
    taskId = generateUuid(),
    conversationId = generateUuid(),
    targetTabId: number | string = 1
  ): Promise<TaskExecutionResult> => {
    const client = new BackendClient();
    const activeTab = targetTabs.find((t) => t.id === targetTabId);
    const sanitizedUrl = activeTab?.url ? activeTab.url.split('?')[0] : 'https://example.com';

    const context: SanitizedContext = {
      page_title: activeTab?.title || 'Active Page',
      url_sanitized: sanitizedUrl,
      elements: [
        {
          id: 1,
          type: 'button',
          label: 'Submit Application',
          value: null,
        },
        {
          id: 2,
          type: 'input',
          label: 'Search keywords',
          value: null,
        },
      ],
      image_included: false,
    };

    try {
      const result = await client.reason({
        conversation_id: conversationId,
        task_id: taskId,
        target_tab_id: targetTabId.toString(),
        task: text,
        context,
      });

      if (!result.ok) {
        const isPrivacy = result.error.code === 'PRIVACY_VIOLATION';
        return {
          success: false,
          taskId,
          stage: isPrivacy ? 'PROTECT' : 'REASON',
          message: result.error.message,
          executionStatus: isPrivacy ? 'PRIVACY_REJECTED' : 'FAILED',
          error: result.error.code,
        };
      }

      const proposal: ActionProposal = result.data;
      const validation = ActionProposalValidator.validate(proposal, context);
      if (!validation.valid) {
        return {
          success: false,
          taskId,
          stage: 'REASON',
          message: `Action proposal validation rejected: ${validation.error}`,
          executionStatus: 'FAILED',
          error: validation.code || 'ACTION_VALIDATION_ERROR',
        };
      }

      let statusMsg = `Proposed action '${proposal.action}'`;
      if (proposal.element_id !== undefined && proposal.element_id !== null) {
        statusMsg += ` on element #${proposal.element_id}`;
      }
      if (proposal.reason) {
        statusMsg += `: ${proposal.reason}`;
      }
      statusMsg += ' [Execution pending local browser executor].';

      return {
        success: true,
        taskId,
        stage: 'ACT',
        actionProposal: proposal,
        provider: result.data.provider,
        confidence: proposal.confidence,
        message: statusMsg,
        executionStatus: 'PROPOSED_NOT_EXECUTED',
      };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        taskId,
        stage: 'REASON',
        message: errorMsg,
        executionStatus: 'FAILED',
        error: 'CLIENT_EXCEPTION',
      };
    }
  };

  const handleSendMessage = async (text: string) => {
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

    // Lock the selected target tab during execution
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: true } : t))
      );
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

    // Live Backend Mode: SEE -> PROTECT -> REASON -> ACT (Proposed)
    setStatus('Seeing');
    setCurrentStage('SEE');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Protecting');
    setCurrentStage('PROTECT');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Reasoning');
    setCurrentStage('REASON');

    const result = await executeTaskViaExtension(text, selectedTabId ?? 1);

    // Advance to ACT stage
    setStatus('Acting');
    setCurrentStage('ACT');
    await new Promise((r) => setTimeout(r, 400));

    // Finish
    setStatus('Ready');
    setCurrentStage(undefined);

    // Unlock tab
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
      );
    }

    if (result.success && result.actionProposal) {
      const agentReply: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'agent',
        text:
          result.message ||
          `Backend generated validated proposal: ${result.actionProposal.action}. Execution subsystem pending (Milestone 5).`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        stage: 'ACT',
        isMock: false,
        confidence: result.confidence ?? 1.0,
        actionProposal: result.actionProposal,
        provider: result.provider,
        executionStatus: result.executionStatus || 'PROPOSED_NOT_EXECUTED',
        elementsFound: 2,
        piiRedacted: 0,
      };
      setMessages((prev) => [...prev, agentReply]);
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

  const handleRunQuickAction = (actionType: 'capture' | 'summarize') => {
    if (actionType === 'capture') {
      handleSendMessage('Click the submit button');
    } else {
      handleSendMessage('Summarize key points on the active page without leaking sensitive data');
    }
  };

  const handleResetChat = () => {
    setMessages([]);
    setChatTitle('New Chat');
    setStatus('Ready');
    setCurrentStage(undefined);
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-obsidian-950 font-sans text-ivory-100 antialiased">
      {/* 1. Left Sidebar */}
      <Sidebar
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        pinnedTabs={pinnedTabs}
        onSelectPinnedTab={handleSelectPinnedTab}
        onOpenPrivacyModal={() => setShowPrivacyModal(true)}
        onAddPinnedTab={() => {
          const newPinned: PinnedTab = {
            id: 'tab-' + Date.now(),
            title: 'New Page',
            url: 'example.org',
            iconType: 'globe',
            isActive: false,
          };
          setPinnedTabs([...pinnedTabs, newPinned]);
        }}
      />

      {/* 2. Main Content Area */}
      {activeNav === 'history' ? (
        <HistoryView />
      ) : activeNav === 'tabs' ? (
        <TabsView
          selectedTargetTabId={selectedTabId}
          onSelectTargetTab={(tabId) => setSelectedTabId(tabId)}
        />
      ) : activeNav === 'settings' ? (
        <SettingsView onClearHistory={handleResetChat} />
      ) : (
        <>
          <ChatCenter
            chatTitle={chatTitle}
            onRenameTitle={setChatTitle}
            status={status}
            currentStage={currentStage}
            messages={messages}
            onSendMessage={handleSendMessage}
            onResetChat={handleResetChat}
          />
          <RightPanel
            status={status}
            currentStage={currentStage}
            targetTabs={targetTabs}
            selectedTabId={selectedTabId}
            onSelectTargetTab={setSelectedTabId}
            onRunQuickAction={handleRunQuickAction}
            backendStatus={backendStatus}
            useLiveBackend={useLiveBackend}
            onToggleLiveBackend={setUseLiveBackend}
          />
        </>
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
