/**
 * VisionAgent Autonomous Task Planner (Milestone 7)
 * Decomposes natural language instructions into ordered, dependency-tracked subgoals.
 * Manages plan lifecycle, progress tracking, and dynamic replanning upon DOM mutations or failures.
 */

import {
  PerceptionSnapshot,
  SanitizedContext,
  Subgoal,
  SubgoalStatus,
  TaskPlan,
} from './types';

export class TaskPlanner {
  public static readonly DEFAULT_MAX_REPLANS = 3;

  /**
   * Decompose a user goal into an initial structured TaskPlan.
   */
  public static createInitialPlan(
    taskId: string,
    goal: string,
    context?: SanitizedContext | PerceptionSnapshot,
    maxReplans: number = TaskPlanner.DEFAULT_MAX_REPLANS
  ): TaskPlan {
    const trimmedGoal = goal.trim();
    if (!trimmedGoal) {
      throw new Error('Task goal cannot be empty.');
    }

    const subgoals = this.decomposeGoal(trimmedGoal, context);

    const plan: TaskPlan = {
      planId: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      taskId,
      goal: trimmedGoal,
      subgoals,
      currentSubgoalId: subgoals.length > 0 ? subgoals[0].id : null,
      status: 'planning',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      replanCount: 0,
      maxReplans,
    };

    this.validatePlan(plan);
    return plan;
  }

  /**
   * Decompose natural language goal into atomic subgoals with dependency graph.
   */
  public static decomposeGoal(
    goal: string,
    _context?: SanitizedContext | PerceptionSnapshot
  ): Subgoal[] {
    const lower = goal.toLowerCase();
    const subgoals: Subgoal[] = [];

    // Heuristic decomposition based on task intent and page context
    if (lower.includes('search') && (lower.includes('click') || lower.includes('select') || lower.includes('find'))) {
      subgoals.push({
        id: 'subgoal_1',
        description: `Locate search input and submit query for "${this.extractSearchQuery(goal)}"`,
        status: 'pending',
        dependencies: [],
      });
      subgoals.push({
        id: 'subgoal_2',
        description: 'Review search results and click the relevant target item',
        status: 'pending',
        dependencies: ['subgoal_1'],
      });
      subgoals.push({
        id: 'subgoal_3',
        description: 'Verify target item page has loaded and complete task',
        status: 'pending',
        dependencies: ['subgoal_2'],
      });
    } else if (lower.includes('login') || lower.includes('sign in')) {
      subgoals.push({
        id: 'subgoal_1',
        description: 'Locate and enter username or email address',
        status: 'pending',
        dependencies: [],
      });
      subgoals.push({
        id: 'subgoal_2',
        description: 'Enter password into protected field with user confirmation',
        status: 'pending',
        dependencies: ['subgoal_1'],
      });
      subgoals.push({
        id: 'subgoal_3',
        description: 'Submit credentials and verify session authentication',
        status: 'pending',
        dependencies: ['subgoal_2'],
      });
    } else if (lower.includes('fill') || lower.includes('form') || lower.includes('apply')) {
      subgoals.push({
        id: 'subgoal_1',
        description: 'Fill all required form inputs and select requested options',
        status: 'pending',
        dependencies: [],
      });
      subgoals.push({
        id: 'subgoal_2',
        description: 'Submit the completed form',
        status: 'pending',
        dependencies: ['subgoal_1'],
      });
      subgoals.push({
        id: 'subgoal_3',
        description: 'Verify submission confirmation or success receipt',
        status: 'pending',
        dependencies: ['subgoal_2'],
      });
    } else if (lower.includes('checkout') || lower.includes('pay') || lower.includes('purchase')) {
      subgoals.push({
        id: 'subgoal_1',
        description: 'Review cart items and navigate to checkout',
        status: 'pending',
        dependencies: [],
      });
      subgoals.push({
        id: 'subgoal_2',
        description: 'Fill shipping and contact information',
        status: 'pending',
        dependencies: ['subgoal_1'],
      });
      subgoals.push({
        id: 'subgoal_3',
        description: 'Awaiting explicit user confirmation before authorizing payment',
        status: 'pending',
        dependencies: ['subgoal_2'],
      });
    } else {
      // General multi-step decomposition
      subgoals.push({
        id: 'subgoal_1',
        description: `Execute initial step for: "${goal}"`,
        status: 'pending',
        dependencies: [],
      });
      subgoals.push({
        id: 'subgoal_2',
        description: `Confirm expected state and conclude: "${goal}"`,
        status: 'pending',
        dependencies: ['subgoal_1'],
      });
    }

    return subgoals;
  }

  /**
   * Helper to extract search query phrase from instruction.
   */
  private static extractSearchQuery(goal: string): string {
    const match = goal.match(/search (?:for )?["']?([^"']+)["']?(?: and| on|$)/i);
    if (match && match[1]) {
      return match[1].trim();
    }
    return goal.replace(/search (?:for )?/i, '').trim();
  }

  /**
   * Return the next eligible pending subgoal whose dependencies are all satisfied.
   */
  public static getNextEligibleSubgoal(plan: TaskPlan): Subgoal | null {
    const completedIds = new Set(
      plan.subgoals.filter((s) => s.status === 'completed' || s.status === 'skipped').map((s) => s.id)
    );

    // If an in_progress subgoal exists, it is the active one
    const active = plan.subgoals.find((s) => s.status === 'in_progress');
    if (active) {
      return active;
    }

    // Find first pending subgoal whose dependencies are all completed
    for (const subgoal of plan.subgoals) {
      if (subgoal.status === 'pending') {
        const canExecute = subgoal.dependencies.every((depId) => completedIds.has(depId));
        if (canExecute) {
          return subgoal;
        }
      }
    }

    return null;
  }

  /**
   * Transition a subgoal's status with validation.
   */
  public static updateSubgoalStatus(
    plan: TaskPlan,
    subgoalId: string,
    newStatus: SubgoalStatus,
    metadata?: { error?: string; actionId?: string }
  ): TaskPlan {
    const target = plan.subgoals.find((s) => s.id === subgoalId);
    if (!target) {
      throw new Error(`Subgoal #${subgoalId} not found in plan ${plan.planId}.`);
    }

    // Status transition rules
    if (target.status === 'completed' && newStatus !== 'completed') {
      // Completed subgoals cannot be reverted unless explicitly replanning
      throw new Error(`Cannot transition completed subgoal #${subgoalId} to '${newStatus}'.`);
    }

    target.status = newStatus;
    if (metadata?.error) {
      target.error = metadata.error;
    }
    if (metadata?.actionId) {
      target.actionIds = target.actionIds || [];
      if (!target.actionIds.includes(metadata.actionId)) {
        target.actionIds.push(metadata.actionId);
      }
    }
    if (newStatus === 'completed') {
      target.completedAt = Date.now();
    }

    // Update plan's overall status
    plan.updatedAt = Date.now();
    const allCompleted = plan.subgoals.every(
      (s) => s.status === 'completed' || s.status === 'skipped'
    );
    const anyFailed = plan.subgoals.some((s) => s.status === 'failed');

    if (allCompleted) {
      plan.status = 'completed';
      plan.currentSubgoalId = null;
    } else if (anyFailed) {
      plan.status = 'failed';
    } else {
      const next = this.getNextEligibleSubgoal(plan);
      plan.currentSubgoalId = next ? next.id : null;
      if (next && next.status === 'pending') {
        next.status = 'in_progress';
      }
      plan.status = 'executing';
    }

    return plan;
  }

  /**
   * Dynamically replan when an action fails or unexpected DOM state occurs.
   * Preserves already completed subgoals while adapting subsequent steps.
   */
  public static replan(
    plan: TaskPlan,
    snapshot: PerceptionSnapshot,
    failureReason?: string
  ): TaskPlan {
    if (plan.replanCount >= plan.maxReplans) {
      plan.status = 'failed';
      plan.updatedAt = Date.now();
      return plan;
    }

    plan.replanCount += 1;
    plan.status = 'replanning';
    plan.updatedAt = Date.now();

    // Preserve completed subgoals
    const completedSubgoals = plan.subgoals.filter((s) => s.status === 'completed');
    const lastCompletedId = completedSubgoals.length > 0 ? completedSubgoals[completedSubgoals.length - 1].id : null;

    // Create an explicit recovery subgoal addressing the failure/mutation
    const recoveryId = `subgoal_recovery_${plan.replanCount}`;
    const recoverySubgoal: Subgoal = {
      id: recoveryId,
      description: failureReason
        ? `Resolve obstacle: ${failureReason} on page "${snapshot.title || snapshot.url}"`
        : `Re-ground and recover task state on page "${snapshot.title || snapshot.url}"`,
      status: 'pending',
      dependencies: lastCompletedId ? [lastCompletedId] : [],
    };

    // Remaining uncompleted subgoals now depend on the recovery subgoal
    const remainingSubgoals: Subgoal[] = [];
    const pendingOriginals = plan.subgoals.filter(
      (s) => s.status === 'pending' || s.status === 'in_progress' || s.status === 'failed' || s.status === 'blocked'
    );

    let prevDep = recoveryId;
    for (const s of pendingOriginals) {
      remainingSubgoals.push({
        ...s,
        status: 'pending',
        error: undefined,
        dependencies: [prevDep],
      });
      prevDep = s.id;
    }

    // Reconstruct subgoals: completed + recovery + remaining
    plan.subgoals = [...completedSubgoals, recoverySubgoal, ...remainingSubgoals];
    const next = this.getNextEligibleSubgoal(plan);
    plan.currentSubgoalId = next ? next.id : null;
    if (next) {
      next.status = 'in_progress';
    }
    plan.status = 'executing';

    this.validatePlan(plan);
    return plan;
  }

  /**
   * Validate plan integrity: non-empty subgoals, valid IDs, and no circular dependencies.
   */
  public static validatePlan(plan: TaskPlan): void {
    if (!plan.subgoals || plan.subgoals.length === 0) {
      throw new Error(`Plan ${plan.planId} has no subgoals.`);
    }

    const ids = new Set<string>();
    for (const s of plan.subgoals) {
      if (!s.id || !s.description) {
        throw new Error(`Subgoal is missing id or description in plan ${plan.planId}.`);
      }
      if (ids.has(s.id)) {
        throw new Error(`Duplicate subgoal id '${s.id}' in plan ${plan.planId}.`);
      }
      ids.add(s.id);
    }

    // Topological sort check to ensure no cycles in dependency graph
    const visited = new Set<string>();
    const visiting = new Set<string>();

    const checkCycle = (subgoalId: string) => {
      if (visiting.has(subgoalId)) {
        throw new Error(`Circular dependency detected involving subgoal '${subgoalId}'.`);
      }
      if (!visited.has(subgoalId)) {
        visiting.add(subgoalId);
        const subgoal = plan.subgoals.find((s) => s.id === subgoalId);
        if (subgoal) {
          for (const depId of subgoal.dependencies) {
            if (!ids.has(depId)) {
              throw new Error(`Subgoal '${subgoalId}' references non-existent dependency '${depId}'.`);
            }
            checkCycle(depId);
          }
        }
        visiting.delete(subgoalId);
        visited.add(subgoalId);
      }
    };

    for (const s of plan.subgoals) {
      checkCycle(s.id);
    }
  }
}
