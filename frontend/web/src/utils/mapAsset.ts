import { ApiError } from '@/api/http'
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

async function readMapAssetBundle(form: FormData): Promise<MapAssetFiles> {
  const metadataPart = form.get('metadata')
  const yamlPart = form.get('yaml')
  const pgmPart = form.get('pgm')
  if (!(metadataPart instanceof Blob) || !(yamlPart instanceof Blob) || !(pgmPart instanceof Blob)) {
    throw new Error('地图文件响应不完整')
  }
  const metadata = JSON.parse(await metadataPart.text()) as Pick<MapAssetFiles, 'yamlName' | 'pgmName' | 'pgmSha256'>
  if (!metadata.yamlName || !metadata.pgmName || !metadata.pgmSha256) throw new Error('地图文件元数据不完整')
  const [yamlText, pgmBuffer] = await Promise.all([yamlPart.text(), pgmPart.arrayBuffer()])
  return { ...metadata, yamlText, pgmBuffer }
}

async function loadLegacyMapAssetFiles(mapId: string): Promise<MapAssetFiles> {
  const [meta, yamlBlob, pgmBlob] = await Promise.all([
    resourcesApi.getMapAsset(mapId),
    resourcesApi.getMapAssetYaml(mapId),
    resourcesApi.getMapAssetPgm(mapId),
  ])
  const [yamlText, pgmBuffer] = await Promise.all([yamlBlob.text(), pgmBlob.arrayBuffer()])
  return {
    yamlText,
    pgmBuffer,
    yamlName: meta.yamlName,
    pgmName: meta.pgmName,
    pgmSha256: meta.pgmSha256,
  }
}

function canFallbackToLegacyFiles(error: unknown) {
  if (error instanceof ApiError) return error.status === 404 || error.status === 405
  // fetch() rejects with TypeError for network failures and malformed multipart bodies.
  return true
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
  entry.promise = resourcesApi.getMapAssetFiles(mapId)
    .then(readMapAssetBundle)
    .catch(error => canFallbackToLegacyFiles(error) ? loadLegacyMapAssetFiles(mapId) : Promise.reject(error))
    .then(files => {
      if (mapFileCache.get(mapId) === entry) {
        entry.memoryBytes = files.yamlText.length * 2 + files.pgmBuffer.byteLength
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
