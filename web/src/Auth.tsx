import { useEffect, useState } from 'react';
import { api, ApiError, refreshSession, setAccessToken } from './lib/api';

/**
 * The login panel — and the only part of this UI that is genuinely load-bearing.
 *
 * curl can prove `/auth/login` returns a token. Only a browser can show that the refresh cookie is
 * `httpOnly` (open the console and try `document.cookie` — the refresh token is not there), that
 * `SameSite=Strict` behaves, and that a page reload recovers the session from a cookie the
 * JavaScript never sees.
 */

interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

export function Auth({ user, onUser }: { user: User | null; onUser: (user: User | null) => void }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    // On boot the access token is gone (it only ever lived in memory), but the refresh cookie may
    // still be there. This is the "stay logged in across a reload" path, and it costs one request.
    void refreshSession()
      .then(async (ok) => {
        if (ok) onUser(await api<User>('/api/v1/auth/me'));
      })
      .finally(() => setBooting(false));
  }, [onUser]);

  async function submit(event: React.FormEvent, path: 'login' | 'register') {
    event.preventDefault();
    setError(null);

    try {
      const res = await api<{ user: User; accessToken: string }>(`/api/v1/auth/${path}`, {
        method: 'POST',
        body: JSON.stringify(
          path === 'register' ? { ...form, name: form.email.split('@')[0] } : form,
        ),
      });
      setAccessToken(res.accessToken);
      onUser(res.user);
      setForm({ email: '', password: '' });
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    }
  }

  async function logout() {
    await api('/api/v1/auth/logout', { method: 'POST' });
    setAccessToken(null);
    onUser(null);
  }

  if (booting) return <section>checking session…</section>;

  if (user) {
    return (
      <section>
        <h2>Signed in</h2>
        <p>
          {user.email} ({user.role}) <button onClick={logout}>log out</button>
        </p>
        <p>
          <small>
            The access token is in a module variable, not localStorage. The refresh token is an
            httpOnly cookie — try reading <code>document.cookie</code> in the console.
          </small>
        </p>
      </section>
    );
  }

  return (
    <section>
      <h2>Sign in</h2>
      <form onSubmit={(e) => submit(e, 'login')}>
        <label>
          email
          <input
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            autoComplete="username"
          />
        </label>
        <label>
          password
          <input
            type="password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            autoComplete="current-password"
          />
        </label>
        <button type="submit">log in</button>
        <button type="button" onClick={(e) => submit(e, 'register')}>
          register
        </button>
        {error && <p className="error">{error}</p>}
      </form>
      <p>
        <small>Seeded account: ada@example.com / dev-password-123</small>
      </p>
    </section>
  );
}
