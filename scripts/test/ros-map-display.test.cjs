const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const miniRoot = path.resolve(__dirname, '../../frontend/wechat-program/miniprogram')

function loadMiniModule(absOrRel) {
  const absPath = path.isAbsolute(absOrRel) ? absOrRel : path.resolve(miniRoot, absOrRel)
  const code = fs.readFileSync(absPath, 'utf8')
  const module = { exports: {} }
  const sandbox = {
    module,
    exports: module.exports,
    require(id) {
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(absPath), id)
        const withJs = resolved.endsWith('.js') ? resolved : `${resolved}.js`
        return loadMiniModule(withJs)
      }
      throw new Error(`Unexpected require: ${id}`)
    },
    __dirname: path.dirname(absPath),
    __filename: absPath,
    console,
    wx: { base64ToArrayBuffer: () => new ArrayBuffer(0) },
  }
  vm.runInNewContext(code, sandbox, { filename: absPath })
  return module.exports
}

const {
  resolveRobotMapDisplay,
  robotMapPosition,
  bridgeReachable,
  resolveDisplayRoute,
  appendPoseTrack,
  formatPoseLabel,
  ACTIVE_TASK_STATUSES,
} = loadMiniModule('utils/ros-map-display.js')
const snapshot = loadMiniModule('utils/ros-map-snapshot.js')

function eq(actual, expected) {
  assert.equal(JSON.stringify(actual), JSON.stringify(expected))
}

{
  const live = resolveRobotMapDisplay(null, {
    telemetry: {
      bridgeReachable: true,
      online: true,
      pose: { x: 1.2, y: 3.4, yaw: 0.5 },
    },
  })
  assert.equal(live.live, true)
  eq(live.position, { lat: 3.4, lng: 1.2, x: 1.2, y: 3.4, yaw: 0.5, live: true })
  assert.match(live.poseLabel, /实时位姿/)
}

{
  const stale = resolveRobotMapDisplay(
    { position: { x: 2, y: 5, yaw: 0 } },
    { telemetry: { bridgeReachable: false, online: false } },
  )
  assert.equal(stale.live, false)
  eq(stale.position, { lat: 5, lng: 2, x: 2, y: 5, yaw: 0, live: false })
  assert.match(stale.poseLabel, /最后已知/)
}

assert.equal(bridgeReachable({ telemetry: { bridgeReachable: true, online: true } }), true)
assert.equal(bridgeReachable({ bridgeReachable: true, online: false }), false)

{
  const robot = { id: 'r1', siteId: 's1' }
  const tasks = [{ robotId: 'r1', routeId: 'route-a', status: 'RUNNING' }]
  const routes = [
    { id: 'route-a', siteId: 's1', executorJson: { targets: [] } },
    { id: 'route-b', siteId: 's1', mapId: 'm1' },
  ]
  assert.equal(resolveDisplayRoute(robot, tasks, routes).id, 'route-a')
}

{
  let track = appendPoseTrack([], { x: 0, y: 0 })
  assert.equal(track.length, 1)
  track = appendPoseTrack(track, { x: 0.01, y: 0.01 })
  assert.equal(track.length, 1)
  track = appendPoseTrack(track, { x: 0.2, y: 0 })
  assert.equal(track.length, 2)
}

assert.match(formatPoseLabel({
  telemetry: { bridgeReachable: true, online: true, pose: { x: 1.234, y: 5.678, yaw: 0.1 } },
}), /x=1\.23/)
assert.match(formatPoseLabel({}), /等待 Bridge/)

{
  eq(snapshot.rosCoordFromPosition({ x: 1, y: 2, yaw: 0 }), { x: 1, y: 2, yaw: 0 })
}

assert.ok(ACTIVE_TASK_STATUSES.includes('RUNNING'))
console.log('ros-map-display.test.cjs: all assertions passed')
