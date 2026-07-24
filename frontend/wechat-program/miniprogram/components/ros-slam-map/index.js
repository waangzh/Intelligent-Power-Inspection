const { mapToPixel } = require('../../utils/ros-map')
const { loadMapMetaForRoute } = require('../../utils/route-map-loader')
const { executorDoc, rosCoordFromPosition } = require('../../utils/ros-map-snapshot')
const { orderedTargets } = require('../../utils/ros-route')

function touchDistance(a, b) {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

function touchCenter(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function drawArrow(ctx, x, y, yaw, color, scale) {
  const len = 22
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-yaw)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 2 / scale
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(len / scale, 0)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(len / scale, 0)
  ctx.lineTo((len - 6) / scale, -4 / scale)
  ctx.lineTo((len - 6) / scale, 4 / scale)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawRobotIcon(ctx, x, y, yaw, scale, options) {
  const opts = options || {}
  const stale = opts.stale === true
  const w = 14 / scale
  const h = 10 / scale
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(-yaw)
  if (stale) ctx.globalAlpha = 0.82
  ctx.fillStyle = stale ? '#64748b' : '#1a5fb4'
  ctx.strokeStyle = stale ? '#e2e8f0' : '#ffffff'
  ctx.lineWidth = 2 / scale
  ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.strokeRect(-w / 2, -h / 2, w, h)
  ctx.fillStyle = stale ? '#94a3b8' : '#ffd700'
  ctx.beginPath()
  ctx.moveTo(w / 2, 0)
  ctx.lineTo(w / 2 + 6 / scale, -3 / scale)
  ctx.lineTo(w / 2 + 6 / scale, 3 / scale)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  if (stale) {
    const fontSize = Math.max(9, 10 / scale)
    ctx.save()
    ctx.font = `600 ${fontSize}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'
    const padX = 5 / scale
    const padY = 3 / scale
    const label = '最后已知'
    const metrics = ctx.measureText(label)
    const bw = metrics.width + padX * 2
    const bh = fontSize + padY * 2
    const bx = x - bw / 2
    const by = y - 12 / scale - bh
    ctx.fillRect(bx, by, bw, bh)
    ctx.fillStyle = '#f8fafc'
    ctx.fillText(label, x, y - 12 / scale - padY)
    ctx.restore()
  }
}

Component({
  properties: {
    route: { type: Object, value: null },
    siteId: { type: String, value: '' },
    robotPosition: { type: Object, value: null },
    trackPoints: { type: Array, value: [] },
    showTrack: { type: Boolean, value: true },
    height: { type: Number, value: 720 },
  },

  data: {
    mapReady: false,
    mapLoading: false,
  },

  observers: {
    'route, siteId'() {
      if (!this._initialized) return
      this.reloadMap()
    },
    robotPosition() {
      if (!this._initialized) return
      this.draw()
    },
    'trackPoints, showTrack'() {
      if (!this._initialized) return
      this.draw()
    },
  },

  lifetimes: {
    attached() {
      this._mapMeta = null
      this._mapImage = null
      this._resolvedRoute = null
      this._view = { scale: 1, offsetX: 0, offsetY: 0 }
      this._canvas = null
      this._ctx = null
      this._canvasW = 0
      this._canvasH = 0
      this._initialized = false
      this._reloadToken = 0
      this._drawScheduled = false
      this._pan = null
      this._pinch = null
    },
    ready() {
      this.initCanvas().then((ok) => {
        this._initialized = ok
        if (ok) this.reloadMap()
      })
    },
    detached() {
      this._initialized = false
      this._mapImage = null
      this._resolvedRoute = null
      this._reloadToken += 1
    },
  },

  methods: {
    initCanvas(retry = 0) {
      return new Promise((resolve) => {
        const query = this.createSelectorQuery().in(this)
        query.select('.ros-canvas').fields({ node: true, size: true }).exec((res) => {
          const item = res && res[0]
          if (!item || !item.node) {
            if (retry < 4) {
              setTimeout(() => {
                this.initCanvas(retry + 1).then(resolve)
              }, 60 * (retry + 1))
              return
            }
            resolve(false)
            return
          }
          const canvas = item.node
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            resolve(false)
            return
          }
          const windowInfo = typeof wx.getWindowInfo === 'function'
            ? wx.getWindowInfo()
            : wx.getSystemInfoSync()
          const dpr = windowInfo.pixelRatio || 2
          const width = item.width || 300
          const height = item.height || 300
          canvas.width = Math.max(1, Math.floor(width * dpr))
          canvas.height = Math.max(1, Math.floor(height * dpr))
          ctx.scale(dpr, dpr)
          this._canvas = canvas
          this._ctx = ctx
          this._canvasW = width
          this._canvasH = height
          resolve(true)
        })
      })
    },

    fitToScreen() {
      const meta = this._mapMeta
      if (!meta || !meta.width || !meta.height) return
      const padding = 24
      const scaleX = (this._canvasW - padding * 2) / meta.width
      const scaleY = (this._canvasH - padding * 2) / meta.height
      this._view.scale = Math.min(scaleX, scaleY, 4)
      this._view.offsetX = (this._canvasW - meta.width * this._view.scale) / 2
      this._view.offsetY = (this._canvasH - meta.height * this._view.scale) / 2
    },

    _clampScale(scale) {
      return Math.min(20, Math.max(0.04, scale))
    },

    _localPointFromTouch(touch, rect) {
      const px = Number.isFinite(touch.x) ? touch.x : touch.clientX
      const py = Number.isFinite(touch.y) ? touch.y : touch.clientY
      if (!rect) return { x: px, y: py }
      return { x: px - rect.left, y: py - rect.top }
    },

    _mapRect(callback) {
      this.createSelectorQuery().in(this)
        .select('.ros-slam-map')
        .boundingClientRect()
        .exec((res) => callback(res && res[0]))
    },

    _zoomAtScreenPoint(sx, sy, factor) {
      const meta = this._mapMeta
      const view = this._view
      if (!meta || !meta.width || !meta.height) return
      const mapX = (sx - view.offsetX) / view.scale
      const mapY = (sy - view.offsetY) / view.scale
      const nextScale = this._clampScale(view.scale * factor)
      view.scale = nextScale
      view.offsetX = sx - mapX * nextScale
      view.offsetY = sy - mapY * nextScale
      this.draw()
    },

    onWheel(e) {
      if (!this._mapMeta || !this.data.mapReady) return
      const detail = e.detail || {}
      const deltaY = Number(detail.deltaY) || 0
      if (!deltaY) return
      const factor = deltaY < 0 ? 1.15 : 0.87
      this._mapRect((rect) => {
        if (!rect) return
        const pageX = Number.isFinite(detail.x) ? detail.x : rect.left + rect.width / 2
        const pageY = Number.isFinite(detail.y) ? detail.y : rect.top + rect.height / 2
        this._zoomAtScreenPoint(pageX - rect.left, pageY - rect.top, factor)
      })
    },

    onTouchStart(e) {
      if (!this._mapMeta || !this.data.mapReady) return
      const touches = e.touches || []
      if (touches.length === 2) {
        this._pan = null
        this._mapRect((rect) => {
          const a = this._localPointFromTouch(touches[0], rect)
          const b = this._localPointFromTouch(touches[1], rect)
          const center = touchCenter(a, b)
          this._pinch = {
            dist: touchDistance(a, b),
            scale: this._view.scale,
            center,
            offsetX: this._view.offsetX,
            offsetY: this._view.offsetY,
          }
        })
        return
      }
      if (touches.length === 1) {
        this._pinch = null
        this._mapRect((rect) => {
          const p = this._localPointFromTouch(touches[0], rect)
          this._pan = {
            startX: p.x,
            startY: p.y,
            ox: this._view.offsetX,
            oy: this._view.offsetY,
          }
        })
      }
    },

    onTouchMove(e) {
      if (!this._mapMeta || !this.data.mapReady) return
      const touches = e.touches || []
      if (this._pinch && touches.length === 2) {
        this._mapRect((rect) => {
          if (!rect || !this._pinch) return
          const a = this._localPointFromTouch(touches[0], rect)
          const b = this._localPointFromTouch(touches[1], rect)
          const dist = touchDistance(a, b)
          if (!dist || !this._pinch.dist) return
          const center = touchCenter(a, b)
          const factor = dist / this._pinch.dist
          const nextScale = this._clampScale(this._pinch.scale * factor)
          const mapX = (this._pinch.center.x - this._pinch.offsetX) / this._pinch.scale
          const mapY = (this._pinch.center.y - this._pinch.offsetY) / this._pinch.scale
          this._view.scale = nextScale
          this._view.offsetX = center.x - mapX * nextScale
          this._view.offsetY = center.y - mapY * nextScale
          this.draw()
        })
        return
      }
      if (this._pan && touches.length === 1) {
        this._mapRect((rect) => {
          if (!rect || !this._pan) return
          const p = this._localPointFromTouch(touches[0], rect)
          this._view.offsetX = this._pan.ox + (p.x - this._pan.startX)
          this._view.offsetY = this._pan.oy + (p.y - this._pan.startY)
          this.draw()
        })
      }
    },

    onTouchEnd() {
      this._pan = null
      this._pinch = null
    },

    async reloadMap() {
      const route = this.properties.route
      const siteId = this.properties.siteId
      const token = ++this._reloadToken
      if (!route && !siteId) {
        this._mapMeta = null
        this._mapImage = null
        this._resolvedRoute = null
        this.setData({ mapReady: false, mapLoading: false })
        this.draw()
        return
      }
      if (!this._ctx) {
        const ok = await this.initCanvas()
        if (!ok) {
          this.setData({ mapReady: false, mapLoading: false })
          return
        }
        this._initialized = true
      }
      this.setData({ mapLoading: true, mapReady: false })
      try {
        const { meta, resolvedRoute } = await loadMapMetaForRoute(route, siteId)
        if (token !== this._reloadToken) return
        if (!meta) {
          this._mapMeta = null
          this._mapImage = null
          this._resolvedRoute = resolvedRoute
          this.setData({ mapReady: false, mapLoading: false })
          this.draw()
          return
        }
        const image = this._canvas ? this._canvas.createImage() : null
        if (!image) throw new Error('canvas 未就绪')
        await new Promise((resolve, reject) => {
          image.onload = resolve
          image.onerror = () => reject(new Error('地图图片加载失败'))
          image.src = meta.imagePath
        })
        if (token !== this._reloadToken) return
        this._mapMeta = meta
        this._mapImage = image
        this._resolvedRoute = resolvedRoute
        this.fitToScreen()
        this.setData({ mapReady: true, mapLoading: false })
        this.draw()
      } catch {
        if (token !== this._reloadToken) return
        this._mapMeta = null
        this._mapImage = null
        this._resolvedRoute = null
        this.setData({ mapReady: false, mapLoading: false })
        this.draw()
      }
    },

    draw() {
      if (!this._ctx) return
      if (this._drawScheduled) return
      this._drawScheduled = true
      const run = () => {
        this._drawScheduled = false
        this._drawFrame()
      }
      if (this._canvas && typeof this._canvas.requestAnimationFrame === 'function') {
        this._canvas.requestAnimationFrame(run)
      } else if (typeof wx.nextTick === 'function') {
        wx.nextTick(run)
      } else {
        setTimeout(run, 16)
      }
    },

    _drawFrame() {
      const ctx = this._ctx
      if (!ctx) return
      const meta = this._mapMeta
      const view = this._view
      ctx.clearRect(0, 0, this._canvasW, this._canvasH)
      ctx.fillStyle = '#eef2f6'
      ctx.fillRect(0, 0, this._canvasW, this._canvasH)

      ctx.save()
      ctx.translate(view.offsetX, view.offsetY)
      ctx.scale(view.scale, view.scale)

      if (this._mapImage && meta && meta.width && meta.height) {
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(this._mapImage, 0, 0, meta.width, meta.height)
      }

      const trackPoints = this.properties.showTrack ? (this.properties.trackPoints || []) : []
      if (trackPoints.length > 1 && meta) {
        ctx.strokeStyle = '#16a34a'
        ctx.lineWidth = 3 / view.scale
        ctx.setLineDash([])
        ctx.beginPath()
        trackPoints.forEach((point, index) => {
          const coord = rosCoordFromPosition(point)
          if (!coord) return
          const p = mapToPixel(coord.x, coord.y, meta)
          if (index === 0) ctx.moveTo(p.x, p.y)
          else ctx.lineTo(p.x, p.y)
        })
        ctx.stroke()
      }

      const doc = executorDoc(this._resolvedRoute || this.properties.route)
      if (doc && meta) {
        const startPose = doc.start_pose
        const start = startPose && startPose.pose
        const targets = orderedTargets(doc)

        if (targets.length && start) {
          ctx.strokeStyle = '#2563eb'
          ctx.lineWidth = 2 / view.scale
          ctx.setLineDash([6 / view.scale, 4 / view.scale])
          ctx.beginPath()
          const sp = mapToPixel(start.x, start.y, meta)
          ctx.moveTo(sp.x, sp.y)
          targets.forEach((t) => {
            const p = mapToPixel(t.pose.x, t.pose.y, meta)
            ctx.lineTo(p.x, p.y)
          })
          const routeDef = doc.routes && doc.routes[0]
          if (routeDef && routeDef.return_to_start) ctx.lineTo(sp.x, sp.y)
          ctx.stroke()
          ctx.setLineDash([])
        }

        if (start) {
          const p = mapToPixel(start.x, start.y, meta)
          ctx.fillStyle = '#0f766e'
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 2 / view.scale
          ctx.beginPath()
          ctx.arc(p.x, p.y, 7 / view.scale, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
          drawArrow(ctx, p.x, p.y, start.yaw || 0, '#0f766e', view.scale)
        }

        targets.forEach((target, index) => {
          const p = mapToPixel(target.pose.x, target.pose.y, meta)
          ctx.fillStyle = '#2563eb'
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 2 / view.scale
          ctx.beginPath()
          ctx.arc(p.x, p.y, 6 / view.scale, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
          drawArrow(ctx, p.x, p.y, target.pose.yaw || 0, '#2563eb', view.scale)
          ctx.fillStyle = '#fff'
          ctx.font = `bold ${10 / view.scale}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(String(index + 1), p.x, p.y)
        })
      }

      const robotPos = this.properties.robotPosition
      const robot = rosCoordFromPosition(robotPos)
      if (robot && meta && meta.width && meta.height) {
        const stale = robotPos && robotPos.live === false
        const p = mapToPixel(robot.x, robot.y, meta)
        if (!stale) {
          ctx.shadowColor = 'rgba(26, 95, 180, 0.45)'
          ctx.shadowBlur = 8 / view.scale
        }
        drawRobotIcon(ctx, p.x, p.y, robot.yaw, view.scale, { stale })
        ctx.shadowBlur = 0
      }

      ctx.restore()
    },

    recenter() {
      this.fitToScreen()
      this.draw()
    },
  },
})
