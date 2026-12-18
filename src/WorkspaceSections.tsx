import { Eye, EyeOff, Trash2, UserPlus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from './api'
import type { Person } from './api'
import { todayKey } from './calendar'
import { ProfileAvatar } from './ProfileSettings'
import DeleteTaskButton from './DeleteTaskButton'

const statuses = ['pendente', 'em andamento', 'concluída'] as const
export type Task = { id: number; title: string; description: string; due_date: string | null; status: typeof statuses[number] }
export type Demand = Task & {
  assignee_id: number | null; assignee_name: string | null; created_by_name: string | null
  source_message_id: number | null; source_is_private: number; source_meeting_id: number | null
}
export type Account = { id: number; name: string; email: string; role: 'admin' | 'corporate'; birth_date?: string | null; active: number }

export function useCollection<T extends { id: number }>(path: string, refresh = false, refreshKey?: string, enabled = true) {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const pendingMutation = useRef(false)
  const revision = useRef(0)

  useEffect(() => {
    if (!enabled) {
      setItems([])
      setLoading(false)
      setLoadError('')
      return
    }
    const controller = new AbortController()
    function load() {
      if (pendingMutation.current) return
      const requestRevision = ++revision.current
      api<T[]>(path, 'GET', undefined, controller.signal)
      .then(result => {
        if (controller.signal.aborted || revision.current !== requestRevision) return
        setItems(result)
        setLoadError('')
      })
      .catch((error: Error) => {
        if (controller.signal.aborted || revision.current !== requestRevision) return
        setLoadError(error.message)
      })
      .finally(() => { if (!controller.signal.aborted && revision.current === requestRevision) setLoading(false) })
    }
    load()
    const timer = refresh ? window.setInterval(() => { if (!document.hidden) load() }, 10_000) : undefined
    if (refresh) window.addEventListener('focus', load)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [path, refresh, refreshKey, enabled])

  async function save(data: unknown, id?: number, method = id === undefined ? 'POST' : 'PATCH') {
    if (pendingMutation.current) return false
    pendingMutation.current = true
    revision.current++
    setBusy(true)
    setError('')
    try {
      const item = await api<T>(id === undefined ? path : `${path}/${id}`, method, data)
      setItems(previous => {
        if (method === 'DELETE') return previous.filter(entry => entry.id !== id)
        return id === undefined ? [item, ...previous] : previous.map(entry => entry.id === id ? item : entry)
      })
      return item
    } catch (error) {
      setError((error as Error).message)
      return false
    } finally {
      pendingMutation.current = false
      setBusy(false)
    }
  }

  return { items, loading, busy, error: error || loadError, save }
}

export function PersonalTasksSection({ taskId, clearItemLink }: { taskId: number | null; clearItemLink: () => void }) {
  const { items, loading, busy, error, save } = useCollection<Task>('personal')
  const target = useRef<HTMLLIElement>(null)
  const found = items.some(item => item.id === taskId)

  useEffect(() => {
    if (!found) return
    target.current?.focus({ preventScroll: true })
    target.current?.scrollIntoView({ block: 'center' })
  }, [taskId, found])

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    if (await save(Object.fromEntries(new FormData(form)))) form.reset()
  }

  return (
    <>
      <p className="mt-3 text-muted">Apenas você tem acesso a estas tarefas.</p>
        <form className="admin-card mt-8 space-y-4" onSubmit={createTask}>
          <h2 className="text-lg font-semibold">Nova tarefa pessoal</h2>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="form-label">Título<input className="form-input" name="title" maxLength={160} required /></label>
            <label className="form-label">Prazo (opcional)<input className="form-input" type="date" name="due_date" /></label>
          </div>
          <label className="form-label">Descrição (opcional)<textarea className="form-input" name="description" rows={2} maxLength={2000} /></label>
          <button className="primary-button" disabled={busy || loading}>Adicionar tarefa</button>
        </form>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {loading && <p role="status" className="mt-6 text-muted">Carregando…</p>}
      {taskId !== null && !loading && !error && !found && <p role="status" className="mt-6 text-muted">Tarefa pessoal não encontrada.</p>}
      {!loading && !error && !items.length && <p className="mt-6 text-muted">Você ainda não tem tarefas pessoais.</p>}
      <ul className="mt-6 grid gap-3">
        {items.map(item => (
          <li key={item.id} className="admin-card flex flex-wrap items-start justify-between gap-4"
            ref={item.id === taskId ? target : undefined} tabIndex={item.id === taskId ? -1 : undefined} data-linked={item.id === taskId || undefined}>
            <div className="min-w-0 wrap-anywhere">
              <h2 className="font-semibold">{item.title}</h2>
              {item.description && <p className="mt-1 whitespace-pre-wrap text-muted">{item.description}</p>}
              {item.due_date && <p className="mt-1 text-sm text-muted">Prazo <time dateTime={item.due_date}>{item.due_date.split('-').reverse().join('/')}</time></p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select className="form-input capitalize" aria-label={`Status de ${item.title}`} value={item.status} disabled={busy} onChange={event => void save({ status: event.target.value }, item.id)}>
                {statuses.map(status => <option key={status}>{status}</option>)}
              </select>
              <DeleteTaskButton kind="personal" title={item.title} busy={busy} onDelete={async () => {
                if (await save(undefined, item.id, 'DELETE') && taskId === item.id) clearItemLink()
              }} />
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

function NewAccountModal({ busy, error, onClose, onSubmit }: {
  busy: boolean; error: string; onClose: () => void; onSubmit: (data: Record<string, unknown>) => Promise<boolean>
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLInputElement>('input[name="name"]')?.focus()
    return () => dialog?.close()
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    const form = event.currentTarget
    if (await onSubmit(Object.fromEntries(new FormData(form)))) {
      form.reset()
      onClose()
    }
  }

  return (
    <dialog ref={ref} className="agenda-dialog" aria-labelledby="new-account-title" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <header className="agenda-dialog-header">
        <h2 id="new-account-title" className="text-xl font-bold">Adicionar usuário</h2>
        <button type="button" className="secondary-button shrink-0" aria-label="Fechar" disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </header>
      <form className="mt-5 grid gap-4" onSubmit={handleSubmit} autoComplete="off">
        <label className="form-label">Nome completo<input className="form-input" name="name" maxLength={120} placeholder="Ex.: Maria Oliveira" required readOnly={busy} /></label>
        <label className="form-label">Data de nascimento<input className="form-input" name="birth_date" type="date" max={todayKey()} required readOnly={busy} /></label>
        <label className="form-label">E-mail<input className="form-input" name="email" type="email" maxLength={254} placeholder="nome@empresa.com" required readOnly={busy} /></label>
        <label className="form-label">Tipo de acesso
          <select className="form-input" name="role" defaultValue="corporate" disabled={busy}>
            <option value="corporate">Usuário corporativo</option>
            <option value="admin">Administrador</option>
          </select>
        </label>
        <label className="form-label">Senha inicial
          <div className="field">
            <input name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" maxLength={128} placeholder="Senha inicial" required readOnly={busy} />
            <button type="button" className="visibility-button" onClick={() => setShowPassword(visible => !visible)} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}>
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </label>
        <p className="text-sm text-muted">A conta fica disponível imediatamente e o colaborador poderá alterar a senha no primeiro acesso.</p>
        {submitted && error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Criando…' : 'Criar conta'}</button>
        </div>
      </form>
    </dialog>
  )
}

function DeleteAccountModal({ account, busy, onClose, onConfirm }: {
  account: Account; busy: boolean; onClose: () => void; onConfirm: () => Promise<void>
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog ref={ref} className="agenda-dialog delete-task-dialog" aria-labelledby="delete-account-title" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <header className="agenda-dialog-header">
        <h2 id="delete-account-title" className="text-lg font-bold">Excluir conta</h2>
        <button type="button" className="secondary-button shrink-0" aria-label="Fechar" disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </header>
      <p className="mt-4 text-sm text-muted">
        Tem certeza que deseja excluir permanentemente a conta de <strong className="text-ink">{account.name}</strong> ({account.email})? Esta ação não pode ser desfeita.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancelar</button>
        <button type="button" className="secondary-button text-danger" disabled={busy} onClick={() => void onConfirm()}>
          {busy ? 'Excluindo…' : 'Excluir conta'}
        </button>
      </div>
    </dialog>
  )
}

export function TeamSection({ directory, currentUserId }: { directory: Person[]; currentUserId: number }) {
  const { items, loading, busy, error, save } = useCollection<Account>('users')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<Account | null>(null)
  const [modalError, setModalError] = useState('')
  const photos = new Map(directory.map(person => [person.id, person.avatar_version]))

  async function createAccount(data: Record<string, unknown>) {
    setModalError('')
    const saved = await save(data)
    if (!saved) setModalError('Verifique os dados informados.')
    return Boolean(saved)
  }

  async function confirmDelete() {
    if (!deleting) return
    if (await save(undefined, deleting.id, 'DELETE')) setDeleting(null)
  }

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Gerencie os colaboradores e permissões de acesso ao sistema.</p>
        <button type="button" className="primary-button inline-flex items-center gap-2" disabled={loading} onClick={() => { setModalError(''); setCreating(true) }}>
          <UserPlus size={17} aria-hidden="true" /> Adicionar usuário
        </button>
      </div>
      {creating && (
        <NewAccountModal
          busy={busy}
          error={error || modalError}
          onClose={() => { setCreating(false); setModalError('') }}
          onSubmit={createAccount}
        />
      )}
      {deleting && (
        <DeleteAccountModal
          account={deleting}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={confirmDelete}
        />
      )}
      {error && !creating && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {loading && <p role="status" className="mt-6 text-muted">Carregando…</p>}
      {!loading && !error && !items.length && <p className="mt-6 text-muted">Nenhum usuário cadastrado.</p>}
      <ul className="mt-6 grid gap-3">
        {items.map(account => {
          const isSelf = account.id === currentUserId
          const roleLabel = account.role === 'admin' ? 'Administrador' : 'Usuário corporativo'
          return (
            <li className="admin-card flex flex-wrap items-center justify-between gap-3" key={account.id}>
              <div className="flex min-w-0 items-center gap-3">
                <ProfileAvatar user={{ ...account, avatar_version: account.active ? photos.get(account.id) ?? null : null }} />
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-semibold">{account.name}{isSelf ? ' (você)' : ''}</p>
                  <p className="text-sm text-muted">
                    {account.email}
                    {' · '}{roleLabel}
                    {account.birth_date && <> · Nasc. {account.birth_date.split('-').reverse().join('/')}</>}
                    {' · '}
                    {account.active ? 'Conta ativa' : 'Conta desativada'}
                  </p>
                </div>
              </div>
              {!isSelf && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="form-input"
                    aria-label={`Tipo de acesso de ${account.name}`}
                    value={account.role}
                    disabled={busy}
                    onChange={event => void save({ role: event.target.value }, account.id)}
                  >
                    <option value="corporate">Usuário corporativo</option>
                    <option value="admin">Administrador</option>
                  </select>
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void save({ active: !account.active }, account.id)}>
                    {account.active ? 'Desativar' : 'Reativar'}
                  </button>
                  <button type="button" className="delete-task-button" disabled={busy} aria-label={`Excluir ${account.name}`} onClick={() => setDeleting(account)}>
                    <Trash2 size={15} aria-hidden="true" /> Excluir
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
