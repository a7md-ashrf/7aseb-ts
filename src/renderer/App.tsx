import { useEffect, useState } from 'react';
import type { SystemPingResult } from '@shared/ipc';
import { invoke } from './api';

/**
 * Phase 0 scaffold screen: proves preload IPC, the main process, node:sqlite,
 * and the stylesheet pipeline all work. Replaced by the real router/shell.
 */
export function App() {
  const [ping, setPing] = useState<SystemPingResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<SystemPingResult>('system', 'ping')
      .then((result) => {
        if (!cancelled) {
          setPing(result);
        }
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="app-root" dir="rtl" lang="ar" data-testid="app-shell">
      <main className="centered-page">
        <section className="empty-state card">
          <h2>حاسب</h2>
          <p className="muted">7aseb — TypeScript + Electron</p>
          {ping ? (
            <div data-testid="ping-result">
              <p>الإصدار: {ping.appVersion}</p>
              <p>Electron: {ping.electron ?? 'unknown'}</p>
              <p>Node: {ping.node}</p>
              <p>SQLite: {ping.sqliteVersion}</p>
            </div>
          ) : error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : (
            <p className="muted">جارٍ التحميل...</p>
          )}
        </section>
      </main>
    </div>
  );
}
