import { Link2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from './api'

export type MessageReaction = { emoji: string; count: number; reacted: boolean; users: string[] }
export type Message = { id: number; sender_id: number; sender_name: string; body: string; sent_at: number; reactions?: MessageReaction[] }
export type MessageSource = Message & { peer_id: number | null }

export function chatMessageHref(id: number) {
  return `#chat/mensagem/${id}`
}

export function useChatMessage(id: number | null) {
  const [result, setResult] = useState<{ id: number; message?: MessageSource; error?: string }>()

  useEffect(() => {
    if (id === null) return
    const controller = new AbortController()
    api<MessageSource>(`chat/messages/${id}`, 'GET', undefined, controller.signal).then(message => {
      if (!controller.signal.aborted) setResult({ id, message })
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setResult({ id, error: error.message })
    })
    return () => controller.abort()
  }, [id])

  const current = result?.id === id ? result : undefined
  return { message: current?.message, error: current?.error, loading: id !== null && !current }
}

export function ChatMessageLink({ id, privateSource }: { id: number; privateSource: boolean }) {
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <a className="inline-flex w-fit items-center gap-2 font-semibold text-cobalt underline" href={chatMessageHref(id)}>
        <Link2 size={16} aria-hidden="true" /> Abrir mensagem original
      </a>
      {privateSource && <span className="text-muted">Conversa privada</span>}
    </p>
  )
}
