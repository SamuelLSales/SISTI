import { CalendarDays, ClipboardList, Eye, EyeOff, House, ListTodo, LockKeyhole, LogOut, Mail, MessageCircle, PanelLeftClose, PanelLeftOpen, Settings, UsersRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from './api'
import type { User } from './api'
import { PersonalTasksSection, TeamSection } from './WorkspaceSections'
import DemandBoard from './DemandBoard'
import Agenda from './Agenda'
import Chat from './Chat'
import { AlertsMenu, useWorkspaceActivity } from './WorkspaceActivity'
import ThemeToggle from './ThemeToggle'
import { ProfileAvatar, ProfileSettings } from './ProfileSettings'
import PeopleSearch from './PeopleSearch'
import MyDay from './MyDay'
import InstallAppButton from './InstallAppButton'
import { features } from './features'

function Brand({ login = false }: { login?: boolean }) {
  return (
    <div className={login ? 'login-identity' : 'sidebar-brand'}>
      <span className="sisti-logo" role="img" aria-label="Sisti" />
    </div>
  )
}

function Login({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#282828')
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      onSuccess(await api<User>('login', 'POST', Object.fromEntries(form)))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-layout">
      <section className="login-form" aria-labelledby="login-title">
        <Brand login />
        <h1 id="login-title">Acesse sua conta</h1>
        <p className="mt-2 text-muted">Use seu e-mail corporativo para entrar.</p>

        <form className="mt-8 space-y-5" onSubmit={handleSubmit} onChange={() => error && setError('')}>
          <div>
            <label className="field-label" htmlFor="email">E-mail corporativo</label>
            <div className="field">
              <Mail size={17} aria-hidden="true" />
              <input id="email" name="email" type="email" placeholder="nome@empresa.com" autoComplete="username" required aria-invalid={Boolean(error)} aria-describedby={error ? 'login-error' : undefined} />
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="password">Senha</label>
            <div className="field">
              <LockKeyhole size={17} aria-hidden="true" />
              <input id="password" name="password" type={showPassword ? 'text' : 'password'} placeholder="Sua senha" autoComplete="current-password" required aria-invalid={Boolean(error)} aria-describedby={error ? 'login-error' : undefined} />
              <button type="button" className="visibility-button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          {error && <p id="login-error" role="alert" className="text-sm text-danger">{error}</p>}
          <button className="primary-button w-full" type="submit" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </form>
        <p className="mt-7 flex items-center justify-center gap-2 text-[0.8125rem] text-muted">
          <LockKeyhole size={14} aria-hidden="true" /> Acesso restrito a colaboradores
        </p>
        <InstallAppButton />
      </section>
    </main>
  )
}

const sections = [
  { id: 'inicio', label: 'Início', icon: House },
  { id: 'agenda', label: 'Agenda', icon: CalendarDays },
  { id: 'demandas', label: 'Demandas', icon: ClipboardList },
  { id: 'tarefas-pessoais', label: 'Tarefas pessoais', icon: ListTodo },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'equipe', label: 'Equipe', icon: UsersRound },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
] as const

function isSectionEnabled(id: typeof sections[number]['id']) {
  if (id === 'demandas') return features.demands
  if (id === 'tarefas-pessoais') return features.personalTasks
  return true
}

function currentSection(hash: string, admin: boolean) {
  const sectionHash = hash === '#meu-acesso' ? '#configuracoes' : hash
  const section = sections.find(({ id }) => sectionHash === `#${id}`)
  return !section || !isSectionEnabled(section.id) || (section.id === 'equipe' && !admin) ? sections[0] : section
}

function FirstAccessPasswordModal({ user, onComplete }: { user: User; onComplete: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const firstName = user.name.split(/\s+/)[0]

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLInputElement>('input[name="new_password"]')?.focus()
    return () => dialog?.close()
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const newPassword = String(form.get('new_password') ?? '')
    const confirmPassword = String(form.get('confirm_password') ?? '')
    if (newPassword !== confirmPassword) {
      setError('As senhas informadas não coincidem.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api('me/password', 'POST', { new_password: newPassword })
      onComplete()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function keepCurrent() {
    setBusy(true)
    setError('')
    try {
      await api('me/password', 'POST', { keep_current: true })
      onComplete()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className="agenda-dialog" aria-labelledby="first-access-title" onCancel={event => event.preventDefault()}>
      <header className="agenda-dialog-header">
        <h2 id="first-access-title" className="text-xl font-bold">Primeiro acesso</h2>
      </header>
      <p className="mt-2 text-sm text-muted">
        Olá, {firstName}! Você entrou com uma senha inicial. Se quiser, defina uma nova senha pessoal agora.
      </p>
      <form className="mt-5 grid gap-4" onSubmit={handleSubmit} onChange={() => error && setError('')} autoComplete="off">
        <label className="form-label">Nova senha
          <div className="field">
            <LockKeyhole size={17} aria-hidden="true" />
            <input name="new_password" type={showNew ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={128} placeholder="Mínimo 8 caracteres" required readOnly={busy} />
            <button type="button" className="visibility-button" onClick={() => setShowNew(visible => !visible)} aria-label={showNew ? 'Ocultar senha' : 'Mostrar senha'}>
              {showNew ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </label>
        <label className="form-label">Confirmar nova senha
          <div className="field">
            <LockKeyhole size={17} aria-hidden="true" />
            <input name="confirm_password" type={showConfirm ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={128} placeholder="Repita a nova senha" required readOnly={busy} />
            <button type="button" className="visibility-button" onClick={() => setShowConfirm(visible => !visible)} aria-label={showConfirm ? 'Ocultar senha' : 'Mostrar senha'}>
              {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void keepCurrent()}>Manter senha atual</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Salvando…' : 'Salvar nova senha'}</button>
        </div>
      </form>
    </dialog>
  )
}

function Workspace({ user, onLogout, onPhotoChange, onPasswordReady }: { user: User; onLogout: () => Promise<void>; onPhotoChange: (version: string | null) => void; onPasswordReady: () => void }) {
  const activity = useWorkspaceActivity()
  const admin = user.role === 'admin'
  const role = admin ? 'Administrador' : 'Usuário corporativo'
  const [hash, setHash] = useState(() => window.location.hash)
  const itemRoute = /^#(agenda|demandas|tarefas-pessoais|chat)\/([1-9]\d*)$/.exec(hash)
  const messageRoute = /^#(chat|demandas\/nova)\/mensagem\/([1-9]\d*)$/.exec(hash)
  const rawItemId = Number(itemRoute?.[2])
  const itemId = Number.isSafeInteger(rawItemId) ? rawItemId : null
  const rawMessageId = Number(messageRoute?.[2])
  const messageId = Number.isSafeInteger(rawMessageId) ? rawMessageId : null
  const sectionHash = messageRoute && messageId !== null ? `#${messageRoute[1].split('/')[0]}`
    : itemRoute && itemId !== null ? `#${itemRoute[1]}` : hash
  const section = currentSection(sectionHash, admin)
  const [dayAssignee, setDayAssignee] = useState('all')
  const [calendarSlot, setCalendarSlot] = useState<HTMLDivElement | null>(null)
  const [expanded, setExpanded] = useState(() => !window.matchMedia('(max-width: 620px)').matches)
  const [leaving, setLeaving] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const firstName = user.name.split(/\s+/)[0]
  const onlineCount = activity.directory.filter(person => person.id !== user.id && person.online).length

  useEffect(() => {
    function syncSection() {
      setHash(window.location.hash)
    }

    window.addEventListener('hashchange', syncSection)
    return () => window.removeEventListener('hashchange', syncSection)
  }, [])

  function replaceRoute(nextHash: string) {
    window.history.replaceState(window.history.state, '', nextHash)
    setHash(nextHash)
  }

  async function signOut() {
    setLeaving(true)
    setLogoutError('')
    try {
      await onLogout()
    } catch (error) {
      setLogoutError((error as Error).message)
      setLeaving(false)
    }
  }

  return (
    <div className="admin-layout" data-expanded={expanded}>
      <aside className="admin-sidebar">
        <div className="sidebar-heading">
          <Brand />
          <button type="button" className="sidebar-toggle" aria-expanded={expanded} aria-controls="admin-navigation" aria-label={expanded ? 'Recolher barra lateral' : 'Expandir barra lateral'} title={expanded ? 'Recolher barra lateral' : 'Expandir barra lateral'} onClick={() => setExpanded(open => !open)}>
            {expanded ? <PanelLeftClose size={19} aria-hidden="true" /> : <PanelLeftOpen size={19} aria-hidden="true" />}
          </button>
        </div>
        <nav id="admin-navigation" aria-label="Menu principal" className="sidebar-navigation">
          {sections.filter(({ id }) => isSectionEnabled(id) && (id !== 'equipe' || admin)).map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              href={`#${id}`}
              className="sidebar-link"
              aria-label={label}
              aria-current={section.id === id ? 'page' : undefined}
              onClick={() => {
                if (window.matchMedia('(max-width: 620px)').matches) setExpanded(false)
              }}
            >
              <Icon size={20} aria-hidden="true" />
              <span className="sidebar-label" aria-hidden="true">{label}</span>
              <span className="sidebar-tooltip" aria-hidden="true">{label}</span>
            </a>
          ))}
          <InstallAppButton sidebar />
          {section.id === 'agenda' && expanded && <div className="sidebar-calendar" ref={setCalendarSlot} />}
        </nav>
      </aside>
      <div className="min-w-0" data-workspace-page={section.id}>
        <header className="admin-header">
          <PeopleSearch directory={activity.directory} userId={user.id} />
          <div className="admin-header-actions">
            <div className="flex items-center gap-2">
              <AlertsMenu alerts={activity.alerts} markRead={activity.markAlertsRead} />
              <a href="#configuracoes" className="agenda-icon-button settings-shortcut shrink-0" aria-label="Abrir configurações" title="Configurações" aria-current={section.id === 'configuracoes' ? 'page' : undefined}><Settings size={19} aria-hidden="true" /></a>
              <ThemeToggle />
            </div>
            <div className="header-profile">
              <ProfileAvatar user={user} />
              <span className="admin-profile-name"><strong>{firstName}</strong><small>{role}</small></span>
            </div>
            <button className="secondary-button admin-logout flex items-center gap-2" aria-label="Sair" onClick={() => void signOut()} disabled={leaving}><LogOut size={16} aria-hidden="true" /><span className="hidden min-[421px]:inline">Sair</span></button>
          </div>
        </header>
        <main className={section.id === 'inicio' ? 'home-page' : section.id === 'agenda' ? 'agenda-page' : section.id === 'chat' ? 'chat-page' : section.id === 'demandas' ? 'demand-workspace' : 'workspace-content'}>
          {logoutError && <p role="alert" className="mb-4 text-sm text-danger">{logoutError}</p>}
          {section.id === 'inicio' ? (
            <>
              <MyDay user={user} directory={activity.directory} assignee={dayAssignee} onAssigneeChange={setDayAssignee} />
              <nav className="home-shortcuts" aria-label="Acesso rápido">
                {features.demands && <a href="#demandas"><ClipboardList size={18} aria-hidden="true" />Demandas da empresa</a>}
                <a href="#agenda"><CalendarDays size={18} aria-hidden="true" />Agenda</a>
                <a href="#chat"><MessageCircle size={18} aria-hidden="true" />Chat da equipe
                  <span data-online={onlineCount > 0}>{onlineCount} online</span>
                </a>
              </nav>
            </>
          ) : section.id === 'demandas' ? <DemandBoard user={user} directory={activity.directory} demandId={itemId} sourceId={admin ? messageId : null} replaceRoute={replaceRoute} /> : section.id === 'agenda' ? <Agenda calendarSlot={calendarSlot} user={user} directory={activity.directory} meetingId={itemId} clearItemLink={() => replaceRoute('#agenda')} /> : section.id === 'chat' ? <Chat user={user} directory={activity.directory} recipientId={itemId} messageId={messageId} /> : section.id === 'configuracoes' ? <ProfileSettings user={user} onPhotoChange={onPhotoChange} /> : (
            <>
              <h1 className="text-4xl font-bold tracking-tight">{section.label}</h1>
              {section.id === 'tarefas-pessoais' && <PersonalTasksSection taskId={itemId} clearItemLink={() => replaceRoute('#tarefas-pessoais')} />}
              {section.id === 'equipe' && <TeamSection directory={activity.directory} />}
            </>
          )}
        </main>
      </div>
      {user.must_change_password && <FirstAccessPasswordModal user={user} onComplete={onPasswordReady} />}
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    api<User | null>('me', 'GET', undefined, controller.signal)
      .then(setUser)
      .catch((error: Error) => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [])

  if (error) return <main className="p-8"><p role="alert">{error}</p><button className="secondary-button mt-4" onClick={() => window.location.reload()}>Tentar novamente</button></main>
  if (user === undefined) return <main className="p-8 text-muted" role="status">Carregando…</main>
  if (!user) return <Login onSuccess={setUser} />

  return <Workspace
    user={user}
    onPhotoChange={version => setUser(current => current ? { ...current, avatar_version: version } : current)}
    onPasswordReady={() => setUser(current => current ? { ...current, must_change_password: false } : current)}
    onLogout={async () => {
      await api('logout', 'POST')
      setUser(null)
    }}
  />
}
