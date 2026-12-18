import { Camera, Check, Mail, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { api } from './api'
import type { User } from './api'
import { useTheme } from './ThemeToggle'

type ImageProfile = Pick<User, 'id' | 'name' | 'avatar_version'>

export function ProfileAvatar({ user, className = '', children }: { user: ImageProfile; className?: string; children?: ReactNode }) {
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const source = user.avatar_version ? `/api/avatars/${user.id}?v=${encodeURIComponent(user.avatar_version)}` : null
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] ?? '').join('').toLocaleUpperCase('pt-BR')

  return <span className={`profile-avatar ${className}`} aria-hidden="true">
    {source && source !== failedImage ? <img src={source} alt="" onError={() => setFailedImage(source)} /> : initials}
    {children}
  </span>
}

async function preparePhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Escolha uma imagem JPG, PNG ou WebP de até 10 MB.')
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Não foi possível abrir esta imagem.')
  }

  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 192
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Este navegador não conseguiu preparar a foto.')
    const side = Math.min(bitmap.width, bitmap.height)
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
  } finally {
    bitmap.close()
  }
}

type SettingsProps = { user: User; onPhotoChange: (version: string | null) => void }

const themeOptions = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
] as const

function AppearanceSettings() {
  const { preference, setPreference } = useTheme()

  return <section className="settings-card" aria-labelledby="appearance-heading">
    <h2 id="appearance-heading" className="settings-card-title">Aparência</h2>
    <fieldset className="settings-themes" aria-label="Tema do Sisti">
      {themeOptions.map(({ value, label, icon: Icon }) => <label className="settings-theme-choice" key={value}>
        <input className="sr-only" type="radio" name="gest-appearance" value={value} checked={preference === value} onChange={() => setPreference(value)} />
        <span className="settings-theme-tile">
          <span className="settings-theme-preview" data-preview={value} aria-hidden="true"><span /><span /><span /></span>
          <span className="settings-theme-label"><Icon size={15} aria-hidden="true" />{label}</span>
          {preference === value && <span className="settings-theme-check" aria-hidden="true"><Check size={12} /></span>}
        </span>
      </label>)}
    </fieldset>
    <p className="mt-3 text-sm text-muted">A preferência fica salva neste navegador.</p>
  </section>
}

export function ProfileSettings({ user, onPhotoChange }: SettingsProps) {
  const input = useRef<HTMLInputElement>(null)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function updatePhoto(file: File | null) {
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      const result = file
        ? await api<{ avatar_version: string }>('me/avatar', 'PUT', { image: await preparePhoto(file) })
        : await api<{ avatar_version: null }>('me/avatar', 'DELETE')
      onPhotoChange(result.avatar_version)
      setFeedback(file ? 'Foto de perfil atualizada.' : 'Foto de perfil removida.')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const [file] = event.currentTarget.files ?? []
    event.currentTarget.value = ''
    if (file) void updatePhoto(file)
  }

  return <div className="profile-settings">
    <header>
      <h1 className="text-4xl font-bold tracking-tight">Configurações</h1>
    </header>
    <section className="settings-profile" aria-label="Foto de perfil">
      <div className="settings-profile-identity">
        <ProfileAvatar user={user} className="profile-avatar-large" />
        <div className="min-w-0">
          <h2 className="text-2xl font-bold tracking-tight wrap-anywhere">{user.name}</h2>
          <p className="mt-1 text-sm text-muted">Foto de perfil</p>
        </div>
      </div>
      <div className="settings-photo-actions">
        <input type="file" ref={input} accept="image/jpeg,image/png,image/webp" aria-label="Selecionar arquivo de foto" hidden onChange={choosePhoto} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="primary-button flex items-center gap-2" disabled={busy} onClick={() => input.current?.click()}><Camera size={16} aria-hidden="true" />{busy ? 'Salvando…' : user.avatar_version ? 'Trocar foto' : 'Adicionar foto'}</button>
          {user.avatar_version && <button type="button" className="secondary-button text-danger" disabled={busy} onClick={() => void updatePhoto(null)}>Remover foto</button>}
        </div>
        <p className="text-sm text-muted">JPG, PNG ou WebP, até 10 MB.</p>
        {feedback && <p role="status" className="text-sm text-muted">{feedback}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </section>
    <div className="settings-grid">
      <section className="settings-card" aria-labelledby="account-heading">
        <h2 id="account-heading" className="settings-card-title">Dados da conta</h2>
        <dl className="settings-account">
          <div><Mail size={18} aria-hidden="true" /><div><dt>E-mail</dt><dd>{user.email}</dd></div></div>
          <div><ShieldCheck size={18} aria-hidden="true" /><div><dt>Perfil de acesso</dt><dd>{user.role === 'admin' ? 'Administrador' : 'Usuário corporativo'}</dd></div></div>
        </dl>
      </section>
      <AppearanceSettings />
    </div>
  </div>
}
