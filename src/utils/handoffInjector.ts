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

const EXTERNAL_LINK_REGEX = /\b(?:https?|content):\/\/[^\s)\]>]+/gi;

export function stripExternalLinks(text: string): string {
  return text
    .replace(EXTERNAL_LINK_REGEX, '[link removed]')
    .replace(/\(\s*\[link removed\]\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
  const cleanBrief = stripExternalLinks(handoffBriefContent);
  return [
    `I am continuing an engineering conversation transferred from ${sourceProviderLabel} because the session hit a usage limit or required cross-model handoff.`,
    attachRawMd
      ? `Below is the Self-Sufficient State Snapshot brief alongside the attached raw transcript file \`${rawTranscriptFileName}\`. Review all 5 sections carefully and await my next instruction:`
      : 'Below is the Self-Sufficient State Snapshot handoff brief (Brief-Only Mode to preserve your quota; raw `.md` omitted because active code, file paths, schemas, and constraints are preserved verbatim). Review all 5 sections and await my next instruction:',
    '',
    cleanBrief,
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

export interface MarkdownFileAttachResult {
  attached: boolean;
  pasted: boolean;
  inputMatched: boolean;
  reason?: string;
}

/**
 * Mirrors HandoffInjector.buildAttachMarkdownFileScript in Kotlin:
 * constructs a text/markdown File + DataTransfer, dispatches synthetic paste onto the prompt
 * editor, and falls back to assigning .files + dispatching input/change on <input type="file">.
 */
export function attachMarkdownFileToDomContainer(params: {
  container: Element | null;
  profile: ScraperProfile;
  fileName: string;
  fileContent: string;
}): MarkdownFileAttachResult {
  const { container, profile, fileName, fileContent } = params;
  if (!container) {
    return {
      attached: false,
      pasted: false,
      inputMatched: false,
      reason: 'Target WebView container not mounted',
    };
  }

  const doc = container.ownerDocument;
  const win = doc?.defaultView;
  const EventCtor = win?.Event ?? Event;
  const FileCtor =
    (win as unknown as { File?: typeof File })?.File ??
    (typeof File !== 'undefined' ? File : null);
  const DataTransferCtor =
    (win as unknown as { DataTransfer?: typeof DataTransfer })?.DataTransfer ??
    (typeof DataTransfer !== 'undefined' ? DataTransfer : null);

  let dt: DataTransfer | { items: { add: (f: unknown) => void }; files: unknown[] };
  const fileObj = FileCtor
    ? new FileCtor([fileContent], fileName, { type: 'text/markdown' })
    : { name: fileName, type: 'text/markdown', size: fileContent.length };

  if (DataTransferCtor) {
    const realDt = new DataTransferCtor();
    realDt.items.add(fileObj as File);
    dt = realDt;
  } else {
    const filesList: unknown[] = [];
    dt = {
      items: {
        add(f: unknown) {
          filesList.push(f);
        },
      },
      files: filesList,
    };
    dt.items.add(fileObj);
  }

  const selectors = profile.inputSelectors.length
    ? profile.inputSelectors
    : DEFAULT_INPUT_SELECTORS;
  let target: Element | null = null;
  for (const selector of selectors) {
    try {
      const candidate = container.querySelector(selector);
      if (candidate && !(candidate as HTMLTextAreaElement).disabled) {
        target = candidate;
        break;
      }
    } catch {
      // Ignore invalid selector
    }
  }

  let pasted = false;
  if (target) {
    if (typeof (target as HTMLElement).focus === 'function') {
      (target as HTMLElement).focus();
    }
    const ClipboardEventCtor =
      (win as unknown as { ClipboardEvent?: typeof ClipboardEvent })?.ClipboardEvent ??
      (typeof ClipboardEvent !== 'undefined' ? ClipboardEvent : null);
    let pasteEvt: Event;
    if (ClipboardEventCtor) {
      try {
        pasteEvt = new ClipboardEventCtor('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt as DataTransfer,
        });
      } catch {
        pasteEvt = new EventCtor('paste', { bubbles: true, cancelable: true });
      }
    } else {
      pasteEvt = new EventCtor('paste', { bubbles: true, cancelable: true });
    }
    try {
      const evtWithClip = pasteEvt as Event & { clipboardData?: unknown };
      if (!evtWithClip.clipboardData) {
        Object.defineProperty(pasteEvt, 'clipboardData', { value: dt });
      }
    } catch {
      // Ignore non-configurable clipboardData
    }
    target.dispatchEvent(pasteEvt);
    pasted = true;
  }

  let inputMatched = false;
  const seenInputs: Element[] = [];
  const fileSelectors = [profile.fileInputSelector ?? "input[type='file']", "input[type='file']"];
  for (const sel of fileSelectors) {
    if (!sel.trim()) continue;
    try {
      container.querySelectorAll(sel).forEach((fileInput) => {
        if (seenInputs.includes(fileInput)) return;
        seenInputs.push(fileInput);
        try {
          Object.defineProperty(fileInput, 'files', {
            value: dt.files,
            configurable: true,
            writable: true,
          });
        } catch {
          try {
            (fileInput as HTMLInputElement).files = dt.files as FileList;
          } catch {
            // Ignore read-only files in strict JSDOM
          }
        }
        fileInput.dispatchEvent(new EventCtor('input', { bubbles: true }));
        fileInput.dispatchEvent(new EventCtor('change', { bubbles: true }));
        inputMatched = true;
      });
    } catch {
      // Ignore invalid file selector
    }
  }

  return {
    attached: pasted || inputMatched,
    pasted,
    inputMatched,
  };
}
