// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TabsView } from '../../extension/sidepanel/src/components/TabsView';
import type { TargetTab } from '../../extension/shared/types';

// Enable React act environment for JSDOM
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('TabsView streamlined workspace UI', () => {
  let container: HTMLDivElement;
  let root: Root;

  const sampleTabs: TargetTab[] = [
    {
      id: 1,
      title: 'GitHub - Issues & Pull Requests',
      url: 'https://github.com/issues',
      favicon: 'https://github.com/favicon.ico',
      isLocked: false,
      elementCount: 0,
    },
    {
      id: 2,
      title: 'Project Documentation',
      url: 'https://docs.example.org/guide',
      isLocked: false,
      elementCount: 12,
    },
    {
      id: 3,
      title: 'Online Store - Laptops',
      url: 'https://shop.example.com/laptops',
      isLocked: false,
      elementCount: 0,
    },
  ];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('drops wireframe boxes and hides zero-state telemetry while showing positive element counts', async () => {
    await act(async () => {
      root.render(
        React.createElement(TabsView, {
          selectedTargetTabId: 1,
          onSelectTargetTab: vi.fn(),
          targetTabs: sampleTabs,
        })
      );
    });

    const text = container.textContent || '';
    expect(text).not.toContain('0 elements grounded');
    expect(text).not.toContain('Current Window');
    expect(text).toContain('12 elements grounded');
    expect(container.querySelector('.aspect-\\[16\\/9\\]')).toBeNull();
  });

  it('hides empty filter chips (Locked 0, Completed 0) and uses glassmorphic Open New Tab button', async () => {
    await act(async () => {
      root.render(
        React.createElement(TabsView, {
          selectedTargetTabId: 1,
          onSelectTargetTab: vi.fn(),
          targetTabs: sampleTabs,
        })
      );
    });

    const filterButtons = Array.from(container.querySelectorAll('.tabs-filters button'));
    const filterLabels = filterButtons.map((b) => b.textContent?.trim() || '');

    expect(filterLabels.some((l) => l.includes('All Tabs'))).toBe(true);
    expect(filterLabels.some((l) => l.includes('Active'))).toBe(true);
    expect(filterLabels.some((l) => l.includes('Inactive'))).toBe(true);
    expect(filterLabels.some((l) => l.includes('Locked'))).toBe(false);
    expect(filterLabels.some((l) => l.includes('Completed'))).toBe(false);

    const newTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open New Tab')
    );
    expect(newTabBtn).toBeTruthy();
    expect(newTabBtn?.className).toContain('bg-white/[0.08]');
    expect(newTabBtn?.className).not.toContain('bg-gold');
  });

  it('renders 24px favicon containers and blue active agent target styling without checkboxes or bottom Use for Agent buttons', async () => {
    await act(async () => {
      root.render(
        React.createElement(TabsView, {
          selectedTargetTabId: 1,
          onSelectTargetTab: vi.fn(),
          targetTabs: sampleTabs,
        })
      );
    });

    expect(container.querySelectorAll('input[type="checkbox"]').length).toBe(0);
    expect(container.textContent).not.toContain('Use for Agent');

    const activeTargetPill = Array.from(container.querySelectorAll('span')).find((s) =>
      s.textContent?.includes('Active Agent Target')
    );
    expect(activeTargetPill).toBeTruthy();
    expect(activeTargetPill?.className).toContain('bg-blue-500/15');
    expect(activeTargetPill?.className).toContain('text-blue-300');

    const faviconImg = container.querySelector('img[src="https://github.com/favicon.ico"]');
    expect(faviconImg).toBeTruthy();
    expect(faviconImg?.parentElement?.className).toContain('w-6 h-6');
    expect(faviconImg?.parentElement?.className).toContain('bg-white/[0.06]');
  });

  it('toggles selection by clicking anywhere on a card and shows floating bar when 2+ tabs are selected', async () => {
    const onSelectTargetTab = vi.fn();
    const onChatWithSelected = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TabsView, {
          selectedTargetTabId: 1,
          onSelectTargetTab,
          onChatWithSelected,
          targetTabs: sampleTabs,
        })
      );
    });

    const cards = Array.from(container.querySelectorAll('.tabs-content [role="button"]'));
    expect(cards.length).toBe(3);

    // Click first card
    await act(async () => {
      (cards[0] as HTMLElement).click();
    });
    expect(cards[0].getAttribute('aria-pressed')).toBe('true');
    expect(cards[0].className).toContain('ring-1 ring-blue-500/50');
    expect(container.querySelector('.tabs-floating-bar')).toBeNull();

    // Click second card -> floating bar slides up
    await act(async () => {
      (cards[1] as HTMLElement).click();
    });
    expect(cards[1].getAttribute('aria-pressed')).toBe('true');

    const floatingBar = container.querySelector('.tabs-floating-bar');
    expect(floatingBar).toBeTruthy();
    expect(floatingBar?.textContent).toContain(
      '2 tabs selected — Ask VisionAgent across these tabs'
    );

    const chatBtn = Array.from(floatingBar!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chat with Selected')
    );
    expect(chatBtn).toBeTruthy();

    await act(async () => {
      (chatBtn as HTMLElement).click();
    });
    expect(onChatWithSelected).toHaveBeenCalledWith([1, 2]);
  });

  it('shows window grouping and window filter only when multiple Chrome windows exist', async () => {
    (globalThis as unknown as { chrome?: unknown }).chrome = {
      tabs: {
        query: vi.fn((_q, cb: (tabs: chrome.tabs.Tab[]) => void) =>
          cb([
            {
              id: 10,
              windowId: 100,
              title: 'Window One Tab',
              url: 'https://github.com/org/repo',
              active: true,
            } as chrome.tabs.Tab,
            {
              id: 20,
              windowId: 200,
              title: 'Window Two Tab',
              url: 'https://docs.example.com',
              active: false,
            } as chrome.tabs.Tab,
          ])
        ),
      },
    };

    await act(async () => {
      root.render(
        React.createElement(TabsView, {
          selectedTargetTabId: 10,
          onSelectTargetTab: vi.fn(),
        })
      );
    });

    const text = container.textContent || '';
    expect(text).toContain('Current Window');
    expect(text).toContain('Window 200');
    expect(text).toContain('All Windows');
  });
});
