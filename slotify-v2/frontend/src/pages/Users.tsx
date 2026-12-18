import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { ActiveLabel, Notice, Msg, QuickForm, Table, Tabs, useConfirm, useInactiveFilter, useList, optionsOf } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import { roleLabel } from '../api/client';

interface User { id: number; username: string; display_name: string; role: string; department_id: number | null; is_active: boolean; must_change_password: boolean }
interface Dept { id: number; code: string }
interface Roles { grants: Record<string, string[]>; catalogue: string[]; roles: string[] }
interface FacultyAccount {
  faculty_id: number; name: string; short_name: string | null; staff_code: string | null; email: string | null;
  is_active: boolean; department_id: number; department_code: string | null; designation: string | null;
  user_id: number | null; username: string | null; account_active: boolean | null;
  must_change_password: boolean | null; account_status: string;
}

const ROLE_WORDS: Record<string, string> = { ADMIN: roleLabel('ADMIN'), COORDINATOR: roleLabel('COORDINATOR'), FACULTY: roleLabel('FACULTY'), STUDENT: roleLabel('STUDENT') };
const ACCOUNT_STATUS: Record<string, string> = {
  NOT_PROVISIONED: 'Not provisioned', INVALID_LINK: 'Invalid link', DISABLED: 'Disabled',
  PASSWORD_SETUP_REQUIRED: 'Password setup required', READY: 'Ready',
};

export default function Users() {
  const { me } = useSession();
  const users = useList<User>('/api/admin/users');
  const depts = useList<Dept>('/api/academic/departments');
  const [msg, setMsg] = useState<Msg | null>(null);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [facultyAccounts, setFacultyAccounts] = useState<FacultyAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const userFilter = useInactiveFilter(users.rows);
  const facultyFilter = useInactiveFilter(facultyAccounts);

  const reloadFacultyAccounts = async () => {
    setFacultyAccounts(await api.get<FacultyAccount[]>('/api/admin/faculty-accounts'));
    setAccountsLoaded(true);
  };
  useEffect(() => {
    if (me?.user.role === 'ADMIN') void reloadFacultyAccounts().catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
  }, [me?.user.role]);

  const reset = async (u: User) => {
    try {
      const out = await api.post<{ temporary_password: string }>(`/api/admin/users/${u.id}/reset-password`);
      setSecret({ who: u.username, password: out.temporary_password }); setMsg(null);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggle = async (u: User) => {
    if (u.is_active && !(await confirm({ title: 'Disable user?', body: `Disable ${u.display_name} (${u.username})? Their account and history will remain, but they will not be able to sign in.`, confirmLabel: 'Disable', danger: true }))) return;
    try { await api.patch(`/api/admin/users/${u.id}`, { is_active: !u.is_active }); await users.reload(); setMsg({ kind: 'ok', text: `${u.display_name} ${u.is_active ? 'disabled' : 'enabled'}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const provisionFaculty = async (account: FacultyAccount) => {
    try {
      await api.post(`/api/admin/faculty-accounts/${account.faculty_id}/provision`, {});
      await Promise.all([reloadFacultyAccounts(), users.reload()]);
      setMsg({ kind: 'ok', text: `A login account was provisioned for ${account.name}. Issue a one-time password to allow a test sign-in.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const resetFaculty = async (account: FacultyAccount) => {
    try {
      const out = await api.post<{ temporary_password: string }>(`/api/admin/faculty-accounts/${account.faculty_id}/reset-password`, {});
      setSecret({ who: account.username ?? account.email ?? account.name, password: out.temporary_password });
      await reloadFacultyAccounts();
      setMsg(null);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggleFaculty = async (account: FacultyAccount) => {
    if (account.user_id == null || account.account_active == null) return;
    if (account.account_active && !(await confirm({ title: 'Disable faculty account?', body: `Disable sign-in for ${account.name}? Their faculty profile and teaching history will remain.`, confirmLabel: 'Disable', danger: true }))) return;
    try {
      await api.patch(`/api/admin/faculty-accounts/${account.faculty_id}`, { is_active: !account.account_active });
      await Promise.all([reloadFacultyAccounts(), users.reload()]);
      setMsg({ kind: 'ok', text: `${account.name}'s account ${account.account_active ? 'disabled' : 'enabled'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      {confirmDialog}
      <div className="page-intro"><p className="page-intro-text">Add staff accounts and set their roles. Student accounts come from the student list import; students choose their own password the first time. Imported faculty need a one-time password, issued under Faculty accounts, before they can sign in.</p></div>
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
            {editingUser ? <QuickForm key={`edit-user-${editingUser.id}`} title={`Edit user ${editingUser.username}`} submitLabel="Save changes" fields={[
              { name: 'display_name', label: 'Full name', type: 'text', required: true },
              { name: 'role', label: 'Role', type: 'select', required: true, options: Object.entries(ROLE_WORDS).map(([v, l]) => ({ value: v, label: l })) },
              { name: 'department_id', label: 'Department', type: 'select', nullable: true, options: optionsOf(depts.rows, d => d.id, d => d.code) },
            ]} initialValues={{ ...editingUser }} onCancel={() => setEditingUser(null)} onSubmit={async b => {
              await api.patch(`/api/admin/users/${editingUser.id}`, b); await users.reload(); setEditingUser(null);
              return `${String(b.display_name)} updated.`;
            }} />
              : <QuickForm key="add-user" title="Add a user" submitLabel="Add user" fields={[
              { name: 'username', label: 'Username', type: 'text', required: true, placeholder: 'coord.cs' },
              { name: 'display_name', label: 'Full name', type: 'text', required: true },
              { name: 'role', label: 'Role', type: 'select', required: true, options: Object.entries(ROLE_WORDS).map(([v, l]) => ({ value: v, label: l })) },
              { name: 'department_id', label: 'Department', type: 'select', options: optionsOf(depts.rows, d => d.id, d => d.code), hint: 'Needed for administrators, faculty and students' },
            ]} onSubmit={async b => {
              const out = await api.post<{ user: User; temporaryPassword: string }>('/api/admin/users', b);
              setSecret({ who: out.user.username, password: out.temporaryPassword });
              await users.reload(); return 'User added.';
            }} />}
            <div className="card">{userFilter.control}<Table rows={userFilter.visibleRows} keyOf={r => r.id} empty="No users." columns={[
              { label: 'Username', render: r => r.username }, { label: 'Name', render: r => r.display_name },
              { label: 'Role', render: r => ROLE_WORDS[r.role] ?? r.role },
              { label: 'Department', render: r => depts.rows.find(d => d.id === r.department_id)?.code ?? '—' },
              { label: 'Active', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                {r.id === me?.user.id && <span className="note">You</span>}
                <button className="btn ghost small" type="button" onClick={() => setEditingUser(r)}>Edit</button>
                <button className="btn secondary small" type="button" onClick={() => void reset(r)}>Reset password</button>
                {r.id !== me?.user.id && <button className="btn secondary small" type="button" onClick={() => void toggle(r)}>{r.is_active ? 'Disable' : 'Enable'}</button>}
              </span> },
            ]} /></div>
          </>
        ) },
        ...(me?.user.role === 'ADMIN' ? [{ key: 'faculty-accounts', label: 'Faculty accounts', body: () => (
          <div className="card">
            <h2>Imported faculty accounts</h2>
            <p className="note">Account status is shown without exposing password data. Provisioning creates a linked account with a random hashed credential; use “Issue one-time password” for a coordinator-controlled test login.</p>
            {facultyFilter.control}
            <Table rows={facultyFilter.visibleRows} keyOf={r => r.faculty_id} empty={accountsLoaded ? 'No faculty profiles yet.' : 'Loading faculty accounts…'} columns={[
              { label: 'Staff code', render: r => r.staff_code ?? '—' },
              { label: 'Faculty', render: r => r.name },
              { label: 'Email / login', render: r => r.username ?? r.email ?? '—' },
              { label: 'Department', render: r => r.department_code ?? r.department_id },
              { label: 'Faculty profile', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Account status', render: r => ACCOUNT_STATUS[r.account_status] ?? r.account_status },
              { label: '', render: r => (
                <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {r.user_id == null
                    ? <button className="btn secondary" type="button" onClick={() => void provisionFaculty(r)}>Provision account</button>
                    : <>
                      <button className="btn secondary" type="button" onClick={() => void resetFaculty(r)}>Issue one-time password</button>
                      <button className="btn secondary" type="button" onClick={() => void toggleFaculty(r)}>{r.account_active ? 'Disable account' : 'Enable account'}</button>
                    </>}
                </span>
              ) },
            ]} />
          </div>
        ) }] : []),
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
      <p className="note">Generating timetables is meant for the administrator only; approving and publishing for the coordinator.</p>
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
