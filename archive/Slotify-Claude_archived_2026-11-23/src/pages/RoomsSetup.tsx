import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, QuickForm, Table, Tabs, Picker, useList, optionsOf, yesNo } from '../components/kit';
import { messageOf } from '../components/Session';

interface RoomType { id: number; type_code: string; type_name: string; supports_practical: boolean; is_active: boolean }
interface Room { id: number; room_code: string; room_name: string | null; room_type_id: number; capacity: number | null; batch_capacity: number | null;
  location: string | null; owner_dept_id: number | null; practical_approved: boolean; is_active: boolean }
interface Dept { id: number; code: string }
interface Term { id: number; parity: string; start_date: string; end_date: string }
interface Window { day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE' }
interface Outage { id: number; status: string; effective_from: string; effective_to: string | null; reason: string }
interface Section { id: number; term_id: number; section_name: string; semester_id: number }
interface DivRoom { id: number; room_id: number; purpose: string; effective_from: string | null; effective_to: string | null; reason: string | null }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export default function RoomsSetup() {
  const types = useList<RoomType>('/api/rooms/room-types');
  const rooms = useList<Room>('/api/rooms/rooms');
  const depts = useList<Dept>('/api/academic/departments');
  const terms = useList<Term>('/api/academic/terms');
  const sections = useList<Section>('/api/academic/sections');
  const [msg, setMsg] = useState<Msg | null>(null);
  const typeOf = (id: number) => types.rows.find(t => t.id === id);
  const patchRoom = async (id: number, body: Record<string, unknown>) => {
    try { await api.patch(`/api/rooms/rooms/${id}`, body); await rooms.reload(); setMsg(null); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card"><h2>Rooms</h2><p className="note">A room is used only when everything the timetable needs is recorded: capacity, availability and, for labs, approval for practicals.</p></div>
      <Notice msg={msg} />
      <Tabs tabs={[
        { key: 'rooms', label: 'Rooms', body: () => (
          <>
            <QuickForm title="Add a room" submitLabel="Add room" fields={[
              { name: 'room_code', label: 'Room code', type: 'text', required: true, placeholder: 'MB204' },
              { name: 'room_type_id', label: 'Type', type: 'select', required: true, options: optionsOf(types.rows, t => t.id, t => t.type_name) },
              { name: 'capacity', label: 'Students it seats', type: 'number' },
              { name: 'batch_capacity', label: 'Labs: batches at once', type: 'number' },
              { name: 'room_name', label: 'Name', type: 'text' },
              { name: 'location', label: 'Building or block', type: 'text' },
              { name: 'owner_dept_id', label: 'Owned by', type: 'select', options: optionsOf(depts.rows, d => d.id, d => d.code), hint: 'Leave blank if shared' },
            ]} onSubmit={async b => { await api.post('/api/rooms/rooms', b); await rooms.reload(); return 'Room added.'; }} />
            <div className="card"><Table rows={rooms.rows} keyOf={r => r.id} empty="No rooms yet. Rooms can also be imported from a sheet." columns={[
              { label: 'Room', render: r => <><b>{r.room_code}</b>{r.room_name ? <div className="note">{r.room_name}</div> : null}</> },
              { label: 'Type', render: r => typeOf(r.room_type_id)?.type_name ?? '' },
              { label: 'Seats', render: r => r.capacity ?? <span className="status WARNING">not given</span> },
              { label: 'Batches at once', render: r => r.batch_capacity ?? '—' },
              { label: 'Owner', render: r => depts.rows.find(d => d.id === r.owner_dept_id)?.code ?? 'Shared' },
              { label: 'Approved for practicals', render: r => typeOf(r.room_type_id)?.supports_practical
                ? <button className="btn secondary" type="button" onClick={() => void patchRoom(r.id, { practical_approved: !r.practical_approved })}>{r.practical_approved ? 'Yes — withdraw' : 'No — approve'}</button>
                : <span className="note">Not a lab</span> },
              { label: 'In use', render: r => <button className="btn secondary" type="button" onClick={() => void patchRoom(r.id, { is_active: !r.is_active })}>{r.is_active ? 'Yes — stop using' : 'No — use again'}</button> },
            ]} /></div>
          </>
        ) },
        { key: 'types', label: 'Room types', body: () => (
          <>
            <QuickForm title="Add a room type" submitLabel="Add type" fields={[
              { name: 'type_code', label: 'Code', type: 'text', required: true, placeholder: 'LAB' },
              { name: 'type_name', label: 'Name', type: 'text', required: true, placeholder: 'Laboratory' },
              { name: 'supports_practical', label: 'Can host practicals', type: 'checkbox' },
            ]} onSubmit={async b => { await api.post('/api/rooms/room-types', b); await types.reload(); return 'Room type added.'; }} />
            <div className="card"><Table rows={types.rows} keyOf={r => r.id} empty="No room types yet." columns={[
              { label: 'Code', render: r => r.type_code }, { label: 'Name', render: r => r.type_name }, { label: 'Practicals', render: r => yesNo(r.supports_practical) },
            ]} /></div>
          </>
        ) },
        { key: 'availability', label: 'When rooms are free', body: () => <RoomAvailability rooms={rooms.rows} terms={terms.rows} /> },
        { key: 'outages', label: 'Closures', body: () => <RoomOutages rooms={rooms.rows} /> },
        { key: 'home', label: 'Division rooms', body: () => <DivisionRooms rooms={rooms.rows} sections={sections.rows} terms={terms.rows} /> },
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
  const outages = useList<Outage>(roomId ? `/api/rooms/rooms/${roomId}/outages` : null);
  return (
    <>
      <div className="card"><div className="row"><Picker label="Room" rows={rooms} value={roomId} onChange={setRoomId} idOf={r => r.id} labelOf={r => r.room_code} required /></div></div>
      {roomId != null && (
        <>
          <QuickForm title="Close the room for a period" submitLabel="Save" fields={[
            { name: 'status', label: 'Why', type: 'select', required: true, options: [
              { value: 'UNDER_MAINTENANCE', label: 'Maintenance' }, { value: 'OUT_OF_SERVICE', label: 'Out of service' }, { value: 'RESERVED', label: 'Reserved' }] },
            { name: 'effective_from', label: 'From', type: 'date', required: true },
            { name: 'effective_to', label: 'Until', type: 'date', hint: 'Blank means until further notice' },
            { name: 'reason', label: 'Details', type: 'text', required: true },
          ]} onSubmit={async b => { await api.post('/api/rooms/outages', { ...b, room_id: roomId }); await outages.reload(); return 'Saved.'; }} />
          <div className="card"><Table rows={outages.rows} keyOf={r => r.id} empty="No closures recorded." columns={[
            { label: 'Why', render: r => r.status.replace(/_/g, ' ').toLowerCase() }, { label: 'From', render: r => r.effective_from },
            { label: 'Until', render: r => r.effective_to ?? 'further notice' }, { label: 'Details', render: r => r.reason },
          ]} /></div>
        </>
      )}
    </>
  );
}

function DivisionRooms({ rooms, sections, terms }: { rooms: Room[]; sections: Section[]; terms: Term[] }) {
  const [sectionId, setSectionId] = useState<number | null>(null);
  const list = useList<DivRoom>(sectionId ? `/api/rooms/division-rooms?section_id=${sectionId}` : null);
  const termOf = (id: number) => terms.find(t => t.id === id);
  return (
    <>
      <div className="card"><div className="row">
        <Picker label="Division" rows={sections} value={sectionId} onChange={setSectionId} idOf={s => s.id}
          labelOf={s => `Division ${s.section_name} · ${termOf(s.term_id)?.parity ?? ''} ${termOf(s.term_id)?.start_date ?? ''}`} required />
      </div></div>
      {sectionId != null && (
        <>
          <QuickForm title="Set the division's room" submitLabel="Save" fields={[
            { name: 'room_id', label: 'Room', type: 'select', required: true, options: optionsOf(rooms, r => r.id, r => r.room_code) },
            { name: 'purpose', label: 'Used as', type: 'select', required: true, options: [{ value: 'HOME_ROOM', label: 'Home classroom' }, { value: 'DEFAULT_LAB', label: 'Usual lab' }] },
            { name: 'effective_from', label: 'From', type: 'date' }, { name: 'effective_to', label: 'Until', type: 'date' },
            { name: 'reason', label: 'Reason', type: 'text' },
          ]} onSubmit={async b => { await api.post('/api/rooms/division-rooms', { ...b, section_id: sectionId }); await list.reload(); return 'Saved.'; }} />
          <div className="card"><Table rows={list.rows} keyOf={r => r.id} empty="No room set for this division." columns={[
            { label: 'Room', render: r => rooms.find(x => x.id === r.room_id)?.room_code ?? r.room_id },
            { label: 'Used as', render: r => (r.purpose === 'HOME_ROOM' ? 'Home classroom' : 'Usual lab') },
            { label: 'From', render: r => r.effective_from ?? 'start' }, { label: 'Until', render: r => r.effective_to ?? 'end' },
          ]} /></div>
        </>
      )}
    </>
  );
}
