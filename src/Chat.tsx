import { ClipboardList, Ellipsis, Hash, MessageCircle, Send, SmilePlus } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from './api'
import type { Person, User } from './api'
import { timeZone } from './calendar'
import { ProfileAvatar } from './ProfileSettings'
import { useChatMessage } from './ChatMessageSource'
import type { Message, MessageReaction, MessageSource } from './ChatMessageSource'
import { features } from './features'
import { notifyIncomingMessage, seedLastMessageId } from './notifications'

type MessagePage = { messages: Message[]; more: boolean }

const reactionEmojis = ['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👏'] as const
const messageDay = new Intl.DateTimeFormat('pt-BR', { timeZone, dateStyle: 'long' })
const messageTime = new Intl.DateTimeFormat('pt-BR', { timeZone, timeStyle: 'short' })

function reactionsEqual(first: MessageReaction[] = [], second: MessageReaction[] = []) {
  if (first.length !== second.length) return false
  return first.every((item, index) => {
    const other = second[index]
    return item.emoji === other.emoji && item.count === other.count && item.reacted === other.reacted
      && item.users.length === other.users.length && item.users.every((name, idx) => name === other.users[idx])
  })
}

function Conversation({ room, user, anchor }: { room: Person | null; user: User; anchor?: MessageSource }) {
  const endpoint = `chat/${room?.id ?? 'geral'}`
  const recentHref = room ? `#chat/${room.id}` : '#chat'
  const anchorId = anchor?.id
  const [messages, setMessages] = useState<Message[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [openPickerId, setOpenPickerId] = useState<number | null>(null)
  const [reactingKey, setReactingKey] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const linkedMessage = useRef<HTMLElement>(null)
  const focusedMessage = useRef(false)
  const keepAtEnd = useRef(true)
  const pendingScroll = useRef<number | null>(null)
  const loaded = useRef(false)

  useEffect(() => {
    if (openPickerId === null) return
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest('.chat-reaction-wrap')) return
      setOpenPickerId(null)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenPickerId(null)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openPickerId])

  function merge(incoming: Message[]) {
    setMessages(previous => {
      const byId = new Map(previous.map(message => [message.id, message]))
      let changed = false
      for (const message of incoming) {
        const existing = byId.get(message.id)
        if (!existing) {
          byId.set(message.id, message)
          changed = true
        } else if (message.reactions && !reactionsEqual(existing.reactions, message.reactions)) {
          byId.set(message.id, { ...existing, reactions: message.reactions })
          changed = true
        }
      }
      return changed ? [...byId.values()].sort((a, b) => a.id - b.id) : previous
    })
  }

  async function toggleReaction(messageId: number, emoji: string) {
    const key = `${messageId}:${emoji}`
    if (reactingKey === key) return
    setReactingKey(key)
    setOpenPickerId(null)
    setError('')
    try {
      const result = await api<{ message_id: number; reactions: MessageReaction[] }>(`chat/messages/${messageId}/reactions`, 'POST', { emoji })
      setMessages(previous => previous.map(message => message.id === result.message_id ? { ...message, reactions: result.reactions } : message))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setReactingKey(current => current === key ? null : current)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    let checking = false
    async function poll() {
      if (checking) return
      checking = true
      try {
        const path = anchorId === undefined ? endpoint : `${endpoint}?before=${anchorId + 1}`
        const result = await api<MessagePage>(path, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        const latestIncoming = [...result.messages].reverse().find(message => message.sender_id !== user.id)
        if (loaded.current && latestIncoming) {
          notifyIncomingMessage({
            id: latestIncoming.id,
            sender_id: latestIncoming.sender_id,
            sender_name: latestIncoming.sender_name,
            body: latestIncoming.body,
            is_direct: room !== null,
          })
        } else if (latestIncoming) {
          seedLastMessageId(latestIncoming.id)
        }
        merge(result.messages)
        if (!loaded.current) setMore(result.more)
        loaded.current = true
        setError('')
      } catch (error) {
        if (!controller.signal.aborted) setError((error as Error).message)
      } finally {
        checking = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void poll()
    if (anchorId !== undefined) return () => controller.abort()
    const timer = window.setInterval(() => { if (!document.hidden) void poll() }, 2500)
    window.addEventListener('focus', poll)
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', poll) }
  }, [endpoint, anchorId])

  useEffect(() => {
    const element = list.current
    if (!element) return
    if (linkedMessage.current && !focusedMessage.current) {
      focusedMessage.current = true
      linkedMessage.current.focus({ preventScroll: true })
      linkedMessage.current.scrollIntoView({ block: 'center' })
    } else if (pendingScroll.current !== null) {
      element.scrollTop = element.scrollHeight - pendingScroll.current
      pendingScroll.current = null
    } else if (keepAtEnd.current) element.scrollTop = element.scrollHeight
  }, [messages])

  async function previousPage() {
    if (loadingOlder || !messages.length) return
    setLoadingOlder(true)
    try {
      const result = await api<MessagePage>(`${endpoint}?before=${messages[0].id}`)
      if (list.current && result.messages.length) pendingScroll.current = list.current.scrollHeight - list.current.scrollTop
      merge(result.messages)
      setMore(result.more)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setLoadingOlder(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || sending) return
    setSending(true)
    setError('')
    try {
      const message = await api<Message>(endpoint, 'POST', { body: draft })
      keepAtEnd.current = true
      merge([message])
      setDraft('')
      if (anchorId !== undefined) window.location.hash = recentHref
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setSending(false)
    }
  }

  return <section className="chat-conversation" aria-label={room?.name ?? 'Canal geral'}>
    <header className="chat-conversation-header">
      {room ? <ProfileAvatar user={room}><span className="presence-dot" data-online={Boolean(room.online)} /></ProfileAvatar> : <span className="profile-avatar" aria-hidden="true"><Hash size={20} /></span>}
      <div className="min-w-0"><h2 className="font-semibold wrap-anywhere">{room?.name ?? 'Canal geral'}</h2><p className="text-sm text-muted">{room ? (room.online ? 'Online' : 'Offline') : 'Visível para toda a equipe'}</p></div>
      {anchorId !== undefined && <a href={recentHref} className="ml-auto text-right text-sm font-semibold text-cobalt underline">Voltar às mensagens recentes</a>}
    </header>
    <div ref={list} className="chat-messages" onScroll={event => { const box = event.currentTarget; keepAtEnd.current = box.scrollHeight - box.clientHeight - box.scrollTop < 80 }}>
      {loading && <p className="m-auto text-center text-sm text-muted" role="status">Carregando mensagens…</p>}
      {anchorId !== undefined && !loading && !error && !messages.some(message => message.id === anchorId) &&
        <p className="m-auto text-center text-sm text-muted" role="status">Mensagem indisponível.</p>}
      {anchorId === undefined && !loading && !messages.length && !error && (
        <div className="chat-empty">
          <span className="profile-avatar"><MessageCircle size={19} aria-hidden="true" /></span>
          <p className="font-semibold">Nenhuma mensagem ainda</p>
          <p className="text-sm text-muted">Envie a primeira mensagem para começar.</p>
        </div>
      )}
      {messages.length > 0 && <div className="chat-history">
        {more && <button className="secondary-button mx-auto" disabled={loadingOlder} onClick={() => void previousPage()}>{loadingOlder ? 'Carregando…' : 'Mensagens anteriores'}</button>}
        {messages.map((message, index) => {
          const day = messageDay.format(message.sent_at)
          const previous = messages[index - 1]
          const own = message.sender_id === user.id
          const linked = message.id === anchorId
          return <Fragment key={message.id}>
            {(!previous || messageDay.format(previous.sent_at) !== day) && <p className="chat-day">{day}</p>}
            <article className="chat-message" data-own={own} data-linked={linked || undefined}
              ref={linked ? linkedMessage : undefined} tabIndex={linked ? -1 : undefined}>
              <div className="chat-message-meta">
                <strong>{own ? 'Você' : message.sender_name}</strong>
                <time dateTime={new Date(message.sent_at).toISOString()}>{messageTime.format(message.sent_at)}</time>
                <div className="chat-reaction-wrap">
                  <button
                    type="button"
                    className="chat-reaction-trigger"
                    aria-label="Reagir com emoji"
                    title="Reagir com emoji"
                    aria-expanded={openPickerId === message.id}
                    onClick={() => setOpenPickerId(current => current === message.id ? null : message.id)}
                  >
                    <SmilePlus size={15} aria-hidden="true" />
                  </button>
                  {openPickerId === message.id && (
                    <div className="chat-reaction-picker" role="menu" aria-label="Escolher reação">
                      {reactionEmojis.map(emoji => {
                        const reacted = Boolean(message.reactions?.some(item => item.emoji === emoji && item.reacted))
                        return (
                          <button
                            key={emoji}
                            type="button"
                            role="menuitem"
                            className="chat-reaction-choice"
                            data-reacted={reacted || undefined}
                            aria-label={`Reagir com ${emoji}`}
                            disabled={reactingKey === `${message.id}:${emoji}`}
                            onClick={() => void toggleReaction(message.id, emoji)}
                          >
                            {emoji}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                {features.demands && user.role === 'admin' && <details className="chat-message-actions" onKeyDown={event => {
                  if (event.key !== 'Escape' || !event.currentTarget.open) return
                  event.preventDefault()
                  event.currentTarget.open = false
                  event.currentTarget.querySelector('summary')?.focus()
                }}>
                  <summary aria-label="Ações da mensagem" title="Ações da mensagem"><Ellipsis size={16} aria-hidden="true" /></summary>
                  <a href={`#demandas/nova/mensagem/${message.id}`}>
                    <ClipboardList size={14} aria-hidden="true" /> Criar demanda
                  </a>
                </details>}
              </div>
              <p className="chat-bubble">{message.body}</p>
              {message.reactions && message.reactions.length > 0 && (
                <div className="chat-reactions" aria-label="Reações da mensagem">
                  {message.reactions.map(reaction => (
                    <button
                      key={reaction.emoji}
                      type="button"
                      className="chat-reaction-pill"
                      data-reacted={reaction.reacted || undefined}
                      aria-pressed={reaction.reacted}
                      title={reaction.users.join(', ')}
                      disabled={reactingKey === `${message.id}:${reaction.emoji}`}
                      onClick={() => void toggleReaction(message.id, reaction.emoji)}
                    >
                      <span aria-hidden="true">{reaction.emoji}</span>
                      <span>{reaction.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </article>
          </Fragment>
        })}
      </div>}
    </div>
    {error && <p className="px-4 pt-2 text-sm text-danger" role="alert">{error}</p>}
    <form className="chat-composer" onSubmit={submit}>
      <div className="chat-composer-field">
        <label className="sr-only" htmlFor="chat-draft">Mensagem</label>
        <textarea id="chat-draft" rows={1} value={draft} maxLength={2000} readOnly={sending}
          placeholder="Escreva uma mensagem" aria-describedby="chat-shortcut" onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} />
        <button type="submit" className="primary-button chat-send" aria-label={sending ? 'Enviando mensagem' : 'Enviar mensagem'} disabled={sending || !draft.trim()}><Send size={17} aria-hidden="true" /></button>
      </div>
      <p className="chat-shortcut" id="chat-shortcut">Enter para enviar · Shift + Enter para pular linha</p>
    </form>
  </section>
}

export default function Chat({ user, directory, recipientId, messageId }: {
  user: User; directory: Person[]; recipientId: number | null; messageId: number | null;
}) {
  const source = useChatMessage(messageId)
  const peerId = source.message?.peer_id ?? recipientId
  const teammates = directory.filter(person => person.id !== user.id)
  const room = teammates.find(person => person.id === peerId) ?? null
  const onlineCount = teammates.filter(person => person.online).length

  return <section className="chat-workspace" aria-labelledby="chat-title">
    <div className="chat-directory">
      <header className="chat-directory-header">
        <h1 id="chat-title" className="text-lg font-semibold tracking-tight">Chat da equipe</h1>
        <span className="chat-online" data-online={onlineCount > 0}>{onlineCount} online</span>
      </header>
      <nav className="chat-rooms" aria-label="Conversas">
        <a href="#chat" className="chat-room" aria-current={peerId === null && !source.loading && !source.error ? 'page' : undefined}><span className="profile-avatar"><Hash size={17} aria-hidden="true" /></span> Geral</a>
        <h2 className="chat-directory-title">Mensagens diretas</h2>
        {teammates.map(person => <a href={`#chat/${person.id}`} className="chat-room" aria-current={room?.id === person.id ? 'page' : undefined} key={person.id}>
          <ProfileAvatar user={person}><span className="presence-dot" data-online={Boolean(person.online)} /></ProfileAvatar>
          <span className="min-w-0 wrap-anywhere">{person.name}<small className="block text-muted">{person.online ? 'Online' : 'Offline'}</small></span>
        </a>)}
        {!teammates.length && <p className="p-2 text-sm text-muted">Nenhum outro usuário cadastrado.</p>}
      </nav>
    </div>
    {source.error ? <p className="m-auto p-4 text-center text-sm text-danger" role="alert">{source.error}</p> :
      source.loading ? <p className="m-auto p-4 text-center text-sm text-muted" role="status">Carregando mensagem…</p> :
      peerId !== null && !room ? (
      <p className="m-auto p-4 text-center text-sm text-muted" role="status">{directory.length ? 'Conversa indisponível.' : 'Carregando conversa…'}</p>
    ) : <Conversation room={room} user={user} anchor={source.message} key={source.message ? `message-${source.message.id}` : room?.id ?? 'geral'} />}
  </section>
}
