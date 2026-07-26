import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'

interface ParseRequest {
  id: number
  cacheKey: string
  buffer: ArrayBuffer
}

interface ParsedPointCloud {
  cacheKey: string
  position: ArrayBuffer
  color?: ArrayBuffer
  boundingBox: { min: [number, number, number]; max: [number, number, number] }
  boundingSphere: { center: [number, number, number]; radius: number }
}

interface PointCloudWorkerScope {
  onmessage: ((event: MessageEvent<ParseRequest>) => void) | null
  postMessage(message: unknown, transfer: Transferable[]): void
}

const workerScope = self as unknown as PointCloudWorkerScope

function toFloat32Array(values: ArrayLike<number>) {
  return values instanceof Float32Array ? values : Float32Array.from(values)
}

workerScope.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { id, cacheKey, buffer } = event.data
  try {
    const geometry = new PLYLoader().parse(buffer)
    try {
      const positionAttribute = geometry.getAttribute('position')
      if (!positionAttribute) throw new Error('PLY 点云缺少 position 属性')
      const position = toFloat32Array(positionAttribute.array as ArrayLike<number>)
      const colorAttribute = geometry.getAttribute('color')
      const color = colorAttribute ? toFloat32Array(colorAttribute.array as ArrayLike<number>) : undefined

      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
      const box = geometry.boundingBox
      const sphere = geometry.boundingSphere
      if (!box || !sphere) throw new Error('PLY 点云空间范围计算失败')

      const data: ParsedPointCloud = {
        cacheKey,
        position: position.buffer as ArrayBuffer,
        ...(color ? { color: color.buffer as ArrayBuffer } : {}),
        boundingBox: { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] },
        boundingSphere: { center: [sphere.center.x, sphere.center.y, sphere.center.z], radius: sphere.radius },
      }
      workerScope.postMessage(
        { id, data },
        color ? [position.buffer as ArrayBuffer, color.buffer as ArrayBuffer] : [position.buffer as ArrayBuffer],
      )
    } finally {
      geometry.dispose()
    }
  } catch (error) {
    workerScope.postMessage({ id, error: error instanceof Error ? error.message : 'PLY 点云解析失败' }, [])
  }
}
