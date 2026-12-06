import { describe, it, expect, beforeEach } from 'vitest';
import {
  LocalPrivacyGuard,
  TokenVault,
  isValidLuhn,
} from '../../extension/shared/privacy-pipeline';

describe('LocalPrivacyGuard & TokenVault', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
  });

  describe('Luhn Algorithm Card Validation', () => {
    it('validates authentic credit card checksums', () => {
      // Visa test card
      expect(isValidLuhn('4111 1111 1111 1111')).toBe(true);
      // Mastercard test card
      expect(isValidLuhn('5424-1801-2345-6789')).toBe(true);
      // Invalid checksum
      expect(isValidLuhn('4111 1111 1111 1112')).toBe(false);
      // Non-card number length
      expect(isValidLuhn('12345')).toBe(false);
    });
  });

  describe('PII Redaction', () => {
    it('redacts email addresses to symbolic [EMAIL_1] token', () => {
      const text = 'Contact support at alice.smith@corp.example.com for assistance.';
      const res = LocalPrivacyGuard.redact(text);

      expect(res.redactedText).toBe('Contact support at [EMAIL_1] for assistance.');
      expect(res.tokensCount).toBe(1);

      // Verify vault mapping exists locally
      const vault = TokenVault.getInstance();
      expect(vault.resolve('[EMAIL_1]')).toBe('alice.smith@corp.example.com');
    });

    it('redacts multiple unique emails with distinct tokens', () => {
      const text = 'From user1@test.com to user2@test.com';
      const res = LocalPrivacyGuard.redact(text);

      expect(res.redactedText).toBe('From [EMAIL_1] to [EMAIL_2]');
      expect(res.tokensCount).toBe(2);

      const vault = TokenVault.getInstance();
      expect(vault.resolve('[EMAIL_1]')).toBe('user1@test.com');
      expect(vault.resolve('[EMAIL_2]')).toBe('user2@test.com');
    });

    it('redacts Indian and international phone numbers to [PHONE_1]', () => {
      const text = 'Call +91 9876543210 or US line (555) 234-5678';
      const res = LocalPrivacyGuard.redact(text);

      expect(res.tokensCount).toBe(2);
      expect(res.redactedText).toContain('[PHONE_1]');
      expect(res.redactedText).toContain('[PHONE_2]');
      expect(res.redactedText).not.toContain('9876543210');
      expect(res.redactedText).not.toContain('555-234-5678');
    });

    it('redacts genuine credit card numbers while preserving arbitrary numbers', () => {
      const text = 'Payment with card 4111 1111 1111 1111 and order #992381203';
      const res = LocalPrivacyGuard.redact(text);

      expect(res.tokensCount).toBe(1);
      expect(res.redactedText).toContain('[CARD_1]');
      expect(res.redactedText).not.toContain('4111');
      expect(res.redactedText).toContain('order #992381203');
    });

    it('redacts PAN cards, Aadhaar numbers, and SSN', () => {
      const panText = 'Taxpayer PAN: ABCDE1234F';
      expect(LocalPrivacyGuard.redact(panText).redactedText).toBe('Taxpayer PAN: [ID_1]');

      const aadhaarText = 'UID: 2345 6789 0123';
      expect(LocalPrivacyGuard.redact(aadhaarText).redactedText).toBe('UID: [ID_2]');

      const ssnText = 'SSN: 123-45-6789';
      expect(LocalPrivacyGuard.redact(ssnText).redactedText).toBe('SSN: [ID_3]');
    });

    it('redacts API secret keys (OpenAI, Google API)', () => {
      const keyText = 'OpenAI: sk-proj-1234567890abcdef12345678 and Google: AIzaSyD1234567890abcdef1234567890abcdef';
      const res = LocalPrivacyGuard.redact(keyText);

      expect(res.tokensCount).toBe(2);
      expect(res.redactedText).toContain('[SECRET_1]');
      expect(res.redactedText).toContain('[SECRET_2]');
      expect(res.redactedText).not.toContain('sk-proj');
      expect(res.redactedText).not.toContain('AIzaSyD');
    });
  });

  describe('Password & Sensitive Element Sanitization', () => {
    it('strictly replaces password field values with [PROTECTED_PASSWORD]', () => {
      const result = LocalPrivacyGuard.sanitizeElementValue(
        'Password Input',
        'SuperSecret123!',
        true // isPasswordField
      );
      expect(result.sanitizedValue).toBe('[PROTECTED_PASSWORD]');
      expect(result.redacted).toBe(true);
    });

    it('redacts values for fields whose labels indicate sensitive credentials (PIN, CVV, OTP)', () => {
      const cvvResult = LocalPrivacyGuard.sanitizeElementValue('Security Code (CVV)', '789', false);
      expect(cvvResult.sanitizedValue).toBe('[SECRET_1]');
      expect(cvvResult.redacted).toBe(true);

      const pinResult = LocalPrivacyGuard.sanitizeElementValue('ATM PIN', '4321', false);
      expect(pinResult.sanitizedValue).toBe('[SECRET_2]');
      expect(pinResult.redacted).toBe(true);
    });

    it('preserves already-symbolic placeholders without double tokenization', () => {
      const result = LocalPrivacyGuard.sanitizeElementValue('Email', '[EMAIL_1]', false);
      expect(result.sanitizedValue).toBe('[EMAIL_1]');
      expect(result.redacted).toBe(false);
    });
  });

  describe('URL Query Parameter Sanitization', () => {
    it('strips all authentication and session query parameters', () => {
      const url =
        'https://app.example.com/dashboard?token=xyz123&session=sess_abc&auth=jwt_token&query=search+term';
      const sanitized = LocalPrivacyGuard.sanitizeUrl(url);

      expect(sanitized).not.toContain('xyz123');
      expect(sanitized).not.toContain('sess_abc');
      expect(sanitized).not.toContain('jwt_token');
      expect(sanitized).toContain('query=search+term');
    });

    it('handles URLs without query params cleanly', () => {
      const url = 'https://github.com/swaroop-bh/VisionAgent';
      expect(LocalPrivacyGuard.sanitizeUrl(url)).toBe(url);
    });
  });
});
