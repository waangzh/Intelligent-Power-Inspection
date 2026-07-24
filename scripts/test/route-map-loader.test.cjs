const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const sourcePath = path.resolve(
  __dirname,
  '../../frontend/wechat-program/miniprogram/utils/route-map-loader.js',
)
const source = fs.readFileSync(sourcePath, 'utf8')

function loadRouteMapLoader(options = {}) {
  const calls = { draft: 0, revisions: 0 }
  const module = { exports: {} }
  const snapshot = {
    executorDoc(route) {
      const raw = route?.executorJson
      if (!raw) return null
      return typeof raw === 'string' ? JSON.parse(raw) : raw
    },
    resolveRouteMapId(route) {
      return String(route?.mapId || route?.map_id || '').trim()
    },
    isRouteMapSnapshot: () => false,
    decodeMapSnapshot: () => null,
  }
  const sandbox = {
    module,
    exports: module.exports,
    require(id) {
      if (id === '../config/api') return { baseUrl: '', timeout: 1000 }
      if (id === './slam-map') return { loadSlamMapForSiteIfExists: async () => null }
      if (id === './parse-map-yaml') return { parseMapYaml: () => ({}) }
      if (id === './pgm-to-image') return {}
      if (id === './ros-map-snapshot') return snapshot
      if (id === '../services/index') {
        return {
          async listRouteRevisions() {
            calls.revisions += 1
            return options.revisions || []
          },
        }
      }
      if (id === '../generated/api-client') {
        return {
          openapiClient: {
            routes: {
              async getDraft() {
                calls.draft += 1
                return options.draft || null
              },
            },
          },
        }
      }
      throw new Error(`Unexpected require: ${id}`)
    },
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: sourcePath })
  return { loader: module.exports, calls }
}

async function main() {
  {
    const { loader, calls } = loadRouteMapLoader({
      draft: { mapAssetId: 'draft-map', executorJson: { version: 'draft' } },
    })
    const route = { id: 'route-1', mapId: 'runtime-map', executorJson: { version: 'runtime' } }
    const resolved = await loader.resolveRouteForMap(route)
    assert.equal(resolved.mapId, 'runtime-map')
    assert.equal(resolved.executorJson.version, 'runtime')
    assert.deepEqual(calls, { draft: 0, revisions: 0 })
  }

  {
    const { loader, calls } = loadRouteMapLoader({
      revisions: [
        { status: 'DRAFT', mapAssetId: 'revision-draft-map', executorJson: { version: 'revision-draft' } },
        { status: 'PUBLISHED', mapAssetId: 'published-map', executorJson: { version: 'published' } },
      ],
      draft: { mapAssetId: 'draft-map', executorJson: { version: 'draft' } },
    })
    const resolved = await loader.resolveRouteForMap({ id: 'route-2' })
    assert.equal(resolved.mapId, 'published-map')
    assert.equal(resolved.executorJson.version, 'published')
    assert.deepEqual(calls, { draft: 0, revisions: 1 })
  }

  {
    const { loader, calls } = loadRouteMapLoader({
      revisions: [{ status: 'PUBLISHED', executorJson: { version: 'published' } }],
      draft: { mapAssetId: 'draft-map', executorJson: { version: 'draft' } },
    })
    const resolved = await loader.resolveRouteForMap({ id: 'route-3' })
    assert.equal(resolved.mapId, 'draft-map')
    assert.equal(resolved.executorJson.version, 'published')
    assert.deepEqual(calls, { draft: 1, revisions: 1 })
  }

  console.log('route-map-loader.test.cjs: all assertions passed')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
