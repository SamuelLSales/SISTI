import { History, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { formatDate, timeZone } from './calendar'
import { useCollection } from './WorkspaceSections'
import type { Demand } from './WorkspaceSections'

type Activity = { id: number; actor_name: string; created_at: number }
type Comment = Activity & { kind: 'comment'; body: string }
type Change = Activity & { kind: 'status' | 'due_date' | 'assignee'; previous_value: string | null; next_value: string | null }

const activityDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone })
const changeLabels = { status: 'Status', due_date: 'Prazo', assignee: 'Responsável' }
const statusLabels: Record<string, string> = { pendente: 'A fazer', 'em andamento': 'Em andamento', concluída: 'Concluída' }

function changeValue(kind: Change['kind'], value: string | null) {
  if (kind === 'due_date') return value ? formatDate(value, { dateStyle: 'short' }) : 'Sem prazo'
  if (kind === 'assignee') return value ?? 'Sem responsável'
  return value ? statusLabels[value] ?? value : 'Sem status'
}

function ActivityMeta({ item }: { item: Activity }) {
  return (
    <div className="demand-activity-meta">
      <strong>{item.actor_name}</strong>
      <time dateTime={new Date(item.created_at).toISOString()}>{activityDate.format(item.created_at)}</time>
    </div>
  )
}

export default function DemandActivity({ demand }: { demand: Demand }) {
  const { items, loading, busy, error, save } = useCollection<Comment | Change>(
    `demands/${demand.id}/activity`, true, `${demand.status}/${demand.due_date}/${demand.assignee_id}`,
  )
  const [body, setBody] = useState('')
  const comments = items.filter(item => item.kind === 'comment')
  const changes = items.filter(item => item.kind !== 'comment')

  async function postComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (body.trim() && await save({ body })) setBody('')
  }

  return (
    <div className="demand-activity">
      <section aria-labelledby="demand-comments-title">
        <h3 id="demand-comments-title"><MessageSquare size={18} aria-hidden="true" /> Comentários</h3>
        <form className="mt-3 grid gap-2" onSubmit={postComment}>
          <label className="form-label">
            <span className="sr-only">Novo comentário</span>
            <textarea className="form-input" placeholder="Escreva um comentário" rows={3} maxLength={2000} required
              value={body} readOnly={busy} onChange={event => setBody(event.target.value)} />
          </label>
          <button type="submit" className="primary-button justify-self-end" disabled={loading || busy || !body.trim()}>
            {busy ? 'Publicando…' : 'Publicar comentário'}
          </button>
        </form>
        {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
        {loading && <p className="mt-3 text-sm text-muted" role="status">Carregando atividade…</p>}
        {!loading && !error && !comments.length && <p className="mt-3 text-sm text-muted">Nenhum comentário.</p>}
        {comments.length > 0 && <ul className="demand-activity-list">
          {comments.map(comment => <li key={comment.id}>
            <ActivityMeta item={comment} />
            <p className="whitespace-pre-wrap wrap-anywhere">{comment.body}</p>
          </li>)}
        </ul>}
      </section>
      <section aria-labelledby="demand-history-title">
        <h3 id="demand-history-title"><History size={18} aria-hidden="true" /> Histórico de alterações</h3>
        {!loading && !error && !changes.length && <p className="mt-3 text-sm text-muted">Nenhuma alteração registrada.</p>}
        {changes.length > 0 && <ol className="demand-activity-list">
          {changes.map(change => <li key={change.id}>
            <ActivityMeta item={change} />
            <p className="wrap-anywhere"><strong>{changeLabels[change.kind]}</strong> de {changeValue(change.kind, change.previous_value)} para {changeValue(change.kind, change.next_value)}</p>
          </li>)}
        </ol>}
      </section>
    </div>
  )
}
