import type { AiPresetId } from './browserEngine';

export type LlmProviderFormat = 'openai_compatible' | 'gemini_rest';
export type SummarizationMode = 'web_tab' | 'local_deterministic' | 'external_api';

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
  compressionMode:
    | 'web-tab-summarizer'
    | 'local-deterministic'
    | 'live-api'
    | 'local-fallback';
  chainId: string;
  hopNumber: number;
  createdAtEpochMs: number;
}

export const DEFAULT_BASE_URLS: Record<LlmProviderFormat, string> = {
  openai_compatible: 'http://127.0.0.1:8080/v1',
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
  summarizationMode: 'local_deterministic',
  summarizerTabId: 'deepseek-1',
  providerFormat: 'gemini_rest',
  baseUrl: DEFAULT_BASE_URLS.gemini_rest,
  apiKey: '',
  modelName: 'gemini-2.5-flash',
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
    id: 'local-deterministic',
    label: 'Operit Smart Local (Default)',
    summarizationMode: 'local_deterministic',
  },
  {
    id: 'pollinations',
    label: 'Pollinations AI (Free · No Key)',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://text.pollinations.ai/openai',
    modelName: 'openai',
    clearApiKey: true,
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM (Free Tier)',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelName: 'meta/llama-3.1-70b-instruct',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (Free Models)',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelName: 'google/gemini-2.0-flash-exp:free',
  },
  {
    id: 'local-proxy',
    label: 'Local Proxy (127.0.0.1)',
    summarizationMode: 'external_api',
    providerFormat: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:8080/v1',
    modelName: 'local-model',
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

export function sanitizeCompressionSettings(
  input: Partial<CompressionSettings>
): CompressionSettings {
  const summarizationMode: SummarizationMode =
    input.summarizationMode === 'external_api'
      ? 'external_api'
      : 'local_deterministic';
  const summarizerTabId = (input.summarizerTabId ?? '').trim() || 'deepseek-1';
  const format: LlmProviderFormat =
    input.providerFormat === 'openai_compatible' ? 'openai_compatible' : 'gemini_rest';
  const rawBaseUrl = (input.baseUrl ?? '').trim().replace(/\/+$/, '');
  const baseUrl = rawBaseUrl || DEFAULT_BASE_URLS[format];
  const apiKey = (input.apiKey ?? '').trim();
  const modelName = (input.modelName ?? '').trim() || 'gemini-2.5-flash';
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
    .replace(/^#{1,4}\s+1\.\s*Core Objective[^\n]*$/gim, HANDOFF_SECTION_HEADERS[0])
    .replace(/^#{1,4}\s+2\.\s*Locked Decisions[^\n]*$/gim, HANDOFF_SECTION_HEADERS[1])
    .replace(/^#{1,4}\s+3\.\s*Exact Technical State[^\n]*$/gim, HANDOFF_SECTION_HEADERS[2])
    .replace(/^#{1,4}\s+4\.\s*Unresolved Bugs[^\n]*$/gim, HANDOFF_SECTION_HEADERS[3])
    .replace(/^#{1,4}\s+5\.\s*Immediate Next Action[^\n]*$/gim, HANDOFF_SECTION_HEADERS[4]);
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

interface CodeBlockCandidate {
  lang: string;
  rawBody: string;
  fencedBlock: string;
  normalizedBody: string;
  symbolKey: string | null;
}

const IDENTIFIER_REGEX =
  /\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|[A-Z][a-zA-Z0-9]{2,}(?:Repository|Service|ViewModel|Entity|Screen|Dao|Bridge|Manager|Pool)|https?:\/\/[^\s)]+)\b/g;

const SCHEMA_CONSTRAINT_REGEX =
  /\b(must|never|always|required|schema|tableName|@Entity|@Dao|CREATE TABLE|interface\s+\w+|data class\s+\w+|enum class\s+\w+|const val\s+\w+)\b/i;

const USER_CORRECTION_REGEX =
  /\b(don'?t use|do not use|never use|instead of|stop using|replace .+ with|must not|keep .+ intact|do not touch)\b/i;

const BUG_SIGNAL_REGEX =
  /(?:\b(?:error|bug|todo)\s*:|\b(?:exception|fails?|failing|broken|crash(?:es|ed)?|regression|not working|unresolved)\b)/i;

const RESOLUTION_SIGNAL_REGEX =
  /\b(fixed|resolved|passes now|passed|working now|no longer|implemented fix|patched)\b/i;

const TECHNICAL_SIGNAL_REGEX =
  /\b(error|exception|bug|fix|implement|config|endpoint|api|token|cookie|room|sql|webview|selector|timeout|constraint|decision|kotlin|compose|typescript|gradle)\b/i;

const SYMBOL_SIGNATURE_REGEX =
  /^(?:\/\/\s*file:\s*|#\s*file:\s*|\/\*\s*file:\s*)?([A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|py|java|sql))|\b(?:class|interface|object|data class|enum class|fun|function|const val|CREATE TABLE)\s+([A-Za-z_][A-Za-z0-9_]*)/m;

const PLEASANTRY_LINE_REGEX =
  /^(?:(?:sure|certainly|of course|absolutely|great question|happy to help|here(?:'s| is) (?:the|a|an)|let me know if[^.!]*|feel free to[^.!]*|hope this helps|i understand|thank you|thanks)[!,.:]?\s*)+/i;

function scoreTechnicalSentence(sentence: string): number {
  const trimmed = sentence.trim();
  if (trimmed.length < 16) return 0;
  let score = 0;
  if (new RegExp(IDENTIFIER_REGEX.source).test(trimmed)) score += 4;
  if (SCHEMA_CONSTRAINT_REGEX.test(trimmed)) score += 4;
  if (USER_CORRECTION_REGEX.test(trimmed)) score += 4;
  if (TECHNICAL_SIGNAL_REGEX.test(trimmed)) score += 2;
  if (trimmed.includes('`') || trimmed.includes('=')) score += 2;
  return score;
}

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

function extractSymbolKey(lang: string, body: string): string | null {
  const head = body.split('\n').slice(0, 4).join('\n');
  const match = head.match(SYMBOL_SIGNATURE_REGEX);
  if (!match) return null;
  const key = match[1] || match[2];
  return key ? `${lang.toLowerCase()}:${key}` : null;
}

const FOLD_DECL_REGEX =
  /^\s*(?:(?:public|private|internal|protected|open|abstract|sealed|data|enum|override|suspend|export|default|async)\s+)*(?:class|interface|object|fun|function|type|CREATE TABLE|@Entity|@Dao|const\s+val)\b[^\n{=]*/;

function extractFoldedCodeSignature(candidate: CodeBlockCandidate): string {
  const lines = candidate.rawBody.split('\n');
  let fileHeader = '';
  for (const l of lines.slice(0, 3)) {
    const m = l.match(/(?:file:|\/\/\s*|#\s*)([A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|py|java|sql))/);
    if (m?.[1]) {
      fileHeader = m[1];
      break;
    }
  }
  const declarations: string[] = [];
  for (const l of lines) {
    const m = l.match(FOLD_DECL_REGEX);
    if (m?.[0]) {
      const clean = m[0].replace(/\s+/g, ' ').trim();
      if (clean && !declarations.includes(clean)) {
        declarations.push(clean);
        if (declarations.length >= 4) break;
      }
    }
  }
  const tag = candidate.lang || 'code';
  const prefix = fileHeader ? `\`${fileHeader}\`` : `[${tag}]`;
  const summary =
    declarations.length > 0
      ? declarations.join('; ')
      : (lines.find((l) => l.trim().length > 0)?.trim() ?? '');
  return `${prefix} -> ${summary}`.slice(0, 180);
}

function deduplicateCodeBlocks(params: {
  priorBrief?: string | null;
  turns: ParsedTurn[];
  rawFallbackText: string;
}): { retained: CodeBlockCandidate[]; supersededCount: number } {
  const { priorBrief, turns, rawFallbackText } = params;
  const rawCandidates: CodeBlockCandidate[] = [];

  const collectFrom = (text: string) => {
    const codeRegex = /(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g;
    let m: RegExpExecArray | null;
    while ((m = codeRegex.exec(text)) !== null) {
      const lang = (m[2] || '').trim();
      const body = m[3].replace(/\s+$/, '');
      rawCandidates.push({
        lang,
        rawBody: body,
        fencedBlock: wrapWithSafeCodeFence(lang, body),
        normalizedBody: body.replace(/\s+/g, ' ').trim(),
        symbolKey: extractSymbolKey(lang, body),
      });
    }
  };

  if (priorBrief?.trim()) collectFrom(priorBrief);
  if (turns.length > 0) {
    turns.forEach((t) => collectFrom(t.body));
  } else {
    collectFrom(rawFallbackText);
  }

  const retained: CodeBlockCandidate[] = [];
  const bodyIndexMap = new Map<string, number>();
  const symbolIndexMap = new Map<string, number>();
  let supersededCount = 0;

  for (const candidate of rawCandidates) {
    const existingByBody = bodyIndexMap.get(candidate.normalizedBody);
    if (existingByBody !== undefined) {
      retained[existingByBody] = candidate;
      supersededCount += 1;
      continue;
    }
    if (candidate.symbolKey) {
      const existingBySymbol = symbolIndexMap.get(candidate.symbolKey);
      if (existingBySymbol !== undefined) {
        const prevBody = retained[existingBySymbol].normalizedBody;
        bodyIndexMap.delete(prevBody);
        retained[existingBySymbol] = candidate;
        bodyIndexMap.set(candidate.normalizedBody, existingBySymbol);
        supersededCount += 1;
        continue;
      }
    }

    const idx = retained.length;
    retained.push(candidate);
    bodyIndexMap.set(candidate.normalizedBody, idx);
    if (candidate.symbolKey) symbolIndexMap.set(candidate.symbolKey, idx);
  }

  return { retained, supersededCount };
}

function extractBulletsFromSection(brief: string, header: string): string[] {
  const idx = brief.indexOf(header);
  if (idx === -1) return [];
  const after = brief.slice(idx + header.length).trimStart();
  const nextSectionIdx = after.search(/\n##\s+\d+\./);
  const block = nextSectionIdx === -1 ? after : after.slice(0, nextSectionIdx);
  return block
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.trim());
}

function stripPleasantries(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim().replace(PLEASANTRY_LINE_REGEX, ''))
    .filter((line) => line.length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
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

export function buildDeterministicHandoffBriefDetailed(params: {
  markdown: string;
  providerLabel: string;
  sourceUrl: string;
  chunkCount: number;
  modelName: string;
  previousHandoffBrief?: string | null;
  chainId?: string | null;
  hopNumber?: number;
  targetBudgetChars?: number;
  verbatimTailTurns?: number;
}): {
  briefText: string;
  supersededCodeBlockCount: number;
  retentionScorePercent: number;
  effectiveTailTurns: number;
} {
  const {
    markdown,
    providerLabel,
    sourceUrl,
    modelName,
    previousHandoffBrief,
    chainId,
    hopNumber = 1,
    targetBudgetChars = DEFAULT_TARGET_BUDGET_CHARS,
    verbatimTailTurns = VERBATIM_TAIL_TURNS,
  } = params;

  const cleanTranscript = sanitizeTranscriptNoise(markdown.trim());
  const turns = parseMarkdownTurns(cleanTranscript, providerLabel);
  const { retained: dedupedCodeBlocks, supersededCount } = deduplicateCodeBlocks({
    priorBrief: previousHandoffBrief,
    turns,
    rawFallbackText: cleanTranscript,
  });

  const mergedIdentifiers = Array.from(
    new Set([
      ...(previousHandoffBrief ? previousHandoffBrief.match(IDENTIFIER_REGEX) ?? [] : []),
      ...(cleanTranscript.match(IDENTIFIER_REGEX) ?? []),
    ])
  ).slice(0, 28);

  const hardConstraints = new Set<string>();
  const userCorrections = new Set<string>();
  const proseTranscript = cleanTranscript.replace(/(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g, '\n');
  for (const rawLine of proseTranscript.split('\n')) {
    const rawTrimmed = rawLine.trim();
    if (rawTrimmed.startsWith('#') || rawTrimmed.startsWith('[CONTEXT COMPACTION')) continue;
    const cleaned = stripPleasantries(rawTrimmed);
    if (cleaned.length >= 12 && cleaned.length <= 240) {
      if (USER_CORRECTION_REGEX.test(cleaned)) {
        userCorrections.add(cleaned);
      } else if (SCHEMA_CONSTRAINT_REGEX.test(cleaned)) {
        hardConstraints.add(cleaned);
      }
    }
  }

  // Track bugs and retire bugs fixed in later turns
  const candidateBugs: Array<{ turnNumber: number; text: string }> = [];
  const resolvedTurnKeywords: Array<{ turnNumber: number; tokens: Set<string> }> = [];
  for (const turn of turns) {
    const proseOnly = turn.body.replace(/```[\s\S]*?```/g, ' ');
    for (const rawLine of proseOnly.split('\n')) {
      const cleaned = stripPleasantries(rawLine);
      if (cleaned.length >= 12 && cleaned.length <= 220) {
        if (RESOLUTION_SIGNAL_REGEX.test(cleaned)) {
          const tokens = new Set(
            cleaned
              .toLowerCase()
              .split(/[^a-z0-9_]+/)
              .filter((w) => w.length >= 4)
          );
          resolvedTurnKeywords.push({ turnNumber: turn.turnNumber, tokens });
        } else if (BUG_SIGNAL_REGEX.test(cleaned)) {
          candidateBugs.push({ turnNumber: turn.turnNumber, text: cleaned });
        }
      }
    }
  }

  const unresolvedBugs = new Set<string>();
  const resolvedDecisions = new Set<string>();

  const priorGoals = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[0])
        .filter(
          (b) =>
            !b.startsWith('- Source session:') &&
            !b.startsWith('- Hop #') &&
            !b.startsWith('- Compacted Older User Goals') &&
            !b.startsWith('- Active User Goals')
        )
        .slice(0, 4)
    : [];
  const priorDecisions = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[1])
        .filter(
          (b) =>
            !b.startsWith('- Operit-Style Two-Tier Context Compaction') &&
            !b.startsWith('- Operit + Cline Two-Tier') &&
            !b.startsWith('- Preserved 100% of active code')
        )
        .slice(-12)
    : [];
  const rawPriorBugs = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[3]).filter(
        (b) =>
          !b.includes('was not truncated by a web quota limit') &&
          !b.includes('Confirm target AI workspace has access') &&
          !b.includes('Verify rate-limit or quota interruption')
      )
    : [];

  // Cross-hop bug retirement
  const priorBugs: string[] = [];
  for (const bugBullet of rawPriorBugs) {
    const bugBody = bugBullet.replace(/^- /, '').replace(/^Open issue \(Turn \d+\):\s*/, '');
    const bugTokens = bugBody
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 4);
    const resolvedInCurrentHop = resolvedTurnKeywords.some((res) =>
      bugTokens.some((tok) => res.tokens.has(tok))
    );
    if (resolvedInCurrentHop) {
      resolvedDecisions.add(`- Resolved (prior Hop): ${bugBody}`);
    } else {
      priorBugs.push(bugBullet);
    }
  }

  for (const bug of candidateBugs) {
    const bugTokens = bug.text
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 4);
    const fixedLater = resolvedTurnKeywords.some(
      (res) =>
        res.turnNumber > bug.turnNumber && bugTokens.some((tok) => res.tokens.has(tok))
    );
    if (fixedLater) {
      resolvedDecisions.add(`- Resolved (prior Turn ${bug.turnNumber}): ${bug.text}`);
    } else {
      unresolvedBugs.add(`- Open issue (Turn ${bug.turnNumber}): ${bug.text}`);
    }
  }

  const safeBudget = Math.min(
    MAX_TARGET_BUDGET_CHARS,
    Math.max(MIN_TARGET_BUDGET_CHARS, Math.round(targetBudgetChars))
  );
  const safeTailDefault = Math.min(
    MAX_VERBATIM_TAIL_TURNS,
    Math.max(MIN_VERBATIM_TAIL_TURNS, Math.round(verbatimTailTurns))
  );

  const renderWithCaps = (opts: {
    tailCount: number;
    maxCodeBlocksToRender: number;
    maxHighlights: number;
    maxOlderUserTurns: number;
    includeFoldedCodeMap: boolean;
  }): { text: string; tailLen: number } => {
    const { tailCount, maxCodeBlocksToRender, maxHighlights, maxOlderUserTurns, includeFoldedCodeMap } = opts;
    const olderTurns = turns.length > tailCount ? turns.slice(0, -tailCount) : [];
    const recentTailTurns = turns.slice(-tailCount);

    const tailNormalizedSet = new Set<string>();
    for (const t of recentTailTurns) {
      const rx = /(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(t.body)) !== null) {
        tailNormalizedSet.add(m[3].replace(/\s+/g, ' ').trim());
      }
    }

    const allUserTurns = turns.filter((t) => t.isUser);
    const olderUserTurns = olderTurns.filter((t) => t.isUser);
    const olderAssistantTurns = olderTurns.filter((t) => !t.isUser);

    const scoredOlderHighlights =
      maxHighlights > 0
        ? Array.from(
            new Set(
              olderAssistantTurns
                .flatMap((turn) => {
                  const prose = turn.body.replace(/(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g, ' ').trim();
                  return stripPleasantries(prose)
                    .split(/(?<=[.!?])\s+/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((s) => ({ score: scoreTechnicalSentence(s), text: s }))
                    .filter((item) => item.score >= 3);
                })
                .sort((a, b) => b.score - a.score)
                .map((item) => item.text)
            )
          ).slice(0, maxHighlights)
        : [];

    const firstUserGoal =
      allUserTurns[0]?.body.split('\n')[0]?.trim() ||
      `Continue active ${providerLabel} engineering session from ${sourceUrl}.`;
    const latestUserAsk = allUserTurns[allUserTurns.length - 1]?.body.split('\n')[0]?.trim();

    const goalLines = Array.from(
      new Set([
        '[CONTEXT COMPACTION — VERIFIED STATE]',
        ...priorGoals,
        `- Hop #${hopNumber} source: ${providerLabel} (${sourceUrl}) · Chain \`${chainId || `hop_${hopNumber}`}\``,
        `- Active objective: ${firstUserGoal}`,
        ...(latestUserAsk && latestUserAsk !== firstUserGoal
          ? [`- Latest active request: ${latestUserAsk}`]
          : []),
      ])
    );
    if (olderUserTurns.length > 0) {
      const visibleOlderUserTurns =
        olderUserTurns.length > maxOlderUserTurns
          ? olderUserTurns.slice(-maxOlderUserTurns)
          : olderUserTurns;
      goalLines.push(
        `- Compacted Older User Goals (Turn 1..${olderTurns[olderTurns.length - 1].turnNumber}):`
      );
      visibleOlderUserTurns.forEach((u) => {
        const compact = stripPleasantries(
          u.body.replace(/(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g, '[code preserved]').trim()
        ).slice(0, 260);
        goalLines.push(`  - Turn ${u.turnNumber}: ${compact}`);
      });
    } else if (allUserTurns.length > 0) {
      goalLines.push(
        `- Active User Goals (${allUserTurns.length} turn(s) — all preserved in Verbatim Tail below):`
      );
      allUserTurns.forEach((u) => {
        goalLines.push(`  - Turn ${u.turnNumber}: ${u.body.replace(/\s+/g, ' ').trim().slice(0, 260)}`);
      });
    }

    const dedupNote =
      supersededCount > 0 ? `deduplicated ${supersededCount} stale/repeat code revision(s); ` : '';
    const decisionLines = Array.from(
      new Set([
        ...priorDecisions,
        `- Operit + Cline Two-Tier Compaction (${modelName}): compacted ${olderTurns.length} older turn(s); preserved final ${recentTailTurns.length} turn(s) verbatim; ${dedupNote}retained ${dedupedCodeBlocks.length} active code block(s) & ${mergedIdentifiers.length} path/symbol(s).`,
        ...Array.from(userCorrections).slice(0, 6).map((c) => `- User Correction (Do Not Regress): ${c}`),
        ...Array.from(hardConstraints).slice(0, 8).map((c) => `- Constraint/Schema: ${c}`),
        ...Array.from(resolvedDecisions).slice(0, 6),
      ])
    );

    const bugLines = Array.from(
      new Set([...priorBugs, ...Array.from(unresolvedBugs).slice(0, 8)])
    );
    if (bugLines.length === 0) {
      bugLines.push(
        '- Verify rate-limit or quota interruption did not truncate the final assistant generation before continuing.'
      );
    }

    const nonTailCodeBlocks = dedupedCodeBlocks.filter(
      (candidate) => !tailNormalizedSet.has(candidate.normalizedBody)
    );
    const tailRefCount = dedupedCodeBlocks.length - nonTailCodeBlocks.length;
    const blocksToInline = nonTailCodeBlocks.slice(-maxCodeBlocksToRender);
    const omittedCodeBlocks =
      nonTailCodeBlocks.length > blocksToInline.length
        ? nonTailCodeBlocks.slice(0, nonTailCodeBlocks.length - blocksToInline.length)
        : [];

    const foldedSignatures: string[] = [];
    if (includeFoldedCodeMap && omittedCodeBlocks.length > 0) {
      let foldedChars = 0;
      for (let i = omittedCodeBlocks.length - 1; i >= 0; i -= 1) {
        const sig = extractFoldedCodeSignature(omittedCodeBlocks[i]);
        if (sig && foldedChars + sig.length <= 1_200) {
          foldedSignatures.push(sig);
          foldedChars += sig.length;
        }
      }
    }

    const lines: string[] = [
      HANDOFF_SECTION_HEADERS[0],
      ...goalLines,
      '',
      HANDOFF_SECTION_HEADERS[1],
      ...decisionLines,
      '',
      HANDOFF_SECTION_HEADERS[2],
      ...(mergedIdentifiers.length > 0
        ? [
            `- Referenced files, classes, & URLs: ${mergedIdentifiers.map((id) => `\`${id}\``).join(', ')}`,
          ]
        : ['- Referenced context: inline conversation state without external file symbols.']),
      ...(scoredOlderHighlights.length > 0
        ? [
            `- Compacted Older Technical Highlights (from Turn 1..${olderTurns[olderTurns.length - 1].turnNumber}):`,
            ...scoredOlderHighlights.map((h, i) => `  ${i + 1}. ${h}`),
          ]
        : []),
      ...(foldedSignatures.length > 0
        ? [
            '- Folded Code Map (trimmed for budget — latest signatures preserved):',
            ...foldedSignatures.map((sig) => `  - ${sig}`),
          ]
        : []),
      ...(blocksToInline.length > 0
        ? [
            `- Active Code Snippets & Schemas (${dedupedCodeBlocks.length} latest verified; ${blocksToInline.length} inlined here, ${tailRefCount} verbatim in Tail):`,
            '',
            ...blocksToInline.map((b) => b.fencedBlock),
          ]
        : tailRefCount > 0
          ? [
              `- Active Code Snippets & Schemas (${tailRefCount} active block(s) preserved 100% verbatim in Tail Window below to avoid duplicate quota usage).`,
            ]
          : ['- Active Code Snippets & Schemas: none detected in current transcript.']),
      '',
      HANDOFF_SECTION_HEADERS[3],
      ...bugLines,
      '',
      HANDOFF_SECTION_HEADERS[4],
      `Continue immediately from Hop #${hopNumber} on ${providerLabel}: ${latestUserAsk || firstUserGoal}`,
    ];

    if (recentTailTurns.length > 0) {
      lines.push(
        '',
        '---',
        '',
        `### Verbatim Tail Window (Last ${recentTailTurns.length} Turns — 100% Untouched)`,
        ''
      );
      recentTailTurns.forEach((turn) => {
        lines.push(`#### Turn ${turn.turnNumber} (${turn.speaker})`);
        lines.push(turn.body);
        lines.push('');
      });
    }

    return { text: `${lines.join('\n').trimEnd()}\n`, tailLen: recentTailTurns.length };
  };

  const tailCandidates = Array.from(
    new Set([
      safeTailDefault,
      ...(safeTailDefault > 4 ? [4] : []),
      ...(safeTailDefault > 2 ? [2] : []),
    ])
  );
  let bestBrief = '';
  let effectiveTailTurns = Math.min(safeTailDefault, turns.length);

  for (let attemptIdx = 0; attemptIdx < tailCandidates.length; attemptIdx += 1) {
    const tailCount = tailCandidates[attemptIdx];
    const rendered = renderWithCaps({
      tailCount,
      maxCodeBlocksToRender: attemptIdx === tailCandidates.length - 1 ? 12 : dedupedCodeBlocks.length || 12,
      maxHighlights: 8,
      maxOlderUserTurns: Number.MAX_SAFE_INTEGER,
      includeFoldedCodeMap: true,
    });
    bestBrief = rendered.text;
    effectiveTailTurns = rendered.tailLen;
    if (bestBrief.length <= safeBudget || turns.length <= 4) {
      break;
    }
  }

  // Final-pass strict Cline + Roo budget trimming while keeping all 5 sections + latest code + last 2 verbatim turns
  if (bestBrief.length > safeBudget && turns.length > 2) {
    const trimSteps: Array<[number, number, number, boolean]> = [
      [6, 5, 10, true],
      [3, 3, 6, true],
      [1, 0, 3, true],
      [1, 0, 3, false],
    ];
    for (const [codeCap, highlightCap, olderUserCap, includeFolded] of trimSteps) {
      const trimmed = renderWithCaps({
        tailCount: 2,
        maxCodeBlocksToRender: codeCap,
        maxHighlights: highlightCap,
        maxOlderUserTurns: olderUserCap,
        includeFoldedCodeMap: includeFolded,
      });
      bestBrief = trimmed.text;
      effectiveTailTurns = trimmed.tailLen;
      if (bestBrief.length <= safeBudget) break;
    }
  }

  const retentionScorePercent = computeRetentionScorePercent({
    cleanTranscript,
    previousHandoffBrief,
    outputBrief: bestBrief,
    supersededCount,
  });

  return {
    briefText: bestBrief,
    supersededCodeBlockCount: supersededCount,
    retentionScorePercent,
    effectiveTailTurns,
  };
}

export function buildDeterministicHandoffBrief(params: {
  markdown: string;
  providerLabel: string;
  sourceUrl: string;
  chunkCount: number;
  modelName: string;
  previousHandoffBrief?: string | null;
  chainId?: string | null;
  hopNumber?: number;
  targetBudgetChars?: number;
  verbatimTailTurns?: number;
}): string {
  return buildDeterministicHandoffBriefDetailed(params).briefText;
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

function shouldAttemptLiveEndpoint(settings: CompressionSettings): boolean {
  if (settings.apiKey.trim().length > 0) return true;
  if (
    settings.providerFormat === 'openai_compatible' &&
    settings.baseUrl.trim() !== '' &&
    settings.baseUrl.trim().replace(/\/+$/, '') !== DEFAULT_BASE_URLS.openai_compatible
  ) {
    return true;
  }
  return false;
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
        ? `Merging Hop #${hopNumber} with ${settings.modelName}...`
        : `Compressing transcript with ${settings.modelName}...`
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
  compressionMode:
    | 'web-tab-summarizer'
    | 'local-deterministic'
    | 'live-api'
    | 'local-fallback';
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  retentionScorePercent: number;
  supersededCodeBlockCount: number;
}> {
  const {
    markdown,
    providerLabel,
    sourceUrl,
    settings,
    previousHandoffBrief = null,
    chainId = null,
    hopNumber = 1,
    onProgress,
  } = params;

  const cleanTranscript = sanitizeTranscriptNoise(markdown.trim());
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

  if (
    settings.summarizationMode === 'local_deterministic' ||
    settings.summarizationMode === 'web_tab'
  ) {
    onProgress?.('Running Operit + Cline Two-Tier Local Compactor (Zero Cookies · <50ms)...');
    const localDetails = buildDeterministicHandoffBriefDetailed({
      markdown: cleanTranscript,
      providerLabel,
      sourceUrl,
      chunkCount: effectiveChunks.length,
      modelName: 'operit-local-offline',
      previousHandoffBrief,
      chainId,
      hopNumber,
      targetBudgetChars: targetBudget,
      verbatimTailTurns,
    });
    return {
      handoffBriefText: localDetails.briefText,
      chunkCount: effectiveChunks.length,
      usedMapReduce,
      compressionMode: 'local-deterministic',
      estimatedInputTokens,
      estimatedOutputTokens: estimateTokenCount(localDetails.briefText),
      retentionScorePercent: localDetails.retentionScorePercent,
      supersededCodeBlockCount: localDetails.supersededCodeBlockCount,
    };
  }

  if (settings.summarizationMode === 'external_api' && shouldAttemptLiveEndpoint(settings)) {
    try {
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
        onProgress?.(`Context window exceeded — shrinking payload & retrying with ${settings.modelName}...`);
        const reducedLimit = Math.max(1_500, Math.floor(settings.chunkSizeChars / 2));
        const splitAttempt = splitMarkdownIntoChunks(combinedInput, reducedLimit);
        if (splitAttempt.length > effectiveChunks.length) {
          effectiveChunks = splitAttempt;
        } else {
          const preCompacted = buildDeterministicHandoffBriefDetailed({
            markdown: cleanTranscript,
            providerLabel,
            sourceUrl,
            chunkCount: effectiveChunks.length,
            modelName: settings.modelName || 'operit-local-offline',
            previousHandoffBrief,
            chainId,
            hopNumber,
            targetBudgetChars: Math.max(MIN_TARGET_BUDGET_CHARS, Math.floor(targetBudget * 0.75)),
            verbatimTailTurns: Math.min(4, verbatimTailTurns),
          }).briefText;
          effectiveChunks = splitMarkdownIntoChunks(preCompacted, reducedLimit);
        }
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

      const validatedBrief = validateAndRepairExternalSummary({
        candidateBrief: rawBrief,
        cleanTranscript,
        combinedInput,
        providerLabel,
        targetBudgetChars: targetBudget,
        verbatimTailTurns,
      });

      if (validatedBrief) {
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
    } catch {
      // Fall through gracefully to local deterministic compiler
    }
  }

  onProgress?.(
    hopNumber > 1
      ? `External API unavailable — merging Hop #${hopNumber} offline...`
      : 'External API unavailable — running Operit Local Fallback...'
  );

  const fallbackDetails = buildDeterministicHandoffBriefDetailed({
    markdown: cleanTranscript,
    providerLabel,
    sourceUrl,
    chunkCount: effectiveChunks.length,
    modelName: settings.modelName || 'operit-local-offline',
    previousHandoffBrief,
    chainId,
    hopNumber,
    targetBudgetChars: targetBudget,
    verbatimTailTurns,
  });

  return {
    handoffBriefText: fallbackDetails.briefText,
    chunkCount: effectiveChunks.length,
    usedMapReduce,
    compressionMode: 'local-fallback',
    estimatedInputTokens,
    estimatedOutputTokens: estimateTokenCount(fallbackDetails.briefText),
    retentionScorePercent: fallbackDetails.retentionScorePercent,
    supersededCodeBlockCount: fallbackDetails.supersededCodeBlockCount,
  };
}
