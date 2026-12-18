import { ArrowUpRight, CalendarClock, ClipboardList, ClockAlert, ListTodo, UsersRound } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Meeting } from './Agenda'
import type { Person, User } from './api'
import { formatDate, timeZone, todayKey } from './calendar'
import { useCollection } from './WorkspaceSections'
import type { Demand, Task } from './WorkspaceSections'
import { features } from './features'

const clock = new Intl.DateTimeFormat('pt-BR', {
  timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

type DayItem = { href: string; title: string; detail: string; done?: boolean }

function DayGroup({ title, icon: Icon, items, empty, loading, error }: {
  title: string; icon: LucideIcon; items: DayItem[]; empty: string; loading: boolean; error: string;
}) {
  return (
    <section className="my-day-group">
      <h2 className="my-day-group-heading">
        <span className="day-icon"><Icon size={19} aria-hidden="true" /></span>
        <span>{title}</span>
        {!loading && !error && <span className="day-count">{items.length}</span>}
      </h2>
      {loading ? <p className="my-day-feedback" role="status">Carregando…</p>
        : error ? <p className="my-day-feedback text-danger" role="alert">{error}</p>
        : items.length === 0 ? <p className="my-day-feedback">{empty}</p>
        : <ul className="my-day-items">
          {items.map(item => (
            <li key={item.href}>
              <a className="my-day-item" data-done={item.done || undefined} href={item.href}>
                <span className="min-w-0">
                  <span className="my-day-item-title">{item.title}</span>
                  <span className="my-day-item-detail">{item.detail}</span>
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>}
    </section>
  )
}

export default function MyDay({ user, directory, assignee, onAssigneeChange }: {
  user: User; directory: Person[]; assignee: string; onAssigneeChange: (value: string) => void;
}) {
  const meetings = useCollection<Meeting>('meetings', true)
  const demands = useCollection<Demand>('demands', true, undefined, features.demands)
  const personal = useCollection<Task>('personal', true, undefined, features.personalTasks)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const updateClock = () => setNow(new Date())
    const timer = window.setInterval(updateClock, 15_000)
    document.addEventListener('visibilitychange', updateClock)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updateClock)
    }
  }, [])

  const today = todayKey(now)
  const currentTime = clock.format(now)
  const admin = user.role === 'admin'
  const visibleDemands = demands.items.filter(demand => demand.status !== 'concluída' && (
    admin ? assignee === 'all' || assignee === String(demand.assignee_id) : demand.assignee_id === user.id
  ))
  const nextMeeting = meetings.items
    .filter(meeting => meeting.day > today || (meeting.day === today && `${meeting.start_time}:00` >= currentTime))
    .sort((first, second) => first.day.localeCompare(second.day) || first.start_time.localeCompare(second.start_time))[0]

  const people = new Map(directory.filter(person => person.role === 'corporate').map(person => [person.id, person.name]))
  for (const { assignee_id, assignee_name } of demands.items) {
    if (assignee_id !== null && assignee_name && !people.has(assignee_id)) people.set(assignee_id, assignee_name)
  }
  const assignees = [...people].sort(([, first], [, second]) => first.localeCompare(second, 'pt-BR'))

  function demandLink(demand: Demand, detail: string): DayItem {
    return {
      href: `#demandas/${demand.id}`,
      title: demand.title,
      detail: admin ? `${detail} · ${demand.assignee_name ?? 'Sem responsável'}` : detail,
    }
  }

  const dueToday = visibleDemands.filter(demand => demand.due_date === today)
    .map(demand => demandLink(demand, 'Vence hoje'))
  const overdue = visibleDemands
    .filter((demand): demand is Demand & { due_date: string } => demand.due_date !== null && demand.due_date < today)
    .sort((first, second) => first.due_date.localeCompare(second.due_date))
    .map(demand => demandLink(demand, `Prazo ${formatDate(demand.due_date, { dateStyle: 'short' })}`))
  const personalToday = personal.items.filter(task => task.due_date === today)
    .sort((first, second) => Number(first.status === 'concluída') - Number(second.status === 'concluída'))
    .map(task => ({
      href: `#tarefas-pessoais/${task.id}`, title: task.title, done: task.status === 'concluída',
      detail: `${task.status[0].toLocaleUpperCase('pt-BR')}${task.status.slice(1)}`,
    }))
  const firstName = user.name.split(/\s+/)[0]

  return (
    <section className="my-day" aria-labelledby="my-day-title">
      <header className="my-day-heading">
        <div className="min-w-0">
          <h1 id="my-day-title">Meu dia</h1>
          <p className="day-greeting">Olá, {firstName} <span aria-hidden="true">·</span> <time dateTime={today}>{formatDate(today, { dateStyle: 'full' })}</time></p>
        </div>
        {admin && features.demands && <label className="day-filter">
          <UsersRound size={16} aria-hidden="true" />
          <span className="sr-only">Responsável pelas demandas</span>
          <select className="form-input" value={assignee} onChange={event => onAssigneeChange(event.target.value)}>
            <option value="all">Toda a equipe</option>
            <option value="null">Sem responsável</option>
            {assignees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
      </header>
      <div className="day-panel">
        {nextMeeting && !meetings.error ? (
          <a className="next-meeting" href={`#agenda/${nextMeeting.id}`}>
            <span className="meeting-date" aria-hidden="true">
              <span>{formatDate(nextMeeting.day, { month: 'short' }).replace('.', '')}</span>
              <strong>{nextMeeting.day.slice(-2)}</strong>
            </span>
            <span className="meeting-summary">
              <span className="meeting-label">Próxima reunião</span>
              <strong>{nextMeeting.title}</strong>
              <span className="meeting-time">
                {nextMeeting.day === today ? 'Hoje' : formatDate(nextMeeting.day, { dateStyle: 'short' })} · {nextMeeting.start_time}–{nextMeeting.end_time}
                {nextMeeting.format && (nextMeeting.format === 'online' ? ' · Online' : ' · Presencial')}
              </span>
            </span>
            <span className="meeting-link"><span>Ver na agenda</span><ArrowUpRight size={17} aria-hidden="true" /></span>
          </a>
        ) : (
          <div className="next-meeting">
            <span className="meeting-date"><CalendarClock size={24} aria-hidden="true" /></span>
            <div className="meeting-summary">
              <span className="meeting-label">Próxima reunião</span>
              <p role={meetings.error ? 'alert' : 'status'}>{meetings.error || (meetings.loading ? 'Carregando…' : 'Nenhuma reunião futura.')}</p>
            </div>
            <a className="meeting-link" href="#agenda" aria-label="Abrir agenda"><span>Abrir agenda</span><ArrowUpRight size={17} aria-hidden="true" /></a>
          </div>
        )}
        {(features.demands || features.personalTasks) && <div className="my-day-grid">
          {features.demands && <DayGroup title="Demandas de hoje" icon={ClipboardList} items={dueToday} empty="Nenhuma demanda vence hoje." loading={demands.loading} error={demands.error} />}
          {features.demands && <DayGroup title="Demandas atrasadas" icon={ClockAlert} items={overdue} empty="Nenhuma demanda atrasada." loading={demands.loading} error={demands.error} />}
          {features.personalTasks && <DayGroup title="Tarefas pessoais do dia" icon={ListTodo} items={personalToday} empty="Nenhuma tarefa pessoal para hoje." loading={personal.loading} error={personal.error} />}
        </div>}
      </div>
    </section>
  )
}
