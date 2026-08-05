import { useEffect, useState } from 'react';
import { api, ApiError } from './lib/api';
import { Projects } from './Projects';
import { Auth } from './Auth';

interface Health {
  status: string;
  uptime: number;
}

interface DbHealth {
  status: string;
  database: string;
  latencyMs: number;
}

type Result<T> =
  { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; message: string };

function useEndpoint<T>(path: string): Result<T> {
  const [result, setResult] = useState<Result<T>>({ state: 'loading' });

  useEffect(() => {
    let cancelled = false;

    api<T>(path)
      .then((data) => {
        if (!cancelled) setResult({ state: 'ok', data });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof ApiError ? `${err.code}: ${err.message}` : String(err);
        setResult({ state: 'error', message });
      });

    return () => {
      cancelled = true;
    };
  }, [path]);

  return result;
}

function Row<T>({ label, result }: { label: string; result: Result<T> }) {
  return (
    <section>
      <h2>{label}</h2>
      {result.state === 'loading' && <p>loading…</p>}
      {result.state === 'error' && <p className="error">{result.message}</p>}
      {result.state === 'ok' && <pre>{JSON.stringify(result.data, null, 2)}</pre>}
    </section>
  );
}

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

export default function App() {
  const health = useEndpoint<Health>('/health');
  const dbHealth = useEndpoint<DbHealth>('/health/db');
  const [user, setUser] = useState<User | null>(null);

  return (
    <main>
      <h1>backend-practice</h1>
      <p className="lede">
        Deliberately ugly. This page exists to prove the API answers a real browser, not just curl.
      </p>
      <Row label="GET /health" result={health} />
      <Row label="GET /health/db" result={dbHealth} />
      <Auth user={user} onUser={setUser} />
      {user ? (
        <Projects />
      ) : (
        <section>
          <h2>Projects</h2>
          <p>sign in to load projects</p>
        </section>
      )}
    </main>
  );
}
