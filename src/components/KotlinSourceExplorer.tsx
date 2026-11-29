import { Check, Copy, FileCode2 } from 'lucide-react';
import { useState } from 'react';
import {
  ANDROID_PROJECT_FILES,
  type AndroidProjectFile,
} from '../data/androidProjectFiles';

const GROUPS: AndroidProjectFile['group'][] = [
  'Kotlin UI',
  'WebView & Scraper',
  'Room & Export',
  'Gradle & Assets',
  'Tests',
];

export function KotlinSourceExplorer() {
  const [selectedPath, setSelectedPath] = useState<string>(
    ANDROID_PROJECT_FILES[0].path
  );
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const selectedFile =
    ANDROID_PROJECT_FILES.find((f) => f.path === selectedPath) ??
    ANDROID_PROJECT_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopiedPath(selectedFile.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white lg:grid-cols-12">
      {/* File Tree Sidebar */}
      <aside
        aria-label="Android project files"
        className="border-b border-slate-200 bg-slate-50 p-4 lg:col-span-4 lg:max-h-[760px] lg:overflow-y-auto lg:border-r lg:border-b-0 xl:col-span-3"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Android Project Files
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {ANDROID_PROJECT_FILES.length} files
          </span>
        </div>

        <div className="flex flex-col gap-4">
          {GROUPS.map((group) => {
            const files = ANDROID_PROJECT_FILES.filter((f) => f.group === group);
            return (
              <div key={group}>
                <p className="mb-1.5 px-2 text-xs font-semibold text-slate-500">
                  {group}
                </p>
                <div className="flex flex-col gap-0.5">
                  {files.map((file) => {
                    const active = file.path === selectedFile.path;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                        className={`flex min-h-[40px] items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          active
                            ? 'bg-white font-semibold text-blue-700 shadow-xs ring-1 ring-slate-200'
                            : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <FileCode2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? 'text-blue-600' : 'text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{file.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Code Viewer Pane */}
      <div className="flex min-w-0 flex-col lg:col-span-8 lg:h-[760px] xl:col-span-9">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <p className="truncate font-mono text-xs font-semibold text-slate-900">
              {selectedFile.path}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {selectedFile.summary}
            </p>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {copiedPath === selectedFile.path ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy File</span>
              </>
            )}
          </button>
        </div>

        <div className="min-h-0 max-h-[680px] flex-1 overflow-auto bg-slate-950 p-5 text-slate-100 lg:max-h-none">
          <pre className="font-mono text-xs leading-relaxed">
            <code>{selectedFile.content}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
