/**
 * Shared Chrome runtime messaging types and typed dispatch wrapper.
 */

export type {
  ExtensionMessage,
  OrchestrationProgressEvent,
  PerceptionResult,
  TaskExecutionResult,
} from './types';

import type { ExtensionMessage } from './types';

/**
 * Send a typed message to the Chrome extension background service worker cleanly.
 */
export function sendRuntimeMessage<TResponse = unknown>(
  message: ExtensionMessage
): Promise<TResponse | null> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return Promise.resolve(null);
  }

  return new Promise<TResponse | null>((resolve) => {
    chrome.runtime.sendMessage(message, (response: TResponse) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response ?? null);
    });
  });
}
