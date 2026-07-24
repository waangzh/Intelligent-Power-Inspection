const api = require('./services/index')
const apiConfig = require('./config/api')
const { countWorkOrderBadge } = require('./utils/work-order-badge')
const { hasPermission, canViewWorkOrders } = require('./utils/permission')
const {
  getDisplayBadges,
  dismissTabBadge,
  clearBadgeDismissState,
} = require('./utils/tab-badge')

App({
  globalData: {
    user: null,
    permissions: [],
    unreadNotifications: 0,
    unackAlarms: 0,
    pendingWorkOrders: 0,
    badgeDismissedAt: {},
    tabBarComponent: null,
  },

  onLaunch() {
    if (apiConfig.mockMode === 'openapi') {
      console.warn('[power-inspection] OpenAPI Mock 模式：请求', apiConfig.baseUrl)
    } else {
      console.info('[power-inspection] 真实后端模式：', apiConfig.baseUrl)
    }
    const { invalidateSessionIfApiBaseChanged } = require('./utils/request')
    if (invalidateSessionIfApiBaseChanged()) {
      console.warn('[power-inspection] API 地址已变更，已清除旧登录状态')
    }
    // 延迟恢复会话，避免 onLaunch 阶段 reLaunch 导致模拟器白屏/启动失败
    const restore = () => this.restoreSession()
    if (typeof wx.nextTick === 'function') wx.nextTick(restore)
    else setTimeout(restore, 100)
  },

  reloadVisiblePages() {
    getCurrentPages().forEach((page) => {
      if (page && typeof page.load === 'function') {
        Promise.resolve(page.load()).catch(() => {})
      }
    })
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.initTabBar === 'function') tabBar.initTabBar()
  },

  restoreSession() {
    const session = api.getSession()
    if (!session) return
    const { persistSessionUser } = require('./utils/session-user')
    persistSessionUser(session.user, session.permissions)
    const { ensureSessionFresh, hasUsableSession } = require('./utils/request')
    ensureSessionFresh()
      .then(() => {
        if (!api.getSession()?.token) {
          this.clearUser({ redirect: true })
          return null
        }
        if (!hasUsableSession()) {
          this.clearUser({ redirect: true })
          return null
        }
        return api.refreshMe()
      })
      .then((fresh) => {
        if (fresh === null) return
        if (fresh) {
          this.applySession(fresh, { reloadPages: false, relaunch: true })
        } else if (api.getSession() && hasUsableSession()) {
          this.refreshBadges()
          this.scheduleEnterMainApp()
        } else {
          this.clearUser({ redirect: true })
        }
      })
      .catch((err) => {
        console.warn('[power-inspection] restoreSession failed', err?.message || err)
        if (!api.getSession()) {
          this.clearUser({ redirect: false })
          return
        }
        // 启动时在登录页且网络失败，不 reLaunch，避免模拟器白屏
        const route = getCurrentPages().slice(-1)[0]?.route || ''
        if (route.includes('auth/login')) return
        this.refreshBadges()
        this.scheduleEnterMainApp()
      })
  },

  scheduleEnterMainApp(url) {
    const run = () => this.enterMainApp(url)
    if (this._enterMainScheduled) return
    this._enterMainScheduled = true
    const done = () => { this._enterMainScheduled = false }
    if (typeof wx.nextTick === 'function') {
      wx.nextTick(() => run().finally(done))
    } else {
      setTimeout(() => run().finally(done), 100)
    }
  },

  applySession(session, options = {}) {
    if (!session?.user || !Array.isArray(session.permissions) || !session.permissions.length) {
      this.clearUser()
      return
    }
    const prevRole = this.globalData.user?.role
    const { normalizeRole, persistSessionUser } = require('./utils/session-user')
    const user = persistSessionUser(session.user, session.permissions)
    this.globalData.user = user
    this.globalData.permissions = session.permissions
    if (!options.skipBadges) {
      this.refreshBadges()
    }
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.initTabBar === 'function') tabBar.initTabBar()
    this.refreshCurrentInlineTabBar()
    if (options.reloadPages === true) {
      this.reloadVisiblePages()
    }
    const roleChanged = prevRole && normalizeRole(prevRole) !== user.role
    if (options.relaunch || roleChanged) {
      this.relaunchToRoleHome(options.landingUrl)
    }
  },

  relaunchToRoleHome(url) {
    if (!this.globalData.user) return Promise.resolve()
    const { enterMainApp } = require('./config/tab-bar')
    const { getRoleLandingPath } = require('./utils/role-landing')
    const { resolveSession } = require('./utils/session-user')
    const { role, permissions } = resolveSession()
    return enterMainApp(
      url || getRoleLandingPath(role),
      permissions,
      role,
    )
  },

  enterMainApp(url) {
    if (!this.globalData.user) return Promise.resolve()
    const pages = getCurrentPages()
    const route = pages[pages.length - 1]?.route || ''
    if (!route.startsWith('pages/auth/login')) return Promise.resolve()
    const { enterMainApp } = require('./config/tab-bar')
    const { getRoleLandingPath } = require('./utils/role-landing')
    return enterMainApp(
      url || getRoleLandingPath(this.globalData.user.role),
      this.globalData.permissions,
      this.globalData.user.role,
    )
  },

  registerTabBar(component) {
    this.globalData.tabBarComponent = component
    this.syncAllTabBarBadges()
  },

  dismissTabBadge(key) {
    dismissTabBadge(this.globalData, key)
    this.syncAllTabBarBadges()
  },

  getTabBarBadgeCounts() {
    return getDisplayBadges(this.globalData)
  },

  refreshCurrentInlineTabBar() {
    try {
      const pages = getCurrentPages()
      const page = pages[pages.length - 1]
      page?.selectComponent?.('#inlineTabBar')?.refresh?.()
    } catch {
      // ignore
    }
  },

  refreshBadges() {
    if (this._refreshBadgesPromise) return this._refreshBadgesPromise
    this._refreshBadgesPromise = this._refreshBadgesImpl().finally(() => {
      this._refreshBadgesPromise = null
    })
    return this._refreshBadgesPromise
  },

  async _refreshBadgesImpl() {
    const user = this.globalData.user
    const session = api.getSession()
    if (!user || !session?.token) {
      this.clearTabBarBadges()
      return
    }
    const shouldLoadWorkOrders = canViewWorkOrders(user.role, this.globalData.permissions)
    const needAlarms = user.role !== 'DISPATCHER'
    try {
      const [unreadNotifications, unackAlarms, orders] = await Promise.all([
        api.countUnreadNotifications(),
        needAlarms ? api.countUnackAlarms() : Promise.resolve(0),
        shouldLoadWorkOrders ? api.getWorkOrders() : Promise.resolve([]),
      ])
      if (!this.globalData.user || !api.getSession()?.token) return
      this.globalData.unreadNotifications = unreadNotifications
      this.globalData.unackAlarms = unackAlarms
      this.globalData.pendingWorkOrders = countWorkOrderBadge(orders, user, this.globalData.permissions)
      this.syncAllTabBarBadges()
    } catch (e) {
      const msg = e?.message || ''
      if (msg.includes('登录已过期')) return
      console.warn('refreshBadges', e)
    }
  },

  syncAllTabBarBadges() {
    this.applyTabBarBadges()
    if (typeof wx.nextTick === 'function') {
      wx.nextTick(() => this.applyTabBarBadges())
    }
  },

  applyTabBarBadges() {
    const emptyBadges = { alarms: 0, workorders: 0, profile: 0 }
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.updateBadges === 'function') {
      tabBar.updateBadges(emptyBadges)
    } else if (tabBar && typeof tabBar.syncBadges === 'function') {
      tabBar.syncBadges()
    }
    try {
      wx.removeTabBarBadge({ index: 2 })
      wx.removeTabBarBadge({ index: 4 })
    } catch (e) {
      // ignore
    }
    this.refreshCurrentInlineTabBar()
  },

  clearTabBarBadges() {
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.updateBadges === 'function') {
      tabBar.updateBadges({ alarms: 0, workorders: 0, profile: 0 })
    }
    try {
      wx.removeTabBarBadge({ index: 2 })
      wx.removeTabBarBadge({ index: 4 })
    } catch (e) {
      // ignore
    }
  },

  setUser(user) {
    const session = api.getSession()
    if (!session || session.user?.id !== user?.id) {
      this.clearUser()
      return
    }
    this.globalData.user = user
    this.refreshBadges()
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.initTabBar === 'function') tabBar.initTabBar()
  },

  setSession(session) {
    this.applySession(session, { reloadPages: false })
  },

  handleSessionExpired() {
    this.clearUser({ redirect: true, forceRedirect: true })
  },

  redirectToLogin(redirectUrl) {
    const base = '/pages/auth/login/index'
    const url = redirectUrl
      ? `${base}?redirect=${encodeURIComponent(redirectUrl)}`
      : base
    wx.redirectTo({ url })
  },

  async ensureAuthReady(redirectUrl) {
    this.syncSessionFromStorage()
    const session = api.getSession()
    if (!session?.token || !this.globalData.user) {
      this.clearUser({ redirect: false })
      this.redirectToLogin(redirectUrl)
      return false
    }
    const { ensureSessionFresh, hasUsableSession } = require('./utils/request')
    await ensureSessionFresh()
    const current = api.getSession()
    if (!current?.token || !hasUsableSession()) {
      this.clearUser({ redirect: false })
      this.redirectToLogin(redirectUrl)
      return false
    }
    return true
  },

  clearUser(options = {}) {
    const wasLoggedIn = !!this.globalData.user
    if (wasLoggedIn || options.clearStorage) {
      const { clearStoredAuth } = require('./utils/request')
      clearStoredAuth()
    }
    this.globalData.user = null
    this.globalData.permissions = []
    this.globalData.unreadNotifications = 0
    this.globalData.unackAlarms = 0
    this.globalData.pendingWorkOrders = 0
    clearBadgeDismissState(this.globalData)
    this.clearTabBarBadges()
    const tabBar = this.globalData.tabBarComponent
    if (tabBar && typeof tabBar.initTabBar === 'function') tabBar.initTabBar()
    if (options.redirect !== false && (wasLoggedIn || options.forceRedirect)) {
      const pages = getCurrentPages()
      const route = pages[pages.length - 1]?.route || ''
      if (route && !route.startsWith('pages/auth/')) {
        this.redirectToLogin(options.redirectUrl)
      }
    }
  },

  syncSessionFromStorage() {
    const session = api.getSession()
    if (!session) return false
    const { persistSessionUser } = require('./utils/session-user')
    persistSessionUser(session.user, session.permissions)
    return true
  },

  requireAuth(redirectUrl) {
    this.syncSessionFromStorage()
    const session = api.getSession()
    if (!session?.token || !this.globalData.user) {
      this.clearUser({ redirect: false })
      this.redirectToLogin(redirectUrl)
      return false
    }
    return true
  },

  requirePermission(permission, roles) {
    this.syncSessionFromStorage()
    const { hasPermission, canAccessByRole } = require('./utils/permission.js')
    const user = this.globalData.user
    const role = user && user.role
    const permissions = this.globalData.permissions
    if (roles && roles.length && !canAccessByRole(role, roles)) {
      wx.redirectTo({ url: '/pages/forbidden/index' })
      return false
    }
    if (permission && !hasPermission(permissions, permission)) {
      wx.redirectTo({ url: '/pages/forbidden/index' })
      return false
    }
    return true
  },
})
