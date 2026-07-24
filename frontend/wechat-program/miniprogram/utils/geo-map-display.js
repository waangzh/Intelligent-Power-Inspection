const { DEFAULT_CENTER, isValidGeoPoint, normalizeGeoPoint, cloneCenter } = require('./geo-coord')
const {
  locationLatLng,
  defaultTrackQuery,
  buildLocationSummary,
} = require('./robot-location')
const { executorDoc } = require('./ros-map-snapshot')

const ACTIVE_TASK_STATUSES = ['RUNNING', 'PAUSED', 'DISPATCHED', 'MANUAL_TAKEOVER', 'STARTING']
const LAT_M = 1 / 111320

function readLat(point) {
  if (!point) return NaN
  return Number(point.lat ?? point.latitude)
}

function readLng(point) {
  if (!point) return NaN
  return Number(point.lng ?? point.longitude ?? point.lon)
}

function isRosLocalPoint(point) {
  if (!point || !isValidGeoPoint(point)) return false
  const x = Number.isFinite(point.x) ? point.x : readLng(point)
  const y = Number.isFinite(point.y) ? point.y : readLat(point)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  return Math.abs(readLat(point) - y) < 1e-6 && Math.abs(readLng(point) - x) < 1e-6
}

function isRealGeoPoint(point) {
  return isValidGeoPoint(point) && !isRosLocalPoint(point)
}

function siteCenterOf(sites, siteId) {
  const site = (sites || []).find((s) => s.id === siteId)
  return site?.center ? normalizeGeoPoint(site.center, DEFAULT_CENTER) : null
}

/** ROS map 坐标相对站点中心投影到经纬度（便于在卫星地图上显示规划路线） */
function projectRosToGeo(point, siteCenter) {
  const center = normalizeGeoPoint(siteCenter, DEFAULT_CENTER)
  const x = Number.isFinite(point.x) ? point.x : readLng(point)
  const y = Number.isFinite(point.y) ? point.y : readLat(point)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const lngScale = LAT_M / Math.max(0.2, Math.cos((center.lat * Math.PI) / 180))
  return {
    lat: center.lat + y * LAT_M,
    lng: center.lng + x * lngScale,
    x,
    y,
  }
}

function toGeoPoint(point, siteCenter) {
  if (!point) return null
  if (isRealGeoPoint(point)) return normalizeGeoPoint(point)
  if (isRosLocalPoint(point)) return projectRosToGeo(point, siteCenter)
  return null
}

function transformRouteForGeoMap(route, siteCenter) {
  if (!route || !siteCenter) return route
  const center = normalizeGeoPoint(siteCenter, DEFAULT_CENTER)
  const path = (route.path || [])
    .map((p) => toGeoPoint(p, center))
    .filter(Boolean)
  const checkpoints = (route.checkpoints || [])
    .map((cp) => {
      const geo = toGeoPoint(cp.position, center)
      if (!geo) return null
      return { ...cp, position: geo }
    })
    .filter(Boolean)
  if (!path.length && !checkpoints.length) return route
  return { ...route, path, checkpoints }
}

function resolveDisplayRoute(selected, tasks, routes) {
  const activeTask = tasks.find(
    (t) => t.robotId === selected.id && ACTIVE_TASK_STATUSES.includes(t.status),
  )
  if (activeTask?.routeId) {
    return routes.find((r) => r.id === activeTask.routeId) || null
  }
  const siteId = selected.siteId
  if (siteId) {
    const siteRoutes = routes.filter((r) => r.siteId === siteId)
    return siteRoutes.find((r) => r.mapId || executorDoc(r)?.map_snapshot) || siteRoutes[0] || null
  }
  return null
}

function resolveGeoMapState(options = {}) {
  const {
    robot,
    robotLocation,
    sites,
    route,
    gpsApiUnavailable = false,
    legacyPos = null,
  } = options

  const siteCenter = siteCenterOf(sites, robot?.siteId || route?.siteId)
    || DEFAULT_CENTER
  const geoRoute = transformRouteForGeoMap(route, siteCenter)

  const gpsPos = locationLatLng(robotLocation)
  const projectedRobot = toGeoPoint(robot?.position, siteCenter)
  const robotPos = gpsPos
    ? { ...gpsPos, stale: !(robotLocation?.realtime === true && robotLocation?.online !== false) }
    : (projectedRobot ? { ...projectedRobot, stale: true } : (legacyPos ? { ...legacyPos, stale: true } : null))

  let mapCenter = cloneCenter(siteCenter)
  if (robotPos) mapCenter = cloneCenter(robotPos)
  else if (geoRoute?.path?.[0]) mapCenter = cloneCenter(geoRoute.path[0])
  else if (geoRoute?.checkpoints?.[0]?.position) mapCenter = cloneCenter(geoRoute.checkpoints[0].position)

  const locationSummary = buildLocationSummary(robotLocation, {
    gpsApiUnavailable,
    legacyPos: !!projectedRobot && !gpsPos,
    hasRoute: !!geoRoute,
  })

  return {
    siteCenter,
    geoRoute,
    robotPos,
    mapCenter,
    locationSummary,
  }
}

module.exports = {
  ACTIVE_TASK_STATUSES,
  isRosLocalPoint,
  isRealGeoPoint,
  siteCenterOf,
  projectRosToGeo,
  toGeoPoint,
  transformRouteForGeoMap,
  resolveDisplayRoute,
  resolveGeoMapState,
  defaultTrackQuery,
}
