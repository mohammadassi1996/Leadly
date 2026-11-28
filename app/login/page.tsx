'use client';
import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/browser';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email, password });
    if (error) {
      setError(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message);
      setBusy(false);
      return;
    }
    window.location.href = '/';
  }

  return (
    <div className="login-wrap">
      <form className="login" onSubmit={onSubmit}>
        <div className="login-brand">
          <span className="login-mark" aria-hidden="true">L</span>
          <span className="login-word">Leadly</span>
        </div>
        <div>
          <h1>Welcome back</h1>
          <p className="sub">Sign in to see your leads.</p>
        </div>
        <label className="stack">Email
          <input className="field" type="email" autoComplete="email" placeholder="you@company.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="stack">Password
          <input className="field" type="password" autoComplete="current-password" placeholder="••••••••" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="err" role="alert">{error}</div>}
        <button className="btn primary dark login-btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
