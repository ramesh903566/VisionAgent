import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  AudioLines,
  Globe,
  Loader2,
  Menu,
  MessageSquare,
  Mic,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {
  ActionProposal,
  ActiveLlmInfo,
  AgentStatus,
  AgentVoiceOption,
  BackendStatus,
  ChatMessage,
  OrchestratorSession,
  SettingsCategory,
  TargetTab,
  TaskSubmissionOptions,
  VoiceAgentSettings,
  VoicePrivacyConfig,
} from '@/shared/types';
import {
  createVoiceRecognition,
  getVoiceTranscript,
  speakAgentResponse,
  VoiceRecognitionLike,
} from '../voice-agent';

export type AuraOrbState = 'idle' | 'listening' | 'thinking' | 'executing' | 'speaking';

interface VoiceAgentViewProps {
  onSwitchToChat: () => void;
  onOpenLeftDrawer: () => void;
  onOpenInspector: () => void;
  status: AgentStatus;
  messages: ChatMessage[];
  onSendMessage: (text: string, options?: TaskSubmissionOptions) => void | Promise<void>;
  voiceExecutionEnabled: boolean;
  voiceAgentSettings: VoiceAgentSettings;
  agentVoice?: AgentVoiceOption;
  autoStartListening?: boolean;
  onVoiceAgentSettingsChange?: (next: VoiceAgentSettings) => void;
  activeLlm: ActiveLlmInfo;
  backendStatus: BackendStatus;
  targetTabs: TargetTab[];
  selectedTabId: number | string | null;
  onOpenSettings?: (category?: SettingsCategory) => void;
  activeSession?: OrchestratorSession | null;
  onConfirmAction?: (messageId: string, proposal: ActionProposal) => void;
  onCancelAction?: (messageId: string, proposal: ActionProposal) => void;
  onResumeOrchestration?: (taskId: string, userConfirmed?: boolean) => void;
  onCancelOrchestration?: (taskId: string) => void;
  voiceLiveInterruptions?: boolean;
  voicePrivacy?: VoicePrivacyConfig;
  isBusy?: boolean;
}

interface OrbParticle {
  x: number;
  y: number;
  vy: number;
  size: number;
  alpha: number;
  hue: string;
}

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Claude',
  ollama: 'Local',
  rule: 'Rule Engine',
  offline: 'Offline',
};

const STATE_LABELS: Record<AuraOrbState, string> = {
  idle: 'Standing By',
  listening: 'Listening',
  thinking: 'Reasoning on Tab',
  executing: 'Acting on Tab',
  speaking: 'Speaking',
};

function drawSquircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export const VoiceAgentView: React.FC<VoiceAgentViewProps> = ({
  onSwitchToChat,
  onOpenLeftDrawer,
  onOpenInspector,
  status,
  messages,
  onSendMessage,
  voiceExecutionEnabled,
  voiceAgentSettings,
  agentVoice = 'Nova',
  autoStartListening = false,
  onVoiceAgentSettingsChange,
  activeLlm,
  backendStatus,
  targetTabs,
  selectedTabId,
  onOpenSettings,
  activeSession,
  onConfirmAction,
  onCancelAction,
  onResumeOrchestration,
  onCancelOrchestration,
  voiceLiveInterruptions = true,
  voicePrivacy = { listeningMode: 'push_to_talk', localSpeechToText: true },
  isBusy = false,
}) => {
  const [commandInput, setCommandInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speechMuted, setSpeechMuted] = useState(!voiceAgentSettings.speakReplies);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<VoiceRecognitionLike | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micDataArrayRef = useRef<Uint8Array | null>(null);
  const bargeInStreamRef = useRef<MediaStream | null>(null);
  const bargeInCtxRef = useRef<AudioContext | null>(null);
  const bargeInTimerRef = useRef<number | null>(null);
  const speakingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSpokenMessageIdRef = useRef<string | null>(null);
  const voiceTaskPendingRef = useRef(false);
  const voiceSessionEngagedRef = useRef(false);
  const hasAutoStartedListeningRef = useRef(false);

  useEffect(() => {
    setSpeechMuted(!voiceAgentSettings.speakReplies);
  }, [voiceAgentSettings.speakReplies]);

  useEffect(() => {
    const latestAgent = [...messages].reverse().find((m) => m.sender === 'agent');
    if (latestAgent && lastSpokenMessageIdRef.current === null) {
      lastSpokenMessageIdRef.current = latestAgent.id;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopMicStreams = useCallback(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.stop();
      } catch {
        // ignore stop errors
      }
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      analyserRef.current = null;
      micDataArrayRef.current = null;
      try {
        void ctx.close();
      } catch {
        // ignore close errors
      }
    }
    setIsListening(false);
  }, []);

  const stopBargeInMonitor = useCallback(() => {
    if (bargeInTimerRef.current !== null) {
      cancelAnimationFrame(bargeInTimerRef.current);
      bargeInTimerRef.current = null;
    }
    if (bargeInStreamRef.current) {
      bargeInStreamRef.current.getTracks().forEach((t) => t.stop());
      bargeInStreamRef.current = null;
    }
    if (bargeInCtxRef.current) {
      const ctx = bargeInCtxRef.current;
      bargeInCtxRef.current = null;
      try {
        void ctx.close();
      } catch {
        // ignore close errors
      }
    }
  }, []);

  const clearSpeechTimers = useCallback(() => {
    if (speakingTimerRef.current) {
      clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopMicStreams();
      stopBargeInMonitor();
      clearSpeechTimers();
    };
  }, [stopMicStreams, stopBargeInMonitor, clearSpeechTimers]);

  const latestUserMessage = useMemo(
    () => [...messages].reverse().find((m) => m.sender === 'user'),
    [messages]
  );
  const latestAgentMessage = useMemo(
    () => [...messages].reverse().find((m) => m.sender === 'agent'),
    [messages]
  );

  const pendingSessionConfirmation =
    activeSession?.status === 'AWAITING_CONFIRMATION' && activeSession.pendingConsequentialAction
      ? activeSession
      : null;

  const pendingMessageConfirmation =
    !pendingSessionConfirmation &&
    latestAgentMessage?.executionStatus === 'AWAITING_CONFIRMATION' &&
    latestAgentMessage.actionProposal
      ? latestAgentMessage
      : null;

  const needsConfirmation = Boolean(pendingSessionConfirmation || pendingMessageConfirmation);
  const needsUserInput =
    !needsConfirmation &&
    (latestAgentMessage?.actionProposal?.action === 'ask_user' || status === 'Paused');

  const effectiveOrbState: AuraOrbState = useMemo(() => {
    if (isListening) return 'listening';
    if (needsConfirmation || needsUserInput) return isSpeaking ? 'speaking' : 'idle';
    if (status === 'Seeing' || status === 'Protecting' || status === 'Reasoning') {
      return 'thinking';
    }
    if (status === 'Acting' || status === 'Verifying') {
      return 'executing';
    }
    if (isSpeaking) return 'speaking';
    return 'idle';
  }, [isListening, needsConfirmation, needsUserInput, status, isSpeaking]);

  // Automatic stop when task needs user input or confirmation
  useEffect(() => {
    if (!needsConfirmation && !needsUserInput) return;

    stopBargeInMonitor();
    stopMicStreams();
    voiceSessionEngagedRef.current = false;

    if (needsUserInput) {
      inputRef.current?.focus();
    }
  }, [needsConfirmation, needsUserInput, stopBargeInMonitor, stopMicStreams]);

  // Automatic stop when task finishes (returns to Ready without needing input)
  const prevBusyRef = useRef(isBusy);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = isBusy;
    if (wasBusy && !isBusy && !needsConfirmation && !needsUserInput) {
      stopMicStreams();
      if (!isSpeaking) {
        stopBargeInMonitor();
        voiceSessionEngagedRef.current = false;
      }
    }
  }, [isBusy, isSpeaking, needsConfirmation, needsUserInput, stopMicStreams, stopBargeInMonitor]);

  // Speak latest agent reply using configured LLM response
  useEffect(() => {
    if (!latestAgentMessage || latestAgentMessage.id === lastSpokenMessageIdRef.current) return;

    lastSpokenMessageIdRef.current = latestAgentMessage.id;
    if (speakingTimerRef.current) {
      clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }

    setIsSpeaking(true);
    const shouldSpeak = !speechMuted && voiceAgentSettings.speakReplies;
    const spoken = shouldSpeak
      ? speakAgentResponse(latestAgentMessage.text, voiceAgentSettings.language, {
          voice: agentVoice,
          onEnd: () => {
            setIsSpeaking(false);
            stopBargeInMonitor();
            voiceSessionEngagedRef.current = false;
          },
        })
      : false;

    if (!spoken) {
      speakingTimerRef.current = setTimeout(() => {
        speakingTimerRef.current = null;
        setIsSpeaking(false);
        stopBargeInMonitor();
        voiceSessionEngagedRef.current = false;
      }, 3600);
    }
  }, [
    latestAgentMessage,
    speechMuted,
    voiceAgentSettings.speakReplies,
    voiceAgentSettings.language,
    agentVoice,
    stopBargeInMonitor,
  ]);

  const hasConnectedLlmBrain =
    voiceExecutionEnabled && backendStatus.available && activeLlm.connected;

  const submitVoiceOrTextTask = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      clearSpeechTimers();
      stopBargeInMonitor();
      setVoiceError(null);

      if (
        activeSession &&
        activeSession.status !== 'COMPLETED' &&
        activeSession.status !== 'FAILED' &&
        activeSession.status !== 'CANCELLED' &&
        activeSession.status !== 'AWAITING_CONFIRMATION'
      ) {
        onCancelOrchestration?.(activeSession.taskId);
      }

      const normalized = trimmed.toLowerCase();
      if (pendingSessionConfirmation) {
        if (/^(confirm|yes|proceed|approve|execute|ok|okay)\b/.test(normalized)) {
          setLiveTranscript(trimmed);
          onResumeOrchestration?.(pendingSessionConfirmation.taskId, true);
          return;
        }
        if (/^(cancel|no|stop|abort|reject)\b/.test(normalized)) {
          setLiveTranscript(trimmed);
          onCancelOrchestration?.(pendingSessionConfirmation.taskId);
          return;
        }
      } else if (pendingMessageConfirmation && pendingMessageConfirmation.actionProposal) {
        if (/^(confirm|yes|proceed|approve|execute|ok|okay)\b/.test(normalized)) {
          setLiveTranscript(trimmed);
          onConfirmAction?.(
            pendingMessageConfirmation.id,
            pendingMessageConfirmation.actionProposal
          );
          return;
        }
        if (/^(cancel|no|stop|abort|reject)\b/.test(normalized)) {
          setLiveTranscript(trimmed);
          onCancelAction?.(
            pendingMessageConfirmation.id,
            pendingMessageConfirmation.actionProposal
          );
          return;
        }
      }

      if (!voiceExecutionEnabled) {
        setVoiceError('Switch to Live Backend Mode so your connected LLM can act.');
        return;
      }

      if (!backendStatus.available || !activeLlm.connected) {
        setVoiceError('Connect and select an LLM in Settings to power the Voice Agent brain.');
        return;
      }

      setLiveTranscript(trimmed);

      try {
        await Promise.resolve(
          onSendMessage(trimmed, {
            autoExecute: true,
            force: true,
          })
        );
      } catch {
        setVoiceError('The voice task could not be submitted. Try again.');
      }
    },
    [
      clearSpeechTimers,
      stopBargeInMonitor,
      activeSession,
      onCancelOrchestration,
      pendingSessionConfirmation,
      onResumeOrchestration,
      pendingMessageConfirmation,
      onConfirmAction,
      onCancelAction,
      voiceExecutionEnabled,
      backendStatus.available,
      activeLlm.connected,
      onSendMessage,
    ]
  );

  const startLiveMic = useCallback(async () => {
    setVoiceError(null);
    stopBargeInMonitor();
    clearSpeechTimers();

    if (!voiceAgentSettings.enabled) {
      setVoiceError('Voice agent is disabled in Settings → Agent.');
      return;
    }

    if (!voiceExecutionEnabled || !backendStatus.available || !activeLlm.connected) {
      setVoiceError(
        !voiceExecutionEnabled
          ? 'Switch to Live Backend Mode so your connected LLM can act.'
          : 'Connect and select an LLM in Settings to power the Voice Agent brain.'
      );
      return;
    }

    if (
      activeSession &&
      activeSession.status !== 'COMPLETED' &&
      activeSession.status !== 'FAILED' &&
      activeSession.status !== 'CANCELLED' &&
      activeSession.status !== 'AWAITING_CONFIRMATION'
    ) {
      onCancelOrchestration?.(activeSession.taskId);
    }

    const recognition = createVoiceRecognition(voiceAgentSettings.language, {
      interimResults: true,
      continuous: voicePrivacy.listeningMode === 'continuous',
    });
    if (!recognition) {
      setVoiceError('Speech recognition is not supported in this browser. Type a command below.');
      return;
    }

    voiceSessionEngagedRef.current = true;
    setIsListening(true);
    setLiveTranscript('');

    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        micStreamRef.current = stream;
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          const audioCtx = new AudioContextCtor();
          audioCtxRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyserRef.current = analyser;
          micDataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);
        }
      }
    } catch {
      // Graceful fallback when mic amplitude stream is unavailable
    }

    recognition.onresult = (event) => {
      const { transcript, isFinal } = getVoiceTranscript(event);
      if (transcript) {
        setLiveTranscript(transcript);
      }
      if (isFinal && transcript && !voiceTaskPendingRef.current) {
        voiceTaskPendingRef.current = true;
        stopMicStreams();
        void submitVoiceOrTextTask(transcript).finally(() => {
          voiceTaskPendingRef.current = false;
        });
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'aborted' || event.error === 'no-speech') {
        stopMicStreams();
        return;
      }

      const errorMessage =
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'Microphone access was denied. Allow microphone access and try again.'
          : event.error === 'network'
            ? 'Speech service unavailable. Check your connection or type below.'
            : event.error === 'audio-capture'
              ? 'No microphone detected. Connect a microphone or type below.'
              : 'Voice recognition stopped unexpectedly. Try again.';

      stopMicStreams();
      voiceSessionEngagedRef.current = false;
      setVoiceError(errorMessage);
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      stopMicStreams();
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      stopMicStreams();
      voiceSessionEngagedRef.current = false;
      setVoiceError('Could not start voice recognition. Check microphone access and try again.');
    }
  }, [
    stopBargeInMonitor,
    clearSpeechTimers,
    voiceAgentSettings.enabled,
    voiceAgentSettings.language,
    voiceExecutionEnabled,
    backendStatus.available,
    activeLlm.connected,
    activeSession,
    onCancelOrchestration,
    stopMicStreams,
    submitVoiceOrTextTask,
    voicePrivacy.listeningMode,
  ]);

  // Push-to-Talk Space key support (hold Space outside text inputs to speak, release to stop)
  useEffect(() => {
    if (voicePrivacy.listeningMode !== 'push_to_talk' || !voiceAgentSettings.enabled) {
      return;
    }

    let holdingSpace = false;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !holdingSpace && !isEditableTarget(e.target)) {
        e.preventDefault();
        holdingSpace = true;
        if (!isListening) {
          void startLiveMic();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && holdingSpace) {
        e.preventDefault();
        holdingSpace = false;
        if (isListening) {
          stopMicStreams();
          voiceSessionEngagedRef.current = false;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    voicePrivacy.listeningMode,
    voiceAgentSettings.enabled,
    isListening,
    startLiveMic,
    stopMicStreams,
  ]);

  // Auto-start listening when Voice Live is configured as default interaction mode (disabled in Push-to-Talk)
  useEffect(() => {
    if (
      voicePrivacy.listeningMode === 'push_to_talk' ||
      !autoStartListening ||
      hasAutoStartedListeningRef.current ||
      !voiceAgentSettings.enabled ||
      !hasConnectedLlmBrain ||
      isListening ||
      isBusy
    ) {
      return;
    }
    const probe = createVoiceRecognition(voiceAgentSettings.language);
    if (!probe) {
      hasAutoStartedListeningRef.current = true;
      return;
    }
    hasAutoStartedListeningRef.current = true;
    void startLiveMic();
  }, [
    autoStartListening,
    voiceAgentSettings.enabled,
    voiceAgentSettings.language,
    hasConnectedLlmBrain,
    isListening,
    isBusy,
    startLiveMic,
  ]);

  // Automatic voice barge-in when user talks while agent is speaking or executing
  useEffect(() => {
    if (
      voicePrivacy.listeningMode !== 'continuous' ||
      !voiceLiveInterruptions ||
      !voiceSessionEngagedRef.current ||
      !voiceAgentSettings.enabled ||
      isListening ||
      (!isSpeaking && !isBusy) ||
      needsConfirmation ||
      needsUserInput
    ) {
      stopBargeInMonitor();
      return;
    }

    let cancelled = false;

    const startMonitor = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        bargeInStreamRef.current = stream;

        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextCtor) return;

        const ctx = new AudioContextCtor();
        bargeInCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        let loudFrames = 0;
        const checkVoiceEnergy = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(data as Uint8Array<ArrayBuffer>);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          if (avg > 30) {
            loudFrames += 1;
            if (loudFrames >= 5) {
              stopBargeInMonitor();
              void startLiveMic();
              return;
            }
          } else {
            loudFrames = 0;
          }
          bargeInTimerRef.current = requestAnimationFrame(checkVoiceEnergy);
        };
        bargeInTimerRef.current = requestAnimationFrame(checkVoiceEnergy);
      } catch {
        // Mic barge-in monitor unavailable; tap-to-interrupt remains available
      }
    };

    void startMonitor();
    return () => {
      cancelled = true;
      stopBargeInMonitor();
    };
  }, [
    voiceLiveInterruptions,
    voiceAgentSettings.enabled,
    isListening,
    isSpeaking,
    isBusy,
    needsConfirmation,
    needsUserInput,
    stopBargeInMonitor,
    startLiveMic,
  ]);

  const handleMicOrOrbTap = useCallback(() => {
    if (isListening) {
      stopMicStreams();
      voiceSessionEngagedRef.current = false;
      return;
    }
    if (isSpeaking || isBusy) {
      clearSpeechTimers();
      stopBargeInMonitor();
      if (
        activeSession &&
        activeSession.status !== 'COMPLETED' &&
        activeSession.status !== 'FAILED' &&
        activeSession.status !== 'CANCELLED'
      ) {
        onCancelOrchestration?.(activeSession.taskId);
      }
    }
    void startLiveMic();
  }, [
    isListening,
    isSpeaking,
    isBusy,
    stopMicStreams,
    clearSpeechTimers,
    stopBargeInMonitor,
    activeSession,
    onCancelOrchestration,
    startLiveMic,
  ]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !speechMuted;
    setSpeechMuted(nextMuted);
    if (nextMuted) {
      clearSpeechTimers();
    }
    if (onVoiceAgentSettingsChange) {
      onVoiceAgentSettingsChange({
        ...voiceAgentSettings,
        speakReplies: !nextMuted,
      });
    }
  }, [speechMuted, clearSpeechTimers, onVoiceAgentSettingsChange, voiceAgentSettings]);

  // 60fps Fluid Ambient Kinetic Orb (no static concentric wireframe rings)
  const orbStateRef = useRef<AuraOrbState>(effectiveOrbState);
  orbStateRef.current = effectiveOrbState;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const CX = W / 2;
    const CY = H / 2;
    const S = W / 448;

    let rafId = 0;
    let stateTime = 0;
    let audioLevel = 0;
    let blinkTimer = 0;
    let isBlinking = false;
    let lastState = orbStateRef.current;

    const particles: OrbParticle[] = Array.from({ length: 32 }, (_, i) => ({
      x: (Math.random() - 0.5) * 140 * S,
      y: (Math.random() - 0.5) * 70 * S,
      vy: (0.75 + Math.random() * 1.5) * S,
      size: (2.2 + Math.random() * 3.4) * S,
      alpha: Math.random(),
      hue: i % 3 === 0 ? '#f5edd8' : i % 3 === 1 ? '#d4af37' : '#38bdf8',
    }));

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderFrame = () => {
      const currentState = orbStateRef.current;
      if (currentState !== lastState) {
        lastState = currentState;
        stateTime = 0;
      }

      if (!prefersReducedMotion) {
        stateTime += 0.016;
        blinkTimer += 0.016;
        if (blinkTimer > 3.4) {
          isBlinking = true;
          if (blinkTimer > 3.56) {
            isBlinking = false;
            blinkTimer = 0;
          }
        }
      }

      let targetAudioLevel = 0.05;
      const analyser = analyserRef.current;
      const micDataArray = micDataArrayRef.current;

      if (analyser && micDataArray && currentState === 'listening') {
        analyser.getByteFrequencyData(micDataArray as Uint8Array<ArrayBuffer>);
        let sum = 0;
        for (let i = 0; i < micDataArray.length; i += 1) sum += micDataArray[i];
        targetAudioLevel = Math.min(1, sum / micDataArray.length / 90);
      } else if (currentState === 'speaking') {
        targetAudioLevel = 0.48 + 0.35 * Math.sin(stateTime * 9.5) * Math.cos(stateTime * 4.2);
      } else if (currentState === 'listening') {
        targetAudioLevel = 0.38 + 0.25 * Math.sin(stateTime * 6.0);
      } else if (currentState === 'executing') {
        targetAudioLevel = 0.28 + 0.1 * Math.sin(stateTime * 4.0);
      }
      audioLevel += (targetAudioLevel - audioLevel) * 0.18;

      ctx.clearRect(0, 0, W, H);

      // 1. Organic Soft Ambient Glow (replaces harsh wireframe rings)
      const baseR = (158 + audioLevel * 14 + Math.sin(stateTime * 2) * 4) * S;
      const outerGlow = ctx.createRadialGradient(CX, CY, baseR * 0.25, CX, CY, baseR * 1.38);
      if (currentState === 'executing') {
        outerGlow.addColorStop(0, 'rgba(16, 185, 129, 0.34)');
        outerGlow.addColorStop(0.55, 'rgba(212, 175, 55, 0.12)');
        outerGlow.addColorStop(1, 'rgba(8, 9, 13, 0)');
      } else if (currentState === 'listening') {
        outerGlow.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
        outerGlow.addColorStop(0.55, 'rgba(212, 175, 55, 0.14)');
        outerGlow.addColorStop(1, 'rgba(8, 9, 13, 0)');
      } else if (currentState === 'speaking') {
        outerGlow.addColorStop(0, 'rgba(245, 237, 216, 0.28)');
        outerGlow.addColorStop(0.5, 'rgba(16, 185, 129, 0.16)');
        outerGlow.addColorStop(1, 'rgba(8, 9, 13, 0)');
      } else {
        outerGlow.addColorStop(0, 'rgba(235, 215, 180, 0.20)');
        outerGlow.addColorStop(0.6, 'rgba(212, 175, 55, 0.06)');
        outerGlow.addColorStop(1, 'rgba(8, 9, 13, 0)');
      }
      ctx.fillStyle = outerGlow;
      ctx.beginPath();
      ctx.arc(CX, CY, baseR * 1.38, 0, Math.PI * 2);
      ctx.fill();

      // Dynamic audio-reactive ripples when listening
      if (currentState === 'listening' && !prefersReducedMotion) {
        for (let rIdx = 0; rIdx < 2; rIdx += 1) {
          const phase = (stateTime * 0.75 + rIdx * 0.5) % 1;
          const rippleR = baseR * (0.95 + phase * (0.28 + audioLevel * 0.22));
          ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - phase) * 0.32})`;
          ctx.lineWidth = 2 * S;
          ctx.beginPath();
          ctx.arc(CX, CY, rippleR, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // 2. Fluid Obsidian Glass Sphere
      const sphereGrad = ctx.createRadialGradient(CX - 36 * S, CY - 44 * S, 18 * S, CX, CY, baseR);
      sphereGrad.addColorStop(0, 'rgba(30, 27, 22, 0.88)');
      sphereGrad.addColorStop(0.68, 'rgba(13, 16, 22, 0.96)');
      sphereGrad.addColorStop(1, 'rgba(7, 8, 12, 1)');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(CX, CY, baseR, 0, Math.PI * 2);
      ctx.fill();

      // Rotating shimmer rim when thinking
      if (currentState === 'thinking' && !prefersReducedMotion) {
        ctx.save();
        ctx.translate(CX, CY);
        ctx.rotate(stateTime * 2.1);
        const arcGrad = ctx.createLinearGradient(-baseR, 0, baseR, 0);
        arcGrad.addColorStop(0, 'rgba(245, 237, 216, 0.9)');
        arcGrad.addColorStop(0.5, 'rgba(212, 175, 55, 0.5)');
        arcGrad.addColorStop(1, 'rgba(212, 175, 55, 0)');
        ctx.strokeStyle = arcGrad;
        ctx.lineWidth = 3 * S;
        ctx.beginPath();
        ctx.arc(0, 0, baseR, 0, Math.PI * 1.2);
        ctx.stroke();
        ctx.restore();
      } else {
        const rimGrad = ctx.createLinearGradient(CX - baseR, CY - baseR, CX + baseR, CY + baseR);
        if (currentState === 'executing') {
          rimGrad.addColorStop(0, 'rgba(167, 243, 208, 0.72)');
          rimGrad.addColorStop(0.5, 'rgba(16, 185, 129, 0.42)');
          rimGrad.addColorStop(1, 'rgba(245, 237, 216, 0.48)');
        } else if (currentState === 'listening') {
          rimGrad.addColorStop(0, 'rgba(245, 237, 216, 0.82)');
          rimGrad.addColorStop(0.45, 'rgba(56, 189, 248, 0.58)');
          rimGrad.addColorStop(1, 'rgba(212, 175, 55, 0.72)');
        } else {
          rimGrad.addColorStop(0, 'rgba(255, 245, 225, 0.55)');
          rimGrad.addColorStop(0.45, 'rgba(225, 190, 110, 0.28)');
          rimGrad.addColorStop(1, 'rgba(255, 245, 225, 0.42)');
        }
        ctx.strokeStyle = rimGrad;
        ctx.lineWidth = 1.8 * S;
        ctx.beginPath();
        ctx.arc(CX, CY, baseR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 3. State-specific inner visual character / fluid wave
      if (currentState === 'thinking') {
        const spacing = 38 * S;
        const activeIndex = Math.floor(stateTime * 6.5) % 9;
        for (let row = 0; row < 3; row += 1) {
          for (let col = 0; col < 3; col += 1) {
            const idx = row * 3 + col;
            const dx = CX + (col - 1) * spacing;
            const dy = CY + (row - 1) * spacing;
            const dist = (idx - activeIndex + 9) % 9;
            const alpha = dist === 0 ? 1 : dist === 1 ? 0.65 : dist === 2 ? 0.35 : 0.18;
            const r = (dist === 0 ? 9.5 : 7) * S;
            ctx.fillStyle =
              dist === 0 ? `rgba(245, 237, 216, ${alpha})` : `rgba(212, 175, 55, ${alpha})`;
            ctx.beginPath();
            ctx.arc(dx, dy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (currentState === 'speaking') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(CX, CY, baseR - 14 * S, 0, Math.PI * 2);
        ctx.clip();

        const halfSpan = 144 * S;
        for (let layer = 0; layer < 3; layer += 1) {
          ctx.beginPath();
          const amp = (22 + audioLevel * 42) * S * (1 - layer * 0.22);
          const freq = (0.032 + layer * 0.012) / S;
          const speed = stateTime * (5 + layer * 1.6);
          for (let x = CX - halfSpan; x <= CX + halfSpan; x += 4) {
            const norm = (x - (CX - halfSpan)) / (halfSpan * 2);
            const envelope = Math.sin(norm * Math.PI);
            const y = CY + Math.sin(x * freq + speed) * amp * envelope;
            if (x === CX - halfSpan) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          const waveGrad = ctx.createLinearGradient(CX - halfSpan, CY, CX + halfSpan, CY);
          waveGrad.addColorStop(0, 'rgba(245, 237, 216, 0.92)');
          waveGrad.addColorStop(0.5, 'rgba(212, 175, 55, 0.95)');
          waveGrad.addColorStop(1, 'rgba(16, 185, 129, 0.88)');
          ctx.strokeStyle = waveGrad;
          ctx.lineWidth = (4.2 - layer) * S;
          ctx.stroke();
        }
        ctx.restore();
      } else {
        const breath = Math.sin(stateTime * 2.4) * 3.5 * S;
        const sqW = (160 + audioLevel * 12) * S;
        const sqH = (124 + audioLevel * 8) * S + breath;
        const sqX = CX - sqW / 2;
        const sqY = CY - sqH / 2;

        if (currentState === 'executing') {
          const activeGrad = ctx.createLinearGradient(sqX, sqY, sqX + sqW, sqY + sqH);
          activeGrad.addColorStop(0, '#34d399');
          activeGrad.addColorStop(1, '#059669');
          ctx.fillStyle = activeGrad;
          drawSquircle(ctx, sqX, sqY, sqW, sqH, 48 * S);
          ctx.fill();
        } else {
          const faceGrad = ctx.createLinearGradient(sqX, sqY, sqX + sqW, sqY + sqH);
          faceGrad.addColorStop(0, 'rgba(245, 237, 216, 0.15)');
          faceGrad.addColorStop(0.5, 'rgba(212, 175, 55, 0.13)');
          faceGrad.addColorStop(1, 'rgba(56, 189, 248, 0.12)');
          ctx.fillStyle = faceGrad;
          drawSquircle(ctx, sqX, sqY, sqW, sqH, 48 * S);
          ctx.fill();

          ctx.strokeStyle =
            currentState === 'listening' ? '#38bdf8' : 'rgba(245, 237, 216, 0.62)';
          ctx.lineWidth = 2.2 * S;
          ctx.stroke();
        }

        if (currentState === 'listening' && !prefersReducedMotion) {
          particles.forEach((p) => {
            p.y -= p.vy * (1 + audioLevel * 1.8);
            p.alpha -= 0.015;
            if (p.alpha <= 0 || p.y < -130 * S) {
              p.x = (Math.random() - 0.5) * 130 * S;
              p.y = (22 + Math.random() * 26) * S;
              p.alpha = 0.85;
            }
            ctx.fillStyle = p.hue;
            ctx.globalAlpha = Math.max(0, p.alpha);
            ctx.beginPath();
            ctx.arc(CX + p.x, CY + p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
          });
          ctx.globalAlpha = 1;
        }

        const eyeOffsetX = 30 * S;
        const eyeY = CY - 2 * S;
        const eyeW = 15 * S;
        const eyeH = isBlinking
          ? 3 * S
          : (currentState === 'listening' ? 30 + audioLevel * 8 : 24) * S;
        ctx.fillStyle =
          currentState === 'executing'
            ? '#FFFFFF'
            : currentState === 'listening'
              ? '#f5edd8'
              : '#d4af37';
        drawSquircle(ctx, CX - eyeOffsetX - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, eyeW / 2);
        ctx.fill();
        drawSquircle(ctx, CX + eyeOffsetX - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, eyeW / 2);
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    if (prefersReducedMotion) {
      renderFrame();
    } else {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  const selectedTab = targetTabs.find((t) => t.id === selectedTabId);

  const modelBadgeText = useMemo(() => {
    if (!backendStatus.available) return 'Local · Offline';
    if (activeLlm.connected && activeLlm.model) {
      return `${PROVIDER_DISPLAY_NAMES[activeLlm.provider] || activeLlm.provider} · ${activeLlm.model}`;
    }
    return `${PROVIDER_DISPLAY_NAMES[activeLlm.provider] || activeLlm.provider} · Not connected`;
  }, [activeLlm, backendStatus.available]);

  const liveCaption = useMemo(() => {
    if (voiceError) return voiceError;
    if (needsConfirmation) {
      return 'Confirmation needed — say "Confirm" or "Cancel" below.';
    }
    if (needsUserInput) {
      return latestAgentMessage?.text || 'Input needed to continue execution.';
    }
    if (isListening) {
      return liveTranscript ? `“${liveTranscript}”` : 'Listening for your browser command...';
    }
    if (status === 'Seeing') return 'Inspecting active browser tab...';
    if (status === 'Protecting') return 'Redacting sensitive fields locally...';
    if (status === 'Reasoning') return 'Planning next action with your connected LLM...';
    if (status === 'Acting') return 'Executing browser action...';
    if (status === 'Verifying') return 'Verifying updated page state...';
    if (latestAgentMessage) return latestAgentMessage.text;
    return hasConnectedLlmBrain
      ? 'Tap the orb or Talk Live to speak a browser task.'
      : 'Select and connect an LLM in Settings to power Voice Mode.';
  }, [
    voiceError,
    needsConfirmation,
    needsUserInput,
    latestAgentMessage,
    isListening,
    liveTranscript,
    status,
    hasConnectedLlmBrain,
  ]);

  const activeStepPill = useMemo(() => {
    if (isBusy) {
      if (activeSession) {
        const total = activeSession.plan.subgoals.length || 1;
        const done = activeSession.plan.subgoals.filter((s) => s.status === 'completed').length;
        const step = Math.min(total, done + 1);
        return `Step ${step}/${total} · ${status}`;
      }
      return `${status}...`;
    }
    return null;
  }, [isBusy, activeSession, status]);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim()) return;
    const text = commandInput;
    setCommandInput('');
    void submitVoiceOrTextTask(text);
  };

  const stateBadgeText = needsConfirmation
    ? 'Awaiting Confirmation'
    : needsUserInput
      ? 'Awaiting Input'
      : STATE_LABELS[effectiveOrbState];

  return (
    <main className="voice-agent-view flex-1 h-full min-w-0 flex flex-col justify-between bg-[#08090d] text-ivory-100 relative overflow-hidden">
      {/* Minimal Top Bar (Max 3 Focal Groups) */}
      <header className="chat-header h-14 px-4 sm:px-6 flex items-center justify-between gap-2 shrink-0 bg-[#08090d] z-10">
        {/* Left: Drawer Toggle + Unified Model/Privacy Pill */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenLeftDrawer}
            aria-label="Open sessions drawer"
            className="min-h-10 min-w-10 flex items-center justify-center rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings?.('agent')}
            title="Choose which connected LLM acts in Settings"
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs transition-colors min-w-0 ${
              hasConnectedLlmBrain
                ? 'bg-white/[0.04] hover:bg-white/[0.08] text-ivory-200'
                : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300'
            }`}
          >
            <ShieldCheck
              className={`w-3.5 h-3.5 shrink-0 ${
                hasConnectedLlmBrain ? 'text-emerald-400' : 'text-amber-300'
              }`}
            />
            <span className="truncate font-mono text-[11px]">{modelBadgeText}</span>
          </button>
        </div>

        {/* Right: Active Tab Pill + Spoken Audio Mute Toggle + Inspector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenInspector}
            title={selectedTab ? selectedTab.title : 'Select target tab'}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs text-ivory-200 transition-colors max-w-[180px]"
          >
            <Globe className="w-3.5 h-3.5 text-gold-light shrink-0" />
            <span className="truncate">
              {selectedTab?.title || `${targetTabs.length} Tabs`}
            </span>
          </button>

          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={speechMuted ? 'Unmute spoken audio output' : 'Mute spoken audio output'}
            title={speechMuted ? 'Unmute spoken replies' : 'Mute spoken replies'}
            className="min-h-10 min-w-10 flex items-center justify-center rounded-xl text-ivory-muted hover:bg-white/[0.06] hover:text-ivory-100 transition-colors"
          >
            {speechMuted ? (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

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

      {/* Center Conversational Canvas */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 text-center overflow-y-auto">
        <div className="w-full max-w-md mx-auto flex flex-col items-center justify-center gap-3 py-2">
          {/* Large Fluid Kinetic Orb */}
          <div className="relative flex items-center justify-center w-64 h-64 sm:w-72 sm:h-72 shrink-0">
            <canvas
              ref={canvasRef}
              width={560}
              height={560}
              onClick={handleMicOrOrbTap}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleMicOrOrbTap();
                }
              }}
              className="w-64 h-64 sm:w-72 sm:h-72 cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              role="button"
              tabIndex={0}
              aria-label="VisionAgent Voice Orb — tap to speak or interrupt"
            />
          </div>

          {/* Minimal State Pill + Voice Privacy Indicator */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span className="rounded-full bg-white/[0.04] px-3 py-1 text-[11px] font-medium uppercase tracking-widest text-gold-light">
              {stateBadgeText}
            </span>
            <span className="rounded-full bg-white/[0.04] border border-white/[0.06] px-2.5 py-1 text-[10px] text-ivory-muted">
              {voicePrivacy.listeningMode === 'push_to_talk' ? 'Push-to-Talk' : 'Continuous Mic'}
              {voicePrivacy.localSpeechToText ? ' • On-device STT' : ''}
            </span>
          </div>

          {/* Dynamic Active Step Pill (ONLY shown while actively executing) */}
          {activeStepPill && (
            <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-3 py-1 text-xs text-ivory-200 subtitle-animate">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-gold-light" />
              <span>{activeStepPill}</span>
            </div>
          )}

          {/* Live Transcript / Caption Overlay */}
          <div className="w-full min-h-[60px] flex flex-col items-center justify-center gap-1.5 px-2" aria-live="polite">
            {liveTranscript && !isListening && latestUserMessage && (
              <p className="text-xs text-ivory-muted/70 truncate max-w-full">
                You: &ldquo;{liveTranscript}&rdquo;
              </p>
            )}
            <p
              key={liveCaption}
              className="text-sm sm:text-base font-normal leading-relaxed text-ivory-100 subtitle-animate max-w-md"
            >
              {liveCaption}
            </p>
            {(!voiceAgentSettings.enabled || !hasConnectedLlmBrain) && onOpenSettings && (
              <button
                type="button"
                onClick={() => onOpenSettings('agent')}
                className="mt-1 text-xs font-medium text-gold-light underline underline-offset-2"
              >
                {!voiceAgentSettings.enabled
                  ? 'Enable Voice Agent in Settings'
                  : 'Select Connected LLM in Settings'}
              </button>
            )}
          </div>

          {/* Dynamic Confirmation Prompt (ONLY shown when consequential confirmation is needed) */}
          {pendingSessionConfirmation && (
            <div className="w-full max-w-sm rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-2 text-left subtitle-animate">
              <div className="flex items-center gap-1.5 text-xs text-amber-300 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Confirm consequential action &apos;
                  {pendingSessionConfirmation.pendingConsequentialAction?.proposal.action}&apos;?
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onResumeOrchestration?.(pendingSessionConfirmation.taskId, true)}
                  className="flex-1 py-1.5 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3 h-3 fill-current" /> Confirm
                </button>
                <button
                  type="button"
                  onClick={() => onCancelOrchestration?.(pendingSessionConfirmation.taskId)}
                  className="py-1.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-xs font-medium flex items-center justify-center gap-1"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            </div>
          )}

          {pendingMessageConfirmation && (
            <div className="w-full max-w-sm rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-2 text-left subtitle-animate">
              <div className="flex items-center gap-1.5 text-xs text-amber-300 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Confirm consequential action &apos;
                  {pendingMessageConfirmation.actionProposal?.action}&apos;?
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onConfirmAction?.(
                      pendingMessageConfirmation.id,
                      pendingMessageConfirmation.actionProposal!
                    )
                  }
                  className="flex-1 py-1.5 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3 h-3 fill-current" /> Confirm
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCancelAction?.(
                      pendingMessageConfirmation.id,
                      pendingMessageConfirmation.actionProposal!
                    )
                  }
                  className="py-1.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-ivory-muted hover:text-white text-xs font-medium flex items-center justify-center gap-1"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Minimal Floating Bottom Voice Dock (No Stop Button) */}
      <footer className="w-full max-w-xl mx-auto px-4 pb-6 pt-2 flex flex-col items-center gap-3 shrink-0">
        {/* Single Contextual Tab Action Chip (Only before conversation starts) */}
        {messages.length === 0 && !isBusy && !isListening && (
          <button
            type="button"
            onClick={() =>
              void submitVoiceOrTextTask(
                selectedTab?.title
                  ? `Summarize key points on ${selectedTab.title}`
                  : 'Summarize the key points on this active tab'
              )
            }
            className="rounded-full bg-white/[0.04] hover:bg-white/[0.09] px-4 py-1.5 text-xs text-ivory-muted hover:text-ivory-100 transition-colors max-w-xs truncate"
          >
            Ask about {selectedTab?.title || 'this tab'}
          </button>
        )}

        {/* Unified Floating Pill Bar: Text Input + Circular Mic/Live + Chat/Exit */}
        <form
          onSubmit={handleFormSubmit}
          className={`w-full flex items-center gap-2 rounded-full bg-[#11141d] p-1.5 pl-4 border transition-colors ${
            needsUserInput
              ? 'border-gold/60 ring-1 ring-gold/30'
              : 'border-white/[0.08] focus-within:border-white/20'
          }`}
        >
          <label htmlFor="visionagent-voice-input" className="sr-only">
            Speak or type a browser task
          </label>
          <input
            ref={inputRef}
            id="visionagent-voice-input"
            type="text"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder={
              needsUserInput
                ? 'Reply with requested input...'
                : 'Type or speak a command...'
            }
            className="flex-1 min-w-0 bg-transparent border-none outline-none text-sm text-ivory-100 placeholder:text-ivory-muted/70 py-1.5"
          />

          {commandInput.trim() && (
            <button
              type="submit"
              aria-label="Send command"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#f4efe6] text-black hover:bg-white transition-colors shrink-0"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          )}

          <button
            type="button"
            onClick={handleMicOrOrbTap}
            disabled={!voiceAgentSettings.enabled}
            aria-label={
              isListening
                ? 'Listening'
                : isSpeaking || isBusy
                  ? 'Speak to interrupt'
                  : 'Talk Live'
            }
            title={
              isListening
                ? 'Listening...'
                : isSpeaking || isBusy
                  ? 'Speak to interrupt'
                  : 'Talk Live'
            }
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors shrink-0 disabled:opacity-50 ${
              isListening
                ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
                : 'bg-[#f4efe6] text-black hover:bg-white'
            }`}
          >
            {isListening ? (
              <AudioLines className="w-4 h-4 animate-pulse" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onSwitchToChat}
            aria-label="Switch to chat view"
            title="Switch to Chat"
            className="flex h-10 items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] px-3 text-xs font-medium text-ivory-200 transition-colors shrink-0"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToChat}
            aria-label="Exit voice mode"
            title="Return to Chat"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] hover:bg-rose-500/20 text-ivory-muted hover:text-rose-300 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      </footer>
    </main>
  );
};
