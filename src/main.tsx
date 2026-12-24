import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/pd1.css';
import './index.css';
import App from './App';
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
