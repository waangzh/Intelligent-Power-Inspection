const { executorDoc } = require('./ros-map-snapshot')

const ACTIVE_TASK_STATUSES = ['RUNNING', 'PAUSED', 'DISPATCHED', 'MANUAL_TAKEOVER', 'STARTING']
const MIN_TRACK_STEP_M = 0.08

/** /robots/{id}/telemetry 返回整台 robot 或嵌套 telemetry，统一成 telemetry 对象 */
function normalizeTelemetry(payload) {
  if (!payload || typeof payload !== 'object') return null
  if (payload.telemetry && typeof payload.telemetry === 'object') return payload.telemetry
  return payload
}

function bridgeReachable(telemetryOrPayload) {
  const tel = normalizeTelemetry(telemetryOrPayload)
  return tel?.bridgeReachable === true && tel?.online === true
}

function extractPose(source) {
  if (!source || typeof source !== 'object') return null
  const pose = source.pose
  if (pose && Number.isFinite(pose.x) && Number.isFinite(pose.y)) {
    return { x: pose.x, y: pose.y, yaw: Number(pose.yaw) || 0 }
  }
  return poseFromPosition(source.position)
}

function poseFromPosition(pos) {
  if (!pos) return null
  const x = Number.isFinite(pos.x) ? pos.x : Number(pos.lng)
  const y = Number.isFinite(pos.y) ? pos.y : Number(pos.lat)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y, yaw: Number(pos.yaw) || 0 }
}

function toMapPosition(pose, live) {
  return {
    lat: pose.y,
    lng: pose.x,
    x: pose.x,
    y: pose.y,
    yaw: pose.yaw,
    live: live === true,
  }
}

function formatPoseFromCoords(pose, prefix) {
  const yaw = Number.isFinite(pose.yaw) ? pose.yaw.toFixed(2) : '-'
  return `${prefix} · x=${pose.x.toFixed(2)} y=${pose.y.toFixed(2)} yaw=${yaw}`
}

/**
 * 解析地图上的机器人位置：在线用实时 pose，离线回退 robot.position 并标记 live=false
 */
function resolveRobotMapDisplay(robot, payload) {
  const tel = normalizeTelemetry(payload)
  const online = bridgeReachable(payload)
  const livePose = online ? extractPose(tel) : null
  if (livePose) {
    return {
      position: toMapPosition(livePose, true),
      live: true,
      poseLabel: formatPoseFromCoords(livePose, '实时位姿'),
      pose: livePose,
    }
  }

  const stalePose = extractPose(tel)
    || poseFromPosition(robot?.position)
    || poseFromPosition(payload?.position)
  if (!stalePose) {
    return {
      position: null,
      live: false,
      poseLabel: online ? 'Bridge 在线，等待 map 位姿' : '等待 Bridge 上报 map 位姿',
      pose: null,
    }
  }

  return {
    position: toMapPosition(stalePose, false),
    live: false,
    poseLabel: formatPoseFromCoords(stalePose, '最后已知'),
    pose: stalePose,
  }
}

/** @deprecated 使用 resolveRobotMapDisplay */
function robotMapPosition(robot, telemetry) {
  return resolveRobotMapDisplay(robot, telemetry).position
}

function resolveDisplayRoute(selected, tasks, routes) {
  const activeTask = tasks.find(
    (t) => t.robotId === selected.id && ACTIVE_TASK_STATUSES.includes(t.status),
  )
  if (activeTask?.routeId) {
    return routes.find((r) => r.id === activeTask.routeId) || null
  }
  const siteId = selected.siteId
  if (siteId) {
    const siteRoutes = routes.filter((r) => r.siteId === siteId)
    return siteRoutes.find((r) => r.mapId || executorDoc(r)?.map_snapshot) || siteRoutes[0] || null
  }
  return null
}

function appendPoseTrack(track, pose) {
  const list = Array.isArray(track) ? track : []
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return list
  const point = { x: pose.x, y: pose.y }
  if (!list.length) return [point]
  const last = list[list.length - 1]
  const dx = point.x - last.x
  const dy = point.y - last.y
  if (dx * dx + dy * dy < MIN_TRACK_STEP_M * MIN_TRACK_STEP_M) return list
  return list.concat([point])
}

function formatPoseLabel(telemetryOrPayload) {
  return resolveRobotMapDisplay(null, telemetryOrPayload).poseLabel
}

module.exports = {
  ACTIVE_TASK_STATUSES,
  normalizeTelemetry,
  bridgeReachable,
  resolveRobotMapDisplay,
  robotMapPosition,
  resolveDisplayRoute,
  appendPoseTrack,
  formatPoseLabel,
  extractPose,
}
