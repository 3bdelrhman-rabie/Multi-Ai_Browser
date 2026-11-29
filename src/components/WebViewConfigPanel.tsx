import { CheckCircle2, XCircle } from 'lucide-react';
import {
  type BrowserState,
  DEFAULT_ANDROID_WEBVIEW_UA,
  type WebViewConfig,
  evaluateOAuthCompatibility,
  getCurrentTabUrl,
} from '../utils/browserEngine';

interface WebViewConfigPanelProps {
  state: BrowserState;
  onUpdateConfig: (patch: Partial<WebViewConfig>) => void;
  compact?: boolean;
}

interface ConfigToggleRow {
  key: keyof WebViewConfig;
  title: string;
  apiSymbol: string;
  description: string;
}

const CONFIG_ROWS: ConfigToggleRow[] = [
  {
    key: 'javaScriptEnabled',
    title: 'JavaScript Execution',
    apiSymbol: 'settings.javaScriptEnabled = true',
    description: 'Required for ChatGPT, Claude, Gemini, and DeepSeek web applications.',
  },
  {
    key: 'domStorageEnabled',
    title: 'DOM Storage API',
    apiSymbol: 'settings.domStorageEnabled = true',
    description: 'Enables localStorage and sessionStorage for chat state and OAuth tokens.',
  },
  {
    key: 'acceptThirdPartyCookies',
    title: 'Third-Party Cookies',
    apiSymbol: 'CookieManager.setAcceptThirdPartyCookies(webView, true)',
    description: 'Allows cross-origin OAuth redirects between accounts.google.com and AI hosts.',
  },
  {
    key: 'stripWvFlag',
    title: 'Chrome Mobile User-Agent (Strip "; wv")',
    apiSymbol: 'UserAgentSanitizer.toChromeMobileUserAgent(rawUa)',
    description: 'Removes the Android WebView wv flag so Google OAuth avoids 403 disallowed_useragent.',
  },
  {
    key: 'darkModeForWebsites',
    title: 'Dark Mode for Websites',
    apiSymbol: 'AppCompatDelegate.setDefaultNightMode + setAlgorithmicDarkeningAllowed',
    description: 'Sets app night mode (Android 13+), WebView algorithmic darkening, #121212 surface, and data-theme/data-mode dark scripts.',
  },
];

export function WebViewConfigPanel({
  state,
  onUpdateConfig,
  compact = false,
}: WebViewConfigPanelProps) {
  const activeTab = state.tabs[state.activeTabId];
  const diagnostic = evaluateOAuthCompatibility(
    state.config,
    DEFAULT_ANDROID_WEBVIEW_UA,
    activeTab?.isDesktopMode ?? false
  );

  return (
    <div className="flex flex-col gap-6">
      {/* OAuth & WebView Readiness Summary */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              WebView Policy &amp; Google OAuth Readiness
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Live diagnostics mirroring <code className="font-mono text-xs text-slate-800">WebViewPool.kt</code>, <code className="font-mono text-xs text-slate-800">SessionIsolationManager.kt</code>, and <code className="font-mono text-xs text-slate-800">UserAgentSanitizer.kt</code>.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold">
            {diagnostic.canPassGoogleOAuth ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>OAuth Ready</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-red-700">
                <XCircle className="h-4 w-4" aria-hidden="true" />
                <span>OAuth Blocked</span>
              </span>
            )}
          </div>
        </div>

        {diagnostic.blockingReason && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900">
            {diagnostic.blockingReason}
          </div>
        )}

        <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
          {CONFIG_ROWS.map((row) => {
            const checked = state.config[row.key];
            return (
              <div
                key={row.key}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <div className="min-w-0">
                  <label
                    htmlFor={`toggle-${row.key}`}
                    className="block cursor-pointer text-sm font-semibold text-slate-900"
                  >
                    {row.title}
                  </label>
                  <p className="mt-0.5 truncate font-mono text-xs text-slate-500">
                    {row.apiSymbol}
                  </p>
                  {!compact && (
                    <p className="mt-1 text-xs text-slate-600">{row.description}</p>
                  )}
                </div>

                <button
                  id={`toggle-${row.key}`}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  aria-label={`Toggle ${row.title}`}
                  onClick={() => onUpdateConfig({ [row.key]: !checked })}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    checked ? 'bg-blue-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                      checked ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
            <span>
              Active Slot UA ({activeTab?.customLabel ?? 'Tab'})
            </span>
            <span className={diagnostic.hasWvFlag ? 'text-red-700' : 'text-emerald-700'}>
              {diagnostic.hasWvFlag
                ? 'Contains "; wv" token'
                : activeTab?.isDesktopMode
                  ? 'Desktop Chrome UA'
                  : 'Clean Chrome Mobile UA'}
            </span>
          </div>
          <p
            data-testid="effective-user-agent"
            className="mt-1.5 break-all font-mono text-xs leading-relaxed text-slate-800"
          >
            {diagnostic.effectiveUserAgent}
          </p>
        </div>
      </section>

      {/* Per-Slot Persistent WebView Instance Table (LRU Cap = 2) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900">
            LRU WebView Pool &amp; Topic State
          </h2>
          <span
            data-testid="pool-ram-summary"
            className="font-mono text-xs tabular-nums text-slate-600"
          >
            In RAM {state.lruActiveTabIds.length}/2 · Evicted {state.evictedCount} · {state.topics.length} Topic{state.topics.length === 1 ? '' : 's'}
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Capped at 2 active <code className="font-mono text-xs text-slate-800">WebView</code> instances in memory to save mobile RAM &amp; battery. Evicted slots persist their URL and <code className="font-mono text-xs text-slate-800">SessionIsolationManager</code> cookie jar and reload seamlessly on return.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Account Slot</th>
                <th className="py-2 pr-3 font-medium">Cookie Jar / Auth</th>
                <th className="py-2 pr-3 font-medium">Current URL</th>
                <th className="py-2 pr-3 font-medium">UA / Hop</th>
                <th className="py-2 text-right font-medium">Mounts / Reloads</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.tabOrder.map((tabId) => {
                const tab = state.tabs[tabId];
                if (!tab) return null;
                const isActive = state.activeTabId === tabId;
                const poolStatus = isActive
                  ? 'Visible · In RAM'
                  : tab.isInitialized
                    ? tab.isPaused
                      ? 'Paused · In RAM'
                      : 'Retained · In RAM'
                    : tab.mountCount > 0
                      ? 'Evicted · RAM freed'
                      : 'Lazy';
                return (
                  <tr
                    key={tabId}
                    data-testid={`pool-row-${tabId}`}
                    data-pool-status={tab.isInitialized ? 'in_ram' : tab.mountCount > 0 ? 'evicted' : 'lazy'}
                    data-paused={tab.isPaused ? 'true' : 'false'}
                    className={isActive ? 'bg-blue-50/50' : undefined}
                  >
                    <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                      {tab.customLabel}
                      <span
                        className={`block font-mono text-[10px] font-normal ${
                          tab.isInitialized
                            ? 'text-emerald-700'
                            : tab.mountCount > 0
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {poolStatus}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                      <span className="block truncate max-w-[140px]">
                        {tab.signedInAccount ?? 'Signed out'}
                      </span>
                      <span className="block truncate max-w-[140px] text-[10px] text-slate-500">
                        {tab.cookiePartitionKey}
                      </span>
                    </td>
                    <td className="max-w-[150px] truncate py-2.5 pr-3 font-mono text-slate-600">
                      {getCurrentTabUrl(tab)}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700 whitespace-nowrap font-mono text-[11px]">
                      {tab.isDesktopMode ? 'Desktop' : 'Mobile'}
                      {tab.nextHopNumber > 1 ? ` · Hop #${tab.nextHopNumber}` : ''}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {tab.mountCount} / {tab.reloadCount}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
