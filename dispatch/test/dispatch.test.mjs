import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createApp, passwordHash } from '../server.mjs'

const origin = 'http://localhost:3000'
const password = 'test-password-not-for-production'
const operators = [
  { id: 'andy', name: 'Andy', passwordHash: passwordHash(password) },
  { id: 'barcelona', name: 'Barcelona', passwordHash: passwordHash(password) }
]

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'garcia-dispatch-'))
  const server = createApp({ databasePath: join(dir, 'test.sqlite'), origins: [origin], operators, secureCookies: false, publicOrigin: origin })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  async function post(path, body = {}, cookie, allowedOrigin = origin) {
    const response = await fetch(base + '/api/dispatch/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: allowedOrigin, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  async function login(username) {
    const result = await post('login', { username, password })
    assert.equal(result.status, 200)
    assert.ok(result.cookie)
    return result.cookie
  }
  return { base, post, login }
}

const request = { zone: 'La Llagosta', service: 'door', phone: '+34600000000', description: 'Puerta cerrada', authorized: true, privacy: true }

test('full customer journey, exclusive assignment, authorization and GPS privacy', async t => {
  const { base, post, login } = await fixture(t)
  assert.deepEqual(await fetch(base + '/api/dispatch/health').then(r => r.json()), { ready: true, available: 0 })
  assert.equal((await post('request', request)).status, 409)
  assert.equal((await post('request', request, undefined, 'https://other.invalid')).status, 403)
  assert.equal((await post('panel')).status, 401)
  assert.equal((await post('login', { username: 'andy', password: 'bad-password' })).status, 401)
  const [andy, barcelona] = await Promise.all([login('andy'), login('barcelona')])
  assert.equal((await post('availability', { available: true }, andy)).status, 200)
  assert.equal((await post('availability', { available: true }, barcelona)).status, 200)
  assert.equal((await post('request', { ...request, privacy: false })).status, 400)
  const created = await post('request', request)
  assert.equal(created.status, 201)
  const { token, reference: id } = created.data
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal((await post('track', { token: 'A'.repeat(43) })).status, 404)
  let tracking = (await post('track', { token })).data
  assert.equal(tracking.status, 'pending')
  assert.equal(tracking.phone, undefined)
  assert.equal(tracking.address, undefined)
  assert.equal(tracking.secret_hash, undefined)
  assert.equal((await post('panel', {}, andy)).data.pending[0].phone, undefined)
  const quote = { id, priceCents: 8900, note: 'Desplazamiento, apertura e IVA incluidos' }
  const results = await Promise.all([post('quote', quote, andy), post('quote', quote, barcelona)])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const winner = results[0].status === 200 ? andy : barcelona
  const loser = winner === andy ? barcelona : andy
  assert.equal((await post('status', { id, action: 'enroute', etaMinutes: 12 }, winner)).status, 409)
  assert.equal((await post('status', { id, action: 'cancelled' }, loser)).status, 404)
  tracking = (await post('track', { token })).data
  assert.equal(tracking.priceCents, 8900)
  assert.equal(tracking.status, 'quoted')
  assert.equal((await post('customer', { token, action: 'accept', address: 'Calle Test 123', authorized: false })).status, 400)
  assert.equal((await post('customer', { token, action: 'accept', address: 'Calle Test 123', authorized: true })).status, 200)
  assert.equal((await post('panel', {}, winner)).data.assigned[0].address, 'Calle Test 123')
  assert.equal((await post('panel', {}, loser)).data.assigned.length, 0)
  assert.equal((await post('location', { id, start: true, consent: true }, winner)).status, 409)
  assert.equal((await post('status', { id, action: 'enroute', etaMinutes: 12 }, winner)).status, 200)
  assert.equal((await post('customer', { token, action: 'cancel' })).status, 409)
  assert.equal((await post('location', { id, latitude: 41.5, longitude: 2.2, consent: true }, winner)).status, 409)
  assert.equal((await post('location', { id, start: true, consent: true }, winner)).status, 200)
  assert.equal((await post('location', { id, latitude: 41.5123456, longitude: 2.2123456, consent: true }, winner)).status, 200)
  tracking = (await post('track', { token })).data
  assert.equal(tracking.location.latitude, 41.5123)
  assert.equal(tracking.location.longitude, 2.2123)
  assert.equal((await post('location', { id, stop: true }, winner)).status, 200)
  assert.equal((await post('location', { id, latitude: 41.5, longitude: 2.2, consent: true }, winner)).status, 409)
  assert.equal((await post('track', { token })).data.location, null)
  assert.equal((await post('location', { id, start: true, consent: true }, winner)).status, 200)
  assert.equal((await post('location', { id, latitude: 41.5, longitude: 2.2, consent: true }, winner)).status, 200)
  assert.equal((await post('status', { id, action: 'arrived' }, winner)).status, 200)
  assert.equal((await post('track', { token })).data.location, null)
  assert.equal((await post('status', { id, action: 'completed', authorizationVerified: false }, winner)).status, 409)
  assert.equal((await post('status', { id, action: 'completed', authorizationVerified: true }, winner)).status, 200)
  assert.equal((await post('track', { token })).data.status, 'completed')
  assert.equal((await post('panel', {}, winner)).data.today.totalCents, 8900)
  assert.equal((await post('logout', {}, winner)).status, 200)
  assert.equal((await post('panel', {}, winner)).status, 401)
})

test('public pages are private, non-indexable and source files are not served', async t => {
  const { base } = await fixture(t)
  for (const [path, title] of [['/solicitar', 'Solicitar asistencia'], ['/seguimiento', 'Tu asistencia'], ['/panel', 'Panel profesional']]) {
    const response = await fetch(base + path)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control'), /no-store/)
    assert.match(response.headers.get('x-robots-tag'), /noindex/)
    assert.ok((await response.text()).includes(title))
  }
  assert.equal((await fetch(base + '/dispatch-assets/app.js')).status, 200)
  assert.equal((await fetch(base + '/')).status, 200)
  assert.equal((await fetch(base + '/dispatch/server.mjs')).status, 404)
  assert.equal((await fetch(base + '/.env.dispatch')).status, 404)
  assert.equal((await fetch(base + '/package.json')).status, 404)
})

test('cancellation frees availability and does not expose customer details', async t => {
  const { post, login } = await fixture(t)
  const andy = await login('andy')
  await post('availability', { available: true }, andy)
  const { data: first } = await post('request', request)
  await post('quote', { id: first.reference, priceCents: 9000, note: 'Total IVA incluido' }, andy)
  assert.equal((await post('request', request)).status, 409)
  const result = await post('customer', { token: first.token, action: 'cancel' })
  assert.equal(result.status, 200)
  assert.equal(result.data.status, 'cancelled')
  assert.equal(result.data.phone, undefined)
  assert.equal((await post('request', request)).status, 201)
})
