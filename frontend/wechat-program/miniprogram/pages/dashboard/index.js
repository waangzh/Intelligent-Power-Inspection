const api = require('../../services/index')
const { syncTabBar, openPage, refreshTabBarBadges } = require('../../utils/tab-page')
const { ALARM_SEVERITY_LABELS } = require('../../utils/constants')
const { formatTimeShort } = require('../../utils/date-time')
const { formatBusinessMessage } = require('../../utils/display-text')
const { hasPermission } = require('../../utils/permission')
const { resolveRobotPresence } = require('../../utils/robot-status')

const SEVERITY_RANK = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }
const ERROR_TASK_STATUSES = ['FAILED', 'ESTOPPED', 'START_FAILED', 'DISCONNECTED']

function elapsedText(iso) {
  if (!iso) return '时间未知'
  const value = new Date(iso).getTime()
  if (Number.isNaN(value)) return '时间未知'
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时`
  return `${Math.floor(seconds / 86400)} 天`
}

function heartbeatAge(heartbeat, robot) {
  const time = heartbeat?.lastHeartbeatAt || heartbeat?.lastOnlineAt || robot?.lastOnlineAt
  return time ? `${elapsedText(time)}前` : '未知'
}

function isRobotAbnormal(robot) {
  return !robot.online
    || robot.telemetry?.bridgeReachable === false
    || (robot.telemetry?.lastScanAgeSec || 0) > 15
    || robot.telemetry?.patrolState === 'failed'
    || (robot.telemetry?.nav2Status === 'not_running' && robot.status === 'BUSY')
}

function abnormalReason(robot) {
  if (!robot.online || robot.telemetry?.bridgeReachable === false) return '通信中断'
  if ((robot.telemetry?.lastScanAgeSec || 0) > 15) return '激光雷达数据超时'
  if (robot.telemetry?.nav2Status === 'not_running') return 'Nav2 未运行'
  return '巡检状态异常'
}

function batteryText(robot) {
  const value = robot?.battery ?? robot?.batteryPercent ?? robot?.telemetry?.battery
  return value == null ? '--' : `${Math.round(Number(value) || 0)}%`
}

function buildTrend(values) {
  const normalized = (values || []).slice(-7).map((value) => Number(value) || 0)
  while (normalized.length < 7) normalized.unshift(0)
  const max = Math.max(...normalized, 1)
  return normalized.map((value, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (6 - index))
    return {
      label: index === 6 ? '今' : `${date.getMonth() + 1}/${date.getDate()}`,
      value,
      height: value ? Math.max(14, Math.round((value / max) * 100)) : 4,
    }
  })
}

Page({
  data: {
    user: null,
    isDispatcher: false,
    isViewer: false,
    canAck: false,
    greeting: '',
    currentSite: null,
    connectionHealthy: true,
    connectionLabel: '实时连接正常',
    onlineRobotText: '0 / 0 在线',
    updatedAt: '--:--:--',
    stats: [],
    riskAlarms: [],
    riskTotal: 0,
    execution: {
      completed: 0,
      total: 0,
      rate: 0,
      active: 0,
      pending: 0,
      abnormal: 0,
    },
    primaryRobot: null,
    siteSummary: { online: '0 / 0', alarms: 0, activeTasks: 0, sites: 0, routes: 0 },
    alarmTrendData: [],
    alarmTrendTotal: 0,
    alarmTrendDelta: 0,
    alarmTrendDeltaText: '较昨日持平',
    loading: false,
    loadError: '',
  },

  onShow() {
    const app = getApp()
    if (!app.requireAuth('/pages/dashboard/index')) return
    syncTabBar(this)
    const { resolveSession } = require('../../utils/session-user')
    const { user, role } = resolveSession()
    const permissions = app.globalData.permissions || []
    const hour = new Date().getHours()
    this.setData({
      user,
      isDispatcher: role === 'DISPATCHER',
      isViewer: role === 'VIEWER',
      canAck: hasPermission(permissions, 'alarm:ack'),
      greeting: hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好',
    })
    this.load()
    refreshTabBarBadges(this)
  },

  async load() {
    this.setData({ loading: true, loadError: '' })
    try {
      const [overviewResult, alarmsResult, ordersResult, heartbeatResult] = await Promise.allSettled([
        api.fetchDashboard(),
        api.getAlarms(),
        api.getWorkOrders(),
        api.getRobotHeartbeatStatus(),
      ])
      if (overviewResult.status === 'rejected') throw overviewResult.reason

      const overview = overviewResult.value || {}
      const counts = overview.counts || {}
      const rates = overview.rates || {}
      const activeTasks = overview.activeTaskItems || []
      const siteItems = overview.siteItems || []
      const robotItems = overview.robotItems || []
      const alarms = alarmsResult.status === 'fulfilled'
        ? alarmsResult.value
        : (overview.recentAlarms || [])
      const workOrders = ordersResult.status === 'fulfilled' ? ordersResult.value : []
      const heartbeatItems = heartbeatResult.status === 'fulfilled' ? heartbeatResult.value : []
      const heartbeatByRobot = {}
      heartbeatItems.forEach((item) => {
        if (item?.robotId) heartbeatByRobot[item.robotId] = item
      })

      const robots = robotItems.map((robot) => {
        const heartbeat = heartbeatByRobot[robot.id]
        const presence = resolveRobotPresence(robot, heartbeat)
        const currentTask = activeTasks.find((task) => task.id === robot.currentTaskId || task.robotId === robot.id)
        const item = {
          ...robot,
          ...presence,
          heartbeat,
          currentTask,
        }
        item.abnormal = isRobotAbnormal(item)
        item.abnormalReason = item.abnormal ? abnormalReason(item) : '运行稳定'
        item.statusLabel = item.abnormal
          ? '离线 · 通信异常'
          : item.status === 'BUSY' ? '在线 · 执行中' : '在线 · 空闲'
        item.taskLabel = currentTask?.name || (item.abnormal ? '-' : '空闲待命')
        item.progress = Math.max(0, Math.min(100, Number(currentTask?.progress) || 0))
        item.batteryLabel = batteryText(item)
        item.heartbeatLabel = heartbeatAge(heartbeat, item)
        return item
      }).sort((a, b) => Number(b.abnormal) - Number(a.abnormal) || Number(b.status === 'BUSY') - Number(a.status === 'BUSY'))

      const unacknowledged = alarms.filter((alarm) => !alarm.acknowledged)
      const criticalUnacknowledged = unacknowledged.filter((alarm) => alarm.severity === 'CRITICAL')
      const riskAlarms = [...unacknowledged]
        .sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0)
          || String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
        .slice(0, 3)
        .map((alarm) => ({
          ...alarm,
          message: formatBusinessMessage(alarm.message),
          severityLabel: alarm.severity === 'CRITICAL' ? '严重' : alarm.severity === 'HIGH' ? '较重' : ALARM_SEVERITY_LABELS[alarm.severity],
          tone: alarm.severity === 'CRITICAL' ? 'danger' : alarm.severity === 'HIGH' ? 'warning' : 'info',
          place: [alarm.routeName, alarm.checkpointName].filter(Boolean).join(' · ') || '位置待确认',
          elapsed: elapsedText(alarm.createdAt),
          time: formatTimeShort(alarm.createdAt),
        }))

      const abnormalRobots = robots.filter((robot) => robot.abnormal)
      const pendingOrders = workOrders.filter((order) => order.status === 'PENDING')
      const fallbackPendingOrders = Number(getApp().globalData.pendingWorkOrders) || 0
      const pendingOrderCount = ordersResult.status === 'fulfilled' ? pendingOrders.length : fallbackPendingOrders
      const highPriorityOrders = pendingOrders.filter((order) => order.priority === 'HIGH' || order.priority === 'URGENT').length
      const pendingOrderNote = ordersResult.status === 'fulfilled'
        ? highPriorityOrders ? `${highPriorityOrders} 个高优先级` : pendingOrderCount ? '暂无高优先级工单' : '当前无待处理工单'
        : pendingOrderCount ? '进入工单查看优先级' : '当前无待处理工单'
      const abnormalTasks = activeTasks.filter((task) => ERROR_TASK_STATUSES.includes(task.status)
        || (task.status === 'RUNNING' && Number(task.progress) === 0)).length
      const totalTasks = Number(counts.tasks) || 0
      const completedTasks = Number(counts.completedTasks) || 0
      const activeTaskCount = Number(counts.activeTasks) || 0
      const pendingTaskCount = Math.max(totalTasks - completedTasks - activeTaskCount, 0)
      const oldestCritical = [...criticalUnacknowledged]
        .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0]
      const primaryRobot = robots[0] || null
      const weekly = buildTrend(overview.weeklyAlarmCounts)
      const today = weekly[6]?.value || 0
      const yesterday = weekly[5]?.value || 0
      const delta = today - yesterday
      const currentSite = siteItems[0] || null
      const onlineRobots = robots.length
        ? robots.filter((robot) => robot.online).length
        : Number(counts.onlineRobots) || 0
      const totalRobots = robots.length || Number(counts.robots) || 0
      const connectionHealthy = abnormalRobots.length === 0

      this.setData({
        currentSite,
        connectionHealthy,
        connectionLabel: totalRobots === 0 ? '暂无设备连接' : connectionHealthy ? '实时连接正常' : '设备连接异常',
        onlineRobotText: `${onlineRobots} / ${totalRobots} 在线`,
        updatedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        stats: [
          {
            label: '严重未确认告警',
            value: criticalUnacknowledged.length,
            note: oldestCritical ? `已持续 ${elapsedText(oldestCritical.createdAt)}` : '当前无严重未确认',
            tone: 'danger', symbol: '!', url: '/pages/alarms/index',
          },
          {
            label: '进行中任务',
            value: activeTaskCount,
            note: activeTaskCount ? `${activeTaskCount} 个任务正在执行` : '当前无执行任务',
            tone: 'primary', symbol: '任', url: '/pages/tasks/index',
          },
          {
            label: '异常机器人',
            value: abnormalRobots.length,
            note: abnormalRobots[0] ? `${abnormalRobots[0].name} ${abnormalRobots[0].abnormalReason}` : '机器人运行正常',
            tone: 'warning', symbol: '机', url: '/pages/monitor/index',
          },
          {
            label: '待处理工单',
            value: pendingOrderCount,
            note: pendingOrderNote,
            tone: 'success', symbol: '单', url: '/pages/workorders/index',
          },
        ],
        riskAlarms,
        riskTotal: unacknowledged.length || Number(counts.unacknowledgedAlarms) || 0,
        execution: {
          completed: completedTasks,
          total: totalTasks,
          rate: Math.max(0, Math.min(100, Number(rates.taskCompletion) || 0)),
          active: activeTaskCount,
          pending: pendingTaskCount,
          abnormal: abnormalTasks,
        },
        primaryRobot,
        siteSummary: {
          online: `${onlineRobots} / ${totalRobots}`,
          alarms: unacknowledged.length || Number(counts.unacknowledgedAlarms) || 0,
          activeTasks: activeTaskCount,
          sites: Number(counts.sites) || 0,
          routes: Number(counts.routes) || 0,
        },
        alarmTrendData: weekly,
        alarmTrendTotal: weekly.reduce((sum, item) => sum + item.value, 0),
        alarmTrendDelta: delta,
        alarmTrendDeltaText: delta === 0 ? '较昨日持平' : `较昨日 ${delta > 0 ? '+' : ''}${delta}`,
      })
    } catch (err) {
      const loadError = err.message || '加载失败，请检查后端服务与登录状态'
      this.setData({ loadError })
      wx.showToast({ title: loadError, icon: 'none' })
    } finally {
      this.setData({ loading: false })
    }
  },

  async acknowledgeRisk(e) {
    const id = e.currentTarget.dataset.id
    if (!id || !this.data.canAck) return
    try {
      await api.acknowledgeAlarm(id)
      wx.showToast({ title: '告警已确认' })
      await this.load()
      getApp().refreshBadges()
    } catch (err) {
      wx.showToast({ title: err.message || '确认失败', icon: 'none' })
    }
  },

  goMap() {
    openPage('/pages/monitor/index')
  },

  go(e) {
    openPage(e.currentTarget.dataset.url)
  },
})
