import { CalendarDays, Circle, CircleCheck, CircleDashed, ClockAlert, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Person, User } from './api'
import { formatDate, shiftDay, todayKey } from './calendar'
import { ProfileAvatar } from './ProfileSettings'
import { ChatMessageLink, chatMessageHref, useChatMessage } from './ChatMessageSource'
import type { MessageSource } from './ChatMessageSource'
import DemandActivity from './DemandActivity'
import DeleteTaskButton from './DeleteTaskButton'
import { MeetingSourceLink } from './MeetingOutcomes'
import { useCollection } from './WorkspaceSections'
import type { Account, Demand, Task } from './WorkspaceSections'

const stages = [
  { value: 'pendente', label: 'A fazer', icon: Circle },
  { value: 'em andamento', label: 'Em andamento', icon: CircleDashed },
  { value: 'concluída', label: 'Concluídas', icon: CircleCheck },
] as const

type DemandDetails = { title: FormDataEntryValue | null; description: FormDataEntryValue | null; due_date: FormDataEntryValue | null; assignee_id: number }

function Deadline({ date, today, done }: { date: string; today: string; done: boolean }) {
  const late = !done && date < today
  const soon = !done && !late && date <= shiftDay(today, 2)
  const Icon = late ? ClockAlert : CalendarDays
  const shortDate = formatDate(date, { day: 'numeric', month: 'short' })
  const label = late ? `Atrasada · ${shortDate}` : soon && date === today ? 'Hoje' : shortDate
  return <time className="demand-date" data-urgency={late ? 'late' : soon ? 'soon' : undefined} dateTime={date}
    title={formatDate(date, { dateStyle: 'long' })}>
    <Icon size={14} aria-hidden="true" />{label}
  </time>
}

function DemandPanel({ demand, source, initialStatus, defaultAssignee, admin, canMove, accounts, loadingAccounts, busy, error, onClose, onSave, onMove, onDelete }: {
  demand?: Demand
  source?: MessageSource
  initialStatus: Task['status'] | null
  defaultAssignee: string
  admin: boolean
  canMove: boolean
  accounts: Account[]
  loadingAccounts: boolean
  busy: boolean
  error: string
  onClose: () => void
  onSave: (details: DemandDetails) => Promise<void>
  onMove: (status: Task['status']) => Promise<void>
  onDelete: () => Promise<void>
}) {
  const panel = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = panel.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  function close() {
    panel.current?.close()
    onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await onSave({ title: form.get('title'), description: form.get('description'), due_date: form.get('due_date'), assignee_id: Number(form.get('assignee_id')) })
  }

  const heading = demand ? (admin ? 'Editar demanda' : demand.title) : 'Nova demanda'
  const privateSource = Boolean(demand?.source_is_private || source?.peer_id != null)
  const assigneeOptions = accounts.filter(account => (account.active || account.id === demand?.assignee_id) &&
    (!privateSource || account.id === (source?.peer_id ?? demand?.assignee_id)))
  const sourceId = source?.id ?? demand?.source_message_id

  return (
    <dialog ref={panel} className="demand-panel" aria-labelledby="demand-panel-title" onCancel={event => { event.preventDefault(); close() }}>
      <div className="demand-panel-header">
        <h2 id="demand-panel-title" className="min-w-0 text-xl font-bold wrap-anywhere">{heading}</h2>
        <button type="button" className="secondary-button shrink-0" aria-label="Fechar janela de demanda" onClick={close}><X size={18} aria-hidden="true" /></button>
      </div>
      {initialStatus && <p className="demand-panel-stage">Coluna <strong>{stages.find(stage => stage.value === initialStatus)?.label}</strong></p>}
      {demand && (
        <dl className="demand-panel-meta">
          <div><dt>Responsável</dt><dd>{demand.assignee_name ?? 'Sem responsável'}</dd></div>
          <div><dt>Criada por</dt><dd>{demand.created_by_name ?? 'Sem registro'}</dd></div>
          <div><dt>Prazo</dt><dd>{demand.due_date ? <time dateTime={demand.due_date}>{demand.due_date.split('-').reverse().join('/')}</time> : 'Sem prazo'}</dd></div>
          <div><dt>Status</dt><dd>{canMove ? (
            <select className="form-input w-full" aria-label="Status da demanda" value={demand.status} disabled={busy} onChange={event => void onMove(event.target.value as Task['status'])}>
              {stages.map(stage => <option value={stage.value} key={stage.value}>{stage.label}</option>)}
            </select>
          ) : stages.find(stage => stage.value === demand.status)?.label}</dd></div>
        </dl>
      )}
      {sourceId != null && <ChatMessageLink id={sourceId} privateSource={privateSource} />}
      {demand?.source_meeting_id != null && <MeetingSourceLink id={demand.source_meeting_id} />}
      {source && privateSource && <p className="mt-2 text-sm text-muted">Somente os participantes da conversa poderão ver esta demanda e seus comentários.</p>}
      {error && <p className="mt-4 text-sm text-danger" role="alert">{error}</p>}
      {admin ? (
        <form className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
          <label className="form-label col-span-full">Título<input className="form-input" name="title" maxLength={160} defaultValue={demand?.title} required /></label>
          <label className="form-label">Responsável
            <select className="form-input" name="assignee_id" defaultValue={demand ? demand.assignee_id ?? '' : source?.peer_id ?? defaultAssignee} required>
              <option value="" disabled>Selecione um colaborador</option>
              {assigneeOptions.map(account => (
                <option value={account.id} key={account.id}>{account.name}{account.active ? '' : ' (desativado)'}</option>
              ))}
            </select>
          </label>
          <label className="form-label">Prazo (opcional)<input className="form-input" type="date" name="due_date" defaultValue={demand?.due_date ?? ''} /></label>
          {source && !loadingAccounts && !assigneeOptions.length && <p className="col-span-full text-sm text-muted">
            {privateSource ? 'A conversa precisa ter um colaborador ativo para receber a demanda.' : 'Cadastre um colaborador ativo para atribuir a demanda.'}
          </p>}
          <label className="form-label col-span-full">Descrição (opcional)<textarea className="form-input" name="description" rows={4} maxLength={2000} defaultValue={demand?.description ?? source?.body} /></label>
          <div className="col-span-full mt-2 flex flex-wrap justify-end gap-2">
            {demand && <div className="mr-auto"><DeleteTaskButton kind="demands" title={demand.title} busy={busy} onDelete={onDelete} /></div>}
            <button type="button" className="secondary-button" onClick={close}>Cancelar</button>
            <button type="submit" className="primary-button" disabled={busy || Boolean(source && (loadingAccounts || !assigneeOptions.length))}>{demand ? 'Salvar alterações' : 'Criar demanda'}</button>
          </div>
        </form>
      ) : (
        <div className="mt-5">
          <h3 className="font-semibold">Descrição</h3>
          <p className="mt-1 whitespace-pre-wrap text-muted wrap-anywhere">{demand?.description || 'Sem descrição.'}</p>
        </div>
      )}
      {demand && <DemandActivity key={demand.id} demand={demand} />}
    </dialog>
  )
}

export default function DemandBoard({ user, directory, demandId, sourceId, replaceRoute }: {
  user: User; directory: Person[]; demandId: number | null; sourceId: number | null; replaceRoute: (hash: string) => void;
}) {
  const admin = user.role === 'admin'
  const people = new Map(directory.map(person => [person.id, person]))
  const today = todayKey()
  const { items, loading, busy, error, save } = useCollection<Demand>('demands', true)
  const source = useChatMessage(sourceId)
  const [mine, setMine] = useState(!admin)
  const [responsible, setResponsible] = useState('all')
  const [localPanel, setPanel] = useState<number | Task['status'] | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const panel = sourceId !== null ? 'pendente' : demandId ?? localPanel
  const selected = items.find(item => item.id === panel)
  const initialStatus = typeof panel === 'string' ? panel : null
  const visible = items.filter(item => (
    admin ? responsible === 'all' || String(item.assignee_id) === responsible : !mine || item.assignee_id === user.id
  ))

  function canMove(item: Demand) {
    return admin || item.assignee_id === user.id
  }

  async function move(item: Demand, status: Task['status']) {
    if (item.status === status || !canMove(item)) return
    if (await save({ status }, item.id)) {
      setAnnouncement(`${item.title} movida para ${stages.find(stage => stage.value === status)?.label}.`)
    }
  }

  function closePanel() {
    if (sourceId !== null) replaceRoute(chatMessageHref(sourceId))
    else if (demandId !== null) replaceRoute('#demandas')
    setPanel(null)
  }

  async function saveDetails(details: DemandDetails) {
    const data = initialStatus ? { ...details, status: initialStatus, source_message_id: source.message?.id } : details
    const saved = await save(data, selected?.id)
    if (saved) {
      if (responsible !== 'all') setResponsible(String(details.assignee_id))
      if (sourceId !== null) {
        setPanel(null)
        replaceRoute(`#demandas/${saved.id}`)
      } else closePanel()
      setAnnouncement(selected ? 'Demanda atualizada.' : 'Demanda criada e atribuída.')
    }
  }

  return admin ? (
    <AdminDemandControls>
      {(accounts, loadingAccounts, accountError) => renderBoard(accounts, loadingAccounts, accountError)}
    </AdminDemandControls>
  ) : renderBoard([], false, '')

  function renderBoard(accounts: Account[], loadingAccounts: boolean, accountError: string) {
    const activeAccounts = accounts.filter(account => account.active)
    const canCreate = !loading && !loadingAccounts && !busy && activeAccounts.length > 0
    const defaultAssignee = activeAccounts.some(account => String(account.id) === responsible) ? responsible : ''
    return (
      <section className="demand-surface" aria-labelledby="demand-board-title">
        <header className="demand-toolbar">
          <h1 id="demand-board-title" className="text-3xl font-bold tracking-tight">Demandas</h1>
          <div className="demand-toolbar-actions">
          {admin ? (
            <>
              <label className="form-label"><span className="sr-only">Filtrar por responsável</span>
                <select className="form-input" value={responsible} onChange={event => setResponsible(event.target.value)}>
                  <option value="all">Toda a equipe</option>
                  <option value="null">Sem responsável</option>
                  {accounts.map(account => <option value={account.id} key={account.id}>{account.name}{account.active ? '' : ' (desativado)'}</option>)}
                </select>
              </label>
              <button className="primary-button flex items-center gap-2" disabled={!canCreate} onClick={() => setPanel('pendente')}><Plus size={18} aria-hidden="true" /> Nova demanda</button>
            </>
          ) : (
            <div className="demand-views" role="group" aria-label="Visualização de demandas">
              <button className="secondary-button" type="button" aria-pressed={mine} onClick={() => setMine(true)}>Minhas demandas</button>
              <button className="secondary-button" type="button" aria-pressed={!mine} onClick={() => setMine(false)}>Todas da equipe</button>
            </div>
          )}
          </div>
        </header>
        {admin && !loadingAccounts && !accountError && !activeAccounts.length && <p className="demand-board-message text-muted">Cadastre um colaborador ativo em <a className="font-semibold text-cobalt underline" href="#equipe">Equipe</a> para atribuir demandas.</p>}
        {(accountError || (error && panel === null)) && <p className="demand-board-message text-danger" role="alert">{accountError || error}</p>}
        {source.loading && <p className="demand-board-message text-muted" role="status">Carregando mensagem original…</p>}
        {source.error && <p className="demand-board-message text-danger" role="alert">{source.error} <a className="text-cobalt underline" href="#chat">Voltar ao chat</a></p>}
        {demandId !== null && !loading && !selected && <p className="demand-board-message" role={error ? 'alert' : 'status'}>{error || 'Demanda não encontrada.'}</p>}
        <p className="sr-only" role="status">{announcement}</p>
        {loading ? <p className="demand-board-message text-muted" role="status">Carregando quadro…</p> : (
          <div className="demand-board" role="region" aria-label="Quadro de demandas" tabIndex={0}>
            {stages.map(stage => {
              const cards = visible.filter(item => item.status === stage.value)
              return (
                <section className="demand-column" data-stage={stage.value} key={stage.value} aria-label={stage.label} data-dragging={dragging !== null}
                  onDragOver={event => { if (dragging !== null) event.preventDefault() }}
                  onDrop={event => {
                    if (dragging === null) return
                    event.preventDefault()
                    const item = visible.find(item => item.id === dragging)
                    setDragging(null)
                    if (item) void move(item, stage.value)
                  }}>
                  <h2 className="demand-column-title"><stage.icon size={18} aria-hidden="true" /><span>{stage.label}</span><span className="demand-count">{cards.length}</span></h2>
                  {cards.length ? (
                    <ul className="grid min-w-0 gap-3">
                      {cards.map(item => {
                        const person = item.assignee_id === null ? undefined : people.get(item.assignee_id)
                        return (
                          <li key={item.id} className="min-w-0">
                            <button type="button" className="demand-card" onClick={() => setPanel(item.id)} draggable={!busy && canMove(item)}
                              onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(item.id)); setDragging(item.id) }}
                              onDragEnd={() => setDragging(null)}>
                              <span className="demand-card-title">{item.title}</span>
                              <span className="demand-card-footer">
                                <span className="demand-assignee">
                                  {item.assignee_id && item.assignee_name && <ProfileAvatar user={person ?? {
                                    id: item.assignee_id, name: item.assignee_name, avatar_version: null,
                                  }} />}
                                  <span>{item.assignee_name ?? 'Sem responsável'}</span>
                                </span>
                                {item.due_date && <Deadline date={item.due_date} today={today} done={item.status === 'concluída'} />}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : <p className="demand-column-empty">Nenhuma demanda</p>}
                  {admin && <button type="button" className="demand-add-card" aria-label={`Adicionar cartão em ${stage.label}`} disabled={!canCreate} onClick={() => setPanel(stage.value)}><Plus size={17} aria-hidden="true" /> Adicionar cartão</button>}
                </section>
              )
            })}
          </div>
        )}
        {(selected || (initialStatus && (sourceId === null || (source.message && !loadingAccounts)))) && <DemandPanel
          key={sourceId === null ? panel : `message-${sourceId}`} demand={selected} source={source.message}
          initialStatus={initialStatus} defaultAssignee={defaultAssignee} admin={admin} canMove={Boolean(selected && canMove(selected))}
          accounts={accounts} loadingAccounts={loadingAccounts} busy={busy || (sourceId !== null && loading)}
          error={error || (sourceId !== null ? accountError : '')} onClose={closePanel} onSave={saveDetails}
          onDelete={async () => {
            if (selected && await save(undefined, selected.id, 'DELETE')) {
              closePanel()
              setAnnouncement('Demanda excluída.')
            }
          }}
          onMove={async status => { if (selected) await move(selected, status) }} />}
      </section>
    )
  }
}

function AdminDemandControls({ children }: { children: (accounts: Account[], loading: boolean, error: string) => React.ReactNode }) {
  const { items, loading, error } = useCollection<Account>('users', true)
  return children(items, loading, error)
}
