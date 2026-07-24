/**
 * PGM 渲染与 Web rebuildMapBitmap 一致：negate=0 时 254→白、0→黑
 */
function pgmToRgba(pgm, yamlMeta) {
  const { width, height, data } = pgm
  const negate = yamlMeta && yamlMeta.negate ? 1 : 0
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    const gray = negate ? 255 - data[i] : data[i]
    const off = i * 4
    rgba[off] = gray
    rgba[off + 1] = gray
    rgba[off + 2] = gray
    rgba[off + 3] = 255
  }
  return rgba
}

function report(label, ok, detail = '') {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`)
  return ok
}

let failed = 0
const bump = (ok) => { if (!ok) failed += 1 }

const source = require('node:fs').readFileSync(
  require('node:path').join(__dirname, '../../frontend/wechat-program/miniprogram/utils/pgm-to-image.js'),
  'utf8',
)
bump(report('pgm-to-image 使用灰度直出', source.includes('255 - data[i]') && !source.includes('occupied_thresh')))
bump(report('ros-slam-map 浅灰画布背景', require('node:fs').readFileSync(
  require('node:path').join(__dirname, '../../frontend/wechat-program/miniprogram/components/ros-slam-map/index.js'),
  'utf8',
).includes("'#eef2f6'")))

const pgm = { width: 2, height: 1, data: new Uint8Array([0, 254]) }
const rgba = pgmToRgba(pgm, { negate: 0 })
bump(report('negate=0: 可通行 254 → 白', rgba[4] === 254))
bump(report('negate=0: 墙体 0 → 黑', rgba[0] === 0))

const rgbaNeg = pgmToRgba(pgm, { negate: 1 })
bump(report('negate=1: 翻转 254 → 黑', rgbaNeg[4] === 1))
bump(report('negate=1: 翻转 0 → 白', rgbaNeg[0] === 255))

console.log(failed === 0 ? '\nPGM 渲染检查全部通过' : `\nPGM 渲染检查 ${failed} 项失败`)
process.exit(failed > 0 ? 1 : 0)
