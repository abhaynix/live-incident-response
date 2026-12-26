import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

type ApiStatus = 'checking' | 'ok' | 'unreachable';

function App() {
  const [status, setStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal }).then(
      (res) => setStatus(res.ok ? 'ok' : 'unreachable'),
      (err: unknown) => {
        if (controller.signal.aborted) return;
        console.error('health check failed', err);
        setStatus('unreachable');
      },
    );
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Live Incident Response</h1>
      <p role="status">API: {status}</p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
