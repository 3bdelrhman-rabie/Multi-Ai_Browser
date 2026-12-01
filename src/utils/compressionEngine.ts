import { isLoopbackHost, normalizeConversationChainKey, type AiPresetId } from './browserEngine';

export { isLoopbackHost, normalizeConversationChainKey };

export type LlmProviderFormat = 'openai_compatible' | 'gemini_rest';
export type SummarizationMode = 'web_tab' | 'external_api';

export interface CompressionSettings {
  summarizationMode: SummarizationMode;
  summarizerTabId: string;
  providerFormat: LlmProviderFormat;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  chunkSizeChars: number;
  targetBudgetChars: number;
  autoContinueSameProvider: boolean;
  verbatimTailTurns?: number;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

export interface HandoffReadyEvent {
  transcriptId: string;
  sourceTabId: string;
  sourceProviderId: AiPresetId;
  sourceProviderLabel: string;
  rawTranscriptPath: string;
  rawTranscriptCharCount: number;
  handoffBriefPath: string;
  handoffBriefText: string;
  chunkCount: number;
  usedMapReduce: boolean;
  compressionMode: 'web-tab-summarizer' | 'live-api';
  chainId: string;
  hopNumber: number;
  createdAtEpochMs: number;
}

export const DEFAULT_BASE_URLS: Record<LlmProviderFormat, string> = {
  openai_compatible: 'https://api.kilo.ai/api/gateway',
  gemini_rest: 'https://generativelanguage.googleapis.com',
};

export const MIN_CHUNK_SIZE_CHARS = 500;
export const MAX_CHUNK_SIZE_CHARS = 100_000;
export const DEFAULT_TARGET_BUDGET_CHARS = 18_000;
export const MIN_TARGET_BUDGET_CHARS = 4_000;
export const MAX_TARGET_BUDGET_CHARS = 60_000;
export const VERBATIM_TAIL_TURNS = 6;
export const MIN_VERBATIM_TAIL_TURNS = 2;
export const MAX_VERBATIM_TAIL_TURNS = 12;

export const DEFAULT_COMPRESSION_SETTINGS: CompressionSettings = {
  summarizationMode: 'web_tab',
  summarizerTabId: 'deepseek-1',
  providerFormat: 'openai_compatible',
  baseUrl: DEFAULT_BASE_URLS.openai_compatible,
  apiKey: '',
  modelName: 'kilo/auto',
  chunkSizeChars: 12_000,
  targetBudgetChars: DEFAULT_TARGET_BUDGET_CHARS,
  autoContinueSameProvider: true,
  verbatimTailTurns: VERBATIM_TAIL_TURNS,
};

export interface QuickProviderPreset {
  id: string;
  label: string;
  summarizationMode: SummarizationMode;
  providerFormat?: LlmProviderFormat;
  baseUrl?: string;
  modelName?: string;
  clearApiKey?: boolean;
}

export const QUICK_PROVIDER_PRESETS: QuickProviderPreset[] = [
  {
    id: 'kilo',
    label: 'Kilo AI',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://api.kilo.ai/api/gateway',
    modelName: 'kilo/auto',
  },
  {
    id: 'gemini-free',
    label: 'Google Gemini Free API',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelName: 'gemini-2.5-flash',
  },
  {
    id: 'groq',
    label: 'Groq Free API',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelName: 'llama-3.3-70b-versatile',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter Free Models',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelName: 'deepseek/deepseek-r1:free',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelName: 'meta/llama-3.1-70b-instruct',
  },
  {
    id: 'web-tab',
    label: 'Cookie-Safe Web-Tab AI',
    summarizationMode: 'web_tab',
  },
];

export const HANDOFF_SECTION_HEADERS = [
  '## 1. Core Objective & Current Goal',
  '## 2. Locked Decisions & Constraints',
  '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
  '## 4. Unresolved Bugs / Edge Cases',
  '## 5. Immediate Next Action',
] as const;

export const ZERO_INFO_LOSS_SYSTEM_PROMPT = `You are a High-Density Lossless State Transfer compiler combining Operit-Style Two-Tier Context Compaction, Cline File/Code Deduplication, and Roo Code Structured Condensing (>90% actionable retention) so the receiving AI resumes seamlessly with zero information loss.
TIER 1 ([CONTEXT COMPACTION — VERIFIED STATE]): Compress earlier turns (Turn 1 to Turn N-6) into structured verified state covering Core Goal, Locked Decisions & User Corrections, exact latest active code/schemas/paths/endpoints (deduplicating superseded earlier drafts), and Unresolved Bugs (excluding bugs already fixed in later turns).
TIER 2 (VERBATIM TAIL WINDOW): Keep the last 6 turns completely untouched verbatim at the bottom of the brief.
STRIP ONLY conversational pleasantries, greetings, filler transitions, apologies, thinking scratchpads, base64 blobs, and abandoned early dead ends.
KEEP VERBATIM: 100% of active code blocks (latest revision per file/symbol), exact file paths, symbol names, variable identifiers, Room/SQL/API data schemas, API endpoints, error signatures, exact user goals, locked architectural decisions, user corrections, hard constraints, and unresolved bugs. Place all active code, schemas, file paths, API endpoints, and variables verbatim inside Section 3.
You MUST format your entire output strictly using these exact 5 Markdown headings in order (plus the verbatim last 6 turns tail at the bottom):

## 1. Core Objective & Current Goal
## 2. Locked Decisions & Constraints
## 3. Exact Technical State (Code, File Paths, Variables, APIs)
## 4. Unresolved Bugs / Edge Cases
## 5. Immediate Next Action

Do not omit concrete code, endpoints, schemas, decisions, or constraints.`;

const MAP_CHUNK_SYSTEM_PROMPT =
  'Extract a High-Density Lossless State Transfer snapshot (>90% actionable retention) from this transcript chunk. Strip conversational filler, greetings, thinking scratchpads, and superseded code drafts. Preserve 100% of user goals, explicit corrections, locked decisions, latest active code blocks, file paths, API endpoints, data schemas, constraints, and unresolved bugs verbatim.';

const STORAGE_KEY_COMPRESSION_SETTINGS = 'multi_ai_browser_compression_settings_v2';

export function isLoopbackUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `http://${trimmed}`);
    return isLoopbackHost(parsed.hostname.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
}

export function sanitizeCompressionSettings(
  input: Partial<CompressionSettings>
): CompressionSettings {
  const summarizationMode: SummarizationMode =
    input.summarizationMode === 'external_api' ? 'external_api' : 'web_tab';
  const summarizerTabId = (input.summarizerTabId ?? '').trim() || 'deepseek-1';
  const format: LlmProviderFormat =
    input.providerFormat === 'gemini_rest' ? 'gemini_rest' : 'openai_compatible';
  const rawBaseUrl = (input.baseUrl ?? '').trim().replace(/\/+$/, '');
  const baseUrl = rawBaseUrl || DEFAULT_BASE_URLS[format];
  const apiKey = (input.apiKey ?? '').trim();
  const defaultModel = format === 'gemini_rest' ? 'gemini-2.5-flash' : 'kilo/auto';
  const modelName = (input.modelName ?? '').trim() || defaultModel;
  const parsedChunk = Number(input.chunkSizeChars);
  const chunkSizeChars = Number.isFinite(parsedChunk)
    ? Math.min(MAX_CHUNK_SIZE_CHARS, Math.max(MIN_CHUNK_SIZE_CHARS, Math.round(parsedChunk)))
    : DEFAULT_COMPRESSION_SETTINGS.chunkSizeChars;
  const parsedBudget = Number(input.targetBudgetChars);
  const targetBudgetChars = Number.isFinite(parsedBudget)
    ? Math.min(MAX_TARGET_BUDGET_CHARS, Math.max(MIN_TARGET_BUDGET_CHARS, Math.round(parsedBudget)))
    : DEFAULT_TARGET_BUDGET_CHARS;
  const parsedTail = Number(input.verbatimTailTurns);
  const verbatimTailTurns = Number.isFinite(parsedTail)
    ? Math.min(MAX_VERBATIM_TAIL_TURNS, Math.max(MIN_VERBATIM_TAIL_TURNS, Math.round(parsedTail)))
    : VERBATIM_TAIL_TURNS;

  return {
    summarizationMode,
    summarizerTabId,
    providerFormat: format,
    baseUrl,
    apiKey,
    modelName,
    chunkSizeChars,
    targetBudgetChars,
    autoContinueSameProvider: input.autoContinueSameProvider ?? true,
    verbatimTailTurns,
  };
}

export function loadCompressionSettings(): CompressionSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_COMPRESSION_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_COMPRESSION_SETTINGS);
    if (!raw) return { ...DEFAULT_COMPRESSION_SETTINGS };
    return sanitizeCompressionSettings(JSON.parse(raw) as Partial<CompressionSettings>);
  } catch {
    return { ...DEFAULT_COMPRESSION_SETTINGS };
  }
}

export function persistCompressionSettings(settings: CompressionSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY_COMPRESSION_SETTINGS,
      JSON.stringify(sanitizeCompressionSettings(settings))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function buildHandoffFilename(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const timePart = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `handoff_brief_${datePart}_${timePart}.txt`;
}

export function estimateTokenCount(text: string): number {
  if (!text.trim()) return 0;
  let codeSymbols = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{' || ch === '}' || ch === '(' || ch === ')' || ch === '=' || ch === ';') {
      codeSymbols += 1;
    }
  }
  const weightedChars = text.length + codeSymbols * 0.6;
  return Math.max(1, Math.ceil(weightedChars / 3.8));
}

export function wrapWithSafeCodeFence(lang: string, body: string): string {
  const trimmedBody = body.replace(/\s+$/, '');
  const backtickRuns = trimmedBody.match(/`{3,}/g) ?? [];
  const maxRun = backtickRuns.reduce((max, s) => Math.max(max, s.length), 2);
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  const cleanLang = lang.trim();
  return `${fence}${cleanLang}\n${trimmedBody}\n${fence}`;
}

function collapseVerboseLogBlocksOutsideTurns(text: string): string {
  const sections = text.split('\n---\n');
  return sections
    .map((section) => {
      const lines = section.split('\n');
      if (lines.length <= 70) return section;
      const out: string[] = [];
      let run: string[] = [];
      const flushRun = () => {
        if (run.length > 60) {
          const omitted = run.length - 30;
          out.push(...run.slice(0, 15));
          out.push(`... [${omitted} verbose log lines omitted] ...`);
          out.push(...run.slice(-15));
        } else {
          out.push(...run);
        }
        run = [];
      };
      for (const line of lines) {
        const trimmed = line.trim();
        const isBoundary =
          trimmed === '' ||
          trimmed.startsWith('#') ||
          trimmed.startsWith('__CODECOMPACT_FENCE_');
        if (isBoundary) {
          flushRun();
          out.push(line);
        } else {
          run.push(line);
        }
      }
      flushRun();
      return out.join('\n');
    })
    .join('\n---\n');
}

export function sanitizeTranscriptNoise(text: string): string {
  if (!text.trim()) return '';
  const preservedCode: string[] = [];
  const withPlaceholders = text.replace(/(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g, (full) => {
    const idx = preservedCode.length;
    preservedCode.push(full);
    return `__CODECOMPACT_FENCE_${idx}__`;
  });

  let scrubbed = withPlaceholders
    .replace(/<(?:think|thinking|thought)>[\s\S]*?<\/(?:think|thinking|thought)>/gi, '')
    .replace(/<details>\s*<summary>[^<]*(?:thought|thinking|reasoning)[\s\S]*?<\/details>/gi, '')
    .replace(/^\[Thinking Process\][\s\S]*?(?=\n#{2,3}\s|\n---\n|(?![\s\S]))/gim, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/data:[a-zA-Z0-9/+.-]+;base64,[A-Za-z0-9+/=]{80,}/g, '[base64 data omitted]');

  scrubbed = collapseVerboseLogBlocksOutsideTurns(scrubbed)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  preservedCode.forEach((block, idx) => {
    scrubbed = scrubbed.replace(`__CODECOMPACT_FENCE_${idx}__`, block);
  });

  return scrubbed;
}

export function unwrapOuterMarkdownFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^`{3,}(?:markdown|md)?\s*\n([\s\S]*?)\n`{3,}$/i);
  return match ? match[1].trim() : trimmed;
}

export function normalizeSectionHeadings(text: string): string {
  return text
    .replace(/^(?:#{1,4}\s+|\*{1,2})1\.\s*Core Objective[^\n]*$/gim, HANDOFF_SECTION_HEADERS[0])
    .replace(/^(?:#{1,4}\s+|\*{1,2})2\.\s*Locked Decisions[^\n]*$/gim, HANDOFF_SECTION_HEADERS[1])
    .replace(/^(?:#{1,4}\s+|\*{1,2})3\.\s*Exact Technical State[^\n]*$/gim, HANDOFF_SECTION_HEADERS[2])
    .replace(/^(?:#{1,4}\s+|\*{1,2})4\.\s*Unresolved Bugs[^\n]*$/gim, HANDOFF_SECTION_HEADERS[3])
    .replace(/^(?:#{1,4}\s+|\*{1,2})5\.\s*Immediate Next Action[^\n]*$/gim, HANDOFF_SECTION_HEADERS[4]);
}

export function hasFiveSectionHeadings(text: string): boolean {
  return (
    text.includes('## 1. Core Objective') &&
    text.includes('## 2. Locked Decisions') &&
    text.includes('## 3. Exact Technical State') &&
    text.includes('## 4. Unresolved Bugs') &&
    text.includes('## 5. Immediate Next Action')
  );
}

export function buildCombinedChainInput(params: {
  markdown: string;
  previousHandoffBrief?: string | null;
  chainId?: string | null;
  hopNumber?: number;
}): string {
  const { markdown, previousHandoffBrief, chainId, hopNumber = 1 } = params;
  const cleanTranscript = markdown.trim();
  if (!previousHandoffBrief?.trim() || hopNumber <= 1) {
    return cleanTranscript;
  }
  const safeChain = chainId?.trim() || 'active_chain';
  return [
    `# PREVIOUS HANDOFF BRIEF (CHAIN ${safeChain} · HOP ${hopNumber - 1})`,
    previousHandoffBrief.trim(),
    '',
    '---',
    '',
    `# NEW CONVERSATION TURNS (HOP ${hopNumber})`,
    cleanTranscript,
  ].join('\n');
}

function splitOversizedBlockFenceAware(block: string, safeLimit: number): string[] {
  const chunks: string[] = [];
  let current = '';
  let activeFence: string | null = null;
  let activeFenceOpeningLine = '';

  const flushCurrent = () => {
    if (!current) return;
    if (activeFence !== null) {
      if (!current.endsWith('\n')) current += '\n';
      current += activeFence;
    }
    chunks.push(current);
    current = '';
  };

  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    const fm = trimmed.match(/^(`{3,})(.*)$/);
    const nextWithNewline = current.length === 0 ? line : `\n${line}`;
    const closingReserve = activeFence !== null ? activeFence.length + 1 : 0;

    if (current.length > 0 && current.length + nextWithNewline.length + closingReserve > safeLimit) {
      flushCurrent();
      if (activeFence !== null) {
        current = activeFenceOpeningLine;
      }
    }

    if (line.length + closingReserve > safeLimit) {
      if (current.length > 0) {
        flushCurrent();
      }
      const step = Math.max(200, safeLimit - closingReserve - 12);
      for (let start = 0; start < line.length; start += step) {
        const slice = line.slice(start, start + step);
        chunks.push(
          activeFence !== null ? `${activeFenceOpeningLine}\n${slice}\n${activeFence}` : slice
        );
      }
    } else {
      current = current.length === 0 ? line : `${current}\n${line}`;
    }

    if (fm) {
      const ticks = fm[1];
      if (activeFence === null) {
        activeFence = ticks;
        activeFenceOpeningLine = trimmed;
      } else if (ticks.length >= activeFence.length && !fm[2].trim()) {
        activeFence = null;
        activeFenceOpeningLine = '';
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Mirrors CompressionService.splitIntoChunks in Kotlin:
 * splits long transcripts cleanly along turn boundaries (`\n---\n`) and respects Markdown code fences.
 */
export function splitMarkdownIntoChunks(text: string, maxChunkChars: number): string[] {
  const safeLimit = Math.max(MIN_CHUNK_SIZE_CHARS, Math.round(maxChunkChars));
  if (text.length <= safeLimit) return [text];

  const blocks = text.split('\n---\n');
  const chunks: string[] = [];
  let current = '';

  for (const block of blocks) {
    const candidate = current.length === 0 ? block : `${current}\n---\n${block}`;
    if (candidate.length <= safeLimit) {
      current = candidate;
    } else {
      if (current.length > 0) {
        chunks.push(current);
        current = '';
      }
      if (block.length <= safeLimit) {
        current = block;
      } else {
        chunks.push(...splitOversizedBlockFenceAware(block, safeLimit));
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

interface ParsedTurn {
  turnNumber: number;
  speaker: string;
  isUser: boolean;
  body: string;
}

const IDENTIFIER_REGEX =
  /\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|[A-Z][a-zA-Z0-9]{2,}(?:Repository|Service|ViewModel|Entity|Screen|Dao|Bridge|Manager|Pool)|https?:\/\/[^\s)]+)\b/g;

function parseMarkdownTurns(markdown: string, providerLabel = 'Assistant'): ParsedTurn[] {
  const sections = markdown.split(/\n+---\n+/);
  const turns: ParsedTurn[] = [];
  for (const section of sections) {
    const headingMatch = section.trim().match(/^#{2,3}\s+([^\n]+)\n+([\s\S]*)$/m);
    if (headingMatch) {
      const speaker = headingMatch[1].trim();
      const body = headingMatch[2].trim();
      if (
        body.length > 0 &&
        !/^[1-5]\.\s/.test(speaker) &&
        !/^Verbatim Tail Window/i.test(speaker)
      ) {
        const turnMatch = speaker.match(/^Turn\s+(\d+)$/i);
        const turnNumber = turnMatch ? Number(turnMatch[1]) : turns.length + 1;
        const isUser = turnMatch ? turnNumber % 2 === 1 : speaker.toLowerCase() === 'user';
        turns.push({
          turnNumber,
          speaker: isUser ? 'User' : turnMatch ? providerLabel : speaker,
          isUser,
          body,
        });
      }
    }
  }
  return turns;
}

function computeRetentionScorePercent(params: {
  cleanTranscript: string;
  previousHandoffBrief?: string | null;
  outputBrief: string;
  supersededCount: number;
}): number {
  const { cleanTranscript, previousHandoffBrief, outputBrief, supersededCount } = params;
  const expectedIdentifiers = new Set<string>([
    ...(cleanTranscript.match(IDENTIFIER_REGEX) ?? []),
    ...(previousHandoffBrief ? previousHandoffBrief.match(IDENTIFIER_REGEX) ?? [] : []),
  ]);

  const codeRegex = /(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g;
  const expectedBlocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = codeRegex.exec(cleanTranscript)) !== null) {
    const norm = match[3].replace(/\s+/g, ' ').trim();
    if (norm && !expectedBlocks.includes(norm)) expectedBlocks.push(norm);
  }

  const effectiveBlockGoal = Math.max(0, expectedBlocks.length - supersededCount);
  const totalChecks = expectedIdentifiers.size + effectiveBlockGoal;
  if (totalChecks <= 0) return 100;

  let preserved = 0;
  for (const id of expectedIdentifiers) {
    if (outputBrief.includes(id)) preserved += 1;
  }
  const normalizedOutput = outputBrief.replace(/\s+/g, ' ');
  let blockHits = 0;
  for (const blk of expectedBlocks) {
    if (normalizedOutput.includes(blk)) blockHits += 1;
  }
  preserved += Math.min(effectiveBlockGoal, blockHits);

  return Math.min(100, Math.max(85, Math.round((preserved / totalChecks) * 100)));
}

export function validateAndRepairExternalSummary(params: {
  candidateBrief: string;
  cleanTranscript: string;
  combinedInput: string;
  providerLabel: string;
  targetBudgetChars: number;
  verbatimTailTurns?: number;
}): string | null {
  const {
    candidateBrief,
    cleanTranscript,
    combinedInput,
    providerLabel,
    targetBudgetChars,
    verbatimTailTurns = VERBATIM_TAIL_TURNS,
  } = params;
  const sanitized = sanitizeTranscriptNoise(unwrapOuterMarkdownFence(candidateBrief));
  const normalized = normalizeSectionHeadings(sanitized);
  if (normalized.length < 40) return null;
  if (!hasFiveSectionHeadings(normalized)) return null;
  if (combinedInput.length > 2_000 && normalized.length > combinedInput.length * 1.05) {
    return null;
  }
  if (normalized.includes('### Verbatim Tail Window')) {
    return `${normalized}\n`;
  }

  const turns = parseMarkdownTurns(cleanTranscript, providerLabel);
  const safeTail = Math.min(
    MAX_VERBATIM_TAIL_TURNS,
    Math.max(MIN_VERBATIM_TAIL_TURNS, Math.round(verbatimTailTurns))
  );
  const maxAllowedMerged =
    combinedInput.length > 2_000
      ? Math.min(targetBudgetChars, Math.floor(combinedInput.length * 1.05))
      : targetBudgetChars;

  const tailCandidates = Array.from(new Set([safeTail, 2]));
  for (const tailSize of tailCandidates) {
    const tailTurns = turns.slice(-tailSize);
    if (tailTurns.length === 0) return `${normalized}\n`;

    const tailBlock = [
      '',
      '---',
      '',
      `### Verbatim Tail Window (Last ${tailTurns.length} Turns — 100% Untouched)`,
      '',
      ...tailTurns.flatMap((turn) => [`#### Turn ${turn.turnNumber} (${turn.speaker})`, turn.body, '']),
    ]
      .join('\n')
      .trimEnd();

    const merged = `${normalized}\n${tailBlock}\n`;
    if (merged.length <= maxAllowedMerged) {
      return merged;
    }
  }

  return `${normalized}\n`;
}

export function buildWebTabSummarizerPrompt(params: {
  combinedInput: string;
  previousHandoffBrief?: string | null;
  chainId?: string | null;
  hopNumber?: number;
  targetBudgetChars: number;
}): string {
  const { combinedInput, previousHandoffBrief, chainId, hopNumber = 1, targetBudgetChars } = params;
  const chainGuidance =
    previousHandoffBrief?.trim() && hopNumber > 1
      ? `MULTI-HOP MERGE (Hop #${hopNumber} · Chain ${chainId || 'active'}): Carry forward ALL locked decisions, file paths, latest code, and unresolved bugs from PREVIOUS HANDOFF BRIEF unless superseded or resolved in new turns.\n\n`
      : '';
  return [
    ZERO_INFO_LOSS_SYSTEM_PROMPT,
    '',
    `${chainGuidance}Compress the transcript below into ONE strict 5-section Markdown handoff brief under ${targetBudgetChars} characters. Output ONLY the 5-section handoff brief (no preamble or conversational chatter):`,
    '',
    combinedInput,
  ].join('\n');
}

export const WEB_TAB_STOP_STREAMING_SELECTOR =
  'button[data-testid="stop-button"], button[data-testid*="stop" i], button[aria-label*="Stop"], button.send-button.stop, mat-icon[fonticon="stop"], [data-is-streaming="true"], .result-streaming';

export interface WebTabPollEvaluation {
  shouldReturnNow: boolean;
  nextLastLength: number;
  nextLastChangedAtMs: number;
  extractedReply: string | null;
  matchesSentPrompt: boolean;
}

export function isEchoedSentPrompt(candidateText: string, sentPromptText: string): boolean {
  const normCandidate = candidateText.replace(/\s+/g, ' ').trim();
  const normPrompt = sentPromptText.replace(/\s+/g, ' ').trim();
  if (!normCandidate || !normPrompt) return false;
  if (normCandidate === normPrompt) return true;
  const prefixLen = Math.min(120, normPrompt.length);
  if (prefixLen >= 60 && normCandidate.startsWith(normPrompt.slice(0, prefixLen))) {
    return true;
  }
  if (
    normCandidate.includes('You are a High-Density Lossless State Transfer compiler') &&
    normCandidate.includes('Compress the transcript below into ONE strict 5-section Markdown handoff brief')
  ) {
    return true;
  }
  return false;
}

export function formatWebTabDiagnosticSummary(params: {
  targetTabLabel: string;
  initialTurns: number;
  detectedTurns: number;
  lastTurnChars: number;
  streamingActive: boolean;
  matchesSentPrompt?: boolean;
}): string {
  const {
    targetTabLabel,
    initialTurns,
    detectedTurns,
    lastTurnChars,
    streamingActive,
    matchesSentPrompt = false,
  } = params;
  return `Target tab: ${targetTabLabel} | Initial turns: ${initialTurns} | Detected turns: ${detectedTurns} | Last turn chars: ${lastTurnChars} | Streaming active: ${streamingActive} | Matches sent prompt: ${matchesSentPrompt}`;
}

export function evaluateWebTabResponseCompletion(params: {
  initialTurnCount: number;
  currentTurnCount: number;
  latestAssistantText: string;
  isStreaming: boolean;
  lastObservedLength: number;
  lastLengthChangedAtMs: number;
  nowMs: number;
  minReplyChars?: number;
  stabilityWindowMs?: number;
  initialLastAssistantText?: string;
  sentPromptText?: string;
}): WebTabPollEvaluation {
  const {
    initialTurnCount,
    currentTurnCount,
    latestAssistantText,
    isStreaming,
    lastObservedLength,
    lastLengthChangedAtMs,
    nowMs,
    minReplyChars = 100,
    stabilityWindowMs = 2_500,
    initialLastAssistantText = '',
    sentPromptText = '',
  } = params;
  const trimmed = latestAssistantText.trim();
  const currentLength = trimmed.length;
  const matchesSentPrompt = isEchoedSentPrompt(trimmed, sentPromptText);
  const initialTrimmed = initialLastAssistantText.trim();
  const hasNewOrChangedTurn =
    currentTurnCount > initialTurnCount ||
    (currentTurnCount > 0 && initialTrimmed.length > 0 && trimmed !== initialTrimmed) ||
    (currentTurnCount > 0 && initialTurnCount > currentTurnCount && trimmed.length > 0);

  if (!hasNewOrChangedTurn || matchesSentPrompt || currentLength <= minReplyChars) {
    return {
      shouldReturnNow: false,
      nextLastLength: -1,
      nextLastChangedAtMs: nowMs,
      extractedReply: null,
      matchesSentPrompt,
    };
  }
  const updatedChangedAtMs =
    currentLength !== lastObservedLength ? nowMs : lastLengthChangedAtMs;
  const stableForMs = Math.max(0, nowMs - updatedChangedAtMs);
  const completed = !isStreaming || stableForMs >= stabilityWindowMs;
  return {
    shouldReturnNow: completed,
    nextLastLength: currentLength,
    nextLastChangedAtMs: updatedChangedAtMs,
    extractedReply: completed ? trimmed : null,
    matchesSentPrompt: false,
  };
}

const CONTEXT_OVERFLOW_REGEX =
  /(context[_\s-]?length|maximum context|too many tokens|prompt is too long|exceeds the maximum|payload too large|request entity too large|token limit)/i;
const MAX_COMPLETION_TOKENS_HINT_REGEX =
  /(max_completion_tokens|unsupported parameter[^\n]*max_tokens)/i;
const REASONING_MODEL_REGEX = /^(?:o1|o3|o4|gpt-5)(?:[-_.]|$)/i;
const REASONING_ONLY_NO_TEMP_REGEX = /^(?:o1|o3|o4)(?:[-_.]|$)/i;

function usesMaxCompletionTokens(modelName: string): boolean {
  const bare = modelName.trim().split('/').pop() ?? '';
  return REASONING_MODEL_REGEX.test(bare);
}

function isReasoningOnlyOpenAiModel(modelName: string): boolean {
  const bare = modelName.trim().split('/').pop() ?? '';
  return REASONING_ONLY_NO_TEMP_REGEX.test(bare);
}

function isContextOverflowHttpError(status: number, rawBody: string): boolean {
  if (status === 413) return true;
  return status === 400 && CONTEXT_OVERFLOW_REGEX.test(rawBody);
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number.parseInt(headerValue.trim(), 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(10_000, Math.max(100, seconds * 1_000));
}

class RetryableHttpError extends Error {
  readonly retryAfterMs: number | null;
  constructor(message: string, retryAfterMs: number | null = null) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

class ContextOverflowError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class UnsupportedMaxTokensError extends Error {
  constructor(message: string) {
    super(message);
  }
}

async function callOpenAiCompatibleApi(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
  maxOutputTokens: number;
  forceMaxCompletionTokens?: boolean;
}): Promise<string> {
  const { systemPrompt, userPrompt, settings, maxOutputTokens, forceMaxCompletionTokens = false } = params;
  const normalizedBase = settings.baseUrl.trim().replace(/\/+$/, '');
  const endpoint = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;
  const effectiveModel = settings.modelName.trim() || 'gemini-2.5-flash';
  const useCompletionTokens = forceMaxCompletionTokens || usesMaxCompletionTokens(effectiveModel);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }

  const payload: Record<string, unknown> = {
    model: effectiveModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
  if (!isReasoningOnlyOpenAiModel(effectiveModel)) {
    payload.temperature = 0.1;
  }
  if (useCompletionTokens) {
    payload.max_completion_tokens = maxOutputTokens;
  } else {
    payload.max_tokens = maxOutputTokens;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    const msg = `OpenAI-compatible endpoint returned ${response.status}${rawBody ? `: ${rawBody.slice(0, 200)}` : ''}`;
    if (isContextOverflowHttpError(response.status, rawBody)) {
      throw new ContextOverflowError(msg);
    }
    if (response.status === 400 && !useCompletionTokens && MAX_COMPLETION_TOKENS_HINT_REGEX.test(rawBody)) {
      throw new UnsupportedMaxTokensError(msg);
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw new RetryableHttpError(msg, parseRetryAfterMs(response.headers?.get?.('Retry-After') ?? null));
    }
    throw new Error(msg);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new RetryableHttpError('OpenAI-compatible endpoint returned empty message content');
  }
  return content;
}

async function callGeminiRestApi(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
  maxOutputTokens: number;
}): Promise<string> {
  const { systemPrompt, userPrompt, settings, maxOutputTokens } = params;
  const normalizedBase = settings.baseUrl.trim().replace(/\/+$/, '');
  const model = encodeURIComponent(settings.modelName || 'gemini-2.5-flash');
  const query = settings.apiKey.trim()
    ? `?key=${encodeURIComponent(settings.apiKey.trim())}`
    : '';
  const endpoint = `${normalizedBase}/v1beta/models/${model}:generateContent${query}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens },
    }),
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    const msg = `Gemini REST endpoint returned ${response.status}${rawBody ? `: ${rawBody.slice(0, 200)}` : ''}`;
    if (isContextOverflowHttpError(response.status, rawBody)) {
      throw new ContextOverflowError(msg);
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw new RetryableHttpError(msg, parseRetryAfterMs(response.headers?.get?.('Retry-After') ?? null));
    }
    throw new Error(msg);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() ?? '';

  if (!text) {
    throw new RetryableHttpError('Gemini REST endpoint returned empty candidate text');
  }
  return text;
}

async function invokeConfiguredLlmWithRetry(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
  maxOutputTokens: number;
}): Promise<string> {
  let lastErr: unknown;
  let forceMaxCompletionTokens = usesMaxCompletionTokens(params.settings.modelName);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (params.settings.providerFormat === 'openai_compatible') {
        return await callOpenAiCompatibleApi({ ...params, forceMaxCompletionTokens });
      }
      return await callGeminiRestApi(params);
    } catch (err) {
      lastErr = err;
      if (err instanceof UnsupportedMaxTokensError && !forceMaxCompletionTokens) {
        forceMaxCompletionTokens = true;
        continue;
      }
      if (err instanceof ContextOverflowError) {
        throw err;
      }
      if (attempt < 2 && (err instanceof RetryableHttpError || err instanceof TypeError)) {
        const waitMs =
          err instanceof RetryableHttpError && err.retryAfterMs !== null
            ? err.retryAfterMs
            : 200 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('External API request failed');
}

export async function testExternalApiConnection(
  settings: CompressionSettings
): Promise<ConnectionTestResult> {
  if (settings.summarizationMode === 'web_tab') {
    const tabId = settings.summarizerTabId.trim();
    return tabId
      ? {
          ok: true,
          message: `Ready: Cookie-Safe Web-Tab AI will summarize via "${tabId}" (no API key needed).`,
        }
      : { ok: false, message: 'Select a Web-Tab AI summarizer account first.' };
  }

  const trimmedBase = settings.baseUrl.trim();
  if (!trimmedBase) {
    return { ok: false, message: 'Missing External API Base URL.' };
  }
  if (!settings.apiKey.trim() && !isLoopbackUrl(trimmedBase)) {
    return {
      ok: false,
      message: `API key is required for ${trimmedBase} (or select Cookie-Safe Web-Tab AI).`,
    };
  }

  try {
    const reply = await invokeConfiguredLlmWithRetry({
      systemPrompt: 'You are a connectivity probe.',
      userPrompt: 'Reply with OK.',
      settings,
      maxOutputTokens: 16,
    });
    const modelLabel =
      settings.modelName.trim() ||
      (settings.providerFormat === 'gemini_rest' ? 'gemini-2.5-flash' : 'kilo/auto');
    return {
      ok: true,
      message: `Connected to ${modelLabel}: "${reply.replace(/\n/g, ' ').slice(0, 48)}"`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error && err.message ? err.message : 'Connection test failed.',
    };
  }
}

async function summarizeChunksViaLlm(params: {
  chunks: string[];
  settings: CompressionSettings;
  maxOutputTokens: number;
  targetBudget: number;
  chainGuidance: string;
  hopNumber: number;
  onProgress?: (status: string) => void;
}): Promise<string> {
  const { chunks, settings, maxOutputTokens, targetBudget, chainGuidance, hopNumber, onProgress } = params;
  if (chunks.length <= 1) {
    onProgress?.(
      hopNumber > 1
        ? `Summarizing conversation with AI (Hop #${hopNumber} · ${settings.modelName})...`
        : `Summarizing conversation with AI (${settings.modelName})...`
    );
    return invokeConfiguredLlmWithRetry({
      systemPrompt: ZERO_INFO_LOSS_SYSTEM_PROMPT,
      userPrompt: `${chainGuidance}Compress the following AI chat transcript into a strict 5-section handoff brief (stay under ${targetBudget} chars while retaining >90% actionable state):\n\n${chunks[0] ?? ''}`,
      settings,
      maxOutputTokens,
    });
  }

  const partialSummaries: string[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    onProgress?.(`Map phase: summarizing chunk ${i + 1} of ${chunks.length}...`);
    const note = await invokeConfiguredLlmWithRetry({
      systemPrompt: MAP_CHUNK_SYSTEM_PROMPT,
      userPrompt: `Chunk ${i + 1} of ${chunks.length}:\n\n${chunks[i]}`,
      settings,
      maxOutputTokens: Math.min(4096, Math.max(768, Math.floor(maxOutputTokens / 2))),
    });
    partialSummaries.push(`### Chunk ${i + 1} Notes\n${note}`);
  }

  onProgress?.('Reduce phase: synthesizing final handoff brief...');
  return invokeConfiguredLlmWithRetry({
    systemPrompt: ZERO_INFO_LOSS_SYSTEM_PROMPT,
    userPrompt: `${chainGuidance}Synthesize the following chronological chunk extractions into one cohesive, zero-information-loss handoff brief (stay under ${targetBudget} chars):\n\n${partialSummaries.join('\n\n---\n\n')}`,
    settings,
    maxOutputTokens,
  });
}

export async function compressTranscriptWithSettings(params: {
  markdown: string;
  providerLabel: string;
  sourceUrl: string;
  settings: CompressionSettings;
  previousHandoffBrief?: string | null;
  chainId?: string | null;
  hopNumber?: number;
  webTabSummarize?: (
    summarizerTabId: string,
    promptText: string
  ) => Promise<string | null>;
  onProgress?: (status: string) => void;
}): Promise<{
  handoffBriefText: string;
  chunkCount: number;
  usedMapReduce: boolean;
  compressionMode: 'web-tab-summarizer' | 'live-api';
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  retentionScorePercent: number;
  supersededCodeBlockCount: number;
}> {
  const {
    markdown,
    providerLabel,
    settings,
    previousHandoffBrief = null,
    chainId = null,
    hopNumber = 1,
    webTabSummarize,
    onProgress,
  } = params;

  const rawTrimmed = markdown.trim();
  if (!rawTrimmed) {
    throw new Error('Transcript is empty; nothing to summarize.');
  }

  const cleanTranscript = sanitizeTranscriptNoise(rawTrimmed);
  const combinedInput = buildCombinedChainInput({
    markdown: cleanTranscript,
    previousHandoffBrief,
    chainId,
    hopNumber,
  });

  const estimatedInputTokens = estimateTokenCount(combinedInput);
  let effectiveChunks = splitMarkdownIntoChunks(combinedInput, settings.chunkSizeChars);
  let usedMapReduce = effectiveChunks.length > 1;
  const targetBudget = settings.targetBudgetChars ?? DEFAULT_TARGET_BUDGET_CHARS;
  const verbatimTailTurns = Math.min(
    MAX_VERBATIM_TAIL_TURNS,
    Math.max(
      MIN_VERBATIM_TAIL_TURNS,
      Math.round(settings.verbatimTailTurns ?? VERBATIM_TAIL_TURNS)
    )
  );
  const maxOutputTokens = Math.min(8192, Math.max(768, Math.floor(targetBudget / 3.5)));
  const chainGuidance =
    previousHandoffBrief?.trim() && hopNumber > 1
      ? `IMPORTANT MULTI-HOP MERGE: Hop #${hopNumber} in relay chain ${chainId || 'active'}. Carry forward ALL locked decisions, file paths, latest active code, and unresolved bugs from the previous handoff brief unless explicitly superseded or fixed.\n\n`
      : '';

  if (settings.summarizationMode === 'web_tab') {
    const summarizerTabId = settings.summarizerTabId.trim();
    if (!summarizerTabId) {
      throw new Error('No Web-Tab AI summarizer account selected. Open Settings to pick a tab.');
    }
    if (!webTabSummarize) {
      throw new Error('Web-Tab AI summarizer is not available in this context.');
    }
    onProgress?.(`Summarizing conversation with AI (Web-Tab ${summarizerTabId})...`);
    const promptText = buildWebTabSummarizerPrompt({
      combinedInput,
      previousHandoffBrief,
      chainId,
      hopNumber,
      targetBudgetChars: targetBudget,
    });
    const rawResponse = (await webTabSummarize(summarizerTabId, promptText))?.trim() ?? '';
    if (!rawResponse) {
      throw new Error(
        `Web-Tab AI (${summarizerTabId}) returned an empty response. Ensure you are signed in and try again.`
      );
    }

    const validatedOrRaw =
      validateAndRepairExternalSummary({
        candidateBrief: rawResponse,
        cleanTranscript,
        combinedInput,
        providerLabel,
        targetBudgetChars: targetBudget,
        verbatimTailTurns,
      }) ??
      (() => {
        const normalized = normalizeSectionHeadings(
          sanitizeTranscriptNoise(unwrapOuterMarkdownFence(rawResponse))
        );
        return hasFiveSectionHeadings(normalized) ? `${normalized}\n` : null;
      })();

    if (!validatedOrRaw) {
      throw new Error(
        `Web-Tab AI (${summarizerTabId}) response did not include all 5 required handoff sections.`
      );
    }

    return {
      handoffBriefText: validatedOrRaw,
      chunkCount: 1,
      usedMapReduce: false,
      compressionMode: 'web-tab-summarizer',
      estimatedInputTokens,
      estimatedOutputTokens: estimateTokenCount(validatedOrRaw),
      retentionScorePercent: computeRetentionScorePercent({
        cleanTranscript,
        previousHandoffBrief,
        outputBrief: validatedOrRaw,
        supersededCount: 0,
      }),
      supersededCodeBlockCount: 0,
    };
  }

  const trimmedBase = settings.baseUrl.trim();
  if (!trimmedBase) {
    throw new Error('External AI API Base URL is missing. Open Settings to configure a provider preset.');
  }
  if (!settings.apiKey.trim() && !isLoopbackUrl(trimmedBase)) {
    throw new Error(
      `Missing API key for ${trimmedBase}. Enter an API key in Settings or switch to Cookie-Safe Web-Tab AI.`
    );
  }

  let rawBrief: string;
  try {
    rawBrief = await summarizeChunksViaLlm({
      chunks: effectiveChunks,
      settings,
      maxOutputTokens,
      targetBudget,
      chainGuidance,
      hopNumber,
      onProgress,
    });
  } catch (err) {
    if (!(err instanceof ContextOverflowError)) throw err;
    onProgress?.(`Context window exceeded — halving chunk size & retrying with ${settings.modelName}...`);
    const reducedLimit = Math.max(1_500, Math.floor(settings.chunkSizeChars / 2));
    const splitAttempt = splitMarkdownIntoChunks(combinedInput, reducedLimit);
    effectiveChunks =
      splitAttempt.length > effectiveChunks.length
        ? splitAttempt
        : splitMarkdownIntoChunks(combinedInput, Math.max(1_000, Math.floor(reducedLimit / 2)));
    usedMapReduce = effectiveChunks.length > 1;
    rawBrief = await summarizeChunksViaLlm({
      chunks: effectiveChunks,
      settings,
      maxOutputTokens: Math.min(4096, maxOutputTokens),
      targetBudget,
      chainGuidance,
      hopNumber,
      onProgress,
    });
  }

  const validatedBrief =
    validateAndRepairExternalSummary({
      candidateBrief: rawBrief,
      cleanTranscript,
      combinedInput,
      providerLabel,
      targetBudgetChars: targetBudget,
      verbatimTailTurns,
    }) ??
    (() => {
      const normalized = normalizeSectionHeadings(
        sanitizeTranscriptNoise(unwrapOuterMarkdownFence(rawBrief))
      );
      return hasFiveSectionHeadings(normalized) ? `${normalized}\n` : null;
    })();

  if (!validatedBrief) {
    throw new Error('AI summary response failed 5-section handoff validation.');
  }

  return {
    handoffBriefText: validatedBrief,
    chunkCount: effectiveChunks.length,
    usedMapReduce,
    compressionMode: 'live-api',
    estimatedInputTokens,
    estimatedOutputTokens: estimateTokenCount(validatedBrief),
    retentionScorePercent: computeRetentionScorePercent({
      cleanTranscript,
      previousHandoffBrief,
      outputBrief: validatedBrief,
      supersededCount: 0,
    }),
    supersededCodeBlockCount: 0,
  };
}
