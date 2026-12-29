import { coreZones, priceBands, standardLaborCents, suggestedPrice } from '/assets/launch-pricing.js'

const $ = selector => document.querySelector(selector)
const formatMoney = cents => (cents / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
const states = { pending: 'Pendiente', quoted: 'Presupuesto enviado', accepted: 'Presupuesto aceptado', enroute: 'En camino', arrived: 'Ha llegado', completed: 'Finalizado', cancelled: 'Cancelado' }
const serviceNames = { door: 'Puerta cerrada de golpe', locked: 'Puerta cerrada con llave', cylinder: 'Cambio de bombín', car: 'Apertura de vehículo', other: 'Otra incidencia' }
const steps = ['pending', 'quoted', 'accepted', 'enroute', 'arrived', 'completed']
const terminal = new Set(['completed', 'cancelled'])
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function show(selector, visible) {
  $(selector).hidden = !visible
}

function text(selector, value) {
  $(selector).textContent = value
}

function errorMessage(selector, message = '') {
  text(selector, message)
  show(selector, Boolean(message))
}

async function api(path, body) {
  const options = body === undefined ? { method: 'GET' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  let response
  try {
    response = await fetch('/api/dispatch/' + path, { ...options, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(10000) })
  } catch {
    throw new Error('No hay conexión con el servicio. Inténtalo de nuevo o contacta por teléfono.')
  }
  let data
  try { data = await response.json() } catch { throw new Error('El servicio online no está disponible. Contacta por teléfono.') }
  if (!response.ok) {
    const error = new Error(data.error || 'No se ha podido completar la solicitud.')
    error.status = response.status
    throw error
  }
  return data
}

function node(tag, className = '', value = '') {
  const element = document.createElement(tag)
  element.className = className
  if (value) element.textContent = value
  return element
}

function button(label, type, callback) {
  const element = node('button', type, label)
  element.type = 'button'
  element.addEventListener('click', async () => {
    if (element.disabled) return
    element.disabled = true
    try { await callback() } finally { element.disabled = false }
  })
  return element
}

function labeledInput(label, input) {
  const element = node('label')
  element.textContent = label
  element.appendChild(input)
  return element
}

function empty(message) {
  return node('p', 'empty', message)
}

async function requestPage() {
  const form = $('#request-form')
  async function check() {
    try {
      const result = await api('health')
      const available = result.ready === true && result.available > 0
      text('#availability', available ? 'Hay profesionales disponibles' : 'No hay profesionales disponibles ahora')
      $('#availability').dataset.ready = String(available)
      show('#request-form', available || !form.hidden)
      $('#submit').disabled = !available
    } catch {
      text('#availability', 'Solicitud online no disponible')
      $('#availability').dataset.ready = 'false'
      $('#submit').disabled = true
    }
  }
  await check()
  setInterval(check, 15000)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!form.reportValidity() || $('#submit').disabled) return
    const values = new FormData(form)
    $('#submit').disabled = true
    errorMessage('#request-error')
    try {
      const result = await api('request', {
        zone: values.get('zone'),
        service: values.get('service'),
        phone: values.get('phone'),
        description: values.get('description'),
        authorized: values.has('authorized'),
        privacy: values.has('privacy')
      })
      location.assign('/seguimiento#' + result.token)
    } catch (error) {
      errorMessage('#request-error', error.message)
      await check()
    }
  })
}

async function trackPage() {
  const token = location.hash.slice(1)
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    text('#track-title', 'No se encuentra la solicitud')
    text('#track-description', 'Abre el enlace privado que recibiste al solicitar asistencia.')
    return
  }
  let current
  let mapVisible = false
  let mapKey = ''
  let busy = false
  let revision = 0
  let running = true
  const titles = {
    pending: ['Estamos esperando confirmación', 'Un profesional revisará tu solicitud. Guarda este enlace para consultar el presupuesto.'],
    quoted: ['Ya tienes presupuesto', 'Revisa el importe y las condiciones. Solo saldremos cuando confirmes el servicio.'],
    accepted: ['Solicitud confirmada', 'Tu profesional ha recibido tu aceptación. Te avisaremos aquí cuando salga.'],
    enroute: ['Tu profesional está en camino', 'Consulta la estimación y la ubicación cuando el profesional la comparta.'],
    arrived: ['Tu profesional ha llegado', 'Comprueba su identidad y acredita tu autorización para acceder antes de la intervención.'],
    completed: ['Servicio finalizado', 'Gracias por confiar en García Llaves.'],
    cancelled: ['Solicitud cancelada', 'No se realizará el servicio. Si todavía necesitas ayuda, puedes llamar o iniciar otra solicitud.']
  }

  function clearMap() {
    mapKey = ''
    $('#live-map').removeAttribute('src')
    $('#open-map').removeAttribute('href')
    show('#map-container', false)
  }

  function render(job) {
    current = job
    show('#tracking', true)
    errorMessage('#track-error')
    const [title, description] = titles[job.status] || ['Tu asistencia', 'Consulta aquí el estado.']
    text('#track-title', title)
    text('#track-description', description)
    text('#reference', 'Referencia ' + job.reference)
    text('#track-service', serviceNames[job.service] || job.service)
    text('#track-zone', job.zone)
    text('#track-state', states[job.status])
    const timeline = $('#timeline')
    timeline.replaceChildren(...steps.map((state, index) => {
      const item = node('li', '', states[state])
      item.dataset.done = String(job.status !== 'cancelled' && index < steps.indexOf(job.status))
      item.dataset.current = String(state === job.status)
      return item
    }))
    show('#quote-card', Number.isInteger(job.priceCents))
    if (Number.isInteger(job.priceCents)) {
      text('#track-price', formatMoney(job.priceCents))
      text('#track-technician', job.technician || 'García Llaves')
      text('#track-note', job.quoteNote || '')
    }
    show('#accept-form', job.status === 'quoted')
    show('#cancel', ['pending', 'quoted', 'accepted'].includes(job.status))
    show('#location-card', job.status === 'enroute')
    if (job.status === 'enroute') {
      const minutes = Math.ceil((job.etaAt - Date.now()) / 60000)
      text('#eta', minutes > 0 ? minutes + ' min' : 'Por confirmar')
      const position = job.location
      text('#gps-status', position ? 'GPS activo' : 'Sin GPS reciente')
      $('#gps-status').dataset.live = String(Boolean(position))
      text('#position-info', position ? 'Ubicación actualizada a las ' + new Date(position.updatedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : 'El profesional todavía no ha compartido su ubicación o la conexión se ha interrumpido.')
      show('#show-map', Boolean(position) && !mapVisible)
      if (mapVisible && position) {
        const { latitude, longitude } = position
        const key = latitude + ':' + longitude
        if (key !== mapKey) {
          const delta = 0.008
          const box = [longitude - delta, latitude - delta, longitude + delta, latitude + delta].join(',')
          const marker = latitude + ',' + longitude
          $('#live-map').src = 'https://www.openstreetmap.org/export/embed.html?' + new URLSearchParams({ bbox: box, layer: 'mapnik', marker })
          $('#open-map').href = 'https://www.openstreetmap.org/?' + new URLSearchParams({ mlat: latitude, mlon: longitude }) + '#map=16/' + latitude + '/' + longitude
          mapKey = key
        }
        show('#map-container', true)
      } else clearMap()
    } else {
      mapVisible = false
      clearMap()
    }
    if (terminal.has(job.status)) running = false
  }

  async function action(payload) {
    if (busy) return
    busy = true
    revision += 1
    errorMessage('#track-action-error')
    const controls = [...$('#tracking').querySelectorAll('button')]
    controls.forEach(control => { control.disabled = true })
    try {
      render(await api('customer', { token, ...payload }))
    } catch (error) {
      errorMessage('#track-action-error', error.message)
    } finally {
      busy = false
      controls.forEach(control => { control.disabled = false })
    }
  }

  $('#accept-form').addEventListener('submit', event => {
    event.preventDefault()
    if (!event.currentTarget.reportValidity()) return
    void action({ action: 'accept', address: $('#address').value, authorized: $('#confirm-authorized').checked })
  })
  $('#cancel').addEventListener('click', () => {
    if (confirm('¿Seguro que quieres cancelar esta solicitud?')) void action({ action: 'cancel' })
  })
  $('#copy-link').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      text('#copy-link', 'Enlace copiado')
      setTimeout(() => text('#copy-link', 'Copiar enlace privado'), 2000)
    } catch { errorMessage('#track-action-error', 'Puedes copiar la dirección de esta página desde tu navegador.') }
  })
  $('#show-map').addEventListener('click', () => { mapVisible = true; if (current) render(current) })
  $('#hide-map').addEventListener('click', () => { mapVisible = false; if (current) render(current) })
  while (running) {
    if (!busy) {
      try {
        const requestedRevision = revision
        const job = await api('track', { token })
        if (!busy && requestedRevision === revision) render(job)
      } catch (error) {
        errorMessage('#track-error', error.message)
        if (error.status === 404) {
          show('#tracking', false)
          text('#track-title', 'Solicitud no encontrada o caducada')
          running = false
        } else {
          clearMap()
          if (current?.status === 'enroute') text('#gps-status', 'Sin conexión')
        }
      }
    }
    if (running) await wait(document.hidden ? 15000 : 5000)
  }
}

async function panelPage() {
  let loggedIn = false
  let pendingFingerprint = ''
  let activeFingerprint = ''
  let historyFingerprint = ''
  let knownPending = null
  let busy = false
  let watchId = null
  let sharingId = null
  let lastLocationSent = 0
  let currentActiveId = null
  let generation = 0
  let lastData

  function stopGps(send = true) {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    watchId = null
    const previous = sharingId
    sharingId = null
    generation += 1
    if (send && previous) void api('location', { id: previous, stop: true }).catch(() => {})
    const status = $('#gps-share-status')
    if (status) status.textContent = 'GPS desactivado'
    const toggle = $('#gps-toggle')
    if (toggle) toggle.textContent = 'Compartir mi ubicación'
  }

  async function startGps(id) {
    if (!navigator.geolocation || !window.isSecureContext) {
      errorMessage('#panel-error', 'Tu navegador necesita HTTPS y permiso de ubicación.')
      return
    }
    if (sharingId === id) { stopGps(); return }
    stopGps()
    try { await api('location', { id, start: true, consent: true }) } catch (error) { errorMessage('#panel-error', error.message); return }
    sharingId = id
    lastLocationSent = 0
    const activeGeneration = ++generation
    const status = $('#gps-share-status')
    if (status) status.textContent = 'Solicitando permiso…'
    const toggle = $('#gps-toggle')
    if (toggle) toggle.textContent = 'Dejar de compartir'
    watchId = navigator.geolocation.watchPosition(async position => {
      if (sharingId !== id || activeGeneration !== generation || Date.now() - lastLocationSent < 10000) return
      lastLocationSent = Date.now()
      try {
        await api('location', { id, consent: true, latitude: position.coords.latitude, longitude: position.coords.longitude })
        if (sharingId !== id || activeGeneration !== generation) return
        const label = $('#gps-share-status')
        if (label) label.textContent = 'GPS activo · ' + new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
      } catch (error) {
        if (sharingId !== id || activeGeneration !== generation) return
        stopGps(false)
        errorMessage('#panel-error', error.message)
      }
    }, () => {
      stopGps()
      errorMessage('#panel-error', 'No se pudo acceder al GPS. Comprueba los permisos; el cliente sigue viendo el estado del servicio.')
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 })
  }

  function signedOut() {
    loggedIn = false
    stopGps(false)
    show('#login-section', true)
    show('#dashboard', false)
    show('#logout', false)
    pendingFingerprint = ''
    activeFingerprint = ''
    historyFingerprint = ''
    knownPending = null
  }

  async function operatorAction(path, payload) {
    if (busy) return
    busy = true
    errorMessage('#panel-error')
    try {
      await api(path, payload)
      await refresh(true)
    } catch (error) {
      if (error.status === 401) signedOut()
      errorMessage('#panel-error', error.message)
      if (lastData) $('#operator-available').checked = Boolean(lastData.operator.available)
    } finally { busy = false }
  }

  function jobHeading(job) {
    const heading = node('div', 'track-header')
    const left = node('div')
    left.append(node('h3', '', serviceNames[job.service] || job.service), node('p', 'fine', job.zone + ' · ' + job.id))
    heading.append(left, node('span', 'badge', states[job.status]))
    return heading
  }

  function pendingCard(job, available, active) {
    const card = node('article', 'card job')
    card.dataset.jobId = job.id
    card.append(jobHeading(job))
    if (job.preferred) card.append(node('p', 'fine', 'Zona preferente'))
    if (job.description) card.append(node('p', '', job.description))
    const form = node('form')
    const price = node('input')
    price.name = 'price'
    price.type = 'number'
    price.min = '1'
    price.max = '10000'
    price.step = '0.01'
    price.inputMode = 'decimal'
    price.required = true
    price.placeholder = '89,00'
    const note = node('textarea')
    note.name = 'note'
    note.maxLength = 400
    note.minLength = 3
    note.required = true
    note.rows = 2
    note.placeholder = 'Servicios incluidos, desplazamiento y posibles exclusiones. IVA incluido.'
    const submit = node('button', 'primary', 'Enviar presupuesto')
    submit.type = 'submit'
    submit.disabled = !available || active
    const band = node('select')
    band.name = 'band'
    const initial = node('option', '', 'Selecciona la franja real del servicio')
    initial.value = ''
    band.append(initial)
    for (const item of priceBands) {
      const option = node('option', '', item.label)
      option.value = item.id
      band.append(option)
    }
    const reference = node('p', 'fine')
    const useReference = button('Usar referencia', 'secondary compact', () => {
      const cents = suggestedPrice(job.service, job.zone, band.value)
      if (cents !== null) price.value = (cents / 100).toFixed(2)
    })
    function updateReference() {
      const cents = suggestedPrice(job.service, job.zone, band.value)
      useReference.hidden = cents === null
      reference.textContent = cents !== null
        ? 'Referencia de lanzamiento: ' + formatMoney(cents) + ', IVA y desplazamiento incluidos. Solo caso estándar sin piezas. Confirma la dificultad antes de presupuestar.'
        : !coreZones.includes(job.zone)
          ? 'Fuera de la zona de lanzamiento: calcula el presupuesto total manualmente.'
          : job.service === 'cylinder'
            ? 'Cambio estándar laborable: mano de obra desde ' + formatMoney(standardLaborCents) + ' más pieza. Presupuesta el total con IVA y desplazamiento.'
            : ['door', 'locked'].includes(job.service)
              ? 'Selecciona una franja. Los festivos usan la tarifa nocturna aunque sean laborables.'
              : 'Servicio a valorar: calcula el presupuesto total manualmente.'
    }
    band.addEventListener('change', updateReference)
    updateReference()
    form.append(labeledInput('Franja del servicio', band), reference, useReference, labeledInput('Precio total al cliente (€)', price), labeledInput('Qué incluye el presupuesto', note), submit)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (!form.reportValidity()) return
      submit.disabled = true
      await operatorAction('quote', { id: job.id, priceCents: Math.round(Number(price.value) * 100), note: note.value })
      if (submit.isConnected) submit.disabled = !available || active
    })
    card.append(form)
    return card
  }

  function activeCard(job) {
    const card = node('article', 'card job')
    card.append(jobHeading(job), node('p', 'price', formatMoney(job.price_cents)), node('p', '', job.quote_note))
    if (job.description) card.append(node('p', '', job.description))
    const phone = node('a', 'secondary compact', 'Llamar al cliente')
    phone.href = 'tel:' + job.phone.replace(/[^\d+]/g, '')
    card.append(phone)
    if (job.address) {
      card.append(node('p', 'label', 'Dirección facilitada tras aceptar el presupuesto'), node('address', '', job.address))
      const nav = node('a', 'secondary compact', 'Abrir indicaciones en el mapa')
      nav.href = 'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination: job.address + ', ' + job.zone + ', Barcelona, España' })
      nav.target = '_blank'
      nav.rel = 'noopener noreferrer'
      card.append(nav)
    }
    if (job.status === 'quoted') card.append(node('p', 'fine', 'Esperando que el cliente confirme el presupuesto. No te desplaces todavía.'))
    if (job.status === 'accepted') {
      const input = node('input')
      input.type = 'number'
      input.min = '1'
      input.max = '240'
      input.required = true
      input.placeholder = '15'
      const form = node('form')
      const submit = node('button', 'primary', 'Marcar en camino')
      submit.type = 'submit'
      form.append(labeledInput('Tiempo estimado de llegada (minutos)', input), submit)
      form.addEventListener('submit', async event => {
        event.preventDefault()
        if (!form.reportValidity()) return
        submit.disabled = true
        await operatorAction('status', { id: job.id, action: 'enroute', etaMinutes: Number(input.value) })
        if (submit.isConnected) submit.disabled = false
      })
      card.append(form)
    }
    if (job.status === 'enroute') {
      const gps = node('div', 'gps-controls')
      const label = node('p', 'fine', sharingId === job.id ? 'GPS activo mientras esta pantalla esté abierta' : 'GPS desactivado')
      label.id = 'gps-share-status'
      const toggle = button(sharingId === job.id ? 'Dejar de compartir' : 'Compartir mi ubicación', 'secondary', () => startGps(job.id))
      toggle.id = 'gps-toggle'
      gps.append(label, toggle, node('p', 'fine', 'Activa el GPS antes de conducir. Solo se comparte durante este trayecto; el navegador puede detenerlo si queda en segundo plano.'))
      card.append(gps, button('He llegado', 'primary', async () => {
        stopGps()
        await operatorAction('status', { id: job.id, action: 'arrived' })
      }))
    }
    if (job.status === 'arrived') {
      const form = node('form')
      const check = node('input')
      check.type = 'checkbox'
      check.required = true
      const label = node('label', 'check')
      label.append(check, node('span', '', 'He verificado presencialmente la identidad y autorización de acceso del cliente.'))
      const submit = node('button', 'primary', 'Finalizar servicio')
      submit.type = 'submit'
      form.append(label, submit)
      form.addEventListener('submit', async event => {
        event.preventDefault()
        if (!form.reportValidity()) return
        submit.disabled = true
        await operatorAction('status', { id: job.id, action: 'completed', authorizationVerified: check.checked })
        if (submit.isConnected) submit.disabled = false
      })
      card.append(form)
    }
    card.append(button('Cancelar servicio', 'secondary danger', async () => {
      if (!confirm('¿Cancelar esta intervención? Informa al cliente si es necesario.')) return
      stopGps()
      await operatorAction('status', { id: job.id, action: 'cancelled' })
    }))
    return card
  }

  function render(data) {
    lastData = data
    loggedIn = true
    show('#login-section', false)
    show('#dashboard', true)
    show('#logout', true)
    text('#welcome', 'Hola, ' + data.operator.name)
    $('#operator-available').checked = Boolean(data.operator.available)
    text('#panel-availability-info', data.operator.available ? 'Recibes solicitudes mientras estés disponible. La disponibilidad caduca si no se actualiza durante 30 minutos.' : 'No recibirás nuevas asignaciones. Los trabajos ya confirmados siguen visibles.')
    text('#completed-count', String(data.today.count))
    text('#daily-total', formatMoney(data.today.totalCents))
    text('#pending-count', String(data.pending.length))
    const active = data.assigned.find(job => !terminal.has(job.status))
    currentActiveId = active?.id || null
    if (sharingId && (sharingId !== currentActiveId || active?.status !== 'enroute')) stopGps(false)
    const fingerprint = JSON.stringify([data.pending, data.operator.available, Boolean(active)])
    if (fingerprint !== pendingFingerprint) {
      pendingFingerprint = fingerprint
      const drafts = new Map([...$('#pending-list').querySelectorAll('[data-job-id]')].map(card => [card.dataset.jobId, [card.querySelector('[name=price]').value, card.querySelector('[name=note]').value, card.querySelector('[name=band]').value]]))
      $('#pending-list').replaceChildren(...(data.pending.length ? data.pending.map(job => pendingCard(job, Boolean(data.operator.available), Boolean(active))) : [empty('Todavía no hay solicitudes pendientes.')]))
      for (const card of $('#pending-list').querySelectorAll('[data-job-id]')) {
        const draft = drafts.get(card.dataset.jobId)
        if (draft) { card.querySelector('[name=price]').value = draft[0]; card.querySelector('[name=note]').value = draft[1]; const band = card.querySelector('[name=band]'); band.value = draft[2]; band.dispatchEvent(new Event('change')) }
      }
    }
    const activeKey = JSON.stringify(active && [active.id, active.status, active.price_cents, active.address, active.quote_note, active.eta_at])
    if (activeKey !== activeFingerprint) {
      activeFingerprint = activeKey
      $('#active-list').replaceChildren(active ? activeCard(active) : empty('No tienes ningún servicio activo.'))
    }
    const history = data.assigned.filter(job => terminal.has(job.status))
    const historyKey = JSON.stringify(history)
    if (historyKey !== historyFingerprint) {
      historyFingerprint = historyKey
      $('#history-list').replaceChildren(...(history.length ? history.map(job => {
        const card = node('div', 'job card')
        card.append(jobHeading(job), node('p', 'fine', Number.isInteger(job.price_cents) ? formatMoney(job.price_cents) : 'Sin presupuesto'))
        return card
      }) : [empty('Aún no hay historial.')]))
    }
    const pendingIds = new Set(data.pending.map(job => job.id))
    if (knownPending && data.operator.available && 'Notification' in window && Notification.permission === 'granted' && [...pendingIds].some(id => !knownPending.has(id))) {
      try { new Notification('García Llaves', { body: 'Hay una nueva solicitud. Abre tu panel.' }) } catch {}
    }
    knownPending = pendingIds
  }

  async function refresh(force = false) {
    if (busy && !force) return
    try {
      const data = await api('panel', {})
      if (!busy || force) render(data)
    } catch (error) {
      if (error.status === 401) signedOut()
      else if (loggedIn) errorMessage('#panel-error', error.message)
    }
  }

  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault()
    const submit = event.currentTarget.querySelector('button')
    submit.disabled = true
    errorMessage('#login-error')
    try {
      await api('login', { username: $('#user').value.trim(), password: $('#password').value })
      $('#password').value = ''
      await refresh(true)
      if (!loggedIn) errorMessage('#login-error', 'No se ha podido iniciar sesión. Revisa la conexión.')
    } catch (error) { errorMessage('#login-error', error.message) }
    finally { submit.disabled = false }
  })
  $('#logout').addEventListener('click', async () => {
    stopGps()
    try { await api('logout', {}); signedOut() }
    catch (error) { errorMessage('#panel-error', error.message) }
  })
  $('#operator-available').addEventListener('change', event => { void operatorAction('availability', { available: event.target.checked }) })
  $('#enable-notifications').addEventListener('click', async () => {
    if (!('Notification' in window)) { text('#notification-status', 'Este navegador no permite avisos mientras el panel está abierto. Usa Telegram.'); return }
    try {
      const permission = await Notification.requestPermission()
      text('#notification-status', permission === 'granted' ? 'Avisos activados mientras el panel está abierto.' : 'No se han permitido los avisos.')
    } catch { text('#notification-status', 'Este dispositivo requiere Telegram para los avisos.') }
  })
  window.addEventListener('pagehide', () => {
    if (sharingId) void fetch('/api/dispatch/location', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sharingId, stop: true }), keepalive: true }).catch(() => {})
    stopGps(false)
  })
  await refresh(true)
  while (true) {
    await wait(document.hidden ? 15000 : 5000)
    if (loggedIn) await refresh()
  }
}

const page = document.body.dataset.page
if (page === 'request') void requestPage()
if (page === 'track') void trackPage()
if (page === 'panel') void panelPage()

