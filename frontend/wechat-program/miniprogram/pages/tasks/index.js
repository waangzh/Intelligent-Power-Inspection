const api = require('../../services/index')
const { hasPermission } = require('../../utils/permission')
const {
  canLaunchTask,
  launchButtonLabel,
  readyRevisionLabel,
  resolveTaskStatus,
} = require('../../utils/task-bridge')
const {
  buildStartModeOptions,
  formatStartBlockMessage,
  showTaskError,
} = require('../../utils/task-start')
const { syncTabBar, refreshTabBarBadges } = require('../../utils/tab-page')
const { formatTimeShort } = require('../../utils/date-time')

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'running', label: '执行中' },
  { key: 'pending', label: '待执行' },
  { key: 'abnormal', label: '异常' },
  { key: 'completed', label: '已完成' },
  { key: 'cancelled', label: '已取消' },
]

const RUNNING_STATUSES = new Set([
  'DISPATCHED', 'STARTING', 'WAITING_LOCAL_CONFIRM', 'RUNNING', 'PAUSING',
  'PAUSED', 'RESUMING', 'MANUAL_TAKEOVER', 'TAKEOVER_PENDING', 'RECOVERING',
])
const ABNORMAL_STATUSES = new Set(['START_FAILED', 'FAILED', 'ESTOPPED', 'DISCONNECTED'])

function clampProgress(value) {
  return Math.max(0, Math.min(100, Number(value) || 0))
}

function resolveTaskGroup(status) {
  if (RUNNING_STATUSES.has(status)) return 'running'
  if (ABNORMAL_STATUSES.has(status)) return 'abnormal'
  if (status === 'COMPLETED') return 'completed'
  if (status === 'CANCELLED' || status === 'CANCELLING') return 'cancelled'
  return 'pending'
}

function resolveDisplayName(task, route) {
  const rawName = String(task.name || '').trim()
  if (rawName && !/^(test|测试)([-_\s]*\d*)?$/i.test(rawName)) return rawName
  if (route?.siteName && route?.name) return `${route.siteName}-${route.name}`
  return route?.name || '未命名巡检任务'
}

function resolveCheckpoint(task, route) {
  const checkpoints = Array.isArray(route?.checkpoints) ? route.checkpoints : []
  const currentTargetId = task.execution?.currentTargetId
  if (currentTargetId) {
    const index = checkpoints.findIndex((item) => item.id === currentTargetId)
    if (index >= 0) return { checkpoint: checkpoints[index], completed: index + 1 }
  }
  const seq = Number(task.currentCheckpointSeq)
  if (seq > 0) {
    const checkpoint = checkpoints.find((item) => Number(item.seq) === seq)
    return { checkpoint, completed: Math.min(seq, checkpoints.length || seq) }
  }
  return { checkpoint: null, completed: 0 }
}

function resolveTaskTime(task, group) {
  if (group === 'completed') {
    return { label: '完成时间', value: formatTimeShort(task.completedAt || task.updatedAt) }
  }
  if (group === 'running') {
    return { label: '开始时间', value: formatTimeShort(task.execution?.startedAt || task.startedAt) }
  }
  if (group === 'abnormal') {
    return { label: '异常时间', value: formatTimeShort(task.execution?.updatedAt || task.updatedAt) }
  }
  return { label: '创建时间', value: formatTimeShort(task.createdAt) }
}

function taskStartTimestamp(task) {
  const value = task.execution?.startedAt || task.startedAt || task.createdAt || task.updatedAt
  const timestamp = Date.parse(value || '')
  return Number.isFinite(timestamp) ? timestamp : 0
}

function formatDefaultTaskName() {
  return `巡检任务 ${new Date().toLocaleDateString('zh-CN')}`
}

function decorateTask(task, execution, route, robot) {
  const displayStatus = resolveTaskStatus(task, execution)
  const group = resolveTaskGroup(displayStatus)
  const progress = clampProgress(execution?.progress ?? task.progress)
  const checkpoints = Array.isArray(route?.checkpoints) ? route.checkpoints : []
  const checkpointState = resolveCheckpoint({ ...task, execution }, route)
  const completedPoints = displayStatus === 'COMPLETED'
    ? checkpoints.length
    : checkpointState.completed || Math.floor((checkpoints.length * progress) / 100)
  const taskTime = resolveTaskTime({ ...task, execution }, group)
  const row = {
    ...task,
    execution,
    displayStatus,
    status: displayStatus,
    group,
    tone: group,
    displayName: resolveDisplayName(task, route),
    routeName: route?.name || '-',
    robotName: robot?.name || '-',
    progress,
    progressLabel: checkpoints.length
      ? `${Math.min(completedPoints, checkpoints.length)} / ${checkpoints.length} 巡检点`
      : `${progress}%`,
    currentLocation: checkpointState.checkpoint?.name || route?.name || '-',
    locationLabel: {
      running: '当前位置',
      abnormal: '中断位置',
      completed: '完成区域',
      pending: '巡检区域',
      cancelled: '巡检区域',
    }[group],
    iconText: { running: '执', abnormal: '异', completed: '完', pending: '巡', cancelled: '取' }[group],
    detailLabel: group === 'completed' ? '查看报告' : '查看详情',
    timeLabel: taskTime.label,
    timeValue: taskTime.value,
    showLaunch: canLaunchTask(task, execution),
    launchLabel: launchButtonLabel(task, execution),
  }
  return row
}

function filterTasks(tasks, filterKey) {
  if (filterKey === 'all') return tasks
  return tasks.filter((task) => task.group === filterKey)
}

Page({
  data: {
    tasks: [],
    filteredTasks: [],
    filters: FILTERS,
    activeFilter: 'all',
    emptyText: '暂无巡检任务',
    routes: [],
    robots: [],
    robotOptions: [],
    showCreate: false,
    form: { name: '', routeIndex: 0, robotIndex: 0 },
    readyRevision: null,
    readyRevisionLabel: '',
    revisionLoading: false,
    revisionHint: '',
    createDisabled: false,
    canCreate: false,
    canLaunch: false,
    canStartRemote: false,
    canStartLocal: false,
  },

  onShow() {
    const app = getApp()
    if (!app.requireAuth('/pages/tasks/index')) return
    if (!app.requirePermission('task:view')) return
    if (typeof wx.hideHomeButton === 'function') wx.hideHomeButton()
    syncTabBar(this)
    refreshTabBarBadges(this)
    const perms = app.globalData.permissions
    this.setData({
      canCreate: hasPermission(perms, 'task:create'),
      canLaunch: hasPermission(perms, 'task:dispatch')
        || hasPermission(perms, 'task:start-remote')
        || hasPermission(perms, 'task:start-local'),
      canStartRemote: hasPermission(perms, 'task:start-remote'),
      canStartLocal: hasPermission(perms, 'task:start-local'),
    })
    this.load()
  },

  async load() {
    try {
      const [rawTasks, routes, robots, sites] = await Promise.all([
        api.getTasks(), api.getRoutes(), api.getRobots(), api.getSites(),
      ])
      const withExecutions = await api.enrichTasksWithExecutions(rawTasks)
      const routeLabels = routes.map((r) => {
        const site = sites.find((s) => s.id === r.siteId)
        return {
          ...r,
          siteName: site?.name || '',
          label: site ? `${site.name} / ${r.name}` : r.name,
        }
      })
      const robotOptions = robots.map((r) => ({ ...r, label: `${r.name} (${r.status})` }))
      const decoratedTasks = withExecutions
        .map((task) => decorateTask(
          task,
          task.execution,
          routeLabels.find((route) => route.id === task.routeId),
          robots.find((robot) => robot.id === task.robotId),
        ))
        .sort((a, b) => {
          const startTimeDiff = taskStartTimestamp(b) - taskStartTimestamp(a)
          if (startTimeDiff !== 0) return startTimeDiff
          return String(b.id || '').localeCompare(String(a.id || ''))
        })
      const filteredTasks = filterTasks(decoratedTasks, this.data.activeFilter)
      this.setData({
        tasks: decoratedTasks,
        filteredTasks,
        routes: routeLabels,
        robots,
        robotOptions,
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  onFilterTap(e) {
    const activeFilter = e.currentTarget.dataset.key || 'all'
    const filteredTasks = filterTasks(this.data.tasks, activeFilter)
    this.setData({
      activeFilter,
      filteredTasks,
      emptyText: activeFilter === 'all' ? '暂无巡检任务' : '当前筛选下暂无任务',
    })
  },

  toggleCreate() {
    const showCreate = !this.data.showCreate
    if (showCreate) {
      this.setData({
        showCreate: true,
        form: {
          name: formatDefaultTaskName(),
          routeIndex: 0,
          robotIndex: 0,
        },
        readyRevision: null,
        readyRevisionLabel: '',
        revisionHint: '',
        createDisabled: false,
      })
      this.loadReadyRevision()
      return
    }
    this.setData({ showCreate: false })
  },

  onNameInput(e) { this.setData({ 'form.name': e.detail.value }) },

  onRouteChange(e) {
    this.setData({ 'form.routeIndex': Number(e.detail.value) })
    this.loadReadyRevision()
  },

  onRobotChange(e) {
    this.setData({ 'form.robotIndex': Number(e.detail.value) })
    this.loadReadyRevision()
  },

  async loadReadyRevision() {
    const route = this.data.routes[this.data.form.routeIndex]
    const robot = this.data.robotOptions[this.data.form.robotIndex]
    if (!route || !robot) {
      this.setData({
        readyRevision: null,
        readyRevisionLabel: '',
        revisionHint: '',
        createDisabled: true,
      })
      return
    }
    this.setData({ revisionLoading: true })
    try {
      const ready = await api.findReadyRevision(route.id, robot.id)
      if (ready) {
        this.setData({
          readyRevision: ready,
          readyRevisionLabel: readyRevisionLabel(ready),
          revisionHint: '',
          createDisabled: false,
        })
        return
      }
      const revisions = await api.listRouteRevisions(route.id).catch(() => [])
      const hint = revisions.length
        ? '该路线没有已发布且待机器人就绪的版本，请先在 Web 发布路线并同步部署'
        : '未检测到路线修订，将按模拟任务创建（本地开发环境）'
      this.setData({
        readyRevision: null,
        readyRevisionLabel: '',
        revisionHint: hint,
        createDisabled: revisions.length > 0,
      })
    } catch (e) {
      this.setData({
        readyRevision: null,
        readyRevisionLabel: '',
        revisionHint: e.message || '可部署版本加载失败',
        createDisabled: true,
      })
    } finally {
      this.setData({ revisionLoading: false })
    }
  },

  async submitCreate() {
    const { name, routeIndex, robotIndex } = this.data.form
    const route = this.data.routes[routeIndex]
    const robot = this.data.robotOptions[robotIndex]
    if (!name.trim()) {
      wx.showToast({ title: '请输入任务名称', icon: 'none' })
      return
    }
    if (!route || !robot) {
      wx.showToast({ title: '请选择路线和机器人', icon: 'none' })
      return
    }
    if (this.data.createDisabled) {
      wx.showToast({ title: this.data.revisionHint || '当前无法创建任务', icon: 'none' })
      return
    }
    try {
      const task = await api.createTask(name.trim(), route.id, robot.id, {
        routeRevisionId: this.data.readyRevision?.id,
      })
      wx.showToast({
        title: task.executionId ? '任务已创建' : '任务已创建',
        icon: 'success',
      })
      this.setData({ showCreate: false })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '创建失败', icon: 'none' })
    }
  },

  goDetail(e) {
    wx.navigateTo({ url: `/pages/tasks/detail/index?id=${e.currentTarget.dataset.id}` })
  },

  async launch(e) {
    const id = e.currentTarget.dataset.id
    const task = this.data.tasks.find((item) => item.id === id)
    if (!task) return
    if (task.executionId || task.routeRevisionId) {
      this.openStartOptions(id, task)
      return
    }
    try {
      await api.launchTask(id, { task })
      wx.showToast({ title: '已下发', icon: 'success' })
      this.load()
    } catch (err) {
      showTaskError(err.message || '操作失败')
    }
  },

  async openStartOptions(taskId, task) {
    wx.showLoading({ title: '校验启动条件…', mask: true })
    let eligibility = null
    try {
      eligibility = await api.getTaskStartEligibility(taskId)
    } catch (err) {
      wx.hideLoading()
      showTaskError(err.message || '启动条件校验失败', '无法启动')
      return
    }
    wx.hideLoading()

    const options = buildStartModeOptions(eligibility, {
      canStartRemote: this.data.canStartRemote,
      canStartLocal: this.data.canStartLocal,
    })
    const eligibleOptions = options.filter((item) => item.eligible)
    if (!eligibleOptions.length) {
      wx.showModal({
        title: '暂时无法启动',
        content: formatStartBlockMessage(eligibility, options),
        showCancel: false,
      })
      return
    }

    const itemList = eligibleOptions.map((item) => item.label)
    const modes = eligibleOptions.map((item) => item.mode)
    wx.showActionSheet({
      itemList,
      success: async (res) => {
        const startMode = modes[res.tapIndex]
        if (!startMode) return
        if (startMode === 'REMOTE_IMMEDIATE') {
          wx.showModal({
            title: '确认远程立即启动',
            content: '机器人校验通过后将立即开始移动，请确认现场安全。',
            success: async (modal) => {
              if (!modal.confirm) return
              await this.startTask(taskId, startMode, task, eligibility)
            },
          })
          return
        }
        await this.startTask(taskId, startMode, task, eligibility)
      },
    })
  },

  async startTask(taskId, startMode, task, eligibility) {
    try {
      wx.showLoading({ title: '启动中…', mask: true })
      await api.launchTask(taskId, { startMode, task, eligibility })
      wx.hideLoading()
      wx.showToast({
        title: startMode === 'LOCAL_CONFIRM' ? '已下发，等待本地确认' : '启动命令已受理',
        icon: 'success',
      })
      this.load()
    } catch (err) {
      wx.hideLoading()
      showTaskError(err.message || '启动失败', '启动失败')
    }
  },

})
