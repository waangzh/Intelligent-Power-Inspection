import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import { resourcesApi } from '@/api/resources'
import {
  fetchMapAssetFiles,
  resetMapAssetFileCacheForTests,
  setMapAssetFileCacheLimitForTests,
} from './mapAsset'

vi.mock('@/api/resources', () => ({
  resourcesApi: {
    getMapAssetFiles: vi.fn(),
    getMapAsset: vi.fn(),
    getMapAssetYaml: vi.fn(),
    getMapAssetPgm: vi.fn(),
    uploadMapAsset: vi.fn(),
  },
}))

function mockMapFiles(mapId: string, pgm = new Uint8Array([80, 53, 10])) {
  const files = new FormData()
  files.set('metadata', new Blob([JSON.stringify({
    yamlName: 'map.yaml',
    pgmName: 'map.pgm',
    pgmSha256: 'a'.repeat(64),
  })], { type: 'application/json' }))
  files.set('yaml', new Blob(['image: map.pgm\n']))
  files.set('pgm', new Blob([pgm]))
  vi.mocked(resourcesApi.getMapAssetFiles).mockResolvedValue(files)
  vi.mocked(resourcesApi.getMapAsset).mockResolvedValue({
    id: mapId,
    yamlName: 'map.yaml',
    pgmName: 'map.pgm',
    pgmSha256: 'a'.repeat(64),
  } as never)
  vi.mocked(resourcesApi.getMapAssetYaml).mockResolvedValue(new Blob(['image: map.pgm\n']))
  vi.mocked(resourcesApi.getMapAssetPgm).mockResolvedValue(new Blob([pgm]))
}

describe('fetchMapAssetFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMapAssetFileCacheForTests()
  })

  it('对同一地图合并单请求并复用已完成结果', async () => {
    mockMapFiles('map-1')

    const [first, second] = await Promise.all([
      fetchMapAssetFiles('map-1'),
      fetchMapAssetFiles('map-1'),
    ])
    const cached = await fetchMapAssetFiles('map-1')

    expect(resourcesApi.getMapAssetFiles).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAsset).not.toHaveBeenCalled()
    expect(first).toBe(second)
    expect(cached).toBe(first)
    expect(first.pgmSha256).toHaveLength(64)
  })

  it('不会保留超过内存上限的结果', async () => {
    setMapAssetFileCacheLimitForTests(1)
    mockMapFiles('map-1', new Uint8Array([80, 53, 10, 1]))

    await fetchMapAssetFiles('map-1')
    await fetchMapAssetFiles('map-1')

    expect(resourcesApi.getMapAssetFiles).toHaveBeenCalledTimes(2)
  })

  it('旧后端不支持聚合接口时回退到三文件请求', async () => {
    vi.mocked(resourcesApi.getMapAssetFiles).mockRejectedValue(new ApiError('not found', 404))
    mockMapFiles('map-1')
    vi.mocked(resourcesApi.getMapAssetFiles).mockRejectedValue(new ApiError('not found', 404))

    await fetchMapAssetFiles('map-1')

    expect(resourcesApi.getMapAssetFiles).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAsset).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAssetYaml).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAssetPgm).toHaveBeenCalledTimes(1)
  })

  it('聚合接口网络或 multipart 解析失败时回退到三文件请求', async () => {
    mockMapFiles('map-1')
    vi.mocked(resourcesApi.getMapAssetFiles).mockRejectedValue(new TypeError('Failed to fetch'))

    const files = await fetchMapAssetFiles('map-1')

    expect(files.yamlName).toBe('map.yaml')
    expect(resourcesApi.getMapAssetFiles).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAsset).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAssetYaml).toHaveBeenCalledTimes(1)
    expect(resourcesApi.getMapAssetPgm).toHaveBeenCalledTimes(1)
  })
})
