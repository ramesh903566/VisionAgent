import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  captureTabScreenshot,
  handleMessage,
  isSensitiveElementForMasking,
  maskSensitiveScreenshotRegions,
  tabSnapshots,
  getStoredRemoteVisionConsent,
  setStoredRemoteVisionConsent,
  STORAGE_KEY_REMOTE_VISION_CONSENT,
} from '../../extension/background/service-worker';
import {
  PerceptionSnapshot,
  ReasoningResponse,
  TaskExecutionResult,
  ImagePayload,
} from '../../extension/shared/types';
import { BackendClient } from '../../extension/shared/backend-client';

describe('Browser Screenshot Capture Pipeline', () => {
  let simulatedStorage: Record<string, any> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    simulatedStorage = {};
    (globalThis as any).chrome = {
      ...(globalThis as any).chrome,
      storage: {
        local: {
          get: vi.fn((keys: string[] | null, callback?: (result: any) => void) => {
            const result: Record<string, any> = {};
            if (!keys) {
              Object.assign(result, simulatedStorage);
            } else {
              for (const k of keys) {
                if (k in simulatedStorage) {
                  result[k] = simulatedStorage[k];
                }
              }
            }
            if (callback) {
              callback(result);
              return;
            }
            return Promise.resolve(result);
          }),
          set: vi.fn((items: Record<string, any>, callback?: () => void) => {
            Object.assign(simulatedStorage, items);
            if (callback) {
              callback();
              return;
            }
            return Promise.resolve();
          }),
          clear: vi.fn(async () => {
            simulatedStorage = {};
          }),
        },
      },
      runtime: {
        lastError: null,
      },
    };
  });

  it('captures active tab screenshot with valid image metadata', async () => {
    const mockSnapshot: PerceptionSnapshot = {
      snapshotId: 'snap_123',
      generationId: 5,
      tabId: 101,
      url: 'https://example.com',
      urlSanitized: 'https://example.com',
      title: 'Example Page',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    const res = await captureTabScreenshot(101, mockSnapshot);
    expect(res.ok).toBe(true);
    expect(res.screenshot).toBeDefined();
    expect(res.screenshot?.data_base64).toBeDefined();
    expect(res.screenshot?.mime_type).toBe('image/png');
    expect(res.screenshot?.width).toBe(1280);
    expect(res.screenshot?.height).toBe(800);
    expect(res.screenshot?.generation).toBe(5);
  });

  it('fails closed when attempting screenshot on restricted chrome:// page', async () => {
    // Mock chrome.tabs.get returning restricted URL
    const originalChrome = (globalThis as any).chrome;
    (globalThis as any).chrome = {
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 99, url: 'chrome://settings', windowId: 1 }),
        captureVisibleTab: vi.fn(),
      },
      runtime: { lastError: null },
    };

    const res = await captureTabScreenshot(99);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('RESTRICTED_URL');
    expect(res.error).toContain('restricted');

    (globalThis as any).chrome = originalChrome;
  });

  it('detects and rejects capture if active tab switches mid-capture', async () => {
    const originalChrome = (globalThis as any).chrome;
    (globalThis as any).chrome = {
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 10, url: 'https://example.com/app', windowId: 1, width: 1280, height: 800 }),
        captureVisibleTab: vi.fn((winId, opts, cb) => {
          cb('data:image/jpeg;base64,dGVzdA==');
        }),
        // Active tab switched to tab 99!
        query: vi.fn().mockResolvedValue([{ id: 99 }]),
      },
      runtime: { lastError: null },
    };

    const res = await captureTabScreenshot(10);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('TAB_SWITCHED_DURING_CAPTURE');

    (globalThis as any).chrome = originalChrome;
  });

  it('handles CAPTURE_SCREENSHOT message through service worker dispatcher when consent is granted', async () => {
    await setStoredRemoteVisionConsent(true);
    const res = (await handleMessage({
      type: 'CAPTURE_SCREENSHOT',
      payload: { tabId: 1 },
    })) as any;

    expect(res.ok).toBe(true);
    expect(res.screenshot).toBeDefined();
    expect(res.screenshot.data_base64).toBeDefined();
  });

  it('blocks CAPTURE_SCREENSHOT message through service worker dispatcher when consent is absent', async () => {
    await setStoredRemoteVisionConsent(false);
    const res = (await handleMessage({
      type: 'CAPTURE_SCREENSHOT',
      payload: { tabId: 1 },
    })) as any;

    expect(res.ok).toBe(false);
    expect(res.code).toBe('CONSENT_REQUIRED');
  });

  it('fails closed when snapshot contains sensitive password fields and canvas masking is unavailable', async () => {
    const sensitiveSnapshot: PerceptionSnapshot = {
      snapshotId: 'snap_pwd',
      generationId: 2,
      tabId: 101,
      url: 'https://example.com/login',
      urlSanitized: 'https://example.com/login',
      title: 'Login Page',
      elements: [
        {
          id: 1,
          type: 'password',
          isSensitive: true,
          piiType: 'password',
          label: 'Password',
          bbox: { x: 100, y: 200, width: 250, height: 40 },
          isVisible: true,
          isEnabled: true,
          isInteractive: true,
        },
      ],
      redactedTokensCount: 1,
      capturedAt: Date.now(),
    };

    const res = await captureTabScreenshot(101, sensitiveSnapshot);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('UNMASKED_SENSITIVE_CONTENT');
    expect(res.error).toContain('Sensitive fields detected');
  });

  it('fails closed when sensitive element has missing or zero bounding box coordinates', async () => {
    const missingBoundsSnapshot: PerceptionSnapshot = {
      snapshotId: 'snap_pwd_missing_bbox',
      generationId: 2,
      tabId: 101,
      url: 'https://example.com/login',
      urlSanitized: 'https://example.com/login',
      title: 'Login Page',
      elements: [
        {
          id: 1,
          type: 'password',
          isSensitive: true,
          piiType: 'password',
          label: 'Password',
          bbox: { x: 0, y: 0, width: 0, height: 0 }, // Zero bounds
          isVisible: true,
          isEnabled: true,
          isInteractive: true,
        },
      ],
      redactedTokensCount: 1,
      capturedAt: Date.now(),
    };

    const res = await captureTabScreenshot(101, missingBoundsSnapshot);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('UNMASKED_SENSITIVE_CONTENT');
    expect(res.error).toContain('invalid or missing bounds');
  });

  it('fails closed when cross-tab snapshot correlation mismatch occurs', async () => {
    const mismatchedSnapshot: PerceptionSnapshot = {
      snapshotId: 'snap_tab2',
      generationId: 1,
      tabId: 2, // Belongs to tab 2
      url: 'https://example.com/profile',
      urlSanitized: 'https://example.com/profile',
      title: 'Profile',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    // Attempt to capture tab 1 using snapshot from tab 2
    const res = await captureTabScreenshot(1, mismatchedSnapshot);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('TAB_MISMATCH');
    expect(res.error).toContain('Cross-tab capture rejected');
  });

  it('recognizes [PROTECTED_PASSWORD] and sensitive labels even without isSensitive flag', async () => {
    const protectedValSnap: PerceptionSnapshot = {
      snapshotId: 'snap_prot_val',
      generationId: 1,
      tabId: 101,
      url: 'https://example.com/auth',
      urlSanitized: 'https://example.com/auth',
      title: 'Auth',
      elements: [
        {
          id: 1,
          type: 'input',
          label: 'Passcode',
          value: '[PROTECTED_PASSWORD]',
          bbox: { x: 10, y: 20, width: 100, height: 30 },
          isVisible: true,
          isEnabled: true,
          isInteractive: true,
        },
      ],
      redactedTokensCount: 1,
      capturedAt: Date.now(),
    };
    expect(isSensitiveElementForMasking(protectedValSnap.elements[0])).toBe(true);

    // Without OffscreenCanvas, fails closed rather than passing unmasked screenshot
    const res1 = await maskSensitiveScreenshotRegions('data:image/png;base64,dGVzdA==', protectedValSnap);
    expect(res1.ok).toBe(false);
    expect(res1.code).toBe('UNMASKED_SENSITIVE_CONTENT');

    const sensitiveLabelSnap: PerceptionSnapshot = {
      ...protectedValSnap,
      elements: [
        {
          id: 2,
          type: 'input',
          label: 'Enter 6-digit OTP verification code',
          value: null,
          bbox: { x: 10, y: 80, width: 100, height: 30 },
          isVisible: true,
          isEnabled: true,
          isInteractive: true,
        },
      ],
    };
    expect(isSensitiveElementForMasking(sensitiveLabelSnap.elements[0])).toBe(true);
    const res2 = await maskSensitiveScreenshotRegions('data:image/png;base64,dGVzdA==', sensitiveLabelSnap);
    expect(res2.ok).toBe(false);
    expect(res2.code).toBe('UNMASKED_SENSITIVE_CONTENT');
  });

  it('scales masking coordinates by devicePixelRatio / bitmap dimensions and verifies black pixels', async () => {
    const fillRectCalls: Array<[number, number, number, number]> = [];
    const getImageDataCalls: Array<[number, number, number, number]> = [];

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return {
          fillStyle: '#000000',
          drawImage: vi.fn(),
          fillRect: (x: number, y: number, w: number, h: number) => {
            fillRectCalls.push([x, y, w, h]);
          },
          getImageData: (x: number, y: number, w: number, h: number) => {
            getImageDataCalls.push([x, y, w, h]);
            // Return black RGBA pixels
            return { data: new Uint8ClampedArray(w * h * 4) };
          },
        };
      }
      async convertToBlob() {
        return new Blob(['masked'], { type: 'image/jpeg' });
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2560, height: 1600 }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => new Blob(['orig']) }));
    vi.stubGlobal(
      'FileReader',
      class {
        result: string | null = null;
        onloadend: (() => void) | null = null;
        readAsDataURL() {
          this.result = 'data:image/jpeg;base64,bWFza2Vk';
          this.onloadend?.();
        }
      }
    );

    const dprSnap: PerceptionSnapshot = {
      snapshotId: 'snap_dpr2',
      generationId: 1,
      tabId: 101,
      url: 'https://example.com/login',
      urlSanitized: 'https://example.com/login',
      title: 'Login',
      viewport: { width: 1280, height: 800, devicePixelRatio: 2 },
      elements: [
        {
          id: 1,
          type: 'input',
          label: 'Password',
          value: '[PROTECTED_PASSWORD]',
          isSensitive: true,
          piiType: 'password',
          bbox: { x: 100, y: 200, width: 250, height: 40 },
          isVisible: true,
          isEnabled: true,
          isInteractive: true,
          attributes: { tag: 'input', inputType: 'password' },
        },
      ],
      redactedTokensCount: 1,
      capturedAt: Date.now(),
    };

    const res = await maskSensitiveScreenshotRegions('data:image/png;base64,orig', dprSnap);
    expect(res.ok).toBe(true);
    expect(res.maskedApplied).toBe(true);
    expect(res.maskedRegionsCount).toBe(1);
    // Coordinates scaled by 2x (2560/1280 = 2, 1600/800 = 2)
    expect(fillRectCalls[0]).toEqual([200, 400, 500, 80]);
    expect(getImageDataCalls[0]).toEqual([200, 400, 500, 80]);

    vi.unstubAllGlobals();
  });
});

describe('Remote Vision Consent Enforcement Boundary', () => {
  let mockBackend: BackendClient;
  let simulatedStorage: Record<string, any> = {};

  const mockProposal: ReasoningResponse = {
    action_id: 'act-test-1',
    action: 'click',
    element_id: 1,
    confidence: 0.95,
    reason: 'Click element',
    provider: 'gemini',
    created_at: new Date().toISOString(),
  };

  const sampleSnapshot: PerceptionSnapshot = {
    snapshotId: 'snap_consent_test',
    generationId: 1,
    tabId: 1,
    url: 'https://example.com/form',
    urlSanitized: 'https://example.com/form',
    title: 'Consent Test Page',
    elements: [
      {
        id: 1,
        type: 'button',
        label: 'Submit',
        isVisible: true,
        isEnabled: true,
        isInteractive: true,
      },
    ],
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    simulatedStorage = {};
    tabSnapshots.set(1, sampleSnapshot);
    mockBackend = new BackendClient();

    // Mock chrome.storage.local to test extension storage boundary
    (globalThis as any).chrome = {
      ...(globalThis as any).chrome,
      storage: {
        local: {
          get: vi.fn((keys: string[] | null, callback?: (result: any) => void) => {
            const result: Record<string, any> = {};
            if (!keys) {
              Object.assign(result, simulatedStorage);
            } else {
              for (const k of keys) {
                if (k in simulatedStorage) {
                  result[k] = simulatedStorage[k];
                }
              }
            }
            if (callback) {
              callback(result);
              return;
            }
            return Promise.resolve(result);
          }),
          set: vi.fn((items: Record<string, any>, callback?: () => void) => {
            Object.assign(simulatedStorage, items);
            if (callback) {
              callback();
              return;
            }
            return Promise.resolve();
          }),
          clear: vi.fn(async () => {
            simulatedStorage = {};
          }),
        },
      },
      runtime: {
        lastError: null,
      },
    };
  });

  it('fresh installation with no consent setting: blocks screenshot capture and transmission, proceeds DOM-only', async () => {
    // simulatedStorage has no entry for STORAGE_KEY_REMOTE_VISION_CONSENT
    expect(simulatedStorage[STORAGE_KEY_REMOTE_VISION_CONSENT]).toBeUndefined();
    expect(await getStoredRemoteVisionConsent()).toBe(false);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    // Test message dispatched over runtime messaging (pure JSON serialized)
    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Submit form on fresh install',
        includeScreenshot: true,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(false);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('explicit opt-in: captures and transmits screenshot payload when consent is true in storage', async () => {
    // Explicit opt-in via storage
    await setStoredRemoteVisionConsent(true);
    expect(await getStoredRemoteVisionConsent()).toBe(true);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Submit form with explicit opt-in',
        includeScreenshot: true,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(true);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeDefined();
    expect(capturedRequest.screenshot.data_base64).toBeDefined();
    expect(capturedRequest.context.image_included).toBe(true);
  });

  it('explicit opt-out: blocks screenshot capture and transmission when consent is explicitly false', async () => {
    // Explicit opt-out stored in extension storage
    await setStoredRemoteVisionConsent(false);
    expect(await getStoredRemoteVisionConsent()).toBe(false);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Submit form with explicit opt-out',
        includeScreenshot: true,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(false);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('revocation after capture but before transmission: strips screenshot and proceeds DOM-only', async () => {
    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    // Start with consent = true (allowed during capture)
    simulatedStorage[STORAGE_KEY_REMOTE_VISION_CONSENT] = true;

    // Simulate user revoking consent in storage immediately upon capture completion
    let storageQueries = 0;
    const originalGet = (globalThis as any).chrome.storage.local.get;
    (globalThis as any).chrome.storage.local.get = vi.fn((keys: string[] | null, cb?: any) => {
      storageQueries++;
      if (storageQueries > 1) {
        // Transmission boundary recheck: user revoked consent!
        simulatedStorage[STORAGE_KEY_REMOTE_VISION_CONSENT] = false;
      }
      return originalGet(keys, cb);
    });

    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Submit task with mid-workflow revocation',
        includeScreenshot: true,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(false);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('message forgery: ignores consentToRemoteVision: true injected in message when storage is false', async () => {
    // Authoritative storage says NO consent
    await setStoredRemoteVisionConsent(false);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    // Caller attempts message forgery by passing consentToRemoteVision: true in message payload
    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Forged consent attack',
        includeScreenshot: true,
        consentToRemoteVision: true, // Should be ignored because storage is authority!
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(false);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('image injection: strips pre-supplied screenshot when storage consent is absent', async () => {
    await setStoredRemoteVisionConsent(false);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    const unconsentedImage: ImagePayload = {
      mime_type: 'image/jpeg',
      data_base64: 'dGVzdA==',
      width: 1280,
      height: 800,
      tab_id: '1',
    };

    // Caller attempts to inject a pre-supplied screenshot without storage consent
    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Submit task with injected screenshot',
        screenshot: unconsentedImage,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.screenshotAttached).toBe(false);
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('DIRECT_REASON path: strips unconsented screenshot when storage consent is absent', async () => {
    await setStoredRemoteVisionConsent(false);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    const unconsentedImage: ImagePayload = {
      mime_type: 'image/jpeg',
      data_base64: 'dGVzdA==',
      width: 1280,
      height: 800,
      tab_id: '1',
    };

    const rawMessage = {
      type: 'DIRECT_REASON' as const,
      payload: {
        request: {
          conversation_id: '123e4567-e89b-12d3-a456-426614174000',
          task_id: '123e4567-e89b-12d3-a456-426614174001',
          target_tab_id: '1',
          task: 'Direct reasoning test without consent',
          context: { page_title: 'Test', url_sanitized: 'https://example.com', elements: [] },
          screenshot: unconsentedImage,
        },
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    await handleMessage(serializedMessage, mockBackend);

    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeNull();
    expect(capturedRequest.context.image_included).toBe(false);
  });

  it('DIRECT_REASON path: preserves screenshot when consent is granted in storage', async () => {
    await setStoredRemoteVisionConsent(true);

    let capturedRequest: any = null;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequest = req;
      return { ok: true, data: mockProposal };
    });

    const validImage: ImagePayload = {
      mime_type: 'image/jpeg',
      data_base64: 'dGVzdA==',
      width: 1280,
      height: 800,
      tab_id: '1',
    };

    const rawMessage = {
      type: 'DIRECT_REASON' as const,
      payload: {
        request: {
          conversation_id: '123e4567-e89b-12d3-a456-426614174000',
          task_id: '123e4567-e89b-12d3-a456-426614174001',
          target_tab_id: '1',
          task: 'Direct reasoning test with consent',
          context: { page_title: 'Test', url_sanitized: 'https://example.com', elements: [] },
          screenshot: validImage,
        },
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    await handleMessage(serializedMessage, mockBackend);

    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.screenshot).toBeDefined();
    expect(capturedRequest.screenshot.data_base64).toBe('dGVzdA==');
  });

  it('service worker restart and persisted consent behavior', async () => {
    // 1. Extension UI sets consent via SET_REMOTE_VISION_CONSENT message
    const setMessage = {
      type: 'SET_REMOTE_VISION_CONSENT' as const,
      payload: { consent: true },
    };
    const setRes = (await handleMessage(JSON.parse(JSON.stringify(setMessage)))) as any;
    expect(setRes.success).toBe(true);
    expect(setRes.consent).toBe(true);

    // 2. Simulate worker termination / restart: memory reset, persistent storage remains
    expect(simulatedStorage[STORAGE_KEY_REMOTE_VISION_CONSENT]).toBe(true);

    // 3. Worker reads consent on new startup
    const consentOnRestart = await getStoredRemoteVisionConsent();
    expect(consentOnRestart).toBe(true);

    // 4. UI queries GET_REMOTE_VISION_CONSENT on fresh panel open
    const getMessage = { type: 'GET_REMOTE_VISION_CONSENT' as const };
    const getRes = (await handleMessage(JSON.parse(JSON.stringify(getMessage)))) as any;
    expect(getRes.success).toBe(true);
    expect(getRes.consent).toBe(true);

    // 5. User revokes consent in UI
    const revokeMessage = {
      type: 'SET_REMOTE_VISION_CONSENT' as const,
      payload: { consent: false },
    };
    const revokeRes = (await handleMessage(JSON.parse(JSON.stringify(revokeMessage)))) as any;
    expect(revokeRes.success).toBe(true);
    expect(revokeRes.consent).toBe(false);
    expect(await getStoredRemoteVisionConsent()).toBe(false);
  });

  it('DOM-only reasoning continues safely when consent is absent', async () => {
    await setStoredRemoteVisionConsent(false);

    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: mockProposal,
    });

    const rawMessage = {
      type: 'SUBMIT_TASK' as const,
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174001',
        targetTabId: 1,
        task: 'Click the submit button using DOM only',
        includeScreenshot: false,
      },
    };
    const serializedMessage = JSON.parse(JSON.stringify(rawMessage));

    const result = (await handleMessage(serializedMessage, mockBackend)) as TaskExecutionResult;

    expect(result.success).toBe(true);
    expect(result.executionStatus).toBe('PROPOSED_NOT_EXECUTED');
    expect(result.actionProposal?.action).toBe('click');
    expect(result.actionProposal?.element_id).toBe(1);
  });
});
