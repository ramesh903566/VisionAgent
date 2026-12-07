/**
 * VisionAgent — Background Service Worker
 *
 * Coordinates extension lifecycle, target tab ownership, DOM perception dispatch,
 * on-device privacy pipeline enforcement, backend reasoning API communication,
 * and untrusted action proposal validation.
 *
 * Privacy Invariants:
 * - Only sanitized perception context crosses into the reasoning backend client.
 * - Password values and authentication credentials are NEVER collected or transmitted.
 * - Truthfully reports execution status as PROPOSED_NOT_EXECUTED when local
 *   browser executor is not yet available (Milestone 5).
 * - Rejects browser-internal or protected pages (chrome://, edge://, about:) honestly.
 */

import { ActionProposalValidator } from '../shared/action-validator';
import {
  mergeAgentSettings,
  readStoredAgentSettings,
  readStoredAgentSettingsIfSet,
} from '../shared/agent-settings';
import { BackendClient } from '../shared/backend-client';
import { STORAGE_KEYS } from '../shared/constants';
import { LocalPrivacyGuard, TokenVault } from '../shared/privacy-pipeline';
import {
  appendRedactionAuditEntry,
  extractHostname,
  getStoredPrivacySettings,
  isTabExcludedOrAutoPaused,
} from '../shared/privacy-settings';
import {
  isSensitiveElementForMasking,
  maskSensitiveScreenshotRegions,
} from '../shared/screenshot-masking';
import { ActionVerifier } from '../content/action-verifier';
import { DOMPerceiver } from '../content/dom-perceiver';
import { AgentOrchestrator } from './agent-orchestrator';
import { TabManager } from './tab-manager';
import {
  ActionProposal,
  ActionVerificationResult,
  CaptureScreenshotResult,
  ExecutionResult,
  ExtensionMessage,
  ImagePayload,
  OCRRegion,
  PerceptionResult,
  PerceptionSnapshot,
  ReasoningRequest,
  SanitizedContext,
  TaskCompletionResult,
  TaskExecutionResult,
  TaskSuccessCriterion,
  toSanitizedContext,
} from '../shared/types';

export { isSensitiveElementForMasking, maskSensitiveScreenshotRegions };

// Track active task leases to prevent concurrency collisions
interface TaskSession {
  taskId: string;
  conversationId: string;
  targetTabId: number | string;
  startTime: number;
}

const activeSessions = new Map<string, TaskSession>();
export const lockedTabs = new Set<number | string>();
export const tabSnapshots = new Map<number | string, PerceptionSnapshot>();
export const pendingProposals = new Map<
  string,
  { proposal: ActionProposal; tabId: number; snapshot: PerceptionSnapshot }
>();

/**
 * Sanitize URL by removing sensitive query parameters before network dispatch.
 */
export function sanitizeUrl(rawUrl: string): string {
  return LocalPrivacyGuard.sanitizeUrl(rawUrl);
}

/**
 * Check if a tab URL is restricted from extension content scripts or perception.
 */
export function isRestrictedUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase().trim();
  return (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('about:') ||
    lower.startsWith('view-source:') ||
    lower.includes('chromewebstore.google.com')
  );
}

/**
 * Capture a fresh perception snapshot from an authorized browser tab.
 */
export async function captureTabPerception(
  targetTabId: number | string,
  options: { autoScrollBelowFold?: boolean } = {}
): Promise<PerceptionResult> {
  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.get) {
    try {
      if (isNaN(tabNum) || tabNum <= 0) {
        return {
          ok: false,
          code: 'INVALID_TAB_ID',
          error: `Invalid tab identifier: ${targetTabId}`,
        };
      }

      const tab = await chrome.tabs.get(tabNum);
      if (!tab) {
        return {
          ok: false,
          code: 'TAB_NOT_FOUND',
          error: `Target tab #${targetTabId} was not found or is closed.`,
        };
      }

      if (isRestrictedUrl(tab.url || '')) {
        return {
          ok: false,
          code: 'UNSUPPORTED_PAGE',
          error:
            'Cannot inspect browser-internal, extension, or protected pages (e.g. chrome://).',
        };
      }

      const privacySettings = await getStoredPrivacySettings();
      const sitePolicyCheck = isTabExcludedOrAutoPaused(
        tab.url || '',
        Boolean(tab.incognito),
        privacySettings
      );
      if (sitePolicyCheck.blocked) {
        return {
          ok: false,
          code: sitePolicyCheck.code || 'PRIVACY_SITE_PAUSED',
          error: sitePolicyCheck.reason || 'Inspection paused by Privacy & Security policy.',
        };
      }

      // 1. Try sending INSPECT_PAGE to content script
      const sendInspect = (): Promise<PerceptionResult> => {
        return new Promise((resolve) => {
          chrome.tabs.sendMessage(
            tabNum,
            {
              type: 'INSPECT_PAGE',
              payload: {
                tabId: tabNum,
                autoScrollBelowFold: options.autoScrollBelowFold,
              },
            },
            (response: PerceptionResult) => {
              if (chrome.runtime.lastError || !response) {
                resolve({
                  ok: false,
                  code: 'CONTENT_SCRIPT_DISCONNECTED',
                  error:
                    chrome.runtime.lastError?.message ||
                    'Content script not responding.',
                });
              } else {
                resolve(response);
              }
            }
          );
        });
      };

      let result = await sendInspect();

      // 2. If disconnected, attempt dynamic injection via chrome.scripting
      if (!result.ok && result.code === 'CONTENT_SCRIPT_DISCONNECTED' && chrome.scripting) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tabNum },
            files: ['assets/content.js'],
          });
          // Retry inspection after injection
          result = await sendInspect();
        } catch (injectErr: unknown) {
          return {
            ok: false,
            code: 'INJECTION_FAILED',
            error: `Failed to inject perception script: ${
              injectErr instanceof Error ? injectErr.message : String(injectErr)
            }`,
          };
        }
      }

      if (result.ok) {
        tabSnapshots.set(tabNum, result.snapshot);
      }
      return result;
    } catch (err: unknown) {
      return {
        ok: false,
        code: 'PERCEPTION_ERROR',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Fallback for simulated test environments or non-extension runners
  const fallbackTabNum = typeof targetTabId === 'number' ? targetTabId : 1;
  const liveEl = DOMPerceiver.getLiveElement(1);
  const liveDoc = liveEl?.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (liveDoc && liveDoc.body && liveDoc.body.children.length > 0) {
    const fresh = DOMPerceiver.captureSnapshot(fallbackTabNum, liveDoc, {
      viewportOnly: options.autoScrollBelowFold === false,
    });
    tabSnapshots.set(targetTabId, fresh);
    return { ok: true, snapshot: fresh };
  }

  if (tabSnapshots.has(targetTabId)) {
    return { ok: true, snapshot: tabSnapshots.get(targetTabId)! };
  }

  const fallbackSnapshot: PerceptionSnapshot = {
    snapshotId: `snap_${Date.now()}_sim_${targetTabId}`,
    generationId: 1,
    tabId: typeof targetTabId === 'number' ? targetTabId : 1,
    url: 'https://example.com/apply',
    urlSanitized: 'https://example.com/apply',
    title: 'Active Tab',
    elements: [
      {
        id: 1,
        type: 'button',
        label: 'Submit Application',
        value: null,
        isInteractive: true,
        isVisible: true,
        isEnabled: true,
      },
      {
        id: 2,
        type: 'input',
        label: 'Search keywords',
        value: null,
        isInteractive: true,
        isVisible: true,
        isEnabled: true,
      },
      {
        id: 3,
        type: 'link',
        label: 'Documentation',
        value: null,
        isInteractive: true,
        isVisible: true,
        isEnabled: true,
      },
    ],
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  };

  tabSnapshots.set(targetTabId, fallbackSnapshot);
  return { ok: true, snapshot: fallbackSnapshot };
}

export const STORAGE_KEY_REMOTE_VISION_CONSENT = STORAGE_KEYS.REMOTE_VISION_CONSENT;
export const STORAGE_KEY_REMOTE_TEXT_CONSENT = STORAGE_KEYS.REMOTE_TEXT_CONSENT;

async function getStoredBooleanConsent(key: string): Promise<boolean> {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      const getRes = chrome.storage.local.get([key]);
      if (getRes && typeof (getRes as any).then === 'function') {
        const data = await getRes;
        return data?.[key] === true;
      }
      return new Promise<boolean>((resolve) => {
        chrome.storage.local.get([key], (items: any) => {
          if (chrome.runtime?.lastError) {
            resolve(false);
          } else {
            resolve(items?.[key] === true);
          }
        });
      });
    } catch {
      return false;
    }
  }
  return false;
}

async function setStoredBooleanConsent(key: string, consent: boolean): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      const setRes = chrome.storage.local.set({ [key]: consent === true });
      if (setRes && typeof (setRes as any).then === 'function') {
        await setRes;
        return;
      }
      await new Promise<void>((resolve) => {
        chrome.storage.local.set({ [key]: consent === true }, () => {
          resolve();
        });
      });
    } catch {
      // ignore
    }
  }
}

/**
 * Retrieve remote vision consent state from persistent extension storage.
 * Default is strictly false (fails closed if missing, unset, or invalid).
 * The background service worker acts as the single authoritative source of truth.
 */
export async function getStoredRemoteVisionConsent(): Promise<boolean> {
  return getStoredBooleanConsent(STORAGE_KEY_REMOTE_VISION_CONSENT);
}

/**
 * Persist remote vision consent state in authoritative extension storage.
 */
export async function setStoredRemoteVisionConsent(consent: boolean): Promise<void> {
  return setStoredBooleanConsent(STORAGE_KEY_REMOTE_VISION_CONSENT, consent);
}

/**
 * Retrieve independent remote sanitized-text consent state from persistent extension storage.
 * Default is strictly false (fails closed if missing, unset, or invalid).
 */
export async function getStoredRemoteTextConsent(): Promise<boolean> {
  return getStoredBooleanConsent(STORAGE_KEY_REMOTE_TEXT_CONSENT);
}

/**
 * Persist independent remote sanitized-text consent state in authoritative extension storage.
 */
export async function setStoredRemoteTextConsent(consent: boolean): Promise<void> {
  return setStoredBooleanConsent(STORAGE_KEY_REMOTE_TEXT_CONSENT, consent);
}

/**
 * Independent consent gate enforced immediately before transmitting text context to backend.
 * If the active configuration explicitly requires cloud-assisted processing and text consent
 * is not granted in authoritative chrome.storage.local, fail closed before calling backend.
 */
export async function enforceCloudTextGate(backend: BackendClient): Promise<{
  allowed: boolean;
  textConsent: boolean;
  operatingMode?: string;
  reason?: string;
}> {
  const textConsent = await getStoredRemoteTextConsent();
  if (typeof backend.getModelConfig === 'function') {
    const cfgRes = await backend.getModelConfig();
    if (cfgRes.ok && cfgRes.data) {
      const mode = cfgRes.data.preferences?.operating_mode;
      const cloudProvider = cfgRes.data.preferences?.cloud_provider;
      const cloudConfigured =
        mode === 'cloud_assisted' ||
        (mode === 'auto' && Boolean(cloudProvider) && cloudProvider !== 'none');
      if (cloudConfigured && !textConsent) {
        return {
          allowed: false,
          textConsent,
          operatingMode: mode,
          reason:
            'Cloud reasoning blocked: user consent for sanitized text context is not granted.',
        };
      }
      return { allowed: true, textConsent, operatingMode: mode };
    }
  }
  return { allowed: true, textConsent };
}

/**
 * Capture an active tab viewport screenshot via chrome.tabs.captureVisibleTab.
 * Privacy Invariants:
 * - Verifies active tab identity before and after capture to prevent cross-tab visual leaks.
 * - Fails closed on restricted browser pages (chrome://, about:, edge://).
 * - Masks sensitive form fields (passwords, cards) before crossing boundary.
 * - Binds capture strictly to the monotonic perception snapshot generation.
 */
export async function captureTabScreenshot(
  targetTabId: number | string,
  snapshot?: PerceptionSnapshot
): Promise<CaptureScreenshotResult> {
  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  if (isNaN(tabNum) || tabNum <= 0) {
    return {
      ok: false,
      code: 'INVALID_TAB_ID',
      error: `Invalid tab identifier: ${targetTabId}`,
    };
  }

  // Cross-tab correlation check: verify snapshot belongs to the target tab
  if (snapshot && snapshot.tabId !== undefined && snapshot.tabId !== null) {
    const snapTabNum = Number(snapshot.tabId);
    if (!isNaN(snapTabNum) && snapTabNum !== tabNum) {
      return {
        ok: false,
        code: 'TAB_MISMATCH',
        error: `Snapshot tab #${snapshot.tabId} does not match target tab #${targetTabId}. Cross-tab capture rejected.`,
      };
    }
  }

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.captureVisibleTab) {
    try {
      const tab = await chrome.tabs.get(tabNum);
      if (!tab) {
        return {
          ok: false,
          code: 'TAB_NOT_FOUND',
          error: `Target tab #${tabNum} was not found or is closed.`,
        };
      }

      if (isRestrictedUrl(tab.url || '')) {
        return {
          ok: false,
          code: 'RESTRICTED_URL',
          error: 'Cannot capture screenshots on restricted browser pages (e.g. chrome://).',
        };
      }

      const privacySettings = await getStoredPrivacySettings();
      const sitePolicyCheck = isTabExcludedOrAutoPaused(
        tab.url || '',
        Boolean(tab.incognito),
        privacySettings
      );
      if (sitePolicyCheck.blocked) {
        return {
          ok: false,
          code: sitePolicyCheck.code || 'PRIVACY_SITE_PAUSED',
          error: sitePolicyCheck.reason || 'Screenshot capture paused by Privacy & Security policy.',
        };
      }

      if (
        privacySettings.visualMaskingMode === 'strict_block' &&
        snapshot?.elements?.some(isSensitiveElementForMasking)
      ) {
        return {
          ok: false,
          code: 'PRIVACY_STRICT_BLOCK',
          error:
            'Strict Block mode refused capture because detected sensitive inputs (password or payment forms) are present on this page.',
        };
      }

      // Capture visible tab in window
      const dataUrl = await new Promise<string>((resolve, reject) => {
        chrome.tabs.captureVisibleTab(
          tab.windowId,
          { format: 'jpeg', quality: 75 },
          (capturedUri) => {
            if (chrome.runtime.lastError || !capturedUri) {
              reject(new Error(chrome.runtime.lastError?.message || 'Screenshot capture failed.'));
            } else {
              resolve(capturedUri);
            }
          }
        );
      });

      // Post-capture tab identity check: ensure active tab did not switch mid-capture
      if (chrome.tabs.query) {
        const activeTabs = await chrome.tabs.query({ active: true, windowId: tab.windowId });
        if (activeTabs.length > 0 && activeTabs[0].id !== tab.id) {
          return {
            ok: false,
            code: 'TAB_SWITCHED_DURING_CAPTURE',
            error: 'Active tab switched during screenshot capture. Discarding to prevent visual leak.',
          };
        }
      }

      // Apply visual privacy masking over sensitive form fields
      let finalDataUrl = dataUrl;
      let maskedWidth = tab.width || 1280;
      let maskedHeight = tab.height || 800;
      if (snapshot) {
        const maskResult = await maskSensitiveScreenshotRegions(dataUrl, snapshot, {
          fallbackViewport: { width: tab.width, height: tab.height },
        });
        if (!maskResult.ok) {
          return {
            ok: false,
            code: maskResult.code || 'PRIVACY_PROTECTION_UNAVAILABLE',
            error: maskResult.error || 'Failed to safely protect sensitive visual regions.',
          };
        }
        if (maskResult.dataUrl) {
          finalDataUrl = maskResult.dataUrl;
        }
        if (maskResult.bitmapWidth && maskResult.bitmapHeight) {
          maskedWidth = maskResult.bitmapWidth;
          maskedHeight = maskResult.bitmapHeight;
        }
      }

      const base64Data = finalDataUrl.replace(/^data:image\/[a-z]+;base64,/, '');

      return {
        ok: true,
        isSimulated: false,
        screenshot: {
          mime_type: 'image/jpeg',
          data_base64: base64Data,
          width: maskedWidth,
          height: maskedHeight,
          timestamp: Date.now() / 1000,
          tab_id: String(tab.id),
          generation: snapshot?.generationId || 1,
        },
      };
    } catch (err: unknown) {
      return {
        ok: false,
        code: 'CAPTURE_FAILED',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Simulated fallback for headless testing environments
  const mockBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  if (snapshot) {
    const maskResult = await maskSensitiveScreenshotRegions(
      `data:image/png;base64,${mockBase64}`,
      snapshot
    );
    if (!maskResult.ok) {
      return {
        ok: false,
        code: maskResult.code || 'PRIVACY_PROTECTION_UNAVAILABLE',
        error: maskResult.error || 'Failed to safely protect sensitive visual regions.',
      };
    }
  }

  return {
    ok: true,
    isSimulated: true,
    screenshot: {
      mime_type: 'image/png',
      data_base64: mockBase64,
      width: 1280,
      height: 800,
      timestamp: Date.now() / 1000,
      tab_id: String(targetTabId),
      generation: snapshot?.generationId || 1,
    },
  };
}

/**
 * Execute an allowlisted action on the target tab via content script messaging.
 */
export async function executeTabAction(
  targetTabId: number | string,
  proposal: ActionProposal,
  snapshot: PerceptionSnapshot,
  options: { userConfirmed?: boolean; highlightOverlay?: boolean } = {}
): Promise<ExecutionResult> {
  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.sendMessage) {
    try {
      if (isNaN(tabNum) || tabNum <= 0) {
        return {
          success: false,
          actionId: proposal.action_id,
          action: proposal.action,
          executionStatus: 'FAILED',
          message: `Invalid tab ID: ${targetTabId}`,
          code: 'INVALID_TAB_ID',
          executedAt: Date.now(),
        };
      }

      return new Promise<ExecutionResult>((resolve) => {
        chrome.tabs.sendMessage(
          tabNum,
          {
            type: 'EXECUTE_ACTION',
            payload: {
              tabId: tabNum,
              taskId: 'task_' + Date.now(),
              proposal,
              snapshotId: snapshot.snapshotId,
              generationId: snapshot.generationId,
              userConfirmed: options.userConfirmed,
              highlightOverlay: options.highlightOverlay,
            },
          },
          (response: ExecutionResult) => {
            if (chrome.runtime.lastError || !response) {
              resolve({
                success: false,
                actionId: proposal.action_id,
                action: proposal.action,
                executionStatus: 'FAILED',
                message:
                  chrome.runtime.lastError?.message ||
                  'Content script failed to respond to action execution.',
                code: 'CONTENT_SCRIPT_ERROR',
                executedAt: Date.now(),
              });
            } else {
              resolve(response);
            }
          }
        );
      });
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: proposal.action,
        executionStatus: 'FAILED',
        message: err instanceof Error ? err.message : String(err),
        code: 'EXECUTION_DISPATCH_ERROR',
        executedAt: Date.now(),
      };
    }
  }

  // Standalone / test environment fallback
  try {
    const { ActionExecutor } = await import('../content/action-executor');
    return ActionExecutor.executeAction(proposal, snapshot, options);
  } catch {
    return {
      success: true,
      actionId: proposal.action_id,
      action: proposal.action,
      executionStatus: 'EXECUTED_UNVERIFIED',
      message: `Executed action '${proposal.action}' in simulated test environment.`,
      executedAt: Date.now(),
    };
  }
}

/**
 * Verify an executed action by obtaining a fresh post-action perception snapshot
 * and applying independent verification rules.
 */
export async function verifyTabAction(
  targetTabId: number | string,
  proposal: ActionProposal,
  preSnapshot: PerceptionSnapshot,
  options: {
    taskId?: string;
    retryCount?: number;
    maxRetries?: number;
    preScroll?: { x: number; y: number };
    postScroll?: { x: number; y: number };
  } = {}
): Promise<ActionVerificationResult> {
  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  // Capture fresh post-action perception
  const postPerception = await captureTabPerception(targetTabId);
  const postSnapshot = postPerception.ok
    ? postPerception.snapshot
    : {
        ...preSnapshot,
        snapshotId: `snap_post_${Date.now()}_tab${targetTabId}`,
        generationId: preSnapshot.generationId + 1,
        capturedAt: Date.now(),
      };

  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.sendMessage) {
    try {
      if (!isNaN(tabNum) && tabNum > 0) {
        const res = await new Promise<ActionVerificationResult>((resolve) => {
          chrome.tabs.sendMessage(
            tabNum,
            {
              type: 'VERIFY_ACTION',
              payload: {
                tabId: tabNum,
                taskId: options.taskId || 'task_' + Date.now(),
                actionId: proposal.action_id,
                proposal,
                preSnapshot,
                retryCount: options.retryCount,
              },
            },
            (response: ActionVerificationResult) => {
              if (chrome.runtime.lastError || !response) {
                resolve(ActionVerifier.verifyAction(proposal, preSnapshot, postSnapshot, options));
              } else {
                resolve(response);
              }
            }
          );
        });
        return res;
      }
    } catch {
      // Fallback
    }
  }

  return ActionVerifier.verifyAction(proposal, preSnapshot, postSnapshot, options);
}

/**
 * Verify task-level completion criteria against current page perception.
 */
export async function verifyTabTaskCompletion(
  targetTabId: number | string,
  taskId: string,
  criteria: TaskSuccessCriterion[] = [],
  history: ActionVerificationResult[] = []
): Promise<TaskCompletionResult> {
  const currentPerception = await captureTabPerception(targetTabId);
  const currentSnapshot = currentPerception.ok
    ? currentPerception.snapshot
    : tabSnapshots.get(targetTabId)!;

  return ActionVerifier.verifyTaskCompletion(taskId, criteria, currentSnapshot, history);
}

/**
 * Perform bounded recovery/self-correction for an action whose verification failed.
 */
export async function recoverTabAction(
  targetTabId: number | string,
  failedAction: ActionProposal,
  preSnapshot: PerceptionSnapshot,
  currentRetries: number,
  options: { userConfirmed?: boolean; criteria?: TaskSuccessCriterion[] } = {}
): Promise<{
  recoveryAttempted: boolean;
  execution?: ExecutionResult;
  verification?: ActionVerificationResult;
  recoveredProposal?: ActionProposal;
  explanation: string;
}> {
  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  // Consequential actions are strictly excluded from automated retry
  const preEl = preSnapshot.elements.find((e) => e.id === failedAction.element_id);
  if (ActionVerifier.isConsequential(failedAction, preEl)) {
    return {
      recoveryAttempted: false,
      explanation:
        'Consequential action failed verification. Automated retry is strictly forbidden to prevent duplicate side-effects. User intervention required.',
    };
  }

  if (currentRetries >= ActionVerifier.DEFAULT_MAX_RETRIES) {
    return {
      recoveryAttempted: false,
      explanation: `Maximum recovery attempts (${ActionVerifier.DEFAULT_MAX_RETRIES}) reached. Halting self-correction loop.`,
    };
  }

  // Capture fresh perception snapshot
  const freshPerception = await captureTabPerception(targetTabId);
  if (!freshPerception.ok) {
    return {
      recoveryAttempted: false,
      explanation: `Failed to capture fresh perception during recovery: ${freshPerception.error}`,
    };
  }
  const freshSnapshot = freshPerception.snapshot;

  // Propose corrected action
  const recovery = ActionVerifier.createRecoveryProposal(
    failedAction,
    preSnapshot,
    freshSnapshot,
    currentRetries,
    ActionVerifier.DEFAULT_MAX_RETRIES
  );

  if (!recovery) {
    return {
      recoveryAttempted: false,
      explanation: `Target element could not be re-grounded in the updated page DOM. The target may have permanently changed.`,
    };
  }

  // Execute recovered proposal
  const execResult = await executeTabAction(tabNum, recovery.proposal, freshSnapshot, {
    userConfirmed: options.userConfirmed,
  });

  // Verify recovered action post-execution
  const postVerify = await verifyTabAction(tabNum, recovery.proposal, freshSnapshot, {
    taskId: 'recover_' + failedAction.action_id,
    retryCount: currentRetries + 1,
  });

  return {
    recoveryAttempted: true,
    execution: execResult,
    verification: postVerify,
    recoveredProposal: recovery.proposal,
    explanation: postVerify.isVerified
      ? `Auto-recovery succeeded: action was re-grounded to element #${recovery.reGroundedElement.id} and verified.`
      : `Auto-recovery attempted: action re-grounded to element #${recovery.reGroundedElement.id}, but post-execution verification failed: ${postVerify.explanation}`,
  };
}

/**
 * Sender authorization check: Ensure messages originate from an authorized extension component.
 */
export function isAuthorizedExtensionSender(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender) return true; // Standalone or unit testing environment
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    if (!sender.id || sender.id !== chrome.runtime.id) {
      return false;
    }
  }
  return true;
}

/**
 * Sender privilege check: Restrict privileged actions (task submission, screenshot capture,
 * perception, verification, recovery, consent toggle, orchestration) to internal extension UI pages
 * (sidepanel, popup, background), strictly rejecting web page content scripts and external tabs.
 */
export function isPrivilegedExtensionSender(sender?: chrome.runtime.MessageSender): boolean {
  if (!sender) return true; // Standalone or unit testing environment
  if (!isAuthorizedExtensionSender(sender)) return false;

  // Content scripts and webpage frames originate from a browser tab (sender.tab is defined)
  if (sender.tab !== undefined) {
    return false;
  }

  const runtimeId = typeof chrome !== 'undefined' ? chrome.runtime?.id : undefined;

  // Validate sender.url if present: must strictly be an extension-origin URL
  if (sender.url) {
    if (runtimeId) {
      const extensionOrigin = `chrome-extension://${runtimeId}/`;
      if (!sender.url.startsWith(extensionOrigin)) {
        return false;
      }
    } else if (!sender.url.startsWith('chrome-extension://')) {
      return false;
    }
  }

  // Validate sender.origin if present: must strictly match the extension origin
  if (sender.origin) {
    if (runtimeId) {
      if (sender.origin !== `chrome-extension://${runtimeId}`) {
        return false;
      }
    } else if (!sender.origin.startsWith('chrome-extension://')) {
      return false;
    }
  }

  // Require at least a matching runtime ID or extension URL/origin on explicit sender objects
  if (!sender.url && !sender.origin && (!runtimeId || sender.id !== runtimeId)) {
    return false;
  }

  return true;
}

const PRIVILEGED_MESSAGES = new Set([
  'SUBMIT_TASK',
  'CAPTURE_SCREENSHOT',
  'RECOVER_ACTION',
  'INSPECT_PAGE',
  'VERIFY_ACTION',
  'VERIFY_TASK',
  'GET_DUAL_MODEL_STATUS',
  'SET_REMOTE_VISION_CONSENT',
  'SET_REMOTE_TEXT_CONSENT',
  'GET_REMOTE_VISION_CONSENT',
  'GET_REMOTE_TEXT_CONSENT',
  'UPDATE_DUAL_MODEL_PREFS',
  'TEST_PROVIDER_CONNECTION',
  'EXECUTE_ACTION',
  'CONFIRM_ACTION',
  'CANCEL_ACTION',
  'HIGHLIGHT_ELEMENT',
  'CLEAR_OVERLAY',
  'START_ORCHESTRATION',
  'PAUSE_ORCHESTRATION',
  'RESUME_ORCHESTRATION',
  'CANCEL_ORCHESTRATION',
  'GET_ORCHESTRATION_STATE',
  'SWITCH_TASK_TAB',
  'DIRECT_REASON',
  'SUBMIT_REASONING',
  'CLEAR_PERCEPTION_CACHE',
  'CLEAR_LOCAL_VAULT',
]);

/**
 * Handle incoming extension runtime messages.
 */
export async function handleMessage(
  message: ExtensionMessage,
  client?: BackendClient,
  sender?: chrome.runtime.MessageSender
): Promise<unknown> {
  if (!isAuthorizedExtensionSender(sender)) {
    return {
      ok: false,
      success: false,
      code: 'UNAUTHORIZED_SENDER',
      error: 'Access denied: message sender is not an authorized extension component.',
    };
  }

  if (PRIVILEGED_MESSAGES.has(message.type) && !isPrivilegedExtensionSender(sender)) {
    return {
      ok: false,
      success: false,
      code: 'FORBIDDEN',
      error: `Access denied: action '${message.type}' requires a privileged extension UI origin (sidepanel/popup/background). Content scripts and webpages are forbidden.`,
    };
  }

  const backend = client || new BackendClient();

  switch (message.type) {
    case 'PING':
      return { status: 'ok', timestamp: Date.now() };

    case 'CLEAR_PERCEPTION_CACHE': {
      if (lockedTabs.size > 0) {
        return {
          success: false,
          error: 'Pause or stop active automation before clearing tab groundings.',
        };
      }
      tabSnapshots.clear();
      TabManager.getInstance().clearSnapshots();
      return { success: true };
    }

    case 'CLEAR_LOCAL_VAULT': {
      TokenVault.getInstance().clear();
      if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs.sendMessage) {
        return { success: true, clearedContexts: 1, failedContexts: 0 };
      }

      const tabs = await chrome.tabs.query({});
      const contentScriptTabs = tabs.filter(
        (tab): tab is chrome.tabs.Tab & { id: number } =>
          typeof tab.id === 'number' && !isRestrictedUrl(tab.url || '')
      );
      const results = await Promise.all(
        contentScriptTabs.map(
          (tab) =>
            new Promise<boolean>((resolve) => {
              chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_LOCAL_VAULT' }, (response) => {
                resolve(!chrome.runtime.lastError && response?.success === true);
              });
            })
        )
      );
      const clearedContexts = results.filter(Boolean).length;
      const failedContexts = results.length - clearedContexts;
      return {
        success: failedContexts === 0,
        clearedContexts: clearedContexts + 1,
        failedContexts,
        error:
          failedContexts > 0
            ? `Could not clear vault tokens from ${failedContexts} open tab(s). Close or reload those tabs, then try again.`
            : undefined,
      };
    }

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

    case 'INSPECT_PAGE': {
      const targetTab = message.payload?.tabId ?? 1;
      return captureTabPerception(targetTab);
    }

    case 'GET_REMOTE_VISION_CONSENT': {
      const consent = await getStoredRemoteVisionConsent();
      return { success: true, consent };
    }

    case 'SET_REMOTE_VISION_CONSENT': {
      const consent = message.payload?.consent === true;
      await setStoredRemoteVisionConsent(consent);
      if (typeof backend.updateModelPreferences === 'function') {
        await backend.updateModelPreferences({ allow_remote_screenshots: consent }).catch(() => null);
      }
      return { success: true, consent };
    }

    case 'GET_REMOTE_TEXT_CONSENT': {
      const consent = await getStoredRemoteTextConsent();
      return { success: true, consent };
    }

    case 'SET_REMOTE_TEXT_CONSENT': {
      const consent = message.payload?.consent === true;
      await setStoredRemoteTextConsent(consent);
      if (typeof backend.updateModelPreferences === 'function') {
        await backend.updateModelPreferences({ allow_cloud_text_context: consent }).catch(() => null);
      }
      return { success: true, consent };
    }

    case 'GET_DUAL_MODEL_STATUS': {
      const [configRes, healthRes, privacyRes, remoteTextConsent, remoteVisionConsent] =
        await Promise.all([
          backend.getModelConfig(),
          backend.getModelsHealth(),
          backend.getPrivacyStatus(),
          getStoredRemoteTextConsent(),
          getStoredRemoteVisionConsent(),
        ]);
      return {
        success: configRes.ok || healthRes.ok || privacyRes.ok,
        config: configRes.ok ? configRes.data : undefined,
        health: healthRes.ok ? healthRes.data : undefined,
        privacyStatus: privacyRes.ok ? privacyRes.data : undefined,
        consents: {
          remoteTextConsent,
          remoteVisionConsent,
        },
        error: !configRes.ok
          ? configRes.error.message
          : !healthRes.ok
            ? healthRes.error.message
            : undefined,
      };
    }

    case 'UPDATE_DUAL_MODEL_PREFS': {
      const raw = (message.payload || {}) as Record<string, unknown>;
      // Explicitly strip any credential-like fields; API keys must remain backend-only.
      const sanitizedPrefs: Record<string, unknown> = {};
      const allowedKeys = [
        'operating_mode',
        'cloud_provider',
        'cloud_model',
        'local_privacy_model',
        'local_fallback_enabled',
        'allow_cloud_text_context',
        'allow_remote_screenshots',
      ];
      for (const k of allowedKeys) {
        if (raw[k] !== undefined) {
          sanitizedPrefs[k] = raw[k];
        }
      }
      if (typeof sanitizedPrefs.allow_cloud_text_context === 'boolean') {
        await setStoredRemoteTextConsent(sanitizedPrefs.allow_cloud_text_context);
      }
      if (typeof sanitizedPrefs.allow_remote_screenshots === 'boolean') {
        await setStoredRemoteVisionConsent(sanitizedPrefs.allow_remote_screenshots);
      }
      const res = await backend.updateModelPreferences(sanitizedPrefs);
      if (res.ok) {
        return { success: true, config: res.data };
      }
      return { success: false, error: res.error.message, details: res.error };
    }

    case 'TEST_PROVIDER_CONNECTION': {
      const provider = (message.payload?.provider || 'ollama') as
        | 'gemini'
        | 'openai'
        | 'anthropic'
        | 'ollama'
        | 'rule';
      const model = message.payload?.model as string | undefined;
      const baseUrl = message.payload?.baseUrl;
      const res = await backend.testProviderConnection(provider, model, baseUrl);
      if (res.ok) {
        return { success: res.data.connected, data: res.data };
      }
      return { success: false, error: res.error.message, details: res.error };
    }

    case 'CAPTURE_SCREENSHOT': {
      const consent = await getStoredRemoteVisionConsent();
      if (!consent) {
        return {
          ok: false,
          code: 'CONSENT_REQUIRED',
          error: 'Remote vision screenshot capture blocked: user consent is not granted.',
        };
      }
      const targetTab = message.payload?.tabId ?? 1;
      const snapshot = tabSnapshots.get(targetTab);
      return captureTabScreenshot(targetTab, snapshot);
    }

    case 'HIGHLIGHT_ELEMENT': {
      const { tabId, elementId, label } = message.payload;
      if (typeof chrome !== 'undefined' && chrome.tabs && tabId) {
        chrome.tabs.sendMessage(tabId, {
          type: 'HIGHLIGHT_ELEMENT',
          payload: { elementId, label },
        });
      }
      return { success: true };
    }

    case 'CLEAR_OVERLAY': {
      const tabId = message.payload?.tabId;
      if (typeof chrome !== 'undefined' && chrome.tabs && tabId) {
        chrome.tabs.sendMessage(tabId, { type: 'CLEAR_OVERLAY' });
      }
      return { success: true };
    }

    case 'EXECUTE_ACTION': {
      const { tabId, proposal } = message.payload;
      const targetTab = tabId ?? 1;
      const snapshot = tabSnapshots.get(targetTab);
      if (!snapshot) {
        return {
          success: false,
          actionId: proposal.action_id,
          action: proposal.action,
          executionStatus: 'REJECTED',
          code: 'NO_SNAPSHOT',
          message: 'No perception snapshot available for target tab.',
          executedAt: Date.now(),
        };
      }
      // Never trust caller-supplied userConfirmed on EXECUTE_ACTION; consequential actions must go through CONFIRM_ACTION
      return executeTabAction(targetTab, proposal, snapshot, { userConfirmed: false });
    }

    case 'CONFIRM_ACTION': {
      const { actionId } = message.payload;
      const pending = pendingProposals.get(actionId);
      if (!pending) {
        return {
          success: false,
          actionId,
          executionStatus: 'FAILED',
          code: 'PROPOSAL_NOT_FOUND',
          message: `Pending proposal ${actionId} was not found or has expired.`,
          executedAt: Date.now(),
        };
      }
      pendingProposals.delete(actionId);
      return executeTabAction(pending.tabId, pending.proposal, pending.snapshot, {
        userConfirmed: true,
      });
    }

    case 'CANCEL_ACTION': {
      const { actionId } = message.payload;
      pendingProposals.delete(actionId);
      return {
        success: false,
        actionId,
        executionStatus: 'CANCELLED',
        code: 'USER_CANCELLED',
        message: 'Action confirmation was cancelled by the user.',
        executedAt: Date.now(),
      };
    }

    case 'VERIFY_ACTION': {
      const { tabId, taskId, proposal, preSnapshot, retryCount } = message.payload;
      const targetTab = tabId ?? 1;
      return verifyTabAction(targetTab, proposal, preSnapshot, {
        taskId,
        retryCount,
      });
    }

    case 'VERIFY_TASK': {
      const { tabId, taskId, criteria } = message.payload;
      const targetTab = tabId ?? 1;
      return verifyTabTaskCompletion(targetTab, taskId, criteria || []);
    }

    case 'RECOVER_ACTION': {
      const { tabId, actionId } = message.payload;
      const targetTab = tabId ?? 1;
      const pending = pendingProposals.get(actionId);
      if (!pending) {
        return {
          recoveryAttempted: false,
          explanation: `Cannot recover action ${actionId}: proposal not found.`,
        };
      }
      // Never trust caller-supplied userConfirmed on RECOVER_ACTION
      return recoverTabAction(targetTab, pending.proposal, pending.snapshot, 0, {
        userConfirmed: false,
      });
    }

    case 'SUBMIT_TASK': {
      return executeTaskWorkflow(message.payload, backend, sender);
    }

    case 'START_ORCHESTRATION': {
      const orchestrator = AgentOrchestrator.getInstance();
      const session = await orchestrator.startTask(message.payload, backend);
      return { success: true, session };
    }

    case 'PAUSE_ORCHESTRATION': {
      const orchestrator = AgentOrchestrator.getInstance();
      const session = orchestrator.pause(message.payload.taskId);
      return { success: true, session };
    }

    case 'RESUME_ORCHESTRATION': {
      const orchestrator = AgentOrchestrator.getInstance();
      const session = await orchestrator.resume(
        message.payload.taskId,
        message.payload.userConfirmed,
        backend
      );
      return { success: true, session };
    }

    case 'CANCEL_ORCHESTRATION': {
      const orchestrator = AgentOrchestrator.getInstance();
      const session = orchestrator.cancel(message.payload.taskId);
      return { success: true, session };
    }

    case 'GET_ORCHESTRATION_STATE': {
      const orchestrator = AgentOrchestrator.getInstance();
      if (message.payload?.taskId) {
        let session = orchestrator.getSession(message.payload.taskId);
        if (!session) {
          session = (await orchestrator.restoreSessionById(message.payload.taskId)) ?? undefined;
        }
        return { success: true, session };
      }
      const sessions = await orchestrator.restoreAllSessions();
      return { success: true, sessions };
    }

    case 'SWITCH_TASK_TAB': {
      const orchestrator = AgentOrchestrator.getInstance();
      const tabMgr = TabManager.getInstance();
      const tabNum =
        typeof message.payload.targetTabId === 'number'
          ? message.payload.targetTabId
          : parseInt(message.payload.targetTabId.toString(), 10);
      if (message.payload?.taskId) {
        return orchestrator.switchTargetTab(message.payload.taskId, tabNum);
      }
      return tabMgr.switchActiveTab(tabNum);
    }

    case 'DIRECT_REASON':
    case 'SUBMIT_REASONING': {
      const p = (message as { payload?: any }).payload || {};
      const req: ReasoningRequest = p.request || p;
      const [visionConsent, textGate] = await Promise.all([
        getStoredRemoteVisionConsent(),
        enforceCloudTextGate(backend),
      ]);
      if (!textGate.allowed) {
        return {
          ok: false,
          error: {
            code: 'PRIVACY_VIOLATION',
            message: textGate.reason || 'Cloud text context consent is required.',
          },
        };
      }
      if (req && req.screenshot && !visionConsent) {
        req.screenshot = null;
        if (req.context) {
          req.context.image_included = false;
        }
      }
      return backend.reason(req);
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
    autoExecute?: boolean;
    autoVerify?: boolean;
    userConfirmed?: boolean;
    includeScreenshot?: boolean;
    consentToRemoteVision?: boolean;
    getConsent?: () => boolean;
    screenshot?: ImagePayload;
    criteria?: TaskSuccessCriterion[];
    agentSettings?: Partial<import('../shared/types').AgentSettings>;
  },
  backend: BackendClient,
  sender?: chrome.runtime.MessageSender
): Promise<TaskExecutionResult> {
  const { conversationId, taskId, targetTabId, task, isMock } = payload;
  const storedAgentSettingsIfSet = await readStoredAgentSettingsIfSet();
  const explicitAgentSettings =
    payload.agentSettings || storedAgentSettingsIfSet
      ? mergeAgentSettings({
          ...(storedAgentSettingsIfSet || {}),
          ...(payload.agentSettings || {}),
        })
      : null;
  const effectiveAgentSettings = explicitAgentSettings || (await readStoredAgentSettings());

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

  const tabNum =
    typeof targetTabId === 'number'
      ? targetTabId
      : parseInt(targetTabId.toString().replace(/\D/g, ''), 10);

  // Check tab URL restrictions & site exclusions if running in Chrome
  const privacySettings = await getStoredPrivacySettings();
  if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.get) {
    try {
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
        if (isRestrictedUrl(tab.url || '')) {
          return {
            success: false,
            taskId,
            stage: 'SEE',
            message:
              'Cannot inspect browser-internal or protected pages (e.g. chrome://). Please switch to a web page.',
            executionStatus: 'FAILED',
            error: 'UNSUPPORTED_PAGE',
          };
        }
        const sitePolicyCheck = isTabExcludedOrAutoPaused(
          tab.url || '',
          Boolean(tab.incognito),
          privacySettings
        );
        if (sitePolicyCheck.blocked) {
          return {
            success: false,
            taskId,
            stage: 'PROTECT',
            message: sitePolicyCheck.reason || 'Paused by Privacy & Security policy.',
            executionStatus: 'PRIVACY_REJECTED',
            error: sitePolicyCheck.code || 'PRIVACY_SITE_PAUSED',
          };
        }
      }
    } catch {
      // In standalone tests, proceed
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
    // 4. Capture fresh perception snapshot via trusted extension-controlled capture path.
    // Never accept arbitrary caller-supplied context in live Chrome extension runtime;
    // fallback context is permitted only in unit-test runners lacking chrome.tabs.get.
    let context: SanitizedContext;
    let latestSnapshot: PerceptionSnapshot | undefined = tabSnapshots.get(targetTabId);
    const hasChromeTabs = typeof chrome !== 'undefined' && Boolean(chrome.tabs?.get);

    if (payload.context && !hasChromeTabs && isPrivilegedExtensionSender(sender)) {
      context = payload.context;
    } else {
      const perception = await captureTabPerception(targetTabId, {
        autoScrollBelowFold: effectiveAgentSettings.autoScrollBelowFold,
      });
      if (!perception.ok) {
        return {
          success: false,
          taskId,
          stage: 'SEE',
          message: `Perception failed: ${perception.error}`,
          executionStatus: 'FAILED',
          error: perception.code,
        };
      }
      latestSnapshot = perception.snapshot;
      context = toSanitizedContext(latestSnapshot);
    }

    // Strict Block visual masking check: refuse capture/processing if sensitive inputs exist
    const sensitiveElementsDetected = latestSnapshot?.elements.filter(isSensitiveElementForMasking) ?? [];
    if (
      privacySettings.visualMaskingMode === 'strict_block' &&
      sensitiveElementsDetected.length > 0
    ) {
      return {
        success: false,
        taskId,
        stage: 'PROTECT',
        message:
          'Strict Block mode blocked processing because sensitive inputs (password or payment forms) were detected on this page.',
        executionStatus: 'PRIVACY_REJECTED',
        error: 'PRIVACY_STRICT_BLOCK',
      };
    }

    // Record lightweight non-sensitive redaction audit log entry when PROTECT masks data
    const totalMasked =
      (latestSnapshot?.redactedTokensCount ?? 0) + sensitiveElementsDetected.length;
    if (totalMasked > 0) {
      const categories: string[] = [];
      for (const el of sensitiveElementsDetected) {
        if (el.type === 'password' || el.piiType === 'password') categories.push('Passwords & Auth Tokens');
        else if (el.piiType === 'card' || el.piiType === 'cvv' || el.piiType === 'bank') categories.push('Credit Cards & Financial');
        else if (el.piiType === 'secret') categories.push('API Keys & Secrets');
        else if (el.piiType === 'id') categories.push('Government IDs');
        else categories.push('Sensitive DOM Field');
      }
      if ((latestSnapshot?.redactedTokensCount ?? 0) > 0 && categories.length === 0) {
        categories.push('On-Device PII Tokens');
      }
      await appendRedactionAuditEntry({
        domain: extractHostname(context.url_sanitized) || 'active-tab',
        categories,
        tokensMasked: totalMasked,
        visualMaskingMode: privacySettings.visualMaskingMode,
        processingMode: privacySettings.processingMode,
      });
    }

    // 5. Local Visual Perception & Privacy Redaction + Consent Boundary
    // Always run local screenshot capture & OCR PII redaction when a real tab capture is available;
    // remote transmission of the redacted screenshot still requires explicit remoteVisionConsent.
    let screenshotPayload: ImagePayload | undefined;
    let ocrRegionsPayload: OCRRegion[] | undefined;
    const isConsentGranted = await getStoredRemoteVisionConsent();

    if (
      payload.includeScreenshot !== false &&
      effectiveAgentSettings.perceptionMode === 'hybrid_vision' &&
      latestSnapshot
    ) {
      const hasRealCaptureApi = typeof chrome !== 'undefined' && Boolean(chrome.tabs?.captureVisibleTab);
      if (hasRealCaptureApi || isConsentGranted) {
        const shotResult = await captureTabScreenshot(targetTabId, latestSnapshot);
        if (shotResult.ok && shotResult.screenshot) {
          let localShot = shotResult.screenshot;
          let localLeakageOk = true;
          if (!shotResult.isSimulated && typeof backend.perceiveLocal === 'function') {
            const localPerceive = await backend.perceiveLocal({
              screenshot: localShot,
              elements: context.elements,
            });
            if (localPerceive.ok) {
              if (localPerceive.data.elements.length > 0) {
                context.elements = localPerceive.data.elements;
              }
              if (localPerceive.data.ocr_regions.length > 0) {
                ocrRegionsPayload = localPerceive.data.ocr_regions;
              }
              localLeakageOk = localPerceive.data.leakage_gate_passed;
              if (localPerceive.data.redacted_screenshot) {
                localShot = localPerceive.data.redacted_screenshot;
              }
            }
          }
          if (isConsentGranted && localLeakageOk) {
            screenshotPayload = localShot;
            context.image_included = true;
          }
        }
      }
    }

    // 6. Transmission boundary: re-verify independent stored text & screenshot consents immediately before backend call.
    // If user revoked screenshot consent after capture or if consent is absent, remove screenshot and proceed DOM-only.
    // If user explicitly requires cloud-assisted mode without text consent, fail closed.
    const [recheckedConsent, textGate] = await Promise.all([
      getStoredRemoteVisionConsent(),
      enforceCloudTextGate(backend),
    ]);

    if (!textGate.allowed) {
      return {
        success: false,
        taskId,
        stage: 'PROTECT',
        message: textGate.reason || 'Cloud reasoning blocked: text context consent is not granted.',
        executionStatus: 'PRIVACY_REJECTED',
        error: 'TEXT_CONSENT_REQUIRED',
      };
    }

    if (!recheckedConsent || !isConsentGranted) {
      // Explicit consent is missing, false, or revoked: strip image payload and proceed DOM-only
      screenshotPayload = undefined;
      context.image_included = false;
    }

    // 7. Build canonical ReasoningRequest
    const reasoningRequest: ReasoningRequest = {
      conversation_id: conversationId,
      task_id: taskId,
      target_tab_id: targetTabId.toString(),
      task: task.trim(),
      context,
      screenshot: screenshotPayload || null,
      ocr_regions: ocrRegionsPayload || null,
      generation: latestSnapshot?.generationId || 1,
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

    // 7. Client-Side Untrusted Action Validation & Grounding
    const validation = ActionProposalValidator.validate(
      proposal,
      context,
      latestSnapshot,
      explicitAgentSettings
        ? { agentSettings: explicitAgentSettings, currentUrl: context.url_sanitized }
        : undefined
    );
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

    // 8. Grounding overlay: highlight element if proposed and overlay is enabled
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      if (
        effectiveAgentSettings.visualHighlightOverlay &&
        proposal.element_id !== undefined &&
        proposal.element_id !== null
      ) {
        chrome.tabs.sendMessage(tabNum, {
          type: 'HIGHLIGHT_ELEMENT',
          payload: { elementId: proposal.element_id, label: `Action: ${proposal.action.toUpperCase()}` },
        });
      } else if (!effectiveAgentSettings.visualHighlightOverlay) {
        chrome.tabs.sendMessage(tabNum, { type: 'CLEAR_OVERLAY', payload: { tabId: tabNum } });
      }
    }

    // 9. Cache proposal in pendingProposals for execution via EXECUTE_ACTION or CONFIRM_ACTION
    const activeSnapshot: PerceptionSnapshot = latestSnapshot || {
      snapshotId: `snap_${Date.now()}_sim_${targetTabId}`,
      generationId: 1,
      tabId: tabNum,
      url: context.url_sanitized,
      urlSanitized: context.url_sanitized,
      title: context.page_title,
      elements: context.elements.map((e) => ({
        id: e.id,
        type: e.type,
        label: e.label ?? null,
        value: e.value ?? null,
        isInteractive: true,
        isVisible: true,
        isEnabled: true,
      })),
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    if (proposal.action_id) {
      pendingProposals.set(proposal.action_id, {
        proposal,
        tabId: tabNum,
        snapshot: activeSnapshot,
      });
    }

    // 10. Auto-execute only for non-consequential actions from privileged extension UI;
    // NEVER trust caller-supplied userConfirmed or bypass confirmation gates.
    const effectiveAutoExecute =
      payload.autoExecute === true && isPrivilegedExtensionSender(sender);
    const effectiveUserConfirmed = false;

    if (effectiveAutoExecute) {
      if (validation.requiresUserConfirmation && !effectiveUserConfirmed) {
        const confirmationMessage = validation.blockedByDomainRule
          ? `Site rule for '${validation.blockedByDomainRule}' requires your confirmation before acting.`
          : `Proposed consequential action '${proposal.action}'. Awaiting user confirmation before execution.`;
        return {
          success: true,
          taskId,
          stage: 'ACT',
          actionProposal: proposal,
          provider: result.data.provider,
          confidence: proposal.confidence,
          message: confirmationMessage,
          executionStatus: 'AWAITING_CONFIRMATION',
          details: {
            snapshotId: activeSnapshot.snapshotId,
            generationId: activeSnapshot.generationId,
            elementsCount: context.elements.length,
            redactedTokensCount: activeSnapshot.redactedTokensCount ?? 0,
            requiresConfirmation: true,
            blockedByDomainRule: validation.blockedByDomainRule,
          },
        };
      }

      const execResult = await executeTabAction(tabNum, proposal, activeSnapshot, {
        userConfirmed: effectiveUserConfirmed,
        highlightOverlay: effectiveAgentSettings.visualHighlightOverlay,
      });

      if (!execResult.success || execResult.executionStatus !== 'EXECUTED_UNVERIFIED') {
        return {
          success: execResult.success,
          taskId,
          stage: 'ACT',
          actionProposal: proposal,
          provider: result.data.provider,
          confidence: proposal.confidence,
          message: execResult.message,
          executionStatus: execResult.executionStatus,
          error: execResult.success ? undefined : execResult.code,
          details: {
            snapshotId: activeSnapshot.snapshotId,
            generationId: activeSnapshot.generationId,
            executedAt: execResult.executedAt,
          },
        };
      }

      // Independent post-action verification step
      const verification = await verifyTabAction(tabNum, proposal, activeSnapshot, {
        taskId,
        retryCount: 0,
      });

      if (verification.isVerified) {
        if (proposal.action === 'done') {
          const taskComp = await verifyTabTaskCompletion(
            tabNum,
            taskId,
            payload.criteria || [],
            [verification]
          );

          return {
            success: taskComp.isComplete,
            taskId,
            stage: 'VERIFY',
            actionProposal: proposal,
            provider: result.data.provider,
            confidence: proposal.confidence,
            message: taskComp.explanation,
            executionStatus: taskComp.status === 'TASK_COMPLETED' ? 'TASK_COMPLETED' : 'EXECUTED_UNVERIFIED',
            verificationStatus: verification.status,
            verification,
            taskCompletion: taskComp,
            details: {
              snapshotId: activeSnapshot.snapshotId,
              generationId: activeSnapshot.generationId,
              verifiedAt: verification.verifiedAt,
            },
          };
        }

        return {
          success: true,
          taskId,
          stage: 'VERIFY',
          actionProposal: proposal,
          provider: result.data.provider,
          confidence: proposal.confidence,
          message: `${execResult.message} ✓ ${verification.explanation}`,
          executionStatus: 'VERIFIED',
          verificationStatus: 'VERIFIED',
          verification,
          details: {
            snapshotId: activeSnapshot.snapshotId,
            generationId: activeSnapshot.generationId,
            verifiedAt: verification.verifiedAt,
          },
        };
      }

      // If verification failed and action is eligible for self-correction recovery
      if (verification.retryEligible) {
        const recoveryResult = await recoverTabAction(tabNum, proposal, activeSnapshot, 0, {
          userConfirmed: effectiveUserConfirmed,
          criteria: payload.criteria,
        });

        if (recoveryResult.recoveryAttempted && recoveryResult.verification?.isVerified) {
          return {
            success: true,
            taskId,
            stage: 'VERIFY',
            actionProposal: recoveryResult.recoveredProposal || proposal,
            provider: result.data.provider,
            confidence: recoveryResult.recoveredProposal?.confidence ?? proposal.confidence,
            message: recoveryResult.explanation,
            executionStatus: 'VERIFIED',
            verificationStatus: 'VERIFIED',
            verification: recoveryResult.verification,
            details: {
              snapshotId: activeSnapshot.snapshotId,
              generationId: activeSnapshot.generationId,
              recoveryAttempted: true,
            },
          };
        }
      }

      // Verification failed
      return {
        success: false,
        taskId,
        stage: 'VERIFY',
        actionProposal: proposal,
        provider: result.data.provider,
        confidence: proposal.confidence,
        message: `Action executed but verification failed: ${verification.explanation}`,
        executionStatus: 'VERIFICATION_FAILED',
        verificationStatus: 'VERIFICATION_FAILED',
        verification,
        error: verification.reasonCode,
        details: {
          snapshotId: activeSnapshot.snapshotId,
          generationId: activeSnapshot.generationId,
          retryEligible: verification.retryEligible,
          reasonCode: verification.reasonCode,
        },
      };
    }

    // 11. Default: Truthful Proposal Status Reporting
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
      screenshotAttached: screenshotPayload !== undefined,
      ocrDetectedCount: ocrRegionsPayload?.length,
      executionStatus: validation.requiresUserConfirmation
        ? 'AWAITING_CONFIRMATION'
        : 'PROPOSED_NOT_EXECUTED',
      details: {
        snapshotId: latestSnapshot?.snapshotId,
        generationId: latestSnapshot?.generationId,
        elementsCount: context.elements.length,
        redactedTokensCount: latestSnapshot?.redactedTokensCount ?? 0,
        requiresConfirmation: validation.requiresUserConfirmation,
      },
    };
  } finally {
    // Discard ephemeral snapshots immediately after response completes
    if (
      privacySettings.retentionMode === 'ephemeral' &&
      typeof chrome !== 'undefined' &&
      Boolean(chrome.tabs?.get)
    ) {
      tabSnapshots.delete(targetTabId);
      tabSnapshots.delete(tabNum);
    }
    // Release tab lock
    lockedTabs.delete(targetTabId);
    activeSessions.delete(taskId);
  }
}

// Register service worker listeners in Chromium extension environment
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message, undefined, sender)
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

// Broadcast orchestration progress updates and guard tab closure/navigation
if (typeof chrome !== 'undefined' && chrome.runtime) {
  const orchestrator = AgentOrchestrator.getInstance();
  orchestrator.onProgress((event) => {
    if (chrome.runtime.sendMessage) {
      try {
        const res = chrome.runtime.sendMessage({
          type: 'ORCHESTRATION_PROGRESS',
          payload: event,
        });
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          (res as Promise<unknown>).catch(() => {
            // Sidepanel might not be open; ignore
          });
        }
      } catch {
        // Ignore broadcast failure
      }
    }
  });

  if (chrome.tabs?.onRemoved) {
    chrome.tabs.onRemoved.addListener((tabId) => {
      tabSnapshots.delete(tabId);
      void orchestrator.handleTabRemoved(tabId);
    });
  }

  if (chrome.tabs?.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.url) {
        void orchestrator.handleTabNavigated(tabId, changeInfo.url);
      }
    });
  }
}
