const { TASK_STATUS_LABELS } = require('../../utils/constants')
const { BRIDGE_STATUS_LABELS } = require('../../utils/task-bridge')

const DISPLAY_LABELS = {
  CREATED: '待执行',
  DISPATCHED: '执行中',
  RUNNING: '执行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  STARTING: '执行中',
  WAITING_LOCAL_CONFIRM: '待现场确认',
  START_FAILED: '执行异常',
  FAILED: '执行异常',
  ESTOPPED: '执行异常',
  DISCONNECTED: '执行异常',
}

const TYPE_MAP = {
  CREATED: 'info', DISPATCHED: 'primary', RUNNING: 'primary', PAUSED: 'warning',
  MANUAL_TAKEOVER: 'warning', COMPLETED: 'success', CANCELLED: 'info',
  STARTING: 'primary', WAITING_LOCAL_CONFIRM: 'warning', START_FAILED: 'danger',
  FAILED: 'danger', ESTOPPED: 'danger', DISCONNECTED: 'danger', RECOVERING: 'primary',
  PAUSING: 'warning', RESUMING: 'primary', CANCELLING: 'info', ESTOPPING: 'danger',
  TAKEOVER_PENDING: 'warning',
}

Component({
  properties: { status: String },
  data: { label: '', type: 'info' },
  observers: {
    status(s) {
      const label = DISPLAY_LABELS[s] || TASK_STATUS_LABELS[s] || BRIDGE_STATUS_LABELS[s] || s
      this.setData({ label, type: TYPE_MAP[s] || 'info' })
    },
  },
})
