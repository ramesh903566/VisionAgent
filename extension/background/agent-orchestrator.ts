/**
 * VisionAgent Autonomous Multi-Step Agent Orchestrator (Milestone 7)
 * Implements the full autonomous closed loop:
 * PLAN -> PERCEIVE -> REASON -> VALIDATE -> EXECUTE -> VERIFY -> REPLAN.
 * Enforces safety boundaries, consequential action gates, execution limits,
 * multi-tab context isolation, and state persistence.
 */

import { ActionProposalValidator } from '../shared/action-validator';
import {
  mergeAgentSettings,
  readStoredAgentSettings,
  readStoredAgentSettingsIfSet,
} from '../shared/agent-settings';
import { BackendClient } from '../shared/backend-client';
import { TaskPlanner } from '../shared/task-planner';
import { TabManager } from './tab-manager';
import {
  DEFAULT_ORCHESTRATION_LIMITS,
  toSanitizedContext,
} from '../shared/types';
import type {
  ActionProposal,
  ActionVerificationResult,
  AgentSettings,
  ImagePayload,
  OCRRegion,
  OrchestrationLimits,
  OrchestrationProgressEvent,
  OrchestratorSession,
  ReasoningRequest,
  SanitizedContext,
} from '../shared/types';
import {
  captureTabPerception,
  captureTabScreenshot,
  enforceCloudTextGate,
  executeTabAction,
  getStoredRemoteVisionConsent,
  verifyTabAction,
  verifyTabTaskCompletion,
} from './service-worker';

export class AgentOrchestrator {
  private static instance: AgentOrchestrator;

  // Active in-memory orchestrator sessions: Map<taskId, OrchestratorSession>
  private sessions = new Map<string, OrchestratorSession>();

  // Progress listeners for UI updates
  private progressListeners = new Set<(event: OrchestrationProgressEvent) => void>();

  private tabManager: TabManager;

  private constructor() {
    this.tabManager = TabManager.getInstance();
  }

  public static getInstance(): AgentOrchestrator {
    if (!AgentOrchestrator.instance) {
      AgentOrchestrator.instance = new AgentOrchestrator();
    }
    return AgentOrchestrator.instance;
  }

  /**
   * Reset in-memory sessions (for testing).
   */
  public reset(): void {
    this.sessions.clear();
    this.progressListeners.clear();
  }

  /**
   * Register a progress event callback for UI updates.
   */
  public onProgress(listener: (event: OrchestrationProgressEvent) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private emitProgress(session: OrchestratorSession, message: string, requiresUserConfirmation = false): void {
    const currentSubgoal = session.plan.subgoals.find((s) => s.id === session.plan.currentSubgoalId);
    const event: OrchestrationProgressEvent = {
      taskId: session.taskId,
      status: session.status,
      plan: session.plan,
      currentSubgoal,
      currentAction: session.currentAction,
      lastVerification: session.lastVerification,
      iteration: session.iteration,
      actionCount: session.actionCount,
      message,
      requiresUserConfirmation,
      reasoningMode: session.reasoningMode,
      localPrivacyModel: session.localPrivacyModel,
      fallbackUsed: session.fallbackUsed,
      fallbackReason: session.fallbackReason,
    };

    for (const listener of this.progressListeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener exceptions
      }
    }
  }

  /**
   * Retrieve an active or cached session.
   */
  public getSession(taskId: string): OrchestratorSession | undefined {
    return this.sessions.get(taskId);
  }

  /**
   * Initialize a new autonomous task orchestration session.
   */
  public async startTask(
    options: {
      conversationId: string;
      taskId: string;
      targetTabId: number | string;
      goal: string;
      limits?: Partial<OrchestrationLimits>;
      isMock?: boolean;
      autoExecute?: boolean;
      agentSettings?: Partial<AgentSettings>;
    },
    backend: BackendClient = new BackendClient()
  ): Promise<OrchestratorSession> {
    const { conversationId, taskId, goal, autoExecute } = options;
    const tabNum = typeof options.targetTabId === 'number' ? options.targetTabId : parseInt(options.targetTabId.toString(), 10);

    // 1. Validate target tab identity
    const tabValidation = await this.tabManager.validateTabIdentity(tabNum);
    if (!tabValidation.valid) {
      throw new Error(`Cannot start task: ${tabValidation.error}`);
    }

    // 2. Acquire exclusive lease on target tab
    const acquired = this.tabManager.acquireTabLease(tabNum, taskId);
    if (!acquired) {
      throw new Error(`Target tab #${tabNum} is currently locked by another active task.`);
    }

    // 3. Create initial task plan bounded by maxRecoveryAttempts and AgentSettings
    const storedAgentSettingsIfSet = await readStoredAgentSettingsIfSet();
    const explicitAgentSettings =
      options.agentSettings || storedAgentSettingsIfSet
        ? mergeAgentSettings({
            ...(storedAgentSettingsIfSet || {}),
            ...(options.agentSettings || {}),
          })
        : undefined;
    const effectiveMaxSteps = explicitAgentSettings?.maxStepsPerTask;
    const limits: OrchestrationLimits = {
      ...DEFAULT_ORCHESTRATION_LIMITS,
      ...(effectiveMaxSteps
        ? { maxIterations: effectiveMaxSteps, maxActions: effectiveMaxSteps }
        : {}),
      ...(options.limits || {}),
    };
    const plan = TaskPlanner.createInitialPlan(
      taskId,
      goal,
      undefined,
      limits.maxRecoveryAttempts
    );

    const session: OrchestratorSession = {
      sessionId: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      taskId,
      conversationId,
      targetTabId: tabNum,
      goal: goal.trim(),
      plan,
      status: 'PLANNING',
      iteration: 0,
      actionCount: 0,
      consecutiveFailures: 0,
      startTime: Date.now(),
      updatedAt: Date.now(),
      limits,
      actionHistory: [],
      agentSettings: explicitAgentSettings,
    };

    this.sessions.set(taskId, session);
    await this.persistSession(session);
    this.emitProgress(session, `Created initial task plan with ${plan.subgoals.length} subgoals.`);

    if (autoExecute !== false) {
      return this.runToCompletion(taskId, backend);
    }

    return session;
  }

  /**
   * Run the autonomous execution loop to completion or until paused/awaiting confirmation.
   */
  public async runToCompletion(
    taskId: string,
    backend: BackendClient = new BackendClient()
  ): Promise<OrchestratorSession> {
    let session = this.sessions.get(taskId);
    if (!session) {
      throw new Error(`Orchestration session for task ${taskId} not found.`);
    }

    while (
      session.status !== 'COMPLETED' &&
      session.status !== 'FAILED' &&
      session.status !== 'CANCELLED' &&
      session.status !== 'PAUSED' &&
      session.status !== 'AWAITING_CONFIRMATION'
    ) {
      session = await this.step(taskId, false, backend);
    }

    return session;
  }

  /**
   * Execute a single autonomous cycle:
   * PERCEIVE -> REASON -> VALIDATE -> EXECUTE -> VERIFY -> REPLAN.
   */
  public async step(
    taskId: string,
    userConfirmed = false,
    backend: BackendClient = new BackendClient()
  ): Promise<OrchestratorSession> {
    const session = this.sessions.get(taskId);
    if (!session) {
      throw new Error(`Orchestration session for task ${taskId} not found.`);
    }

    // Check execution limits
    const limitCheck = this.checkLimits(session);
    if (!limitCheck.withinLimits) {
      session.status = 'FAILED';
      session.error = limitCheck.reason;
      this.tabManager.releaseTabLease(Number(session.targetTabId), session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, `Task halted: ${limitCheck.reason}`);
      return session;
    }

    // If awaiting confirmation and confirmed, resume execution of pending action
    if (session.status === 'AWAITING_CONFIRMATION') {
      if (!userConfirmed) {
        return session; // Still waiting
      }
      return this.resumeConsequentialAction(session, backend);
    }

    session.iteration += 1;
    session.updatedAt = Date.now();

    // 1. Select active subgoal
    const currentSubgoal = TaskPlanner.getNextEligibleSubgoal(session.plan);
    if (!currentSubgoal) {
      const allDone =
        session.plan.subgoals.length > 0 &&
        session.plan.subgoals.every((s) => s.status === 'completed' || s.status === 'skipped');
      if (allDone) {
        session.status = 'COMPLETED';
        session.plan.status = 'completed';
        this.tabManager.releaseTabLease(Number(session.targetTabId), session.taskId);
        await this.persistSession(session);
        this.emitProgress(session, `All subgoals completed successfully!`);
      } else {
        session.status = 'FAILED';
        session.plan.status = 'failed';
        session.error =
          session.error || 'No eligible subgoals remain (plan blocked or recovery limit reached).';
        this.tabManager.releaseTabLease(Number(session.targetTabId), session.taskId);
        await this.persistSession(session);
        this.emitProgress(session, session.error);
      }
      return session;
    }

    session.plan.currentSubgoalId = currentSubgoal.id;
    currentSubgoal.status = 'in_progress';
    session.status = 'PERCEIVING';
    this.emitProgress(session, `Executing subgoal: "${currentSubgoal.description}"`);

    // 2. PERCEIVE: Capture fresh DOM snapshot and optional screenshot
    const tabNum = Number(session.targetTabId);
    const liveAgentSettings = session.agentSettings || (await readStoredAgentSettings());
    const perception = await captureTabPerception(tabNum, {
      autoScrollBelowFold: liveAgentSettings.autoScrollBelowFold,
    });
    if (!perception.ok || !perception.snapshot) {
      session.status = 'FAILED';
      const errMsg = !perception.ok ? perception.error : 'Snapshot missing';
      session.error = `Perception failed on tab #${tabNum}: ${errMsg}`;
      this.tabManager.releaseTabLease(tabNum, session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, session.error);
      return session;
    }

    const snapshot = perception.snapshot;
    this.tabManager.setTabSnapshot(tabNum, snapshot);
    const context: SanitizedContext = toSanitizedContext(snapshot);

    // Screen capture + local visual perception & OCR PII redaction
    let screenshotPayload: ImagePayload | undefined;
    let ocrRegionsPayload: OCRRegion[] | undefined;
    const hasConsent = await getStoredRemoteVisionConsent();
    const hasRealCaptureApi = typeof chrome !== 'undefined' && Boolean(chrome.tabs?.captureVisibleTab);
    if (liveAgentSettings.perceptionMode === 'hybrid_vision' && (hasRealCaptureApi || hasConsent)) {
      const shot = await captureTabScreenshot(tabNum, snapshot);
      if (shot.ok && shot.screenshot) {
        let localShot = shot.screenshot;
        let localLeakageOk = true;
        if (!shot.isSimulated && typeof backend.perceiveLocal === 'function') {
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
        if (hasConsent && localLeakageOk) {
          screenshotPayload = localShot;
          context.image_included = true;
        }
      }
    }

    // Re-verify independent stored consents per iteration immediately before transmission
    const [recheckedVisionConsent, textGate] = await Promise.all([
      getStoredRemoteVisionConsent(),
      enforceCloudTextGate(backend),
    ]);

    if (!textGate.allowed) {
      session.status = 'FAILED';
      session.error =
        textGate.reason ||
        'Cloud reasoning blocked: sanitized text context consent is not granted.';
      this.tabManager.releaseTabLease(tabNum, session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, session.error);
      return session;
    }

    if (!recheckedVisionConsent || !hasConsent) {
      screenshotPayload = undefined;
      context.image_included = false;
    }

    // 3. REASON: Formulate prompt and query reasoning provider
    session.status = 'REASONING';
    const lastAction = session.actionHistory.length > 0
      ? session.actionHistory[session.actionHistory.length - 1].proposal
      : undefined;
    const lastFeedback = session.lastVerification?.explanation;

    const reasoningRequest: ReasoningRequest = {
      conversation_id: session.conversationId,
      task_id: session.taskId,
      target_tab_id: String(tabNum),
      task: `High-Level Goal: "${session.goal}". Current Subgoal: "${currentSubgoal.description}". Focus on completing this subgoal.`,
      context,
      screenshot: screenshotPayload || null,
      ocr_regions: ocrRegionsPayload || null,
      generation: snapshot.generationId,
      previous_action: lastAction,
      verification_feedback: lastFeedback,
    };

    const reasonResult = await backend.reason(reasoningRequest);
    if (!reasonResult.ok) {
      session.consecutiveFailures += 1;
      session.error = `Reasoning error: ${reasonResult.error.message}`;
      this.emitProgress(session, session.error);

      if (session.consecutiveFailures >= session.limits.maxConsecutiveFailures) {
        session.status = 'FAILED';
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else {
        // Trigger self-correcting replan
        TaskPlanner.replan(session.plan, snapshot, reasonResult.error.message);
        session.status = 'REPLANNING';
      }
      await this.persistSession(session);
      return session;
    }

    session.reasoningMode = reasonResult.data.reasoning_mode;
    session.localPrivacyModel = reasonResult.data.local_privacy_model ?? undefined;
    session.fallbackUsed = reasonResult.data.fallback_used;
    session.fallbackReason = reasonResult.data.fallback_reason;

    const proposal: ActionProposal = reasonResult.data;
    session.currentAction = proposal;

    // 4. VALIDATE: Zero-trust validation & element grounding
    session.status = 'VALIDATING';
    const validation = ActionProposalValidator.validate(
      proposal,
      context,
      snapshot,
      session.agentSettings
        ? { agentSettings: session.agentSettings, currentUrl: context.url_sanitized }
        : undefined
    );
    if (!validation.valid) {
      session.consecutiveFailures += 1;
      const valError = `Action rejected: ${validation.error}`;
      this.emitProgress(session, valError);

      if (session.consecutiveFailures >= session.limits.maxConsecutiveFailures) {
        session.status = 'FAILED';
        session.error = valError;
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else {
        TaskPlanner.replan(session.plan, snapshot, valError);
        session.status = 'REPLANNING';
      }
      await this.persistSession(session);
      return session;
    }

    // 5. NO-OP LOOP DETECTION: Prevent repeated identical actions without state change
    if (this.detectRepeatedNoop(session, proposal)) {
      session.status = 'FAILED';
      session.error = `Repeated no-op detected: action '${proposal.action}' was proposed ${session.limits.maxNoopThreshold} times without observable effect.`;
      this.tabManager.releaseTabLease(tabNum, session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, session.error);
      return session;
    }

    // 6. CONSEQUENTIAL ACTION SAFETY GATE
    if (validation.requiresUserConfirmation && !userConfirmed) {
      session.status = 'AWAITING_CONFIRMATION';
      session.pendingConsequentialAction = {
        proposal,
        snapshot,
        tabId: tabNum,
      };
      await this.persistSession(session);
      this.emitProgress(
        session,
        validation.blockedByDomainRule
          ? `Site rule for '${validation.blockedByDomainRule}' requires explicit confirmation before acting.`
          : `Proposed consequential action '${proposal.action}'. Explicit user confirmation required.`,
        true
      );
      return session;
    }

    // 7. Terminal Action Handlers: 'done' or 'fail'
    if (proposal.action === 'done') {
      const history = session.actionHistory
        .map((h) => h.verification)
        .filter((v): v is ActionVerificationResult => v !== undefined);

      const doneVerification: ActionVerificationResult = {
        taskId: session.taskId,
        actionId: proposal.action_id,
        action: 'done',
        isVerified: true,
        status: 'VERIFIED',
        executionStatus: 'VERIFIED',
        reasonCode: 'TERMINAL_DONE',
        explanation: proposal.reason || 'Agent signaled task completion.',
        evidence: {
          preSnapshotId: snapshot.snapshotId,
          postSnapshotId: snapshot.snapshotId,
          urlChanged: false,
          titleChanged: false,
          elementStateChanged: false,
          observedChanges: ['Agent declared terminal done state'],
          matchedExpectedOutcome: true,
        },
        retryEligible: false,
        retryCount: 0,
        maxRetries: session.limits.maxRecoveryAttempts,
        verifiedAt: Date.now(),
      };
      history.push(doneVerification);

      const taskComp = await verifyTabTaskCompletion(
        tabNum,
        session.taskId,
        currentSubgoal.successCriteria || [],
        history
      );

      if (taskComp.isComplete) {
        TaskPlanner.updateSubgoalStatus(session.plan, currentSubgoal.id, 'completed', { actionId: proposal.action_id });
        session.status = 'COMPLETED';
        session.plan.status = 'completed';
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else {
        session.consecutiveFailures += 1;
        TaskPlanner.replan(session.plan, snapshot, `Subgoal criteria not yet satisfied: ${taskComp.missingCriteria.join(', ')}`);
        session.status = 'REPLANNING';
      }
      await this.persistSession(session);
      this.emitProgress(session, `Action 'done' evaluated: ${taskComp.explanation}`);
      return session;
    }

    if (proposal.action === 'fail') {
      session.status = 'FAILED';
      session.error = proposal.reason || 'Model concluded task failure.';
      this.tabManager.releaseTabLease(tabNum, session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, `Task failed: ${session.error}`);
      return session;
    }

    // 8. EXECUTE: Enforce active tab & evidence correlation before local dispatch
    const evCorrelation = this.tabManager.validateEvidenceCorrelation(
      tabNum,
      snapshot.tabId,
      this.tabManager.getTabGeneration(tabNum)
    );
    if (!evCorrelation.valid) {
      session.status = 'FAILED';
      session.error = evCorrelation.error || 'Cross-tab or stale evidence rejected before dispatch.';
      this.tabManager.releaseTabLease(tabNum, session.taskId);
      await this.persistSession(session);
      this.emitProgress(session, session.error);
      return session;
    }

    const activeTabCheck = await this.tabManager.validateActiveTabIdentity(tabNum);
    if (!activeTabCheck.valid) {
      session.status = 'PAUSED';
      session.error = activeTabCheck.error;
      await this.persistSession(session);
      this.emitProgress(session, `Paused: ${activeTabCheck.error}`);
      return session;
    }

    session.status = 'EXECUTING';
    session.actionCount += 1;
    this.emitProgress(session, `Executing action '${proposal.action}'...`);

    const execResult = await executeTabAction(tabNum, proposal, snapshot, {
      userConfirmed,
      highlightOverlay: liveAgentSettings.visualHighlightOverlay,
    });
    if (!execResult.success) {
      session.consecutiveFailures += 1;
      const execError = `Execution failed: ${execResult.message}`;
      this.emitProgress(session, execError);

      if (
        session.consecutiveFailures >= session.limits.maxConsecutiveFailures ||
        session.plan.replanCount >= session.limits.maxRecoveryAttempts
      ) {
        session.status = 'FAILED';
        session.error = execError;
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else {
        TaskPlanner.replan(session.plan, snapshot, execError);
        session.status = 'REPLANNING';
      }
      await this.persistSession(session);
      return session;
    }

    // 9. VERIFY: Independent verification of tangible DOM state change
    session.status = 'VERIFYING';
    const verification = await verifyTabAction(tabNum, proposal, snapshot, {
      taskId: session.taskId,
      retryCount: 0,
    });
    session.lastVerification = verification;

    session.actionHistory.push({
      proposal,
      verification,
      timestamp: Date.now(),
      tabId: tabNum,
    });

    if (verification.isVerified) {
      // Action succeeded and was independently verified!
      session.consecutiveFailures = 0;
      this.emitProgress(session, `Action '${proposal.action}' verified: ${verification.explanation}`);

      // Evaluate if current subgoal is complete
      TaskPlanner.updateSubgoalStatus(session.plan, currentSubgoal.id, 'completed', { actionId: proposal.action_id });

      const nextSubgoal = TaskPlanner.getNextEligibleSubgoal(session.plan);
      if (!nextSubgoal) {
        session.status = 'COMPLETED';
        session.plan.status = 'completed';
        this.tabManager.releaseTabLease(tabNum, session.taskId);
        this.emitProgress(session, 'Task completed successfully!');
      } else {
        session.status = 'PERCEIVING';
      }
    } else {
      // Verification failed
      session.consecutiveFailures += 1;
      this.emitProgress(session, `Verification failed: ${verification.explanation}`);

      // Never automatically retry consequential actions!
      if (validation.requiresUserConfirmation) {
        session.status = 'FAILED';
        session.error = `Consequential action failed verification: ${verification.explanation}. Automated retry blocked for safety.`;
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else if (
        session.consecutiveFailures >= session.limits.maxConsecutiveFailures ||
        session.plan.replanCount >= session.limits.maxRecoveryAttempts
      ) {
        session.status = 'FAILED';
        session.error =
          session.plan.replanCount >= session.limits.maxRecoveryAttempts
            ? `Exceeded maximum recovery attempts (${session.limits.maxRecoveryAttempts}).`
            : `Exceeded maximum consecutive verification failures (${session.limits.maxConsecutiveFailures}).`;
        this.tabManager.releaseTabLease(tabNum, session.taskId);
      } else {
        // Self-correcting replanning
        TaskPlanner.replan(session.plan, snapshot, verification.explanation);
        session.status = 'REPLANNING';
      }
    }

    await this.persistSession(session);
    return session;
  }

  /**
   * Resume and execute an authorized consequential action.
   */
  private async resumeConsequentialAction(
    session: OrchestratorSession,
    backend: BackendClient
  ): Promise<OrchestratorSession> {
    const pending = session.pendingConsequentialAction;
    if (!pending) {
      session.status = 'PLANNING';
      return this.step(session.taskId, false, backend);
    }

    session.pendingConsequentialAction = undefined;
    session.status = 'EXECUTING';
    session.actionCount += 1;
    this.emitProgress(session, `User authorized consequential action '${pending.proposal.action}'. Executing...`);

    const liveAgentSettings = session.agentSettings || (await readStoredAgentSettings());
    await executeTabAction(pending.tabId, pending.proposal, pending.snapshot, {
      userConfirmed: true,
      highlightOverlay: liveAgentSettings.visualHighlightOverlay,
    });

    session.status = 'VERIFYING';
    const verification = await verifyTabAction(pending.tabId, pending.proposal, pending.snapshot, {
      taskId: session.taskId,
      retryCount: 0,
    });
    session.lastVerification = verification;

    session.actionHistory.push({
      proposal: pending.proposal,
      verification,
      timestamp: Date.now(),
      tabId: pending.tabId,
    });

    if (verification.isVerified) {
      session.consecutiveFailures = 0;
      const currentSubgoal = session.plan.subgoals.find((s) => s.id === session.plan.currentSubgoalId);
      if (currentSubgoal) {
        TaskPlanner.updateSubgoalStatus(session.plan, currentSubgoal.id, 'completed', { actionId: pending.proposal.action_id });
      }

      const next = TaskPlanner.getNextEligibleSubgoal(session.plan);
      if (!next) {
        session.status = 'COMPLETED';
        session.plan.status = 'completed';
        this.tabManager.releaseTabLease(pending.tabId, session.taskId);
        this.emitProgress(session, 'Task completed successfully!');
      } else {
        session.status = 'PERCEIVING';
      }
    } else {
      session.status = 'FAILED';
      session.error = `Consequential action failed verification: ${verification.explanation}.`;
      this.tabManager.releaseTabLease(pending.tabId, session.taskId);
    }

    await this.persistSession(session);
    return session;
  }

  /**
   * Pause an in-flight orchestration session.
   */
  public pause(taskId: string): OrchestratorSession {
    const session = this.sessions.get(taskId);
    if (!session) {
      throw new Error(`Session ${taskId} not found.`);
    }

    if (session.status !== 'COMPLETED' && session.status !== 'FAILED') {
      session.status = 'PAUSED';
      session.updatedAt = Date.now();
      this.persistSession(session);
      this.emitProgress(session, 'Task paused by user.');
    }
    return session;
  }

  /**
   * Resume a paused or awaiting-confirmation orchestration session.
   * Rejects resuming AWAITING_CONFIRMATION without explicit userConfirmed = true.
   */
  public async resume(
    taskId: string,
    userConfirmed = false,
    backend: BackendClient = new BackendClient()
  ): Promise<OrchestratorSession> {
    let session = this.sessions.get(taskId);
    if (!session) {
      session = (await this.restoreSessionById(taskId)) ?? undefined;
    }
    if (!session) {
      throw new Error(`Session ${taskId} not found.`);
    }

    if (session.status === 'AWAITING_CONFIRMATION') {
      if (!userConfirmed) {
        throw new Error(
          'Consequential action requires explicit user confirmation before resuming orchestration.'
        );
      }
      if (!session.pendingConsequentialAction || !session.pendingConsequentialAction.snapshot) {
        // After a service worker restart, live DOM snapshot is stale/missing:
        // Do NOT execute stale consequential action; force safe re-perception & re-reasoning!
        session.pendingConsequentialAction = undefined;
        session.status = 'PERCEIVING';
        session.error = 'Confirmation snapshot expired after restart; re-perceiving page safely.';
        await this.persistSession(session);
      } else {
        // Re-acquire tab lease in case of restart
        const tabNum = Number(session.targetTabId);
        if (!this.tabManager.acquireTabLease(tabNum, session.taskId)) {
          throw new Error(`Cannot resume: tab #${tabNum} is currently locked by another task.`);
        }
        session.status = 'EXECUTING';
        session.updatedAt = Date.now();
        this.emitProgress(session, 'Resuming authorized consequential action...');
        const activeSession = await this.resumeConsequentialAction(session, backend);
        if (
          activeSession.status === 'COMPLETED' ||
          activeSession.status === 'FAILED' ||
          activeSession.status === 'CANCELLED'
        ) {
          return activeSession;
        }
        return this.runToCompletion(taskId, backend);
      }
    }

    if (session.status === 'PAUSED') {
      const tabNum = Number(session.targetTabId);
      const tabValidation = await this.tabManager.validateTabIdentity(tabNum);
      if (!tabValidation.valid) {
        session.status = 'FAILED';
        session.error = `Cannot resume task: ${tabValidation.error}`;
        await this.persistSession(session);
        this.emitProgress(session, session.error);
        return session;
      }
      if (!this.tabManager.acquireTabLease(tabNum, session.taskId)) {
        throw new Error(`Cannot resume: tab #${tabNum} is currently locked by another task.`);
      }
      session.status = 'PERCEIVING';
      session.error = undefined;
      session.updatedAt = Date.now();
      this.emitProgress(session, 'Resuming task execution...');
      return this.runToCompletion(taskId, backend);
    }

    return session;
  }

  /**
   * Deliberately switch a task's target tab, transferring its lease and invalidating stale context.
   */
  public async switchTargetTab(
    taskId: string,
    newTabId: number
  ): Promise<{ success: boolean; session?: OrchestratorSession; error?: string; code?: string }> {
    const session = this.sessions.get(taskId);
    if (!session) {
      return { success: false, code: 'SESSION_NOT_FOUND', error: `Session ${taskId} not found.` };
    }
    const oldTabId = Number(session.targetTabId);
    const switched = await this.tabManager.reassignTaskTab(taskId, oldTabId, newTabId);
    if (!switched.success) {
      return { success: false, code: switched.code, error: switched.error };
    }

    session.targetTabId = newTabId;
    session.pendingConsequentialAction = undefined;
    session.updatedAt = Date.now();
    await this.persistSession(session);
    this.emitProgress(session, `Switched task target to tab #${newTabId}.`);
    return { success: true, session };
  }

  /**
   * Safely cancel any active orchestration targeting a closed tab.
   */
  public async handleTabRemoved(tabId: number): Promise<void> {
    for (const session of this.sessions.values()) {
      if (
        Number(session.targetTabId) === tabId &&
        session.status !== 'COMPLETED' &&
        session.status !== 'FAILED' &&
        session.status !== 'CANCELLED'
      ) {
        session.status = 'CANCELLED';
        session.pendingConsequentialAction = undefined;
        session.error = `Target tab #${tabId} was closed. Orchestration safely cancelled.`;
        session.updatedAt = Date.now();
        this.tabManager.releaseTabLease(tabId, session.taskId);
        await this.persistSession(session);
        this.emitProgress(session, session.error);
      }
    }
  }

  /**
   * Handle navigation on a tracked tab: invalidate stale perception and pending confirmations.
   */
  public async handleTabNavigated(tabId: number, _newUrl?: string): Promise<void> {
    this.tabManager.clearTabSnapshot(tabId);
    for (const session of this.sessions.values()) {
      if (Number(session.targetTabId) !== tabId) continue;
      if (session.status === 'AWAITING_CONFIRMATION') {
        session.pendingConsequentialAction = undefined;
        session.status = 'PAUSED';
        session.error =
          'Target tab navigated away while awaiting confirmation. Action paused to prevent stale dispatch.';
        session.updatedAt = Date.now();
        await this.persistSession(session);
        this.emitProgress(session, session.error);
      }
    }
  }

  /**
   * Restore a persisted orchestration session from extension storage after service worker restart.
   */
  public async restoreSessionById(taskId: string): Promise<OrchestratorSession | null> {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        const key = `visionagent_orchestration_${taskId}`;
        const result = await chrome.storage.local.get([key]);
        const saved = result?.[key] as OrchestratorSession | undefined;
        if (!saved) return null;

        const restored: OrchestratorSession = { ...saved };
        // Transition in-flight states safely to PAUSED so user/caller can explicitly resume
        if (
          restored.status !== 'COMPLETED' &&
          restored.status !== 'FAILED' &&
          restored.status !== 'CANCELLED' &&
          restored.status !== 'PAUSED' &&
          restored.status !== 'AWAITING_CONFIRMATION'
        ) {
          restored.status = 'PAUSED';
          restored.error = 'Interrupted by service worker restart. Ready to resume.';
        }
        this.sessions.set(taskId, restored);
        return restored;
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Restore all persisted orchestration sessions from extension storage.
   */
  public async restoreAllSessions(): Promise<OrchestratorSession[]> {
    const restoredList: OrchestratorSession[] = [];
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        const all = await chrome.storage.local.get(null);
        for (const [key, val] of Object.entries(all || {})) {
          if (key.startsWith('visionagent_orchestration_') && val) {
            const saved = val as OrchestratorSession;
            const restored: OrchestratorSession = { ...saved };
            if (
              restored.status !== 'COMPLETED' &&
              restored.status !== 'FAILED' &&
              restored.status !== 'CANCELLED' &&
              restored.status !== 'PAUSED' &&
              restored.status !== 'AWAITING_CONFIRMATION'
            ) {
              restored.status = 'PAUSED';
              restored.error = 'Interrupted by service worker restart. Ready to resume.';
            }
            this.sessions.set(restored.taskId, restored);
            restoredList.push(restored);
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    return restoredList;
  }

  /**
   * Cancel an in-flight orchestration session and release tab leases.
   */
  public cancel(taskId: string): OrchestratorSession {
    const session = this.sessions.get(taskId);
    if (!session) {
      throw new Error(`Session ${taskId} not found.`);
    }

    session.status = 'CANCELLED';
    session.pendingConsequentialAction = undefined;
    session.updatedAt = Date.now();
    this.tabManager.releaseTabLease(Number(session.targetTabId), session.taskId);
    this.persistSession(session);
    this.emitProgress(session, 'Task cancelled.');
    return session;
  }

  /**
   * Check if task exceeds configured execution limits.
   */
  private checkLimits(session: OrchestratorSession): { withinLimits: boolean; reason?: string } {
    const now = Date.now();
    const elapsed = now - session.startTime;

    if (elapsed > session.limits.maxDurationMs) {
      return {
        withinLimits: false,
        reason: `Task exceeded maximum duration limit of ${Math.round(session.limits.maxDurationMs / 1000)}s.`,
      };
    }

    if (session.iteration >= session.limits.maxIterations) {
      return {
        withinLimits: false,
        reason: `Task exceeded maximum iterations limit (${session.limits.maxIterations}).`,
      };
    }

    if (session.actionCount >= session.limits.maxActions) {
      return {
        withinLimits: false,
        reason: `Task exceeded maximum actions limit (${session.limits.maxActions}).`,
      };
    }

    return { withinLimits: true };
  }

  /**
   * Detect repeated no-op loops: identical action & target executed without observable effect.
   */
  private detectRepeatedNoop(session: OrchestratorSession, proposal: ActionProposal): boolean {
    const threshold = session.limits.maxNoopThreshold;
    if (session.actionHistory.length < threshold) {
      return false;
    }

    const recent = session.actionHistory.slice(-threshold);
    const isRepeated = recent.every((h) => {
      const matchAction = h.proposal.action === proposal.action;
      const matchElement = h.proposal.element_id === proposal.element_id;
      const failedVerify = h.verification && !h.verification.isVerified;
      return matchAction && matchElement && failedVerify;
    });

    return isRepeated;
  }

  /**
   * Persist session state in extension storage for safe recovery.
   */
  private async persistSession(session: OrchestratorSession): Promise<void> {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      try {
        await chrome.storage.local.set({
          [`visionagent_orchestration_${session.taskId}`]: {
            ...session,
            // Do not store circular references or heavy image buffers in persistent session state
            pendingConsequentialAction: session.pendingConsequentialAction
              ? {
                  proposal: session.pendingConsequentialAction.proposal,
                  tabId: session.pendingConsequentialAction.tabId,
                }
              : undefined,
          },
        });
      } catch {
        // Storage write failed
      }
    }
  }
}
