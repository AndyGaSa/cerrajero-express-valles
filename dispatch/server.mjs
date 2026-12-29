import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const siteRoot = resolve(directory, '..')
const publicRoot = join(directory, 'public')
const sessionLifetime = 12 * 60 * 60_000
const availabilityLifetime = 30 * 60_000
const positionLifetime = 90_000
const retention = 30 * 24 * 60 * 60_000
const services = new Set(['door', 'locked', 'cylinder', 'car', 'other'])
const zones = new Set(['La Llagosta', 'Mollet del Vallès', 'Santa Perpètua de Mogoda', 'Montcada i Reixac', 'Ripollet', 'Sant Fost de Campsentelles', 'Martorelles', 'Vall d’Hebron', 'Montbau', 'Horta', 'La Teixonera', 'Sant Genís dels Agudells', 'Nou Barris', 'Badalona', 'Sant Adrià de Besòs', 'Otra zona'])
const barcelonaZones = new Set(['Vall d’Hebron', 'Montbau', 'Horta', 'La Teixonera', 'Sant Genís dels Agudells', 'Nou Barris', 'Badalona', 'Sant Adrià de Besòs'])
const activeStates = "'quoted','accepted','enroute','arrived'"
const hash = value => createHash('sha256').update(value).digest('hex')
const token = () => randomBytes(32).toString('base64url')
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

export function passwordHash(password) {
  if (typeof password !== 'string' || password.length < 14 || password.length > 200) throw new Error('Use a password of 14–200 characters')
  const salt = randomBytes(16).toString('hex')
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`
}

function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 200 || !/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded || '')) return false
  const [, salt, digest] = encoded.split('$')
  return timingSafeEqual(Buffer.from(digest, 'hex'), scryptSync(password, salt, 64))
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function ensure(condition, status, message) {
  if (!condition) throw new HttpError(status, message)
}

function clean(value, max, min = 0) {
  ensure(typeof value === 'string' && value.trim().length >= min && value.trim().length <= max, 400, 'Revisa los campos del formulario.')
  return value.trim()
}

function money(value) {
  ensure(Number.isSafeInteger(value) && value >= 100 && value <= 1000000, 400, 'Introduce un precio total válido.')
  return value
}

function eta(value) {
  ensure(Number.isSafeInteger(value) && value >= 1 && value <= 240, 400, 'Introduce una estimación entre 1 y 240 minutos.')
  return value
}

function readCookie(request) {
  const match = /(?:^|;\s*)gg_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie || '')
  return match?.[1]
}

async function readJson(request) {
  ensure((request.headers['content-type'] || '').split(';')[0] === 'application/json', 415, 'Formato no admitido.')
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 8192) throw new HttpError(413, 'Solicitud demasiado grande.')
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    ensure(data && typeof data === 'object' && !Array.isArray(data), 400, 'Solicitud incorrecta.')
    return data
  } catch {
    throw new HttpError(400, 'Solicitud incorrecta.')
  }
}

const mediaTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
}

function json(response, status, body, extra = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra })
  response.end(JSON.stringify(body))
}

function publicJob(job, now) {
  const live = job.status === 'enroute' && job.location_at && now - job.location_at <= positionLifetime
  return {
    reference: job.id,
    status: job.status,
    zone: job.zone,
    service: job.service,
    priceCents: job.price_cents,
    quoteNote: job.quote_note,
    technician: job.technician,
    etaAt: job.eta_at,
    location: live ? { latitude: job.latitude, longitude: job.longitude, updatedAt: job.location_at } : null,
    updatedAt: job.updated_at
  }
}

export function createApp({ databasePath, operators, origins, secureCookies = true, telegramToken, telegramChatIds = [], publicOrigin }) {
  if (!databasePath || !origins?.length || !operators?.length || new Set(operators.map(user => user.id)).size !== operators.length || operators.some(user => !user.id || !user.name || !/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(user.passwordHash))) throw new Error('Configure operator accounts, public origins and a database path before starting')
  mkdirSync(dirname(resolve(databasePath)), { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS operators (id TEXT PRIMARY KEY, name TEXT NOT NULL, available INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (secret_hash TEXT PRIMARY KEY, operator_id TEXT NOT NULL REFERENCES operators(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending',
      zone TEXT NOT NULL, service TEXT NOT NULL, phone TEXT NOT NULL, description TEXT NOT NULL,
      address TEXT, operator_id TEXT REFERENCES operators(id), price_cents INTEGER, quote_note TEXT,
      eta_at INTEGER, latitude REAL, longitude REAL, location_at INTEGER, location_enabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs(status, operator_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
  `)
  if (!database.prepare('PRAGMA table_info(jobs)').all().some(column => column.name === 'location_enabled')) database.exec('ALTER TABLE jobs ADD COLUMN location_enabled INTEGER NOT NULL DEFAULT 0')
  for (const operator of operators) database.prepare('INSERT INTO operators(id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name').run(operator.id, operator.name)
  database.prepare('UPDATE operators SET available = 0').run()
  const operatorById = new Map(operators.map(operator => [operator.id, operator]))
  const counts = new Map()

  function limit(key, maximum, windowMs) {
    const now = Date.now()
    const previous = counts.get(key)
    const entry = previous && previous.until > now ? previous : { count: 0, until: now + windowMs }
    entry.count += 1
    counts.set(key, entry)
    if (counts.size > 20000) {
      for (const [id, value] of counts) if (value.until <= now) counts.delete(id)
      ensure(counts.size <= 20000, 429, 'Demasiadas solicitudes. Inténtalo más tarde.')
    }
    ensure(entry.count <= maximum, 429, 'Demasiadas solicitudes. Inténtalo más tarde.')
  }

  function cleanup(now) {
    database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
    database.prepare("UPDATE jobs SET status = 'cancelled', latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0, eta_at = NULL, updated_at = ? WHERE (status = 'pending' AND created_at < ?) OR (status = 'quoted' AND updated_at < ?) OR (status IN ('accepted','enroute','arrived') AND updated_at < ?)").run(now, now - 24 * 60 * 60_000, now - 2 * 60 * 60_000, now - 7 * 24 * 60 * 60_000)
    database.prepare('UPDATE jobs SET latitude = NULL, longitude = NULL, location_at = NULL WHERE location_at < ?').run(now - positionLifetime)
    database.prepare("DELETE FROM jobs WHERE status IN ('completed','cancelled') AND updated_at < ?").run(now - retention)
  }

  let nextCleanup = 0
  function ready(now) {
    return database.prepare(`SELECT count(*) AS count FROM operators o WHERE o.available = 1 AND o.last_seen >= ? AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.operator_id = o.id AND j.status IN (${activeStates}))`).get(now - availabilityLifetime).count
  }

  function transaction(action) {
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  function authenticate(request, now) {
    const secret = readCookie(request)
    ensure(secret, 401, 'Inicia sesión.')
    const session = database.prepare('SELECT operator_id FROM sessions WHERE secret_hash = ? AND expires_at > ?').get(hash(secret), now)
    ensure(session && operatorById.has(session.operator_id), 401, 'La sesión ha caducado.')
    return session.operator_id
  }

  function getByToken(value) {
    ensure(validToken(value), 404, 'No se encuentra la solicitud.')
    const job = database.prepare('SELECT j.*, o.name AS technician FROM jobs j LEFT JOIN operators o ON o.id = j.operator_id WHERE j.secret_hash = ?').get(hash(value))
    ensure(job, 404, 'No se encuentra la solicitud.')
    return job
  }

  function notify(reference, event = 'nueva solicitud') {
    if (!telegramToken || !telegramChatIds.length) return
    for (const chatId of telegramChatIds) {
      void fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: `García Llaves: ${event} ${reference}. Abre el panel: ${publicOrigin}/panel` }),
        signal: AbortSignal.timeout(7000)
      }).then(response => { if (!response.ok) console.error('Dispatch notification failed') }).catch(() => console.error('Dispatch notification failed'))
    }
  }

  function cookie(secret, maxAge) {
    return `gg_session=${secret}; Path=/api/dispatch; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`
  }

  async function api(request, response, path, now) {
    const ip = request.socket.remoteAddress || 'unknown'
    if (request.method === 'GET' && path === '/health') return json(response, 200, { ready: true, available: ready(now) })
    ensure(request.method === 'POST', 405, 'Método no admitido.')
    ensure(origins.includes(request.headers.origin), 403, 'Origen no autorizado.')
    const data = await readJson(request)
    if (path === '/request') {
      limit(`request:${ip}`, 25, 15 * 60_000)
      ensure(zones.has(data.zone) && services.has(data.service), 400, 'Selecciona la zona y el servicio.')
      const phone = clean(data.phone, 24, 7)
      ensure(/^\+?[0-9 ()-]+$/.test(phone) && phone.replace(/\D/g, '').length >= 7 && phone.replace(/\D/g, '').length <= 15, 400, 'Introduce un teléfono válido.')
      const description = clean(data.description || '', 400)
      ensure(data.authorized === true && data.privacy === true, 400, 'Confirma la autorización y la información de privacidad.')
      const secret = token()
      const id = randomBytes(6).toString('hex').toUpperCase()
      transaction(() => {
        ensure(ready(now) > 0, 409, 'No hay profesionales disponibles en este momento. Llámanos o escríbenos por WhatsApp.')
        database.prepare('INSERT INTO jobs(id, secret_hash, zone, service, phone, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, hash(secret), data.zone, data.service, phone, description, now, now)
      })
      notify(id)
      return json(response, 201, { token: secret, reference: id })
    }

    if (path === '/track' || path === '/customer') {
      limit(`tracking-ip:${ip}`, 600, 60_000)
      const job = getByToken(data.token)
      limit(`track:${job.id}`, 180, 60_000)
      if (path === '/track') return json(response, 200, publicJob(job, now))
      if (data.action === 'accept') {
        ensure(job.status === 'quoted', 409, 'El presupuesto ya no está disponible.')
        ensure(data.authorized === true, 400, 'Confirma que tienes derecho a solicitar el acceso.')
        const address = clean(data.address, 240, 5)
        ensure(database.prepare("UPDATE jobs SET status = 'accepted', address = ?, updated_at = ? WHERE id = ? AND status = 'quoted'").run(address, now, job.id).changes === 1, 409, 'El estado ha cambiado.')
      } else if (data.action === 'cancel') {
        ensure(['pending', 'quoted', 'accepted'].includes(job.status), 409, 'Contacta por teléfono si el profesional ya está en camino.')
        ensure(database.prepare("UPDATE jobs SET status = 'cancelled', latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0, eta_at = NULL, updated_at = ? WHERE id = ? AND status IN ('pending','quoted','accepted')").run(now, job.id).changes === 1, 409, 'El estado ha cambiado.')
      } else throw new HttpError(400, 'Acción desconocida.')
      notify(job.id, data.action === 'accept' ? 'presupuesto aceptado' : 'solicitud cancelada')
      return json(response, 200, publicJob(getByToken(data.token), now))
    }

    if (path === '/login') {
      limit(`login:${ip}`, 20, 15 * 60_000)
      const operator = operatorById.get(data.username)
      const fallback = operators[0].passwordHash
      const valid = verifyPassword(data.password, operator?.passwordHash || fallback)
      ensure(operator && valid, 401, 'Usuario o contraseña incorrectos.')
      const secret = token()
      database.prepare('INSERT INTO sessions(secret_hash, operator_id, expires_at) VALUES (?, ?, ?)').run(hash(secret), operator.id, now + sessionLifetime)
      return json(response, 200, { name: operator.name }, { 'Set-Cookie': cookie(secret, sessionLifetime / 1000) })
    }

    const operatorId = authenticate(request, now)
    limit(`operator:${operatorId}`, 150, 60_000)
    if (path === '/logout') {
      database.prepare('DELETE FROM sessions WHERE secret_hash = ?').run(hash(readCookie(request)))
      database.prepare('UPDATE operators SET available = 0 WHERE id = ?').run(operatorId)
      database.prepare('UPDATE jobs SET latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0 WHERE operator_id = ?').run(operatorId)
      return json(response, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) })
    }
    if (path === '/availability') {
      ensure(typeof data.available === 'boolean', 400, 'Estado incorrecto.')
      database.prepare('UPDATE operators SET available = ?, last_seen = ? WHERE id = ?').run(Number(data.available), now, operatorId)
      return json(response, 200, { available: data.available })
    }
    if (path === '/panel') {
      database.prepare('UPDATE operators SET last_seen = ? WHERE id = ?').run(now, operatorId)
      const operator = database.prepare('SELECT id, name, available FROM operators WHERE id = ?').get(operatorId)
      const pending = database.prepare("SELECT id, zone, service, description, created_at, status FROM jobs WHERE status = 'pending' ORDER BY created_at ASC LIMIT 100").all().map(job => ({ ...job, preferred: operatorId === (barcelonaZones.has(job.zone) ? 'barcelona' : 'andy') })).sort((a, b) => Number(b.preferred) - Number(a.preferred))
      const assigned = database.prepare('SELECT id, status, zone, service, phone, description, address, price_cents, quote_note, eta_at, location_at, created_at, updated_at FROM jobs WHERE operator_id = ? ORDER BY created_at DESC LIMIT 100').all(operatorId)
      const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short' }).format(now)
      const today = assigned.filter(item => item.status === 'completed' && new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short' }).format(item.updated_at) === localDate)
      return json(response, 200, { operator, pending, assigned, today: { count: today.length, totalCents: today.reduce((sum, item) => sum + item.price_cents, 0) } })
    }
    ensure(typeof data.id === 'string' && /^[A-F0-9]{12}$/.test(data.id), 400, 'Referencia incorrecta.')
    if (path === '/quote') {
      const price = money(data.priceCents)
      const note = clean(data.note, 400, 3)
      transaction(() => {
        const operator = database.prepare('SELECT available FROM operators WHERE id = ?').get(operatorId)
        ensure(operator.available, 409, 'Activa tu disponibilidad primero.')
        ensure(!database.prepare(`SELECT id FROM jobs WHERE operator_id = ? AND status IN (${activeStates})`).get(operatorId), 409, 'Ya tienes un servicio activo.')
        ensure(database.prepare("UPDATE jobs SET status = 'quoted', operator_id = ?, price_cents = ?, quote_note = ?, updated_at = ? WHERE id = ? AND status = 'pending'").run(operatorId, price, note, now, data.id).changes === 1, 409, 'Otro profesional ya ha atendido esta solicitud.')
      })
      return json(response, 200, { ok: true })
    }
    const job = database.prepare('SELECT * FROM jobs WHERE id = ? AND operator_id = ?').get(data.id, operatorId)
    ensure(job, 404, 'No se encuentra la solicitud.')
    if (path === '/status') {
      if (data.action === 'enroute') {
        ensure(job.status === 'accepted', 409, 'El cliente debe aceptar el presupuesto antes de salir.')
        database.prepare("UPDATE jobs SET status = 'enroute', eta_at = ?, updated_at = ? WHERE id = ?").run(now + eta(data.etaMinutes) * 60_000, now, job.id)
      } else if (data.action === 'arrived') {
        ensure(job.status === 'enroute', 409, 'Estado incorrecto.')
        database.prepare("UPDATE jobs SET status = 'arrived', latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0, eta_at = NULL, updated_at = ? WHERE id = ?").run(now, job.id)
      } else if (data.action === 'completed') {
        ensure(job.status === 'arrived' && data.authorizationVerified === true, 409, 'Verifica presencialmente la autorización antes de finalizar.')
        database.prepare("UPDATE jobs SET status = 'completed', latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0, eta_at = NULL, updated_at = ? WHERE id = ?").run(now, job.id)
      } else if (data.action === 'cancelled') {
        ensure(['quoted', 'accepted', 'enroute', 'arrived'].includes(job.status), 409, 'Estado incorrecto.')
        database.prepare("UPDATE jobs SET status = 'cancelled', latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0, eta_at = NULL, updated_at = ? WHERE id = ?").run(now, job.id)
      } else throw new HttpError(400, 'Acción desconocida.')
      return json(response, 200, { ok: true })
    }
    if (path === '/location') {
      ensure(job.status === 'enroute', 409, 'La ubicación solo se comparte durante el trayecto.')
      if (data.stop === true) {
        database.prepare('UPDATE jobs SET latitude = NULL, longitude = NULL, location_at = NULL, location_enabled = 0 WHERE id = ?').run(job.id)
      } else if (data.start === true) {
        ensure(data.consent === true, 400, 'Confirma que quieres compartir tu ubicación.')
        database.prepare('UPDATE jobs SET location_enabled = 1 WHERE id = ?').run(job.id)
      } else {
        ensure(job.location_enabled === 1, 409, 'El GPS está desactivado.')
        ensure(data.consent === true && Number.isFinite(data.latitude) && Number.isFinite(data.longitude) && Math.abs(data.latitude) <= 90 && Math.abs(data.longitude) <= 180, 400, 'Ubicación no válida.')
        const latitude = Math.round(data.latitude * 10000) / 10000
        const longitude = Math.round(data.longitude * 10000) / 10000
        database.prepare('UPDATE jobs SET latitude = ?, longitude = ?, location_at = ? WHERE id = ?').run(latitude, longitude, now, job.id)
      }
      return json(response, 200, { ok: true })
    }
    throw new HttpError(404, 'Ruta no encontrada.')
  }

  async function staticFile(request, response, path) {
    const appPages = { '/solicitar': 'request.html', '/seguimiento': 'track.html', '/panel': 'panel.html' }
    let file
    let privatePage = false
    if (Object.hasOwn(appPages, path)) {
      file = join(publicRoot, appPages[path])
      privatePage = true
    } else if (/^\/dispatch-assets\/(app\.js|app\.css|manifest\.webmanifest|icon\.svg)$/.test(path)) {
      file = join(publicRoot, path.split('/').at(-1))
      privatePage = true
    } else if (/^\/assets\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..') && mediaTypes[extname(path)] && extname(path) !== '.html') {
      file = resolve(siteRoot, path.slice(1))
      ensure(file.startsWith(join(siteRoot, 'assets') + sep), 404, 'Página no encontrada.')
    } else if (['/robots.txt', '/sitemap.xml'].includes(path)) {
      file = join(siteRoot, path.slice(1))
    } else if (/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$/.test(path) && !path.startsWith('/dispatch') && !path.startsWith('/api')) {
      const candidate = resolve(siteRoot, path.slice(1))
      ensure(candidate === siteRoot || candidate.startsWith(siteRoot + sep), 404, 'Página no encontrada.')
      const possible = [candidate + '.html', join(candidate, 'index.html')]
      for (const item of possible) {
        if (!item.startsWith(siteRoot + sep)) continue
        if (await stat(item).then(value => value.isFile()).catch(() => false)) { file = item; break }
      }
    }
    ensure(file, 404, 'Página no encontrada.')
    const body = await readFile(file).catch(() => { throw new HttpError(404, 'Página no encontrada.') })
    const headers = { 'Content-Type': mediaTypes[extname(file)] || 'application/octet-stream', 'Cache-Control': privatePage ? 'no-store' : 'public, max-age=300' }
    if (privatePage) {
      headers['X-Robots-Tag'] = 'noindex, nofollow'
      headers['Referrer-Policy'] = 'no-referrer'
      headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src https://www.openstreetmap.org; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    }
    response.writeHead(200, headers)
    response.end(request.method === 'HEAD' ? undefined : body)
  }

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()')
    try {
      const now = Date.now()
      if (now >= nextCleanup) { cleanup(now); nextCleanup = now + 60_000 }
      const path = new URL(request.url, 'http://localhost').pathname.replace(/\/$/, '') || '/'
      if (path.startsWith('/api/dispatch/')) return await api(request, response, path.slice('/api/dispatch'.length), now)
      ensure(request.method === 'GET' || request.method === 'HEAD', 405, 'Método no admitido.')
      await staticFile(request, response, path)
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('Dispatch request failed')
      if (!response.headersSent) json(response, error instanceof HttpError ? error.status : 500, { error: error instanceof HttpError ? error.message : 'No se ha podido completar la solicitud.' })
      else response.end()
    }
  })
  server.requestTimeout = 15000
  server.headersTimeout = 10000
  const cleanupTimer = setInterval(() => { try { cleanup(Date.now()) } catch { console.error('Dispatch cleanup failed') } }, 60_000)
  cleanupTimer.unref()
  server.on('close', () => { clearInterval(cleanupTimer); database.close() })
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const env = process.env
  const publicOrigin = env.PUBLIC_ORIGIN
  if (!publicOrigin || new URL(publicOrigin).origin !== publicOrigin) throw new Error('PUBLIC_ORIGIN must be an origin without a trailing slash')
  const allowHttp = env.ALLOW_INSECURE_HTTP === '1'
  if (!allowHttp && !publicOrigin.startsWith('https://')) throw new Error('HTTPS required in production')
  if (allowHttp && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(publicOrigin)) throw new Error('Insecure development mode is restricted to localhost')
  const operators = [
    { id: 'andy', name: env.OPERATOR_ANDY_NAME || 'Andy', passwordHash: env.OPERATOR_ANDY_HASH },
    { id: 'barcelona', name: env.OPERATOR_BARCELONA_NAME || 'Equipo Barcelona', passwordHash: env.OPERATOR_BARCELONA_HASH }
  ]
  const server = createApp({
    databasePath: env.DATABASE_PATH || './data/dispatch.sqlite',
    operators,
    origins: [publicOrigin],
    secureCookies: !allowHttp,
    telegramToken: env.TELEGRAM_BOT_TOKEN,
    telegramChatIds: (env.TELEGRAM_CHAT_IDS || '').split(',').map(value => value.trim()).filter(Boolean),
    publicOrigin
  })
  const port = Number(env.PORT || 8080)
  server.listen(port, allowHttp ? '127.0.0.1' : '0.0.0.0', () => console.log(`García Llaves dispatch listening on port ${port}`))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close())
}
