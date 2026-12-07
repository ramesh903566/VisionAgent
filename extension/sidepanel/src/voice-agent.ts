import { AGENT_VOICE_OPTIONS } from '../../shared/general-settings';
import type { AgentVoiceOption, VoiceAgentLanguage } from '../../shared/types';

export interface VoiceRecognitionAlternative {
  transcript: string;
}

export interface VoiceRecognitionResult extends ArrayLike<VoiceRecognitionAlternative> {
  isFinal: boolean;
}

export interface VoiceRecognitionEvent {
  results: ArrayLike<VoiceRecognitionResult>;
}

export interface VoiceRecognitionErrorEvent {
  error: string;
}

export interface VoiceRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: VoiceRecognitionEvent) => void) | null;
  onerror: ((event: VoiceRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface VoiceRecognitionWindow extends Window {
  SpeechRecognition?: new () => VoiceRecognitionLike;
  webkitSpeechRecognition?: new () => VoiceRecognitionLike;
}

export interface VoiceRecognitionOptions {
  continuous?: boolean;
  interimResults?: boolean;
}

export function createVoiceRecognition(
  language: VoiceAgentLanguage = 'device',
  options?: VoiceRecognitionOptions
): VoiceRecognitionLike | null {
  if (typeof window === 'undefined') return null;

  const recognitionWindow = window as VoiceRecognitionWindow;
  const Recognition =
    recognitionWindow.SpeechRecognition ?? recognitionWindow.webkitSpeechRecognition;
  if (!Recognition) return null;

  const recognition = new Recognition();
  recognition.continuous = options?.continuous ?? false;
  recognition.interimResults = options?.interimResults ?? false;
  recognition.lang =
    language === 'device' ? window.navigator.language || 'en-US' : language;
  return recognition;
}

export function getFinalTranscript(event: VoiceRecognitionEvent): string {
  const finalSegments: string[] = [];

  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (result?.isFinal && result[0]?.transcript.trim()) {
      finalSegments.push(result[0].transcript.trim());
    }
  }

  return finalSegments.join(' ');
}

export function getVoiceTranscript(event: VoiceRecognitionEvent): {
  transcript: string;
  isFinal: boolean;
} {
  const segments: string[] = [];
  let hasFinal = false;

  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    const text = result?.[0]?.transcript?.trim();
    if (text) {
      segments.push(text);
    }
    if (result?.isFinal) {
      hasFinal = true;
    }
  }

  return {
    transcript: segments.join(' ').trim(),
    isFinal: hasFinal,
  };
}

export interface SpeakAgentOptions {
  voice?: AgentVoiceOption;
  onEnd?: () => void;
}

export function speakAgentResponse(
  text: string,
  language: VoiceAgentLanguage = 'device',
  onEndOrOptions?: (() => void) | SpeakAgentOptions
): boolean {
  if (
    typeof window === 'undefined' ||
    !window.speechSynthesis ||
    typeof SpeechSynthesisUtterance === 'undefined' ||
    !text.trim()
  ) {
    return false;
  }

  const options: SpeakAgentOptions =
    typeof onEndOrOptions === 'function' ? { onEnd: onEndOrOptions } : onEndOrOptions ?? {};

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language === 'device' ? window.navigator.language || 'en-US' : language;

  if (options.voice) {
    const profile = AGENT_VOICE_OPTIONS.find((item) => item.id === options.voice);
    if (profile) {
      utterance.rate = profile.rate;
      utterance.pitch = profile.pitch;
    }
  }

  utterance.onend = () => options.onEnd?.();
  utterance.onerror = () => options.onEnd?.();
  window.speechSynthesis.speak(utterance);
  return true;
}
