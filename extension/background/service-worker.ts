/**
 * VisionAgent — Background Service Worker
 *
 * Coordinates extension lifecycle, target tab ownership, sanitized context
 * dispatch, backend reasoning API communication, and action proposal validation.
 *
 * Privacy Invariants:
 * - Only sanitized context crosses into the reasoning backend client.
 * - Never transmits raw DOM, passwords, credentials, or raw screenshots.
 * - Truthfully reports execution status as PROPOSED_NOT_EXECUTED when local
 *   browser executor is not yet available.
 */

import { ActionProposalValidator } from '../shared/action-validator';
import { BackendClient } from '../shared/backend-client';
import {
  ActionProposal,
  ExtensionMessage,
  ReasoningRequest,
  SanitizedContext,
  TaskExecutionResult,
} from '../shared/types';

// Track active task leases to prevent concurrency collisions
interface TaskSession {
  taskId: string;
  conversationId: string;
  targetTabId: number | string;
  startTime: number;
}

const activeSessions = new Map<string, TaskSession>();
const lockedTabs = new Set<number | string>();

/**
 * Sanitize URL by removing sensitive query parameters before network dispatch.
 */
export function sanitizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    // Remove query parameters that might carry sensitive credentials
    const sensitiveParamKeys = [
      'token',
      'access_token',
      'auth',
      'api_key',
      'password',
      'passwd',
      'secret',
      'key',
    ];
    for (const key of sensitiveParamKeys) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    // If not a parseable URL, fallback to about:blank or stripped string
    return rawUrl.split('?')[0] || 'https://example.com';
  }
}

/**
 * Handle incoming extension runtime messages.
 */
export async function handleMessage(
  message: ExtensionMessage,
  client?: BackendClient
): Promise<unknown> {
  const backend = client || new BackendClient();

  switch (message.type) {
    case 'PING':
      return { status: 'ok', timestamp: Date.now() };

    case 'CHECK_BACKEND_HEALTH': {
      const result = await backend.getHealth();
      if (result.ok) {
        return {
          success: true,
          data: result.data,
          health: result.data,
        };
      }
      return {
        success: false,
        error: result.error.message,
        details: result.error,
      };
    }

    case 'GET_CAPABILITIES': {
      const result = await backend.getCapabilities();
      if (result.ok) {
        return {
          success: true,
          data: result.data,
          capabilities: result.data,
        };
      }
      return {
        success: false,
        error: result.error.message,
        details: result.error,
      };
    }

    case 'SUBMIT_TASK': {
      return executeTaskWorkflow(message.payload, backend);
    }

    default:
      return {
        success: false,
        error: `Unknown message type: ${(message as { type: string }).type}`,
      };
  }
}

/**
 * Orchestrate the SEE -> PROTECT -> REASON -> VALIDATE loop for an incoming chat task.
 */
async function executeTaskWorkflow(
  payload: {
    conversationId: string;
    taskId: string;
    targetTabId: number | string;
    task: string;
    context?: SanitizedContext;
    isMock?: boolean;
    baseUrl?: string;
  },
  backend: BackendClient
): Promise<TaskExecutionResult> {
  const { conversationId, taskId, targetTabId, task, isMock } = payload;

  // 1. Check if mock mode is explicitly selected by user
  if (isMock) {
    return {
      success: true,
      taskId,
      stage: 'VERIFY',
      message: `[Mock Mode] Simulated workflow for: "${task}". No network requests were sent.`,
      executionStatus: 'PROPOSED_NOT_EXECUTED',
      provider: 'mock-simulator',
      confidence: 0.95,
      actionProposal: {
        action_id: 'mock-' + Date.now(),
        action: 'ask_user',
        reason: 'Simulated execution completed.',
        confidence: 0.95,
      },
    };
  }

  // 2. Tab Ownership and Lock Validation
  if (lockedTabs.has(targetTabId)) {
    return {
      success: false,
      taskId,
      stage: 'SEE',
      message: `Target tab #${targetTabId} is currently locked by another active task.`,
      executionStatus: 'FAILED',
      error: 'TAB_LOCKED',
    };
  }

  // Verify target tab exists if running in Chromium extension environment
  let pageTitle = 'Active Browser Tab';
  let sanitizedUrl = 'https://example.com';

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.get) {
    try {
      const tabNum =
        typeof targetTabId === 'number'
          ? targetTabId
          : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

      if (!isNaN(tabNum) && tabNum > 0) {
        const tab = await chrome.tabs.get(tabNum);
        if (!tab) {
          return {
            success: false,
            taskId,
            stage: 'SEE',
            message: `Target tab #${targetTabId} was not found or is no longer open.`,
            executionStatus: 'FAILED',
            error: 'TAB_NOT_FOUND',
          };
        }
        pageTitle = tab.title || pageTitle;
        sanitizedUrl = sanitizeUrl(tab.url || sanitizedUrl);
      }
    } catch {
      // In standalone tests or non-tab environments, keep default sanitized values
    }
  }

  // 3. Lock tab for execution lease
  lockedTabs.add(targetTabId);
  activeSessions.set(taskId, {
    taskId,
    conversationId,
    targetTabId,
    startTime: Date.now(),
  });

  try {
    // 4. Assemble or use supplied Sanitized Perception Context
    const context: SanitizedContext = payload.context || {
      page_title: pageTitle,
      url_sanitized: sanitizedUrl,
      elements: [
        { id: 1, type: 'button', label: 'Submit', value: null },
        { id: 2, type: 'input', label: 'Search', value: null },
        { id: 3, type: 'link', label: 'Documentation', value: null },
      ],
      image_included: false,
    };

    // 5. Build canonical ReasoningRequest
    const reasoningRequest: ReasoningRequest = {
      conversation_id: conversationId,
      task_id: taskId,
      target_tab_id: targetTabId.toString(),
      task: task.trim(),
      context,
    };

    // 6. Call Backend POST /v1/reason
    const result = await backend.reason(reasoningRequest);

    if (!result.ok) {
      const isPrivacy = result.error.code === 'PRIVACY_VIOLATION';
      return {
        success: false,
        taskId,
        stage: isPrivacy ? 'PROTECT' : 'REASON',
        message: result.error.message,
        executionStatus: isPrivacy ? 'PRIVACY_REJECTED' : 'FAILED',
        error: result.error.code,
        details: result.error.details,
      };
    }

    const proposal: ActionProposal = result.data;

    // 7. Client-Side Untrusted Action Validation
    const validation = ActionProposalValidator.validate(proposal, context);
    if (!validation.valid) {
      return {
        success: false,
        taskId,
        stage: 'REASON',
        message: `Action validation rejected: ${validation.error}`,
        executionStatus: 'FAILED',
        error: validation.code || 'ACTION_VALIDATION_ERROR',
      };
    }

    // 8. Truthful Execution Status Reporting
    // The browser executor subsystem is scheduled for Milestone 5.
    // We truthfully report the validated action proposal without fabricating execution!
    let statusMessage = `Proposed action '${proposal.action}'`;
    if (proposal.element_id !== undefined && proposal.element_id !== null) {
      statusMessage += ` on element #${proposal.element_id}`;
    }
    if (proposal.reason) {
      statusMessage += `: ${proposal.reason}`;
    }
    statusMessage += ' [Execution pending local browser executor].';

    return {
      success: true,
      taskId,
      stage: 'ACT',
      actionProposal: proposal,
      provider: result.data.provider,
      confidence: proposal.confidence,
      message: statusMessage,
      executionStatus: 'PROPOSED_NOT_EXECUTED',
    };
  } finally {
    // Release tab lock
    lockedTabs.delete(targetTabId);
    activeSessions.delete(taskId);
  }
}

// Register service worker listener in Chromium extension environment
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handleMessage(message)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : 'Unknown error',
        })
      );
    return true; // Keep message channel open for async response
  });
}
