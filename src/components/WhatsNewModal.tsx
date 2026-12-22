import { useState } from 'react';
import { Palette, Sparkle, X } from '@phosphor-icons/react';
import { CHANGELOG_RELEASES } from '../data/changelog';
import { APP_VERSION } from '../state/updater';
import { useUiPrefsStore } from '../state/uiPrefs';

export const LAST_SEEN_VERSION_KEY = 'crate.last_seen_version';

export function markChangelogSeen(version = APP_VERSION) {
  try {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

export function WhatsNewModal() {
  const whatsNewOpen = useUiPrefsStore((s) => s.whatsNewOpen);
  const closeWhatsNew = useUiPrefsStore((s) => s.closeWhatsNew);
  const openSettings = useUiPrefsStore((s) => s.openSettings);
  const [selectedVer, setSelectedVer] = useState(CHANGELOG_RELEASES[0]?.version ?? APP_VERSION);

  if (!whatsNewOpen) return null;

  const activeRelease =
    CHANGELOG_RELEASES.find((r) => r.version === selectedVer) ?? CHANGELOG_RELEASES[0];

  const handleClose = () => {
    markChangelogSeen(APP_VERSION);
    closeWhatsNew();
  };

  const categoryColor = (cat: string) => {
    switch (cat) {
      case 'Design':
        return 'border-brass/35 bg-brass/12 text-brass';
      case 'Speed & Engine':
        return 'border-sage/35 bg-sage/12 text-sage';
      case 'Fixes':
        return 'border-amber/35 bg-amber/12 text-amber';
      default:
        return 'border-accent/35 bg-accent/12 text-accent';
    }
  };

  return (
    <div
      className="crate-backdrop-in fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/70 p-4 sm:p-6 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="crate-modal-in flex max-h-full w-full max-w-2xl min-h-0 flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-rail shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12px] font-medium text-accent">
              <Sparkle size={14} weight="regular" />
              <span>Release Notes</span>
              <span className="font-mono-spec text-muted">v{APP_VERSION}</span>
            </div>
            <h2 className="mt-0.5 text-[18px] font-semibold text-ink">
              What&apos;s New in Crate
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="crate-press rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
            aria-label="Close"
          >
            <X size={16} weight="regular" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-hairline bg-canvas/50 px-5 py-2.5">
          {CHANGELOG_RELEASES.map((rel) => {
            const active = rel.version === activeRelease.version;
            return (
              <button
                key={rel.version}
                type="button"
                onClick={() => setSelectedVer(rel.version)}
                className={`crate-press rounded-lg px-3 py-1 font-mono-spec text-[12px] transition-colors ${
                  active
                    ? 'bg-accent font-medium text-accent-ink'
                    : 'border border-hairline bg-desk text-ink-2 hover:text-ink'
                }`}
              >
                v{rel.version}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <div className="rounded-xl border border-hairline bg-desk/60 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-ink">{activeRelease.headline}</h3>
              <span className="font-mono-spec text-[11.5px] text-muted">{activeRelease.date}</span>
            </div>
            <p className="mt-1.5 text-[13.5px] text-ink-2">{activeRelease.summary}</p>
          </div>

          <div className="space-y-4">
            {activeRelease.sections.map((sec) => (
              <div key={sec.category} className="space-y-2">
                <span
                  className={`inline-flex rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${categoryColor(sec.category)}`}
                >
                  {sec.category}
                </span>
                <ul className="space-y-1.5 pl-1">
                  {sec.items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-[13.5px] text-ink">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline px-5 py-3.5">
          {activeRelease.version === '1.3.0' ? (
            <button
              type="button"
              onClick={() => {
                markChangelogSeen(APP_VERSION);
                closeWhatsNew();
                openSettings('appearance');
              }}
              className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-3.5 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
            >
              <Palette size={15} weight="regular" className="text-brass" />
              Try New Themes &amp; Fonts
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={handleClose}
            className="crate-press inline-flex h-[34px] items-center rounded-[6px] bg-accent px-4 text-[13px] font-medium text-accent-ink hover:bg-accent/90"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
