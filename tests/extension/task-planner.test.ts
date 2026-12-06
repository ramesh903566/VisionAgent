import { describe, it, expect } from 'vitest';
import { TaskPlanner } from '../../extension/shared/task-planner';
import { PerceptionSnapshot, TaskPlan } from '../../extension/shared/types';

describe('TaskPlanner (Milestone 7)', () => {
  const sampleSnapshot: PerceptionSnapshot = {
    snapshotId: 'snap_plan_test',
    generationId: 1,
    tabId: 1,
    url: 'https://example.com/shop',
    urlSanitized: 'https://example.com/shop',
    title: 'Shop Online',
    elements: [],
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  };

  it('decomposes search instruction into ordered subgoals with dependencies', () => {
    const plan = TaskPlanner.createInitialPlan(
      'task_1',
      'Search for wireless headphones and click the first item',
      sampleSnapshot
    );

    expect(plan.taskId).toBe('task_1');
    expect(plan.subgoals.length).toBe(3);
    expect(plan.subgoals[0].id).toBe('subgoal_1');
    expect(plan.subgoals[0].dependencies).toEqual([]);
    expect(plan.subgoals[1].dependencies).toEqual(['subgoal_1']);
    expect(plan.subgoals[2].dependencies).toEqual(['subgoal_2']);
    expect(plan.currentSubgoalId).toBe('subgoal_1');
    expect(plan.status).toBe('planning');
  });

  it('decomposes form fill instruction into structured steps', () => {
    const plan = TaskPlanner.createInitialPlan(
      'task_2',
      'Fill application form with my details and submit',
      sampleSnapshot
    );

    expect(plan.subgoals.length).toBe(3);
    expect(plan.subgoals[0].description).toContain('Fill all required form inputs');
    expect(plan.subgoals[1].description).toContain('Submit the completed form');
  });

  it('resolves the next eligible subgoal honoring dependencies', () => {
    const plan = TaskPlanner.createInitialPlan('task_3', 'General multi-step test goal');
    expect(plan.subgoals.length).toBe(2);

    // Initial eligible subgoal is subgoal_1
    const next1 = TaskPlanner.getNextEligibleSubgoal(plan);
    expect(next1?.id).toBe('subgoal_1');

    // Complete subgoal_1
    TaskPlanner.updateSubgoalStatus(plan, 'subgoal_1', 'completed', { actionId: 'act_1' });
    expect(plan.subgoals[0].status).toBe('completed');
    expect(plan.subgoals[0].actionIds).toContain('act_1');

    // Next eligible is now subgoal_2
    const next2 = TaskPlanner.getNextEligibleSubgoal(plan);
    expect(next2?.id).toBe('subgoal_2');

    // Complete subgoal_2 -> plan completes
    TaskPlanner.updateSubgoalStatus(plan, 'subgoal_2', 'completed', { actionId: 'act_2' });
    expect(plan.status).toBe('completed');
    expect(plan.currentSubgoalId).toBeNull();
  });

  it('prevents completed subgoals from being repeated or demoted', () => {
    const plan = TaskPlanner.createInitialPlan('task_4', 'Test goal');
    TaskPlanner.updateSubgoalStatus(plan, 'subgoal_1', 'completed');

    expect(() => {
      TaskPlanner.updateSubgoalStatus(plan, 'subgoal_1', 'pending');
    }).toThrow(/Cannot transition completed subgoal/);
  });

  it('dynamically replans when failure occurs while preserving completed subgoals', () => {
    const plan = TaskPlanner.createInitialPlan('task_5', 'Search and select product');
    // Complete first subgoal
    TaskPlanner.updateSubgoalStatus(plan, 'subgoal_1', 'completed');

    const initialCount = plan.subgoals.length;

    // An obstacle or modal appeared during subgoal_2
    const replanned = TaskPlanner.replan(
      plan,
      sampleSnapshot,
      'Unexpected promotional overlay appeared blocking the target'
    );

    expect(replanned.replanCount).toBe(1);
    expect(replanned.subgoals.length).toBe(initialCount + 1);
    // subgoal_1 remains completed
    expect(replanned.subgoals[0].id).toBe('subgoal_1');
    expect(replanned.subgoals[0].status).toBe('completed');

    // Recovery subgoal inserted
    const recoverySubgoal = replanned.subgoals.find((s) => s.id === 'subgoal_recovery_1');
    expect(recoverySubgoal).toBeDefined();
    expect(recoverySubgoal?.description).toContain('promotional overlay');

    // Subgoal 2 now depends on the recovery subgoal
    const subgoal2 = replanned.subgoals.find((s) => s.id === 'subgoal_2');
    expect(subgoal2?.dependencies).toContain('subgoal_recovery_1');
  });

  it('fails plan when maximum replans limit is reached', () => {
    const plan = TaskPlanner.createInitialPlan('task_6', 'Repeated failure goal');
    plan.maxReplans = 2;

    TaskPlanner.replan(plan, sampleSnapshot, 'Failure 1');
    expect(plan.replanCount).toBe(1);
    expect(plan.status).toBe('executing');

    TaskPlanner.replan(plan, sampleSnapshot, 'Failure 2');
    expect(plan.replanCount).toBe(2);

    // Exceeds maxReplans (2)
    TaskPlanner.replan(plan, sampleSnapshot, 'Failure 3');
    expect(plan.status).toBe('failed');
  });

  it('detects and rejects circular dependencies during plan validation', () => {
    const cyclicPlan: TaskPlan = {
      planId: 'plan_cycle',
      taskId: 'task_cycle',
      goal: 'Cycle test',
      subgoals: [
        { id: 'sub_a', description: 'Step A', status: 'pending', dependencies: ['sub_b'] },
        { id: 'sub_b', description: 'Step B', status: 'pending', dependencies: ['sub_a'] },
      ],
      currentSubgoalId: 'sub_a',
      status: 'planning',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      replanCount: 0,
      maxReplans: 3,
    };

    expect(() => {
      TaskPlanner.validatePlan(cyclicPlan);
    }).toThrow(/Circular dependency detected/);
  });
});
