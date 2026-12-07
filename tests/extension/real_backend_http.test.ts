import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import { BackendClient } from '../../extension/shared/backend-client';
import { ActionProposalValidator } from '../../extension/shared/action-validator';
import { handleMessage } from '../../extension/background/service-worker';
import { ExtensionMessage, ReasoningRequest, SanitizedContext } from '../../extension/shared/types';

describe('Real Live Backend HTTP Integration Test', () => {
  let serverProcess: ChildProcess | undefined;
  const PORT = 8005;
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  let client: BackendClient;

  beforeAll(async () => {
    // 1. Launch real FastAPI backend server
    const uvicornPath = path.resolve(process.cwd(), '.venv/bin/uvicorn');
    serverProcess = spawn(
      uvicornPath,
      ['visionagent_api.main:app', '--host', '127.0.0.1', '--port', PORT.toString()],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PYTHONPATH: path.resolve(process.cwd(), 'backend/src'),
          VISIONAGENT_PROVIDER: 'rule',
        },
        stdio: 'inherit',
      }
    );

    client = new BackendClient({ baseUrl: BASE_URL, timeoutMs: 5000 });

    // 2. Poll until server is healthy and responding
    const startTime = Date.now();
    let isReady = false;

    while (Date.now() - startTime < 8000) {
      try {
        const res = await fetch(`${BASE_URL}/health`);
        if (res.ok) {
          isReady = true;
          break;
        }
      } catch {
        // Wait 200ms before retrying
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    if (!isReady) {
      throw new Error(`FastAPI backend failed to start on ${BASE_URL} within 8 seconds.`);
    }
  }, 10000);

  afterAll(() => {
    if (serverProcess) {
      serverProcess.kill('SIGTERM');
    }
  });

  it('performs a real HTTP GET /health check', async () => {
    const result = await client.getHealth();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe('ok');
      expect(result.data.service).toBe('visionagent-backend');
      expect(result.data.version).toBe('0.1.0');
      expect(result.data.provider).toBe('rule');
      expect(result.data.provider_connected).toBe(true);
      expect(typeof result.data.uptime_seconds).toBe('number');
    }
  });

  it('performs a real HTTP GET /v1/capabilities check', async () => {
    const result = await client.getCapabilities();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.active_provider).toBe('rule');
      expect(result.data.supported_actions).toEqual(
        expect.arrayContaining(['click', 'type', 'scroll', 'select', 'wait', 'done', 'fail', 'ask_user'])
      );
      expect(result.data.supported_element_types).toEqual(
        expect.arrayContaining(['button', 'input', 'link', 'select'])
      );
    }
  });

  it('submits a real POST /v1/reason request and receives a validated ActionProposal from RuleProvider', async () => {
    const context: SanitizedContext = {
      page_title: 'National Scholarship Portal',
      url_sanitized: 'https://scholarships.gov.in/apply',
      elements: [
        { id: 1, type: 'button', label: 'Submit Application', value: null },
        { id: 2, type: 'input', label: 'Applicant Name', value: null },
      ],
      image_included: false,
    };

    const request: ReasoningRequest = {
      conversation_id: '123e4567-e89b-12d3-a456-426614174000',
      task_id: '123e4567-e89b-12d3-a456-426614174001',
      target_tab_id: 'tab-1',
      task: 'Click the submit application button',
      context,
    };

    // Real wire HTTP transmission
    const result = await client.reason(request);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.action).toBe('click');
      expect(result.data.element_id).toBe(1);
      expect(result.data.provider).toBe('rule');
      expect(result.data.confidence).toBeGreaterThan(0.8);

      // Validate proposal against perception context
      const validation = ActionProposalValidator.validate(result.data, context);
      expect(validation.valid).toBe(true);
    }
  });

  it('orchestrates end-to-end task workflow via service worker handleMessage over real HTTP wire', async () => {
    const message: ExtensionMessage = {
      type: 'SUBMIT_TASK',
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174002',
        targetTabId: 'tab-live-10',
        task: 'Click the submit button',
        context: {
          page_title: 'Student Portal',
          url_sanitized: 'https://university.edu/login',
          elements: [
            { id: 1, type: 'button', label: 'Submit', value: null },
          ],
          image_included: false,
        },
      },
    };

    const result = (await handleMessage(message, client)) as any;

    expect(result.success).toBe(true);
    expect(result.stage).toBe('ACT');
    expect(result.provider).toBe('rule');
    expect(result.actionProposal.action).toBe('click');
    expect(result.actionProposal.element_id).toBe(1);
    // Truthful reporting invariant: PROPOSED_NOT_EXECUTED
    expect(result.executionStatus).toBe('PROPOSED_NOT_EXECUTED');
    expect(result.message).toContain('Execution pending local browser executor');
  });

  it('preserves privacy by failing closed before network transmission when sensitive data is present', async () => {
    const leakyMessage: ExtensionMessage = {
      type: 'SUBMIT_TASK',
      payload: {
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174003',
        targetTabId: 'tab-leak-1',
        task: 'Transfer money to user test@bank.com immediately',
      },
    };

    const result = (await handleMessage(leakyMessage, client)) as any;

    expect(result.success).toBe(false);
    expect(result.stage).toBe('PROTECT');
    expect(result.executionStatus).toBe('PRIVACY_REJECTED');
    expect(result.error).toBe('PRIVACY_VIOLATION');
  });

  it('performs real HTTP POST /v1/perceive/local visual detection, OCR, and leakage gate check', async () => {
    const samplePngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAfUlEQVR4nNXOMREAIADEsFL/dn9HBAPXKMjZRpnESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZzESZy/A68uywwDXzN02MoAAAAASUVORK5CYII=';
    const res = await client.perceiveLocal({
      screenshot: {
        mime_type: 'image/png',
        data_base64: samplePngBase64,
        width: 64,
        height: 64,
        tab_id: 'tab-1',
        generation: 1,
      },
      elements: [{ id: 1, type: 'button', label: 'Compose', value: null, bounds: [4, 4, 40, 20] }],
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.ok).toBe(true);
      expect(res.data.leakage_gate_passed).toBe(true);
      expect(res.data.elements.length).toBeGreaterThanOrEqual(1);
    }
  });
});
