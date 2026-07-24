/**
 * parse-map-yaml 与 Web parseYaml 对齐（origin 多行、negate: false）
 */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const yamlPath = path.join(__dirname, '../../frontend/wechat-program/miniprogram/utils/parse-map-yaml.js')
const code = fs.readFileSync(yamlPath, 'utf8')
const sandbox = { module: { exports: {} }, exports: {} }
vm.runInNewContext(code, sandbox)
const { parseMapYaml } = sandbox.module.exports

function report(label, ok, detail = '') {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`)
  return ok
}

let failed = 0
const bump = (ok) => { if (!ok) failed += 1 }

const multiLine = parseMapYaml(`
image: floor.pgm
resolution: 0.05
origin:
  - -2.89
  - -6.37
  - 0
negate: false
`)
bump(report('多行 origin', multiLine.origin[0] === -2.89 && multiLine.origin[1] === -6.37))

const inline = parseMapYaml('origin: [-2.89, -6.37, 0.0]\nresolution: 5e-2\nnegate: 0\n')
bump(report('科学计数 resolution', inline.resolution === 0.05))
bump(report('negate: false → 0', parseMapYaml('negate: false').negate === 0))

console.log(failed === 0 ? '\nYAML 解析检查全部通过' : `\nYAML 解析检查 ${failed} 项失败`)
process.exit(failed > 0 ? 1 : 0)
