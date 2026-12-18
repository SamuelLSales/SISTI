import { ArrowUpRight, Bell } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { Person } from './api'
import { formatDate } from './calendar'
import { features } from './features'
import { initNotifications, notifyIncomingMessage, seedLastMessageId } from './notifications'
import type { IncomingChatMessage } from './notifications'

type Alerts = { count: number; items: {
  id: number; text: string; read: number; demand_id: number | null; demand_due_date: string | null
  meeting_format: 'online' | 'presencial' | null; meeting_location: string | null; meeting_url: string | null
}[]; latest_message?: IncomingChatMessage | null }

export function useWorkspaceActivity() {
  const [directory, setDirectory] = useState<Person[]>([])
  const [alerts, setAlerts] = useState<Alerts>({ count: 0, items: [] })
  const alertsRevision = useRef(0)
  const seededMessages = useRef(false)

  const loadAlerts = useCallback(async (signal?: AbortSignal) => {
    const revision = ++alertsRevision.current
    const result = await api<Alerts>('alerts', 'GET', undefined, signal)
    if (!signal?.aborted && revision === alertsRevision.current) {
      setAlerts(result)
      const latest = result.latest_message
      if (!seededMessages.current) {
        seededMessages.current = true
        seedLastMessageId(latest?.id)
      } else if (latest) {
        notifyIncomingMessage(latest)
      }
    }
  }, [])

  useEffect(() => {
    initNotifications()
    const abort = new AbortController()
    let pending = false
    let pendingAlerts = false
    async function refresh() {
      if (pending || document.hidden) return
      pending = true
      try {
        await api('presence', 'POST', undefined, abort.signal)
        const [people] = await Promise.allSettled([
          api<Person[]>('directory', 'GET', undefined, abort.signal),
          loadAlerts(abort.signal),
        ])
        if (people.status === 'fulfilled' && !abort.signal.aborted) setDirectory(people.value)
      } catch {
        // A próxima consulta retoma a presença após uma desconexão transitória.
      } finally { pending = false }
    }
    async function checkMessages() {
      if (pendingAlerts) return
      pendingAlerts = true
      try {
        await loadAlerts(abort.signal)
      } catch {
        // Ignora erro transitório no polling de notificações.
      } finally { pendingAlerts = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 15_000)
    const messageTimer = window.setInterval(checkMessages, 5_000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      abort.abort()
      window.clearInterval(timer)
      window.clearInterval(messageTimer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [loadAlerts])

  async function markAlertsRead(id?: number) {
    await api(id === undefined ? 'alerts' : `alerts/${id}`, 'PATCH')
    await loadAlerts()
  }

  return { directory, alerts, markAlertsRead }
}

export function AlertsMenu({ alerts, markRead }: { alerts: Alerts; markRead: (id?: number) => Promise<void> }) {
  const [error, setError] = useState('')
  const menu = useRef<HTMLDetailsElement>(null)
  const visibleItems = features.demands ? alerts.items : alerts.items.filter(alert => alert.demand_id === null)
  const visibleCount = features.demands ? alerts.count : visibleItems.filter(alert => !alert.read).length

  function read(id?: number) {
    setError('')
    void markRead(id).catch((error: Error) => setError(error.message))
  }

  return <details ref={menu} className="alerts-menu">
    <summary className="agenda-icon-button" aria-label={visibleCount ? `Notificações, ${visibleCount} não lidas` : 'Notificações'}><Bell size={19} aria-hidden="true" />{visibleCount > 0 && <span>{Math.min(visibleCount, 99)}</span>}</summary>
    <div className="alerts-panel">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Notificações</h2>{visibleCount > 0 && <button className="text-sm font-semibold text-cobalt" onClick={() => read()}>Marcar todas como lidas</button>}</div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {visibleItems.length ? <ul className="mt-2">{visibleItems.map(alert => <li key={alert.id} data-unread={!alert.read} data-demand={alert.demand_id !== null || undefined}>
        {alert.demand_id !== null ? (
          <a className="alert-demand-link" href={`#demandas/${alert.demand_id}`} onClick={() => {
            if (menu.current) menu.current.open = false
            if (!alert.read) read(alert.id)
          }}>
            <span className="min-w-0">
              {alert.text}
              {alert.demand_due_date && <time className="mt-1 block text-xs font-normal text-muted" dateTime={alert.demand_due_date}>
                Prazo em {formatDate(alert.demand_due_date, { dateStyle: 'short' })}
              </time>}
            </span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        ) : <>
          {alert.text}
          {alert.meeting_format === 'presencial' && <span className="mt-1 block text-muted">Presencial{alert.meeting_location ? ` · ${alert.meeting_location}` : ''}</span>}
          {alert.meeting_url && <a className="mt-1 block text-cobalt underline" href={alert.meeting_url} target="_blank" rel="noopener noreferrer">Abrir link da reunião</a>}
        </>}
      </li>)}</ul> : <p className="mt-3 text-sm text-muted">Nenhuma notificação.</p>}
    </div>
  </details>
}
