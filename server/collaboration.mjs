export const meetingAudience = `(meetings.organizer_id = :viewer OR EXISTS (
  SELECT 1 FROM meeting_members WHERE meeting_id = meetings.id AND user_id = :viewer
))`
export const visibleDemand = `owner_id IS NULL
  AND (source_message_id IS NULL OR EXISTS (
    SELECT 1 FROM messages WHERE id = tasks.source_message_id AND (recipient_id IS NULL OR :viewer IN (sender_id, recipient_id))
  ))
  AND (source_note_id IS NULL OR tasks.assignee_id = :viewer OR EXISTS (
    SELECT 1 FROM meeting_notes JOIN meetings ON meetings.id = meeting_notes.meeting_id
    WHERE meeting_notes.id = tasks.source_note_id AND ${meetingAudience}
  ))`

const demandDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
})
const allowedReactions = new Set(['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👏'])

export function initializeCollaboration(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS presence (
      session_token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
      seen_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY, organizer_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL, description TEXT NOT NULL, day TEXT NOT NULL,
      start_time TEXT NOT NULL, end_time TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0,
      format TEXT CHECK (format IN ('online', 'presencial')), meeting_url TEXT, location TEXT
    );
    CREATE TABLE IF NOT EXISTS meeting_members (
      meeting_id INTEGER NOT NULL REFERENCES meetings(id), user_id INTEGER NOT NULL REFERENCES users(id),
      attendance TEXT NOT NULL DEFAULT 'pending' CHECK (attendance IN ('pending', 'confirmed', 'declined')),
      PRIMARY KEY (meeting_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS meeting_notes (
      id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id),
      kind TEXT NOT NULL CHECK (kind IN ('decision', 'followup')), title TEXT NOT NULL, body TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS meeting_notes_meeting ON meeting_notes(meeting_id, id);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, sender_id INTEGER NOT NULL REFERENCES users(id),
      recipient_id INTEGER REFERENCES users(id), body TEXT NOT NULL, sent_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_conversation ON messages(recipient_id, sender_id, id);
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );
    CREATE INDEX IF NOT EXISTS message_reactions_message ON message_reactions(message_id, created_at);
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, meeting_id INTEGER REFERENCES meetings(id),
      demand_id INTEGER REFERENCES tasks(id), demand_kind TEXT, demand_due_date TEXT
    );
    CREATE INDEX IF NOT EXISTS alerts_user ON alerts(user_id, id);
  `)
  transaction(db, () => {
    const taskColumns = db.prepare('PRAGMA table_info(tasks)').all()
    if (!taskColumns.some(({ name }) => name === 'source_message_id')) {
      db.exec('ALTER TABLE tasks ADD COLUMN source_message_id INTEGER REFERENCES messages(id)')
    }
    if (!taskColumns.some(({ name }) => name === 'source_note_id')) {
      db.exec('ALTER TABLE tasks ADD COLUMN source_note_id INTEGER REFERENCES meeting_notes(id)')
    }
    if (!db.prepare('PRAGMA table_info(meeting_members)').all().some(({ name }) => name === 'attendance')) {
      db.exec("ALTER TABLE meeting_members ADD COLUMN attendance TEXT NOT NULL DEFAULT 'pending' CHECK (attendance IN ('pending', 'confirmed', 'declined'))")
    }
    const meetingColumns = db.prepare('PRAGMA table_info(meetings)').all()
    for (const [column, definition] of [['format', "TEXT CHECK (format IN ('online', 'presencial'))"], ['meeting_url', 'TEXT'], ['location', 'TEXT']]) {
      if (!meetingColumns.some(({ name }) => name === column)) db.exec(`ALTER TABLE meetings ADD COLUMN ${column} ${definition}`)
    }
    const alertColumns = db.prepare('PRAGMA table_info(alerts)').all()
    if (!alertColumns.some(({ name }) => name === 'meeting_id')) {
      db.exec('ALTER TABLE alerts ADD COLUMN meeting_id INTEGER REFERENCES meetings(id)')
    }
    if (!alertColumns.some(({ name }) => name === 'demand_id')) {
      db.exec(`
        ALTER TABLE alerts ADD COLUMN demand_id INTEGER REFERENCES tasks(id);
        ALTER TABLE alerts ADD COLUMN demand_kind TEXT;
        ALTER TABLE alerts ADD COLUMN demand_due_date TEXT;
        DROP TRIGGER IF EXISTS alert_new_demand;
        DROP TRIGGER IF EXISTS alert_reassigned_demand;
      `)
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS tasks_source_note ON tasks(source_note_id) WHERE source_note_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS alerts_demand_reminder
        ON alerts(user_id, demand_id, demand_kind, demand_due_date);
      CREATE INDEX IF NOT EXISTS tasks_assignee_due ON tasks(assignee_id, due_date) WHERE owner_id IS NULL;
      CREATE TRIGGER IF NOT EXISTS alert_new_demand AFTER INSERT ON tasks
      WHEN NEW.owner_id IS NULL AND NEW.assignee_id IS NOT NULL
      BEGIN
        INSERT INTO alerts(user_id, text, demand_id, demand_kind)
        VALUES (NEW.assignee_id, 'Nova demanda: ' || NEW.title, NEW.id, 'assignment');
      END;
      CREATE TRIGGER IF NOT EXISTS alert_reassigned_demand AFTER UPDATE OF assignee_id ON tasks
      WHEN NEW.owner_id IS NULL AND NEW.assignee_id IS NOT NULL AND NEW.assignee_id IS NOT OLD.assignee_id
      BEGIN
        INSERT INTO alerts(user_id, text, demand_id, demand_kind)
        VALUES (NEW.assignee_id, 'Demanda atribuída: ' || NEW.title, NEW.id, 'assignment');
      END;
    `)
  })
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const meetingFields = `id, title, description, day, start_time, end_time, organizer_id, format, meeting_url, location,
  (SELECT name FROM users WHERE id = meetings.organizer_id) AS organizer_name,
  (SELECT json_group_array(json_object('id', users.id, 'name', users.name, 'attendance', attendance)) FROM meeting_members
    JOIN users ON users.id = meeting_members.user_id WHERE meeting_id = meetings.id) AS participants`

export function findChatMessage(db, id, userId) {
  return db.prepare(`SELECT messages.id, sender_id, sender.name AS sender_name, body, sent_at, peer.id AS peer_id
    FROM messages JOIN users AS sender ON sender.id = sender_id
    LEFT JOIN users AS peer ON peer.id = CASE
      WHEN recipient_id IS NULL THEN NULL WHEN sender_id = ? THEN recipient_id ELSE sender_id END
    WHERE messages.id = ? AND
      (recipient_id IS NULL OR (peer.active = 1 AND ? IN (sender_id, recipient_id)))`).get(userId, id, userId)
}

function reactionsByMessage(db, messageIds, viewerId) {
  const byMessage = new Map()
  if (!messageIds.length) return byMessage
  const placeholders = messageIds.map(() => '?').join(', ')
  const rows = db.prepare(`SELECT message_reactions.message_id, message_reactions.emoji, message_reactions.user_id, users.name AS user_name
    FROM message_reactions JOIN users ON users.id = message_reactions.user_id
    WHERE message_reactions.message_id IN (${placeholders})
    ORDER BY message_reactions.created_at, message_reactions.user_id`).all(...messageIds)
  for (const row of rows) {
    let emojiMap = byMessage.get(row.message_id)
    if (!emojiMap) {
      emojiMap = new Map()
      byMessage.set(row.message_id, emojiMap)
    }
    let entry = emojiMap.get(row.emoji)
    if (!entry) {
      entry = { emoji: row.emoji, count: 0, reacted: false, users: [] }
      emojiMap.set(row.emoji, entry)
    }
    entry.count++
    if (row.user_id === viewerId) entry.reacted = true
    entry.users.push(row.user_name)
  }
  return byMessage
}

function formatMeeting(meeting) {
  return { ...meeting, participants: JSON.parse(meeting.participants) }
}

function prepareAlerts(db) {
  const addReminders = db.prepare(`INSERT INTO alerts (user_id, text, demand_id, demand_kind, demand_due_date)
    SELECT assignee_id, (CASE WHEN due_date < ? THEN 'Demanda atrasada: ' ELSE 'Prazo próximo: ' END) || title, id,
      CASE WHEN due_date < ? THEN 'overdue' ELSE 'due_soon' END, due_date
    FROM tasks WHERE assignee_id = ? AND due_date <= ? AND status <> 'concluída' AND ${visibleDemand}
    ON CONFLICT(user_id, demand_id, demand_kind, demand_due_date) DO NOTHING`)
  const list = db.prepare(`SELECT alerts.id, alerts.text, alerts.read, alerts.demand_id, alerts.demand_due_date,
    meetings.format AS meeting_format, meetings.location AS meeting_location, meetings.meeting_url,
    count(*) FILTER (WHERE alerts.read = 0) OVER () AS unread_count
    FROM alerts
    LEFT JOIN tasks ON tasks.id = alerts.demand_id AND ${visibleDemand}
    LEFT JOIN meetings ON meetings.id = alerts.meeting_id AND cancelled = 0 AND EXISTS (
      SELECT 1 FROM meeting_members WHERE meeting_id = meetings.id AND user_id = alerts.user_id
    )
    WHERE alerts.user_id = ? AND (alerts.demand_id IS NULL OR tasks.id IS NOT NULL)
      AND (alerts.demand_due_date IS NULL OR (
        tasks.assignee_id = alerts.user_id AND tasks.status <> 'concluída' AND tasks.due_date = alerts.demand_due_date
        AND ((alerts.demand_kind = 'due_soon' AND tasks.due_date BETWEEN ? AND ?)
          OR (alerts.demand_kind = 'overdue' AND tasks.due_date < ?))
      ))
    ORDER BY alerts.id DESC LIMIT 30`)
  const latestIncomingMessage = db.prepare(`SELECT messages.id, messages.sender_id, users.name AS sender_name, messages.body,
    (messages.recipient_id IS NOT NULL) AS is_direct
    FROM messages JOIN users ON users.id = messages.sender_id
    WHERE messages.sender_id <> ? AND (messages.recipient_id IS NULL OR messages.recipient_id = ?)
    ORDER BY messages.id DESC LIMIT 1`)
  return (userId, now) => {
    const today = demandDay.format(now)
    const limit = new Date(`${today}T00:00:00Z`)
    limit.setUTCDate(limit.getUTCDate() + 2)
    const through = limit.toISOString().slice(0, 10)
    addReminders.run({ viewer: userId }, today, today, userId, through)
    const rows = list.all({ viewer: userId }, userId, today, through, today)
    const latest = latestIncomingMessage.get(userId, userId)
    return {
      count: rows[0]?.unread_count ?? 0,
      items: rows.map(({ unread_count, ...item }) => item),
      latest_message: latest ? { ...latest, is_direct: Boolean(latest.is_direct) } : null,
    }
  }
}

export function collaborationApi(db, { readBody, send, field, taskDetails, createMeetingDemand, RequestError }) {
  const alert = db.prepare('INSERT INTO alerts (user_id, text) VALUES (?, ?)')
  const meetingAlert = db.prepare('INSERT INTO alerts (user_id, text, meeting_id) VALUES (?, ?, ?)')
  const listAlerts = prepareAlerts(db)
  const activeUser = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1')
  const meetingById = db.prepare(`SELECT ${meetingFields} FROM meetings WHERE id = ? AND cancelled = 0`)
  const accessibleMeeting = db.prepare(`SELECT organizer_id FROM meetings WHERE id = ? AND cancelled = 0 AND ${meetingAudience}`)
  const noteRows = `SELECT meeting_notes.id, meeting_notes.kind, meeting_notes.title, body, author.name AS author_name,
    meeting_notes.created_at, tasks.id AS demand_id, assignee.name AS assignee_name, tasks.due_date
    FROM meeting_notes JOIN users AS author ON author.id = author_id
    LEFT JOIN tasks ON tasks.source_note_id = meeting_notes.id LEFT JOIN users AS assignee ON assignee.id = tasks.assignee_id
    WHERE meeting_notes.meeting_id = ?`
  const notesByMeeting = db.prepare(`${noteRows} ORDER BY meeting_notes.id DESC`)
  const noteById = db.prepare(`${noteRows} AND meeting_notes.id = ?`)

  async function meetingNotes(request, response, user, meetingId, noteId) {
    const method = request.method
    const meeting = accessibleMeeting.get({ viewer: user.id }, meetingId)
    if (!meeting) throw new RequestError(404, 'Reunião indisponível.')
    if (!noteId && method === 'GET') return send(response, 200, notesByMeeting.all(meetingId))

    if (!noteId && method === 'POST') {
      if (meeting.organizer_id !== user.id) throw new RequestError(403, 'Somente quem organiza a reunião pode registrar decisões e encaminhamentos.')
      const data = await readBody(request)
      const body = field(data, 'body')
      const title = data.kind === 'followup' ? field(data, 'title') : ''
      if (data.kind === 'decision') {
        if (!body || body.length > 2000) throw new RequestError(400, 'Registre uma decisão de até 2.000 caracteres.')
      } else if (data.kind !== 'followup' || !title || title.length > 160 || body.length > 2000) {
        throw new RequestError(400, 'Confira o título e os detalhes do encaminhamento.')
      }
      const note = transaction(db, () => {
        if (!accessibleMeeting.get({ viewer: user.id }, meetingId)) throw new RequestError(404, 'Reunião indisponível.')
        const { lastInsertRowid } = db.prepare(`INSERT INTO meeting_notes (meeting_id, kind, title, body, author_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(meetingId, data.kind, title, body, user.id, Date.now())
        return noteById.get(meetingId, lastInsertRowid)
      })
      return send(response, 201, note)
    }
    if (noteId && method === 'PATCH') {
      if (user.role !== 'admin') throw new RequestError(403, 'Somente o Admin pode criar demandas.')
      const data = await readBody(request)
      const note = transaction(db, () => {
        if (!accessibleMeeting.get({ viewer: user.id }, meetingId)) throw new RequestError(404, 'Reunião indisponível.')
        const current = noteById.get(meetingId, noteId)
        if (current?.kind !== 'followup') throw new RequestError(404, 'Encaminhamento indisponível.')
        if (current.demand_id !== null) return current
        createMeetingDemand(data, user, current)
        return noteById.get(meetingId, noteId)
      })
      return send(response, 200, note)
    }
    throw new RequestError(404, 'Recurso não encontrado.')
  }

  async function meetings(request, response, user, id) {
    const method = request.method
    if (!id && method === 'GET') {
      const records = db.prepare(`SELECT ${meetingFields} FROM meetings WHERE cancelled = 0 AND ${meetingAudience}
        ORDER BY day, start_time, id`).all({ viewer: user.id })
      return send(response, 200, records.map(formatMeeting))
    }
    if (id && method === 'DELETE') {
      const existing = db.prepare('SELECT title FROM meetings WHERE id = ? AND organizer_id = ? AND cancelled = 0').get(id, user.id)
      if (!existing) throw new RequestError(404, 'Reunião indisponível para edição.')
      transaction(db, () => {
        db.prepare('UPDATE meetings SET cancelled = 1 WHERE id = ?').run(id)
        const members = db.prepare('SELECT user_id FROM meeting_members WHERE meeting_id = ?').all(id)
        for (const member of members) alert.run(member.user_id, `Reunião cancelada: ${existing.title}`)
      })
      return send(response, 200, {})
    }
    if ((!id && method === 'POST') || (id && method === 'PATCH')) {
      const data = await readBody(request)
      if (id && Object.keys(data).length === 1 && Object.hasOwn(data, 'attendance')) {
        if (!['confirmed', 'declined', 'pending'].includes(data.attendance)) throw new RequestError(400, 'Informe uma resposta válida para o convite.')
        const meeting = transaction(db, () => {
          const { changes } = db.prepare(`UPDATE meeting_members SET attendance = ? WHERE meeting_id = ? AND user_id = ?
            AND EXISTS (SELECT 1 FROM meetings WHERE id = meeting_id AND cancelled = 0)`).run(data.attendance, id, user.id)
          if (!changes) throw new RequestError(404, 'Convite indisponível.')
          return formatMeeting(meetingById.get(id))
        })
        return send(response, 200, meeting)
      }
      if (id && accessibleMeeting.get({ viewer: user.id }, id)?.organizer_id !== user.id) {
        throw new RequestError(404, 'Reunião indisponível para edição.')
      }
      const [title, description, day] = taskDetails({ ...data, due_date: data.day })
      const start = field(data, 'start_time')
      const end = field(data, 'end_time')
      const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
      if (!day || !clock.test(start) || !clock.test(end) || end <= start) {
        throw new RequestError(400, 'Informe a data e um horário final depois do início.')
      }
      if (!Array.isArray(data.participant_ids) || data.participant_ids.length > 100 || data.participant_ids.some(value => !Number.isSafeInteger(value))) {
        throw new RequestError(400, 'Confira os participantes da reunião.')
      }
      const participants = [...new Set(data.participant_ids)].filter(value => value !== user.id)
      const meeting = transaction(db, () => {
        const current = id ? db.prepare('SELECT format, meeting_url, location FROM meetings WHERE id = ? AND cancelled = 0').get(id) : null
        const format = Object.hasOwn(data, 'format') ? field(data, 'format') : current?.format ?? null
        if (format !== null && format !== 'online' && format !== 'presencial') throw new RequestError(400, 'Escolha o formato da reunião.')
        let meetingUrl = null
        if (format === 'online') {
          try {
            const value = Object.hasOwn(data, 'meeting_url') ? field(data, 'meeting_url') : current?.meeting_url ?? ''
            const link = new URL(value)
            if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password || link.href.length > 2048) throw new Error()
            meetingUrl = link.href
          } catch {
            throw new RequestError(400, 'Informe um link de reunião válido com https:// ou http://.')
          }
        }
        const location = format === 'presencial' ? (Object.hasOwn(data, 'location') ? field(data, 'location') : current?.location ?? '') : ''
        if (location.length > 240) throw new RequestError(400, 'Informe um local de até 240 caracteres.')
        const previous = id ? db.prepare('SELECT user_id FROM meeting_members WHERE meeting_id = ?').all(id) : []
        if (participants.some(value => !activeUser.get(value) && !previous.some(member => member.user_id === value))) {
          throw new RequestError(400, 'Um dos participantes está indisponível.')
        }
        if (id) {
          const result = db.prepare('UPDATE meetings SET title = ?, description = ?, day = ?, start_time = ?, end_time = ?, format = ?, meeting_url = ?, location = ? WHERE id = ? AND cancelled = 0')
            .run(title, description, day, start, end, format, meetingUrl, location || null, id)
          if (!result.changes) throw new RequestError(404, 'Reunião indisponível para edição.')
        } else {
          id = Number(db.prepare('INSERT INTO meetings (organizer_id, title, description, day, start_time, end_time, format, meeting_url, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(user.id, title, description, day, start, end, format, meetingUrl, location || null).lastInsertRowid)
        }
        const addMember = db.prepare('INSERT INTO meeting_members (meeting_id, user_id) VALUES (?, ?)')
        const removeMember = db.prepare('DELETE FROM meeting_members WHERE meeting_id = ? AND user_id = ?')
        for (const participant of participants) {
          const alreadyInvited = previous.some(member => member.user_id === participant)
          if (!alreadyInvited) addMember.run(id, participant)
          meetingAlert.run(participant, `${alreadyInvited ? 'Reunião atualizada' : 'Convite para reunião'}: ${title}`, id)
        }
        for (const member of previous) {
          if (!participants.includes(member.user_id)) {
            removeMember.run(id, member.user_id)
            alert.run(member.user_id, `Convite removido: ${title}`)
          }
        }
        return formatMeeting(meetingById.get(id))
      })
      return send(response, method === 'POST' ? 201 : 200, meeting)
    }
    throw new RequestError(404, 'Recurso não encontrado.')
  }

  return async function handle(request, response, user, token, route, now) {
    const method = request.method
    if (route === '/api/presence' && method === 'POST') {
      db.prepare('INSERT INTO presence VALUES (?, ?) ON CONFLICT(session_token) DO UPDATE SET seen_at = excluded.seen_at').run(token, now)
      send(response, 200, {})
      return true
    }
    if (route === '/api/directory' && method === 'GET') {
      const directory = db.prepare(`SELECT id, name, role, (SELECT version FROM user_avatars WHERE user_id = users.id) AS avatar_version, EXISTS (
        SELECT 1 FROM sessions JOIN presence ON presence.session_token = sessions.token
        WHERE sessions.user_id = users.id AND expires_at > ? AND seen_at >= ?
      ) AS online FROM users WHERE active = 1 ORDER BY name, id`).all(now, now - 65_000)
      send(response, 200, directory)
      return true
    }
    const notesRoute = /^\/api\/meetings\/([1-9]\d*)\/notes(?:\/([1-9]\d*))?$/.exec(route)
    if (notesRoute) {
      const id = Number(notesRoute[1])
      const noteId = notesRoute[2] ? Number(notesRoute[2]) : null
      if (!Number.isSafeInteger(id) || (noteId !== null && !Number.isSafeInteger(noteId))) throw new RequestError(404, 'Reunião indisponível.')
      await meetingNotes(request, response, user, id, noteId)
      return true
    }
    const meetingRoute = /^\/api\/meetings(?:\/([1-9]\d*))?$/.exec(route)
    if (meetingRoute) {
      await meetings(request, response, user, meetingRoute[1] ? Number(meetingRoute[1]) : null)
      return true
    }
    if (route === '/api/alerts') {
      if (method === 'GET') {
        send(response, 200, listAlerts(user.id, now))
        return true
      }
      if (method === 'PATCH') {
        db.prepare('UPDATE alerts SET read = 1 WHERE user_id = ?').run(user.id)
        send(response, 200, {})
        return true
      }
    }
    const alertRoute = /^\/api\/alerts\/([1-9]\d*)$/.exec(route)
    if (alertRoute && method === 'PATCH') {
      const id = Number(alertRoute[1])
      if (!Number.isSafeInteger(id)) throw new RequestError(404, 'Notificação indisponível.')
      const { changes } = db.prepare('UPDATE alerts SET read = 1 WHERE id = ? AND user_id = ?').run(id, user.id)
      if (!changes) throw new RequestError(404, 'Notificação indisponível.')
      send(response, 200, {})
      return true
    }
    const reactionRoute = /^\/api\/chat\/messages\/([1-9]\d*)\/reactions$/.exec(route)
    if (reactionRoute && method === 'POST') {
      const id = Number(reactionRoute[1])
      if (!Number.isSafeInteger(id) || !findChatMessage(db, id, user.id)) {
        throw new RequestError(404, 'Mensagem indisponível.')
      }
      const emoji = field(await readBody(request), 'emoji')
      if (!allowedReactions.has(emoji)) throw new RequestError(400, 'Reação inválida.')
      const reactions = transaction(db, () => {
        const existing = db.prepare('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(id, user.id, emoji)
        if (existing) {
          db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(id, user.id, emoji)
        } else {
          db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(id, user.id, emoji, now)
        }
        return [...(reactionsByMessage(db, [id], user.id).get(id)?.values() ?? [])]
      })
      send(response, 200, { message_id: id, reactions })
      return true
    }
    const messageRoute = /^\/api\/chat\/messages\/([1-9]\d*)$/.exec(route)
    if (messageRoute && method === 'GET') {
      const id = Number(messageRoute[1])
      const message = Number.isSafeInteger(id) && findChatMessage(db, id, user.id)
      if (!message) throw new RequestError(404, 'Mensagem indisponível.')
      send(response, 200, message)
      return true
    }
    const chatRoute = /^\/api\/chat\/(geral|[1-9]\d*)$/.exec(route)
    if (chatRoute && (method === 'GET' || method === 'POST')) {
      const recipient = chatRoute[1] === 'geral' ? null : Number(chatRoute[1])
      if (recipient !== null && (recipient === user.id || !activeUser.get(recipient))) {
        throw new RequestError(404, 'Conversa indisponível.')
      }
      if (method === 'GET') {
        const before = Number(new URL(request.url, 'http://localhost').searchParams.get('before')) || Number.MAX_SAFE_INTEGER
        const result = db.prepare(`SELECT messages.id, sender_id, users.name AS sender_name, body, sent_at FROM messages
          JOIN users ON users.id = sender_id
          WHERE messages.id < ? AND ( (? IS NULL AND recipient_id IS NULL)
          OR (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) )
          ORDER BY messages.id DESC LIMIT 51`).all(before, recipient, user.id, recipient, recipient, user.id)
        const page = result.slice(0, 50).reverse()
        const reactions = reactionsByMessage(db, page.map(message => message.id), user.id)
        send(response, 200, {
          messages: page.map(message => ({ ...message, reactions: [...(reactions.get(message.id)?.values() ?? [])] })),
          more: result.length > 50,
        })
      } else {
        const body = field(await readBody(request), 'body')
        if (!body || body.length > 2000) throw new RequestError(400, 'Escreva uma mensagem de até 2.000 caracteres.')
        if (recipient !== null && !activeUser.get(recipient)) throw new RequestError(404, 'Conversa indisponível.')
        const { lastInsertRowid } = db.prepare('INSERT INTO messages (sender_id, recipient_id, body, sent_at) VALUES (?, ?, ?, ?)').run(user.id, recipient, body, now)
        send(response, 201, { id: Number(lastInsertRowid), sender_id: user.id, sender_name: user.name, body, sent_at: now, reactions: [] })
      }
      return true
    }
    return false
  }
}
