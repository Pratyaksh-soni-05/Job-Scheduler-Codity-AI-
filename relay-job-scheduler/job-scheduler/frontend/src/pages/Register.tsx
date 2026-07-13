import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { AuthShell } from '../components/AuthShell';
import { Field } from './Login';

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [organizationName, setOrg] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await register(organizationName, name, email, password);
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Create your control room" subtitle="One organization, every queue in view.">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Organization" type="text" value={organizationName} onChange={setOrg} autoFocus />
        <Field label="Your name" type="text" value={name} onChange={setName} />
        <Field label="Email" type="email" value={email} onChange={setEmail} />
        <Field label="Password" type="password" value={password} onChange={setPassword} />
        {error && <p className="text-danger text-sm font-data">{error}</p>}
        <button disabled={busy} className="w-full rounded-md bg-signal text-ink font-semibold py-2.5 hover:brightness-110 transition disabled:opacity-50">
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
      <p className="text-sm text-graphite mt-6">
        Already have an account? <Link to="/login" className="text-signal hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}
