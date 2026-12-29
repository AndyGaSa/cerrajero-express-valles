export const coreZones = Object.freeze([
  'La Llagosta',
  'Mollet del Vallès',
  'Santa Perpètua de Mogoda',
  'Montcada i Reixac',
  'Ripollet',
  'Sant Fost de Campsentelles',
  'Martorelles',
  'Vall d’Hebron',
  'Montbau',
  'Horta',
  'La Teixonera',
  'Sant Genís dels Agudells',
  'Nou Barris'
])

export const priceBands = Object.freeze([
  Object.freeze({ id: 'weekday', label: 'Laborable 06:00–22:00', door: 6500, locked: 8900 }),
  Object.freeze({ id: 'saturday', label: 'Sábado 06:00–22:00', door: 7500, locked: 9900 }),
  Object.freeze({ id: 'night', label: 'Noche, domingo o festivo', door: 9500, locked: 11900 })
])

export const standardLaborCents = 5900

export function suggestedPrice(service, zone, band) {
  if (!coreZones.includes(zone) || !['door', 'locked'].includes(service)) return null
  return priceBands.find(item => item.id === band)?.[service] ?? null
}
