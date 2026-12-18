import { CalendarDays, Check, ChevronDown, SlidersHorizontal, ChevronLeft, ChevronRight, ClipboardList, Link2, ListTodo, MapPin, Plus, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FormEvent, ReactNode } from 'react'
import type { Person, User } from './api'
import { civilDate, dateKey, formatDate, holidays, monthGrid, shiftDay, todayKey, weekdays } from './calendar'
import DemandActivity from './DemandActivity'
import DeleteTaskButton from './DeleteTaskButton'
import { ChatMessageLink } from './ChatMessageSource'
import MeetingOutcomes, { MeetingSourceLink } from './MeetingOutcomes'
import { useCollection } from './WorkspaceSections'
import type { Demand, Task } from './WorkspaceSections'
import { features } from './features'

export type Attendance = 'pending' | 'confirmed' | 'declined'
export type Meeting = {
  id: number; title: string; description: string; day: string; start_time: string; end_time: string
  organizer_id: number; organizer_name: string; participants: (Pick<Person, 'id' | 'name'> & { attendance: Attendance })[]
  format: 'online' | 'presencial' | null; meeting_url: string | null; location: string | null
}
type Entry = { kind: 'personal'; data: Task } | { kind: 'demands'; data: Demand } | { kind: 'meetings'; data: Meeting }
type Kind = Entry['kind']
type View = 'Dia' | 'Semana' | 'Mês' | 'Ano'
type Editor = { day?: string; time?: string; entry?: Entry; kind?: Kind }

const kinds = [
  { value: 'personal', label: 'Tarefa pessoal', icon: ListTodo },
  { value: 'demands', label: 'Tarefa delegada', icon: ClipboardList },
  { value: 'meetings', label: 'Agendar reunião', icon: Video },
] as const
const hours = Array.from({ length: 24 }, (_, index) => `${String(index).padStart(2, '0')}:00`)

function entryDay(entry: Entry) {
  return entry.kind === 'meetings' ? entry.data.day : entry.data.due_date
}

function availableKinds(user: User) {
  return kinds.filter(option => {
    if (option.value === 'personal') return features.personalTasks
    if (option.value === 'demands') return features.demands && user.role === 'admin'
    return true
  })
}

function AgendaMenu({ filters = false, children }: { filters?: boolean; children: (close: () => void) => ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && menu.current?.open) menu.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  function close() {
    if (!menu.current) return
    menu.current.open = false
    menu.current.querySelector('summary')?.focus()
  }

  return <details ref={menu} className={filters ? "agenda-filter-menu" : "agenda-create-menu"} onKeyDown={event => {
    if (event.key === 'Escape' && menu.current?.open) { event.preventDefault(); close() }
  }}>
    {filters
      ? <summary className="agenda-filter-trigger" aria-label="Filtros da agenda"><SlidersHorizontal size={17} /><span>Filtros</span></summary>
      : <summary className="agenda-create-trigger" aria-label="Adicionar à agenda"><Plus size={21} /><span>Criar</span><ChevronDown size={15} /></summary>}
    <div className={filters ? 'agenda-filter-options' : 'agenda-create-options'}>{children(close)}</div>
  </details>
}

function CalendarEditor({ editor, user, directory, busy, error, close, save, cancel, respond, remove }: {
  editor: Editor; user: User; directory: Person[]; busy: boolean; error: string; close: () => void;
  save: (kind: Kind, data: Record<string, unknown>) => Promise<void>; cancel: (id: number) => Promise<void>;
  respond: (id: number, attendance: Attendance) => Promise<void>;
  remove: (kind: 'personal' | 'demands', id: number) => Promise<void>;
}) {
  const entry = editor.entry
  const [kind, setKind] = useState<Kind>(entry?.kind ?? editor.kind ?? (editor.time || !features.personalTasks ? 'meetings' : 'personal'))
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [showOutcomes, setShowOutcomes] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const meeting = entry?.kind === 'meetings' ? entry.data : undefined
  const [format, setFormat] = useState<Meeting['format']>(meeting ? meeting.format : 'online')
  const demand = entry?.kind === 'demands' ? entry.data : undefined
  const canEdit = !entry || entry.kind === 'personal' || (entry.kind === 'demands' && user.role === 'admin') || meeting?.organizer_id === user.id
  const defaultDate = entry ? entryDay(entry) ?? '' : editor.day ?? ''
  const start = meeting?.start_time ?? editor.time ?? '09:00'
  const end = meeting?.end_time ?? (start === '23:00' ? '23:30' : hours[Number(start.slice(0, 2)) + 1])
  const eligible = directory.filter(person => person.role === 'corporate' && (!demand?.source_is_private || person.id === demand.assignee_id))

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLInputElement>('input[name="title"]')?.focus()
    return () => dialog?.close()
  }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const data: Record<string, unknown> = Object.fromEntries(fields)
    if (kind === 'meetings') {
      data.participant_ids = fields.getAll('participant_ids').map(Number)
      if (format) data.format = format
    }
    if (kind === 'demands') data.assignee_id = Number(fields.get('assignee_id'))
    void save(kind, data)
  }

  return (
    <dialog ref={ref} className="agenda-dialog" aria-labelledby="calendar-editor-title" onCancel={event => { event.preventDefault(); close() }}>
      <header className="agenda-dialog-header">
        <h2 id="calendar-editor-title" className="text-xl font-bold wrap-anywhere">{entry ? (canEdit ? 'Editar item' : entry.data.title) : 'Criar na agenda'}</h2>
        <button className="secondary-button shrink-0" aria-label="Fechar" onClick={close}><X size={18} aria-hidden="true" /></button>
      </header>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {demand?.source_message_id != null && <ChatMessageLink id={demand.source_message_id} privateSource={Boolean(demand.source_is_private)} />}
      {demand?.source_meeting_id != null && <MeetingSourceLink id={demand.source_meeting_id} />}
      {meeting && <div className="meeting-detail-nav" role="group" aria-label="Detalhes da reunião">
        <button type="button" className="secondary-button" aria-pressed={!showOutcomes} onClick={() => setShowOutcomes(false)}>Dados da reunião</button>
        <button type="button" className="secondary-button" aria-pressed={showOutcomes} onClick={() => setShowOutcomes(true)}>Presença, decisões e encaminhamentos</button>
      </div>}
      <div hidden={showOutcomes}>
      {canEdit ? (
        <form className="mt-5 grid gap-4" onSubmit={submit}>
          {!entry && availableKinds(user).length > 1 && <div className="agenda-kind-picker" role="group" aria-label="Tipo de item">
            {availableKinds(user).map(({ value, label }) => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>)}
          </div>}
          <label className="form-label">Título<input name="title" className="form-input" maxLength={160} defaultValue={entry?.data.title} required /></label>
          {kind === 'meetings' ? (
            <>
              <label className="form-label">Data<input name="day" type="date" className="form-input" defaultValue={defaultDate || todayKey()} required /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="form-label">Início<input name="start_time" type="time" className="form-input" defaultValue={start} required /></label>
                <label className="form-label">Fim<input name="end_time" type="time" className="form-input" defaultValue={end} required /></label>
              </div>
              <label className="form-label">Formato<select className="form-input" value={format ?? ''} onChange={event => setFormat((event.target.value || null) as Meeting['format'])}>
                {meeting?.format === null && <option value="">Formato ainda não definido</option>}
                <option value="online">Online</option><option value="presencial">Presencial</option>
              </select></label>
              {format === 'online' && <label className="form-label">Link da reunião<input name="meeting_url" type="url" className="form-input" maxLength={2048} defaultValue={meeting?.meeting_url ?? ''} placeholder="https://…" required /></label>}
              {format === 'presencial' && <label className="form-label">Local (opcional)<input name="location" className="form-input" maxLength={240} defaultValue={meeting?.location ?? ''} placeholder="Sala ou endereço" /></label>}
              {meeting?.meeting_url && format === 'online' && <a className="w-fit text-sm font-semibold text-cobalt underline" href={meeting.meeting_url} target="_blank" rel="noopener noreferrer">Abrir link da reunião</a>}
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-semibold">Participantes</legend>
                {directory.filter(person => person.id !== user.id).map(person => <label className="flex items-center gap-2 text-sm" key={person.id}><input type="checkbox" name="participant_ids" value={person.id} defaultChecked={meeting?.participants.some(member => person.id === member.id)} />{person.name}</label>)}
                {meeting?.participants.filter(person => !directory.some(member => person.id === member.id)).map(person => <label className="flex items-center gap-2 text-sm" key={person.id}><input type="checkbox" name="participant_ids" value={person.id} defaultChecked />{person.name} (inativo)</label>)}
                {!directory.some(person => person.id !== user.id) && !meeting?.participants.length && <p className="text-sm text-muted">Nenhum outro usuário disponível.</p>}
              </fieldset>
            </>
          ) : <label className="form-label">Prazo (opcional)<input name="due_date" type="date" className="form-input" defaultValue={defaultDate} /></label>}
          {kind === 'demands' && <label className="form-label">Responsável<select name="assignee_id" className="form-input" defaultValue={demand?.assignee_id ?? ''} required>
            <option value="" disabled>Selecione um colaborador</option>
            {eligible.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            {demand?.assignee_id && !eligible.some(person => person.id === demand.assignee_id) && <option value={demand.assignee_id}>{demand.assignee_name} (inativo)</option>}
          </select></label>}
          <label className="form-label">Descrição (opcional)<textarea className="form-input" name="description" rows={3} maxLength={2000} defaultValue={entry?.data.description} /></label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {entry && entry.kind !== 'meetings' && <div className="mr-auto">
              <DeleteTaskButton kind={entry.kind} title={entry.data.title} busy={busy} onDelete={() => remove(entry.kind, entry.data.id)} />
            </div>}
            {meeting && <button type="button" className="secondary-button mr-auto text-danger" disabled={busy} onClick={() => setConfirmCancel(!confirmCancel)}>Cancelar reunião</button>}
            <button className="primary-button" disabled={busy}>{entry ? 'Salvar alterações' : 'Criar'}</button>
          </div>
          {meeting && confirmCancel && <div className="rounded-lg border border-danger-border p-3"><p className="text-sm">Cancelar esta reunião para todos os participantes?</p><button type="button" className="secondary-button mt-2 text-danger" disabled={busy} onClick={() => void cancel(meeting.id)}>Confirmar cancelamento</button></div>}
        </form>
      ) : (
        <dl className="demand-panel-meta">
          {meeting && <><div><dt>Horário</dt><dd>{meeting.start_time}–{meeting.end_time}</dd></div><div><dt>Organização</dt><dd>{meeting.organizer_name}</dd></div><div><dt>Participantes</dt><dd>{meeting.participants.map(person => person.name).join(', ') || 'Nenhum'}</dd></div>
            {meeting.format && <div><dt>Formato</dt><dd>{meeting.format === 'online' ? 'Online' : 'Presencial'}</dd></div>}
            {meeting.location && <div className="col-span-full"><dt>Local</dt><dd>{meeting.location}</dd></div>}
            {meeting.meeting_url && <div className="col-span-full"><dt>Videochamada</dt><dd><a className="flex w-fit items-center gap-2 text-cobalt underline" href={meeting.meeting_url} target="_blank" rel="noopener noreferrer"><Link2 size={16} aria-hidden="true" /> Abrir link da reunião</a></dd></div>}
          </>}
          {demand && <div><dt>Responsável</dt><dd>{demand.assignee_name ?? 'Sem responsável'}</dd></div>}
          <div><dt>{meeting ? 'Data' : 'Prazo'}</dt><dd>{defaultDate ? formatDate(defaultDate, { dateStyle: 'long' }) : 'Sem prazo'}</dd></div>
          {entry?.data.description && <div className="col-span-full"><dt>Descrição</dt><dd className="whitespace-pre-wrap">{entry.data.description}</dd></div>}
        </dl>
      )}
      {demand && <DemandActivity key={demand.id} demand={demand} />}
      </div>
      {meeting && <div hidden={!showOutcomes}>
        <MeetingOutcomes meeting={meeting} user={user} directory={directory} attendanceBusy={busy}
          respond={attendance => respond(meeting.id, attendance)} />
      </div>}
    </dialog>
  )
}

export default function Agenda({ calendarSlot, user, directory, meetingId, clearItemLink }: {
  calendarSlot: HTMLDivElement | null; user: User; directory: Person[]; meetingId: number | null; clearItemLink: () => void;
}) {
  const [view, setView] = useState<View>('Mês')
  const [selectedDay, setCursor] = useState(todayKey)
  const [team, setTeam] = useState(false)
  const [person, setPerson] = useState('all')
  const [showHolidays, setShowHolidays] = useState(true)
  const [showDone, setShowDone] = useState(true)
  const [showUndated, setShowUndated] = useState(false)
  const [localEditor, setEditor] = useState<Editor | null>(null)
  const [feedback, setFeedback] = useState('')
  const hasTasks = features.personalTasks || features.demands
  const personal = useCollection<Task>('personal', true, undefined, features.personalTasks)
  const demands = useCollection<Demand>('demands', true, undefined, features.demands)
  const meetings = useCollection<Meeting>('meetings', true)
  const linkedMeeting = meetings.items.find(meeting => meeting.id === meetingId)
  const editingMeeting = localEditor?.entry?.kind === 'meetings'
  const openedMeeting = linkedMeeting ?? (editingMeeting ? meetings.items.find(meeting => meeting.id === localEditor.entry?.data.id) : undefined)
  const editor = openedMeeting ? { entry: { kind: 'meetings' as const, data: openedMeeting } }
    : editingMeeting || meetingId !== null ? null : localEditor
  const collections = { personal, demands, meetings }
  const busy = personal.busy || demands.busy || meetings.busy
  const loading = personal.loading || demands.loading || meetings.loading
  const error = personal.error || demands.error || meetings.error
  const today = todayKey()
  const cursor = linkedMeeting?.day ?? selectedDay
  const date = civilDate(cursor)
  const year = date.getUTCFullYear()
  const holidayMap = useMemo(() => ({ ...holidays(year - 1), ...holidays(year), ...holidays(year + 1) }), [year])
  const visibleDemands = demands.items.filter(task => team ? person === 'all' || String(task.assignee_id) === person : task.assignee_id === user.id)
  const entries: Entry[] = [
    ...(features.personalTasks && !team ? personal.items.map(data => ({ kind: 'personal' as const, data })) : []),
    ...(features.demands ? visibleDemands.map(data => ({ kind: 'demands' as const, data })) : []),
    ...(!team ? meetings.items.map(data => ({ kind: 'meetings' as const, data })) : []),
  ].filter(entry => showDone || entry.kind === 'meetings' || entry.data.status !== 'concluída')
  const dates = new Map<string, Entry[]>()
  const undated: Entry[] = []
  for (const entry of entries) {
    const day = entryDay(entry)
    if (!day) undated.push(entry)
    else dates.set(day, [...(dates.get(day) ?? []), entry])
  }
  const weekStart = shiftDay(cursor, -date.getUTCDay())
  const period = view === 'Dia' ? formatDate(cursor, { dateStyle: 'full' }) : view === 'Semana'
    ? `${formatDate(weekStart, { day: 'numeric', month: 'short' })} – ${formatDate(shiftDay(weekStart, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
    : view === 'Mês' ? formatDate(cursor, { month: 'long', year: 'numeric' }) : String(year)

  function navigate(direction: number) {
    if (view === 'Dia' || view === 'Semana') setCursor(shiftDay(cursor, direction * (view === 'Dia' ? 1 : 7)))
    else {
      date.setUTCDate(1)
      date.setUTCMonth(date.getUTCMonth() + direction * (view === 'Ano' ? 12 : 1))
      setCursor(dateKey(date))
    }
  }

  function closeEditor(day?: string) {
    const nextDay = day ?? linkedMeeting?.day
    if (nextDay) setCursor(nextDay)
    if (linkedMeeting) {
      clearItemLink()
    }
    setEditor(null)
  }

  async function save(kind: Kind, data: Record<string, unknown>) {
    if (await collections[kind].save(data, editor?.entry?.data.id)) {
      const nextDay = kind === 'meetings' ? data.day : data.due_date
      if (kind === 'demands' && user.role === 'admin') { setTeam(true); setPerson(String(data.assignee_id)) }
      else setTeam(false)
      closeEditor(typeof nextDay === 'string' && nextDay ? nextDay : undefined)
      setFeedback('Item salvo na agenda.')
    }
  }

  function chip(entry: Entry) {
    const { kind, data } = entry
    const complete = kind !== 'meetings' && entry.data.status === 'concluída'
    const canCheck = kind === 'personal' || (kind === 'demands' && (user.role === 'admin' || entry.data.assignee_id === user.id))
    return <div className="agenda-item" data-kind={kind} data-done={complete} key={`${kind}-${data.id}`}>
      {canCheck && <button type="button" className="agenda-check" aria-label={`${complete ? 'Reabrir' : 'Concluir'} ${data.title}`} aria-pressed={complete} title={complete ? 'Reabrir tarefa' : 'Concluir tarefa'} disabled={busy} onClick={() => void collections[kind].save({ status: complete ? 'pendente' : 'concluída' }, data.id)}><Check size={13} /></button>}
      <button className="agenda-item-title" title={data.title} onClick={() => setEditor({ entry })}>
        {kind === 'meetings' && <>{entry.data.format === 'presencial' ? <MapPin size={14} aria-hidden="true" /> : <Video size={14} aria-hidden="true" />}<time>{entry.data.start_time}</time></>}
        <span>{data.title}</span>
      </button>
    </div>
  }

  function holiday(day: string) {
    return showHolidays && holidayMap[day] ? <span className="agenda-holiday" title={holidayMap[day]}>{holidayMap[day]}</span> : null
  }

  function month(day: string, mini: boolean, sidebar = false) {
    return <div className={mini ? 'agenda-mini-grid' : 'agenda-month-grid'}>
      {weekdays.map(label => <span className="agenda-weekday" key={label}>{sidebar ? label[0] : label}</span>)}
      {monthGrid(day).map(cell => {
        const outside = cell.slice(0, 7) !== day.slice(0, 7)
        const items = dates.get(cell) ?? []
        const dayLabel = formatDate(cell, { weekday: 'long', day: 'numeric', month: 'long' })
        if (mini) return outside ? <span key={cell} /> : <button className="agenda-mini-day" key={cell} data-selected={sidebar && cell === cursor} data-holiday={showHolidays && Boolean(holidayMap[cell])} data-items={Boolean(items.length)} aria-current={cell === today ? 'date' : undefined} title={showHolidays && holidayMap[cell] ? holidayMap[cell] : dayLabel} aria-label={`${dayLabel}${items.length ? `, ${items.length} itens` : ''}${showHolidays && holidayMap[cell] ? `, ${holidayMap[cell]}` : ''}`} onClick={() => { setCursor(cell); setView('Dia') }}>{Number(cell.slice(-2))}</button>
        return <section className="agenda-day-cell" key={cell} data-outside={outside}>
          <button className="agenda-date" aria-current={cell === today ? 'date' : undefined} aria-label={`Criar em ${dayLabel}`} title={`Criar em ${dayLabel}`} onClick={() => setEditor({ day: cell })}>{Number(cell.slice(-2))}</button>
          {(items.length > 0 || (showHolidays && holidayMap[cell])) && <button className="agenda-day-summary" aria-label={`Ver ${dayLabel}, ${items.length} itens`} onClick={() => { setCursor(cell); setView('Dia') }}>•••</button>}
          {holiday(cell)}
          {items.slice(0, 3).map(chip)}
          {items.length > 3 && <button className="agenda-more" onClick={() => { setCursor(cell); setView('Dia') }}>Mais {items.length - 3}</button>}
        </section>
      })}
    </div>
  }

  function timedDay(day: string) {
    const items = dates.get(day) ?? []
    const appointments = items.filter(entry => entry.kind === 'meetings')
    return <section className="agenda-timed-day" key={day} aria-label={formatDate(day, { dateStyle: 'full' })}>
      <header>
        <button className="agenda-date" aria-current={day === today ? 'date' : undefined} onClick={() => setEditor({ day })} aria-label={`Criar em ${formatDate(day, { dateStyle: 'long' })}`}>{Number(day.slice(-2))}</button>
        <span>{weekdays[civilDate(day).getUTCDay()]}</span>
      </header>
      <div className="agenda-all-day">{holiday(day)}{items.filter(entry => entry.kind !== 'meetings').map(chip)}</div>
      {hours.map(hour => <div className="agenda-hour" key={hour}>
        <button aria-label={`Criar reunião em ${formatDate(day, { dateStyle: 'long' })} às ${hour}`} onClick={() => setEditor({ day, time: hour })}>{hour}<Plus size={13} aria-hidden="true" /></button>
        {appointments.filter(entry => entry.data.start_time.startsWith(hour.slice(0, 2))).map(chip)}
      </div>)}
    </section>
  }

  return <section className="agenda-workspace" aria-labelledby="agenda-title">
    <h1 id="agenda-title" className="sr-only">Agenda</h1>
    {calendarSlot && createPortal(<>
      <div className="sidebar-month-heading">
        <button className="first-letter:uppercase" onClick={() => setView('Mês')}>{formatDate(cursor, { month: 'long', year: 'numeric' })}</button>
        {[-1, 1].map(step => <button key={step} aria-label={step < 0 ? 'Mês anterior' : 'Próximo mês'} onClick={() => {
          const first = civilDate(cursor)
          first.setUTCMonth(first.getUTCMonth() + step, 1)
          setCursor(dateKey(first))
          setView('Mês')
        }}>{step < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</button>)}
      </div>
      {month(cursor, true, true)}
    </>, calendarSlot)}
    <header className="agenda-toolbar">
      <div className="agenda-period-controls">
        {availableKinds(user).length > 1 ? (
          <AgendaMenu>{close => availableKinds(user).map(({ value, label, icon: Icon }) => <button type="button" key={value} onClick={() => { close(); setEditor({ kind: value }) }}><Icon size={18} aria-hidden="true" />{label}</button>)}</AgendaMenu>
        ) : (
          <button type="button" className="agenda-create-trigger agenda-create-menu" aria-label="Agendar reunião" onClick={() => setEditor({ kind: 'meetings' })}><Plus size={21} /><span>Criar</span></button>
        )}
        <button className="secondary-button" onClick={() => setCursor(today)}>Hoje</button>
        <button className="agenda-icon-button" aria-label="Período anterior" onClick={() => navigate(-1)}><ChevronLeft size={19} /></button>
        <button className="agenda-icon-button" aria-label="Próximo período" onClick={() => navigate(1)}><ChevronRight size={19} /></button>
        <h2 className="agenda-period-label first-letter:uppercase" aria-live="polite">{period}</h2>
      </div>
      <div className="agenda-actions">
        <select className="form-input" aria-label="Visualização da agenda" value={view} onChange={event => setView(event.target.value as View)}>{(['Dia', 'Semana', 'Mês', 'Ano'] as const).map(value => <option key={value}>{value}</option>)}</select>
        <AgendaMenu filters>{() => <>
        {user.role === 'admin' && features.demands && <><select className="form-input" aria-label="Escopo da agenda" value={team ? 'team' : 'mine'} onChange={event => setTeam(event.target.value === 'team')}><option value="mine">Minha agenda</option><option value="team">Demandas da equipe</option></select>
          {team && <select className="form-input" aria-label="Responsável" value={person} onChange={event => setPerson(event.target.value)}><option value="all">Toda a equipe</option><option value="null">Sem responsável</option>{directory.filter(member => member.role === 'corporate').map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select>}</>}
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={showHolidays} onChange={event => setShowHolidays(event.target.checked)} /> Feriados</label>
        {hasTasks && <label className="flex items-center gap-1.5"><input type="checkbox" checked={showDone} onChange={event => setShowDone(event.target.checked)} /> Concluídas</label>}
        </>}</AgendaMenu>
        {hasTasks && <button className="agenda-undated-toggle" type="button" aria-expanded={showUndated} aria-label="Sem prazo" aria-controls="agenda-undated" onClick={() => setShowUndated(open => !open)}><CalendarDays size={16} aria-hidden="true" /> <span>Sem prazo</span> <span className="agenda-undated-count">{undated.length}</span></button>}
      </div>
    </header>
    <p className="sr-only" role="status">{feedback}</p>
    {loading && <p className="agenda-feedback text-muted" role="status">Carregando itens…</p>}
    {error && !editor && <p className="agenda-feedback text-danger" role="alert">{error}</p>}
    {meetingId !== null && !meetings.loading && !meetings.error && !linkedMeeting && <p className="agenda-feedback text-muted" role="status">Reunião não encontrada.</p>}
    <div className="agenda-content" data-undated={hasTasks && showUndated}>
      {hasTasks && <aside id="agenda-undated" className="agenda-undated" aria-labelledby="agenda-undated-title" hidden={!showUndated}>
        <h3 id="agenda-undated-title" className="font-semibold">Sem prazo</h3>
        {undated.length ? undated.map(chip) : <p className="text-sm text-muted">Nenhuma tarefa sem prazo.</p>}
      </aside>}
      <div className="agenda-calendar" role="region" aria-label={`Calendário ${view.toLowerCase()}`} tabIndex={0}>
        {view === 'Mês' && month(cursor, false)}
        {view === 'Ano' && <div className="agenda-year">{Array.from({ length: 12 }, (_, index) => {
          const first = `${year}-${String(index + 1).padStart(2, '0')}-01`
          return <section className="agenda-mini-month" key={first}><h3><button className="capitalize font-semibold" onClick={() => { setCursor(first); setView('Mês') }}>{formatDate(first, { month: 'long' })}</button></h3>{month(first, true)}</section>
        })}</div>}
        {(view === 'Dia' || view === 'Semana') && <div className="agenda-time-grid" data-week={view === 'Semana'}>{(view === 'Dia' ? [cursor] : Array.from({ length: 7 }, (_, index) => shiftDay(weekStart, index))).map(timedDay)}</div>}
      </div>
    </div>
    {editor && <CalendarEditor key={editor.entry ? `${editor.entry.kind}-${editor.entry.data.id}` : 'new'} editor={editor} user={user} directory={directory} busy={busy} error={error} close={() => closeEditor()} save={save}
      respond={async (id, attendance) => { await meetings.save({ attendance }, id) }}
      remove={async (kind, id) => {
        if (await collections[kind].save(undefined, id, 'DELETE')) {
          closeEditor()
          setFeedback(kind === 'personal' ? 'Tarefa excluída.' : 'Demanda excluída.')
        }
      }}
      cancel={async id => { if (await meetings.save(undefined, id, 'DELETE')) { closeEditor(); setFeedback('Reunião cancelada.') } }} />}
  </section>
}
