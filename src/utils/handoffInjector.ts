import type { AiPresetId } from './browserEngine';
import { DEFAULT_INPUT_SELECTORS, type ScraperProfile } from './transcriptExtractor';

export const RAW_MD_AUTO_SUGGEST_CHAR_LIMIT = 12_000;

export function isStrictQuotaProvider(presetId: AiPresetId): boolean {
  return presetId === 'claude';
}

/**
 * Defaults to OFF (Brief-Only Mode) when transferring to strict-quota providers like Claude
 * or when the raw transcript is >= 12,000 characters. Only auto-suggests ON if under 12,000
 * characters AND targeting non-strict-quota providers.
 */
export function shouldDefaultAttachRawMd(
  rawTranscriptCharCount: number,
  isStrictQuotaTarget: boolean
): boolean {
  if (isStrictQuotaTarget) return false;
  return rawTranscriptCharCount > 0 && rawTranscriptCharCount < RAW_MD_AUTO_SUGGEST_CHAR_LIMIT;
}

export interface ActiveHandoffBanner {
  transcriptId: string;
  sourceProviderId: AiPresetId;
  sourceProviderLabel: string;
  targetTabId: string;
  targetProviderId: AiPresetId;
  targetProviderLabel: string;
  rawTranscriptPath: string;
  rawFileName: string;
  handoffBriefPath: string;
  handoffBriefText: string;
  hopNumber: number;
  injectionSucceeded: boolean;
  matchedSelector: string | null;
  attachRawMdMode: boolean;
}

export interface PromptInjectionResult {
  injected: boolean;
  matchedSelector: string | null;
  reason?: string;
}

export function buildTransferPrompt(params: {
  handoffBriefContent: string;
  sourceProviderLabel: string;
  rawTranscriptFileName: string;
  attachRawMd?: boolean;
}): string {
  const {
    handoffBriefContent,
    sourceProviderLabel,
    rawTranscriptFileName,
    attachRawMd = false,
  } = params;
  return [
    `I am continuing an engineering conversation transferred from ${sourceProviderLabel} because the session hit a usage limit or required cross-model handoff.`,
    attachRawMd
      ? `Below is the Self-Sufficient State Snapshot brief alongside the attached raw transcript file \`${rawTranscriptFileName}\`. Review all 5 sections carefully and await my next instruction:`
      : 'Below is the Self-Sufficient State Snapshot handoff brief (Brief-Only Mode to preserve your quota; raw `.md` omitted because active code, file paths, schemas, and constraints are preserved verbatim). Review all 5 sections and await my next instruction:',
    '',
    handoffBriefContent.trim(),
  ].join('\n');
}

export function buildRawFileProviderUri(rawTranscriptPath: string): string {
  const fileName = rawTranscriptPath.split('/').pop() || 'chat_transcript.md';
  return `content://com.multiai.browser.fileprovider/transcripts/${fileName}`;
}

export function isPromptInputReadyInDom(
  container: Element | null,
  profile: ScraperProfile
): boolean {
  if (!container) return false;
  const selectors = profile.inputSelectors.length
    ? profile.inputSelectors
    : DEFAULT_INPUT_SELECTORS;
  for (const selector of selectors) {
    try {
      const el = container.querySelector(selector);
      if (el && !(el as HTMLTextAreaElement).disabled) {
        return true;
      }
    } catch {
      // Ignore malformed user selector
    }
  }
  return false;
}

/**
 * Mirrors HandoffInjector.kt's evaluateJavascript() injection directly on a WebView DOM container:
 * uses native value setters for textarea/input and contentEditable/execCommand updates, then
 * dispatches input, change, and keyup events without auto-submitting.
 */
export function injectPromptIntoDomContainer(params: {
  container: Element | null;
  profile: ScraperProfile;
  promptText: string;
}): PromptInjectionResult {
  const { container, profile, promptText } = params;
  if (!container) {
    return {
      injected: false,
      matchedSelector: null,
      reason: 'Target WebView container not mounted',
    };
  }

  const selectors = profile.inputSelectors.length
    ? profile.inputSelectors
    : DEFAULT_INPUT_SELECTORS;

  let target: Element | null = null;
  let matchedSelector: string | null = null;

  for (const selector of selectors) {
    try {
      const candidate = container.querySelector(selector);
      if (candidate && !(candidate as HTMLTextAreaElement).disabled) {
        target = candidate;
        matchedSelector = selector;
        break;
      }
    } catch {
      // Ignore invalid selector
    }
  }

  if (!target) {
    return {
      injected: false,
      matchedSelector: null,
      reason: 'No matching prompt input element found',
    };
  }

  const doc = container.ownerDocument;
  const win = doc?.defaultView;

  if (typeof (target as HTMLElement).focus === 'function') {
    (target as HTMLElement).focus();
  }

  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'input') {
    const proto =
      tag === 'textarea'
        ? win?.HTMLTextAreaElement?.prototype
        : win?.HTMLInputElement?.prototype;
    const descriptor = proto
      ? Object.getOwnPropertyDescriptor(proto, 'value')
      : undefined;
    if (descriptor?.set) {
      descriptor.set.call(target, promptText);
    } else {
      (target as HTMLTextAreaElement).value = promptText;
    }
  } else {
    let inserted = false;
    if (doc && win) {
      const selection = win.getSelection();
      if (selection) {
        const range = doc.createRange();
        range.selectNodeContents(target);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      try {
        inserted =
          typeof doc.execCommand === 'function' &&
          doc.execCommand('insertText', false, promptText);
      } catch {
        inserted = false;
      }
    }
    if (!inserted || !target.textContent?.trim()) {
      target.textContent = promptText;
    }
  }

  const EventCtor = win?.Event ?? Event;
  const InputEventCtor =
    win?.InputEvent ?? (typeof InputEvent !== 'undefined' ? InputEvent : EventCtor);
  const KeyboardEventCtor =
    win?.KeyboardEvent ??
    (typeof KeyboardEvent !== 'undefined' ? KeyboardEvent : EventCtor);

  try {
    target.dispatchEvent(
      new InputEventCtor('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: promptText,
      })
    );
  } catch {
    target.dispatchEvent(new EventCtor('input', { bubbles: true }));
  }

  target.dispatchEvent(new EventCtor('change', { bubbles: true }));
  target.dispatchEvent(
    new KeyboardEventCtor('keyup', {
      bubbles: true,
      key: ' ',
      code: 'Space',
    })
  );

  return {
    injected: true,
    matchedSelector,
  };
}
