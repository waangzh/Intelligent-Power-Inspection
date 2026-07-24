/**
 * 静态检查：小程序 ROS 2D 建图（ros-slam-map）页面接线
 */
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')
const mini = path.join(root, 'frontend/wechat-program/miniprogram')

function read(rel) {
  return fs.readFileSync(path.join(mini, rel), 'utf8')
}

function report(label, ok, detail = '') {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`)
  return ok
}

let failed = 0
const bump = (ok) => { if (!ok) failed += 1 }

const rosPages = [
  { name: '监控页', json: 'pages/monitor/index.json', wxml: 'pages/monitor/index.wxml', js: 'pages/monitor/index.js' },
  { name: '任务详情', json: 'pages/tasks/detail/index.json', wxml: 'pages/tasks/detail/index.wxml', js: 'pages/tasks/detail/index.js' },
  { name: '任务调度', json: 'pages/tasks/index.json', wxml: 'pages/tasks/index.wxml', js: 'pages/tasks/index.js' },
]

rosPages.forEach(({ name, json, wxml, js }) => {
  const jsonText = read(json)
  const wxmlText = read(wxml)
  const jsText = read(js)
  bump(report(`${name} 注册 ros-slam-map`, jsonText.includes('ros-slam-map')))
  bump(report(`${name} 不使用 map-view`, !jsonText.includes('map-view') && !wxmlText.includes('<map-view')))
  bump(report(`${name} wxml 使用 ros-slam-map`, wxmlText.includes('<ros-slam-map')))
  bump(report(`${name} 传递 route`, wxmlText.includes('route="{{')))
  bump(report(`${name} 传递 robot-position`, wxmlText.includes('robot-position="{{')))
  bump(report(`${name} 引用 ros-map-display`, jsText.includes('ros-map-display')))
  bump(report(`${name} 对接 telemetry 位姿`, jsText.includes('getRobotTelemetry')))
  bump(report(`${name} 无 GPS track 接口`, !jsText.includes('fetchRobotGpsData')))
})

const componentJs = read('components/ros-slam-map/index.js')
bump(report('组件绘制规划路线', componentJs.includes('#2563eb')))
bump(report('组件绘制实际轨迹', componentJs.includes('#16a34a')))
bump(report('组件支持 trackPoints', componentJs.includes('trackPoints')))
bump(report('组件使用 orderedTargets', componentJs.includes('orderedTargets')))
bump(report('组件使用 resolvedRoute 绘制', componentJs.includes('_resolvedRoute')))
bump(report('组件支持滚轮缩放', read('components/ros-slam-map/index.wxml').includes('catchwheel="onWheel"')))

const routeLoader = read('utils/route-map-loader.js')
bump(report('完整运行路线不会被草稿覆盖', routeLoader.includes('if (resolveRouteMapId(resolved) && executorDoc(resolved)) return resolved')))
bump(report('路线缺失字段优先从已发布修订补全', routeLoader.indexOf("status === 'PUBLISHED'") < routeLoader.indexOf('getDraft')))
bump(report('地图 meta 合并 executorJson.map', routeLoader.includes('mergeMapMetaWithExecutorDoc')))

bump(report('ros-map-display.js 存在', fs.existsSync(path.join(mini, 'utils/ros-map-display.js'))))

console.log(failed === 0 ? '\n静态检查全部通过' : `\n静态检查 ${failed} 项失败`)
process.exit(failed > 0 ? 1 : 0)
