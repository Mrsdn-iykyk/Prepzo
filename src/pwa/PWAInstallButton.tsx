import { Download, RefreshCw, Share, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from './usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, needRefresh, install, applyUpdate, dismissUpdate } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (needRefresh) {
    return (
      <div className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/40 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm">
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Update ready</span>
        <button
          type="button"
          onClick={applyUpdate}
          className="rounded-lg bg-white/20 px-2 py-0.5 hover:bg-white/30"
        >
          Reload
        </button>
        <button type="button" onClick={dismissUpdate} aria-label="Dismiss update">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (isInstalled) {
    if (compact) return null;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
        <Smartphone className="h-3.5 w-3.5" />
        Installed on device
      </span>
    );
  }

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            void install();
          } else {
            setShowGuide((prev) => !prev);
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/90 dark:bg-indigo-950/40 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition"
        title="Install PREPZO as a mobile app (PWA)"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{compact ? 'Install App' : isIOS ? 'Add to Home' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div className="absolute right-0 top-full mt-2 z-50 w-72 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-xl text-left">
          <div className="flex items-start justify-between gap-2 mb-2">
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              {isIOS ? 'Install on iPhone / iPad' : 'Install as Mobile App (PWA)'}
            </p>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label="Close install instructions"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {isIOS ? (
            <ol className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-center gap-1.5">
                1. Tap <Share className="h-3.5 w-3.5 text-indigo-500 inline" /> Share in Safari.
              </li>
              <li>2. Scroll down and tap &ldquo;Add to Home Screen&rdquo;.</li>
              <li>3. Open PREPZO from your home screen with Google Cloud sync.</li>
            </ol>
          ) : (
            <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Open Chrome / Edge menu (three dots) and tap <strong>Install app</strong> or{' '}
                <strong>Add to Home screen</strong>.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Sign in with Google to keep your study data safely backed up to Google Cloud even if
                you uninstall or switch phones.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
