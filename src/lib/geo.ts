/** Browser location for office-attendance punches. The server re-checks the distance; this only collects the position. */
export interface Position { lat: number; lng: number; accuracy: number }

export class LocationError extends Error {}

export function getPosition(timeoutMs = 20_000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new LocationError('This browser cannot share your location. Use Chrome or Safari on your phone.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => reject(new LocationError(
        err.code === err.PERMISSION_DENIED
          ? 'Location access is blocked. Allow location for this site in your browser settings (tap the lock icon next to the address), then try again.'
          : err.code === err.TIMEOUT
            ? 'Could not find your location in time. Turn on GPS / precise location and try again.'
            : 'Could not find your location. Turn on GPS / precise location and try again.')),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    )
  })
}

/** Great-circle distance in metres (same formula as the database). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (d: number) => (d * Math.PI) / 180
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(a))
}

export const fmtDistance = (m: number | null | undefined) =>
  m == null ? '—' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`

export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`
