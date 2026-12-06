/**
 * VisionAgent — Screenshot Privacy Masking & Verification
 *
 * Redacts sensitive DOM element bounding boxes on captured screenshots using
 * solid black overlays, scaled accurately by viewport/device-pixel ratio, and
 * verifies that masked pixels were genuinely zeroed before returning.
 */

import type { BoundingBox, PerceptionElement, PerceptionSnapshot } from './types';

const SENSITIVE_PII_TYPES = new Set([
  'password',
  'otp',
  'card',
  'cvv',
  'secret',
  'id',
  'bank',
]);

const SENSITIVE_LABEL_REGEX =
  /\b(?:password|passwd|passphrase|otp|one[\s_-]*time|verification[\s_-]*code|verify[\s_-]*code|auth[\s_-]*code|2fa|mfa|totp|credit[\s_-]*card|debit[\s_-]*card|card[\s_-]*number|cardnumber|cvv|cvc|ccv|security[\s_-]*code|recovery[\s_-]*code|backup[\s_-]*code|api[\s_-]*key|apikey|private[\s_-]*key|access[\s_-]*token|secret|ssn|aadhaar|pin[\s_-]*code)\b/i;

const SENSITIVE_AUTOCOMPLETE_TOKENS = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
]);

export interface ScreenshotMaskResult {
  ok: boolean;
  dataUrl?: string;
  error?: string;
  code?: string;
  maskedApplied?: boolean;
  maskedRegionsCount?: number;
  bitmapWidth?: number;
  bitmapHeight?: number;
}

/**
 * Determine whether a perceived element contains or collects sensitive information
 * that MUST be visually masked in any captured screenshot.
 */
export function isSensitiveElementForMasking(elem: PerceptionElement): boolean {
  if (elem.isSensitive === true) return true;
  if (elem.type === 'password') return true;
  if (elem.piiType && SENSITIVE_PII_TYPES.has(elem.piiType.toLowerCase())) return true;
  if (elem.attributes?.inputType === 'password') return true;

  if (elem.attributes?.autocomplete) {
    const tokens = elem.attributes.autocomplete.toLowerCase().split(/\s+/);
    if (tokens.some((t) => SENSITIVE_AUTOCOMPLETE_TOKENS.has(t))) {
      return true;
    }
  }

  if (typeof elem.value === 'string') {
    const val = elem.value.trim();
    if (
      val === '[PROTECTED_PASSWORD]' ||
      /^\[(?:PROTECTED|SECRET|CARD|ID|OTP)(?:_[A-Z0-9]+)?\]$/.test(val)
    ) {
      return true;
    }
  }

  const labelAndId = `${elem.label || ''} ${elem.attributes?.domId || ''}`.trim();
  if (labelAndId && SENSITIVE_LABEL_REGEX.test(labelAndId)) {
    return true;
  }

  return false;
}

/**
 * Verify that all pixels in the masked rectangle [sx, sy, sw, sh] are genuinely black.
 */
function verifyCanvasRegionBlack(
  ctx: OffscreenCanvasRenderingContext2D,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): boolean {
  if (sw <= 0 || sh <= 0) return false;
  const imgData = ctx.getImageData(sx, sy, sw, sh).data;
  // Sample every pixel (4 bytes: R, G, B, A)
  for (let i = 0; i < imgData.length; i += 4) {
    if (imgData[i] !== 0 || imgData[i + 1] !== 0 || imgData[i + 2] !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Detect sensitive element bounding boxes from snapshot, scale for DPR/resolution,
 * fill solid black rectangles, and verify the rendered pixels before returning.
 */
export async function maskSensitiveScreenshotRegions(
  dataUrl: string,
  snapshot?: PerceptionSnapshot,
  options?: {
    fallbackViewport?: { width?: number; height?: number; devicePixelRatio?: number };
    outputMimeType?: 'image/jpeg' | 'image/png';
  }
): Promise<ScreenshotMaskResult> {
  if (!snapshot || !snapshot.elements || snapshot.elements.length === 0) {
    return { ok: true, dataUrl, maskedApplied: false, maskedRegionsCount: 0 };
  }

  const sensitiveElements = snapshot.elements.filter(isSensitiveElementForMasking);
  if (sensitiveElements.length === 0) {
    return { ok: true, dataUrl, maskedApplied: false, maskedRegionsCount: 0 };
  }

  // Fail closed if any sensitive element lacks valid positive bounding coordinates
  const sensitiveBoxes: BoundingBox[] = [];
  for (const e of sensitiveElements) {
    if (
      !e.bbox ||
      !Number.isFinite(e.bbox.x) ||
      !Number.isFinite(e.bbox.y) ||
      !Number.isFinite(e.bbox.width) ||
      !Number.isFinite(e.bbox.height) ||
      e.bbox.width <= 0 ||
      e.bbox.height <= 0
    ) {
      return {
        ok: false,
        code: 'UNMASKED_SENSITIVE_CONTENT',
        error: `Sensitive field "${e.label || e.type}" has invalid or missing bounds. Screenshot blocked to prevent unmasked credential leak.`,
      };
    }
    sensitiveBoxes.push(e.bbox);
  }

  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const bitmap = await createImageBitmap(blob);

      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return {
          ok: false,
          code: 'CANVAS_CONTEXT_FAILED',
          error: 'Failed to acquire 2D rendering context for screenshot privacy masking.',
        };
      }

      // Draw original screenshot
      ctx.drawImage(bitmap, 0, 0);

      // Scale CSS pixel bounding boxes to captured screenshot pixel dimensions (DPR / scaling)
      const viewportW =
        snapshot.viewport?.width && snapshot.viewport.width > 0
          ? snapshot.viewport.width
          : options?.fallbackViewport?.width;
      const viewportH =
        snapshot.viewport?.height && snapshot.viewport.height > 0
          ? snapshot.viewport.height
          : options?.fallbackViewport?.height;
      const dpr =
        snapshot.viewport?.devicePixelRatio && snapshot.viewport.devicePixelRatio > 0
          ? snapshot.viewport.devicePixelRatio
          : options?.fallbackViewport?.devicePixelRatio &&
              options.fallbackViewport.devicePixelRatio > 0
            ? options.fallbackViewport.devicePixelRatio
            : 1;

      const scaleX = viewportW && viewportW > 0 ? bitmap.width / viewportW : dpr;
      const scaleY = viewportH && viewportH > 0 ? bitmap.height / viewportH : dpr;

      let maskedCount = 0;
      ctx.fillStyle = '#000000';

      for (const box of sensitiveBoxes) {
        const rawX = box.x * scaleX;
        const rawY = box.y * scaleY;
        const rawRight = (box.x + box.width) * scaleX;
        const rawBottom = (box.y + box.height) * scaleY;

        const sx = Math.max(0, Math.floor(rawX));
        const sy = Math.max(0, Math.floor(rawY));
        const ex = Math.min(bitmap.width, Math.ceil(rawRight));
        const ey = Math.min(bitmap.height, Math.ceil(rawBottom));
        const sw = Math.max(0, ex - sx);
        const sh = Math.max(0, ey - sy);

        // If box overlaps the visible captured screenshot, draw & verify mask
        const overlapsViewport =
          rawRight > 0 && rawBottom > 0 && rawX < bitmap.width && rawY < bitmap.height;

        if (overlapsViewport) {
          if (sw <= 0 || sh <= 0) {
            return {
              ok: false,
              code: 'MASK_VERIFICATION_FAILED',
              error: 'Sensitive region collapsed to zero area after scaling; blocking screenshot.',
            };
          }
          ctx.fillRect(sx, sy, sw, sh);
          if (!verifyCanvasRegionBlack(ctx, sx, sy, sw, sh)) {
            return {
              ok: false,
              code: 'MASK_VERIFICATION_FAILED',
              error: 'Post-mask pixel verification failed for a sensitive region.',
            };
          }
          maskedCount++;
        }
      }

      if (maskedCount === 0) {
        return {
          ok: false,
          code: 'UNMASKED_SENSITIVE_CONTENT',
          error:
            'Sensitive fields were detected, but none overlapped valid screenshot coordinates for verified masking.',
        };
      }

      const outputMime = options?.outputMimeType || 'image/jpeg';
      const maskedBlob = await canvas.convertToBlob(
        outputMime === 'image/png'
          ? { type: 'image/png' }
          : { type: 'image/jpeg', quality: 0.85 }
      );
      const reader = new FileReader();
      const maskedDataUrl = await new Promise<string>((resolve, reject) => {
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(maskedBlob);
      });

      return {
        ok: true,
        dataUrl: maskedDataUrl,
        maskedApplied: true,
        maskedRegionsCount: maskedCount,
        bitmapWidth: bitmap.width,
        bitmapHeight: bitmap.height,
      };
    } catch (err) {
      return {
        ok: false,
        code: 'VISUAL_MASKING_ERROR',
        error: `Error applying visual privacy mask: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Fail closed when canvas visual masking is unavailable
  return {
    ok: false,
    code: 'UNMASKED_SENSITIVE_CONTENT',
    error:
      'Sensitive fields detected on page, but canvas visual masking is unavailable. Screenshot transmission blocked to prevent credential leak.',
  };
}
