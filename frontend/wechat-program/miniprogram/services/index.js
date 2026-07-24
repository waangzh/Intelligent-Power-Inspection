const { openapiClient, services } = require('../generated/api-client')
const {
  uid,
  validateUsername,
  validatePassword,
  generateDefaultAvatar,
} = require('../utils/storage')
const { ROUTE_DETECTIONS } = require('../utils/constants')
const { createEmptyRosRoute } = require('../utils/ros-route')
const { resolutionSummary, buildReviewFromResolveForm } = require('../utils/work-order')
const workOrderPerm = require('../utils/work-order-permission')
const { canViewWorkOrders } = require('../utils/permission')
const { DEFAULT_POLICY } = require('../utils/alarm-policy')
const { del, post, uploadFile, markSessionApiBase } = require('../utils/request')
const { API_PATHS, apiRel } = require('../generated/api-paths')
const { latestReadyRevision } = require('../utils/task-bridge')
const { assertStartEligible } = require('../utils/task-start')

function taskControlPath(apiPath, id) {
  return apiRel(apiPath).replace('{id}', encodeURIComponent(String(id)))
}

async function postTaskControl(apiPath, id, body = {}) {
  await post(taskControlPath(apiPath, id), body, { 'Idempotency-Key': uid('taskctl') })
}

function currentUser() {
  const session = getSession()
  if (!session?.user) throw new Error('未登录')
  return session.user
}

function sessionPermissions() {
  return getSession()?.permissions || []
}

async function getWorkOrderById(id) {
  const orders = await getWorkOrders()
  const order = orders.find((o) => o.id === id)
  if (!order) throw new Error('工单不存在')
  return order
}

/**
 * 后端列表接口统一返回分页对象 { items, total, page, size, hasMore }，
 * 小程序界面按“一次性拿到全量列表”设计，未做分页 UI，
 * 因此这里循环翻页直到 hasMore=false 再拼接返回，
 * 避免真机对接后端时出现 TypeError: xxx.filter/map/slice is not a function，
 * 也避免数据量超过单页上限（后端 DomainStoreService 强制 size<=200）时被静默截断。
 */
async function fetchAllPages(listFn, extraParams) {
  const pageSize = 200
  let page = 0
  let items = []
  for (let guard = 0; guard < 50; guard += 1) {
    const res = await listFn({ ...extraParams, page, size: pageSize })
    if (Array.isArray(res)) {
      items = items.concat(res)
      break
    }
    const pageItems = Array.isArray(res?.items) ? res.items : []
    items = items.concat(pageItems)
    if (!res?.hasMore || pageItems.length < pageSize) break
    page += 1
  }
  return items
}

/** 徽标计数：单次分页请求取 total，避免 refreshBadges 拉全量列表 */
async function countPageTotal(listFn, extraParams = {}) {
  const res = await listFn({ ...extraParams, page: 0, size: 1 })
  if (Array.isArray(res)) {
    return res.length
  }
  if (typeof res?.total === 'number') {
    return res.total
  }
  return Array.isArray(res?.items) ? res.items.length : 0
}

async function countUnreadNotifications() {
  return countPageTotal(services.notifications.list, { read: 'false' })
}

async function countUnackAlarms() {
  return countPageTotal(services.alarms.list, { acknowledged: 'false' })
}

// ==================== Auth ====================
async function login(username, password, remember = true) {
  const { clearStoredAuth, writeSession } = require('../utils/request')
  clearStoredAuth()
  const data = await openapiClient.auth.login(username, password, remember)
  const session = enrichSessionPermissions(data)
  writeSession(session)
  return session
}

async function register(form) {
  return services.auth.register(form)
}

async function sendRegisterSms(phone) {
  return openapiClient.auth.sendSms({ phone: String(phone || '').trim(), purpose: 'REGISTER' })
}

async function sendResetPasswordSms(phone) {
  return openapiClient.auth.sendSms({ phone: String(phone || '').trim(), purpose: 'RESET_PASSWORD' })
}

async function resetPassword(payload) {
  await openapiClient.auth.resetPassword(payload)
}

function normalizeSession(session) {
  if (!session?.user) return null
  if (!Array.isArray(session.permissions) || !session.permissions.length) return null
  return session
}

const { permissionsForRole } = require('../generated/permissions')
const { normalizeRole } = require('../utils/session-user')

function enrichSessionPermissions(session) {
  if (!session?.user?.role) return session
  const role = normalizeRole(session.user.role)
  const rolePerms = permissionsForRole(role)
  const user = { ...session.user, role }
  const current = Array.isArray(session.permissions) ? session.permissions : []

  // 角色基线 + 服务端权限，且不超出当前角色允许范围（观察员保留 workorder:view 只读）。
  let permissions
  if (!rolePerms.length) {
    permissions = current
  } else {
    const allowed = new Set(rolePerms)
    const fromServer = current.filter((perm) => allowed.has(perm))
    permissions = [...new Set([...rolePerms, ...fromServer])].filter((perm) => allowed.has(perm))
  }

  const prevPerms = current.slice().sort().join('|')
  const nextPerms = permissions.slice().sort().join('|')
  if (user.role === session.user.role && prevPerms === nextPerms) {
    return { ...session, user }
  }
  return { ...session, user, permissions }
}

function getSession() {
  const raw = wx.getStorageSync('pi_session') || null
  const session = normalizeSession(raw)
  if (!session) return null
  const enriched = enrichSessionPermissions(session)
  if (JSON.stringify(enriched) !== JSON.stringify(session)) {
    wx.setStorageSync('pi_session', enriched)
    markSessionApiBase()
  }
  return enriched
}

async function refreshMe() {
  const session = getSession()
  if (!session?.token) return null
  const data = await openapiClient.auth.me()
  const next = enrichSessionPermissions({
    ...session,
    user: data.user,
    permissions: data.permissions || [],
    scopes: data.scopes,
    features: data.features,
  })
  if (!next?.permissions?.length) return null
  wx.setStorageSync('pi_session', next)
  markSessionApiBase()
  return next
}

function logout() {
  services.auth.logout().catch(() => {})
  wx.removeStorageSync('pi_session')
}

async function updateProfile(form) {
  const session = getSession()
  if (!session) throw new Error('未登录')
  const user = await services.users.updateMe(form)
  wx.setStorageSync('pi_session', { ...session, user })
  return user
}

async function changePassword(form) {
  const session = getSession()
  if (!session) throw new Error('未登录')
  if (form.newPassword !== form.confirmPassword) {
    throw new Error('两次输入的新密码不一致')
  }
  const pwdErr = validatePassword(form.newPassword)
  if (pwdErr) throw new Error(pwdErr)
  await services.auth.changePassword(form)
}

async function listUsers() {
  return services.users.list()
}

async function uploadWorkOrderPhoto(workOrderId, filePath) {
  if (!workOrderId) throw new Error('工单 ID 不能为空')
  if (!filePath) throw new Error('照片路径无效')
  const data = await uploadFile({
    url: `/work-orders/${encodeURIComponent(workOrderId)}/photos`,
    filePath,
    name: 'photo',
  })
  if (!data?.url) throw new Error('照片上传失败')
  return data.url
}

async function discardWorkOrderPhoto(workOrderId, url) {
  if (!workOrderId || !url) return
  try {
    await del(`/work-orders/${encodeURIComponent(workOrderId)}/photos`, { url })
  } catch {
    // 清理失败不阻断主流程
  }
}

async function discardWorkOrderPhotos(workOrderId, urls) {
  for (const url of urls || []) {
    await discardWorkOrderPhoto(workOrderId, url)
  }
}

async function updateUserRole(userId, role) {
  return services.users.updateRole(userId, { role })
}

async function toggleUserEnabled(userId, enabled) {
  return services.users.toggleEnabled(userId, { enabled })
}

async function getPreferences() {
  const session = getSession()
  if (!session) return null
  return services.users.getPreferences()
}

async function savePreferences(prefs) {
  const session = getSession()
  if (!session) throw new Error('未登录')
  return services.users.savePreferences(prefs)
}

async function getActivities() {
  const session = getSession()
  if (!session) return []
  return services.users.getActivities()
}

// ==================== Sites ====================
async function getSites() {
  return fetchAllPages(services.sites.list)
}

async function getAreas() {
  return fetchAllPages(services.sites.listAreas)
}

async function saveSite(site) {
  return site.id ? services.sites.update(site.id, site) : services.sites.create(site)
}

async function removeSite(id) {
  await services.sites.remove(id)
}

async function addArea(area) {
  return services.sites.createArea(area.siteId, area)
}

async function removeArea(id) {
  await services.sites.removeArea(id)
}

/** 站点 SLAM 地图资源（yaml + png/pgm，与标注工具 / 机器人共用） */
async function getSiteSlamMap(siteId) {
  try {
    return await services.sites.getSlamMap(siteId)
  } catch (err) {
    if (err?.statusCode === 404) return null
    throw err
  }
}

async function saveSiteSlamMap(siteId, payload) {
  const { yamlText, pngBase64 } = payload
  if (!yamlText || !pngBase64) throw new Error('yaml 与 png 数据不能为空')
  const saved = await services.sites.saveSlamMap(siteId, { yamlText, pngBase64 })
  const { clearSlamMapCache } = require('../utils/slam-map')
  clearSlamMapCache(siteId)
  return saved
}

async function removeSiteSlamMap(siteId) {
  await services.sites.removeSlamMap(siteId)
  const { clearSlamMapCache } = require('../utils/slam-map')
  clearSlamMapCache(siteId)
}

async function listSiteSlamMaps() {
  return services.sites.listSlamMaps()
}

// ==================== Routes ====================
function defaultDetectionItems(types) {
  return types.map((type) => ({
    type, enabled: true, threshold: 0.75,
    prompt: type === 'SWITCH' ? '红色刀闸开关' : type === 'OIL_LEAK' ? '设备底部渗油区域' : undefined,
  }))
}

async function getRoutes() {
  return fetchAllPages(services.routes.list)
}

async function saveRoute(route) {
  return route.id ? services.routes.update(route.id, route) : services.routes.create(route)
}

async function createRoute(siteId, name, description = '') {
  const id = uid('route')
  const route = {
    id,
    siteId,
    name,
    description,
    path: [],
    routeDetections: defaultDetectionItems(ROUTE_DETECTIONS),
    checkpoints: [],
    mapMode: 'ros2d',
    rosRoute: createEmptyRosRoute(id, name),
    createdAt: new Date().toISOString(),
  }
  return services.routes.create(route)
}

async function removeRoute(id) {
  await services.routes.remove(id)
}

// ==================== Tasks ====================
async function getTasks() {
  return fetchAllPages(services.tasks.list)
}

async function getRecords() {
  return fetchAllPages(services.records.list)
}

async function getTaskEvents(taskId) {
  return fetchAllPages((query) => services.tasks.listEvents(taskId, query))
}

async function listRouteRevisions(routeId) {
  const res = await openapiClient.routes.getRevisions(routeId)
  if (Array.isArray(res)) return res
  return Array.isArray(res?.items) ? res.items : []
}

async function listRouteDeployments(revisionId) {
  const res = await openapiClient.routeRevisions.getDeployments(revisionId)
  if (Array.isArray(res)) return res
  return Array.isArray(res?.items) ? res.items : []
}

async function findReadyRevision(routeId, robotId) {
  const revisions = await listRouteRevisions(routeId)
  if (!revisions.length) return null
  const deploymentGroups = await Promise.all(
    revisions.map((revision) => listRouteDeployments(revision.id).catch(() => [])),
  )
  const deployments = deploymentGroups.flat()
  return latestReadyRevision(revisions, deployments, robotId) || null
}

async function getTaskExecution(taskId) {
  try {
    return await openapiClient.tasks.execution(taskId)
  } catch (err) {
    if (err?.statusCode === 404) return null
    throw err
  }
}

async function getTaskStartEligibility(taskId) {
  return openapiClient.tasks.startEligibility(taskId)
}

async function enrichTasksWithExecutions(tasks) {
  const bridgeTasks = (tasks || []).filter((task) => task.executionId)
  if (!bridgeTasks.length) return tasks || []
  const executions = await Promise.all(
    bridgeTasks.map((task) => getTaskExecution(task.id).catch(() => null)),
  )
  const executionById = {}
  bridgeTasks.forEach((task, index) => {
    executionById[task.id] = executions[index]
  })
  return (tasks || []).map((task) => ({
    ...task,
    execution: executionById[task.id] || null,
  }))
}

async function createTask(name, routeId, robotId, options = {}) {
  let routeRevisionId = options.routeRevisionId
  if (routeRevisionId === undefined) {
    const ready = await findReadyRevision(routeId, robotId)
    if (ready) {
      routeRevisionId = ready.id
    } else {
      const revisions = await listRouteRevisions(routeId).catch(() => [])
      if (revisions.length > 0) {
        throw new Error('该路线没有已发布且待机器人就绪的版本，请先在 Web 发布路线并同步部署')
      }
    }
  }
  const body = {
    id: uid('task'),
    name,
    routeId,
    robotId,
  }
  if (routeRevisionId) body.routeRevisionId = routeRevisionId
  return services.tasks.create(body)
}

async function dispatchTask(id) {
  await services.tasks.dispatch(id)
}

async function startTask(id, startMode = 'REMOTE_IMMEDIATE', options = {}) {
  const eligibility = options.eligibility || await getTaskStartEligibility(id)
  assertStartEligible(eligibility, startMode)
  return openapiClient.tasks.start(id, { startMode })
}

async function launchTask(id, { startMode, task, eligibility } = {}) {
  let current = task
  if (!current) {
    const tasks = await getTasks()
    current = tasks.find((item) => item.id === id)
  }
  if (!current) throw new Error('任务不存在')
  if (current.executionId || current.routeRevisionId) {
    if (!startMode) {
      const err = new Error('请选择启动方式')
      err.code = 'NEED_START_MODE'
      throw err
    }
    await startTask(id, startMode, { eligibility })
    return { mode: 'start', startMode }
  }
  await dispatchTask(id)
  return { mode: 'dispatch' }
}

async function pauseTask(id) {
  await postTaskControl(API_PATHS.tasksIdPause, id)
}

async function resumeTask(id) {
  await postTaskControl(API_PATHS.tasksIdResume, id)
}

async function takeoverTask(id, reason) {
  const body = reason ? { reason } : {}
  await postTaskControl(API_PATHS.tasksIdTakeover, id, body)
}

async function cancelTask(id) {
  await postTaskControl(API_PATHS.tasksIdCancel, id)
}

async function emergencyStopTask(id, reason) {
  await postTaskControl(API_PATHS.tasksIdEmergencyStop, id, { reason: reason || '' })
}

// ==================== Alarms ====================
async function getAlarms() {
  return fetchAllPages(services.alarms.list)
}

async function acknowledgeAlarm(id) {
  await services.alarms.ack(id)
}

async function acknowledgeAllAlarms() {
  await services.alarms.ackAll()
}

// ==================== Alarm Work Order Policy ====================
async function getAlarmWorkOrderPolicy() {
  return openapiClient.alarms.getWorkOrderPolicy()
}

async function updateAlarmWorkOrderPolicy(rules) {
  return openapiClient.alarms.updateWorkOrderPolicy(rules)
}

/**
 * 拉取告警/工单并执行自动转工单（对齐 Web alarm store）。
 * 单次拉取；若有成功转换则再拉取一次以返回最新列表，避免页面 load 重复请求。
 * @returns {Promise<{ alarms: object[], orders: object[], converted: string[] }>}
 */
async function tryAutoConvertPendingAlarms() {
  const empty = { alarms: [], orders: [], converted: [] }
  const session = getSession()
  if (!session?.user) return empty

  const user = session.user
  const perms = sessionPermissions()
  const canViewOrders = canViewWorkOrders(user.role, perms)
  const canCreate = workOrderPerm.canCreateWorkOrder(user, perms)

  const alarms = await getAlarms()
  let orders = []
  if (canViewOrders) {
    try {
      orders = await getWorkOrders()
    } catch {
      orders = []
    }
  }

  if (!canCreate) {
    return { alarms, orders, converted: [] }
  }

  let rules = { ...DEFAULT_POLICY }
  try {
    const policy = await getAlarmWorkOrderPolicy()
    if (policy?.rules) rules = { ...DEFAULT_POLICY, ...policy.rules }
  } catch {
    // 策略读取失败时使用默认规则
  }

  const linkedAlarmIds = new Set(orders.filter((o) => o.alarmId).map((o) => o.alarmId))
  const creator = { id: user.id, name: user.displayName }
  const converted = []

  for (const alarm of alarms) {
    if (linkedAlarmIds.has(alarm.id)) continue
    if (rules[alarm.severity] !== 'AUTO') continue
    try {
      await createWorkOrderFromAlarm(alarm, creator, { autoConverted: true })
      linkedAlarmIds.add(alarm.id)
      converted.push(alarm.id)
      if (!alarm.acknowledged) {
        try {
          await acknowledgeAlarm(alarm.id)
        } catch {
          // 自动确认失败不影响转工单结果
        }
      }
    } catch {
      // 已转工单或接口失败时忽略，继续处理其余告警
    }
  }

  if (converted.length > 0) {
    ;[alarms, orders] = await Promise.all([
      getAlarms(),
      getWorkOrders(),
    ])
  }

  return { alarms, orders, converted }
}

// ==================== Work Orders ====================
async function getWorkOrders() {
  return fetchAllPages(services.workOrders.list)
}

async function createWorkOrderFromAlarm(alarm, creator, options = {}) {
  const sessionUser = currentUser()
  if (creator?.id && creator.id !== sessionUser.id) throw new Error('用户身份不一致')
  workOrderPerm.assertCanCreateWorkOrder(sessionUser, sessionPermissions())
  return services.workOrders.createFromAlarm(alarm.id, {
    autoConverted: !!options.autoConverted,
  })
}

async function claimWorkOrder(id) {
  const user = currentUser()
  const order = await getWorkOrderById(id)
  workOrderPerm.assertCanClaimOrder(order, user, sessionPermissions())
  return services.workOrders.claim(id)
}

async function updateWorkOrderStatus(id, status, extra = {}) {
  const user = currentUser()
  const order = await getWorkOrderById(id)
  workOrderPerm.assertStatusTransition(order, status, user, sessionPermissions())
  const body = { status }
  if (extra.resolution != null) body.resolution = extra.resolution
  if (extra.review != null) body.review = extra.review
  if (extra.resolutionForm != null) body.resolutionForm = extra.resolutionForm
  if (extra.reviewForm != null) body.reviewForm = extra.reviewForm
  return services.workOrders.updateStatus(id, body)
}

async function submitWorkOrderResolution(id, form) {
  const user = currentUser()
  const submitter = user.displayName || user.name || '调度员'
  const fullForm = {
    ...form,
    submittedAt: new Date().toISOString(),
    submittedBy: submitter,
  }
  return updateWorkOrderStatus(id, 'REVIEW', {
    resolution: resolutionSummary(fullForm),
    resolutionForm: fullForm,
    review: buildReviewFromResolveForm(fullForm),
  })
}

async function submitWorkOrderReview(id, form) {
  const user = currentUser()
  const reviewer = user.displayName || user.name || '管理员'
  const fullForm = {
    ...form,
    reviewedAt: new Date().toISOString(),
    reviewedBy: reviewer,
  }
  const status = form.result === 'PASS' ? 'CLOSED' : 'PROCESSING'
  return updateWorkOrderStatus(id, status, {
    resolution: form.comment,
    reviewForm: fullForm,
  })
}

// ==================== Robots ====================
async function getRobots() {
  return fetchAllPages(services.robots.list)
}

async function getRobotHeartbeatStatus() {
  return fetchAllPages((params) => openapiClient.robots.getStatus(params))
}

async function getRobotTelemetry(robotId) {
  if (!robotId) return null
  try {
    return await openapiClient.robots.telemetry(robotId)
  } catch {
    return null
  }
}

async function getRobotLocation(robotId) {
  if (!robotId) return null
  return openapiClient.robots.location(robotId)
}

async function listRobotLocations(query = {}) {
  return openapiClient.robots.listLocations(query)
}

async function getRobotTrack(robotId, query = {}) {
  if (!robotId) return null
  return openapiClient.robots.track(robotId, query)
}

/** GPS 接口在旧版后端会 404；探测一次后缓存，避免轮询反复请求 */
async function fetchRobotGpsData(robotId, { canViewLocation = false, canViewTrack = false, trackQuery = {} } = {}) {
  if (!robotId) return { robotLocation: null, track: null, gpsApiUnavailable: false }
  const apiConfig = require('../config/api')
  const baseUrl = apiConfig.baseUrl
  const {
    isGpsApiMissingError,
    isGpsApiCachedUnavailable,
    markGpsApiUnavailable,
  } = require('../utils/robot-location')

  if (isGpsApiCachedUnavailable(baseUrl)) {
    return { robotLocation: null, track: null, gpsApiUnavailable: true }
  }

  let robotLocation = null
  let track = null
  let gpsApiUnavailable = false

  if (canViewLocation) {
    try {
      robotLocation = await getRobotLocation(robotId)
    } catch (err) {
      if (isGpsApiMissingError(err)) {
        gpsApiUnavailable = true
        markGpsApiUnavailable(baseUrl)
      }
    }
  } else if (canViewTrack) {
    // 无 location 权限时，用 track 探测一次即可
    try {
      track = await getRobotTrack(robotId, trackQuery)
    } catch (err) {
      if (isGpsApiMissingError(err)) {
        gpsApiUnavailable = true
        markGpsApiUnavailable(baseUrl)
      }
    }
    return { robotLocation, track, gpsApiUnavailable }
  }

  if (gpsApiUnavailable) {
    return { robotLocation: null, track: null, gpsApiUnavailable: true }
  }

  if (canViewTrack) {
    try {
      track = await getRobotTrack(robotId, trackQuery)
    } catch (err) {
      if (isGpsApiMissingError(err)) {
        gpsApiUnavailable = true
        markGpsApiUnavailable(baseUrl)
      }
    }
  }
  return { robotLocation, track, gpsApiUnavailable }
}

async function addRobot(robot) {
  return services.robots.create(robot)
}

async function removeRobot(id) {
  await services.robots.remove(id)
}

// ==================== Detection ====================
async function getTaskInspectionImages(taskId) {
  if (!taskId) return []
  return fetchAllPages(openapiClient.robotInspectionImages.getRobotInspectionImages, { taskId })
}

async function getTaskDetectionRuns(taskId) {
  if (!taskId) return []
  return fetchAllPages(openapiClient.detections.getRuns, { taskId })
}

async function getDetectionTemplates() {
  return fetchAllPages(services.detectionTemplates.list)
}

async function addDetectionTemplate(tpl) {
  return services.detectionTemplates.create(tpl)
}

async function removeDetectionTemplate(id) {
  await services.detectionTemplates.remove(id)
}

// ==================== Notifications ====================
async function listNotifications(query = {}) {
  return services.notifications.list(query)
}

/** @deprecated 数据量大时会超时；列表页请用 listNotifications 分页 */
async function getNotifications(userId) {
  return fetchAllPages(services.notifications.list)
}

async function markNotificationRead(id) {
  await services.notifications.markRead(id)
}

async function markAllNotificationsRead(userId) {
  await services.notifications.markAllRead()
}

async function removeNotification(id) {
  await services.notifications.remove(id)
}

// ==================== Aggregates ====================
async function fetchDashboard() {
  return openapiClient.dashboard.overview()
}

module.exports = {
  login,
  register,
  sendRegisterSms,
  sendResetPasswordSms,
  resetPassword,
  getSession,
  refreshMe,
  logout,
  updateProfile,
  changePassword,
  listUsers,
  updateUserRole,
  toggleUserEnabled,
  getPreferences,
  savePreferences,
  getActivities,
  validateUsername,
  validatePassword,
  generateDefaultAvatar,
  getSites,
  getAreas,
  saveSite,
  removeSite,
  addArea,
  removeArea,
  getSiteSlamMap,
  saveSiteSlamMap,
  removeSiteSlamMap,
  listSiteSlamMaps,
  getRoutes,
  saveRoute,
  createRoute,
  removeRoute,
  getTasks,
  getRecords,
  getTaskEvents,
  createTask,
  findReadyRevision,
  listRouteRevisions,
  listRouteDeployments,
  getTaskExecution,
  getTaskStartEligibility,
  enrichTasksWithExecutions,
  dispatchTask,
  startTask,
  launchTask,
  pauseTask,
  resumeTask,
  takeoverTask,
  cancelTask,
  emergencyStopTask,
  getAlarms,
  acknowledgeAlarm,
  acknowledgeAllAlarms,
  getAlarmWorkOrderPolicy,
  updateAlarmWorkOrderPolicy,
  tryAutoConvertPendingAlarms,
  getWorkOrders,
  createWorkOrderFromAlarm,
  claimWorkOrder,
  uploadWorkOrderPhoto,
  discardWorkOrderPhoto,
  discardWorkOrderPhotos,
  updateWorkOrderStatus,
  submitWorkOrderResolution,
  submitWorkOrderReview,
  getRobots,
  getRobotHeartbeatStatus,
  getRobotTelemetry,
  getRobotLocation,
  listRobotLocations,
  getRobotTrack,
  fetchRobotGpsData,
  addRobot,
  removeRobot,
  getTaskInspectionImages,
  getTaskDetectionRuns,
  getDetectionTemplates,
  addDetectionTemplate,
  removeDetectionTemplate,
  getNotifications,
  listNotifications,
  countUnreadNotifications,
  countUnackAlarms,
  markNotificationRead,
  markAllNotificationsRead,
  removeNotification,
  fetchDashboard,
}
