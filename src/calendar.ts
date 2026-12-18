export const timeZone = 'America/Sao_Paulo'
export const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

export function civilDate(day: string) {
  return new Date(`${day}T00:00:00Z`)
}

export function dateKey(date: Date) {
  return date.toISOString().slice(0, 10)
}

export function todayKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

export function shiftDay(day: string, amount: number) {
  const date = civilDate(day)
  date.setUTCDate(date.getUTCDate() + amount)
  return dateKey(date)
}

export function formatDate(day: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'UTC' }).format(civilDate(day))
}

export function monthGrid(day: string) {
  const first = `${day.slice(0, 7)}-01`
  const date = civilDate(first)
  const offset = date.getUTCDay()
  date.setUTCMonth(date.getUTCMonth() + 1, 0)
  const total = Math.ceil((offset + date.getUTCDate()) / 7) * 7
  return Array.from({ length: total }, (_, index) => shiftDay(first, index - offset))
}

const fixedHolidays: Record<string, string> = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalho',
  '09-07': 'Independência do Brasil',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Dia da Consciência Negra',
  '12-25': 'Natal',
}

function goodFriday(year: number) {
  // Datas de Páscoa pelo algoritmo gregoriano de Meeus/Jones/Butcher.
  const cycle = year % 19
  const century = Math.floor(year / 100)
  const withinCentury = year % 100
  const leapCenturies = Math.floor(century / 4)
  const lunarCorrection = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3)
  const moon = (19 * cycle + century - leapCenturies - lunarCorrection + 15) % 30
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(withinCentury / 4) - moon - withinCentury % 4) % 7
  const correction = Math.floor((cycle + 11 * moon + 22 * weekday) / 451)
  const offset = moon + weekday - 7 * correction + 114
  const easter = new Date(Date.UTC(year, Math.floor(offset / 31) - 1, offset % 31 + 1))
  return shiftDay(dateKey(easter), -2)
}

export function holidays(year: number) {
  return { ...Object.fromEntries(Object.entries(fixedHolidays).map(([day, name]) => [`${year}-${day}`, name])), [goodFriday(year)]: 'Paixão de Cristo' }
}
