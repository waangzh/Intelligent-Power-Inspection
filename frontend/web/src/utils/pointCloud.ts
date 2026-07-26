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

interface WorkerResponse {
  id: number
  data?: {
    cacheKey: string
    position: ArrayBuffer
    color?: ArrayBuffer
    boundingBox: PointCloudData['boundingBox']
    boundingSphere: PointCloudData['boundingSphere']
  }
  error?: string
}

const cache = new Map<string, CacheEntry>()
let maxCacheBytes = DEFAULT_MAX_CACHE_BYTES
let parserWorker: Worker | undefined
let nextWorkerRequestId = 0
const pendingWorkerRequests = new Map<number, {
  resolve: (data: PointCloudData) => void
  reject: (error: Error) => void
  sourceBytes: number
}>()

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

function pointCloudDataFromBuffers(
  cacheKey: string,
  position: Float32Array,
  color: Float32Array | undefined,
  boundingBox: PointCloudData['boundingBox'],
  boundingSphere: PointCloudData['boundingSphere'],
  sourceBytes: number,
): PointCloudData {
  return {
    cacheKey,
    position,
    color,
    boundingBox,
    boundingSphere,
    pointCount: position.length / 3,
    sourceBytes,
    memoryBytes: position.byteLength + (color?.byteLength ?? 0),
  }
}

function worker() {
  if (parserWorker) return parserWorker
  const instance = new Worker(new URL('../workers/pointCloud.worker.ts', import.meta.url), { type: 'module' })
  instance.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const response = event.data
    const pending = pendingWorkerRequests.get(response.id)
    if (!pending) return
    pendingWorkerRequests.delete(response.id)
    if (response.error || !response.data) {
      pending.reject(new Error(response.error ?? 'PLY 点云解析失败'))
      return
    }
    const data = response.data
    pending.resolve(pointCloudDataFromBuffers(
      data.cacheKey,
      new Float32Array(data.position),
      data.color ? new Float32Array(data.color) : undefined,
      data.boundingBox,
      data.boundingSphere,
      pending.sourceBytes,
    ))
  }
  instance.onerror = () => {
    const error = new Error('点云解析工作线程不可用')
    pendingWorkerRequests.forEach(({ reject }) => reject(error))
    pendingWorkerRequests.clear()
    parserWorker = undefined
  }
  parserWorker = instance
  return instance
}

function parsePointCloudInWorker(cacheKey: string, buffer: ArrayBuffer): Promise<PointCloudData> {
  const id = ++nextWorkerRequestId
  const sourceBytes = buffer.byteLength
  return new Promise((resolve, reject) => {
    pendingWorkerRequests.set(id, { resolve, reject, sourceBytes })
    worker().postMessage({ id, cacheKey, buffer }, [buffer])
  })
}

async function parsePointCloudOnMainThread(cacheKey: string, buffer: ArrayBuffer): Promise<PointCloudData> {
  const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js')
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

    return pointCloudDataFromBuffers(
      cacheKey,
      position,
      color,
      {
        min: [box.min.x, box.min.y, box.min.z],
        max: [box.max.x, box.max.y, box.max.z],
      },
      {
        center: [sphere.center.x, sphere.center.y, sphere.center.z],
        radius: sphere.radius,
      },
      buffer.byteLength,
    )
  } finally {
    geometry.dispose()
  }
}

async function parsePointCloud(cacheKey: string, blob: Blob): Promise<PointCloudData> {
  const buffer = await blob.arrayBuffer()
  if (typeof Worker === 'undefined') return parsePointCloudOnMainThread(cacheKey, buffer)
  return parsePointCloudInWorker(cacheKey, buffer)
}

export function scenePointCloudCacheKey(asset: SceneAsset): string {
  return `${asset.id}:${asset.previewSha256 ?? asset.modelSha256}:preview`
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
