/** ROS map_server yaml（与 Web parseYaml 规则一致，含 origin 多行列表） */
function parseScalar(valueStr) {
  const value = valueStr.trim()
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1)
  }
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map((part) => Number(part.trim()))
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value)) return Number(value)
  if (value === 'true') return 1
  if (value === 'false') return 0
  return value
}

function parseMapYaml(text) {
  const config = {}
  const lines = String(text).split(/\r?\n/)
  let i = 0

  while (i < lines.length) {
    const rawLine = lines[i]
    const line = rawLine.split('#')[0].trim()
    i += 1
    if (!line) continue

    const match = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (!match) continue

    const key = match[1]
    const valueStr = match[2].trim()

    if (valueStr === '' || valueStr === '|' || valueStr === '>') {
      const listItems = []
      while (i < lines.length) {
        const nextLine = lines[i].split('#')[0]
        if (!nextLine.trim()) {
          i += 1
          continue
        }
        const itemMatch = nextLine.match(/^\s*-\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*$/)
        if (!itemMatch) break
        listItems.push(Number(itemMatch[1]))
        i += 1
      }
      if (listItems.length) config[key] = listItems
      continue
    }

    config[key] = parseScalar(valueStr)
  }

  const origin = Array.isArray(config.origin) && config.origin.length >= 3
    && config.origin.slice(0, 3).every(Number.isFinite)
    ? config.origin.slice(0, 3)
    : [0, 0, 0]

  const meta = {
    resolution: typeof config.resolution === 'number' && config.resolution > 0 ? config.resolution : 0.05,
    origin,
    negate: typeof config.negate === 'number' ? config.negate : 0,
    frame_id: 'map',
  }
  if (typeof config.image === 'string') meta.image = config.image
  if (typeof config.occupied_thresh === 'number') meta.occupied_thresh = config.occupied_thresh
  if (typeof config.free_thresh === 'number') meta.free_thresh = config.free_thresh
  return meta
}

module.exports = { parseMapYaml }
