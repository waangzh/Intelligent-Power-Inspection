function isRouteMapSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return typeof value.width === 'number'
    && typeof value.height === 'number'
    && typeof value.resolution === 'number'
    && typeof value.negate === 'number'
    && typeof value.pgm_base64 === 'string'
    && Array.isArray(value.origin)
    && value.origin.length === 3
}

function decodeMapSnapshot(snapshot) {
  const binary = wx.base64ToArrayBuffer(snapshot.pgm_base64)
  return {
    width: snapshot.width,
    height: snapshot.height,
    resolution: snapshot.resolution,
    origin: snapshot.origin.slice(0, 3),
    negate: snapshot.negate,
    pixels: new Uint8Array(binary),
  }
}

function rosCoordFromPosition(pos) {
  if (!pos) return null
  const x = Number.isFinite(pos.x) ? pos.x : Number(pos.lng)
  const y = Number.isFinite(pos.y) ? pos.y : Number(pos.lat)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y, yaw: Number(pos.yaw) || 0 }
}

function executorDoc(route) {
  if (!route) return null
  const raw = route.executorJson || route.rosRoute || route.executor
  if (!raw) return null
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
  return raw
}

function resolveRouteMapId(route) {
  if (!route) return ''
  return String(route.mapId || route.map_id || '').trim()
}

module.exports = {
  isRouteMapSnapshot,
  decodeMapSnapshot,
  rosCoordFromPosition,
  executorDoc,
  resolveRouteMapId,
}
