import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';
import type { PublicUser } from '../types/media';

interface AuthGatePanelProps {
  hasAdmin: boolean;
  allowSelfRegistration: boolean;
  serverName: string;
  onAuthenticated: (user: PublicUser, token: string) => void;
}

export function AuthGatePanel({
  hasAdmin,
  allowSelfRegistration,
  serverName,
  onAuthenticated,
}: AuthGatePanelProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'claim'>(
    !hasAdmin ? 'claim' : allowSelfRegistration ? 'register' : 'login'
  );
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const endpoint =
        mode === 'claim'
          ? '/api/auth/claim-admin'
          : mode === 'register'
            ? '/api/users/register'
            : '/api/auth/login';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          displayName: displayName || username,
          password,
        }),
      });
      const data = (await res.json()) as {
        user?: PublicUser;
        token?: string;
        error?: string;
      };

      if (!res.ok || !data.user || !data.token) {
        setError(data.error || 'Authentification refusée.');
        return;
      }
      onAuthenticated(data.user, data.token);
    } catch {
      setError('Impossible de joindre le serveur.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto my-8 bg-[#12161F] border border-white/10 rounded-xl p-6 md:p-8 space-y-6">
      <div className="space-y-2 text-center">
        <div className="w-11 h-11 rounded-xl bg-[#181D29] border border-white/10 flex items-center justify-center mx-auto text-[#E5A93C]">
          {mode === 'register' ? <UserPlus className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[#F4F5F7]">
          {mode === 'claim'
            ? 'Créer votre compte Hôte'
            : mode === 'register'
              ? 'Créer un compte spectateur'
              : `Connexion à ${serverName}`}
        </h1>
        <p className="text-xs text-[#9AA3B2] leading-relaxed">
          {mode === 'claim'
            ? 'Définissez le compte administrateur principal pour gérer vos dossiers Windows et ouvrir l’accès à vos invités.'
            : mode === 'register'
              ? 'Choisissez un identifiant et un mot de passe pour accéder immédiatement aux médias partagés.'
              : 'Connectez-vous avec votre identifiant et mot de passe pour lancer le streaming.'}
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0D12] border border-white/[0.06]">
        {!hasAdmin && (
          <button
            type="button"
            onClick={() => {
              setMode('claim');
              setError('');
            }}
            className={`flex-1 py-2 rounded-md text-xs font-medium cursor-pointer ${
              mode === 'claim'
                ? 'bg-[#E5A93C] text-[#0B0D12] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            Hôte Admin
          </button>
        )}
        {allowSelfRegistration && (
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
            }}
            className={`flex-1 py-2 rounded-md text-xs font-medium cursor-pointer ${
              mode === 'register'
                ? 'bg-[#E5A93C] text-[#0B0D12] font-semibold'
                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            Créer un compte
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError('');
          }}
          className={`flex-1 py-2 rounded-md text-xs font-medium cursor-pointer ${
            mode === 'login'
              ? 'bg-[#E5A93C] text-[#0B0D12] font-semibold'
              : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
          }`}
        >
          Se connecter
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="auth-username" className="block text-xs font-medium text-[#9AA3B2]">
            Identifiant
          </label>
          <input
            id="auth-username"
            type="text"
            required
            minLength={3}
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="ex. julien.martin"
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D12] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#E5A93C]"
          />
        </div>

        {(mode === 'register' || mode === 'claim') && (
          <div className="space-y-1.5">
            <label htmlFor="auth-display" className="block text-xs font-medium text-[#9AA3B2]">
              Nom affiché
            </label>
            <input
              id="auth-display"
              type="text"
              maxLength={48}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="ex. Julien"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D12] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="auth-password" className="block text-xs font-medium text-[#9AA3B2]">
            Mot de passe (minimum 6 caractères)
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D12] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#E5A93C]"
          />
        </div>

        {error && <p className="text-xs text-[#EF4444]">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-2.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-sm font-semibold hover:bg-[#F0B952] transition-colors cursor-pointer disabled:opacity-50"
        >
          {busy
            ? 'Validation...'
            : mode === 'claim'
              ? 'Activer mon serveur hôte'
              : mode === 'register'
                ? 'Créer mon compte et accéder aux médias'
                : 'Se connecter'}
        </button>
      </form>

      <p className="text-xs text-[#9AA3B2] flex items-center justify-center gap-1.5 pt-1">
        <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
        <span>Mots de passe hachés localement (scrypt) · Aucune donnée envoyée vers le cloud</span>
      </p>
    </div>
  );
}
