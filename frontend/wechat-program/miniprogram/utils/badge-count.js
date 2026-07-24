/** 徽标/列表计数展示：避免超大数字撑破 UI */
function formatBadgeCount(count, max = 9999) {
  const n = Math.max(0, Number(count) || 0)
  if (n <= 0) return '0'
  if (n > max) return `${max}+`
  return String(n)
}

module.exports = { formatBadgeCount }
