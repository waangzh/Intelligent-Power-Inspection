import { resourcesApi } from '@/api/resources'
import type { MapAssetFiles, MapAssetUploadInput } from '@/types/mapAsset'

const DEFAULT_CACHE_BYTES = 128 * 1024 * 1024

type MapFileCacheEntry = {
  memoryBytes: number
  promise: Promise<MapAssetFiles>
}

const mapFileCache = new Map<string, MapFileCacheEntry>()
let maxCacheBytes = DEFAULT_CACHE_BYTES

function touchCache(mapId: string, entry: MapFileCacheEntry) {
  mapFileCache.delete(mapId)
  mapFileCache.set(mapId, entry)
}

function trimCache(excludedMapId: string) {
  let cacheBytes = [...mapFileCache.values()].reduce((total, entry) => total + entry.memoryBytes, 0)
  for (const [mapId, entry] of mapFileCache) {
    if (cacheBytes <= maxCacheBytes) break
    if (mapId === excludedMapId) continue
    mapFileCache.delete(mapId)
    cacheBytes -= entry.memoryBytes
  }
  if (cacheBytes > maxCacheBytes && mapFileCache.get(excludedMapId)?.memoryBytes) {
    mapFileCache.delete(excludedMapId)
  }
}

function loadMapAssetFiles(mapId: string): Promise<MapAssetFiles> {
  const cached = mapFileCache.get(mapId)
  if (cached) {
    touchCache(mapId, cached)
    return cached.promise
  }

  const entry: MapFileCacheEntry = {
    memoryBytes: 0,
    promise: Promise.resolve(null as unknown as MapAssetFiles),
  }
  entry.promise = Promise.all([
    resourcesApi.getMapAsset(mapId),
    resourcesApi.getMapAssetYaml(mapId),
    resourcesApi.getMapAssetPgm(mapId),
  ])
    .then(async ([meta, yamlBlob, pgmBlob]) => {
      const [yamlText, pgmBuffer] = await Promise.all([yamlBlob.text(), pgmBlob.arrayBuffer()])
      const files = {
        yamlText,
        pgmBuffer,
        yamlName: meta.yamlName,
        pgmName: meta.pgmName,
        pgmSha256: meta.pgmSha256,
      }
      if (mapFileCache.get(mapId) === entry) {
        entry.memoryBytes = yamlText.length * 2 + pgmBuffer.byteLength
        trimCache(mapId)
      }
      return files
    })
    .catch(error => {
      if (mapFileCache.get(mapId) === entry) mapFileCache.delete(mapId)
      throw error
    })
  mapFileCache.set(mapId, entry)
  return entry.promise
}

export function fetchMapAssetFiles(mapId: string): Promise<MapAssetFiles> {
  return loadMapAssetFiles(mapId)
}

export function setMapAssetFileCacheLimitForTests(bytes: number) {
  maxCacheBytes = bytes
  trimCache('')
}

export function resetMapAssetFileCacheForTests() {
  mapFileCache.clear()
  maxCacheBytes = DEFAULT_CACHE_BYTES
}

export async function uploadMapAsset(siteId: string, input: MapAssetUploadInput) {
  const form = new FormData()
  form.append('siteId', siteId)
  form.append('yaml', new File([input.yamlText], input.yamlName, { type: 'application/yaml' }))
  form.append('pgm', new File([input.pgmBuffer], input.pgmName, { type: 'image/x-portable-graymap' }))
  return resourcesApi.uploadMapAsset(form)
}
