import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ArrowUp,
  AudioLines,
  Camera,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Circle,
  Globe,
  ListChecks,
  Loader2,
  Menu,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  AlertTriangle,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  ActiveLlmInfo,
  ActionProposal,
  AgentPipelineStage,
  AgentStatus,
  BackendStatus,
  ChatMessage,
  OrchestratorSession,
  ReasoningVisibility,
  ResponseStyleOption,
  TargetTab,
  TaskSubmissionOptions,
} from '@/shared/types';

interface ChatCenterProps {
  chatTitle: string;
  onRenameTitle: (newTitle: string) => void;
  status: AgentStatus;
  currentStage?: AgentPipelineStage;
  messages: ChatMessage[];
  onSendMessage: (text: string, options?: TaskSubmissionOptions) => void | Promise<void>;
  onResetChat: () => void;
  onSwitchToVoice: () => void;
  onOpenLeftDrawer: () => void;
  onOpenInspector: () => void;
  onOpenPrivacyModal?: () => void;
  onOpenTabs?: () => void;
  activeLlm?: ActiveLlmInfo;
  backendStatus?: BackendStatus;
  targetTabs?: TargetTab[];
  selectedTabId?: number | string | null;
  selectedContextTabIds?: Array<number | string>;
  autoAttachActiveTab?: boolean;
  responseStyle?: ResponseStyleOption;
  onClearContextTabs?: () => void;
  onConfirmAction?: (messageId: string, proposal: ActionProposal) => void;
  onCancelAction?: (messageId: string, proposal: ActionProposal) => void;
  onRetryAction?: (messageId: string, proposal: ActionProposal) => void;
  onCapturePage?: () => void;
  activeSession?: OrchestratorSession | null;
  extensionTabsAvailable: boolean;
  onPauseOrchestration?: (taskId: string) => void;
  onResumeOrchestration?: (taskId: string, userConfirmed?: boolean) => void;
  onCancelOrchestration?: (taskId: string) => void;
  reasoningVisibility?: ReasoningVisibility;
  isBusy?: boolean;
}

const SUGGESTION_PILLS = [
  {
    label: 'Summarize this page',
    prompt: 'Summarize the core content on this page while keeping personal data private',
  },
  {
    label: 'Analyze key controls',
    prompt: 'Analyze this page for key elements, privacy risks, and interactive controls',
  },
  {
    label: 'Check page privacy',
    prompt: 'Review this page for sensitive data fields and local privacy risks',
  },
  {
    label: 'Find key information',
    prompt: 'Find key information, links, and documents on this target tab',
  },
];

function extractDomain(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
}

export const ChatCenter: React.FC<ChatCenterProps> = ({
  status,
  messages,
  onSendMessage,
  onResetChat,
  onSwitchToVoice,
  onOpenLeftDrawer,
  onOpenInspector,
  onOpenPrivacyModal,
  activeLlm,
  backendStatus,
  targetTabs = [],
  selectedTabId,
  selectedContextTabIds = [],
  autoAttachActiveTab = true,
  onClearContextTabs,
  onConfirmAction,
  onCancelAction,
  onRetryAction,
  onCapturePage,
  activeSession,
  extensionTabsAvailable,
  onPauseOrchestration,
  onResumeOrchestration,
  onCancelOrchestration,
  reasoningVisibility = 'collapsed',
  isBusy = false,
}) => {
  const [inputText, setInputText] = useState('');
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [planExpanded, setPlanExpanded] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const selectedTab = useMemo(
    () => targetTabs.find((t) => t.id === selectedTabId),
    [targetTabs, selectedTabId]
  );
  const isTabContextAttached =
    selectedTab !== undefined &&
    (autoAttachActiveTab || selectedContextTabIds.includes(selectedTab.id));
  const tabDomain = selectedTab ? extractDomain(selectedTab.url) : '';

  const modelBadgeText = useMemo(() => {
    if (!backendStatus?.available) return 'Local · Offline';
    if (activeLlm?.connected && activeLlm.model) {
      return `${activeLlm.provider === 'ollama' ? 'Local' : activeLlm.provider} · ${activeLlm.model}`;
    }
    return `Local · ${backendStatus.provider || 'rule'}`;
  }, [activeLlm, backendStatus]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim() || isBusy) return;
    onSendMessage(inputText);
    setInputText('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const toggleSteps = (id: string) => {
    setExpandedSteps((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? (reasoningVisibility === 'expanded')),
    }));
  };

  return (
    <main className="chat-center flex-1 h-full min-w-0 flex flex-col justify-between bg-[#08090d] relative overflow-hidden">
      {/* Minimal Top Header (Max 3 Focal Elements) */}
      <header className="chat-header h-14 px-4 sm:px-6 flex items-center justify-between gap-2 shrink-0 bg-[#0d0f15] border-b border-white/[0.08] z-10">
        {/* Left: Drawer Menu + Unified Model/Privacy Pill */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenLeftDrawer}
            aria-label="Open navigation drawer"
            title="Open navigation"
            className="min-h-10 min-w-10 px-2 flex items-center justify-center gap-2 rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors shrink-0"
          >
            <Menu className="w-5 h-5" />
            <span className="hidden sm:inline text-xs font-medium">Menu</span>
          </button>

          <button
            type="button"
            onClick={onOpenInspector}
            title="Inspect model, backend & privacy"
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs text-ivory-200 transition-colors min-w-0"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate font-mono text-[11px]">{modelBadgeText}</span>
          </button>
        </div>

        {/* Right: Active Tab Pill + Reset / Inspector Trigger */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenInspector}
            title={
              isTabContextAttached
                ? selectedTab
                  ? selectedTab.title
                  : 'Select target tab'
                : 'Auto-attach active tab is off'
            }
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs text-ivory-200 transition-colors max-w-[190px]"
          >
            <Globe className="w-3.5 h-3.5 text-gold-light shrink-0" />
            <span className="truncate">
              {isTabContextAttached ? selectedTab?.title || tabDomain : 'No tab attached'}
            </span>
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={onResetChat}
              title="Start a new chat"
              aria-label="Start a new chat"
              className="min-h-10 min-w-10 flex items-center justify-center rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenInspector}
            aria-label="Open agent inspector"
            title="Agent inspector"
            className="min-h-10 min-w-10 flex items-center justify-center rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <div className="chat-content flex-1 overflow-y-auto px-4 sm:px-6 flex flex-col">
        {!extensionTabsAvailable && (
          <div
            role="status"
            className="max-w-3xl mx-auto w-full mb-3 mt-2 flex items-start gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2.5 text-xs text-ivory-200"
          >
            <Globe className="mt-0.5 h-4 w-4 shrink-0 text-gold-light" />
            <p className="leading-relaxed">
              <span className="font-medium text-ivory-100">Preview mode.</span>{' '}
              Browser tabs and screenshot capture are available in the VisionAgent Chrome
              extension.
            </p>
          </div>
        )}
        {activeSession && (
          <div className="max-w-3xl mx-auto w-full mb-4 mt-2 rounded-2xl p-3.5 bg-[#11141d] border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPlanExpanded((v) => !v)}
                className="flex items-center gap-2 min-w-0 text-left"
              >
                <ListChecks className="w-4 h-4 text-gold-light shrink-0" />
                <span className="text-xs font-medium text-ivory-100 truncate">
                  {activeSession.goal}
                </span>
                {planExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-ivory-muted shrink-0" />
                )}
              </button>

              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold shrink-0 ${
                  activeSession.status === 'COMPLETED'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : activeSession.status === 'AWAITING_CONFIRMATION'
                      ? 'bg-amber-500/20 text-amber-300'
                      : activeSession.status === 'FAILED' || activeSession.status === 'CANCELLED'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-white/10 text-gold-light animate-pulse'
                }`}
              >
                {activeSession.status}
              </span>
            </div>

            {planExpanded && (
              <>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {activeSession.plan.subgoals.map((sub) => (
                    <div
                      key={sub.id}
                      className={`flex items-start gap-2 text-xs px-2 py-1 rounded-lg ${
                        sub.id === activeSession.plan.currentSubgoalId
                          ? 'bg-white/[0.05] text-ivory-100'
                          : 'text-ivory-muted/80'
                      }`}
                    >
                      {sub.status === 'completed' ? (
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : sub.status === 'failed' || sub.status === 'blocked' ? (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      ) : sub.status === 'in_progress' ? (
                        <Loader2 className="w-3.5 h-3.5 text-gold-light animate-spin shrink-0 mt-0.5" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-ivory-muted/40 shrink-0 mt-0.5" />
                      )}
                      <span className="leading-snug flex-1">{sub.description}</span>
                    </div>
                  ))}
                </div>

                {activeSession.status === 'AWAITING_CONFIRMATION' &&
                  activeSession.pendingConsequentialAction && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs text-amber-300 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Consequential action &apos;
                          {activeSession.pendingConsequentialAction.proposal.action}&apos; requires
                          confirmation.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onResumeOrchestration?.(activeSession.taskId, true)}
                          className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5"
                        >
                          <Play className="w-3 h-3 fill-current" /> Confirm &amp; Proceed
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelOrchestration?.(activeSession.taskId)}
                          className="py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-xs font-medium flex items-center justify-center gap-1.5"
                        >
                          <XCircle className="w-3 h-3" /> Cancel
                        </button>
                      </div>
                    </div>
                  )}

                {activeSession.status !== 'COMPLETED' &&
                  activeSession.status !== 'FAILED' &&
                  activeSession.status !== 'CANCELLED' &&
                  activeSession.status !== 'AWAITING_CONFIRMATION' && (
                    <div className="flex items-center gap-2 pt-1">
                      {activeSession.status === 'PAUSED' ? (
                        <button
                          type="button"
                          onClick={() => onResumeOrchestration?.(activeSession.taskId, false)}
                          className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5"
                        >
                          <Play className="w-3 h-3 fill-current" /> Resume
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPauseOrchestration?.(activeSession.taskId)}
                          className="flex-1 py-1.5 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-ivory-200 text-xs font-medium flex items-center justify-center gap-1.5"
                        >
                          <Pause className="w-3 h-3" /> Pause
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onCancelOrchestration?.(activeSession.taskId)}
                        className="py-1.5 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-3 h-3" /> Cancel
                      </button>
                    </div>
                  )}
              </>
            )}
          </div>
        )}

        {messages.length === 0 && !activeSession ? (
          /* Streamlined Empty State Hero */
          <div className="welcome-state my-auto flex flex-col items-center justify-center max-w-2xl mx-auto w-full text-center py-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gold/15 border border-gold/25">
              <Sparkles className="h-6 w-6 text-gold-light" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-ivory-100 font-sans">
              {!isTabContextAttached
                ? 'How can I help today?'
                : selectedTab?.title
                  ? `How can I help with ${tabDomain || 'this tab'}?`
                  : 'How can I help with this tab?'}
            </h1>
            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 hover:bg-emerald-500/15 px-3 py-1 text-xs text-emerald-300 transition-colors"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>On-device privacy guardrails active</span>
            </button>
          </div>
        ) : (
          /* Single-Column Active Chat Conversation */
          <div className="max-w-3xl mx-auto w-full space-y-6 py-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.sender === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                {msg.sender === 'user' ? (
                  <div className="max-w-[82%] rounded-3xl px-4 py-2.5 bg-[#1e2330] text-sm leading-relaxed text-ivory-100">
                    {msg.text}
                  </div>
                ) : (
                  <div className="w-full space-y-2.5 text-sm text-ivory-200">
                    {/* Collapsible Inline Reasoning & Pipeline Accordion */}
                    {(reasoningVisibility !== 'hidden' ||
                      msg.error ||
                      msg.executionStatus === 'FAILED' ||
                      msg.executionStatus === 'VERIFICATION_FAILED') &&
                      (msg.stage || msg.actionProposal || msg.isMock) && (() => {
                        const providerName = msg.provider?.trim();
                        const providerSuffix =
                          msg.stage && providerName && providerName.toLowerCase() !== 'unknown'
                            ? ` (${providerName})`
                            : '';

                        if (
                          msg.error ||
                          msg.executionStatus === 'FAILED' ||
                          msg.executionStatus === 'VERIFICATION_FAILED'
                        ) {
                          return (
                            <div
                              role="status"
                              className="inline-flex items-center gap-2 rounded-full border border-rose-300/30 bg-rose-500/10 px-3 py-1 text-xs font-medium text-rose-200"
                            >
                              <XCircle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {msg.stage ? `${msg.stage} failed` : 'Task failed'}
                              </span>
                            </div>
                          );
                        }

                        const isStepExpanded =
                          expandedSteps[msg.id] ?? (reasoningVisibility === 'expanded');
                        return (
                      <div className="inline-block max-w-full">
                        <button
                          type="button"
                          onClick={() => toggleSteps(msg.id)}
                          className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.06] hover:bg-white/[0.1] px-3 py-1 text-xs text-ivory-200 hover:text-ivory-100 transition-colors"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-gold-light shrink-0" />
                          <span>
                            {msg.isMock
                              ? 'Simulated · See · Protect · Reason · Act · Verify'
                              : `See · Protect · Reason · Act · Verify${providerSuffix}`}
                          </span>
                          {isStepExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          )}
                        </button>

                        {isStepExpanded && (
                          <div className="mt-2 rounded-2xl bg-[#11141d] border border-white/[0.06] p-3.5 text-xs space-y-2">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-ivory-muted">
                              <span className="text-emerald-400">PII leaks: 0</span>
                              <span>•</span>
                              <span>Elements: {msg.elementsFound ?? 0}</span>
                              {msg.screenshotAttached && (
                                <>
                                  <span>•</span>
                                  <span className="text-gold-light">Screenshot attached</span>
                                </>
                              )}
                              {msg.confidence !== undefined && (
                                <>
                                  <span>•</span>
                                  <span>Confidence: {(msg.confidence * 100).toFixed(0)}%</span>
                                </>
                              )}
                            </div>

                            {msg.actionProposal && (
                              <div className="pt-2 border-t border-white/[0.06] font-mono text-[11px] space-y-1 text-ivory-200">
                                <div className="flex items-center gap-1.5 text-gold-light">
                                  <Zap className="w-3.5 h-3.5" />
                                  <span>
                                    Action: {msg.actionProposal.action}
                                    {msg.actionProposal.element_id !== undefined &&
                                      msg.actionProposal.element_id !== null &&
                                      ` (#${msg.actionProposal.element_id})`}
                                  </span>
                                </div>
                                {msg.actionProposal.reason && (
                                  <p className="text-ivory-muted italic">
                                    &ldquo;{msg.actionProposal.reason}&rdquo;
                                  </p>
                                )}
                              </div>
                            )}

                            {msg.verificationExplanation && (
                              <div className="pt-2 border-t border-white/[0.06] text-xs text-emerald-300">
                                {msg.verificationExplanation}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                        );
                      })()}

                    {/* Assistant Prose Response */}
                    <div
                      role={
                        msg.error ||
                        msg.executionStatus === 'FAILED' ||
                        msg.executionStatus === 'VERIFICATION_FAILED'
                          ? 'alert'
                          : undefined
                      }
                      className={`max-w-full whitespace-pre-line leading-7 ${
                        msg.error ||
                        msg.executionStatus === 'FAILED' ||
                        msg.executionStatus === 'VERIFICATION_FAILED'
                          ? 'inline-block rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-red-200'
                          : 'text-ivory-100'
                      }`}
                    >
                      {msg.text}
                    </div>

                    {/* Actionable Banners (only rendered when confirmation, progress, or retry is needed) */}
                    {msg.actionProposal && msg.executionStatus === 'AWAITING_CONFIRMATION' && (
                      <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2 max-w-md">
                        <div className="flex items-center gap-1.5 text-xs text-amber-300 font-medium">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>
                            Consequential action &apos;{msg.actionProposal.action}&apos; requires
                            confirmation.
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onConfirmAction?.(msg.id, msg.actionProposal!)}
                            className="flex-1 py-1.5 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Play className="w-3 h-3 fill-current" /> Confirm &amp; Execute
                          </button>
                          <button
                            type="button"
                            onClick={() => onCancelAction?.(msg.id, msg.actionProposal!)}
                            className="py-1.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {msg.executionStatus === 'VERIFICATION_FAILED' && msg.actionProposal && (
                      <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2 max-w-md text-xs">
                        <div className="flex items-start gap-2 text-rose-300">
                          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            {msg.verificationExplanation ||
                              'Expected page changes were not observed.'}
                          </span>
                        </div>
                        {onRetryAction && (
                          <button
                            type="button"
                            onClick={() => onRetryAction(msg.id, msg.actionProposal!)}
                            className="py-1.5 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-medium inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Retry with Fresh Snapshot
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {isBusy && (
              <div className="flex items-center gap-2 text-xs text-ivory-muted">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-gold-light" />
                <span>{status}...</span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Floating Gemini-Style Composer */}
      <div className="chat-composer max-w-3xl mx-auto w-full px-4 sm:px-6 pb-5 pt-2 shrink-0">
        {/* Single Row of Lightweight Suggestion Pills (Empty State Only) */}
        {messages.length === 0 && !activeSession && (
          <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
            {SUGGESTION_PILLS.map((pill) => (
              <button
                key={pill.label}
                type="button"
                disabled={isBusy}
                onClick={() => onSendMessage(pill.prompt)}
                className="rounded-full bg-white/[0.04] hover:bg-white/[0.09] px-3.5 py-1.5 text-xs text-ivory-muted hover:text-ivory-100 transition-colors disabled:opacity-50"
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-3xl bg-[#11141d] p-3 border border-white/[0.08] focus-within:border-gold/40 transition-colors"
        >
          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              selectedContextTabIds.length > 1
                ? `Ask VisionAgent across ${selectedContextTabIds.length} selected tabs...`
                : isTabContextAttached
                  ? `Ask VisionAgent about ${tabDomain || 'this tab'}...`
                  : 'Ask VisionAgent...'
            }
            aria-label="Ask VisionAgent"
            disabled={isBusy}
            className="max-h-36 w-full resize-none bg-transparent border-none outline-none px-2 py-1 text-sm text-ivory-100 placeholder:text-ivory-muted/70 font-sans"
          />

          <div className="mt-2 flex items-center justify-between pt-1">
            {/* Left Inside Box: Capture Screen + Attached Target Tab Chip */}
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                title="Capture the current page"
                aria-label="Capture the current page"
                onClick={onCapturePage}
                disabled={isBusy || !extensionTabsAvailable || !selectedTab}
                className="min-h-9 min-w-9 flex items-center justify-center rounded-full text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors shrink-0 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Camera className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onOpenInspector}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] px-2.5 py-1 text-[11px] text-ivory-muted hover:text-ivory-100 transition-colors truncate max-w-[180px]"
              >
                <Globe className="w-3 h-3 text-gold-light shrink-0" />
                <span className="truncate">
                  {isTabContextAttached ? tabDomain : 'No tab attached'}
                </span>
              </button>

              {selectedContextTabIds.length > 1 && (
                <div className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 border border-blue-500/30 px-2.5 py-1 text-[11px] text-blue-300 shrink-0">
                  <span className="font-medium">
                    {selectedContextTabIds.length} tabs selected
                  </span>
                  {onClearContextTabs && (
                    <button
                      type="button"
                      onClick={onClearContextTabs}
                      aria-label="Clear selected tabs"
                      title="Clear selected tabs"
                      className="hover:text-white transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Right Inside Box: Live Voice Mode + Send */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onSwitchToVoice}
                title="Talk Live (Voice Mode)"
                aria-label="Switch to Voice Mode"
                className="min-h-9 inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] px-3 text-xs font-medium text-ivory-100 transition-colors"
              >
                <AudioLines className="w-4 h-4 text-gold-light" />
                <span>Live</span>
              </button>

              <button
                type="submit"
                disabled={isBusy || !inputText.trim()}
                aria-label="Send message"
                title="Send message"
                className="min-h-9 min-w-9 rounded-full flex items-center justify-center bg-[#f4efe6] text-black hover:bg-white transition-colors shrink-0 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </form>
      </div>
    </main>
  );
};
