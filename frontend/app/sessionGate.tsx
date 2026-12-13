'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, LockKeyhole, Shield } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export type Unit = { id: string; name: string };
export type Account = { full_name: string; role: 'manager' | 'engineer'; unit_id: string | null };

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Shield size={20} /></span><span>Sovereign<span className="brand-period">.</span><small>AI WORKBENCH</small></span></div>;
}

export function SessionGate({ children }: {
  children: (account: Account, units: Unit[], signOut: () => void) => ReactNode;
}) {
  const [userId, setUserId] = useState<string | null>();
  const [workspace, setWorkspace] = useState<{ userId: string; account: Account; units: Unit[] }>();
  const [profileError, setProfileError] = useState<{ userId: string; message: string }>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !userId) return;
    const client = supabase;
    let active = true;
    async function load(id: string) {
      try {
        const [profile, units] = await Promise.all([
          client.from('user_profiles').select('full_name, role, unit_id').eq('id', id).maybeSingle(),
          client.from('units').select('id, name').order('name'),
        ]);
        if (profile.error || units.error) throw new Error('Could not load your workspace. Try again.');
        if (!profile.data) throw new Error('Ask your administrator to assign a Workbench profile.');
        if (active) setWorkspace({ userId: id, account: profile.data, units: units.data });
      } catch (cause) {
        if (active) setProfileError({ userId: id, message: cause instanceof Error ? cause.message : 'Could not load your workspace.' });
      }
    }
    void load(userId);
    return () => { active = false; };
  }, [userId, attempt]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || submitting) return;
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setError('');
    try {
      const result = await supabase.auth.signInWithPassword({
        email: String(form.get('email')).trim(),
        password: String(form.get('password')),
      });
      if (result.error) setError(result.error.message);
    } catch {
      setError('Could not reach the sign-in service. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function logout() {
    if (!supabase) return;
    setError('');
    try {
      const result = await supabase.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      setWorkspace(undefined);
      setProfileError(undefined);
    } catch {
      setError('Could not sign out. Try again.');
    }
  }

  if (userId && workspace?.userId === userId) {
    return <>{error && <p className="feedback error" role="alert">{error}</p>}{children(workspace.account, workspace.units, logout)}</>;
  }

  return (
    <main className="login-shell">
      <section className="login-story">
        <Brand />
        <div className="login-story-content">
          <p className="eyebrow hero-eyebrow"><span /> Smart India Hackathon 2026 · SIH26117</p>
          <h1>Operational<br /><em>intelligence.</em></h1><p>Search plant documents and generate cited reports with an on-premise AI agent.</p>
        </div>
        <span className="login-runtime">On-premise workspace</span>
      </section>
      <section className="login-form-wrap">
        <div className="login-form-card">
          <span className="task-icon tone-lime"><LockKeyhole size={21} /></span>
          <h2>Sign in<span>.</span></h2>
          <p>Use your Workbench account to access your unit.</p>
          {!supabase ? <p className="feedback error">Configure the frontend Supabase URL and public key to sign in.</p> :
            userId === null ? <form className="login-form" onSubmit={login}>
              <label className="field">Email<input name="email" type="email" autoComplete="username" required /></label>
              <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
              <button className="primary-button" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></button>
            </form> : userId && profileError?.userId === userId ? <>
              <p role="alert" className="feedback error">{profileError.message}</p>
              <div className="document-controls">
                <button type="button" className="quiet-button" onClick={logout}>Sign out</button>
                <button type="button" className="primary-button" onClick={() => { setProfileError(undefined); setAttempt((value) => value + 1); }}>Retry</button>
              </div>
            </> : <p role="status" className="muted-note">Loading your workspace…</p>}
          {error && <p role="alert" className="feedback error">{error}</p>}
        </div>
      </section>
    </main>
  );
}
