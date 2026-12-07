/**
 * VisionAgent — Content Script Bridge
 *
 * Injected into authorized webpages to perform local DOM perception,
 * privacy redaction, and element bounding-box grounding.
 */

import { DOMPerceiver } from './dom-perceiver';
import { AgentOverlay } from './agent-overlay';
import { ActionExecutor } from './action-executor';
import { ActionVerifier } from './action-verifier';
import { TokenVault } from '../shared/privacy-pipeline';
import { ExtensionMessage, PerceptionResult, PerceptionSnapshot } from '../shared/types';

let currentSnapshot: PerceptionSnapshot | null = null;

/**
 * Handle messages from extension service worker or sidepanel.
 */
export function handleContentMessage(
  message: ExtensionMessage,
  sendResponse: (res: unknown) => void
): boolean {
  try {
    switch (message.type) {
      case 'PING_CONTENT': {
        sendResponse({
          status: 'ok',
          url: window.location.href,
          title: document.title,
        });
        return false;
      }

      case 'CLEAR_LOCAL_VAULT': {
        TokenVault.getInstance().clear();
        currentSnapshot = null;
        sendResponse({ success: true });
        return false;
      }

      case 'INSPECT_PAGE': {
        const tabId = message.payload?.tabId ?? 0;
        const viewportOnly = message.payload?.autoScrollBelowFold === false;
        const snapshot = DOMPerceiver.captureSnapshot(tabId, document, { viewportOnly });
        currentSnapshot = snapshot;

        const response: PerceptionResult = {
          ok: true,
          snapshot,
        };
        sendResponse(response);
        return false;
      }

      case 'HIGHLIGHT_ELEMENT': {
        const { elementId, label } = message.payload;
        if (currentSnapshot && currentSnapshot.elements) {
          const target = currentSnapshot.elements.find((e) => e.id === elementId);
          if (target && target.bbox) {
            AgentOverlay.highlight(target.bbox, label || target.label || `Element #${elementId}`);
            sendResponse({ success: true });
            return false;
          }
        }
        sendResponse({ success: false, error: 'Element not found in snapshot' });
        return false;
      }

      case 'CLEAR_OVERLAY': {
        AgentOverlay.clear();
        sendResponse({ success: true });
        return false;
      }

      case 'EXECUTE_ACTION': {
        const { proposal, snapshotId, userConfirmed, highlightOverlay } = message.payload;
        if (!currentSnapshot || currentSnapshot.snapshotId !== snapshotId) {
          sendResponse({
            success: false,
            actionId: proposal.action_id,
            action: proposal.action,
            executionStatus: 'REJECTED',
            code: 'STALE_SNAPSHOT',
            message: `Snapshot ${snapshotId} is not active on tab (current is ${currentSnapshot?.snapshotId || 'none'}).`,
            executedAt: Date.now(),
          });
          return false;
        }

        ActionExecutor.executeAction(proposal, currentSnapshot, { userConfirmed })
          .then((result) => {
            if (
              highlightOverlay !== false &&
              result.success &&
              proposal.element_id !== undefined &&
              proposal.element_id !== null
            ) {
              const el = currentSnapshot?.elements.find((e) => e.id === proposal.element_id);
              if (el?.bbox) {
                AgentOverlay.highlight(el.bbox, `Executed: ${proposal.action.toUpperCase()}`);
                setTimeout(() => AgentOverlay.clear(), 1500);
              }
            } else if (highlightOverlay === false) {
              AgentOverlay.clear();
            }
            sendResponse(result);
          })
          .catch((err: unknown) => {
            sendResponse({
              success: false,
              actionId: proposal.action_id,
              action: proposal.action,
              executionStatus: 'FAILED',
              code: 'EXECUTION_EXCEPTION',
              message: err instanceof Error ? err.message : String(err),
              executedAt: Date.now(),
            });
          });
        return true;
      }

      case 'VERIFY_ACTION': {
        const { proposal, preSnapshot, retryCount } = message.payload;
        const tabId = typeof message.payload.tabId === 'number' ? message.payload.tabId : 0;
        const postSnapshot = DOMPerceiver.captureSnapshot(tabId, document);
        currentSnapshot = postSnapshot;

        const preScroll = (message.payload as unknown as { preScroll?: { x: number; y: number } }).preScroll;
        const verification = ActionVerifier.verifyAction(proposal, preSnapshot, postSnapshot, {
          retryCount,
          preScroll,
          postScroll: typeof window !== 'undefined' ? { x: window.scrollX || 0, y: window.scrollY || 0 } : undefined,
        });
        sendResponse(verification);
        return false;
      }

      case 'VERIFY_TASK': {
        const { taskId, criteria } = message.payload;
        const tabId = typeof message.payload.tabId === 'number' ? message.payload.tabId : 0;
        const postSnapshot = DOMPerceiver.captureSnapshot(tabId, document);
        currentSnapshot = postSnapshot;

        const result = ActionVerifier.verifyTaskCompletion(taskId, criteria || [], postSnapshot);
        sendResponse(result);
        return false;
      }

      default:
        return false;
    }
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    sendResponse({ ok: false, error: errorMsg, code: 'CONTENT_SCRIPT_ERROR' });
    return false;
  }
}

// Register Chrome runtime listener if running inside extension context
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    return handleContentMessage(message, sendResponse);
  });
}
