import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  loadPointCloudData,
  resetPointCloudCacheForTests,
  setPointCloudCacheLimitForTests,
} from '@/utils/pointCloud'
import { clearRegisteredPointCloudCache } from '@/utils/pointCloudCacheControl'

function plyBlob(offset = 0) {
  return new Blob([`ply
format ascii 1.0
element vertex 2
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
end_header
${offset} 0 0 255 0 0
${offset + 2} 4 6 0 255 0
`])
}

afterEach(resetPointCloudCacheForTests)

describe('pointCloud cache', () => {
  it('deduplicates download and parsing for the same version', async () => {
    const load = vi.fn(async () => plyBlob())

    const [first, second] = await Promise.all([
      loadPointCloudData('scene-1:hash', load),
      loadPointCloudData('scene-1:hash', load),
    ])

    expect(load).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
    expect(first.pointCount).toBe(2)
    expect(first.boundingBox).toEqual({ min: [0, 0, 0], max: [2, 4, 6] })
    expect(first.color).toBeInstanceOf(Float32Array)
  })

  it('evicts the least recently used parsed data when the byte budget is exceeded', async () => {
    setPointCloudCacheLimitForTests(1)
    const firstLoad = vi.fn(async () => plyBlob())
    const secondLoad = vi.fn(async () => plyBlob(10))

    await loadPointCloudData('scene-1:hash', firstLoad)
    await loadPointCloudData('scene-2:hash', secondLoad)
    await loadPointCloudData('scene-1:hash', firstLoad)

    expect(firstLoad).toHaveBeenCalledTimes(2)
    expect(secondLoad).toHaveBeenCalledTimes(1)
  })

  it('clears protected point-cloud data through the session cache hook', async () => {
    const load = vi.fn(async () => plyBlob())

    await loadPointCloudData('scene-1:hash', load)
    clearRegisteredPointCloudCache()
    await loadPointCloudData('scene-1:hash', load)

    expect(load).toHaveBeenCalledTimes(2)
  })
})
