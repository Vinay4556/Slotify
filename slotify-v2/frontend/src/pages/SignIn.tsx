import { useState } from 'react';
import { useSession, messageOf } from '../components/Session';
import { RequestFailed, roleLabel } from '../api/client';
import type { Role } from '../api/client';
import BrandIcon from '../components/BrandIcon';

const loginRoles: Array<{ value: Exclude<Role, 'STUDENT'>; label: string; icon: 'shield' | 'academic' | 'user' }> = [
  { value: 'ADMIN', label: roleLabel('ADMIN'), icon: 'academic' },
  { value: 'COORDINATOR', label: roleLabel('COORDINATOR'), icon: 'shield' },
  { value: 'FACULTY', label: 'Faculty', icon: 'user' },
];

export default function SignIn() {
  const { signIn, activate } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mode, setMode] = useState<'SIGN_IN' | 'ACTIVATE'>('SIGN_IN');
  const [selectedRole, setSelectedRole] = useState<Exclude<Role, 'STUDENT'> | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'ACTIVATE' && password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      if (mode === 'SIGN_IN') await signIn(username, password, selectedRole ?? undefined);
      else await activate(username, password, selectedRole ?? undefined);
    } catch (err) {
      if (err instanceof RequestFailed && err.code === 'ACTIVATION_REQUIRED') {
        setMode('ACTIVATE');
        setPassword(''); setConfirm('');
        setError('This account has not been set up yet. Choose a password to activate it.');
      } else setError(messageOf(err));
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panels">
        <section className="auth-left" aria-labelledby="university-welcome">
          <svg className="auth-wave" viewBox="0 0 1000 500" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="auth-wave-crimson" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#8b1f2e" stopOpacity=".96" />
                <stop offset=".5" stopColor="#a91f2b" stopOpacity=".92" />
                <stop offset="1" stopColor="#6b1220" stopOpacity=".88" />
              </linearGradient>
              <linearGradient id="auth-wave-highlight" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#b52a35" stopOpacity=".35" />
                <stop offset=".5" stopColor="#d04050" stopOpacity=".72" />
                <stop offset="1" stopColor="#a01f28" stopOpacity=".45" />
              </linearGradient>
            </defs>
            <path d="M0 80 Q250 30, 500 90 Q750 140, 1000 100 L1000 500 L0 500 Z" fill="url(#auth-wave-crimson)" />
            <path d="M0 350 Q180 400, 400 420 Q650 440, 1000 320 L1000 400 Q730 500, 400 470 Q160 450, 0 400 Z" fill="url(#auth-wave-highlight)" />
          </svg>
          <div className="auth-left-logo"><img src="/assets/kle-tech-horizontal-transparent.png" alt="KLE Technological University, Dr. M. S. Sheshgiri Campus, Belagavi" /></div>
          <div className="auth-left-message">
            <h1 id="university-welcome">Welcome to <strong>KLE Technological University</strong></h1>
            <span className="auth-title-rule" aria-hidden="true" />
            <p>Empowering academic excellence through intelligent scheduling.</p>
          </div>
          <div className="auth-left-brand" aria-label="Slotify, Academic Scheduling and Management">
            <span className="auth-left-mark"><BrandIcon name="timetable" /></span>
            <strong>Slotify</strong><span className="auth-brand-divider" aria-hidden="true" />
            <span className="auth-left-tagline">Academic Scheduling &amp; Management</span>
          </div>
        </section>

        <main className="auth-shell">
          <section className="auth-card" aria-labelledby="auth-heading">
            <div className="auth-university"><img src="/assets/kle-tech-horizontal-transparent.png" alt="KLE Technological University, Dr. M. S. Sheshgiri Campus, Belagavi" /></div>
            <div className="auth-brand">
              <span className="slotify-mark"><BrandIcon name="timetable" /></span>
              <div className="auth-brand-copy"><strong>Slotify</strong><span>Academic Scheduling &amp; Management</span></div>
            </div>
            <div className="auth-welcome">
              <h1 id="auth-heading">{mode === 'ACTIVATE' ? 'Activate your account' : 'Sign in to your academic workspace'}</h1>
              <p>{mode === 'ACTIVATE' ? 'Set a password to access your academic portal.' : selectedRole ? `Continue as ${loginRoles.find(role => role.value === selectedRole)?.label}.` : 'Select your account type to continue.'}</p>
            </div>
            {error && <div className="msg error" role="alert">{error}</div>}
            <form onSubmit={submit}>
              <fieldset className="role-select" aria-label="Choose account type">
                <legend className="sr-only">Choose account type</legend>
                {loginRoles.map(role => <label className="role-option" key={role.value}>
                  <input type="radio" name="login-role" value={role.value} checked={selectedRole === role.value} onChange={() => { setSelectedRole(role.value); setError(''); }} />
                  <span className="role-option-content"><BrandIcon name={role.icon} /><span>{role.label}</span>{selectedRole === role.value && <span className="role-selected-check" aria-label="Selected"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10 3.2 3.2L15 6.5" /></svg></span>}</span>
                </label>)}
              </fieldset>
              <label className="auth-field">
                <span className="sr-only">{mode === 'ACTIVATE' ? 'Roll number' : 'University email, username or roll number'}</span>
                <div className="auth-input with-icon"><BrandIcon name="user" /><input aria-label={mode === 'ACTIVATE' ? 'Roll number' : 'Username or roll number'} placeholder={mode === 'ACTIVATE' ? 'Roll number' : 'University email / username or roll number'} value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" required /></div>
              </label>
              <label className="auth-field">
                <span className="sr-only">{mode === 'ACTIVATE' ? 'Choose a password' : 'Password'}</span>
                <div className="auth-input with-icon password-field"><BrandIcon name="lock" />
                  <input aria-label={mode === 'ACTIVATE' ? 'Choose a password' : 'Password'} placeholder={mode === 'ACTIVATE' ? 'Choose a password' : 'Password'} type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                    autoComplete={mode === 'ACTIVATE' ? 'new-password' : 'current-password'} required />
                  <button className="password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}><BrandIcon name="eye" /></button>
                </div>
              </label>
              {mode === 'ACTIVATE' && (
                <label className="auth-field">
                  <span className="sr-only">Repeat the password</span>
                  <div className="auth-input with-icon password-field"><BrandIcon name="lock" />
                    <input aria-label="Repeat the password" placeholder="Repeat the password" type={showConfirm ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required />
                    <button className="password-toggle" type="button" aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'} aria-pressed={showConfirm} onClick={() => setShowConfirm(!showConfirm)}><BrandIcon name="eye" /></button>
                  </div>
                </label>
              )}
              <button className="btn auth-submit" type="submit" disabled={busy}>
                {busy ? 'Please wait…' : mode === 'ACTIVATE' ? 'Activate and sign in' : selectedRole ? `Sign in as ${loginRoles.find(role => role.value === selectedRole)?.label}` : 'Sign in'}
                {!busy && mode === 'SIGN_IN' && <BrandIcon name="arrow" />}
              </button>
            </form>
            {mode === 'ACTIVATE' ? (
              <p className="auth-activation-note">Use at least 10 characters, with letters and digits.{' '}
                <button className="btn secondary" type="button" onClick={() => { setMode('SIGN_IN'); setError(''); }}>Back to sign in</button>
              </p>
            ) : null}
            <div className="auth-access"><h2 className="sr-only">Secure university access</h2><BrandIcon name="shield" /><p className="auth-role-note">Your credentials are securely verified with university permissions.</p></div>
          </section>
        </main>
      </div>
      <footer className="auth-footer" aria-label="University and portal information">
        <div className="auth-footer-university"><img src="/assets/kle-tech-emblem.png" alt="" /><span>© 2026 KLE Technological University, Belagavi</span><i aria-hidden="true" /> <span>Slotify – Academic Scheduling &amp; Management</span></div>
        <div className="auth-footer-secure"><BrandIcon name="lock" /><span>Secure Login</span><i aria-hidden="true" /><span>University Portal</span></div>
      </footer>
    </div>
  );
}
