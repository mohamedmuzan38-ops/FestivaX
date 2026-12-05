import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  User,
  UserPlus,
  Building2,
  KeyRound,
  Calendar,
  Ticket,
  QrCode,
  LogIn,
  ArrowRight,
  Crown,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import PhoneInput from '../components/PhoneInput.jsx';

const DEMO_ACCOUNTS = [
  { label: 'Participant', email: 'participant@evt.local', pass: 'Part123!' },
  { label: 'Organisateur', email: 'orga@evt.local', pass: 'Orga123!' },
  { label: 'Scanner', email: 'scanner@evt.local', pass: 'Scan123!' },
  { label: 'Admin', email: 'admin@evt.local', pass: 'Admin123!' },
];

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.1 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z" />
      <path fill="#34A853" d="M3.3 7.5l3.2 2.3C7.4 7.8 9.5 6.3 12 6.3c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.1 14.6 2.2 12 2.2 8.2 2.2 4.9 4.4 3.3 7.5z" />
      <path fill="#FBBC05" d="M12 21.8c2.6 0 4.8-.9 6.4-2.4l-3-2.4c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5c1.6 3.2 4.9 5.4 8.8 5.4z" />
      <path fill="#4285F4" d="M21.4 12.2c0-.7-.1-1.3-.2-2H12v3.9h5.4c-.3 1.4-1.1 2.4-2.2 3.1l3 2.4c1.8-1.7 3.2-4.2 3.2-7.4z" />
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#1877F2" />
      <path
        fill="#ffffff"
        d="M13.3 19v-6.4h2.1l.3-2.5h-2.4V8.5c0-.7.2-1.2 1.2-1.2h1.3V5.1c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.2-3.2 3.3v1.8H8.6v2.5h2.1V19h2.6z"
      />
    </svg>
  );
}

function MiniQrSvg() {
  return (
    <svg width="46" height="46" viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" fill="#ffffff" />
      <path
        fill="#1e1b4b"
        d="M2,2 h12 v12 h-12 z M5,5 v6 h6 v-6 z M7,7 h2 v2 h-2 z
           M26,2 h12 v12 h-12 z M29,5 v6 h6 v-6 z M31,7 h2 v2 h-2 z
           M2,26 h12 v12 h-12 z M5,29 v6 h6 v-6 z M7,31 h2 v2 h-2 z
           M17,3 h3 v3 h-3 z M21,3 h2 v5 h-2 z M17,9 h3 v3 h-3 z
           M3,17 h4 v3 h-4 z M9,17 h5 v2 h-5 z M16,15 h4 v4 h-4 z
           M22,16 h3 v3 h-3 z M27,16 h4 v3 h-4 z M33,17 h4 v4 h-4 z
           M16,22 h3 v5 h-3 z M21,21 h5 v3 h-5 z M28,22 h4 v4 h-4 z
           M17,29 h4 v4 h-4 z M23,28 h3 v4 h-3 z M29,29 h4 v3 h-4 z
           M22,34 h5 v4 h-5 z M30,34 h7 v4 h-7 z M35,27 h3 v5 h-3 z"
      />
    </svg>
  );
}

export default function AuthPage() {
  const { user, login, register, logout, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showDemoPicker, setShowDemoPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'participant',
    organizationName: '',
    consentGdpr: true,
  });
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profilePhone, setProfilePhone] = useState(user?.phone || '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function switchMode(next) {
    setError('');
    setMessage('');
    setMode(next);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const logged = await login(form.email, form.password);
      if (logged.role === 'organizer') navigate('/organizer');
      else if (logged.role === 'scanner') navigate('/scanner');
      else if (logged.role === 'admin') navigate('/admin');
      else navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await register(form);
      if (res.user.role === 'organizer') navigate('/organizer');
      else navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgot(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: form.email },
      });
      setMessage(
        res.resetTokenHint
          ? `${res.message} (Code démo : ${res.resetTokenHint})`
          : res.message
      );
      if (res.resetTokenHint) setResetToken(res.resetTokenHint);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleReset(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token: resetToken, newPassword },
      });
      setMessage(res.message);
      setMode('login');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpdateProfile(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/auth/me', {
        method: 'PATCH',
        body: { name: profileName, phone: profilePhone },
      });
      await refreshUser();
      setMessage('Profil mis à jour.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleGdprExport() {
    const data = await apiRequest('/api/auth/gdpr-export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mes-donnees-festivax.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGdprDelete() {
    if (!window.confirm('Supprimer et anonymiser définitivement votre compte ?')) return;
    await apiRequest('/api/auth/gdpr-delete', { method: 'DELETE' });
    logout();
    navigate('/');
  }

  if (user) {
    return (
      <div className="card" style={{ maxWidth: 560, margin: '1rem auto' }}>
        <h1 style={{ marginTop: 0 }}>Mon compte ({user.role})</h1>
        {error && <div className="alert alert-error">{error}</div>}
        {message && <div className="alert alert-success">{message}</div>}
        <form onSubmit={handleUpdateProfile}>
          <div className="field">
            <label className="label">Nom complet</label>
            <input className="input" value={profileName || user.name} onChange={(e) => setProfileName(e.target.value)} />
          </div>
          <div className="field">
            <label className="label">E-mail</label>
            <input className="input" disabled value={user.email} />
          </div>
          <div className="field">
            <label className="label">Téléphone</label>
            <PhoneInput value={profilePhone} onChange={setProfilePhone} />
          </div>
          <button type="submit" className="btn btn-primary">Enregistrer</button>
        </form>

        <hr style={{ margin: '1.25rem 0', borderColor: 'var(--border)' }} />
        <h3 style={{ marginTop: 0 }}>Confidentialité &amp; RGPD</h3>
        <div className="row responsive-stack-xs">
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleGdprExport}>
            Exporter mes données (JSON)
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={handleGdprDelete}>
            Supprimer mon compte
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fx-auth-stage">
      <span className="fx-auth-dots fx-auth-dots--tl" aria-hidden="true" />
      <span className="fx-auth-dots fx-auth-dots--br" aria-hidden="true" />

      <div className="fx-auth-card">
        {/* Left Royal-Violet Brand Panel */}
        <aside className="fx-auth-left">
          <div className="fx-auth-left-top">
            <div className="fx-auth-logo">
              <img src="/logo-festivax.png" alt="FestivaX" />
            </div>

            <h1 className="fx-auth-welcome">
              Bienvenue sur
              <span className="fx-auth-welcome-brand">FestivaX !</span>
            </h1>

            <p className="fx-auth-lead">
              Votre plateforme de gestion d’événements, d’inscriptions et de tickets QR.
            </p>

            <div className="fx-auth-steps">
              <div className="fx-auth-step">
                <span className="fx-auth-step-icon"><Calendar size={16} /></span>
                <span>Découvrez des événements incroyables</span>
              </div>
              <div className="fx-auth-step">
                <span className="fx-auth-step-icon"><Ticket size={16} /></span>
                <span>Réservez votre place en un clic</span>
              </div>
              <div className="fx-auth-step">
                <span className="fx-auth-step-icon"><QrCode size={16} /></span>
                <span>Recevez votre ticket QR</span>
              </div>
            </div>
          </div>

          <div className="fx-auth-scene">
            <svg
              viewBox="0 0 460 195"
              preserveAspectRatio="none"
              className="fx-auth-crowd-svg"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="stageBeam" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="rgba(167, 155, 255, 0.35)" />
                  <stop offset="100%" stopColor="rgba(45, 28, 165, 0)" />
                </linearGradient>
                <linearGradient id="wavePurple" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#26178c" />
                  <stop offset="100%" stopColor="#5230e8" />
                </linearGradient>
              </defs>

              {/* Stage spotlights */}
              <polygon points="220,0 135,165 295,165" fill="url(#stageBeam)" />
              <polygon points="340,0 265,165 445,165" fill="url(#stageBeam)" />
              <circle cx="245" cy="48" r="22" fill="rgba(196, 189, 255, 0.25)" />
              <circle cx="355" cy="36" r="28" fill="rgba(196, 189, 255, 0.22)" />

              {/* Crowd & raised hands silhouettes */}
              <path
                d="M150,185 L150,148 Q164,132 178,148 L184,116 L192,116 L194,146 Q208,132 222,146 L228,104 L236,104 L238,142 Q254,126 268,144 L276,96 L284,96 L286,140 Q302,124 318,142 L326,108 L334,108 L336,144 Q352,126 368,144 L376,102 L384,102 L388,144 Q405,126 422,144 L430,114 L438,114 L444,146 L460,142 L460,195 L150,195 Z"
                fill="rgba(16, 10, 66, 0.56)"
              />

              {/* Bottom swooping diagonal wave */}
              <path
                d="M0,104 C115,126 245,148 460,174 L460,195 L0,195 Z"
                fill="url(#wavePurple)"
                opacity="0.92"
              />
              <path
                d="M0,126 C125,144 260,164 460,184 L460,195 L0,195 Z"
                fill="#271894"
              />
            </svg>

            <div className="fx-auth-ticket-stub" aria-hidden="true">
              <div className="fx-auth-ticket-label">
                <Crown size={14} style={{ color: '#ec4899', marginBottom: 2 }} />
                <strong>TICKET</strong>
                <span>QR CODE</span>
              </div>
              <MiniQrSvg />
            </div>

            <div className="fx-auth-quote">
              Chaque événement mérite une expérience exceptionnelle.
            </div>
          </div>
        </aside>

        {/* Right Crisp White Form Panel */}
        <section className="fx-auth-right">
          <div className="fx-auth-form-wrap">
            <div className="fx-auth-avatar" aria-hidden="true">
              <User size={28} fill="currentColor" strokeWidth={1.6} />
            </div>

            <h2 className="fx-auth-script-title">
              {mode === 'login' && 'Connectez-vous'}
              {mode === 'register' && 'Créer un compte'}
              {mode === 'forgot' && 'Mot de passe oublié'}
            </h2>
            <p className="fx-auth-subtitle">
              {mode === 'login' && 'Accédez à votre compte pour continuer'}
              {mode === 'register' && 'Rejoignez FestivaX en quelques secondes'}
              {mode === 'forgot' && 'Recevez un code de réinitialisation par e-mail'}
            </p>

            {error && <div className="alert alert-error">{error}</div>}
            {message && <div className="alert alert-success">{message}</div>}

            {mode === 'login' && (
              <>
                <form onSubmit={handleLogin}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      className="fx-auth-input"
                      placeholder="Adresse e-mail ou nom d'utilisateur"
                      autoComplete="username"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                  </div>

                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Mot de passe"
                      autoComplete="current-password"
                      required
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                    <button
                      type="button"
                      className="fx-auth-eye"
                      aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                    </button>
                  </div>

                  <div className="fx-auth-options">
                    <label className="fx-auth-remember">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                      />
                      <span>Se souvenir de moi</span>
                    </label>
                    <button
                      type="button"
                      className="fx-auth-forgot"
                      onClick={() => switchMode('forgot')}
                    >
                      Mot de passe oublié ?
                    </button>
                  </div>

                  <button type="submit" className="fx-auth-submit" disabled={submitting}>
                    <LogIn size={18} />
                    <span>{submitting ? 'Connexion...' : 'Se connecter'}</span>
                  </button>
                </form>

                <div className="fx-auth-divider">Ou se connecter avec</div>

                <div className="fx-auth-social-row">
                  <button
                    type="button"
                    className="fx-auth-social-btn"
                    onClick={() => setShowDemoPicker((prev) => !prev)}
                  >
                    <GoogleIcon />
                    <span>Google</span>
                  </button>
                  <button
                    type="button"
                    className="fx-auth-social-btn"
                    onClick={() => setShowDemoPicker((prev) => !prev)}
                  >
                    <FacebookIcon />
                    <span>Facebook</span>
                  </button>
                </div>

                {showDemoPicker && (
                  <div className="fx-auth-demo-bar">
                    <div className="muted" style={{ fontSize: '0.77rem' }}>
                      OAuth externe non configuré en local — accès rapide démo :
                    </div>
                    <div className="fx-auth-demo-chips">
                      {DEMO_ACCOUNTS.map((d) => (
                        <button
                          key={d.label}
                          type="button"
                          className="fx-auth-demo-pill"
                          onClick={() => setForm({ ...form, email: d.email, password: d.pass })}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="fx-auth-register-box" style={{ marginTop: showDemoPicker ? '0.75rem' : 0 }}>
                  <span className="fx-auth-register-left">
                    <span className="fx-auth-register-icon"><UserPlus size={15} /></span>
                    <span>Vous n’avez pas de compte ?</span>
                  </span>
                  <button
                    type="button"
                    className="fx-auth-register-link"
                    onClick={() => switchMode('register')}
                  >
                    <span>Créer un compte</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </>
            )}

            {mode === 'register' && (
              <>
                <form onSubmit={handleRegister}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><User size={18} /></span>
                    <input
                      className="fx-auth-input"
                      placeholder="Nom complet *"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                    />
                  </div>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      type="email"
                      className="fx-auth-input"
                      placeholder="Adresse e-mail *"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                  </div>
                  <PhoneInput
                    variant="auth"
                    value={form.phone}
                    onChange={(val) => setForm({ ...form, phone: val })}
                  />
                  <div className="field" style={{ marginBottom: '0.9rem' }}>
                    <select
                      className="select"
                      style={{ height: 44, borderRadius: 11 }}
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value })}
                    >
                      <option value="participant">Participant</option>
                      <option value="organizer">Organisateur d’événements</option>
                    </select>
                  </div>
                  {form.role === 'organizer' && (
                    <div className="fx-auth-input-row">
                      <span className="fx-auth-input-icon"><Building2 size={18} /></span>
                      <input
                        className="fx-auth-input"
                        placeholder="Nom de l’organisation"
                        value={form.organizationName}
                        onChange={(e) => setForm({ ...form, organizationName: e.target.value })}
                      />
                    </div>
                  )}
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Mot de passe (6+ caractères) *"
                      required
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                    <button
                      type="button"
                      className="fx-auth-eye"
                      aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                    </button>
                  </div>

                  <label className="fx-auth-remember" style={{ marginBottom: '1rem', fontSize: '0.82rem', alignItems: 'flex-start' }}>
                    <input
                      type="checkbox"
                      style={{ marginTop: 3 }}
                      checked={form.consentGdpr}
                      onChange={(e) => setForm({ ...form, consentGdpr: e.target.checked })}
                      required
                    />
                    <span>J’accepte la politique de confidentialité et le traitement de mes données.</span>
                  </label>

                  <button type="submit" className="fx-auth-submit" disabled={submitting}>
                    <UserPlus size={18} />
                    <span>{submitting ? 'Création...' : 'Créer mon compte'}</span>
                  </button>
                </form>

                <div className="fx-auth-register-box" style={{ marginTop: '1rem' }}>
                  <span className="fx-auth-register-left">
                    <span>Déjà un compte FestivaX ?</span>
                  </span>
                  <button
                    type="button"
                    className="fx-auth-register-link"
                    onClick={() => switchMode('login')}
                  >
                    <span>Se connecter</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </>
            )}

            {mode === 'forgot' && (
              <>
                <form onSubmit={handleForgot} style={{ marginBottom: '1rem' }}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      type="email"
                      className="fx-auth-input"
                      placeholder="Votre adresse e-mail"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                  </div>
                  <button type="submit" className="btn btn-secondary" style={{ width: '100%', height: 42 }}>
                    Envoyer le code
                  </button>
                </form>

                <form onSubmit={handleReset}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><KeyRound size={18} /></span>
                    <input
                      className="fx-auth-input"
                      placeholder="Code de réinitialisation"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                    />
                  </div>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Nouveau mot de passe"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="fx-auth-eye"
                      aria-label={showNewPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      onClick={() => setShowNewPassword((prev) => !prev)}
                    >
                      {showNewPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                    </button>
                  </div>
                  <button type="submit" className="fx-auth-submit">
                    Réinitialiser le mot de passe
                  </button>
                </form>

                <div className="fx-auth-register-box" style={{ marginTop: '1rem' }}>
                  <span className="fx-auth-register-left">
                    <span>Retour à la connexion</span>
                  </span>
                  <button
                    type="button"
                    className="fx-auth-register-link"
                    onClick={() => switchMode('login')}
                  >
                    <span>Se connecter</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
