import { Download } from 'lucide-react';

export type StudioView = 'preview' | 'transcripts' | 'config' | 'source';

interface TopStudioBarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  onDownloadProject: () => void;
}

const NAV_ITEMS: { id: StudioView; label: string }[] = [
  { id: 'preview', label: 'Preview' },
  { id: 'transcripts', label: 'Transcripts' },
  { id: 'config', label: 'WebView Config' },
  { id: 'source', label: 'Kotlin Source' },
];

export function TopStudioBar({
  activeView,
  onSelectView,
  onDownloadProject,
}: TopStudioBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 sm:flex-nowrap sm:gap-8 sm:px-6 sm:py-3">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectView('preview');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Multi-AI Browser
        </a>

        <nav
          aria-label="Workspace sections"
          className="order-3 flex w-full items-center justify-between gap-2 border-t border-slate-100 pt-1 sm:order-2 sm:w-auto sm:justify-center sm:gap-7 sm:border-t-0 sm:pt-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[44px] border-b-2 px-1 text-xs font-medium whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:text-sm ${
                  isActive
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onDownloadProject}
          className="order-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:order-3 sm:px-4"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Download Project</span>
          <span className="sm:hidden">Export ZIP</span>
        </button>
      </div>
    </header>
  );
}
