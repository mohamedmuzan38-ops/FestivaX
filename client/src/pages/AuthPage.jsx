import React, { useEffect, useState } from 'react';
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
  LogIn,
  ArrowRight,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import PhoneInput from '../components/PhoneInput.jsx';
import { validateGuineaPhone } from '../utils/phone.js';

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

const EMPTY_LOGIN_FORM = {
  email: '',
  password: '',
};

const EMPTY_REGISTER_FORM = {
  name: '',
  email: '',
  phone: '',
  password: '',
  role: 'participant',
  organizationName: '',
  consentGdpr: true,
};

export default function AuthPage() {
  const { user, login, register, logout, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showDemoPicker, setShowDemoPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loginForm, setLoginForm] = useState(EMPTY_LOGIN_FORM);
  const [registerForm, setRegisterForm] = useState(EMPTY_REGISTER_FORM);
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profilePhone, setProfilePhone] = useState(user?.phone || '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function clearAuthForms() {
    setLoginForm(EMPTY_LOGIN_FORM);
    setRegisterForm(EMPTY_REGISTER_FORM);
    setForgotEmail('');
    setResetToken('');
    setNewPassword('');
    setShowPassword(false);
    setShowNewPassword(false);
    setShowDemoPicker(false);
  }

  useEffect(() => {
    if (user) {
      setProfileName(user.name || '');
      setProfilePhone(user.phone || '');
      clearAuthForms();
    } else {
      setProfileName('');
      setProfilePhone('');
      clearAuthForms();
    }
  }, [user]);

  function switchMode(next) {
    setError('');
    setMessage('');
    clearAuthForms();
    setMode(next);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    const identifier = String(loginForm.email || '').trim();
    if (!identifier.includes('@')) {
      const phoneCheck = validateGuineaPhone(identifier, { required: true });
      if (!phoneCheck.valid) {
        setError(
          /^[+\d\s().-]+$/.test(identifier)
            ? phoneCheck.error
            : 'Identifiant invalide : saisissez une adresse e-mail ou un numéro guinéen à 9 chiffres.'
        );
        return;
      }
    }
    setSubmitting(true);
    try {
      const logged = await login(identifier, loginForm.password);
      clearAuthForms();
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
    const phoneCheck = validateGuineaPhone(registerForm.phone, {
      required: true,
      requiredMessage: 'Le numéro de téléphone guinéen est obligatoire (9 chiffres commençant par 6).',
    });
    if (!phoneCheck.valid) {
      setError(phoneCheck.error);
      return;
    }
    setSubmitting(true);
    try {
      const res = await register({
        ...registerForm,
        phone: phoneCheck.normalized,
      });
      clearAuthForms();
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
        body: { email: forgotEmail },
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
      clearAuthForms();
      setMessage(res.message);
      setMode('login');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpdateProfile(e) {
    e.preventDefault();
    setError('');
    const phoneCheck = validateGuineaPhone(profilePhone, {
      required: false,
      existingPhone: user?.phone || '',
    });
    if (!phoneCheck.valid) {
      setError(phoneCheck.error);
      return;
    }
    try {
      await apiRequest('/api/auth/me', {
        method: 'PATCH',
        body: { name: profileName, phone: phoneCheck.normalized },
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
        {/* Clean Centered White Form Card */}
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
                <form key="login-form" onSubmit={handleLogin} autoComplete={rememberMe ? 'on' : 'off'}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      id="login-email"
                      name="loginEmail"
                      className="fx-auth-input"
                      placeholder="Adresse e-mail ou téléphone (6XX XX XX XX)"
                      autoComplete={rememberMe ? 'username' : 'off'}
                      required
                      value={loginForm.email}
                      onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                    />
                  </div>

                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      id="login-password"
                      name="loginPassword"
                      type={showPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Mot de passe"
                      autoComplete={rememberMe ? 'current-password' : 'off'}
                      required
                      value={loginForm.password}
                      onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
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
                          onClick={() => setLoginForm({ email: d.email, password: d.pass })}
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
                <form key="register-form" onSubmit={handleRegister} autoComplete="off">
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><User size={18} /></span>
                    <input
                      id="register-name"
                      name="registerName"
                      className="fx-auth-input"
                      placeholder="Nom complet *"
                      autoComplete="off"
                      required
                      value={registerForm.name}
                      onChange={(e) => setRegisterForm({ ...registerForm, name: e.target.value })}
                    />
                  </div>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      id="register-email"
                      name="registerEmail"
                      type="email"
                      className="fx-auth-input"
                      placeholder="Adresse e-mail *"
                      autoComplete="off"
                      required
                      value={registerForm.email}
                      onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
                    />
                  </div>
                  <PhoneInput
                    id="register-phone"
                    name="registerPhone"
                    autoComplete="off"
                    variant="auth"
                    required
                    placeholder="Téléphone guinéen (620 00 00 00) *"
                    value={registerForm.phone}
                    onChange={(val) => setRegisterForm({ ...registerForm, phone: val })}
                  />
                  <div className="field" style={{ marginBottom: '0.9rem' }}>
                    <select
                      id="register-role"
                      name="registerRole"
                      className="select"
                      style={{ height: 44, borderRadius: 11 }}
                      value={registerForm.role}
                      onChange={(e) => setRegisterForm({ ...registerForm, role: e.target.value })}
                    >
                      <option value="participant">Participant</option>
                      <option value="organizer">Organisateur d’événements</option>
                    </select>
                  </div>
                  {registerForm.role === 'organizer' && (
                    <div className="fx-auth-input-row">
                      <span className="fx-auth-input-icon"><Building2 size={18} /></span>
                      <input
                        id="register-org"
                        name="registerOrganization"
                        className="fx-auth-input"
                        placeholder="Nom de l’organisation"
                        autoComplete="off"
                        value={registerForm.organizationName}
                        onChange={(e) => setRegisterForm({ ...registerForm, organizationName: e.target.value })}
                      />
                    </div>
                  )}
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      id="register-password"
                      name="registerPassword"
                      type={showPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Mot de passe (6+ caractères) *"
                      autoComplete="new-password"
                      required
                      value={registerForm.password}
                      onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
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
                      checked={registerForm.consentGdpr}
                      onChange={(e) => setRegisterForm({ ...registerForm, consentGdpr: e.target.checked })}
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
                <form key="forgot-form" onSubmit={handleForgot} autoComplete="off" style={{ marginBottom: '1rem' }}>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Mail size={18} /></span>
                    <input
                      id="forgot-email"
                      name="forgotEmail"
                      type="email"
                      className="fx-auth-input"
                      placeholder="Votre adresse e-mail"
                      autoComplete="off"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-secondary" style={{ width: '100%', height: 42 }}>
                    Envoyer le code
                  </button>
                </form>

                <form key="reset-form" onSubmit={handleReset} autoComplete="off">
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><KeyRound size={18} /></span>
                    <input
                      id="reset-token"
                      name="resetToken"
                      className="fx-auth-input"
                      placeholder="Code de réinitialisation"
                      autoComplete="off"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                    />
                  </div>
                  <div className="fx-auth-input-row">
                    <span className="fx-auth-input-icon"><Lock size={18} /></span>
                    <input
                      id="reset-new-password"
                      name="resetNewPassword"
                      type={showNewPassword ? 'text' : 'password'}
                      className="fx-auth-input fx-auth-input--pw"
                      placeholder="Nouveau mot de passe"
                      autoComplete="new-password"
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
