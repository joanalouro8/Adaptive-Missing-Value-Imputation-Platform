import { useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, checkAdminToken, clearAdminToken, saveAdminToken } from '../api/client';

interface Props {
  unlocked: boolean;
  onChange: (unlocked: boolean) => void;
}

export function AdminLogin({ unlocked, onChange }: Props) {
  const [token, setToken] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) return;
    setChecking(true);
    setError(null);
    try {
      await checkAdminToken(trimmed); // throws 401 if wrong, so a typo is caught now, not at upload time
      saveAdminToken(trimmed);
      setToken('');
      onChange(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Wrong token' : 'Could not check the token');
    } finally {
      setChecking(false);
    }
  }

  if (unlocked) {
    return (
      <div className="admin">
        <span className="badge completed">admin</span>
        <button
          type="button"
          className="link"
          onClick={() => {
            clearAdminToken();
            onChange(false);
          }}
        >
          Lock
        </button>
      </div>
    );
  }

  return (
    <form className="admin" onSubmit={handleSubmit}>
      <input
        type="password"
        placeholder="Admin token"
        autoComplete="current-password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      <button type="submit" disabled={checking || !token.trim()}>
        {checking ? 'Checking…' : 'Unlock'}
      </button>
      {error && <span className="error small">{error}</span>}
    </form>
  );
}
