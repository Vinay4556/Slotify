import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { ActiveLabel, Notice, Msg, QuickForm, Table, Tabs, Picker, useConfirm, useInactiveFilter, useList, optionsOf, yesNo, Badge } from '../components/kit';
import { messageOf } from '../components/Session';

interface RoomType { id: number; type_code: string; type_name: string; supports_practical: boolean; is_active: boolean }
interface Room { id: number; room_code: string; room_name: string | null; room_type_id: number; capacity: number | null; batch_capacity: number | null;
  equipment: string[] | null; location: string | null; owner_dept_id: number | null; practical_approved: boolean; is_active: boolean }
interface Dept { id: number; code: string; is_active?: boolean }
interface Term { id: number; parity: string; start_date: string; end_date: string; is_active?: boolean }
interface Window { day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE' }
interface Outage { id: number; status: string; effective_from: string; effective_to: string | null; reason: string }
interface Section { id: number; term_id: number; section_name: string; semester_id: number; is_active?: boolean }
interface DivRoom { id: number; room_id: number; purpose: string; effective_from: string | null; effective_to: string | null; reason: string | null; section_id: number }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export default function RoomsSetup() {
  const types = useList<RoomType>('/api/rooms/room-types');
  const rooms = useList<Room>('/api/rooms/rooms');
  const depts = useList<Dept>('/api/academic/departments');
  const terms = useList<Term>('/api/academic/terms');
  const sections = useList<Section>('/api/academic/sections');
  const [msg, setMsg] = useState<Msg | null>(null);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [editingType, setEditingType] = useState<RoomType | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const roomFilter = useInactiveFilter(rooms.rows);
  const typeFilter = useInactiveFilter(types.rows);
  const typeOf = (id: number) => types.rows.find(t => t.id === id);
  const activeTypes = types.rows.filter(t => t.is_active);
  const activeRooms = rooms.rows.filter(r => r.is_active && typeOf(r.room_type_id)?.is_active);
  const departmentOptions = depts.rows.filter(d => d.is_active !== false);
  const activeTerms = terms.rows.filter(t => t.is_active !== false);
  const activeSections = sections.rows.filter(s => s.is_active !== false);
  const patchRoom = async (id: number, body: Record<string, unknown>) => {
    try { await api.patch(`/api/rooms/rooms/${id}`, body); await rooms.reload(); return true; }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); return false; }
  };
  const toggleRoom = async (room: Room) => {
    if (room.is_active && !(await confirm({ title: 'Deactivate room?', body: `Deactivate room ${room.room_code}? It will remain listed but will not be used by the timetable.`, confirmLabel: 'Deactivate', danger: true }))) return;
    if (await patchRoom(room.id, { is_active: !room.is_active })) setMsg({ kind: 'ok', text: `Room ${room.room_code} ${room.is_active ? 'deactivated' : 'activated'}.` });
  };
  const deleteRoom = async (room: Room) => {
    if (!(await confirm({ title: 'Delete room?', body: `Delete ${room.room_code}? Deletion is allowed only when nothing uses this room; otherwise deactivate it instead.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/rooms/rooms/${room.id}`); await rooms.reload(); setMsg({ kind: 'ok', text: `Room ${room.room_code} deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggleType = async (type: RoomType) => {
    if (type.is_active && !(await confirm({ title: 'Deactivate room type?', body: `Deactivate ${type.type_name}? Rooms using it will remain listed but cannot be selected.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api.patch(`/api/rooms/room-types/${type.id}`, { is_active: !type.is_active }); await types.reload();
      setMsg({ kind: 'ok', text: `${type.type_name} ${type.is_active ? 'deactivated' : 'activated'}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const deleteType = async (type: RoomType) => {
    if (!(await confirm({ title: 'Delete room type?', body: `Delete ${type.type_name}? It can be deleted only when no rooms or other records use it.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/rooms/room-types/${type.id}`); await types.reload(); setMsg({ kind: 'ok', text: `${type.type_name} deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const roomFields = [
    { name: 'room_code', label: 'Room code', type: 'text' as const, required: true },
    { name: 'room_type_id', label: 'Type', type: 'select' as const, required: true,
      options: optionsOf(activeTypes.concat(editingRoom && !activeTypes.some(t => t.id === editingRoom.room_type_id) ? [typeOf(editingRoom.room_type_id)].filter((t): t is RoomType => !!t) : []),
        t => t.id, t => `${t.type_name}${t.is_active ? '' : ' (Inactive)'}`) },
    { name: 'capacity', label: 'Students it seats', type: 'number' as const, nullable: true },
    { name: 'batch_capacity', label: 'Students per lab batch', type: 'number' as const, nullable: true },
    { name: 'room_name', label: 'Name', type: 'text' as const, nullable: true },
    { name: 'equipment', label: 'Equipment (comma-separated)', type: 'text' as const, nullable: true },
    { name: 'location', label: 'Building or block', type: 'text' as const, nullable: true },
    { name: 'owner_dept_id', label: 'Owned by', type: 'select' as const, nullable: true,
      options: optionsOf(departmentOptions, d => d.id, d => d.code), hint: 'Leave blank if shared' },
  ];
  const roomEditFields = [...roomFields, { name: 'practical_approved', label: 'Approved for practicals', type: 'checkbox' as const }];
  const typeFields = [
    { name: 'type_name', label: 'Name', type: 'text' as const, required: true },
    { name: 'supports_practical', label: 'Can host practicals', type: 'checkbox' as const },
  ];

  return (
    <>
      <div className="page-intro"><p className="page-intro-text">The timetable uses a room only when its capacity and availability are recorded. Labs also need approval for practicals.</p></div>
      <Notice msg={msg} />
      {confirmDialog}
      <Tabs tabs={[
        { key: 'rooms', label: 'Rooms', body: () => (
          <>
            {editingRoom ? <QuickForm key={`edit-room-${editingRoom.id}`} title={`Edit room ${editingRoom.room_code}`} submitLabel="Save changes" fields={roomEditFields}
              initialValues={{ ...editingRoom, equipment: editingRoom.equipment?.join(', ') ?? '' }}
              onCancel={() => setEditingRoom(null)}
              onSubmit={async b => {
                const equipment = typeof b.equipment === 'string' ? b.equipment.split(',').map(x => x.trim()).filter(Boolean) : b.equipment;
                await api.patch(`/api/rooms/rooms/${editingRoom.id}`, { ...b, equipment });
                await rooms.reload(); setEditingRoom(null); setMsg({ kind: 'ok', text: `Room ${editingRoom.room_code} updated.` });
                return `Room ${editingRoom.room_code} updated.`;
              }} />
              : <QuickForm key="add-room" title="Add a room" submitLabel="Add room" fields={roomFields
                .map(f => f.name === 'room_type_id' ? { ...f, options: optionsOf(activeTypes, t => t.id, t => t.type_name) } : f)}
                onSubmit={async b => {
                  const equipment = typeof b.equipment === 'string' ? b.equipment.split(',').map(x => x.trim()).filter(Boolean) : b.equipment;
                  await api.post('/api/rooms/rooms', { ...b, equipment }); await rooms.reload(); return 'Room added.';
                }} />}
            <div className="card">{roomFilter.control}<Table rows={roomFilter.visibleRows} keyOf={r => r.id} empty="No rooms yet. Rooms can also be imported from a sheet." columns={[
              { label: 'Room', render: r => <><b>{r.room_code}</b>{r.room_name ? <div className="note">{r.room_name}</div> : null} {!r.is_active && <ActiveLabel isActive={false} />}</> },
              { label: 'Type', render: r => <>{typeOf(r.room_type_id)?.type_name ?? ''}{typeOf(r.room_type_id)?.is_active === false && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Seats', render: r => r.capacity ?? <span className="status WARNING">not given</span> },
              { label: 'Owner', render: r => depts.rows.find(d => d.id === r.owner_dept_id)?.code ?? 'Shared' },
              { label: 'Approved for practicals', render: r => typeOf(r.room_type_id)?.supports_practical
                ? <span className="teacher-line"><Badge tone={r.practical_approved ? 'ok' : 'neutral'}>{r.practical_approved ? 'Approved' : 'Not approved'}</Badge>
                  <button className="btn ghost small" type="button" onClick={() => void patchRoom(r.id, { practical_approved: !r.practical_approved })}>{r.practical_approved ? 'Withdraw approval' : 'Approve'}</button></span>
                : <span className="note">Not a lab</span> },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => { setEditingRoom(r); setMsg(null); }}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggleRoom(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                <button className="btn danger small" type="button" onClick={() => void deleteRoom(r)}>Delete</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'types', label: 'Room types', body: () => (
          <>
            {editingType ? <QuickForm key={`edit-type-${editingType.id}`} title={`Edit room type ${editingType.type_name}`} submitLabel="Save changes" fields={typeFields}
              initialValues={{ ...editingType }} onCancel={() => setEditingType(null)} onSubmit={async b => {
                await api.patch(`/api/rooms/room-types/${editingType.id}`, b); await types.reload(); setEditingType(null);
                setMsg({ kind: 'ok', text: `Room type ${editingType.type_name} updated.` }); return `Room type ${editingType.type_name} updated.`;
              }} />
              : <QuickForm key="add-type" title="Add a room type" submitLabel="Add type" fields={[
                { name: 'type_code', label: 'Code', type: 'text', required: true, placeholder: 'LAB' }, ...typeFields,
              ]} onSubmit={async b => { await api.post('/api/rooms/room-types', b); await types.reload(); return 'Room type added.'; }} />}
            <div className="card">{typeFilter.control}<Table rows={typeFilter.visibleRows} keyOf={r => r.id} empty="No room types yet." columns={[
              { label: 'Code', render: r => <>{r.type_code}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> }, { label: 'Name', render: r => r.type_name }, { label: 'Practicals', render: r => yesNo(r.supports_practical) },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => { setEditingType(r); setMsg(null); }}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggleType(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                <button className="btn danger small" type="button" onClick={() => void deleteType(r)}>Delete</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'availability', label: 'When rooms are free', body: () => <RoomAvailability rooms={activeRooms} terms={activeTerms} /> },
        { key: 'outages', label: 'Closures', body: () => <RoomOutages rooms={activeRooms} /> },
        { key: 'home', label: 'Division rooms', body: () => <DivisionRooms rooms={activeRooms} sections={activeSections} terms={activeTerms} /> },
      ]} />
    </>
  );
}

function RoomAvailability({ rooms, terms }: { rooms: Room[]; terms: Term[] }) {
  const [roomId, setRoomId] = useState<number | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [windows, setWindows] = useState<Window[]>([]);
  const [msg, setMsg] = useState<Msg | null>(null);
  useEffect(() => {
    if (roomId == null || termId == null) { setWindows([]); return; }
    void api.get<Window[]>(`/api/rooms/rooms/${roomId}/availability?term_id=${termId}`)
      .then(w => setWindows(w.map(x => ({ day_name: x.day_name, start_time: x.start_time.slice(0, 5), end_time: x.end_time.slice(0, 5), status: x.status }))))
      .catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
  }, [roomId, termId]);
  const save = async () => {
    try { await api.put(`/api/rooms/rooms/${roomId}/availability`, { term_id: termId, windows }); setMsg({ kind: 'ok', text: 'Saved.' }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const fillWeek = () => setWindows(DAYS.slice(0, 5).map(d => ({ day_name: d, start_time: '08:00', end_time: '16:30', status: 'AVAILABLE' as const })));
  const upd = (i: number, k: keyof Window, v: string) => setWindows(windows.map((w, j) => (j === i ? { ...w, [k]: v } : w)));
  return (
    <div className="card">
      <div className="row">
        <Picker label="Room" rows={rooms} value={roomId} onChange={setRoomId} idOf={r => r.id} labelOf={r => r.room_code} required />
        <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} required />
      </div>
      <Notice msg={msg} />
      {roomId != null && termId != null && (
        <>
          <p className="note">Times not entered are unknown, and the timetable will not use them. A busy time may sit inside a free time (for example a break).</p>
          <div className="scroll"><table>
            <thead><tr><th>Day</th><th>From</th><th>To</th><th>Free or busy</th><th></th></tr></thead>
            <tbody>{windows.map((w, i) => (
              <tr key={i}>
                <td><select aria-label={`Day ${i + 1}`} value={w.day_name} onChange={e => upd(i, 'day_name', e.target.value)}>{DAYS.map(d => <option key={d}>{d}</option>)}</select></td>
                <td><input aria-label={`From ${i + 1}`} type="time" value={w.start_time} onChange={e => upd(i, 'start_time', e.target.value)} /></td>
                <td><input aria-label={`To ${i + 1}`} type="time" value={w.end_time} onChange={e => upd(i, 'end_time', e.target.value)} /></td>
                <td><select aria-label={`Status ${i + 1}`} value={w.status} onChange={e => upd(i, 'status', e.target.value)}><option value="AVAILABLE">Free</option><option value="UNAVAILABLE">Busy</option></select></td>
                <td><button className="btn secondary" type="button" onClick={() => setWindows(windows.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn secondary" type="button" onClick={() => setWindows([...windows, { day_name: 'MON', start_time: '08:00', end_time: '16:30', status: 'AVAILABLE' }])}>Add a time</button>
            <button className="btn secondary" type="button" onClick={fillWeek}>Free Monday to Friday, 08:00–16:30</button>
            <button className="btn" type="button" onClick={() => void save()}>Save</button>
          </div>
        </>
      )}
    </div>
  );
}

function RoomOutages({ rooms }: { rooms: Room[] }) {
  const [roomId, setRoomId] = useState<number | null>(null);
  const [editing, setEditing] = useState<Outage | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const outages = useList<Outage>(roomId ? `/api/rooms/rooms/${roomId}/outages` : null);
  const fields = [
    { name: 'status', label: 'Why', type: 'select' as const, required: true, options: [
      { value: 'UNDER_MAINTENANCE', label: 'Maintenance' }, { value: 'OUT_OF_SERVICE', label: 'Out of service' }, { value: 'RESERVED', label: 'Reserved' }] },
    { name: 'effective_from', label: 'From', type: 'date' as const, required: true },
    { name: 'effective_to', label: 'Until', type: 'date' as const, nullable: true, hint: 'Blank means until further notice' },
    { name: 'reason', label: 'Details', type: 'text' as const, required: true },
  ];
  return (
    <>
      <div className="card"><div className="row"><Picker label="Room" rows={rooms} value={roomId} onChange={setRoomId} idOf={r => r.id} labelOf={r => r.room_code} required /></div></div>
      <Notice msg={msg} />
      {roomId != null && (
        <>
          {editing ? <QuickForm key={`edit-outage-${editing.id}`} title={`Edit closure for ${rooms.find(r => r.id === roomId)?.room_code ?? 'room'}`} submitLabel="Save changes" fields={fields}
            initialValues={{ ...editing }} onCancel={() => setEditing(null)} onSubmit={async b => {
              await api.patch(`/api/rooms/outages/${editing.id}`, b); await outages.reload(); setEditing(null);
              const label = rooms.find(r => r.id === roomId)?.room_code ?? 'Room'; setMsg({ kind: 'ok', text: `Closure for ${label} updated.` });
              return `Closure for ${label} updated.`;
            }} />
            : <QuickForm key="add-outage" title="Close the room for a period" submitLabel="Save" fields={fields}
              onSubmit={async b => { await api.post('/api/rooms/outages', { ...b, room_id: roomId }); await outages.reload(); return `Closure for ${rooms.find(r => r.id === roomId)?.room_code ?? 'room'} saved.`; }} />}
          <div className="card"><Table rows={outages.rows} keyOf={r => r.id} empty="No closures recorded." columns={[
            { label: 'Why', render: r => r.status.replace(/_/g, ' ').toLowerCase() }, { label: 'From', render: r => r.effective_from },
            { label: 'Until', render: r => r.effective_to ?? 'further notice' }, { label: 'Details', render: r => r.reason },
            { label: 'Actions', render: r => <button className="btn ghost small" type="button" onClick={() => { setEditing(r); setMsg(null); }}>Edit</button> },
          ]} /></div>
        </>
      )}
    </>
  );
}

function DivisionRooms({ rooms, sections, terms }: { rooms: Room[]; sections: Section[]; terms: Term[] }) {
  const [sectionId, setSectionId] = useState<number | null>(null);
  const [editing, setEditing] = useState<DivRoom | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const list = useList<DivRoom>(sectionId ? `/api/rooms/division-rooms?section_id=${sectionId}` : null);
  const termOf = (id: number) => terms.find(t => t.id === id);
  const fields = [
    { name: 'room_id', label: 'Room', type: 'select' as const, required: true, options: optionsOf(rooms, r => r.id, r => r.room_code) },
    { name: 'purpose', label: 'Used as', type: 'select' as const, required: true, options: [{ value: 'HOME_ROOM', label: 'Home classroom' }, { value: 'DEFAULT_LAB', label: 'Usual lab' }] },
    { name: 'effective_from', label: 'From', type: 'date' as const, nullable: true }, { name: 'effective_to', label: 'Until', type: 'date' as const, nullable: true },
    { name: 'reason', label: 'Reason', type: 'text' as const, nullable: true },
  ];
  const remove = async (item: DivRoom) => {
    const purpose = item.purpose === 'HOME_ROOM' ? 'home classroom' : 'usual lab';
    const room = rooms.find(r => r.id === item.room_id)?.room_code ?? String(item.room_id);
    if (!(await confirm({ title: `Remove ${purpose}?`, body: `Remove ${room} as this division's ${purpose}?`, confirmLabel: 'Remove', danger: true }))) return;
    try { await api.del(`/api/rooms/division-rooms/${item.id}`); await list.reload(); setMsg({ kind: 'ok', text: `${room} removed as ${purpose}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  return (
    <>
      {confirmDialog}
      <Notice msg={msg} />
      <div className="card"><div className="row">
        <Picker label="Division" rows={sections} value={sectionId} onChange={setSectionId} idOf={s => s.id}
          labelOf={s => `Division ${s.section_name} · ${termOf(s.term_id)?.parity ?? ''} ${termOf(s.term_id)?.start_date ?? ''}`} required />
      </div></div>
      {sectionId != null && (
        <>
          {editing ? <QuickForm key={`edit-division-room-${editing.id}`} title="Edit division room" submitLabel="Save changes" fields={fields} initialValues={{ ...editing }}
            onCancel={() => setEditing(null)} onSubmit={async b => {
              await api.patch(`/api/rooms/division-rooms/${editing.id}`, b); await list.reload(); setEditing(null);
              const room = rooms.find(r => r.id === Number(b.room_id))?.room_code ?? String(b.room_id);
              setMsg({ kind: 'ok', text: `${room} assignment updated.` }); return `${room} assignment updated.`;
            }} />
            : <QuickForm key="add-division-room" title="Set home classroom or usual lab" submitLabel="Save room assignment"
              intro={<p className="note">The timetable generator prefers the configured home classroom for this division's class sessions. Dates determine when an assignment applies.</p>}
              fields={fields} initialValues={{ purpose: 'HOME_ROOM' }}
              onSubmit={async b => { await api.post('/api/rooms/division-rooms', { ...b, section_id: sectionId }); await list.reload();
                const room = rooms.find(r => r.id === Number(b.room_id))?.room_code ?? String(b.room_id);
                return `${room} assigned as ${b.purpose === 'HOME_ROOM' ? 'home classroom' : 'usual lab'}.`; }} />}
          <div className="card"><Table rows={list.rows} keyOf={r => r.id} empty="No room set for this division." columns={[
            { label: 'Room', render: r => rooms.find(x => x.id === r.room_id)?.room_code ?? r.room_id },
            { label: 'Used as', render: r => (r.purpose === 'HOME_ROOM' ? 'Home classroom' : 'Usual lab') },
            { label: 'From', render: r => r.effective_from ?? 'start' }, { label: 'Until', render: r => r.effective_to ?? 'end' },
            { label: 'Actions', render: r => <span className="row-actions">
              <button className="btn ghost small" type="button" onClick={() => { setEditing(r); setMsg(null); }}>Edit</button>
              <button className="btn danger small" type="button" onClick={() => void remove(r)}>Delete</button>
            </span> },
          ]} /></div>
        </>
      )}
    </>
  );
}
