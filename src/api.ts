export type User = {
  id: number; name: string; email: string; role: 'admin' | 'corporate'; avatar_version: string | null
  birth_date?: string | null; must_change_password?: boolean
}
export type Person = Pick<User, 'id' | 'name' | 'role' | 'avatar_version'> & { online: number }

export async function api<T>(path: string, method = 'GET', data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    signal,
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('O servidor do Sisti está indisponível.')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Não foi possível concluir a operação.')
  return result
}
