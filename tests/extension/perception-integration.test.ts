import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { handleContentMessage } from '../../extension/content/content-script';
import { ActionProposalValidator } from '../../extension/shared/action-validator';
import {
  handleMessage,
  isRestrictedUrl,
} from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import {
  ActionProposal,
  ExtensionMessage,
  PerceptionResult,
  ReasoningResponse,
  TaskExecutionResult,
  toSanitizedContext,
} from '../../extension/shared/types';
import { TokenVault } from '../../extension/shared/privacy-pipeline';

describe('Perception Integration & Action Grounding', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
    vi.restoreAllMocks();
  });

  describe('Restricted Page Detection', () => {
    it('identifies internal browser URLs as restricted', () => {
      expect(isRestrictedUrl('chrome://extensions/')).toBe(true);
      expect(isRestrictedUrl('chrome-extension://abcdef123/options.html')).toBe(true);
      expect(isRestrictedUrl('edge://settings')).toBe(true);
      expect(isRestrictedUrl('about:blank')).toBe(true);
      expect(isRestrictedUrl('view-source:https://example.com')).toBe(true);
      expect(isRestrictedUrl('https://chromewebstore.google.com/detail/123')).toBe(true);

      expect(isRestrictedUrl('https://github.com/swaroop-bh/VisionAgent')).toBe(false);
      expect(isRestrictedUrl('http://localhost:3000')).toBe(false);
    });
  });

  describe('Content Script Message Dispatcher', () => {
    it('responds to PING_CONTENT with status ok and page metadata', () => {
      const dom = new JSDOM('<!DOCTYPE html><html><head><title>Test Tab</title></head><body></body></html>', {
        url: 'https://example.com/test',
      });
      vi.stubGlobal('window', dom.window);
      vi.stubGlobal('document', dom.window.document);

      let response: unknown;
      const handled = handleContentMessage({ type: 'PING_CONTENT' }, (res) => {
        response = res;
      });

      expect(handled).toBe(false);
      expect(response).toEqual({
        status: 'ok',
        url: 'https://example.com/test',
        title: 'Test Tab',
      });
    });

    it('responds to INSPECT_PAGE with a fresh PerceptionSnapshot', () => {
      const html = `
        <!DOCTYPE html>
        <html>
          <head><title>Interactive Checkout</title></head>
          <body>
            <button id="pay-btn">Complete Payment</button>
          </body>
        </html>
      `;
      const dom = new JSDOM(html, { url: 'https://shop.example.com/checkout' });
      vi.stubGlobal('window', dom.window);
      vi.stubGlobal('document', dom.window.document);

      let response: PerceptionResult | undefined;
      handleContentMessage({ type: 'INSPECT_PAGE', payload: { tabId: 10 } }, (res) => {
        response = res as PerceptionResult;
      });

      expect(response).toBeDefined();
      expect(response?.ok).toBe(true);
      if (response?.ok) {
        expect(response.snapshot.title).toBe('Interactive Checkout');
        expect(response.snapshot.elements.length).toBe(1);
        expect(response.snapshot.elements[0].label).toBe('Complete Payment');
      }
    });
  });

  describe('Action Grounding with Snapshot', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <button id="btn-submit">Submit</button>
          <button id="btn-disabled" disabled>Disabled Action</button>
        </body>
      </html>
    `;
    const dom = new JSDOM(html, { url: 'https://example.com/grounding' });
    const snapshot = DOMPerceiver.captureSnapshot(1, dom.window.document);
    const context = toSanitizedContext(snapshot);

    it('accepts proposal targeting an enabled element in the snapshot', () => {
      const proposal: ActionProposal = {
        action_id: 'act-valid',
        action: 'click',
        element_id: 1, // btn-submit (enabled)
        confidence: 0.95,
      };

      const res = ActionProposalValidator.validate(proposal, context, snapshot);
      expect(res.valid).toBe(true);
      expect(res.matchedElement?.id).toBe(1);
      expect(res.matchedElement?.isEnabled).toBe(true);
    });

    it('rejects proposal targeting a disabled element in the snapshot', () => {
      const proposal: ActionProposal = {
        action_id: 'act-disabled',
        action: 'click',
        element_id: 2, // btn-disabled
        confidence: 0.9,
      };

      const res = ActionProposalValidator.validate(proposal, context, snapshot);
      expect(res.valid).toBe(false);
      expect(res.code).toBe('DISABLED_ELEMENT');
      expect(res.error).toContain('disabled');
    });

    it('rejects proposal targeting an element ID absent from the snapshot', () => {
      const proposal: ActionProposal = {
        action_id: 'act-absent',
        action: 'click',
        element_id: 999, // Absent
        confidence: 0.8,
      };

      const res = ActionProposalValidator.validate(proposal, context, snapshot);
      expect(res.valid).toBe(false);
      expect(res.code).toBe('ELEMENT_NOT_FOUND');
    });
  });

  describe('Service Worker Perception Orchestration', () => {
    it('executes full perception to backend proposal workflow and returns snapshot details', async () => {
      const backend = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
      const mockReasonResponse: ReasoningResponse = {
        action_id: 'act-uuid-grounded',
        action: 'click',
        element_id: 1,
        confidence: 0.95,
        reason: 'Click the submit button identified in perception snapshot',
        provider: 'rule',
        created_at: new Date().toISOString(),
      };

      vi.spyOn(backend, 'reason').mockResolvedValue({
        ok: true,
        data: mockReasonResponse,
      });

      const message: ExtensionMessage = {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174099',
          targetTabId: 'tab-integration-1',
          task: 'Click the submit button',
        },
      };

      const result = (await handleMessage(message, backend)) as TaskExecutionResult;

      expect(result.success).toBe(true);
      expect(result.stage).toBe('ACT');
      expect(result.executionStatus).toBe('PROPOSED_NOT_EXECUTED');
      expect(result.actionProposal?.action).toBe('click');
      expect(result.actionProposal?.element_id).toBe(1);
      expect(result.details?.elementsCount).toBeGreaterThan(0);
      expect(result.details?.snapshotId).toBeDefined();
    });
  });
});
