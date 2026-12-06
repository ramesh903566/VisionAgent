import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { toSanitizedContext } from '../../extension/shared/types';
import { TokenVault } from '../../extension/shared/privacy-pipeline';

describe('DOMPerceiver', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
  });

  it('extracts interactive elements and computes semantic types correctly', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head><title>Test Page Form</title></head>
        <body>
          <button id="btn-submit">Submit Form</button>
          <a href="https://example.com/docs" id="link-docs">Documentation</a>
          <input type="text" id="input-search" placeholder="Search articles" value="query" />
          <input type="checkbox" id="chk-agree" checked />
          <select id="sel-country">
            <option value="US">United States</option>
          </select>
          <textarea id="txt-bio" placeholder="Write biography"></textarea>
          <div role="button" id="custom-btn">Custom Div Button</div>
        </body>
      </html>
    `;

    const dom = new JSDOM(html, { url: 'https://example.com/form' });
    const snapshot = DOMPerceiver.captureSnapshot(1, dom.window.document);

    expect(snapshot.title).toBe('Test Page Form');
    expect(snapshot.urlSanitized).toBe('https://example.com/form');
    expect(snapshot.elements.length).toBe(7);

    // Verify types
    const types = snapshot.elements.map((e) => e.type);
    expect(types).toContain('button');
    expect(types).toContain('link');
    expect(types).toContain('input');
    expect(types).toContain('checkbox');
    expect(types).toContain('select');
    expect(types).toContain('textarea');

    // Verify monotonic IDs
    expect(snapshot.elements.map((e) => e.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('resolves accessible names using ARIA labelledby, aria-label, and label[for]', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <span id="label-for-field">Full Legal Name</span>
          <input type="text" id="inp-1" aria-labelledby="label-for-field" />

          <button id="btn-icon" aria-label="Close Dialog">X</button>

          <label for="inp-email">Email Address</label>
          <input type="text" id="inp-email" />

          <input type="text" id="inp-ph" placeholder="Enter postal code" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html, { url: 'https://example.com/labels' });
    const snapshot = DOMPerceiver.captureSnapshot(2, dom.window.document);

    const labels = snapshot.elements.map((e) => e.label);
    expect(labels).toContain('Full Legal Name');
    expect(labels).toContain('Close Dialog');
    expect(labels).toContain('Email Address');
    expect(labels).toContain('Enter postal code');
  });

  it('excludes invisible, hidden, and aria-hidden elements', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <button id="btn-visible">Visible Button</button>
          <button id="btn-hidden" hidden>Hidden Button</button>
          <button id="btn-aria-hidden" aria-hidden="true">Aria Hidden Button</button>
          <input type="hidden" id="inp-hidden-type" value="csrf_token" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html);
    const snapshot = DOMPerceiver.captureSnapshot(3, dom.window.document);

    expect(snapshot.elements.length).toBe(1);
    expect(snapshot.elements[0].label).toBe('Visible Button');
  });

  it('protects password fields: never collects raw password and marks as [PROTECTED_PASSWORD]', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <label for="pwd">User Password</label>
          <input type="password" id="pwd" value="SuperSecretValue123" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html);
    const snapshot = DOMPerceiver.captureSnapshot(4, dom.window.document);

    expect(snapshot.elements.length).toBe(1);
    const pwdElem = snapshot.elements[0];
    expect(pwdElem.label).toBe('User Password');
    expect(pwdElem.value).toBe('[PROTECTED_PASSWORD]');
  });

  it('redacts sensitive PII in labels and input values during perception', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <button>Send to john.doe@enterprise.com</button>
          <input type="text" aria-label="Phone Input" value="+91 9876543210" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html);
    const snapshot = DOMPerceiver.captureSnapshot(5, dom.window.document);

    expect(snapshot.elements.length).toBe(2);
    expect(snapshot.elements[0].label).toContain('[EMAIL_1]');
    expect(snapshot.elements[0].label).not.toContain('john.doe@enterprise.com');

    expect(snapshot.elements[1].value).toContain('[PHONE_1]');
    expect(snapshot.elements[1].value).not.toContain('9876543210');
    expect(snapshot.redactedTokensCount).toBe(2);
  });

  it('enforces maximum element bounds and truncates long labels', () => {
    const buttons = Array.from({ length: 25 }, (_, i) => `<button id="b-${i}">Button ${i}</button>`).join('\n');
    const longText = 'A'.repeat(500);
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <button id="long-btn">${longText}</button>
          ${buttons}
        </body>
      </html>
    `;

    const dom = new JSDOM(html);
    // Limit to max 10 elements
    const snapshot = DOMPerceiver.captureSnapshot(6, dom.window.document, {
      maxElements: 10,
      maxLabelLength: 100,
    });

    expect(snapshot.elements.length).toBe(10);
    // Verify first button label was truncated to maxLabelLength
    expect(snapshot.elements[0].label?.length).toBeLessThanOrEqual(100);
  });

  it('correctly converts PerceptionSnapshot to backend-compatible SanitizedContext', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head><title>Application Form</title></head>
        <body>
          <button id="btn-1">Submit</button>
          <input type="text" id="inp-1" placeholder="First Name" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html, { url: 'https://example.com/apply?token=secret123' });
    const snapshot = DOMPerceiver.captureSnapshot(7, dom.window.document);
    const context = toSanitizedContext(snapshot);

    expect(context.page_title).toBe('Application Form');
    expect(context.url_sanitized).toBe('https://example.com/apply');
    expect(context.image_included).toBe(false);
    expect(context.elements.length).toBe(2);
    expect(context.elements[0]).toEqual({
      id: 1,
      type: 'button',
      label: 'Submit',
      value: null,
    });
    expect(context.elements[1]).toEqual({
      id: 2,
      type: 'input',
      label: 'First Name',
      value: null,
    });
  });

  it('populates isSensitive, piiType, and attributes.inputType for password, OTP, card, CVV, recovery, API key, and autocomplete fields without leaking raw values', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <label for="f-pwd">Account Password</label>
          <input type="password" id="f-pwd" value="MyRawPass99!" />

          <label for="f-otp">One-Time Verification</label>
          <input type="text" id="f-otp" autocomplete="one-time-code" value="847291" />

          <label for="f-card">Card Number</label>
          <input type="text" id="f-card" autocomplete="cc-number" value="4111 1111 1111 1111" />

          <label for="f-cvv">Security Code</label>
          <input type="text" id="f-cvv" name="cvv" autocomplete="cc-csc" value="742" />

          <label for="f-rec">Backup Recovery Code</label>
          <input type="text" id="f-rec" value="RCV-9912-ABCD-8821" />

          <label for="f-api">API Key</label>
          <input type="text" id="f-api" value="sk-live-secret-token-1234567890" />

          <label for="f-normal">Search Query</label>
          <input type="text" id="f-normal" value="wireless headphones" />
        </body>
      </html>
    `;

    const dom = new JSDOM(html, { url: 'https://example.com/security-form' });
    const snapshot = DOMPerceiver.captureSnapshot(8, dom.window.document);

    const byId = (domId: string) =>
      snapshot.elements.find((e) => e.attributes?.domId === domId)!;

    const pwd = byId('f-pwd');
    expect(pwd.isSensitive).toBe(true);
    expect(pwd.piiType).toBe('password');
    expect(pwd.attributes?.inputType).toBe('password');
    expect(pwd.value).toBe('[PROTECTED_PASSWORD]');

    const otp = byId('f-otp');
    expect(otp.isSensitive).toBe(true);
    expect(otp.piiType).toBe('otp');
    expect(otp.attributes?.inputType).toBe('text');
    expect(otp.value).not.toContain('847291');

    const card = byId('f-card');
    expect(card.isSensitive).toBe(true);
    expect(card.piiType).toBe('card');
    expect(card.value).not.toContain('4111');

    const cvv = byId('f-cvv');
    expect(cvv.isSensitive).toBe(true);
    expect(cvv.piiType).toBe('cvv');
    expect(cvv.value).not.toContain('742');

    const rec = byId('f-rec');
    expect(rec.isSensitive).toBe(true);
    expect(rec.piiType).toBe('secret');
    expect(rec.value).not.toContain('RCV-9912-ABCD-8821');

    const api = byId('f-api');
    expect(api.isSensitive).toBe(true);
    expect(api.piiType).toBe('secret');
    expect(api.value).not.toContain('sk-live-secret-token-1234567890');

    const normal = byId('f-normal');
    expect(normal.isSensitive).toBe(false);
    expect(normal.piiType).toBeUndefined();
    expect(normal.attributes?.inputType).toBe('text');
    expect(normal.value).toBe('wireless headphones');

    // Ensure no raw secret value appears anywhere in serialized snapshot
    const serialized = JSON.stringify(snapshot);
    for (const secret of [
      'MyRawPass99!',
      '847291',
      '4111 1111 1111 1111',
      '742',
      'RCV-9912-ABCD-8821',
      'sk-live-secret-token-1234567890',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});
