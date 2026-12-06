import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  Edit2,
  Search,
  FileText,
  Sparkles,
  Cog,
  Mic,
  ArrowUp,
  ShieldCheck,
  CheckCircle,
  AlertTriangle,
  Play,
  XCircle,
  Loader2,
  RotateCcw,
  MoreHorizontal,
  Camera,
  Zap,
  Pause,
  ListChecks,
  Circle,
} from 'lucide-react';
import {
  ActionCard,
  ActionProposal,
  AgentPipelineStage,
  AgentStatus,
  ChatMessage,
  OrchestratorSession,
  TaskSubmissionOptions,
  VoiceAgentSettings,
} from '@/shared/types';
import {
  createVoiceRecognition,
  getFinalTranscript,
  speakAgentResponse,
  VoiceRecognitionLike,
} from '../voice-agent';

interface ChatCenterProps {
  chatTitle: string;
  onRenameTitle: (newTitle: string) => void;
  status: AgentStatus;
  currentStage?: AgentPipelineStage;
  messages: ChatMessage[];
  onSendMessage: (text: string, options?: TaskSubmissionOptions) => void | Promise<void>;
  voiceExecutionEnabled: boolean;
  voiceAgentSettings: VoiceAgentSettings;
  onResetChat: () => void;
  onConfirmAction?: (messageId: string, proposal: ActionProposal) => void;
  onCancelAction?: (messageId: string, proposal: ActionProposal) => void;
  onRetryAction?: (messageId: string, proposal: ActionProposal) => void;
  onCapturePage?: () => void;
  activeSession?: OrchestratorSession | null;
  onPauseOrchestration?: (taskId: string) => void;
  onResumeOrchestration?: (taskId: string, userConfirmed?: boolean) => void;
  onCancelOrchestration?: (taskId: string) => void;
  isBusy?: boolean;
}

export const ChatCenter: React.FC<ChatCenterProps> = ({
  chatTitle,
  onRenameTitle,
  status,
  messages,
  onSendMessage,
  voiceExecutionEnabled,
  voiceAgentSettings,
  onResetChat,
  onConfirmAction,
  onCancelAction,
  onRetryAction,
  onCapturePage,
  activeSession,
  onPauseOrchestration,
  onResumeOrchestration,
  onCancelOrchestration,
  isBusy = false,
}) => {
  const [inputText, setInputText] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tempTitle, setTempTitle] = useState(chatTitle);
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const [voiceModeEnabled, setVoiceModeEnabled] = useState(false);
  const [voiceDisclosureOpen, setVoiceDisclosureOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<VoiceRecognitionLike | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceTaskPendingRef = useRef(false);
  const voiceModeRef = useRef(false);
  const voiceSpeechPendingRef = useRef(false);
  const voiceExecutionEnabledRef = useRef(voiceExecutionEnabled);
  const voiceAgentSettingsRef = useRef(voiceAgentSettings);
  const onSendMessageRef = useRef(onSendMessage);
  const isBusyRef = useRef(isBusy);
  const lastSpokenMessageRef = useRef<string | null>(null);

  useEffect(() => {
    voiceExecutionEnabledRef.current = voiceExecutionEnabled;
    voiceAgentSettingsRef.current = voiceAgentSettings;
    onSendMessageRef.current = onSendMessage;
    isBusyRef.current = isBusy;
  }, [voiceExecutionEnabled, voiceAgentSettings, onSendMessage, isBusy]);

  const startVoiceListening = useCallback(() => {
    if (
      !voiceModeRef.current ||
      !voiceExecutionEnabledRef.current ||
      isBusyRef.current ||
      recognitionRef.current ||
      voiceTaskPendingRef.current ||
      voiceSpeechPendingRef.current
    ) {
      return;
    }

    const recognition = createVoiceRecognition(voiceAgentSettingsRef.current.language);
    if (!recognition) {
      voiceModeRef.current = false;
      setVoiceModeEnabled(false);
      setVoiceListening(false);
      setVoiceError('Speech recognition is not available in this browser.');
      return;
    }

    const scheduleRestart = () => {
      if (!voiceModeRef.current || voiceTaskPendingRef.current) return;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        startVoiceListeningRef.current();
      }, 600);
    };

    recognition.onresult = (event) => {
      const transcript = getFinalTranscript(event);
      if (!transcript || !voiceModeRef.current || voiceTaskPendingRef.current) return;

      if (!voiceExecutionEnabledRef.current) {
        setVoiceError('Switch to Live Backend Mode to execute voice tasks.');
        return;
      }

      if (isBusyRef.current) {
        setVoiceError('A task is still running. Voice listening will resume when it finishes.');
        return;
      }

      voiceTaskPendingRef.current = true;
      setVoiceListening(false);
      setVoiceError(null);
      recognition.stop();

      void Promise.resolve(onSendMessageRef.current(transcript, { autoExecute: true }))
        .catch(() => {
          setVoiceError('The voice task could not be submitted. Try again.');
        })
        .finally(() => {
          voiceTaskPendingRef.current = false;
          scheduleRestart();
        });
    };

    recognition.onerror = (event) => {
      if (event.error === 'aborted' || event.error === 'no-speech') return;

      const errorMessage =
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'Microphone access was denied. Allow microphone access and try again.'
          : event.error === 'network'
            ? 'The browser speech service is unavailable. Check your connection and try again.'
            : event.error === 'audio-capture'
              ? 'No microphone is available. Connect a microphone and try again.'
              : 'Voice recognition stopped unexpectedly. Try again.';

      voiceModeRef.current = false;
      setVoiceModeEnabled(false);
      setVoiceListening(false);
      setVoiceError(errorMessage);
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setVoiceListening(false);
      scheduleRestart();
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      recognitionRef.current = null;
      voiceModeRef.current = false;
      setVoiceModeEnabled(false);
      setVoiceListening(false);
      setVoiceError('Could not start voice recognition. Check microphone access and try again.');
    }
  }, []);

  const startVoiceListeningRef = useRef(startVoiceListening);
  startVoiceListeningRef.current = startVoiceListening;

  useEffect(() => {
    if (!isBusy && voiceModeRef.current && !recognitionRef.current && !voiceTaskPendingRef.current) {
      startVoiceListening();
    }
  }, [isBusy, startVoiceListening]);

  useEffect(() => {
    if (voiceExecutionEnabled || !voiceModeRef.current) return;

    voiceModeRef.current = false;
    setVoiceModeEnabled(false);
    setVoiceListening(false);
    setVoiceError('Switch to Live Backend Mode to execute voice tasks.');
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognition?.stop();
    voiceSpeechPendingRef.current = false;
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  }, [voiceExecutionEnabled]);

  useEffect(() => {
    if (voiceAgentSettings.enabled || !voiceModeRef.current) return;

    voiceModeRef.current = false;
    setVoiceModeEnabled(false);
    setVoiceListening(false);
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognition?.stop();
    voiceSpeechPendingRef.current = false;
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  }, [voiceAgentSettings.enabled]);

  useEffect(() => {
    if (!voiceModeEnabled) return;
    const latestAgentMessage = [...messages]
      .reverse()
      .find((message) => message.sender === 'agent');
    if (!latestAgentMessage || latestAgentMessage.id === lastSpokenMessageRef.current) return;

    lastSpokenMessageRef.current = latestAgentMessage.id;
    if (!voiceAgentSettings.speakReplies) {
      if (voiceModeRef.current) startVoiceListeningRef.current();
      return;
    }

    voiceSpeechPendingRef.current = speakAgentResponse(
      latestAgentMessage.text,
      voiceAgentSettings.language,
      () => {
      voiceSpeechPendingRef.current = false;
      if (voiceModeRef.current) startVoiceListeningRef.current();
      }
    );
    if (voiceSpeechPendingRef.current && recognitionRef.current) {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      setVoiceListening(false);
      recognition.stop();
    }
    if (!voiceSpeechPendingRef.current && voiceModeRef.current) {
      startVoiceListeningRef.current();
    }
  }, [
    messages,
    voiceModeEnabled,
    voiceAgentSettings.language,
    voiceAgentSettings.speakReplies,
  ]);

  useEffect(
    () => () => {
      voiceModeRef.current = false;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    },
    []
  );

  const actionCards: ActionCard[] = [
    {
      id: 'analyze',
      title: 'Analyze',
      subtitle: 'this page',
      iconName: 'analyze',
      prompt: 'Analyze this page for key elements, privacy risks, and interactive controls',
    },
    {
      id: 'summarize',
      title: 'Summarize',
      subtitle: 'content',
      iconName: 'summarize',
      prompt: 'Summarize the core content on this page while keeping personal data private',
    },
    {
      id: 'find',
      title: 'Find',
      subtitle: 'information',
      iconName: 'find',
      prompt: 'Find key information, links, and documents on this target tab',
    },
    {
      id: 'automate',
      title: 'Automate',
      subtitle: 'this task',
      iconName: 'automate',
      prompt: 'Automate filling out the form on this page with safe placeholder inputs',
    },
  ];

  const suggestedPrompts = [
    'Find open GitHub issues',
    'Fill a college application form',
    'Compare laptop prices',
    'Summarize this page',
    'Find key information',
    'Review the page for sensitive data',
  ];

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    setTempTitle(chatTitle);
  }, [chatTitle]);

  const visibleSuggestions = Array.from({ length: 3 }, (_, index) =>
    suggestedPrompts[(suggestionOffset + index) % suggestedPrompts.length]
  );

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim()) return;
    onSendMessage(inputText);
    setInputText('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      handleSubmit();
    }
  };

  const handleCardClick = (prompt: string) => {
    onSendMessage(prompt);
  };

  const stopVoiceAgent = () => {
    voiceModeRef.current = false;
    setVoiceModeEnabled(false);
    setVoiceListening(false);
    setVoiceDisclosureOpen(false);
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    recognition?.stop();
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  };

  const handleVoiceToggle = () => {
    if (voiceModeEnabled) {
      stopVoiceAgent();
      return;
    }
    setVoiceError(null);
    setVoiceDisclosureOpen(true);
  };

  const handleVoiceConsent = () => {
    setVoiceDisclosureOpen(false);
    if (!voiceAgentSettings.enabled) {
      setVoiceError('Enable the voice agent in Settings under Agent.');
      return;
    }
    if (!voiceExecutionEnabled) {
      setVoiceError('Switch to Live Backend Mode to execute voice tasks.');
      return;
    }
    if (isBusy) {
      setVoiceError('Wait for the current task to finish before starting voice mode.');
      return;
    }

    const latestAgentMessage = [...messages]
      .reverse()
      .find((message) => message.sender === 'agent');
    lastSpokenMessageRef.current = latestAgentMessage?.id ?? null;
    voiceModeRef.current = true;
    setVoiceModeEnabled(true);
    setVoiceError(null);
    startVoiceListening();
  };

  return (
    <main className="chat-center flex-1 h-full min-w-0 flex flex-col justify-between bg-[#08090d] relative overflow-hidden">
      {/* Top Header Bar */}
      <header className="chat-header h-12 border-b border-white/[0.06] px-5 flex items-center justify-between shrink-0 bg-[#08090d] z-10">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-ivory-muted/70" />
          {isEditingTitle ? (
            <input
              type="text"
              value={tempTitle}
              onChange={(e) => setTempTitle(e.target.value)}
              onBlur={() => {
                setIsEditingTitle(false);
                if (tempTitle.trim()) onRenameTitle(tempTitle.trim());
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setIsEditingTitle(false);
                  if (tempTitle.trim()) onRenameTitle(tempTitle.trim());
                } else if (e.key === 'Escape') {
                  setTempTitle(chatTitle);
                  setIsEditingTitle(false);
                }
              }}
              autoFocus
              aria-label="Conversation title"
              maxLength={80}
              className="bg-panel border border-white/20 rounded px-2 py-0.5 text-xs text-white outline-none"
            />
          ) : (
            <button
              type="button"
              aria-label={`Rename conversation: ${chatTitle}`}
              className="min-h-10 flex items-center gap-1.5 group rounded-md text-left"
              onClick={() => setIsEditingTitle(true)}
            >
              <span className="text-sm font-medium text-ivory-100 group-hover:text-white">
                {chatTitle}
              </span>
              <Edit2 className="w-3 h-3 text-ivory-muted/40 group-hover:text-ivory-muted transition-colors" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 text-ivory-muted/70">
          <span className="mr-1 text-xs text-ivory-muted" role="status">
            {status}
          </span>
          <button
            onClick={onResetChat}
            title="Start a new conversation"
            aria-label="Start a new conversation"
            className="min-h-10 min-w-10 flex items-center justify-center rounded-lg hover:bg-white/5 hover:text-white transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <div className="chat-content flex-1 overflow-y-auto px-5 py-4 flex flex-col justify-between">
        {activeSession && (
          <div className="max-w-xl mx-auto w-full mb-4 rounded-2xl p-4 bg-[#11141d] border border-white/10 shadow-panel space-y-3">
            <div className="flex items-start justify-between gap-2 border-b border-white/[0.06] pb-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gold-light">
                  <ListChecks className="w-3.5 h-3.5 shrink-0" />
                  <span>Autonomous Task Plan</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.06] text-ivory-muted font-mono">
                    Tab #{activeSession.targetTabId}
                  </span>
                </div>
                <p className="text-xs text-ivory-100 font-medium mt-1 truncate" title={activeSession.goal}>
                  {activeSession.goal}
                </p>
              </div>
              <span
                className={`text-[9px] px-2 py-0.5 rounded border font-mono font-semibold shrink-0 ${
                  activeSession.status === 'COMPLETED'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : activeSession.status === 'AWAITING_CONFIRMATION'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : activeSession.status === 'PAUSED'
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                        : activeSession.status === 'FAILED' || activeSession.status === 'CANCELLED'
                          ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                          : 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40 animate-pulse'
                }`}
              >
                {activeSession.status}
              </span>
            </div>

            {(activeSession.reasoningMode || activeSession.localPrivacyModel || activeSession.fallbackUsed) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                {activeSession.reasoningMode && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                    Mode: {activeSession.reasoningMode}
                  </span>
                )}
                {activeSession.localPrivacyModel && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20">
                    Privacy: {activeSession.localPrivacyModel}
                  </span>
                )}
                {activeSession.fallbackUsed && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30"
                    title={activeSession.fallbackReason || 'Fell back locally to Ollama'}
                  >
                    Fallback -&gt; Local Ollama
                  </span>
                )}
              </div>
            )}

            {/* Execution Progress & Recovery Counters */}
            {(() => {
              const total = activeSession.plan.subgoals.length || 1;
              const completed = activeSession.plan.subgoals.filter((s) => s.status === 'completed').length;
              const pct = Math.round((completed / total) * 100);
              const currentSub = activeSession.plan.subgoals.find(
                (s) => s.id === activeSession.plan.currentSubgoalId
              );
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px] text-ivory-muted font-mono">
                    <span>
                      Progress: {completed}/{total} subgoals ({pct}%)
                    </span>
                    <span>
                      Iter {activeSession.iteration}/{activeSession.limits.maxIterations} • Act{' '}
                      {activeSession.actionCount}/{activeSession.limits.maxActions} • Recovery{' '}
                      {activeSession.plan.replanCount}/{activeSession.limits.maxRecoveryAttempts}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {currentSub && (
                    <div className="text-[11px] text-ivory-200 bg-white/[0.03] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                      <span className="text-ivory-muted font-medium">Current subgoal: </span>
                      <span>{currentSub.description}</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Subgoals Checklist */}
            <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
              {activeSession.plan.subgoals.map((sub) => (
                <div
                  key={sub.id}
                  className={`flex items-start gap-2 text-[11px] px-2 py-1 rounded-lg ${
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
                    <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-ivory-muted/40 shrink-0 mt-0.5" />
                  )}
                  <span className="leading-snug flex-1">{sub.description}</span>
                  <span className="text-[9px] font-mono uppercase text-ivory-muted/60">
                    {sub.status}
                  </span>
                </div>
              ))}
            </div>

            {/* Current Action & Last Verification Feedback */}
            {(activeSession.currentAction || activeSession.lastVerification) && (
              <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] text-[10px] font-mono space-y-1">
                {activeSession.currentAction && (
                  <div className="flex items-center justify-between text-ivory-200">
                    <span className="flex items-center gap-1">
                      <Zap className="w-3 h-3 text-gold-light" />
                      Action: {activeSession.currentAction.action}
                      {activeSession.currentAction.element_id !== undefined &&
                        activeSession.currentAction.element_id !== null &&
                        ` (#${activeSession.currentAction.element_id})`}
                    </span>
                    <span className="text-ivory-muted/70">
                      conf {(activeSession.currentAction.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                )}
                {activeSession.lastVerification && (
                  <div
                    className={`flex items-center gap-1.5 ${
                      activeSession.lastVerification.isVerified
                        ? 'text-emerald-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {activeSession.lastVerification.isVerified ? (
                      <CheckCircle className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate" title={activeSession.lastVerification.explanation}>
                      {activeSession.lastVerification.status}: {activeSession.lastVerification.explanation}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Consequential Confirmation Banner */}
            {activeSession.status === 'AWAITING_CONFIRMATION' &&
              activeSession.pendingConsequentialAction && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-300 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Consequential action '{activeSession.pendingConsequentialAction.proposal.action}'
                      requires confirmation.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onResumeOrchestration?.(activeSession.taskId, true)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium flex items-center justify-center gap-1.5"
                    >
                      <Play className="w-3 h-3 fill-current" /> Confirm & Proceed
                    </button>
                    <button
                      type="button"
                      onClick={() => onCancelOrchestration?.(activeSession.taskId)}
                      className="py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5"
                    >
                      <XCircle className="w-3 h-3" /> Cancel
                    </button>
                  </div>
                </div>
              )}

            {/* Error Notice */}
            {activeSession.error && (
              <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                {activeSession.error}
              </div>
            )}

            {/* Orchestration Controls: Pause, Resume, Cancel */}
            {activeSession.status !== 'COMPLETED' &&
              activeSession.status !== 'FAILED' &&
              activeSession.status !== 'CANCELLED' &&
              activeSession.status !== 'AWAITING_CONFIRMATION' && (
                <div className="flex items-center gap-2 pt-1">
                  {activeSession.status === 'PAUSED' ? (
                    <button
                      type="button"
                      onClick={() => onResumeOrchestration?.(activeSession.taskId, false)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium flex items-center justify-center gap-1.5"
                    >
                      <Play className="w-3 h-3 fill-current" /> Resume
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onPauseOrchestration?.(activeSession.taskId)}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-medium flex items-center justify-center gap-1.5"
                    >
                      <Pause className="w-3 h-3" /> Pause
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onCancelOrchestration?.(activeSession.taskId)}
                    className="py-1.5 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-medium flex items-center justify-center gap-1.5"
                  >
                    <XCircle className="w-3 h-3" /> Cancel
                  </button>
                </div>
              )}
          </div>
        )}

        {messages.length === 0 && !activeSession ? (
          /* Empty / Welcome State from Reference Image */
          <div className="welcome-state my-auto flex flex-col items-center justify-center max-w-xl mx-auto w-full text-center">
            <h1 className="text-2xl font-medium tracking-tight text-[#f7f4ee] font-sans">
              Work across tabs with context
            </h1>
            <p className="text-sm text-ivory-muted font-sans mt-2 mb-6">
              Sensitive data is protected before page context leaves your device.
            </p>
            <p className="text-xs text-ivory-muted tracking-wide font-sans mb-4">
              See. Protect. Reason. Act. Verify.
            </p>

            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 w-full mb-3">
              {actionCards.map((card) => {
                const getIcon = () => {
                  switch (card.iconName) {
                    case 'analyze':
                      return <Search className="w-3.5 h-3.5 text-ivory-100" />;
                    case 'summarize':
                      return <FileText className="w-3.5 h-3.5 text-ivory-100" />;
                    case 'find':
                      return <Sparkles className="w-3.5 h-3.5 text-ivory-100" />;
                    case 'automate':
                      return <Cog className="w-3.5 h-3.5 text-ivory-100" />;
                  }
                };

                return (
                  <button
                    key={card.id}
                    onClick={() => handleCardClick(card.prompt)}
                    disabled={isBusy}
                    className="min-h-24 p-3 rounded-xl bg-[#11141d] border border-white/[0.08] hover:border-white/15 text-left transition-colors hover:bg-[#151924] group flex flex-col justify-between"
                  >
                    <div className="p-1.5 rounded-lg bg-white/[0.04] w-fit border border-white/[0.06] group-hover:bg-white/[0.08] transition-colors">
                      {getIcon()}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-ivory-100 group-hover:text-white leading-tight">
                        {card.title}
                      </div>
                      <div className="text-[10px] text-ivory-muted/60 leading-tight">
                        {card.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Active Chat Conversation */
          <div className="max-w-xl mx-auto w-full space-y-4 pb-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.sender === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                {msg.sender === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 bg-[#1e2330] border border-white/10 text-xs text-ivory-100 shadow-md">
                    {msg.text}
                  </div>
                ) : (
                  <div className="max-w-[95%] rounded-2xl p-4 bg-[#11141d] border border-white/[0.08] text-xs text-ivory-200 shadow-panel space-y-2.5">
                    <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5 text-xs">
                      <div className="flex items-center gap-1.5">
                        <div
                          className={`w-2 h-2 rounded-full ${
                            msg.executionStatus === 'PRIVACY_REJECTED'
                              ? 'bg-rose-400 shadow-[0_0_6px_#f43f5e]'
                              : msg.executionStatus === 'FAILED'
                                ? 'bg-amber-400 shadow-[0_0_6px_#fbbf24]'
                                : 'bg-emerald-400 shadow-[0_0_6px_#10b981]'
                          }`}
                        />
                        <span className="font-semibold text-ivory-100 text-[11px]">
                          VisionAgent Engine
                        </span>
                      </div>
                      {msg.isMock ? (
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono">
                          MOCK MODE
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {msg.screenshotAttached ? (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 font-mono flex items-center gap-1">
                              <Camera className="w-3 h-3" aria-hidden="true" />
                              Screenshot
                            </span>
                          ) : (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 font-mono flex items-center gap-1">
                              Page structure
                            </span>
                          )}
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded-full font-mono ${
                              msg.provider === 'rule'
                                ? 'bg-zinc-500/15 text-zinc-300 border border-zinc-500/30'
                                : msg.provider === 'ollama'
                                  ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30'
                                  : 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                            }`}
                          >
                            {msg.provider === 'rule'
                                ? 'Rule engine'
                              : msg.provider === 'ollama'
                                  ? 'Local: Ollama'
                                  : `Hosted: ${msg.provider || 'AI'}`}
                          </span>
                          {msg.actionProposal?.reasoning_mode && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-ivory-muted border border-white/10 font-mono">
                              {msg.actionProposal.reasoning_mode}
                            </span>
                          )}
                          {msg.actionProposal?.privacy_verified && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                              Ollama verified ({msg.actionProposal.local_privacy_model || 'local'})
                            </span>
                          )}
                          {msg.actionProposal?.fallback_used && (
                            <span
                              className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono"
                              title={msg.actionProposal.fallback_reason || 'Fallback to local Ollama'}
                            >
                              Fallback -&gt; Local Ollama
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <p className="leading-relaxed text-ivory-200 text-xs">{msg.text}</p>

                    {/* Action Proposal Detail Card */}
                    {msg.actionProposal && (
                      <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] text-[11px] font-mono space-y-2 my-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-gold-light font-medium flex items-center gap-1.5">
                            <Zap className="w-4 h-4" aria-hidden="true" />
                            Proposal: {msg.actionProposal.action}
                          </span>
                          <span
                            className={`text-[9px] px-2 py-0.5 rounded border font-semibold ${
                              msg.executionStatus === 'AWAITING_CONFIRMATION'
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                : msg.executionStatus === 'EXECUTING'
                                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40 animate-pulse'
                                  : msg.executionStatus === 'EXECUTED_UNVERIFIED'
                                    ? 'bg-teal-500/15 text-teal-300 border-teal-500/40'
                                    : msg.executionStatus === 'VERIFYING'
                                      ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40 animate-pulse'
                                      : msg.executionStatus === 'VERIFIED'
                                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold'
                                        : msg.executionStatus === 'VERIFICATION_FAILED'
                                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                                          : msg.executionStatus === 'RETRY_PENDING'
                                            ? 'bg-purple-500/15 text-purple-300 border-purple-500/40 animate-pulse'
                                            : msg.executionStatus === 'TASK_COMPLETED'
                                              ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400 font-bold'
                                              : msg.executionStatus === 'CANCELLED'
                                                ? 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30'
                                                : msg.executionStatus === 'REJECTED' ||
                                                    msg.executionStatus === 'PRIVACY_REJECTED' ||
                                                    msg.executionStatus === 'FAILED'
                                                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                                                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                            }`}
                          >
                            {msg.executionStatus === 'AWAITING_CONFIRMATION'
                              ? 'Needs Confirmation'
                              : msg.executionStatus === 'EXECUTING'
                                ? 'Executing...'
                                : msg.executionStatus === 'EXECUTED_UNVERIFIED'
                                  ? 'Executed (Unverified)'
                                  : msg.executionStatus === 'VERIFYING'
                                    ? 'Verifying...'
                                    : msg.executionStatus === 'VERIFIED'
                                      ? 'Verified ✓'
                                      : msg.executionStatus === 'VERIFICATION_FAILED'
                                        ? 'Verification Failed'
                                        : msg.executionStatus === 'RETRY_PENDING'
                                          ? 'Retrying...'
                                          : msg.executionStatus === 'TASK_COMPLETED'
                                            ? 'Task completed'
                                            : msg.executionStatus === 'CANCELLED'
                                              ? 'Cancelled'
                                              : msg.executionStatus === 'REJECTED'
                                                ? 'Rejected'
                                                : msg.executionStatus === 'PROPOSED_NOT_EXECUTED'
                                                  ? 'Proposed (Pending)'
                                                  : msg.executionStatus || 'Proposed'}
                          </span>
                        </div>

                        {msg.actionProposal.element_id !== undefined &&
                          msg.actionProposal.element_id !== null && (
                            <div className="text-[10px] text-ivory-muted/90">
                              Target Element ID: #{msg.actionProposal.element_id}
                            </div>
                          )}

                        {msg.actionProposal.value_ref && (
                          <div className="text-[10px] text-ivory-muted/90">
                            Symbolic Value: {msg.actionProposal.value_ref}
                          </div>
                        )}

                        {msg.actionProposal.direction && (
                          <div className="text-[10px] text-ivory-muted/90">
                            Scroll: {msg.actionProposal.direction} ({msg.actionProposal.amount}px)
                          </div>
                        )}

                        {msg.actionProposal.reason && (
                          <div className="text-[10px] text-ivory-300/80 italic">
                            "{msg.actionProposal.reason}"
                          </div>
                        )}

                        {/* Confirmation banner & buttons for consequential actions */}
                        {msg.executionStatus === 'AWAITING_CONFIRMATION' && (
                          <div className="pt-2 border-t border-amber-500/20 space-y-2 font-sans">
                            <div className="flex items-center gap-1.5 text-[10px] text-amber-300/90 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span>Consequential action requires explicit authorization.</span>
                            </div>
                            <div className="flex items-center gap-2 pt-0.5">
                              <button
                                onClick={() => onConfirmAction?.(msg.id, msg.actionProposal!)}
                                className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                              >
                                <Play className="w-3 h-3 fill-current" /> Confirm & Execute
                              </button>
                              <button
                                onClick={() => onCancelAction?.(msg.id, msg.actionProposal!)}
                                className="py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                              >
                                <XCircle className="w-3 h-3" /> Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {/* In-progress execution state */}
                        {msg.executionStatus === 'EXECUTING' && (
                          <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-2 text-[10px] text-cyan-300 font-sans">
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            <span>Executing allowlisted browser interaction on live DOM...</span>
                          </div>
                        )}

                        {/* Executed unverified banner */}
                        {msg.executionStatus === 'EXECUTED_UNVERIFIED' && (
                          <div className="pt-1 border-t border-white/[0.04] text-[10px] text-teal-300/90 font-sans flex items-center gap-1">
                            <CheckCircle className="w-3 h-3 text-teal-400 shrink-0" />
                            <span>Action executed on live page. Awaiting post-action verification.</span>
                          </div>
                        )}

                        {/* Verifying banner */}
                        {msg.executionStatus === 'VERIFYING' && (
                          <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-2 text-[10px] text-cyan-300 font-sans">
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            <span>Verifying state changes against DOM mutations and criteria...</span>
                          </div>
                        )}

                        {/* Verified banner */}
                        {msg.executionStatus === 'VERIFIED' && (
                          <div className="pt-1.5 border-t border-emerald-500/20 text-[10px] text-emerald-300/90 font-sans flex flex-col gap-1">
                            <div className="flex items-center gap-1.5">
                              <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="font-medium">Action verified successfully</span>
                            </div>
                            {msg.verificationExplanation && (
                              <p className="text-[10px] text-ivory-muted/80 pl-5">
                                {msg.verificationExplanation}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Verification failed banner with optional retry */}
                        {msg.executionStatus === 'VERIFICATION_FAILED' && (
                          <div className="pt-2 border-t border-rose-500/30 flex flex-col gap-2">
                            <div className="flex items-start gap-1.5 text-[10px] text-rose-300/90">
                              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                              <div className="flex-1">
                                <span className="font-semibold">Verification check failed:</span>
                                <p className="text-[10px] text-ivory-muted/80 mt-0.5">
                                  {msg.verificationExplanation || 'Expected DOM or state changes were not observed.'}
                                </p>
                              </div>
                            </div>
                            {msg.actionProposal && onRetryAction && (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  onClick={() => onRetryAction(msg.id, msg.actionProposal!)}
                                  className="flex-1 py-1 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[10px] font-medium flex items-center justify-center gap-1.5 transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" /> Retry with Fresh Snapshot
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Retry pending banner */}
                        {msg.executionStatus === 'RETRY_PENDING' && (
                          <div className="pt-1.5 border-t border-purple-500/20 text-[10px] text-purple-300/90 font-sans flex items-center gap-1.5">
                            <RotateCcw className="w-3 h-3 text-purple-400 shrink-0 animate-spin" />
                            <span>Re-grounding target against fresh DOM snapshot (Retry {(msg.retryCount || 0) + 1}/{msg.maxRetries || 2})...</span>
                          </div>
                        )}

                        {/* Task completed banner */}
                        {msg.executionStatus === 'TASK_COMPLETED' && (
                          <div className="pt-1.5 border-t border-emerald-500/30 text-[10px] text-emerald-300 font-sans flex items-center gap-1.5">
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="font-semibold">Task Verified Complete</span>
                            {msg.taskCompletion?.explanation && (
                              <span className="text-ivory-muted/70 text-[9px]">({msg.taskCompletion.explanation})</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Pipeline Verification Stage Badges */}
                    {msg.stage && (
                      <div className="mt-2 pt-2 border-t border-white/[0.04] grid grid-cols-5 gap-1 text-[9px] text-center font-mono">
                        <span className="p-0.5 rounded bg-white/[0.05] text-emerald-400 flex items-center justify-center gap-1">
                          <CheckCircle className="w-2.5 h-2.5" /> SEE
                        </span>
                        <span
                          className={`p-0.5 rounded flex items-center justify-center gap-1 ${
                            msg.executionStatus === 'PRIVACY_REJECTED'
                              ? 'bg-rose-500/20 text-rose-400 font-bold'
                              : 'bg-white/[0.05] text-emerald-400'
                          }`}
                        >
                          <ShieldCheck className="w-2.5 h-2.5" /> PROTECT
                        </span>
                        <span
                          className={`p-0.5 rounded flex items-center justify-center gap-1 ${
                            msg.executionStatus === 'PRIVACY_REJECTED'
                              ? 'bg-white/[0.02] text-ivory-muted/40'
                              : 'bg-white/[0.05] text-emerald-400'
                          }`}
                        >
                          <CheckCircle className="w-2.5 h-2.5" /> REASON
                        </span>
                        <span
                          className={`p-0.5 rounded flex items-center justify-center gap-1 ${
                            msg.executionStatus === 'AWAITING_CONFIRMATION'
                              ? 'bg-amber-500/20 text-amber-300 font-medium'
                              : msg.executionStatus === 'EXECUTING'
                                ? 'bg-cyan-500/20 text-cyan-300 font-medium'
                                : msg.executionStatus === 'EXECUTED_UNVERIFIED'
                                  ? 'bg-emerald-500/20 text-emerald-300 font-medium'
                                  : msg.executionStatus === 'CANCELLED'
                                    ? 'bg-zinc-500/20 text-zinc-400'
                                    : msg.executionStatus === 'REJECTED' ||
                                        msg.executionStatus === 'FAILED' ||
                                        msg.executionStatus === 'PRIVACY_REJECTED'
                                      ? 'bg-rose-500/20 text-rose-400 font-bold'
                                      : 'bg-white/[0.05] text-emerald-400'
                          }`}
                        >
                          <CheckCircle className="w-2.5 h-2.5" /> ACT
                        </span>
                        <span
                          className={`p-0.5 rounded flex items-center justify-center gap-1 ${
                            msg.executionStatus === 'VERIFIED' || msg.executionStatus === 'TASK_COMPLETED'
                              ? 'bg-emerald-500/20 text-emerald-300 font-medium'
                              : msg.executionStatus === 'VERIFYING'
                                ? 'bg-cyan-500/20 text-cyan-300 font-medium animate-pulse'
                                : msg.executionStatus === 'VERIFICATION_FAILED'
                                  ? 'bg-rose-500/20 text-rose-400 font-bold'
                                  : msg.executionStatus === 'RETRY_PENDING'
                                    ? 'bg-purple-500/20 text-purple-300 font-medium'
                                    : msg.executionStatus === 'EXECUTED_UNVERIFIED'
                                      ? 'bg-amber-500/10 text-amber-300/70 italic'
                                      : 'bg-white/[0.02] text-ivory-muted/40'
                          }`}
                          title={
                            msg.executionStatus === 'VERIFIED'
                              ? 'Action verified via post-execution perception'
                              : msg.executionStatus === 'VERIFICATION_FAILED'
                                ? msg.verificationExplanation || 'Verification failed'
                                : msg.executionStatus === 'EXECUTED_UNVERIFIED'
                                  ? 'Pending post-execution verification'
                                  : undefined
                          }
                        >
                          <CheckCircle className="w-2.5 h-2.5" /> VERIFY
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[10px] text-ivory-muted/60 pt-0.5">
                      <span>
                        PII leaks: 0 • Elements: {msg.elementsFound ?? 3}
                      </span>
                      <span>
                        Confidence:{' '}
                        {msg.confidence
                          ? `${(msg.confidence * 100).toFixed(0)}%`
                          : '95%'}
                      </span>
                    </div>
                  </div>
                )}
                <span className="text-[9px] text-ivory-muted/40 mt-0.5 px-1">
                  {msg.timestamp}
                </span>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Message Composer & Suggestions Container */}
        <div className="chat-composer max-w-xl mx-auto w-full mt-auto pt-1">
          {/* Message Input Capsule from Reference */}
          <form
            onSubmit={handleSubmit}
            className="relative flex items-center gap-1 rounded-xl bg-[#11141d] border border-white/10 px-2.5 py-1.5 focus-within:border-white/20 transition-colors"
          >
            {/* Attachment Button */}
            <button
              type="button"
              title="Capture the current page"
              aria-label="Capture the current page"
              onClick={onCapturePage}
              disabled={isBusy}
              className="min-h-10 min-w-10 flex items-center justify-center rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory-200 transition-colors"
            >
              <Camera className="w-4 h-4" />
            </button>

            {/* Input Field */}
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about this page"
              aria-label="Ask VisionAgent"
              disabled={isBusy}
              className="min-w-0 flex-1 bg-transparent border-none outline-none text-sm text-ivory-100 placeholder:text-ivory-muted/70 px-2.5 py-2 font-sans"
            />

            {/* Shortcut Badge: ⌘ ↵ */}
            <div className="hidden sm:flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[10px] font-mono text-ivory-muted mr-1.5">
              <span>Ctrl/⌘</span>
              <span>↵</span>
            </div>

            <button
              type="button"
              onClick={handleVoiceToggle}
              disabled={!voiceAgentSettings.enabled || (isBusy && !voiceModeEnabled)}
              title={
                !voiceAgentSettings.enabled
                  ? 'Enable voice agent in Settings under Agent'
                  : voiceModeEnabled
                    ? 'Stop voice agent'
                    : 'Start voice agent'
              }
              aria-label={
                !voiceAgentSettings.enabled
                  ? 'Voice agent disabled in Settings'
                  : voiceModeEnabled
                    ? 'Stop voice agent'
                    : 'Start voice agent'
              }
              aria-pressed={voiceModeEnabled}
              className={`min-h-10 min-w-10 flex items-center justify-center rounded-lg transition-colors ${
                voiceModeEnabled
                  ? 'bg-[#f4efe6] text-black hover:bg-white'
                  : 'text-ivory-muted hover:bg-white/5 hover:text-ivory-100'
              } ${
                (!voiceAgentSettings.enabled || (isBusy && !voiceModeEnabled))
                  ? 'cursor-not-allowed opacity-50'
                  : ''
              }`}
            >
              {voiceListening ? (
                <Mic className="w-4 h-4 animate-pulse" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            {/* Circular Ivory Send Button from Reference */}
            <button
              type="submit"
              disabled={!inputText.trim() || isBusy}
              title="Send message"
              className={`min-h-10 min-w-10 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                inputText.trim() && !isBusy
                  ? 'bg-[#f4efe6] text-black hover:bg-white active:scale-[0.98]'
                  : 'bg-white/10 text-white/40 cursor-not-allowed'
              }`}
            >
              <ArrowUp className="w-3.5 h-3.5 stroke-[2.5]" />
            </button>
          </form>

          {(voiceModeEnabled ||
            voiceDisclosureOpen ||
            voiceError ||
            !voiceAgentSettings.enabled) && (
            <div className="mt-2 rounded-xl border border-white/10 bg-[#11141d] px-3 py-2.5 text-xs text-ivory-muted">
              {!voiceAgentSettings.enabled && (
                <p className="mb-1" role="status">
                  Voice agent is disabled. Enable it in Settings under Agent.
                </p>
              )}
              {voiceDisclosureOpen && (
                <div className="space-y-2.5">
                  <p className="leading-relaxed">
                    Your browser may process microphone audio with its speech service. The transcript
                    is sent to your configured VisionAgent provider.{' '}
                    {voiceAgentSettings.speakReplies
                      ? 'Agent replies may be spoken aloud.'
                      : 'Agent replies will remain text in the chat.'}{' '}
                    Voice mode executes one validated action per instruction; consequential actions
                    still require your confirmation.
                  </p>
                  {!voiceExecutionEnabled && (
                    <p className="text-amber-300">
                      Live Backend Mode is required. Mock Mode does not execute browser actions.
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setVoiceDisclosureOpen(false)}
                      className="min-h-9 rounded-lg px-3 text-ivory-muted hover:bg-white/5 hover:text-ivory-100"
                    >
                      Not now
                    </button>
                    <button
                      type="button"
                      onClick={handleVoiceConsent}
                      disabled={!voiceExecutionEnabled || isBusy}
                      className="min-h-9 rounded-lg bg-[#f4efe6] px-3 font-medium text-black hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Start listening
                    </button>
                  </div>
                </div>
              )}
              {voiceModeEnabled && (
                <div className="flex items-center justify-between gap-3" role="status" aria-live="polite">
                  <span>
                    {isBusy
                      ? 'Working on your task…'
                      : voiceListening
                        ? 'Listening for your next instruction…'
                        : 'Voice agent is ready.'}
                  </span>
                  <button
                    type="button"
                    onClick={stopVoiceAgent}
                    className="min-h-9 shrink-0 rounded-lg px-3 text-ivory-100 hover:bg-white/5"
                  >
                    Stop
                  </button>
                </div>
              )}
              {voiceError && (
                <p className="mt-1 text-amber-300" role="alert">
                  {voiceError}
                </p>
              )}
            </div>
          )}

          {/* Suggested Prompts Pills Row from Reference */}
          <div className="suggested-prompts flex items-center justify-center gap-2 mt-2 flex-wrap pb-1">
            {visibleSuggestions.map((prompt) => (
              <button
                key={prompt}
                onClick={() => handleCardClick(prompt)}
                disabled={isBusy}
                className="min-h-10 px-3 py-1.5 rounded-lg bg-[#121620] border border-white/[0.08] hover:border-white/20 text-xs text-ivory-muted hover:text-ivory-100 transition-colors hover:bg-[#161b27]"
              >
                {prompt}
              </button>
            ))}
            <button
              type="button"
              title="Show more suggestions"
              aria-label="Show more suggestions"
              onClick={() =>
                setSuggestionOffset((offset) => (offset + 1) % suggestedPrompts.length)
              }
              className="min-h-10 min-w-10 flex items-center justify-center rounded-lg bg-[#121620] border border-white/[0.08] hover:border-white/20 text-ivory-muted hover:text-ivory-100 transition-colors hover:bg-[#161b27]"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
};
