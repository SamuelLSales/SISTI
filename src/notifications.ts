export type IncomingChatMessage = {
  id: number
  sender_id: number
  sender_name: string
  body: string
  is_direct?: boolean
}

let audioContext: AudioContext | null = null
let audioUnlocked = false
let lastNotifiedMessageId = 0

function getAudioContext() {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioContext) audioContext = new Ctor()
  return audioContext
}

export function initNotifications() {
  if (typeof window === 'undefined' || audioUnlocked) return
  audioUnlocked = true

  function unlock() {
    const ctx = getAudioContext()
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {})
    if ('Notification' in window && window.isSecureContext && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {})
    }
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
  }

  window.addEventListener('pointerdown', unlock, { passive: true })
  window.addEventListener('keydown', unlock, { passive: true })
}

export function playNotificationSound() {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})

    const now = ctx.currentTime
    const notes = [
      { freq: 880, start: 0, duration: 0.11, peak: 0.14 },
      { freq: 1174.66, start: 0.1, duration: 0.18, peak: 0.16 },
    ]
    for (const note of notes) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(note.freq, now + note.start)
      gain.gain.setValueAtTime(0.0001, now + note.start)
      gain.gain.exponentialRampToValueAtTime(note.peak, now + note.start + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + note.start)
      osc.stop(now + note.start + note.duration + 0.02)
    }
  } catch {
    // Ignora se o navegador bloquear áudio antes da primeira interação.
  }
}

export function seedLastMessageId(id: number | null | undefined) {
  if (typeof id === 'number' && id > lastNotifiedMessageId) {
    lastNotifiedMessageId = id
  }
}

export function notifyIncomingMessage(message: IncomingChatMessage) {
  if (message.id <= lastNotifiedMessageId) return
  lastNotifiedMessageId = message.id

  playNotificationSound()

  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const title = message.is_direct ? `Nova mensagem de ${message.sender_name}` : `${message.sender_name} no Canal geral`
      const preview = message.body.length > 120 ? `${message.body.slice(0, 117)}…` : message.body
      const notice = new Notification(title, {
        body: preview,
        icon: '/sisti-192.png',
        tag: `sisti-chat-${message.id}`,
      })
      notice.onclick = () => {
        window.focus()
        window.location.hash = message.is_direct ? `#chat/${message.sender_id}` : '#chat'
        notice.close()
      }
    } catch {
      // Fallback silencioso caso o sistema bloqueie a notificação nativa.
    }
  }
}
