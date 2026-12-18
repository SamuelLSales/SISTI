import { Download } from 'lucide-react'
import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const standalone = window.matchMedia('(display-mode: standalone)')
const listeners = new Set<() => void>()
let installPrompt: InstallPromptEvent | null = null

function updatePrompt(prompt: InstallPromptEvent | null) {
  installPrompt = prompt
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  standalone.addEventListener('change', listener)
  return () => {
    listeners.delete(listener)
    standalone.removeEventListener('change', listener)
  }
}

function canInstall() {
  return Boolean(installPrompt) && !standalone.matches
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  updatePrompt(event as InstallPromptEvent)
})
window.addEventListener('appinstalled', () => updatePrompt(null))

async function install() {
  const prompt = installPrompt
  if (!prompt) return

  updatePrompt(null)
  try {
    await prompt.prompt()
  } catch (error) {
    console.warn('O navegador não conseguiu abrir a instalação do Sisti.', error)
  }
}

export default function InstallAppButton({ sidebar = false }: { sidebar?: boolean }) {
  const available = useSyncExternalStore(subscribe, canInstall)
  if (!available) return null

  return (
    <button
      type="button"
      aria-label="Instalar Sisti"
      className={sidebar ? 'sidebar-link' : 'install-login-button'}
      onClick={() => void install()}
    >
      <Download size={sidebar ? 20 : 16} aria-hidden="true" />
      <span className={sidebar ? 'sidebar-label' : undefined}>Instalar Sisti</span>
      {sidebar && <span className="sidebar-tooltip" aria-hidden="true">Instalar Sisti</span>}
    </button>
  )
}
