const api = require('../../services/index')
const { resolveRobotPresence } = require('../../utils/robot-status')
const { syncTabBar, refreshTabBarBadges } = require('../../utils/tab-page')
const {
  resolveRobotMapDisplay,
  bridgeReachable,
  normalizeTelemetry,
  resolveDisplayRoute,
  appendPoseTrack,
} = require('../../utils/ros-map-display')
const { getUiPreferences, saveUiPreferences } = require('../../utils/ui-preferences')

const POLL_MS = 5000

Page({
  data: {
    robots: [],
    selectedId: '',
    selected: null,
    displayRoute: null,
    siteId: '',
    robotPos: null,
    poseTrack: [],
    showTrack: true,
    bridgeOnline: false,
    poseLabel: '',
    patrolLabel: '无设备',
    loadError: '',
  },

  onShow() {
    if (!getApp().requireAuth('/pages/monitor/index')) return
    if (typeof wx.hideHomeButton === 'function') wx.hideHomeButton()
    syncTabBar(this)
    refreshTabBarBadges(this)
    this.setData({ showTrack: getUiPreferences().showGpsTrack })
    this.load()
    this._startPoll()
  },

  onHide() {
    this._stopPoll()
  },

  onUnload() {
    this._stopPoll()
  },

  _startPoll() {
    this._stopPoll()
    this._pollTimer = setInterval(() => {
      this.load({ silent: true })
    }, POLL_MS)
  },

  _stopPoll() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  },

  _resetPoseTrack(robotId) {
    this._poseTrackRobotId = robotId
    this._poseTrack = []
  },

  _mergePoseTrack(robotId, mapDisplay) {
    if (this._poseTrackRobotId !== robotId) {
      this._resetPoseTrack(robotId)
    }
    if (mapDisplay?.live && mapDisplay.pose) {
      this._poseTrack = appendPoseTrack(this._poseTrack, mapDisplay.pose)
    }
    return this._poseTrack
  },

  async load(options = {}) {
    const silent = options.silent === true
    if (!silent) this.setData({ loadError: '' })
    try {
      const [robotsRaw, heartbeatItems, tasks, routes] = await Promise.all([
        api.getRobots(),
        api.getRobotHeartbeatStatus(),
        api.getTasks(),
        api.getRoutes(),
      ])
      const heartbeatById = {}
      ;(heartbeatItems || []).forEach((item) => {
        if (item?.robotId) heartbeatById[item.robotId] = item
      })
      const list = (robotsRaw || []).map((robot) => {
        const presence = resolveRobotPresence(robot, heartbeatById[robot.id])
        return {
          ...robot,
          ...presence,
          currentTaskName: robot.currentTaskId
            ? (tasks.find((t) => t.id === robot.currentTaskId)?.name || '-')
            : '-',
        }
      })
      const selected = list.find((r) => r.id === this.data.selectedId) || list[0] || null
      if (!selected) {
        this.setData({ robots: [], selected: null, selectedId: '', loadError: '暂无机器人数据' })
        return
      }

      const displayRoute = resolveDisplayRoute(selected, tasks, routes)
      const robotPayload = await api.getRobotTelemetry(selected.id).catch(() => null)
      const tel = normalizeTelemetry(robotPayload)
      const bridgeOnline = bridgeReachable(robotPayload)
      const mapDisplay = resolveRobotMapDisplay(selected, robotPayload)
      const poseTrack = this._mergePoseTrack(selected.id, mapDisplay)

      this.setData({
        robots: list,
        selectedId: selected.id,
        selected: { ...selected, telemetry: tel || null },
        displayRoute,
        siteId: selected.siteId || displayRoute?.siteId || '',
        robotPos: mapDisplay.position,
        poseTrack: this.data.showTrack ? poseTrack : [],
        bridgeOnline,
        poseLabel: mapDisplay.poseLabel,
        patrolLabel: tel?.patrolState || tel?.patrol_state || (bridgeOnline ? '在线' : '离线'),
      })
    } catch (err) {
      if (!silent) {
        this.setData({ loadError: err.message || '加载失败，请检查后端与登录状态' })
      }
    }
  },

  selectRobot(e) {
    this._resetPoseTrack(e.currentTarget.dataset.id)
    this.setData({ selectedId: e.currentTarget.dataset.id })
    this.load()
  },

  toggleTrack() {
    const showTrack = !this.data.showTrack
    this.setData({
      showTrack,
      poseTrack: showTrack ? (this._poseTrack || []) : [],
    })
    saveUiPreferences({ showGpsTrack: showTrack })
  },

  recenterMap() {
    this.selectComponent('#rosSlamMap')?.recenter?.()
  },
})
