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
  contentLength?: number;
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

export function isFileChooserCompatibleWithMarkdown(
  acceptTypes: string[] | null | undefined
): boolean {
  if (!acceptTypes) return true;
  const tokens = acceptTypes
    .flatMap((entry) => entry.split(','))
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return true;
  return tokens.some(
    (token) =>
      token === '*/*' ||
      token === 'text/*' ||
      token === 'text/markdown' ||
      token === 'text/x-markdown' ||
      token === 'text/plain' ||
      token === '.md' ||
      token === '.markdown' ||
      token === '.txt'
  );
}

export function isCompatibleFileInput(fileInput: Element | null | undefined): boolean {
  if (!fileInput || (fileInput as HTMLInputElement).disabled) return false;
  const acceptAttr =
    typeof fileInput.getAttribute === 'function'
      ? (fileInput.getAttribute('accept') ?? '')
      : ((fileInput as HTMLInputElement).accept ?? '');
  const cleaned = String(acceptAttr).trim().toLowerCase();
  if (!cleaned) return true;
  return isFileChooserCompatibleWithMarkdown([cleaned]);
}

function queryAllDeepSafe(root: ParentNode, selector: string): Element[] {
  const out: Element[] = [];
  const pushUnique = (el: Element | null) => {
    if (el && !out.includes(el)) out.push(el);
  };
  try {
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll(selector).forEach((el) => pushUnique(el));
      if (out.length === 0 && typeof root.querySelector === 'function') {
        pushUnique(root.querySelector(selector));
      }
      root.querySelectorAll('*').forEach((node) => {
        const sr = (node as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
        if (sr) {
          queryAllDeepSafe(sr, selector).forEach((nested) => pushUnique(nested));
        }
        if (node.tagName && node.tagName.toLowerCase() === 'iframe') {
          try {
            const iframeEl = node as HTMLIFrameElement;
            const frameDoc = iframeEl.contentDocument || iframeEl.contentWindow?.document;
            if (frameDoc) {
              queryAllDeepSafe(frameDoc, selector).forEach((nested) => pushUnique(nested));
            }
          } catch {
            // Cross-origin iframe isolated
          }
        }
      });
    } else if (typeof root.querySelector === 'function') {
      pushUnique(root.querySelector(selector));
    }
  } catch {
    if (typeof root.querySelector === 'function') {
      try {
        pushUnique(root.querySelector(selector));
      } catch {
        // Ignore malformed selector
      }
    }
  }
  return out;
}

function isVisibleEditableElement(el: Element): boolean {
  const htmlEl = el as HTMLTextAreaElement & { readOnly?: boolean; offsetParent?: Element | null };
  if (htmlEl.disabled || htmlEl.readOnly) return false;
  if (typeof el.getAttribute === 'function') {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.getAttribute('aria-disabled') === 'true') return false;
  }
  if (
    typeof el.hasAttribute === 'function' &&
    (el.hasAttribute('hidden') || el.hasAttribute('inert'))
  ) {
    return false;
  }
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('[aria-hidden="true"], [hidden], [inert]')) return false;
    } catch {
      // Ignore invalid closest implementation
    }
  }
  const targetDoc = (el as { ownerDocument?: Document | null }).ownerDocument ?? null;
  const targetWin = targetDoc?.defaultView ?? null;
  if (targetWin && typeof targetWin.getComputedStyle === 'function') {
    try {
      const style = targetWin.getComputedStyle(el);
      if (
        style &&
        (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
      ) {
        return false;
      }
    } catch {
      // Ignore getComputedStyle error
    }
  }
  if (typeof htmlEl.offsetParent !== 'undefined' && htmlEl.offsetParent !== null) {
    return true;
  }
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) return true;
  }
  return (
    typeof htmlEl.offsetParent === 'undefined' && typeof el.getBoundingClientRect !== 'function'
  );
}

function findBestEditableTarget(
  container: ParentNode,
  selectors: string[]
): { el: Element; selector: string } | null {
  for (let pass = 0; pass < 2; pass += 1) {
    for (const selector of selectors) {
      const matches = queryAllDeepSafe(container, selector);
      for (const candidate of matches) {
        const htmlEl = candidate as HTMLTextAreaElement & { readOnly?: boolean };
        if (htmlEl.disabled || htmlEl.readOnly) continue;
        if (
          typeof candidate.getAttribute === 'function' &&
          candidate.getAttribute('aria-disabled') === 'true'
        ) {
          continue;
        }
        if (pass === 0 && !isVisibleEditableElement(candidate)) continue;
        return { el: candidate, selector };
      }
    }
  }
  return null;
}

function didApplyPrompt(el: Element, expected: string): boolean {
  const actual = ((el as HTMLElement).innerText ?? el.textContent ?? '')
    .replace(/\u200B/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
  const normalizedExpected = expected.replace(/\r\n/g, '\n').trim();
  if (!normalizedExpected) return actual.length === 0;
  return actual.includes(normalizedExpected) || actual === normalizedExpected;
}

function applyTrustedParagraphDom(doc: Document, el: Element, text: string): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
  const lines = text.split('\n');
  for (const line of lines) {
    const p = doc.createElement('p');
    if (line.length > 0) {
      p.appendChild(doc.createTextNode(line));
    } else {
      p.appendChild(doc.createElement('br'));
    }
    el.appendChild(p);
  }
  if (typeof (el as HTMLElement).classList?.remove === 'function') {
    (el as HTMLElement).classList.remove('ql-blank');
  }
}

export function isPromptInputReadyInDom(
  container: Element | null,
  profile: ScraperProfile
): boolean {
  if (!container) return false;
  const selectors = profile.inputSelectors.length
    ? profile.inputSelectors
    : DEFAULT_INPUT_SELECTORS;
  return findBestEditableTarget(container, selectors) !== null;
}

/**
 * Mirrors HandoffInjector.kt's evaluateJavascript() injection directly on a WebView DOM container:
 * resolves iframe/Shadow-DOM context, clears active IME composition, uses native value setters +
 * delta `_valueTracker` for textarea/input and beforeinput -> execCommand -> ClipboardEvent paste ->
 * Trusted-Types-safe <p> DOM build + selection collapse for rich editors, then dispatches composed
 * input, change, and keyup events without auto-submitting.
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

  const found = findBestEditableTarget(container, selectors);
  if (!found) {
    return {
      injected: false,
      matchedSelector: null,
      reason: 'No matching prompt input element found',
    };
  }
  const { el: target, selector: matchedSelector } = found;

  const doc = (target as { ownerDocument?: Document | null }).ownerDocument ?? container.ownerDocument;
  const win = doc?.defaultView ?? null;

  if (typeof (target as HTMLElement).focus === 'function') {
    (target as HTMLElement).focus();
  }
  if (typeof (target as HTMLElement).scrollIntoView === 'function') {
    try {
      (target as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Ignore synthetic DOM without scrollIntoView options support
    }
  }

  const EventCtor = win?.Event ?? Event;
  const InputEventCtor =
    win?.InputEvent ?? (typeof InputEvent !== 'undefined' ? InputEvent : EventCtor);
  const KeyboardEventCtor =
    win?.KeyboardEvent ??
    (typeof KeyboardEvent !== 'undefined' ? KeyboardEvent : EventCtor);

  if (doc && win) {
    try {
      const CompositionEventCtor =
        (win as unknown as { CompositionEvent?: typeof CompositionEvent })?.CompositionEvent ??
        (typeof CompositionEvent !== 'undefined' ? CompositionEvent : null);
      if (CompositionEventCtor) {
        target.dispatchEvent(
          new CompositionEventCtor('compositionend', {
            bubbles: true,
            composed: true,
            data: '',
          })
        );
      }
    } catch {
      // Ignore synthetic CompositionEvent failure
    }
  }

  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'input') {
    const prevValue = String((target as HTMLTextAreaElement).value ?? '');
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
    const tracked = target as unknown as { _valueTracker?: { setValue?: (v: string) => void } };
    if (tracked._valueTracker && typeof tracked._valueTracker.setValue === 'function') {
      try {
        const trackerReset = prevValue === promptText ? (promptText ? '' : ' ') : prevValue;
        tracked._valueTracker.setValue(trackerReset);
      } catch {
        // Ignore locked React tracker
      }
    }
    if (typeof (target as HTMLTextAreaElement).setSelectionRange === 'function') {
      try {
        (target as HTMLTextAreaElement).setSelectionRange(promptText.length, promptText.length);
      } catch {
        // Ignore unsupported input type selection range
      }
    }
  } else {
    const selectAllTarget = () => {
      if (!doc || !win) return;
      const selection = win.getSelection();
      if (!selection) return;
      const range = doc.createRange();
      range.selectNodeContents(target);
      selection.removeAllRanges();
      selection.addRange(range);
    };

    let applied = false;
    if (doc && win) {
      selectAllTarget();
      try {
        target.dispatchEvent(
          new InputEventCtor('beforeinput', {
            bubbles: true,
            cancelable: true,
            composed: true,
            inputType: 'insertText',
            data: promptText,
          })
        );
      } catch {
        // Ignore environments without custom InputEvent
      }
      try {
        const execOk =
          typeof doc.execCommand === 'function' &&
          doc.execCommand('insertText', false, promptText);
        applied = Boolean(execOk) && didApplyPrompt(target, promptText);
      } catch {
        applied = false;
      }
      if (!applied) {
        selectAllTarget();
        try {
          const DataTransferCtor =
            (win as unknown as { DataTransfer?: typeof DataTransfer })?.DataTransfer ??
            (typeof DataTransfer !== 'undefined' ? DataTransfer : null);
          const ClipboardEventCtor =
            (win as unknown as { ClipboardEvent?: typeof ClipboardEvent })?.ClipboardEvent ??
            (typeof ClipboardEvent !== 'undefined' ? ClipboardEvent : null);
          if (DataTransferCtor) {
            const dt = new DataTransferCtor();
            dt.setData('text/plain', promptText);
            const pasteEvt = ClipboardEventCtor
              ? new ClipboardEventCtor('paste', {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  clipboardData: dt,
                })
              : new EventCtor('paste', { bubbles: true, cancelable: true, composed: true });
            if (!(pasteEvt as Event & { clipboardData?: unknown }).clipboardData) {
              Object.defineProperty(pasteEvt, 'clipboardData', { value: dt });
            }
            const notCancelled = target.dispatchEvent(pasteEvt);
            applied =
              (!notCancelled || Boolean((pasteEvt as { defaultPrevented?: boolean }).defaultPrevented)) &&
              didApplyPrompt(target, promptText);
          }
        } catch {
          // Ignore environments blocking DataTransfer paste synthesis
        }
      }
    }
    if (!applied) {
      if (doc && typeof doc.createElement === 'function' && typeof doc.createTextNode === 'function') {
        applyTrustedParagraphDom(doc, target, promptText);
      } else {
        target.textContent = promptText;
      }
    }
    if (doc && win) {
      try {
        const selection = win.getSelection();
        if (selection) {
          const endRange = doc.createRange();
          endRange.selectNodeContents(target);
          endRange.collapse(false);
          selection.removeAllRanges();
          selection.addRange(endRange);
        }
      } catch {
        // Ignore selection collapse failures
      }
    }
  }

  try {
    const scrollable = target as HTMLElement;
    if (typeof scrollable.scrollHeight === 'number') {
      scrollable.scrollTop = scrollable.scrollHeight;
    }
  } catch {
    // Ignore read-only scrollTop
  }

  try {
    target.dispatchEvent(
      new InputEventCtor('input', {
        bubbles: true,
        cancelable: true,
        composed: true,
        isComposing: false,
        inputType: 'insertText',
        data: promptText,
      })
    );
  } catch {
    target.dispatchEvent(new EventCtor('input', { bubbles: true, composed: true }));
  }

  target.dispatchEvent(new EventCtor('change', { bubbles: true, composed: true }));
  target.dispatchEvent(
    new KeyboardEventCtor('keyup', {
      bubbles: true,
      composed: true,
      key: ' ',
      code: 'Space',
    })
  );

  return {
    injected: true,
    matchedSelector,
    contentLength: promptText.length,
  };
}

export interface MarkdownFileAttachResult {
  attached: boolean;
  pasted: boolean;
  pasteHandled?: boolean;
  inputMatched: boolean;
  matchedInputCount?: number;
  dropped?: boolean;
  reason?: string;
}

/**
 * Mirrors HandoffInjector.buildAttachMarkdownFileScript in Kotlin:
 * constructs a text/markdown File + DataTransfer, dispatches synthetic paste onto the prompt
 * editor (tracking `pasteHandled` from `preventDefault()`), filters compatible `<input type="file">`
 * nodes (including Shadow DOM & iframes), and falls back to DragEvent dropzone dispatch when
 * neither editor paste handled the file nor a compatible file input matched.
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
      pasteHandled: false,
      inputMatched: false,
      matchedInputCount: 0,
      dropped: false,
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
  const target = findBestEditableTarget(container, selectors)?.el ?? null;

  let pasted = false;
  let pasteHandled = false;
  if (target) {
    if (typeof (target as HTMLElement).focus === 'function') {
      (target as HTMLElement).focus();
    }
    const targetDoc =
      (target as { ownerDocument?: Document | null }).ownerDocument ?? doc;
    const targetWin = targetDoc?.defaultView ?? win;
    const ClipboardEventCtor =
      (targetWin as unknown as { ClipboardEvent?: typeof ClipboardEvent })?.ClipboardEvent ??
      (typeof ClipboardEvent !== 'undefined' ? ClipboardEvent : null);
    let pasteEvt: Event;
    if (ClipboardEventCtor) {
      try {
        pasteEvt = new ClipboardEventCtor('paste', {
          bubbles: true,
          cancelable: true,
          composed: true,
          clipboardData: dt as DataTransfer,
        });
      } catch {
        pasteEvt = new EventCtor('paste', {
          bubbles: true,
          cancelable: true,
          composed: true,
        });
      }
    } else {
      pasteEvt = new EventCtor('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
      });
    }
    try {
      const evtWithClip = pasteEvt as Event & { clipboardData?: unknown };
      if (!evtWithClip.clipboardData) {
        Object.defineProperty(pasteEvt, 'clipboardData', { value: dt });
      }
    } catch {
      // Ignore non-configurable clipboardData
    }
    const notCancelled = target.dispatchEvent(pasteEvt);
    pasted = true;
    pasteHandled =
      !notCancelled || Boolean((pasteEvt as { defaultPrevented?: boolean }).defaultPrevented);
  }

  let inputMatched = false;
  let matchedInputCount = 0;
  const seenInputs: Element[] = [];
  const fileSelectors = [profile.fileInputSelector ?? "input[type='file']", "input[type='file']"];
  const nativeFilesSetter = win?.HTMLInputElement?.prototype
    ? Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'files')?.set
    : undefined;

  for (const sel of fileSelectors) {
    if (!sel.trim()) continue;
    for (const fileInput of queryAllDeepSafe(container, sel)) {
      if (!seenInputs.includes(fileInput)) {
        seenInputs.push(fileInput);
      }
    }
  }

  const compatibleInputs = seenInputs.filter((el) => isCompatibleFileInput(el));
  const candidateInputs = compatibleInputs.length > 0 ? compatibleInputs : [];
  for (const fileInput of candidateInputs) {
    try {
      if (nativeFilesSetter) {
        nativeFilesSetter.call(fileInput, dt.files);
      } else {
        Object.defineProperty(fileInput, 'files', {
          value: dt.files,
          configurable: true,
          writable: true,
        });
      }
    } catch {
      try {
        (fileInput as HTMLInputElement).files = dt.files as FileList;
      } catch {
        // Ignore read-only files in strict JSDOM
      }
    }
    fileInput.dispatchEvent(new EventCtor('input', { bubbles: true, composed: true }));
    fileInput.dispatchEvent(new EventCtor('change', { bubbles: true, composed: true }));
    inputMatched = true;
    matchedInputCount += 1;
  }

  let dropped = false;
  if (!pasteHandled && !inputMatched) {
    const dropCandidates = queryAllDeepSafe(
      container,
      "[data-testid*='dropzone'], [class*='dropzone'], form, main"
    );
    const dropTarget = dropCandidates[0] ?? null;
    if (dropTarget) {
      const DragEventCtor =
        (win as unknown as { DragEvent?: typeof DragEvent })?.DragEvent ??
        (typeof DragEvent !== 'undefined' ? DragEvent : null);
      for (const evtType of ['dragenter', 'dragover', 'drop']) {
        let dragEvt: Event;
        if (DragEventCtor) {
          try {
            dragEvt = new DragEventCtor(evtType, {
              bubbles: true,
              cancelable: true,
              composed: true,
              dataTransfer: dt as DataTransfer,
            });
          } catch {
            dragEvt = new EventCtor(evtType, {
              bubbles: true,
              cancelable: true,
              composed: true,
            });
          }
        } else {
          dragEvt = new EventCtor(evtType, {
            bubbles: true,
            cancelable: true,
            composed: true,
          });
        }
        try {
          if (!(dragEvt as Event & { dataTransfer?: unknown }).dataTransfer) {
            Object.defineProperty(dragEvt, 'dataTransfer', { value: dt });
          }
        } catch {
          // Ignore non-configurable dataTransfer
        }
        dropTarget.dispatchEvent(dragEvt);
      }
      dropped = true;
    }
  }

  return {
    attached: pasted || inputMatched || dropped,
    pasted,
    pasteHandled,
    inputMatched,
    matchedInputCount,
    dropped,
  };
}
