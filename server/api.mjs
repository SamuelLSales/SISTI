import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { collaborationApi, findChatMessage, initializeCollaboration, meetingAudience, transaction, visibleDemand } from './collaboration.mjs'

try {
  const envPath = resolve('.env')
  if (existsSync(envPath) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envPath)
} catch {
  // Ignora se o arquivo .env não existir ou não puder ser lido.
}

const cookieName = 'gest_session'
const sessionDuration = 8 * 60 * 60
const trustProxy = process.env.GEST_TRUST_PROXY === '1' || process.env.GEST_TRUST_PROXY === 'true'
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
}
const statuses = new Set(['pendente', 'em andamento', 'concluída'])
const taskFields = 'id, title, description, status, due_date'
// SQLite can reuse the largest rowid after deletion. Old links must never point to a new task.
const nextTaskId = '(SELECT max(coalesce((SELECT max(id) FROM tasks), 0), last_deleted) + 1 FROM task_id_floor)'
const demandFields = `${taskFields}, assignee_id, source_message_id,
  (SELECT name FROM users WHERE id = tasks.assignee_id) AS assignee_name,
  (SELECT name FROM users WHERE id = tasks.created_by) AS created_by_name,
  EXISTS (SELECT 1 FROM messages WHERE id = tasks.source_message_id AND recipient_id IS NOT NULL) AS source_is_private,
  (SELECT meetings.id FROM meeting_notes JOIN meetings ON meetings.id = meeting_notes.meeting_id
    WHERE meeting_notes.id = tasks.source_note_id AND meetings.cancelled = 0 AND ${meetingAudience}) AS source_meeting_id`
const activityFields = 'id, kind, actor_name, created_at, body, previous_value, next_value'
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function openDatabase() {
  const path = process.env.GEST_DATABASE_PATH ?? resolve('.gest-data', 'gest.sqlite')
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'corporate')),
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_avatars (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      image BLOB NOT NULL, version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES users(id),
      title TEXT NOT NULL, description TEXT NOT NULL, due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em andamento', 'concluída')),
      assignee_id INTEGER REFERENCES users(id), created_by INTEGER REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner_id);
    CREATE TABLE IF NOT EXISTS task_id_floor (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), last_deleted INTEGER NOT NULL);
    INSERT OR IGNORE INTO task_id_floor VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS demand_activity (
      id INTEGER PRIMARY KEY, demand_id INTEGER NOT NULL REFERENCES tasks(id),
      actor_id INTEGER NOT NULL REFERENCES users(id), actor_name TEXT NOT NULL, created_at INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('comment', 'status', 'due_date', 'assignee')),
      body TEXT, previous_value TEXT, next_value TEXT
    );
    CREATE INDEX IF NOT EXISTS demand_activity_demand ON demand_activity(demand_id, id);
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    const userColumns = db.prepare('PRAGMA table_info(users)').all()
    if (!userColumns.some(({ name }) => name === 'birth_date')) {
      db.exec('ALTER TABLE users ADD COLUMN birth_date TEXT')
    }
    if (!userColumns.some(({ name }) => name === 'must_change_password')) {
      db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0')
    }
    const columns = db.prepare('PRAGMA table_info(tasks)').all()
    for (const column of ['assignee_id', 'created_by']) {
      if (!columns.some(({ name }) => name === column)) {
        db.exec(`ALTER TABLE tasks ADD COLUMN ${column} INTEGER REFERENCES users(id)`)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    db.close()
    throw error
  }
  const hasAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get()
  if (!hasAdmin) {
    const adminEmail = (process.env.GEST_ADMIN_EMAIL ?? '').trim().toLowerCase()
    const adminName = (process.env.GEST_ADMIN_NAME ?? 'Administrador').trim().slice(0, 120) || 'Administrador'
    const adminPassword = process.env.GEST_ADMIN_PASSWORD ?? ''
    if (emailPattern.test(adminEmail) && adminPassword.length > 0 && adminPassword.length <= 128 && adminPassword.trim()) {
      db.prepare("INSERT OR IGNORE INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')")
        .run(adminName, adminEmail, passwordHash(adminPassword))
    } else {
      console.warn('[sisti] Nenhum administrador cadastrado. Defina GEST_ADMIN_EMAIL e GEST_ADMIN_PASSWORD no arquivo .env para criar a conta inicial.')
    }
  }
  initializeCollaboration(db)
  return db
}

function isSecureRequest(request) {
  if (request.socket.encrypted) return true
  if (!trustProxy) return false
  const proto = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase()
  return proto === 'https'
}

function clientIp(request) {
  if (trustProxy && request.headers['x-forwarded-for']) {
    return String(request.headers['x-forwarded-for']).split(',')[0].trim()
  }
  return request.socket.remoteAddress ?? 'unknown'
}

function send(response, status, data) {
  response.writeHead(status, {
    ...securityHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(data))
}

async function readBody(request, maxBytes = 24_576) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Envie os dados em JSON.')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += Buffer.byteLength(chunk)
    if (bytes > maxBytes) {
      request.resume()
      throw new RequestError(413, 'Os dados excedem o limite permitido.')
    }
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data
  } catch {
    throw new RequestError(400, 'Os dados enviados são inválidos.')
  }
}

function field(data, name) {
  return typeof data[name] === 'string' ? data[name].trim() : ''
}

function parseIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null
  return date
}

function taskDetails(data) {
  const title = field(data, 'title')
  const description = field(data, 'description')
  const due = field(data, 'due_date')
  const date = due ? parseIsoDate(due) : null
  if (!title || title.length > 160 || description.length > 2000 || (due && !date)) {
    throw new RequestError(400, 'Confira o título, a descrição e o prazo informado.')
  }
  return [title, description, due || null]
}

function assigneeId(db, value, currentId = null) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RequestError(400, 'Selecione um responsável da equipe.')
  }
  const assignee = db.prepare("SELECT active FROM users WHERE id = ? AND role = 'corporate'").get(value)
  if (!assignee || (!assignee.active && value !== currentId)) {
    throw new RequestError(400, 'Selecione um colaborador ativo da equipe.')
  }
  return value
}

function insertDemand(db, details, assignee, actor, { status = 'pendente', messageId = null, noteId = null } = {}) {
  return db.prepare(`INSERT INTO tasks (id, title, description, due_date, assignee_id, created_by, status, source_message_id, source_note_id)
    VALUES (${nextTaskId}, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${demandFields}`).get({ viewer: actor }, ...details, assignee, actor, status, messageId, noteId)
}

function deleteTask(db, user, scope, id) {
  const demand = scope === 'demands'
  if (demand && user.role !== 'admin') throw new RequestError(403, 'Somente o administrador pode excluir demandas.')
  return transaction(db, () => {
    if (demand) {
      const allowed = db.prepare(`SELECT 1 FROM tasks WHERE id = ? AND ${visibleDemand}`).get({ viewer: user.id }, id)
      if (!allowed) throw new RequestError(404, 'Demanda não encontrada.')
      db.prepare('DELETE FROM alerts WHERE demand_id = ?').run(id)
      db.prepare('DELETE FROM demand_activity WHERE demand_id = ?').run(id)
      db.prepare('DELETE FROM tasks WHERE id = ? AND owner_id IS NULL').run(id)
    } else {
      const { changes } = db.prepare('DELETE FROM tasks WHERE id = ? AND owner_id = ?').run(id, user.id)
      if (!changes) throw new RequestError(404, 'Tarefa não encontrada.')
    }
    db.prepare('UPDATE task_id_floor SET last_deleted = max(last_deleted, ?)').run(id)
    return { id }
  })
}

function recordDemandChanges(db, user, previous, task) {
  const insert = db.prepare(`INSERT INTO demand_activity
    (demand_id, actor_id, actor_name, created_at, kind, previous_value, next_value)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
  const now = Date.now()
  const record = (kind, before, after) => insert.run(task.id, user.id, user.name, now, kind, before, after)
  if (previous.status !== task.status) record('status', previous.status, task.status)
  if (previous.due_date !== task.due_date) record('due_date', previous.due_date, task.due_date)
  if (previous.assignee_id !== task.assignee_id) {
    const sameName = previous.assignee_name === task.assignee_name
    record('assignee',
      sameName ? `${previous.assignee_name} (#${previous.assignee_id})` : previous.assignee_name,
      sameName ? `${task.assignee_name} (#${task.assignee_id})` : task.assignee_name)
  }
}

async function handleDemandActivity(db, request, response, user, demandId) {
  const data = request.method === 'POST' ? await readBody(request) : null
  const demand = db.prepare(`SELECT 1 FROM tasks WHERE id = ? AND ${visibleDemand}`).get({ viewer: user.id }, demandId)
  if (!demand) throw new RequestError(404, 'Demanda não encontrada.')
  if (request.method === 'GET') {
    const items = db.prepare(`SELECT ${activityFields} FROM demand_activity WHERE demand_id = ? ORDER BY id DESC`).all(demandId)
    return send(response, 200, items)
  }
  if (request.method === 'POST') {
    const body = field(data, 'body')
    if (!body || body.length > 2000) throw new RequestError(400, 'Escreva um comentário de até 2.000 caracteres.')
    const item = db.prepare(`INSERT INTO demand_activity (demand_id, actor_id, actor_name, created_at, kind, body)
      VALUES (?, ?, ?, ?, 'comment', ?) RETURNING ${activityFields}`).get(demandId, user.id, user.name, Date.now(), body)
    return send(response, 201, item)
  }
  throw new RequestError(404, 'Recurso não encontrado.')
}

async function handleDemand(db, request, response, user, id) {
  const method = request.method
  const admin = user.role === 'admin'
  if (!id && method === 'GET') {
    return send(response, 200, db.prepare(`SELECT ${demandFields} FROM tasks WHERE ${visibleDemand} ORDER BY id DESC`).all({ viewer: user.id }))
  }
  if (!id && method === 'POST') {
    if (!admin) throw new RequestError(403, 'Somente o Admin pode criar demandas da empresa.')
    const data = await readBody(request)
    const status = data.status === undefined ? 'pendente' : data.status
    if (!statuses.has(status)) throw new RequestError(400, 'Status inválido.')
    const task = transaction(db, () => {
      let source = null
      if (Object.hasOwn(data, 'source_message_id')) {
        const id = data.source_message_id
        source = Number.isSafeInteger(id) && id > 0 && findChatMessage(db, id, user.id)
        if (!source) throw new RequestError(404, 'Mensagem indisponível.')
      }
      const assignee = assigneeId(db, data.assignee_id)
      if (source?.peer_id != null && source.peer_id !== assignee) {
        throw new RequestError(400, 'Selecione um responsável que participe da conversa.')
      }
      return insertDemand(db, taskDetails(data), assignee, user.id, { status, messageId: source?.id })
    })
    return send(response, 201, task)
  }
  if (id && method === 'PATCH') {
    const data = await readBody(request)
    const statusOnly = Object.keys(data).length === 1 && Object.hasOwn(data, 'status')
    if (statusOnly) {
      if (!statuses.has(data.status)) throw new RequestError(400, 'Status inválido.')
    } else if (!admin) {
      throw new RequestError(403, 'Somente o Admin pode editar os dados da demanda.')
    }
    const task = transaction(db, () => {
      const current = db.prepare(`SELECT ${demandFields} FROM tasks WHERE id = ? AND ${visibleDemand}`).get({ viewer: user.id }, id)
      if (!admin && current?.assignee_id !== user.id) {
        throw new RequestError(403, 'Você só pode mover demandas atribuídas a você.')
      }
      if (!current) throw new RequestError(404, 'Demanda não encontrada.')
      if (!statusOnly && current.source_is_private && data.assignee_id !== current.assignee_id) {
        throw new RequestError(400, 'O responsável precisa participar da conversa.')
      }

      const updated = statusOnly
        ? db.prepare(`UPDATE tasks SET status = ? WHERE id = ? RETURNING ${demandFields}`).get({ viewer: user.id }, data.status, id)
        : db.prepare(`UPDATE tasks SET title = ?, description = ?, due_date = ?, assignee_id = ?
          WHERE id = ? RETURNING ${demandFields}`).get({ viewer: user.id }, ...taskDetails(data), assigneeId(db, data.assignee_id, current.assignee_id), id)
      recordDemandChanges(db, user, current, updated)
      return updated
    })
    return send(response, 200, task)
  }
  throw new RequestError(404, 'Recurso não encontrado.')
}

function sessionCookie(request, token, age) {
  const secure = isSecureRequest(request) ? '; Secure' : ''
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`
}

function sessionToken(request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)gest_session=([a-f0-9]{64})(?=;|$)/)?.[1]
  return token ? tokenHash(token) : ''
}

async function handleAvatar(db, request, response, user, route) {
  if (route === '/api/me/avatar' && request.method === 'PUT') {
    const { image } = await readBody(request, 90_000)
    const bytes = typeof image === 'string' ? Buffer.from(image, 'base64') : Buffer.alloc(0)
    if (bytes.length < 8 || bytes.length > 65_536 || bytes.toString('base64') !== image ||
        bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
      throw new RequestError(400, 'A foto enviada é inválida.')
    }
    const version = randomBytes(12).toString('hex')
    const result = db.prepare(`INSERT INTO user_avatars (user_id, image, version) SELECT ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND active = 1)
      ON CONFLICT (user_id) DO UPDATE SET image = excluded.image, version = excluded.version`)
      .run(user.id, bytes, version, user.id)
    if (!result.changes) throw new RequestError(401, 'Entre no Sisti para continuar.')
    return send(response, 200, { avatar_version: version })
  }
  if (route === '/api/me/avatar' && request.method === 'DELETE') {
    db.prepare('DELETE FROM user_avatars WHERE user_id = ?').run(user.id)
    return send(response, 200, { avatar_version: null })
  }
  const match = /^\/api\/avatars\/([1-9]\d*)$/.exec(route)
  if (match && request.method === 'GET') {
    const image = db.prepare('SELECT image FROM user_avatars JOIN users ON users.id = user_avatars.user_id WHERE users.id = ? AND users.active = 1').get(Number(match[1]))
    if (!image) throw new RequestError(404, 'Foto indisponível.')
    response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': image.image.byteLength, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    return response.end(image.image)
  }
  throw new RequestError(404, 'Recurso não encontrado.')
}

function createHandler(db) {
  const dummyPassword = passwordHash(randomBytes(16).toString('hex'))
  const ipAttempts = new Map()
  const emailAttempts = new Map()
  const rateWindowMs = 5 * 60_000

  function recordFailure(bucket, key, now) {
    if (bucket.size > 5000) bucket.clear()
    const entry = bucket.get(key)
    if (!entry || now >= entry.resetAt) {
      bucket.set(key, { count: 1, resetAt: now + rateWindowMs })
    } else {
      entry.count++
    }
  }

  function isBlocked(bucket, key, limit, now) {
    const entry = bucket.get(key)
    if (!entry) return false
    if (now >= entry.resetAt) {
      bucket.delete(key)
      return false
    }
    return entry.count >= limit
  }

  const collaborators = collaborationApi(db, {
    readBody, send, field, taskDetails, RequestError,
    createMeetingDemand(data, user, note) {
      const details = taskDetails({ title: note.title, description: note.body, due_date: data.due_date })
      if (!details[2]) throw new RequestError(400, 'Informe o prazo da demanda.')
      return insertDemand(db, details, assigneeId(db, data.assignee_id), user.id, { noteId: note.id })
    },
  })

  return async function handle(request, response) {
    const route = request.url.split('?')[0]
    const method = request.method
    const now = Date.now()
    const origin = `${isSecureRequest(request) ? 'https' : 'http'}://${request.headers.host}`
    if (method !== 'GET' && request.headers.origin && request.headers.origin !== origin) {
      throw new RequestError(403, 'Origem da solicitação inválida.')
    }

    if (method === 'POST' && route === '/api/login') {
      const ip = clientIp(request)
      if (isBlocked(ipAttempts, ip, 10, now)) {
        throw new RequestError(429, 'Muitas tentativas de login. Aguarde alguns minutos.')
      }

      const data = await readBody(request)
      const email = field(data, 'email').toLowerCase()
      const password = typeof data.password === 'string' ? data.password : ''
      if (email && isBlocked(emailAttempts, email, 6, now)) {
        throw new RequestError(429, 'Muitas tentativas para esta conta. Aguarde alguns minutos.')
      }

      const user = db.prepare('SELECT id, name, email, role, password, birth_date, must_change_password FROM users WHERE email = ? AND active = 1').get(email)
      const expected = user?.password ?? dummyPassword
      if (!password || password.length > 128 || !timingSafeEqual(Buffer.from(expected), Buffer.from(passwordHash(password, expected.split(':')[0]))) || !user) {
        recordFailure(ipAttempts, ip, now)
        if (email) recordFailure(emailAttempts, email, now)
        throw new RequestError(401, 'E-mail ou senha incorretos.')
      }

      if (email) emailAttempts.delete(email)
      const token = randomBytes(32).toString('hex')
      db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token = ?').run(now, sessionToken(request))
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash(token), user.id, now + sessionDuration * 1000)
      response.setHeader('Set-Cookie', sessionCookie(request, token, sessionDuration))
      const avatar = db.prepare('SELECT version FROM user_avatars WHERE user_id = ?').get(user.id)
      return send(response, 200, {
        id: user.id, name: user.name, email: user.email, role: user.role,
        birth_date: user.birth_date ?? null,
        must_change_password: Boolean(user.must_change_password),
        avatar_version: avatar?.version ?? null,
      })
    }

    const token = sessionToken(request)
    if (method === 'POST' && route === '/api/logout') {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token)
      response.setHeader('Set-Cookie', sessionCookie(request, '', 0))
      return send(response, 200, {})
    }
    const user = db.prepare(`
      SELECT users.id, users.name, users.email, users.role, users.birth_date, users.must_change_password, user_avatars.version AS avatar_version FROM sessions
      JOIN users ON users.id = sessions.user_id
      LEFT JOIN user_avatars ON user_avatars.user_id = users.id
      WHERE sessions.token = ? AND sessions.expires_at > ? AND users.active = 1
    `).get(token, now)
    if (method === 'GET' && route === '/api/me') {
      return send(response, 200, user ? { ...user, birth_date: user.birth_date ?? null, must_change_password: Boolean(user.must_change_password) } : null)
    }
    if (!user) throw new RequestError(401, 'Entre no Sisti para continuar.')

    if (route === '/api/me/password' && method === 'POST') {
      const data = await readBody(request)
      const stored = db.prepare('SELECT password FROM users WHERE id = ?').get(user.id)?.password ?? dummyPassword
      if (!user.must_change_password) {
        const current = typeof data.current_password === 'string' ? data.current_password : ''
        if (!current || current.length > 128 || !timingSafeEqual(Buffer.from(stored), Buffer.from(passwordHash(current, stored.split(':')[0])))) {
          throw new RequestError(400, 'A senha atual está incorreta.')
        }
      }
      const nextPassword = typeof data.new_password === 'string' ? data.new_password : ''
      if (!nextPassword || nextPassword.length > 128 || !nextPassword.trim()) {
        throw new RequestError(400, 'Informe uma nova senha válida.')
      }
      if (timingSafeEqual(Buffer.from(stored), Buffer.from(passwordHash(nextPassword, stored.split(':')[0])))) {
        throw new RequestError(400, 'A nova senha deve ser diferente da senha atual.')
      }
      const newToken = randomBytes(32).toString('hex')
      transaction(db, () => {
        db.prepare('UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?').run(passwordHash(nextPassword), user.id)
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash(newToken), user.id, now + sessionDuration * 1000)
      })
      response.setHeader('Set-Cookie', sessionCookie(request, newToken, sessionDuration))
      return send(response, 200, { must_change_password: false })
    }

    if (route === '/api/me/avatar' || route.startsWith('/api/avatars/')) return handleAvatar(db, request, response, user, route)

    if (await collaborators(request, response, user, token, route, now)) return

    if (route === '/api/users' && (method === 'GET' || method === 'POST')) {
      if (user.role !== 'admin') throw new RequestError(403, 'Somente o Admin pode gerenciar a equipe.')
      if (method === 'GET') {
        // Negative IDs are anonymous references retained for historical records.
        return send(response, 200, db.prepare('SELECT id, name, email, role, birth_date, active FROM users WHERE id > 0 ORDER BY name, id').all())
      }

      const data = await readBody(request)
      const name = field(data, 'name')
      const birthDate = field(data, 'birth_date')
      const parsedBirthDate = parseIsoDate(birthDate)
      const todayIso = new Date(now).toISOString().slice(0, 10)
      const email = field(data, 'email').toLowerCase()
      const password = typeof data.password === 'string' ? data.password : ''
      const role = data.role === undefined || data.role === '' ? 'corporate' : field(data, 'role')
      if (role !== 'admin' && role !== 'corporate') {
        throw new RequestError(400, 'Tipo de acesso inválido.')
      }
      if (!name || name.length > 120 || !parsedBirthDate || birthDate > todayIso || email.length > 254 || !emailPattern.test(email) || !password || password.length > 128 || !password.trim()) {
        throw new RequestError(400, 'Informe nome completo, data de nascimento válida, e-mail válido e senha.')
      }
      const result = db.prepare('INSERT OR IGNORE INTO users (name, email, password, role, birth_date, must_change_password) VALUES (?, ?, ?, ?, ?, 1)')
        .run(name, email, passwordHash(password), role, birthDate)
      if (!result.changes) throw new RequestError(409, 'Já existe uma conta com esse e-mail.')
      return send(response, 201, { id: Number(result.lastInsertRowid), name, email, role, birth_date: birthDate, active: 1 })
    }

    const accountRoute = /^\/api\/users\/(\d+)$/.exec(route)
    if (accountRoute && method === 'DELETE') {
      if (user.role !== 'admin') throw new RequestError(403, 'Somente o Admin pode gerenciar a equipe.')
      const id = Number(accountRoute[1])
      if (id === user.id) throw new RequestError(400, 'Você não pode excluir a própria conta.')
      transaction(db, () => {
        const existing = db.prepare('SELECT id FROM users WHERE id = ? AND id > 0').get(id)
        if (!existing) throw new RequestError(404, 'Conta não encontrada.')
        db.prepare('DELETE FROM message_reactions WHERE user_id = ? OR message_id IN (SELECT id FROM messages WHERE sender_id = ? OR recipient_id = ?)').run(id, id, id)
        db.prepare('DELETE FROM alerts WHERE user_id = ? OR meeting_id IN (SELECT id FROM meetings WHERE organizer_id = ?) OR demand_id IN (SELECT id FROM tasks WHERE owner_id = ?)').run(id, id, id)
        db.prepare('DELETE FROM demand_activity WHERE actor_id = ? OR demand_id IN (SELECT id FROM tasks WHERE owner_id = ?)').run(id, id)
        db.prepare('UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ?').run(id)
        db.prepare('UPDATE tasks SET created_by = NULL WHERE created_by = ?').run(id)
        db.prepare('UPDATE tasks SET source_message_id = NULL WHERE source_message_id IN (SELECT id FROM messages WHERE sender_id = ? OR recipient_id = ?)').run(id, id)
        db.prepare('UPDATE tasks SET source_note_id = NULL WHERE source_note_id IN (SELECT id FROM meeting_notes WHERE author_id = ? OR meeting_id IN (SELECT id FROM meetings WHERE organizer_id = ?))').run(id, id)
        db.prepare('DELETE FROM tasks WHERE owner_id = ?').run(id)
        db.prepare('DELETE FROM meeting_notes WHERE author_id = ? OR meeting_id IN (SELECT id FROM meetings WHERE organizer_id = ?)').run(id, id)
        db.prepare('DELETE FROM meeting_members WHERE user_id = ? OR meeting_id IN (SELECT id FROM meetings WHERE organizer_id = ?)').run(id, id)
        db.prepare('DELETE FROM meetings WHERE organizer_id = ?').run(id)
        db.prepare('DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?').run(id, id)
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
        db.prepare('DELETE FROM user_avatars WHERE user_id = ?').run(id)
        db.prepare('DELETE FROM users WHERE id = ?').run(id)
      })
      return send(response, 200, { id })
    }
    if (accountRoute && method === 'PATCH') {
      if (user.role !== 'admin') throw new RequestError(403, 'Somente o Admin pode gerenciar a equipe.')
      const id = Number(accountRoute[1])
      if (id === user.id) throw new RequestError(400, 'Você não pode alterar a permissão ou desativar a própria conta.')
      const data = await readBody(request)
      const hasActive = Object.hasOwn(data, 'active')
      const hasRole = Object.hasOwn(data, 'role')
      if (!hasActive && !hasRole) throw new RequestError(400, 'Informe o campo a atualizar.')
      if (hasActive && typeof data.active !== 'boolean') throw new RequestError(400, 'Situação da conta inválida.')
      if (hasRole && data.role !== 'admin' && data.role !== 'corporate') throw new RequestError(400, 'Tipo de acesso inválido.')
      const current = db.prepare('SELECT id, active, role FROM users WHERE id = ? AND id > 0').get(id)
      if (!current) throw new RequestError(404, 'Conta não encontrada.')
      const nextActive = hasActive ? Number(data.active) : current.active
      const nextRole = hasRole ? data.role : current.role
      const result = db.prepare('UPDATE users SET active = ?, role = ? WHERE id = ? RETURNING id, name, email, role, birth_date, active')
        .get(nextActive, nextRole, id)
      if (!nextActive) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
      return send(response, 200, result)
    }

    const activityRoute = /^\/api\/demands\/([1-9]\d*)\/activity$/.exec(route)
    if (activityRoute) {
      const demandId = Number(activityRoute[1])
      if (!Number.isSafeInteger(demandId)) throw new RequestError(404, 'Demanda não encontrada.')
      return handleDemandActivity(db, request, response, user, demandId)
    }

    const taskRoute = /^\/api\/(demands|personal)(?:\/(\d+))?$/.exec(route)
    if (taskRoute) {
      const [, scope, rawId] = taskRoute
      const id = rawId ? Number(rawId) : null
      if (rawId && (!Number.isSafeInteger(id) || id < 1)) throw new RequestError(404, 'Recurso não encontrado.')
      if (id && method === 'DELETE') return send(response, 200, deleteTask(db, user, scope, id))
      if (scope === 'demands') return handleDemand(db, request, response, user, id)
      if (!id && method === 'GET') {
        return send(response, 200, db.prepare(`SELECT ${taskFields} FROM tasks WHERE owner_id = ? ORDER BY id DESC`).all(user.id))
      }
      if (!id && method === 'POST') {
        const data = await readBody(request)
        const task = db.prepare(`INSERT INTO tasks (id, owner_id, title, description, due_date) VALUES (${nextTaskId}, ?, ?, ?, ?) RETURNING ${taskFields}`)
          .get(user.id, ...taskDetails(data))
        return send(response, 201, task)
      }
      if (id && method === 'PATCH') {
        const data = await readBody(request)
        let task
        if (Object.hasOwn(data, 'status')) {
          if (!statuses.has(data.status)) throw new RequestError(400, 'Status inválido.')
          task = db.prepare(`UPDATE tasks SET status = ? WHERE id = ? AND owner_id = ? RETURNING ${taskFields}`)
            .get(data.status, id, user.id)
        } else {
          task = db.prepare(`UPDATE tasks SET title = ?, description = ?, due_date = ? WHERE id = ? AND owner_id = ? RETURNING ${taskFields}`)
            .get(...taskDetails(data), id, user.id)
        }
        if (!task) throw new RequestError(404, 'Tarefa não encontrada.')
        return send(response, 200, task)
      }
    }

    throw new RequestError(404, 'Recurso não encontrado.')
  }
}

export default function gestApi() {
  function addMiddleware(server) {
    const db = openDatabase()
    const handle = createHandler(db)
    server.httpServer?.once('close', () => db.close())
    server.middlewares.use((request, response, next) => {
      for (const [header, value] of Object.entries(securityHeaders)) response.setHeader(header, value)
      if (!request.url?.startsWith('/api/')) return next()
      void handle(request, response).catch(error => {
        if (error instanceof RequestError) return send(response, error.status, { error: error.message })
        server.config.logger.error(error.stack ?? String(error))
        send(response, 500, { error: 'Não foi possível concluir a operação.' })
      })
    })
  }

  return { name: 'gest-api', configureServer: addMiddleware, configurePreviewServer: addMiddleware }
}
