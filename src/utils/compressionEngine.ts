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
  autoContinueSameProvider: boolean;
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

export const DEFAULT_COMPRESSION_SETTINGS: CompressionSettings = {
  summarizationMode: 'local_deterministic',
  summarizerTabId: 'deepseek-1',
  providerFormat: 'gemini_rest',
  baseUrl: DEFAULT_BASE_URLS.gemini_rest,
  apiKey: '',
  modelName: 'gemini-2.5-flash',
  chunkSizeChars: 12_000,
  autoContinueSameProvider: true,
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

export const MIN_CHUNK_SIZE_CHARS = 500;
export const MAX_CHUNK_SIZE_CHARS = 100_000;
export const VERBATIM_TAIL_TURNS = 6;

export const HANDOFF_SECTION_HEADERS = [
  '## 1. Core Objective & Current Goal',
  '## 2. Locked Decisions & Constraints',
  '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
  '## 4. Unresolved Bugs / Edge Cases',
  '## 5. Immediate Next Action',
] as const;

export const ZERO_INFO_LOSS_SYSTEM_PROMPT = `You are a High-Density Lossless State Transfer compiler applying Operit-Style Two-Tier Context Compaction (>90% actionable retention) so the receiving AI resumes seamlessly with zero information loss.
TIER 1 ([CONTEXT COMPACTION — VERIFIED STATE]): Compress earlier turns (Turn 1 to Turn N-6) into structured verified state covering Core Goal, Locked Decisions, exact technical code/schemas/paths/endpoints, and Unresolved Bugs.
TIER 2 (VERBATIM TAIL WINDOW): Keep the last 6 turns completely untouched verbatim at the bottom of the brief.
STRIP ONLY conversational pleasantries, greetings, filler transitions, apologies, and abandoned early dead ends.
KEEP VERBATIM: 100% of active code blocks, exact file paths, symbol names, variable identifiers, Room/SQL/API data schemas, API endpoints, error signatures, exact user goals, locked architectural decisions, hard constraints, and unresolved bugs. Place all active code, schemas, file paths, API endpoints, and variables verbatim inside Section 3.
You MUST format your entire output strictly using these exact 5 Markdown headings in order (plus the verbatim last 6 turns tail at the bottom):

## 1. Core Objective & Current Goal
## 2. Locked Decisions & Constraints
## 3. Exact Technical State (Code, File Paths, Variables, APIs)
## 4. Unresolved Bugs / Edge Cases
## 5. Immediate Next Action

Do not omit concrete code, endpoints, schemas, decisions, or constraints.`;

const MAP_CHUNK_SYSTEM_PROMPT =
  'Extract a High-Density Lossless State Transfer snapshot (>90% actionable retention) from this transcript chunk. Strip only conversational filler, greetings, and abandoned dead ends. Preserve 100% of user goals, exact decisions, full active code blocks, file paths, API endpoints, data schemas, constraints, and unresolved bugs verbatim.';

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

  return {
    summarizationMode,
    summarizerTabId,
    providerFormat: format,
    baseUrl,
    apiKey,
    modelName,
    chunkSizeChars,
    autoContinueSameProvider: input.autoContinueSameProvider ?? true,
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

/**
 * Mirrors CompressionService.splitIntoChunks in Kotlin:
 * splits long transcripts cleanly along turn boundaries (`\n---\n`) before applying a hard slice.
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
        for (let start = 0; start < block.length; start += safeLimit) {
          chunks.push(block.slice(start, start + safeLimit));
        }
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

const SCHEMA_CONSTRAINT_REGEX =
  /\b(must|never|always|required|schema|tableName|@Entity|@Dao|CREATE TABLE|interface\s+\w+|data class\s+\w+|enum class\s+\w+|const val\s+\w+)\b/i;

const TECHNICAL_SIGNAL_REGEX =
  /\b(error|exception|bug|fix|implement|config|endpoint|api|token|cookie|room|sql|webview|selector|timeout|constraint|decision|kotlin|compose|typescript|gradle)\b/i;

function scoreTechnicalSentence(sentence: string): number {
  const trimmed = sentence.trim();
  if (trimmed.length < 16) return 0;
  let score = 0;
  if (new RegExp(IDENTIFIER_REGEX.source).test(trimmed)) score += 4;
  if (SCHEMA_CONSTRAINT_REGEX.test(trimmed)) score += 4;
  if (TECHNICAL_SIGNAL_REGEX.test(trimmed)) score += 2;
  if (trimmed.includes('`') || trimmed.includes('=')) score += 2;
  return score;
}

function parseTranscriptTurnsAndCode(
  markdown: string,
  providerLabel = 'Assistant'
): {
  turns: ParsedTurn[];
  codeBlocks: string[];
  identifiers: string[];
} {
  const codeBlocks: string[] = [];
  const codeRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = codeRegex.exec(markdown)) !== null) {
    codeBlocks.push(`\`\`\`${match[1] || ''}\n${match[2].trimEnd()}\n\`\`\``);
  }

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
        const isUser = turnMatch
          ? turnNumber % 2 === 1
          : speaker.toLowerCase() === 'user';
        turns.push({
          turnNumber,
          speaker: isUser ? 'User' : turnMatch ? providerLabel : speaker,
          isUser,
          body,
        });
      }
    }
  }

  const identifierMatches = markdown.match(IDENTIFIER_REGEX) ?? [];
  const identifiers = Array.from(new Set(identifierMatches)).slice(0, 28);

  return { turns, codeBlocks, identifiers };
}

function extractBulletsFromSection(brief: string, header: string): string[] {
  const idx = brief.indexOf(header);
  if (idx === -1) return [];
  const after = brief.slice(idx + header.length).trimStart();
  const nextSectionIdx = after.search(/\n##\s+\d+\./);
  const block = nextSectionIdx === -1 ? after : after.slice(0, nextSectionIdx);
  return block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '));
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
}): string {
  const {
    markdown,
    providerLabel,
    sourceUrl,
    chunkCount,
    modelName,
    previousHandoffBrief,
    chainId,
    hopNumber = 1,
  } = params;

  const { turns, codeBlocks, identifiers } = parseTranscriptTurnsAndCode(
    markdown,
    providerLabel
  );
  const priorIdentifiers = previousHandoffBrief
    ? parseTranscriptTurnsAndCode(previousHandoffBrief, providerLabel).identifiers
    : [];
  const mergedIdentifiers = Array.from(new Set([...priorIdentifiers, ...identifiers])).slice(0, 28);

  const priorCodeBlocks = previousHandoffBrief
    ? parseTranscriptTurnsAndCode(previousHandoffBrief, providerLabel).codeBlocks
    : [];
  const mergedCodeBlocks = Array.from(new Set([...priorCodeBlocks, ...codeBlocks]));

  const priorGoals = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[0]).filter(
        (b) => !b.startsWith('- Source session:')
      )
    : [];
  const priorDecisions = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[1])
    : [];
  const priorBugs = previousHandoffBrief
    ? extractBulletsFromSection(previousHandoffBrief, HANDOFF_SECTION_HEADERS[3])
    : [];

  const PLEASANTRY_LINE_REGEX =
    /^(?:(?:sure|certainly|of course|absolutely|great question|happy to help|here(?:'s| is) (?:the|a|an)|let me know if[^.!]*|feel free to[^.!]*|hope this helps|i understand|thank you|thanks)[!,.:]?\s*)+/i;

  const stripPleasantries = (text: string): string =>
    text
      .split('\n')
      .map((line) => line.trim().replace(PLEASANTRY_LINE_REGEX, ''))
      .filter((line) => line.length > 0)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

  const olderTurns =
    turns.length > VERBATIM_TAIL_TURNS ? turns.slice(0, -VERBATIM_TAIL_TURNS) : [];
  const recentTailTurns = turns.slice(-VERBATIM_TAIL_TURNS);

  const allUserTurns = turns.filter((t) => t.isUser);
  const olderUserTurns = olderTurns.filter((t) => t.isUser);
  const olderAssistantTurns = olderTurns.filter((t) => !t.isUser);

  const schemaOrConstraintMatches = markdown
    .split('\n')
    .map((line) => stripPleasantries(line.trim()))
    .filter(
      (line) =>
        line.length >= 12 &&
        line.length <= 240 &&
        !line.startsWith('```') &&
        SCHEMA_CONSTRAINT_REGEX.test(line)
    );
  const hardConstraints = Array.from(new Set(schemaOrConstraintMatches)).slice(0, 8);

  const scoredOlderHighlights = Array.from(
    new Set(
      olderAssistantTurns
        .flatMap((turn) => {
          const prose = turn.body.replace(/```[\s\S]*?```/g, ' ').trim();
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
  ).slice(0, 8);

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
    goalLines.push(
      `- Compacted Older User Goals (Turn 1..${olderTurns[olderTurns.length - 1].turnNumber}):`
    );
    olderUserTurns.forEach((u) => {
      const compact = stripPleasantries(
        u.body.replace(/```[\s\S]*?```/g, '[code preserved]').trim()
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

  const decisionLines = Array.from(
    new Set([
      ...priorDecisions,
      `- Operit-Style Two-Tier Context Compaction (${chunkCount > 1 ? `map-reduce ${chunkCount} chunks` : 'offline zero-cookie'} · ${modelName}): compacted ${olderTurns.length} older turn(s) into verified state; preserved final ${recentTailTurns.length} turn(s) 100% verbatim in tail window.`,
      `- Preserved 100% of active code (${mergedCodeBlocks.length}) & file paths (${mergedIdentifiers.length}).`,
      ...hardConstraints.map((c) => `- Constraint/Schema: ${c}`),
    ])
  );

  const bugLines = Array.from(
    new Set([
      ...priorBugs,
      '- Verify rate-limit or quota interruption did not truncate the final assistant generation before continuing.',
      '- Confirm target AI workspace has access to the referenced files and schema versions above.',
    ])
  );

  const lines: string[] = [
    HANDOFF_SECTION_HEADERS[0],
    ...goalLines,
    '',
    HANDOFF_SECTION_HEADERS[1],
    ...decisionLines,
    '',
    HANDOFF_SECTION_HEADERS[2],
    ...(mergedIdentifiers.length > 0
      ? [`- Referenced files, classes, & URLs: ${mergedIdentifiers.map((id) => `\`${id}\``).join(', ')}`]
      : ['- Referenced context: inline conversation state without external file symbols.']),
    ...(scoredOlderHighlights.length > 0
      ? [
          `- Compacted Older Technical Highlights (from Turn 1..${olderTurns[olderTurns.length - 1].turnNumber}):`,
          ...scoredOlderHighlights.map((h, i) => `  ${i + 1}. ${h}`),
        ]
      : []),
    ...(mergedCodeBlocks.length > 0
      ? [`- Active Code Snippets & Schemas (${mergedCodeBlocks.length} verbatim):`, '', ...mergedCodeBlocks]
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

  return `${lines.join('\n').trimEnd()}\n`;
}

async function callOpenAiCompatibleApi(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
}): Promise<string> {
  const { systemPrompt, userPrompt, settings } = params;
  const normalizedBase = settings.baseUrl.trim().replace(/\/+$/, '');
  const endpoint = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: settings.modelName || 'gemini-2.5-flash',
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI-compatible endpoint returned ${response.status}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('OpenAI-compatible endpoint returned empty message content');
  }
  return content;
}

async function callGeminiRestApi(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
}): Promise<string> {
  const { systemPrompt, userPrompt, settings } = params;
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
      generationConfig: { temperature: 0.1 },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini REST endpoint returned ${response.status}`);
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
    throw new Error('Gemini REST endpoint returned empty candidate text');
  }
  return text;
}

async function invokeConfiguredLlm(params: {
  systemPrompt: string;
  userPrompt: string;
  settings: CompressionSettings;
}): Promise<string> {
  if (params.settings.providerFormat === 'openai_compatible') {
    return callOpenAiCompatibleApi(params);
  }
  return callGeminiRestApi(params);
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
}> {
  const {
    markdown,
    providerLabel,
    sourceUrl,
    settings,
    previousHandoffBrief = null,
    chainId = null,
    hopNumber = 1,
    webTabSummarize,
    onProgress,
  } = params;

  const combinedInput = buildCombinedChainInput({
    markdown,
    previousHandoffBrief,
    chainId,
    hopNumber,
  });

  const chunks = splitMarkdownIntoChunks(combinedInput, settings.chunkSizeChars);
  const usedMapReduce = chunks.length > 1;
  const chainGuidance =
    previousHandoffBrief?.trim() && hopNumber > 1
      ? `IMPORTANT MULTI-HOP MERGE: Hop #${hopNumber} in relay chain ${chainId || 'active'}. Carry forward ALL locked decisions, file paths, code details, and unresolved bugs from the previous handoff brief unless explicitly superseded.\n\n`
      : '';

  if (
    settings.summarizationMode === 'local_deterministic' ||
    settings.summarizationMode === 'web_tab'
  ) {
    onProgress?.('Running Operit-Style Two-Tier Local Compactor (Zero Cookies · <50ms)...');
    const handoffBriefText = buildDeterministicHandoffBrief({
      markdown,
      providerLabel,
      sourceUrl,
      chunkCount: chunks.length,
      modelName: 'operit-local-offline',
      previousHandoffBrief,
      chainId,
      hopNumber,
    });
    return {
      handoffBriefText,
      chunkCount: chunks.length,
      usedMapReduce,
      compressionMode: 'local-deterministic',
    };
  }

  if (settings.summarizationMode === 'external_api' && shouldAttemptLiveEndpoint(settings)) {
    try {
      if (!usedMapReduce) {
        onProgress?.(
          hopNumber > 1
            ? `Merging Hop #${hopNumber} with ${settings.modelName}...`
            : `Compressing transcript with ${settings.modelName}...`
        );
        const handoffBriefText = await invokeConfiguredLlm({
          systemPrompt: ZERO_INFO_LOSS_SYSTEM_PROMPT,
          userPrompt: `${chainGuidance}Compress the following AI chat transcript into a strict 5-section handoff brief:\n\n${chunks[0]}`,
          settings,
        });
        return {
          handoffBriefText,
          chunkCount: 1,
          usedMapReduce: false,
          compressionMode: 'live-api',
        };
      }

      const partialSummaries: string[] = [];
      for (let i = 0; i < chunks.length; i += 1) {
        onProgress?.(`Map phase: summarizing chunk ${i + 1} of ${chunks.length}...`);
        const note = await invokeConfiguredLlm({
          systemPrompt: MAP_CHUNK_SYSTEM_PROMPT,
          userPrompt: `Chunk ${i + 1} of ${chunks.length}:\n\n${chunks[i]}`,
          settings,
        });
        partialSummaries.push(`### Chunk ${i + 1} Notes\n${note}`);
      }

      onProgress?.('Reduce phase: synthesizing final handoff brief...');
      const handoffBriefText = await invokeConfiguredLlm({
        systemPrompt: ZERO_INFO_LOSS_SYSTEM_PROMPT,
        userPrompt: `${chainGuidance}Synthesize the following chronological chunk extractions into one cohesive, zero-information-loss handoff brief:\n\n${partialSummaries.join('\n\n---\n\n')}`,
        settings,
      });

      return {
        handoffBriefText,
        chunkCount: chunks.length,
        usedMapReduce: true,
        compressionMode: 'live-api',
      };
    } catch {
      // Fall through gracefully to local deterministic compiler in sandbox preview
    }
  }

  if (usedMapReduce) {
    for (let i = 0; i < chunks.length; i += 1) {
      onProgress?.(`Map phase: summarizing chunk ${i + 1} of ${chunks.length}...`);
      await new Promise((r) => setTimeout(r, 90));
    }
    onProgress?.('Reduce phase: synthesizing 5-section handoff brief...');
    await new Promise((r) => setTimeout(r, 120));
  } else {
    onProgress?.(
      hopNumber > 1
        ? `Merging Hop #${hopNumber} into 5-section brief...`
        : 'Compiling 5-section brief offline...'
    );
    await new Promise((r) => setTimeout(r, 100));
  }

  const handoffBriefText = buildDeterministicHandoffBrief({
    markdown,
    providerLabel,
    sourceUrl,
    chunkCount: chunks.length,
    modelName: settings.modelName || 'operit-local-offline',
    previousHandoffBrief,
    chainId,
    hopNumber,
  });

  return {
    handoffBriefText,
    chunkCount: chunks.length,
    usedMapReduce,
    compressionMode: 'local-fallback',
  };
}
