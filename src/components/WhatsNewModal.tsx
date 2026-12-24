import { useState } from 'react';
import { CHANGELOG_RELEASES } from '../data/changelog';
import { APP_VERSION } from '../state/updater';
import { useUiPrefsStore } from '../state/uiPrefs';
import { Badge, Button, Card, Modal, type BadgeTone } from '../ui';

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

  const activeRelease =
    CHANGELOG_RELEASES.find((r) => r.version === selectedVer) ?? CHANGELOG_RELEASES[0];

  const handleClose = () => {
    markChangelogSeen(APP_VERSION);
    closeWhatsNew();
  };

  const categoryTone = (cat: string): BadgeTone => {
    switch (cat) {
      case 'Design':
        return 'hires';
      case 'Speed & Engine':
        return 'ok';
      case 'Fixes':
        return 'warn';
      default:
        return 'accent';
    }
  };

  return (
    <Modal
      open={whatsNewOpen}
      onClose={handleClose}
      title="What's New in Crate"
      subtitle={`Release Notes · v${APP_VERSION}`}
      maxWidth="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {activeRelease?.version === '1.3.0' ? (
            <Button
              size="md"
              variant="secondary"
              icon="palette"
              onClick={() => {
                markChangelogSeen(APP_VERSION);
                closeWhatsNew();
                openSettings('appearance');
              }}
            >
              Try Themes &amp; Appearance
            </Button>
          ) : (
            <span />
          )}
          <Button size="md" variant="primary" onClick={handleClose}>
            Got it
          </Button>
        </div>
      }
    >
      {activeRelease && (
        <div className="space-y-5">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {CHANGELOG_RELEASES.map((rel) => {
              const active = rel.version === activeRelease.version;
              return (
                <Button
                  key={rel.version}
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={() => setSelectedVer(rel.version)}
                >
                  v{rel.version}
                </Button>
              );
            })}
          </div>

          <Card radius="lg" padding="md" surface="surface-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">{activeRelease.headline}</h3>
              <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
                {activeRelease.date}
              </span>
            </div>
            <p className="pd-body-sm mt-1.5 text-[var(--pd-ink-2)]">{activeRelease.summary}</p>
          </Card>

          <div className="space-y-4">
            {activeRelease.sections.map((sec) => (
              <div key={sec.category} className="space-y-2">
                <Badge tone={categoryTone(sec.category)}>{sec.category}</Badge>
                <ul className="space-y-1.5 pl-1">
                  {sec.items.map((item, idx) => (
                    <li
                      key={idx}
                      className="pd-body-sm flex items-start gap-2.5 text-[var(--pd-ink-1)]"
                    >
                      <span
                        style={{ backgroundColor: 'var(--pd-accent)' }}
                        className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full opacity-80"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
