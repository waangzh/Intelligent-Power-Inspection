const api = require('../../services/index')
const { NOTIFICATION_TYPE_LABELS } = require('../../utils/constants')
const { formatBusinessMessage } = require('../../utils/display-text')
const { formatDateTimeShort } = require('../../utils/date-time')
const { getUiPreferences } = require('../../utils/ui-preferences')
const { formatBadgeCount } = require('../../utils/badge-count')

const TYPE_OPTIONS = [
  { value: '', label: '全部类型' },
  { value: 'ALARM', label: '告警' },
  { value: 'TASK', label: '任务' },
  { value: 'WORKORDER', label: '工单' },
  { value: 'SYSTEM', label: '系统' },
]

const PAGE_SIZE = 20
const REDIRECT_URL = '/pages/notifications/index'

function mapNotificationItem(n) {
  return {
    ...n,
    typeLabel: NOTIFICATION_TYPE_LABELS[n.type] || n.type,
    time: formatDateTimeShort(n.createdAt),
    content: formatBusinessMessage(n.content),
  }
}

function isAuthExpiredError(err) {
  const msg = err?.message || ''
  return msg.includes('登录已过期') || err?.statusCode === 401
}

Page({
  data: {
    list: [],
    page: 0,
    total: 0,
    totalLabel: '0',
    hasMore: false,
    loading: false,
    loadingMore: false,
    typeFilter: '',
    typeLabel: '全部类型',
    typeOptions: TYPE_OPTIONS,
    unreadOnly: false,
    showDetail: false,
    detail: null,
  },

  async onShow() {
    const app = getApp()
    const ready = await app.ensureAuthReady(REDIRECT_URL)
    if (!ready) return
    const unreadOnly = getUiPreferences().notificationsUnreadOnly
    this.setData({ unreadOnly }, () => {
      this.load(true)
      app.refreshBadges()
    })
  },

  buildQuery(page) {
    const query = { page, size: PAGE_SIZE }
    if (this.data.typeFilter) query.type = this.data.typeFilter
    if (this.data.unreadOnly) query.read = 'false'
    return query
  },

  handleAuthFailure(err) {
    if (!isAuthExpiredError(err)) return false
    getApp().clearUser({ redirect: false })
    getApp().redirectToLogin(REDIRECT_URL)
    return true
  },

  async load(reset = true) {
    if (this.data.loading) return
    this.setData({ loading: true })
    try {
      const page = reset ? 0 : this.data.page
      const res = await api.listNotifications(this.buildQuery(page))
      const items = (Array.isArray(res?.items) ? res.items : []).map(mapNotificationItem)
      const total = typeof res?.total === 'number' ? res.total : items.length
      this.setData({
        list: reset ? items : this.data.list.concat(items),
        page,
        total,
        totalLabel: formatBadgeCount(total),
        hasMore: !!res?.hasMore,
        loading: false,
        loadingMore: false,
      })
    } catch (e) {
      this.setData({ loading: false, loadingMore: false })
      if (this.handleAuthFailure(e)) return
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  async loadMore() {
    if (!this.data.hasMore || this.data.loading || this.data.loadingMore) return
    this.setData({ loadingMore: true })
    try {
      const nextPage = this.data.page + 1
      const res = await api.listNotifications(this.buildQuery(nextPage))
      const items = (Array.isArray(res?.items) ? res.items : []).map(mapNotificationItem)
      this.setData({
        list: this.data.list.concat(items),
        page: nextPage,
        hasMore: !!res?.hasMore,
        loadingMore: false,
      })
    } catch (e) {
      this.setData({ loadingMore: false })
      if (this.handleAuthFailure(e)) return
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  onReachBottom() {
    this.loadMore()
  },

  onTypeChange(e) {
    const opt = TYPE_OPTIONS[e.detail.value]
    this.setData({ typeFilter: opt.value, typeLabel: opt.label }, () => this.load(true))
  },

  toggleUnread() {
    this.setData({ unreadOnly: !this.data.unreadOnly }, () => this.load(true))
  },

  stop() {},

  async markRead(e) {
    const id = e.currentTarget.dataset.id
    try {
      await api.markNotificationRead(id)
      this.load(true)
      getApp().refreshBadges()
    } catch (err) {
      if (this.handleAuthFailure(err)) return
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  remove(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '删除消息',
      content: '确认删除该消息？',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await api.removeNotification(id)
          wx.showToast({ title: '已删除' })
          this.load(true)
          getApp().refreshBadges()
        } catch (err) {
          if (this.handleAuthFailure(err)) return
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      },
    })
  },

  async markAllRead() {
    try {
      await api.markAllNotificationsRead(getApp().globalData.user.id)
      wx.showToast({ title: '已全部标为已读' })
      this.load(true)
      getApp().refreshBadges()
    } catch (err) {
      if (this.handleAuthFailure(err)) return
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  async openItem(e) {
    const id = e.currentTarget.dataset.id
    let item = this.data.list.find((n) => n.id === id)
    if (!item) return
    if (!item.read) {
      try {
        await api.markNotificationRead(item.id)
        item = { ...item, read: true }
        const list = this.data.list.map((n) => (n.id === item.id ? item : n))
        this.setData({ list })
        getApp().refreshBadges()
      } catch (err) {
        if (this.handleAuthFailure(err)) return
        wx.showToast({ title: err.message || '标记已读失败', icon: 'none' })
      }
    }
    this.setData({
      showDetail: true,
      detail: item,
    })
  },

  closeDetail() {
    this.setData({ showDetail: false, detail: null })
  },
})
