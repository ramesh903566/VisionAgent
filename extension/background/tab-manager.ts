/**
 * VisionAgent Multi-Tab Manager (Milestone 7)
 * Manages tab ownership leases, isolated perception contexts, active tab validation,
 * deliberate tab switching, and cross-tab evidence verification.
 */

import { PerceptionSnapshot } from '../shared/types';

export class TabManager {
  private static instance: TabManager;

  // Tab lock leases: Map<tabId, taskId>
  private tabLeases = new Map<number, string>();

  // Isolated perception snapshots per tab: Map<tabId, PerceptionSnapshot>
  private tabPerceptions = new Map<number, PerceptionSnapshot>();

  // Tab generation counters: Map<tabId, number>
  private tabGenerations = new Map<number, number>();

  private constructor() {
    this.initTabLifecycleListeners();
  }

  public static getInstance(): TabManager {
    if (!TabManager.instance) {
      TabManager.instance = new TabManager();
    }
    return TabManager.instance;
  }

  /**
   * Reset all leases and caches (useful for testing).
   */
  public reset(): void {
    this.tabLeases.clear();
    this.tabPerceptions.clear();
    this.tabGenerations.clear();
  }

  /**
   * Acquire exclusive lock lease for a task on a target tab.
   */
  public acquireTabLease(tabId: number, taskId: string): boolean {
    if (this.tabLeases.has(tabId)) {
      const existingTask = this.tabLeases.get(tabId);
      if (existingTask === taskId) {
        return true; // Already held by same task
      }
      return false; // Locked by another task
    }
    this.tabLeases.set(tabId, taskId);
    return true;
  }

  /**
   * Release tab lock lease when task finishes or is cancelled.
   */
  public releaseTabLease(tabId: number, taskId: string): void {
    if (this.tabLeases.get(tabId) === taskId) {
      this.tabLeases.delete(tabId);
    }
  }

  /**
   * Check if tab is currently leased.
   */
  public isTabLocked(tabId: number): boolean {
    return this.tabLeases.has(tabId);
  }

  /**
   * Get the task ID currently holding the lease for a tab.
   */
  public getTaskForTab(tabId: number): string | null {
    return this.tabLeases.get(tabId) || null;
  }

  /**
   * Retrieve cached isolated perception snapshot for a specific tab.
   */
  public getTabSnapshot(tabId: number): PerceptionSnapshot | undefined {
    return this.tabPerceptions.get(tabId);
  }

  /**
   * Store isolated perception snapshot for a specific tab and increment generation.
   */
  public setTabSnapshot(tabId: number, snapshot: PerceptionSnapshot): void {
    this.tabPerceptions.set(tabId, snapshot);
    const currentGen = (this.tabGenerations.get(tabId) || 0) + 1;
    this.tabGenerations.set(tabId, currentGen);
  }

  /**
   * Clear cached perception for a specific tab and advance its generation counter
   * so any prior snapshot generation is strictly treated as stale.
   */
  public clearTabSnapshot(tabId: number): void {
    this.tabPerceptions.delete(tabId);
    const currentGen = (this.tabGenerations.get(tabId) || 0) + 1;
    this.tabGenerations.set(tabId, currentGen);
  }

  public clearSnapshots(): void {
    this.tabPerceptions.clear();
    for (const [tabId, generation] of this.tabGenerations) {
      this.tabGenerations.set(tabId, generation + 1);
    }
  }

  /**
   * Validate that the intended task tab is currently the active tab when querying active browser state.
   * Ensures we never assume the currently active tab is the intended task tab or act on background tabs blindly.
   */
  public async validateActiveTabIdentity(
    expectedTabId: number
  ): Promise<{ valid: boolean; activeTabId?: number; code?: string; error?: string }> {
    if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.query === 'function') {
      try {
        const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (Array.isArray(activeTabs) && activeTabs.length > 0) {
          const active = activeTabs.find((t) => t.id === expectedTabId);
          if (!active) {
            return {
              valid: false,
              activeTabId: activeTabs[0]?.id,
              code: 'INACTIVE_TARGET_TAB',
              error: `Active tab #${activeTabs[0]?.id ?? 'unknown'} does not match intended task tab #${expectedTabId}. Deliberate tab switch required before dispatch.`,
            };
          }
        }
      } catch (err: unknown) {
        return {
          valid: false,
          code: 'ACTIVE_TAB_QUERY_FAILED',
          error: `Failed to verify active tab identity: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    return { valid: true, activeTabId: expectedTabId };
  }

  /**
   * Current generation counter for a tab.
   */
  public getTabGeneration(tabId: number): number {
    return this.tabGenerations.get(tabId) || 0;
  }

  /**
   * Validate that the target tab exists, is open, and is not a restricted URL.
   */
  public async validateTabIdentity(
    tabId: number
  ): Promise<{ valid: boolean; code?: string; error?: string; tab?: chrome.tabs.Tab }> {
    if (isNaN(tabId) || tabId <= 0) {
      return {
        valid: false,
        code: 'INVALID_TAB_ID',
        error: `Invalid tab identifier: ${tabId}`,
      };
    }

    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.get) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (!tab) {
          return {
            valid: false,
            code: 'TAB_NOT_FOUND',
            error: `Target tab #${tabId} was not found or is closed.`,
          };
        }

        const url = tab.url || '';
        if (
          url.startsWith('chrome://') ||
          url.startsWith('chrome-extension://') ||
          url.startsWith('about:') ||
          url.startsWith('edge://')
        ) {
          return {
            valid: false,
            code: 'UNSUPPORTED_PAGE',
            error: `Cannot automate restricted internal page (${url}). Please switch to a web page.`,
          };
        }

        return { valid: true, tab };
      } catch (err: unknown) {
        return {
          valid: false,
          code: 'TAB_QUERY_FAILED',
          error: `Failed to inspect tab #${tabId}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // Standalone fallback
    return { valid: true };
  }

  /**
   * Deliberately switch the browser's active tab to the specified target tab.
   */
  public async switchActiveTab(
    newTabId: number
  ): Promise<{ success: boolean; error?: string; code?: string }> {
    const val = await this.validateTabIdentity(newTabId);
    if (!val.valid) {
      return { success: false, error: val.error, code: val.code };
    }

    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.update) {
      try {
        await chrome.tabs.update(newTabId, { active: true });
        if (val.tab?.windowId && chrome.windows && chrome.windows.update) {
          await chrome.windows.update(val.tab.windowId, { focused: true });
        }
        return { success: true };
      } catch (err: unknown) {
        return {
          success: false,
          code: 'TAB_SWITCH_FAILED',
          error: `Could not activate tab #${newTabId}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    return { success: true };
  }

  /**
   * Reassign a task to a different tab, transferring lock lease safely.
   */
  public async reassignTaskTab(
    taskId: string,
    oldTabId: number,
    newTabId: number
  ): Promise<{ success: boolean; error?: string; code?: string }> {
    if (oldTabId === newTabId) {
      return { success: true };
    }

    const val = await this.validateTabIdentity(newTabId);
    if (!val.valid) {
      return { success: false, error: val.error, code: val.code };
    }

    // Check if new tab is locked by someone else
    if (this.isTabLocked(newTabId) && this.getTaskForTab(newTabId) !== taskId) {
      return {
        success: false,
        code: 'TARGET_TAB_LOCKED',
        error: `New target tab #${newTabId} is currently locked by another task.`,
      };
    }

    // Transfer lease
    this.releaseTabLease(oldTabId, taskId);
    this.acquireTabLease(newTabId, taskId);

    // Switch active tab in browser
    await this.switchActiveTab(newTabId);

    return { success: true };
  }

  /**
   * Strictly validate evidence correlation to prevent cross-tab or stale evidence from authorizing execution.
   */
  public validateEvidenceCorrelation(
    expectedTabId: number,
    evidenceTabId: number | string,
    snapshotGeneration?: number
  ): { valid: boolean; error?: string; code?: string } {
    const evTabNum = typeof evidenceTabId === 'number' ? evidenceTabId : Number(evidenceTabId);

    if (isNaN(evTabNum) || evTabNum !== expectedTabId) {
      return {
        valid: false,
        code: 'TAB_MISMATCH',
        error: `Evidence tab #${evidenceTabId} does not match expected task tab #${expectedTabId}. Cross-tab action execution rejected.`,
      };
    }

    if (snapshotGeneration !== undefined) {
      const activeGen = this.getTabGeneration(expectedTabId);
      // If active generation has advanced past the snapshot generation, evidence is stale
      if (activeGen > 0 && snapshotGeneration < activeGen) {
        return {
          valid: false,
          code: 'STALE_SNAPSHOT',
          error: `Perception snapshot generation ${snapshotGeneration} is stale (active generation is ${activeGen}). Execution rejected.`,
        };
      }
    }

    return { valid: true };
  }

  /**
   * Listen to tab closures to automatically release leases and clean up state.
   */
  private initTabLifecycleListeners(): void {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onRemoved) {
      chrome.tabs.onRemoved.addListener((tabId) => {
        this.tabLeases.delete(tabId);
        this.tabPerceptions.delete(tabId);
        this.tabGenerations.delete(tabId);
      });
    }
  }
}
