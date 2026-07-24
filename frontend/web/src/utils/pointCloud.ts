import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { resourcesApi } from '@/api/resources'
import type { SceneAsset } from '@/types'
import { registerPointCloudCacheClearer } from '@/utils/pointCloudCacheControl'

const DEFAULT_MAX_CACHE_BYTES = 256 * 1024 * 1024

export interface PointCloudData {
  cacheKey: string
  position: Float32Array
  color?: Float32Array
  boundingBox: {
    min: [number, number, number]
    max: [number, number, number]
  }
  boundingSphere: {
    center: [number, number, number]
    radius: number
  }
  pointCount: number
  sourceBytes: number
  memoryBytes: number
}

interface CacheEntry {
  promise: Promise<PointCloudData>
  memoryBytes: number
}

const cache = new Map<string, CacheEntry>()
let maxCacheBytes = DEFAULT_MAX_CACHE_BYTES

function float32Array(value: ArrayLike<number>): Float32Array {
  return value instanceof Float32Array ? value : Float32Array.from(value)
}

function touch(key: string, entry: CacheEntry) {
  cache.delete(key)
  cache.set(key, entry)
}

function trimCache(preserveKey: string) {
  let totalBytes = [...cache.values()].reduce((sum, entry) => sum + entry.memoryBytes, 0)
  if (totalBytes <= maxCacheBytes) return

  for (const [key, entry] of cache) {
    if (totalBytes <= maxCacheBytes) break
    if (key === preserveKey || entry.memoryBytes === 0) continue
    cache.delete(key)
    totalBytes -= entry.memoryBytes
  }
}

async function parsePointCloud(cacheKey: string, blob: Blob): Promise<PointCloudData> {
  const buffer = await blob.arrayBuffer()
  const geometry = new PLYLoader().parse(buffer)
  try {
    const positionAttribute = geometry.getAttribute('position')
    if (!positionAttribute) throw new Error('PLY 点云缺少 position 属性')
    const position = float32Array(positionAttribute.array)
    const colorAttribute = geometry.getAttribute('color')
    const color = colorAttribute ? float32Array(colorAttribute.array) : undefined

    if (!geometry.boundingBox) geometry.computeBoundingBox()
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const box = geometry.boundingBox
    const sphere = geometry.boundingSphere
    if (!box || !sphere) throw new Error('PLY 点云空间范围计算失败')

    return {
      cacheKey,
      position,
      color,
      boundingBox: {
        min: [box.min.x, box.min.y, box.min.z],
        max: [box.max.x, box.max.y, box.max.z],
      },
      boundingSphere: {
        center: [sphere.center.x, sphere.center.y, sphere.center.z],
        radius: sphere.radius,
      },
      pointCount: positionAttribute.count,
      sourceBytes: blob.size,
      memoryBytes: position.byteLength + (color?.byteLength ?? 0),
    }
  } finally {
    geometry.dispose()
  }
}

export function scenePointCloudCacheKey(asset: SceneAsset): string {
  return `${asset.id}:${asset.modelSha256}:${asset.previewReady ? 'preview' : 'original'}`
}

export function invalidatePointCloud(cacheKey: string) {
  cache.delete(cacheKey)
}

export function clearPointCloudCache() {
  cache.clear()
}

export function loadPointCloudData(cacheKey: string, load: () => Promise<Blob>): Promise<PointCloudData> {
  const cached = cache.get(cacheKey)
  if (cached) {
    touch(cacheKey, cached)
    return cached.promise
  }

  const entry: CacheEntry = {
    memoryBytes: 0,
    promise: Promise.resolve(null as unknown as PointCloudData),
  }
  entry.promise = load()
    .then(blob => parsePointCloud(cacheKey, blob))
    .then(data => {
      if (cache.get(cacheKey) === entry) {
        entry.memoryBytes = data.memoryBytes
        trimCache(cacheKey)
      }
      return data
    })
    .catch(error => {
      if (cache.get(cacheKey) === entry) cache.delete(cacheKey)
      throw error
    })
  cache.set(cacheKey, entry)
  return entry.promise
}

export function loadScenePointCloud(asset: SceneAsset, force = false): Promise<PointCloudData> {
  const cacheKey = scenePointCloudCacheKey(asset)
  if (force) invalidatePointCloud(cacheKey)
  return loadPointCloudData(cacheKey, () => resourcesApi.getSceneAssetPreview(asset.id))
}

export function setPointCloudCacheLimitForTests(bytes: number) {
  maxCacheBytes = bytes
  trimCache('')
}

export function resetPointCloudCacheForTests() {
  clearPointCloudCache()
  maxCacheBytes = DEFAULT_MAX_CACHE_BYTES
}

registerPointCloudCacheClearer(clearPointCloudCache)
