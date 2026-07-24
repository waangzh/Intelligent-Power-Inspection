/**
 * 集成探测：验证远程后端是否具备 ROS 地图所需数据（需网络）
 */
const BASE = String(process.env.PI_ROS_MAP_TEST_BASE_URL || '').replace(/\/$/, '')
const USERNAME = process.env.PI_ROS_MAP_TEST_USERNAME || ''
const PASSWORD = process.env.PI_ROS_MAP_TEST_PASSWORD || ''

if (!BASE || !USERNAME || !PASSWORD) {
  console.log('[SKIP] 请设置 PI_ROS_MAP_TEST_BASE_URL、PI_ROS_MAP_TEST_USERNAME 和 PI_ROS_MAP_TEST_PASSWORD 后再执行集成探测')
  process.exit(0)
}

if (!/^https?:\/\//i.test(BASE)) {
  console.error('PI_ROS_MAP_TEST_BASE_URL 必须是 http(s) URL，且包含 /api/v1')
  process.exit(1)
}

async function req(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, options)
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body, headers: res.headers }
}

function pickItems(body) {
  if (Array.isArray(body)) return body
  if (body?.data?.items) return body.data.items
  if (body?.items) return body.items
  if (body?.data && Array.isArray(body.data)) return body.data
  return []
}

function report(label, ok, detail = '') {
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`[${mark}] ${label}${detail ? `: ${detail}` : ''}`)
  return ok
}

async function main() {
  let passed = 0
  let failed = 0
  const bump = (ok) => { if (ok) passed += 1; else failed += 1 }

  const login = await req('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  })
  bump(report('登录 API', login.status === 200, `status=${login.status}`))

  const token = login.body?.data?.token || login.body?.token
  if (!token) {
    console.log('\n无法继续：未获取 token')
    process.exit(failed > 0 ? 1 : 0)
  }

  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const routesRes = await req('/routes?size=50', { headers: auth })
  const routes = pickItems(routesRes.body)
  bump(report('路线列表 API', routesRes.status === 200 && routes.length > 0, `${routes.length} 条`))

  const withExecutor = routes.filter((r) => r.executorJson || r.rosRoute)
  const withMap = routes.filter((r) => r.mapId || r.executorJson?.map_snapshot || r.rosRoute?.map_snapshot)
  bump(report('路线含 executorJson', withExecutor.length > 0, `${withExecutor.length}/${routes.length}`))
  bump(report('路线含地图引用', withMap.length > 0, `${withMap.length}/${routes.length}`))

  const sampleRoute = withMap[0] || withExecutor[0] || routes[0]
  if (sampleRoute?.mapId) {
    const yaml = await req(`/map-assets/${encodeURIComponent(sampleRoute.mapId)}/yaml`, { headers: auth })
    const pgm = await req(`/map-assets/${encodeURIComponent(sampleRoute.mapId)}/pgm`, { headers: auth })
    bump(report('地图 YAML 资源', yaml.status === 200, sampleRoute.mapId))
    bump(report('地图 PGM 资源', pgm.status === 200, `status=${pgm.status}`))
  } else if (sampleRoute) {
    const doc = sampleRoute.executorJson || sampleRoute.rosRoute
    bump(report('map_snapshot 内嵌', !!doc?.map_snapshot?.pgm_base64, sampleRoute.id))
  }

  const robotsRes = await req('/robots?size=20', { headers: auth })
  const robots = pickItems(robotsRes.body)
  bump(report('机器人列表 API', robotsRes.status === 200, `${robots.length} 台`))

  if (robots[0]?.id) {
    const tel = await req(`/robots/${encodeURIComponent(robots[0].id)}/telemetry`, { headers: auth })
    const pose = tel.body?.data?.pose || tel.body?.pose
    const bridge = tel.body?.data || tel.body
    bump(report('遥测 API', tel.status === 200, `status=${tel.status}`))
    bump(report('Bridge 在线字段', bridge?.bridgeReachable !== undefined, String(bridge?.bridgeReachable)))
    report('telemetry.pose 可用', !!(pose && Number.isFinite(pose.x)), pose ? `x=${pose.x} y=${pose.y}` : '无 pose（Bridge 离线时正常）')
  }

  const tasksRes = await req('/tasks?size=20', { headers: auth })
  const tasks = pickItems(tasksRes.body)
  bump(report('任务列表 API', tasksRes.status === 200, `${tasks.length} 条`))

  if (tasks[0]?.id) {
    bump(report('任务含 routeId', !!tasks[0].routeId, tasks[0].routeId || '-'))
  }

  console.log(`\n集成探测完成：${passed} 通过，${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
