import { useState } from 'react';
import { auth } from '../api/client';
import { useSession, messageOf } from '../components/Session';

export default function ChangePassword({ forced }: { forced?: boolean }) {
  const { refresh } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) { setMsg({ kind: 'error', text: 'The two passwords do not match.' }); return; }
    setBusy(true);
    try {
      await auth.changePassword(current, next);
      setMsg({ kind: 'ok', text: 'Your password has been changed.' });
      setCurrent(''); setNext(''); setConfirm('');
      await refresh();
    } catch (err) { setMsg({ kind: 'error', text: messageOf(err) }); }
    finally { setBusy(false); }
  };

  return (
    <div className={forced ? 'signin' : ''}>
      <div className="card">
        <h2>Change your password</h2>
        {forced && <p className="note">You are using a temporary password. Choose your own password to continue.</p>}
        {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}
        <form onSubmit={submit}>
          <label><span>Current password</span>
            <input type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
          <label><span>New password</span>
            <input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" required /></label>
          <label><span>Repeat the new password</span>
            <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required /></label>
          <button className="btn" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Change password'}</button>
        </form>
      </div>
    </div>
  );
}
