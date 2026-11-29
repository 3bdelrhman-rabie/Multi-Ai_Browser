import { Download, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  type SavedTranscriptRecord,
  parseScraperConfigJson,
} from '../utils/transcriptExtractor';

interface TranscriptsPanelProps {
  transcripts: SavedTranscriptRecord[];
  scraperConfigJson: string;
  onUpdateScraperConfigJson: (nextJson: string) => void;
  onResetScraperConfigJson: () => void;
  onDeleteTranscript: (id: string) => void;
  onDownloadMarkdown: (record: SavedTranscriptRecord) => void;
  onDownloadHandoffBrief: (record: SavedTranscriptRecord) => void;
}

export function TranscriptsPanel({
  transcripts,
  scraperConfigJson,
  onUpdateScraperConfigJson,
  onResetScraperConfigJson,
  onDeleteTranscript,
  onDownloadMarkdown,
  onDownloadHandoffBrief,
}: TranscriptsPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    transcripts[0]?.id ?? null
  );
  const [previewMode, setPreviewMode] = useState<'handoff' | 'markdown'>('handoff');
  const [draftJson, setDraftJson] = useState<string>(scraperConfigJson);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonSavedNotice, setJsonSavedNotice] = useState(false);

  const activeRecord =
    transcripts.find((t) => t.id === selectedId) ?? transcripts[0] ?? null;

  const hasHandoff = Boolean(activeRecord?.handoffBriefContent);
  const effectiveMode =
    previewMode === 'handoff' && hasHandoff ? 'handoff' : 'markdown';

  const handleSaveConfig = () => {
    try {
      parseScraperConfigJson(draftJson);
      setJsonError(null);
      onUpdateScraperConfigJson(draftJson);
      setJsonSavedNotice(true);
      window.setTimeout(() => setJsonSavedNotice(false), 1800);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleResetConfig = () => {
    setJsonError(null);
    onResetScraperConfigJson();
    setDraftJson(scraperConfigJson);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Room Database Saved Transcripts */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Saved Chat Transcripts &amp; Handoff Briefs (Room &amp; MediaStore Mirror)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Tap <strong className="font-semibold text-slate-900">Extract &amp; Transfer</strong> in the Preview to scrape <code className="font-mono text-xs text-slate-800">chat_transcript_[timestamp].md</code> and compress it into <code className="font-mono text-xs text-slate-800">handoff_brief_[timestamp].txt</code>.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {transcripts.length} saved
          </span>
        </div>

        {transcripts.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
            <p className="text-sm font-medium text-slate-700">
              No transcripts extracted yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Send a prompt in any AI tab on the Preview screen and tap Extract &amp; Transfer to save a Markdown file and compressed 5-section brief.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* List of Room rows */}
            <div className="flex flex-col gap-2 lg:col-span-5">
              {transcripts.map((item) => {
                const isSelected = activeRecord?.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-3 ${
                      isSelected
                        ? 'border-blue-300 bg-blue-50/50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      <p className="truncate font-mono text-xs font-semibold text-slate-900">
                        {item.handoffFileName ?? item.fileName}
                      </p>
                      <p className="mt-1 text-xs text-slate-600 tabular-nums">
                        {item.providerLabel} · Hop #{item.hopNumber} · {item.compressionMode ?? 'offline'} · {item.messageCount} msgs · {item.codeBlockCount} code
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        Chain: {item.chainId} · Raw: {item.fileName}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium text-slate-700">
                        Tier: {item.extractionTier === 'session_api' ? 'Session API' : 'Hydrated DOM'}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          item.handoffBriefContent
                            ? onDownloadHandoffBrief(item)
                            : onDownloadMarkdown(item)
                        }
                        aria-label={`Download ${item.handoffFileName ?? item.fileName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTranscript(item.id)}
                        aria-label={`Delete ${item.fileName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dual Preview: Handoff Brief (.txt) & Raw Transcript (.md) */}
            {activeRecord && (
              <div className="overflow-hidden rounded-xl border border-slate-200 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      disabled={!hasHandoff}
                      onClick={() => setPreviewMode('handoff')}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                        effectiveMode === 'handoff'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900 disabled:text-slate-300'
                      }`}
                    >
                      Handoff Brief (.txt)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('markdown')}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                        effectiveMode === 'markdown'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Raw Transcript (.md)
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onDownloadMarkdown(activeRecord)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>.md</span>
                    </button>
                    {activeRecord.handoffBriefContent && (
                      <button
                        type="button"
                        onClick={() => onDownloadHandoffBrief(activeRecord)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>.txt</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="border-b border-slate-200 bg-white px-4 py-2 font-mono text-[11px] text-slate-600">
                  <p className="truncate">
                    rawTranscriptPath: {activeRecord.rawTranscriptPath}
                  </p>
                  <p className="truncate">
                    handoffBriefPath: {activeRecord.handoffBriefPath ?? 'Not compressed'}
                  </p>
                </div>

                <pre
                  data-testid={
                    effectiveMode === 'handoff'
                      ? 'handoff-brief-preview'
                      : 'markdown-transcript-preview'
                  }
                  className={`max-h-[420px] overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 ${
                    effectiveMode === 'handoff' ? 'whitespace-pre-wrap break-words' : ''
                  }`}
                >
                  <code>
                    {effectiveMode === 'handoff'
                      ? activeRecord.handoffBriefContent ?? ''
                      : activeRecord.markdownContent}
                  </code>
                </pre>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Customizable scraper_profiles.json Editor */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Scraper Profiles Configuration (<code className="font-mono text-sm">scraper_profiles.json</code>)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Customize CSS/DOM selectors per provider without recompiling the Android binary.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetConfig}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Defaults</span>
            </button>
            <button
              type="button"
              onClick={handleSaveConfig}
              className="min-h-[40px] rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              {jsonSavedNotice ? 'Saved' : 'Apply Selectors'}
            </button>
          </div>
        </div>

        {jsonError && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-900">
            {jsonError}
          </p>
        )}

        <label htmlFor="scraper-profiles-editor" className="sr-only">
          Edit scraper_profiles.json
        </label>
        <textarea
          id="scraper-profiles-editor"
          value={draftJson}
          onChange={(e) => setDraftJson(e.target.value)}
          spellCheck={false}
          rows={14}
          className="mt-4 w-full rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none"
        />
      </section>
    </div>
  );
}
