import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, QuickForm, Table, Tabs, useList, optionsOf, yesNo } from '../components/kit';
import { messageOf, useSession } from '../components/Session';

interface User { id: number; username: string; display_name: string; role: string; department_id: number | null; is_active: boolean; must_change_password: boolean }
interface Dept { id: number; code: string }
interface Roles { grants: Record<string, string[]>; catalogue: string[]; roles: string[] }

const ROLE_WORDS: Record<string, string> = { ADMIN: 'Administrator', COORDINATOR: 'Coordinator', FACULTY: 'Faculty', STUDENT: 'Student' };

export default function Users() {
  const { me } = useSession();
  const users = useList<User>('/api/admin/users');
  const depts = useList<Dept>('/api/academic/departments');
  const [msg, setMsg] = useState<Msg | null>(null);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);

  const reset = async (u: User) => {
    try {
      const out = await api.post<{ temporary_password: string }>(`/api/admin/users/${u.id}/reset-password`);
      setSecret({ who: u.username, password: out.temporary_password }); setMsg(null);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggle = async (u: User) => {
    try { await api.patch(`/api/admin/users/${u.id}`, { is_active: !u.is_active }); await users.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card"><h2>Users and roles</h2><p className="note">Student accounts are made by importing the student list; students set their own password the first time.</p></div>
      <Notice msg={msg} />
      {secret && (
        <div className="msg warn" role="alert">
          Temporary password for <b>{secret.who}</b>: <code style={{ fontSize: 16 }}>{secret.password}</code>.
          It is shown once only. The person must choose a new password when they sign in.
          {' '}<button className="btn secondary" type="button" onClick={() => setSecret(null)}>I have noted it</button>
        </div>
      )}
      <Tabs tabs={[
        { key: 'users', label: 'Users', body: () => (
          <>
            <QuickForm title="Add a user" submitLabel="Add user" fields={[
              { name: 'username', label: 'Username', type: 'text', required: true, placeholder: 'coord.cs' },
              { name: 'display_name', label: 'Full name', type: 'text', required: true },
              { name: 'role', label: 'Role', type: 'select', required: true, options: Object.entries(ROLE_WORDS).map(([v, l]) => ({ value: v, label: l })) },
              { name: 'department_id', label: 'Department', type: 'select', options: optionsOf(depts.rows, d => d.id, d => d.code), hint: 'Needed for coordinators, faculty and students' },
            ]} onSubmit={async b => {
              const out = await api.post<{ user: User; temporaryPassword: string }>('/api/admin/users', b);
              setSecret({ who: out.user.username, password: out.temporaryPassword });
              await users.reload(); return 'User added.';
            }} />
            <div className="card"><Table rows={users.rows} keyOf={r => r.id} empty="No users." columns={[
              { label: 'Username', render: r => r.username }, { label: 'Name', render: r => r.display_name },
              { label: 'Role', render: r => ROLE_WORDS[r.role] ?? r.role },
              { label: 'Department', render: r => depts.rows.find(d => d.id === r.department_id)?.code ?? '—' },
              { label: 'Active', render: r => yesNo(r.is_active) },
              { label: '', render: r => r.id === me?.user.id ? <span className="note">You</span> : (
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn secondary" type="button" onClick={() => void reset(r)}>New password</button>
                  <button className="btn secondary" type="button" onClick={() => void toggle(r)}>{r.is_active ? 'Disable' : 'Enable'}</button>
                </span>) },
            ]} /></div>
          </>
        ) },
        { key: 'roles', label: 'What each role may do', body: () => <RoleGrants /> },
      ]} />
    </>
  );
}

function RoleGrants() {
  const [data, setData] = useState<Roles | null>(null);
  const [role, setRole] = useState('COORDINATOR');
  const [chosen, setChosen] = useState<string[]>([]);
  const [msg, setMsg] = useState<Msg | null>(null);
  useEffect(() => { void api.get<Roles>('/api/admin/roles').then(d => { setData(d); setChosen(d.grants[role] ?? []); }).catch(e => setMsg({ kind: 'error', text: messageOf(e) })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (r: string) => { setRole(r); setChosen(data?.grants[r] ?? []); setMsg(null); };
  const save = async () => {
    try {
      await api.put(`/api/admin/roles/${role}`, { permissions: chosen });
      const d = await api.get<Roles>('/api/admin/roles'); setData(d);
      setMsg({ kind: 'ok', text: `Saved for ${ROLE_WORDS[role]}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  if (!data) return <Notice msg={msg} />;
  return (
    <div className="card">
      <div className="row"><label><span>Role</span>
        <select value={role} onChange={e => pick(e.target.value)}>{data.roles.map(r => <option key={r} value={r}>{ROLE_WORDS[r] ?? r}</option>)}</select></label></div>
      <Notice msg={msg} />
      <p className="note">Generating timetables is meant for the coordinator only; approving and publishing for the administrator.</p>
      <div className="row">{data.catalogue.map(p => (
        <label key={p} style={{ flex: '0 0 260px', minWidth: 0 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={chosen.includes(p)}
            onChange={e => setChosen(e.target.checked ? [...chosen, p] : chosen.filter(x => x !== p))} /> {p}
        </label>
      ))}</div>
      <button className="btn" type="button" onClick={() => void save()}>Save</button>
    </div>
  );
}
