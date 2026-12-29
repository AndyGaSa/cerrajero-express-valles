import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { coreZones, priceBands, suggestedPrice, standardLaborCents } from '../../assets/launch-pricing.js'

test('launch quotes match each standard price and never quote special jobs or unknown zones', () => {
  for (const zone of coreZones) {
    for (const band of priceBands) {
      assert.equal(suggestedPrice('door', zone, band.id), band.door)
      assert.equal(suggestedPrice('locked', zone, band.id), band.locked)
      assert.equal(suggestedPrice('cylinder', zone, band.id), null)
      assert.equal(suggestedPrice('other', zone, band.id), null)
      assert.equal(suggestedPrice('car', zone, band.id), null)
    }
  }
  assert.equal(suggestedPrice('door', 'Badalona', 'weekday'), null)
  assert.equal(suggestedPrice('door', 'La Llagosta', ''), null)
  assert.equal(suggestedPrice('door', 'La Llagosta', 'weekday'), 6500)
  assert.equal(standardLaborCents, 5900)
})

test('public price table and operator references agree', async () => {
  const page = await readFile(new URL('../../precios.html', import.meta.url), 'utf8')
  for (const band of priceBands) {
    const row = page.match(new RegExp('<tr data-band="' + band.id + '">([\\s\\S]*?)</tr>'))?.[1]
    assert.ok(row)
    for (const service of ['door', 'locked']) {
      assert.ok(row.includes('data-service="' + service + '">' + band[service] / 100 + ' €'))
    }
  }
  for (const zone of coreZones) assert.ok(page.includes(zone))
  assert.ok(page.includes(`Desde ${standardLaborCents / 100} € de mano de obra`))
})
