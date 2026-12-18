import { CalendarDays, ClipboardList, ListChecks, UsersRound } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Attendance, Meeting } from './Agenda'
import type { Person, User } from './api'
import { formatDate, timeZone } from './calendar'
import { useCollection } from './WorkspaceSections'
import { features } from './features'

type MeetingNote = {
  id: number; kind: 'decision' | 'followup'; title: string; body: string; author_name: string; created_at: number
  demand_id: number | null; assignee_name: string | null; due_date: string | null
}

const attendanceLabels: Record<Attendance, string> = {
  pending: 'Aguardando resposta',
  confirmed: 'Presença confirmada',
  declined: 'Convite recusado',
}
const noteDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone })

export function MeetingSourceLink({ id }: { id: number }) {
  return <a className="mt-4 inline-flex w-fit items-center gap-2 text-sm font-semibold text-cobalt underline" href={`#agenda/${id}`}>
    <CalendarDays size={16} aria-hidden="true" /> Abrir reunião de origem
  </a>
}

export default function MeetingOutcomes({ meeting, user, directory, attendanceBusy, respond }: {
  meeting: Meeting; user: User; directory: Person[]; attendanceBusy: boolean; respond: (attendance: Attendance) => Promise<void>;
}) {
  const { items, loading, busy, error, save } = useCollection<MeetingNote>(`meetings/${meeting.id}/notes`, true)
  const [converting, setConverting] = useState<number | null>(null)
  const organizer = meeting.organizer_id === user.id
  const invitation = meeting.participants.find(person => person.id === user.id)
  const decisions = items.filter(note => note.kind === 'decision')
  const followups = items.filter(note => note.kind === 'followup')
  const assignees = directory.filter(person => person.role === 'corporate')

  async function addNote(event: FormEvent<HTMLFormElement>, kind: MeetingNote['kind']) {
    event.preventDefault()
    const form = event.currentTarget
    const data = Object.fromEntries(new FormData(form))
    if (await save({ ...data, kind })) form.reset()
  }

  async function convert(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    if (await save({ assignee_id: Number(fields.get('assignee_id')), due_date: fields.get('due_date') }, id)) setConverting(null)
  }

  return <div className="meeting-outcomes">
    <section aria-labelledby="meeting-attendance-title">
      <h3 id="meeting-attendance-title"><UsersRound size={18} aria-hidden="true" /> Presença</h3>
      {invitation && <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="secondary-button" aria-pressed={invitation.attendance === 'confirmed'}
          disabled={attendanceBusy || invitation.attendance === 'confirmed'} onClick={() => void respond('confirmed')}>Confirmar presença</button>
        <button type="button" className="secondary-button" aria-pressed={invitation.attendance === 'declined'}
          disabled={attendanceBusy || invitation.attendance === 'declined'} onClick={() => void respond('declined')}>Recusar convite</button>
      </div>}
      {meeting.participants.length > 0 ? <ul className="meeting-attendance-list">
        {meeting.participants.map(person => <li key={person.id}>
          <span className="wrap-anywhere">{person.name}{person.id === user.id ? ' (você)' : ''}</span>
          <span data-attendance={person.attendance}>{attendanceLabels[person.attendance]}</span>
        </li>)}
      </ul> : <p className="mt-2 text-sm text-muted">Nenhum convidado.</p>}
    </section>
    {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    {loading && <p className="text-sm text-muted" role="status">Carregando registros da reunião…</p>}
    <section aria-labelledby="meeting-decisions-title">
      <h3 id="meeting-decisions-title"><ListChecks size={18} aria-hidden="true" /> Decisões</h3>
      {organizer && <form className="mt-3 grid gap-2" onSubmit={event => void addNote(event, 'decision')}>
        <label className="form-label">Nova decisão<textarea className="form-input" name="body" rows={2} maxLength={2000} required readOnly={busy} /></label>
        <button type="submit" className="primary-button justify-self-end" disabled={loading || busy}>Registrar decisão</button>
      </form>}
      {!loading && !error && decisions.length === 0 && <p className="mt-3 text-sm text-muted">Nenhuma decisão registrada.</p>}
      {decisions.length > 0 && <ul className="demand-activity-list">
        {decisions.map(note => <li key={note.id}>
          <NoteMeta note={note} />
          <p className="whitespace-pre-wrap wrap-anywhere">{note.body}</p>
        </li>)}
      </ul>}
    </section>
    <section aria-labelledby="meeting-followups-title">
      <h3 id="meeting-followups-title"><ClipboardList size={18} aria-hidden="true" /> Encaminhamentos</h3>
      {organizer && <form className="mt-3 grid gap-2" onSubmit={event => void addNote(event, 'followup')}>
        <label className="form-label">Título do encaminhamento<input className="form-input" name="title" maxLength={160} required readOnly={busy} /></label>
        <label className="form-label">Detalhes (opcional)<textarea className="form-input" name="body" rows={2} maxLength={2000} readOnly={busy} /></label>
        <button type="submit" className="primary-button justify-self-end" disabled={loading || busy}>Registrar encaminhamento</button>
      </form>}
      {!loading && !error && followups.length === 0 && <p className="mt-3 text-sm text-muted">Nenhum encaminhamento registrado.</p>}
      {followups.length > 0 && <ul className="demand-activity-list">
        {followups.map(note => <li key={note.id}>
          <NoteMeta note={note} />
          <p className="font-semibold wrap-anywhere">{note.title}</p>
          {note.body && <p className="whitespace-pre-wrap wrap-anywhere">{note.body}</p>}
          {features.demands && (note.demand_id !== null ? <div className="mt-2">
            <a className="font-semibold text-cobalt underline" href={`#demandas/${note.demand_id}`}>Abrir demanda vinculada</a>
            <p className="mt-1 text-xs text-muted">
              {note.assignee_name ?? 'Sem responsável'}{note.due_date && <> · <time dateTime={note.due_date}>{formatDate(note.due_date, { dateStyle: 'short' })}</time></>}
            </p>
          </div> : user.role === 'admin' && (
            converting === note.id ? <form className="meeting-conversion-form" onSubmit={event => void convert(event, note.id)}>
              <label className="form-label">Responsável<select className="form-input" name="assignee_id" defaultValue="" required disabled={busy}>
                <option value="" disabled>Selecione um colaborador</option>
                {assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select></label>
              <label className="form-label">Prazo<input className="form-input" type="date" name="due_date" required readOnly={busy} /></label>
              <p className="text-xs text-muted">A demanda ficará visível aos participantes e ao responsável.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="secondary-button" disabled={busy} onClick={() => setConverting(null)}>Cancelar</button>
                <button type="submit" className="primary-button" disabled={busy || assignees.length === 0}>Criar demanda</button>
              </div>
            </form> : <button type="button" className="secondary-button mt-2" disabled={busy} onClick={() => setConverting(note.id)}>Transformar em demanda</button>
          ))}
        </li>)}
      </ul>}
    </section>
  </div>
}

function NoteMeta({ note }: { note: MeetingNote }) {
  return <div className="demand-activity-meta">
    <strong>{note.author_name}</strong>
    <time dateTime={new Date(note.created_at).toISOString()}>{noteDate.format(note.created_at)}</time>
  </div>
}
