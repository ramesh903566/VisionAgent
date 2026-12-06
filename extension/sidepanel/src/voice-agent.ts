import type { VoiceAgentLanguage } from '../../shared/types';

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

export function createVoiceRecognition(
  language: VoiceAgentLanguage = 'device'
): VoiceRecognitionLike | null {
  if (typeof window === 'undefined') return null;

  const recognitionWindow = window as VoiceRecognitionWindow;
  const Recognition =
    recognitionWindow.SpeechRecognition ?? recognitionWindow.webkitSpeechRecognition;
  if (!Recognition) return null;

  const recognition = new Recognition();
  recognition.continuous = false;
  recognition.interimResults = false;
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

export function speakAgentResponse(
  text: string,
  language: VoiceAgentLanguage = 'device',
  onEnd?: () => void
): boolean {
  if (
    typeof window === 'undefined' ||
    !window.speechSynthesis ||
    typeof SpeechSynthesisUtterance === 'undefined' ||
    !text.trim()
  ) {
    return false;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language === 'device' ? window.navigator.language || 'en-US' : language;
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
  return true;
}
