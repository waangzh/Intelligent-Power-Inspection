const apiConfig = require('../config/api')
const { loadSlamMapForSiteIfExists } = require('./slam-map')
const { parseMapYaml } = require('./parse-map-yaml')
const { pgmBufferToTempPng, pixelsToTempPng } = require('./pgm-to-image')
const { isRouteMapSnapshot, decodeMapSnapshot, executorDoc, resolveRouteMapId } = require('./ros-map-snapshot')

function authHeaders() {
  const session = wx.getStorageSync('pi_session')
  const headers = { 'Content-Type': 'application/json' }
  if (session?.token) headers.Authorization = `Bearer ${session.token}`
  return headers
}

function requestBinary(url) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      header: authHeaders(),
      timeout: apiConfig.timeout,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data)
        } else {
          reject(new Error(`加载地图失败 (${res.statusCode})`))
        }
      },
      fail(err) {
        reject(new Error(err.errMsg || '加载地图失败'))
      },
    })
  })
}

function requestText(url) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      header: authHeaders(),
      timeout: apiConfig.timeout,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(typeof res.data === 'string' ? res.data : String(res.data || ''))
        } else {
          reject(new Error(`加载 YAML 失败 (${res.statusCode})`))
        }
      },
      fail(err) {
        reject(new Error(err.errMsg || '加载 YAML 失败'))
      },
    })
  })
}

async function loadMapAssetById(mapId) {
  const base = apiConfig.baseUrl.replace(/\/$/, '')
  const [yamlText, pgmBuffer] = await Promise.all([
    requestText(`${base}/map-assets/${encodeURIComponent(mapId)}/yaml`),
    requestBinary(`${base}/map-assets/${encodeURIComponent(mapId)}/pgm`),
  ])
  const yamlMeta = parseMapYaml(yamlText)
  const image = await pgmBufferToTempPng(pgmBuffer, yamlMeta, mapId)
  return {
    width: image.width,
    height: image.height,
    resolution: yamlMeta.resolution,
    origin: yamlMeta.origin,
    negate: yamlMeta.negate || 0,
    imagePath: image.filePath,
    source: 'mapAsset',
  }
}

async function loadMapFromSnapshot(route) {
  const doc = executorDoc(route)
  const snapshot = doc?.map_snapshot
  if (!isRouteMapSnapshot(snapshot)) return null
  const decoded = decodeMapSnapshot(snapshot)
  const yamlMeta = {
    resolution: decoded.resolution,
    origin: decoded.origin,
    negate: decoded.negate,
  }
  const image = await pixelsToTempPng(decoded.width, decoded.height, decoded.pixels, yamlMeta, route.id || 'snapshot')
  return {
    width: decoded.width,
    height: decoded.height,
    resolution: decoded.resolution,
    origin: decoded.origin,
    negate: decoded.negate,
    imagePath: image.filePath,
    source: 'snapshot',
  }
}

function fillMissingRouteMapFields(route, candidate) {
  if (!candidate) return route
  const resolved = { ...route }
  const candidateMapId = candidate.mapAssetId || candidate.mapId
  if (!resolveRouteMapId(resolved) && candidateMapId) resolved.mapId = candidateMapId
  if (!executorDoc(resolved) && candidate.executorJson) resolved.executorJson = candidate.executorJson
  return resolved
}

/** 监控使用接口返回的运行版本；字段缺失时依次用已发布修订、草稿补全。 */
async function resolveRouteForMap(route) {
  if (!route?.id) return route
  let resolved = { ...route }

  if (resolveRouteMapId(resolved) && executorDoc(resolved)) return resolved

  try {
    const api = require('../services/index')
    const revisions = await api.listRouteRevisions(resolved.id)
    const published = revisions.find((item) => item.status === 'PUBLISHED')
      || revisions.find((item) => !item.status)
    resolved = fillMissingRouteMapFields(resolved, published)
  } catch {
    // optional
  }

  if (resolveRouteMapId(resolved) && executorDoc(resolved)) return resolved

  try {
    const { openapiClient } = require('../generated/api-client')
    const draft = await openapiClient.routes.getDraft(resolved.id)
    resolved = fillMissingRouteMapFields(resolved, draft)
  } catch {
    // optional
  }

  return resolved
}

/** 路线 executorJson.map 与底图 YAML 对齐（v3 路线规划保存的 origin/resolution） */
function mergeMapMetaWithExecutorDoc(meta, route) {
  const doc = executorDoc(route)
  const mapRef = doc?.map
  if (!meta || !mapRef || typeof mapRef !== 'object') return meta

  const origin = Array.isArray(mapRef.origin) && mapRef.origin.length >= 3
    && mapRef.origin.slice(0, 3).every(Number.isFinite)
    ? mapRef.origin.slice(0, 3)
    : meta.origin
  const resolution = typeof mapRef.resolution === 'number' && mapRef.resolution > 0
    ? mapRef.resolution
    : meta.resolution
  const width = typeof mapRef.width === 'number' && mapRef.width > 0 ? mapRef.width : meta.width
  const height = typeof mapRef.height === 'number' && mapRef.height > 0 ? mapRef.height : meta.height

  return { ...meta, origin, resolution, width, height }
}

/** mapId → map_snapshot → 站点 SLAM；返回 { meta, resolvedRoute } */
async function loadMapMetaForRoute(route, siteId) {
  if (!route && !siteId) return { meta: null, resolvedRoute: null }

  const resolvedRoute = route ? await resolveRouteForMap(route) : null
  const mapId = resolveRouteMapId(resolvedRoute)

  let meta = null

  if (mapId) {
    try {
      meta = await loadMapAssetById(mapId)
    } catch {
      // fall through
    }
  }

  if (!meta && resolvedRoute) {
    try {
      meta = await loadMapFromSnapshot(resolvedRoute)
    } catch {
      // fall through
    }
  }

  if (!meta) {
    const sid = siteId || resolvedRoute?.siteId
    if (sid) meta = await loadSlamMapForSiteIfExists(sid)
  }

  if (meta && resolvedRoute) {
    meta = mergeMapMetaWithExecutorDoc(meta, resolvedRoute)
  }

  return { meta, resolvedRoute }
}

module.exports = {
  loadMapMetaForRoute,
  loadMapAssetById,
  loadMapFromSnapshot,
  resolveRouteForMap,
  fillMissingRouteMapFields,
  mergeMapMetaWithExecutorDoc,
}
