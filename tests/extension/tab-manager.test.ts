import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TabManager } from '../../extension/background/tab-manager';
import { PerceptionSnapshot } from '../../extension/shared/types';

describe('TabManager Multi-Tab Orchestration (Milestone 7)', () => {
  let tabManager: TabManager;

  beforeEach(() => {
    vi.clearAllMocks();
    tabManager = TabManager.getInstance();
    tabManager.reset();
  });

  it('manages exclusive tab leases and prevents concurrent collisions', () => {
    // Task 1 acquires lease on Tab 10
    const acquired1 = tabManager.acquireTabLease(10, 'task_1');
    expect(acquired1).toBe(true);
    expect(tabManager.isTabLocked(10)).toBe(true);
    expect(tabManager.getTaskForTab(10)).toBe('task_1');

    // Same task re-acquiring lease succeeds idempotently
    expect(tabManager.acquireTabLease(10, 'task_1')).toBe(true);

    // Different Task 2 attempting to lock Tab 10 is blocked
    const acquired2 = tabManager.acquireTabLease(10, 'task_2');
    expect(acquired2).toBe(false);

    // Release lease
    tabManager.releaseTabLease(10, 'task_1');
    expect(tabManager.isTabLocked(10)).toBe(false);

    // Now Task 2 can acquire lease
    expect(tabManager.acquireTabLease(10, 'task_2')).toBe(true);
  });

  it('isolates perception snapshots per tab with monotonic generations', () => {
    const snap1: PerceptionSnapshot = {
      snapshotId: 'snap_tab_1',
      generationId: 1,
      tabId: 1,
      url: 'https://example.com/page1',
      urlSanitized: 'https://example.com/page1',
      title: 'Page 1',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    const snap2: PerceptionSnapshot = {
      snapshotId: 'snap_tab_2',
      generationId: 1,
      tabId: 2,
      url: 'https://example.com/page2',
      urlSanitized: 'https://example.com/page2',
      title: 'Page 2',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    tabManager.setTabSnapshot(1, snap1);
    tabManager.setTabSnapshot(2, snap2);

    expect(tabManager.getTabSnapshot(1)?.title).toBe('Page 1');
    expect(tabManager.getTabSnapshot(2)?.title).toBe('Page 2');
    expect(tabManager.getTabGeneration(1)).toBe(1);
    expect(tabManager.getTabGeneration(2)).toBe(1);

    // Updating tab 1 snapshot increments its generation independently
    tabManager.setTabSnapshot(1, { ...snap1, generationId: 2 });
    expect(tabManager.getTabGeneration(1)).toBe(2);
    expect(tabManager.getTabGeneration(2)).toBe(1);
  });

  it('clears cached snapshots while preserving active tab leases and invalidating old generations', () => {
    tabManager.setTabSnapshot(7, {
      snapshotId: 'snapshot-7',
      generationId: 1,
      tabId: 7,
      url: 'https://example.com',
      urlSanitized: 'https://example.com',
      title: 'Cached tab',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    });
    tabManager.acquireTabLease(7, 'active-task');

    tabManager.clearSnapshots();

    expect(tabManager.getTabSnapshot(7)).toBeUndefined();
    expect(tabManager.getTabGeneration(7)).toBe(2);
    expect(tabManager.isTabLocked(7)).toBe(true);
  });

  it('fails closed when validating restricted browser pages', async () => {
    (globalThis as any).chrome = {
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 99, url: 'chrome://settings' }),
      },
    };

    const res = await tabManager.validateTabIdentity(99);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('UNSUPPORTED_PAGE');
    expect(res.error).toContain('restricted');
  });

  it('deliberately switches the active browser tab', async () => {
    const mockUpdateTab = vi.fn().mockResolvedValue({ id: 5, active: true });
    const mockUpdateWindow = vi.fn().mockResolvedValue({});
    (globalThis as any).chrome = {
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 5, url: 'https://example.com', windowId: 1 }),
        update: mockUpdateTab,
      },
      windows: {
        update: mockUpdateWindow,
      },
    };

    const res = await tabManager.switchActiveTab(5);
    expect(res.success).toBe(true);
    expect(mockUpdateTab).toHaveBeenCalledWith(5, { active: true });
    expect(mockUpdateWindow).toHaveBeenCalledWith(1, { focused: true });
  });

  it('reassigns task tab transferring lease and activating new tab', async () => {
    const mockUpdateTab = vi.fn().mockResolvedValue({ id: 20, active: true });
    (globalThis as any).chrome = {
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 20, url: 'https://example.com/checkout', windowId: 1 }),
        update: mockUpdateTab,
      },
      windows: { update: vi.fn() },
    };

    tabManager.acquireTabLease(10, 'task_transfer');
    expect(tabManager.getTaskForTab(10)).toBe('task_transfer');

    const res = await tabManager.reassignTaskTab('task_transfer', 10, 20);
    expect(res.success).toBe(true);
    expect(tabManager.isTabLocked(10)).toBe(false);
    expect(tabManager.getTaskForTab(20)).toBe('task_transfer');
    expect(mockUpdateTab).toHaveBeenCalledWith(20, { active: true });
  });

  it('rejects cross-tab evidence and stale snapshot generations', () => {
    tabManager.setTabSnapshot(5, {
      snapshotId: 'snap_5',
      generationId: 3,
      tabId: 5,
      url: 'https://example.com',
      urlSanitized: 'https://example.com',
      title: 'Test',
      elements: [],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    });

    // 1. Cross-tab mismatch rejection
    const crossTabRes = tabManager.validateEvidenceCorrelation(5, 6);
    expect(crossTabRes.valid).toBe(false);
    expect(crossTabRes.code).toBe('TAB_MISMATCH');

    // 2. Stale generation rejection (evidence generation 0 vs active generation 1)
    const staleRes = tabManager.validateEvidenceCorrelation(5, 5, 0);
    expect(staleRes.valid).toBe(false);
    expect(staleRes.code).toBe('STALE_SNAPSHOT');

    // 3. Valid evidence matching expected tab and generation
    const validRes = tabManager.validateEvidenceCorrelation(5, 5, 1);
    expect(validRes.valid).toBe(true);
  });
});
