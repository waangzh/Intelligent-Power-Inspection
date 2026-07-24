const api = require('../../services/index')
const {
  hasPermission,
  canControlTask,
  canTakeoverTask,
  canShowTaskEstop,
  canShowTaskCancel,
} = require('../../utils/permission')
const {
  canLaunchTask,
  isActiveTask,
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
const {
  resolveRobotMapDisplay,
  bridgeReachable,
  appendPoseTrack,
} = require('../../utils/ros-map-display')
const { getUiPreferences, saveUiPreferences } = require('../../utils/ui-preferences')

const POLL_MS = 5000

function formatDefaultTaskName() {
  return `巡检任务 ${new Date().toLocaleDateString('zh-CN')}`
}

function decorateTask(task, execution, perms) {
  const displayStatus = resolveTaskStatus(task, execution)
  const row = {
    ...task,
    execution,
    displayStatus,
    status: displayStatus,
    progress: execution?.progress ?? task.progress,
    showLaunch: canLaunchTask(task, execution),
    launchLabel: launchButtonLabel(task),
    showEstop: canShowTaskEstop({ ...task, displayStatus, executionId: task.executionId }, perms),
    showCancel: canShowTaskCancel({ ...task, displayStatus, executionId: task.executionId }, perms),
  }
  return row
}

Page({
  data: {
    tasks: [],
    routes: [],
    robots: [],
    robotOptions: [],
    activeTask: null,
    activeRoute: null,
    activeRouteName: '',
    activeRobot: null,
    activeRobotName: '',
    siteId: '',
    robotPos: null,
    poseTrack: [],
    showTrack: true,
    bridgeOnline: false,
    poseLabel: '',
    showCreate: false,
    form: { name: '', routeIndex: 0, robotIndex: 0 },
    readyRevision: null,
    readyRevisionLabel: '',
    revisionLoading: false,
    revisionHint: '',
    createDisabled: false,
    canCreate: false,
    canLaunch: false,
    canDispatch: false,
    canStartRemote: false,
    canStartLocal: false,
    canControl: false,
    canTakeover: false,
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
      canDispatch: hasPermission(perms, 'task:dispatch'),
      canStartRemote: hasPermission(perms, 'task:start-remote'),
      canStartLocal: hasPermission(perms, 'task:start-local'),
      canControl: canControlTask(perms),
      canTakeover: canTakeoverTask(perms),
      showTrack: getUiPreferences().showGpsTrack,
    })
    this.load()
  },

  onHide() {
    this._stopPoll()
  },

  onUnload() {
    this._stopPoll()
  },

  _startPoll() {
    this._stopPoll()
    if (!this.data.activeTask) return
    this._pollTimer = setInterval(() => {
      this.refreshActiveMap()
    }, POLL_MS)
  },

  _stopPoll() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  },

  async refreshActiveMap() {
    const task = this.data.activeTask
    const robot = this.data.activeRobot
    const route = this.data.routes.find((r) => r.id === task?.routeId) || null
    if (!task?.robotId || !robot) return
    try {
      const robotPayload = await api.getRobotTelemetry(task.robotId).catch(() => null)
      const mapDisplay = resolveRobotMapDisplay(robot, robotPayload)
      const poseTrack = this._mergePoseTrack(task.id, mapDisplay)
      this.setData({
        robotPos: mapDisplay.position,
        poseTrack: this.data.showTrack ? poseTrack : [],
        bridgeOnline: bridgeReachable(robotPayload),
        poseLabel: mapDisplay.poseLabel,
        siteId: robot.siteId || route?.siteId || '',
      })
    } catch {
      // silent
    }
  },

  _resetPoseTrack(taskId) {
    this._poseTrackTaskId = taskId
    this._poseTrack = []
  },

  _mergePoseTrack(taskId, mapDisplay) {
    if (this._poseTrackTaskId !== taskId) {
      this._resetPoseTrack(taskId)
    }
    if (mapDisplay?.live && mapDisplay.pose) {
      this._poseTrack = appendPoseTrack(this._poseTrack, mapDisplay.pose)
    }
    return this._poseTrack
  },

  async _loadActiveMap(activeTask, routes, robots) {
    if (!activeTask) {
      return {
        activeRoute: null,
        activeRouteName: '',
        activeRobot: null,
        activeRobotName: '',
        siteId: '',
        robotPos: null,
        poseTrack: [],
        bridgeOnline: false,
        poseLabel: '',
      }
    }
    const activeRoute = routes.find((r) => r.id === activeTask.routeId) || null
    const robot = robots.find((r) => r.id === activeTask.robotId) || null
    let mapDisplay = { position: null, poseLabel: '等待 Bridge 上报 map 位姿' }
    let bridgeOnline = false
    if (robot?.id) {
      const robotPayload = await api.getRobotTelemetry(robot.id).catch(() => null)
      mapDisplay = resolveRobotMapDisplay(robot, robotPayload)
      bridgeOnline = bridgeReachable(robotPayload)
    }
    const poseTrack = this._mergePoseTrack(activeTask.id, mapDisplay)
    return {
      activeRoute,
      activeRouteName: activeRoute?.name || '-',
      activeRobot: robot,
      activeRobotName: robot?.name || '-',
      siteId: robot?.siteId || activeRoute?.siteId || '',
      robotPos: mapDisplay.position,
      poseTrack: this.data.showTrack ? poseTrack : [],
      bridgeOnline,
      poseLabel: mapDisplay.poseLabel,
    }
  },

  async load() {
    try {
      const perms = getApp().globalData.permissions
      const [rawTasks, routes, robots, sites] = await Promise.all([
        api.getTasks(), api.getRoutes(), api.getRobots(), api.getSites(),
      ])
      const withExecutions = await api.enrichTasksWithExecutions(rawTasks)
      const decoratedTasks = withExecutions.map((t) => decorateTask(t, t.execution, perms))
      const routeLabels = routes.map((r) => {
        const site = sites.find((s) => s.id === r.siteId)
        return { ...r, label: `${site ? site.name : ''} / ${r.name}` }
      })
      const robotOptions = robots.map((r) => ({ ...r, label: `${r.name} (${r.status})` }))
      const activeTask = decoratedTasks.find((t) => isActiveTask(t, t.execution)) || null
      const activeMap = await this._loadActiveMap(activeTask, routeLabels, robots)
      this.setData({
        tasks: decoratedTasks,
        routes: routeLabels,
        robots,
        robotOptions,
        activeTask,
        ...activeMap,
      })
      this._startPoll()
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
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

  recenterMap() {
    this.selectComponent('#activeRosMap')?.recenter?.()
  },

  toggleTrack() {
    const showTrack = !this.data.showTrack
    this.setData({
      showTrack,
      poseTrack: showTrack ? (this._poseTrack || []) : [],
    })
    saveUiPreferences({ showGpsTrack: showTrack })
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

  async pause(e) {
    try {
      await api.pauseTask(e.currentTarget.dataset.id)
      this.load()
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  async resume(e) {
    try {
      await api.resumeTask(e.currentTarget.dataset.id)
      this.load()
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  async takeover(e) {
    wx.showModal({
      title: '人工接管',
      content: '确认接管该任务？机器人将停止自动巡检。',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.takeoverTask(e.currentTarget.dataset.id)
          this.load()
        } catch (err) {
          wx.showToast({ title: err.message || '操作失败', icon: 'none' })
        }
      },
    })
  },

  async cancel(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '取消任务',
      content: '确认取消该巡检任务？（业务取消，不是设备急停）',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.cancelTask(id)
          wx.showToast({ title: '已取消', icon: 'none' })
          this.load()
        } catch (err) {
          wx.showToast({ title: err.message || '取消失败', icon: 'none' })
        }
      },
    })
  },

  async emergencyStop(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '远程急停',
      editable: true,
      placeholderText: '请输入急停原因（必填）',
      success: async (res) => {
        if (!res.confirm) return
        const reason = (res.content || '').trim()
        if (!reason) {
          wx.showToast({ title: '必须填写急停原因', icon: 'none' })
          return
        }
        try {
          await api.emergencyStopTask(id, reason)
          wx.showToast({ title: '急停已受理', icon: 'none' })
          this.load()
        } catch (err) {
          wx.showToast({ title: err.message || '急停失败', icon: 'none' })
        }
      },
    })
  },
})
