import { Moon, Sun } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'

const systemThemeQuery = '(prefers-color-scheme: dark)'
const themeChanged = 'gest:theme-change'
type ThemePreference = 'light' | 'dark' | 'system'

function themeSnapshot() {
  const preference = document.documentElement.dataset.theme
  if (preference === 'light' || preference === 'dark') return preference
  return window.matchMedia(systemThemeQuery).matches ? 'system-dark' : 'system-light'
}

function subscribeToTheme(update: () => void) {
  const system = window.matchMedia(systemThemeQuery)
  system.addEventListener('change', update)
  window.addEventListener(themeChanged, update)
  return () => {
    system.removeEventListener('change', update)
    window.removeEventListener(themeChanged, update)
  }
}

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribeToTheme, themeSnapshot)
  const preference: ThemePreference = snapshot === 'dark' || snapshot === 'light' ? snapshot : 'system'
  const dark = snapshot === 'dark' || snapshot === 'system-dark'

  function setPreference(next: ThemePreference) {
    if (next === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = next
    try { localStorage.setItem('gest.theme', next) } catch { /* A escolha continua válida nesta aba. */ }
    window.dispatchEvent(new Event(themeChanged))
  }

  return { dark, preference, setPreference }
}

export default function ThemeToggle() {
  const { dark, setPreference } = useTheme()

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121212' : '#ffffff')
  }, [dark])

  const label = dark ? 'Ativar tema claro' : 'Ativar tema escuro'
  return <button className="agenda-icon-button shrink-0" type="button" aria-label={label} title={label} onClick={() => setPreference(dark ? 'light' : 'dark')}>
    {dark ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
  </button>
}
