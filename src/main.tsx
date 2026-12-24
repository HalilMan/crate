import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import App from './App';
import './index.css';
import { applyInitialUiPrefs } from './state/uiPrefs';

applyInitialUiPrefs();

const DevDesignSystemSandbox = import.meta.env.DEV
  ? lazy(() => import('./dev/DesignSystemSandbox'))
  : null;

function isDesignSystemHash(): boolean {
  const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return hash === 'design-system';
}

function RootEntry() {
  const [showSandbox, setShowSandbox] = useState<boolean>(
    () => Boolean(DevDesignSystemSandbox) && isDesignSystemHash(),
  );

  useEffect(() => {
    if (!DevDesignSystemSandbox) return;
    const onHashChange = () => setShowSandbox(isDesignSystemHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (DevDesignSystemSandbox && showSandbox) {
    return (
      <Suspense fallback={null}>
        <DevDesignSystemSandbox />
      </Suspense>
    );
  }

  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootEntry />
  </StrictMode>,
);
