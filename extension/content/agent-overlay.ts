/**
 * VisionAgent — Visual Agent Overlay
 *
 * Renders non-intrusive bounding box highlights and element labels on the target page
 * inside an isolated Shadow DOM host.
 */

import { BoundingBox } from '../shared/types';

export class AgentOverlay {
  private static hostElement: HTMLElement | null = null;
  private static shadowRoot: ShadowRoot | null = null;
  private static highlightBox: HTMLDivElement | null = null;
  private static badgeLabel: HTMLSpanElement | null = null;

  /**
   * Ensure the isolated shadow host exists in the document.
   */
  private static ensureHost(): void {
    if (this.hostElement && this.hostElement.isConnected) {
      return;
    }

    if (typeof document === 'undefined') return;

    let host = document.getElementById('visionagent-overlay-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'visionagent-overlay-host';
      host.style.position = 'fixed';
      host.style.top = '0';
      host.style.left = '0';
      host.style.width = '100vw';
      host.style.height = '100vh';
      host.style.pointerEvents = 'none';
      host.style.zIndex = '2147483647';
      document.documentElement.appendChild(host);
    }

    this.hostElement = host;
    if (!host.shadowRoot) {
      this.shadowRoot = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        .va-box {
          position: absolute;
          border: 2px solid #38bdf8;
          background: rgba(56, 189, 248, 0.12);
          border-radius: 4px;
          pointer-events: none;
          box-shadow: 0 0 10px rgba(56, 189, 248, 0.5);
          transition: all 0.15s ease-out;
          display: none;
        }
        .va-badge {
          position: absolute;
          top: -22px;
          left: -2px;
          background: #0284c7;
          color: #ffffff;
          font-family: ui-monospace, monospace;
          font-size: 10px;
          font-weight: 600;
          padding: 2px 6px;
          border-radius: 3px;
          white-space: nowrap;
          box-shadow: 0 2px 5px rgba(0,0,0,0.4);
        }
      `;
      this.shadowRoot.appendChild(style);

      this.highlightBox = document.createElement('div');
      this.highlightBox.className = 'va-box';
      this.badgeLabel = document.createElement('span');
      this.badgeLabel.className = 'va-badge';
      this.highlightBox.appendChild(this.badgeLabel);
      this.shadowRoot.appendChild(this.highlightBox);
    }
  }

  /**
   * Highlight a bounding box with an optional element identifier label.
   */
  public static highlight(bbox: BoundingBox, label: string = 'Target Element'): void {
    this.ensureHost();
    if (!this.highlightBox || !this.badgeLabel) return;

    this.highlightBox.style.left = `${bbox.x + window.scrollX}px`;
    this.highlightBox.style.top = `${bbox.y + window.scrollY}px`;
    this.highlightBox.style.width = `${bbox.width}px`;
    this.highlightBox.style.height = `${bbox.height}px`;
    this.badgeLabel.textContent = label;
    this.highlightBox.style.display = 'block';
  }

  /**
   * Clear the active highlight overlay.
   */
  public static clear(): void {
    if (this.highlightBox) {
      this.highlightBox.style.display = 'none';
    }
  }

  /**
   * Remove the host element completely from the document.
   */
  public static destroy(): void {
    if (this.hostElement && this.hostElement.isConnected) {
      this.hostElement.remove();
    }
    this.hostElement = null;
    this.shadowRoot = null;
    this.highlightBox = null;
    this.badgeLabel = null;
  }
}
