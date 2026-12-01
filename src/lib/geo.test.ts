import { describe, expect, it } from 'vitest'
import { distanceM, fmtDistance, mapLink } from './geo'

describe('geo', () => {
  it('measures distance like the database (Gopalpura to MI Road, Jaipur ≈ 4.8 km)', () => {
    const d = distanceM(26.8706, 75.7752, 26.9124, 75.7873)
    expect(d).toBeGreaterThan(4750); expect(d).toBeLessThan(4850)
  })
  it('50 m north is about 50 m', () => {
    expect(Math.round(distanceM(26.8706, 75.7752, 26.87105, 75.7752))).toBeGreaterThanOrEqual(49)
  })
  it('formats distances', () => {
    expect(fmtDistance(null)).toBe('—'); expect(fmtDistance(42.4)).toBe('42 m'); expect(fmtDistance(2345)).toBe('2.3 km')
  })
  it('builds a Google Maps link', () => { expect(mapLink(26.87, 75.77)).toBe('https://www.google.com/maps?q=26.87,75.77') })
})
