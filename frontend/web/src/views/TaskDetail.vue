<template>
  <div v-if="task">
    <PageHeader :title="task.name" description="巡检任务详情" :breadcrumbs="breadcrumbs">
      <template #actions>
        <TaskStatusTag
          :status="taskStore.statusOf(task)"
          :manual-reconciliation-required="execution?.manualReconciliationRequired"
        />
        <el-button v-if="can('task:dispatch') && !task.executionId && task.status === 'CREATED'" type="primary" @click="taskStore.dispatch(task.id)">下发</el-button>
        <el-button v-if="canPause" :loading="controlBusy" :disabled="controlBusy" @click="sendControl('PAUSE')">暂停</el-button>
        <el-button v-if="canResume" type="primary" :loading="controlBusy" :disabled="controlBusy" @click="sendControl('RESUME')">恢复</el-button>
        <el-button v-if="canTakeover" type="warning" :loading="controlBusy" :disabled="controlBusy" @click="requestTakeover">人工接管</el-button>
        <el-button v-if="can('task:dispatch')" type="success" @click="openAgent">Agent 分析</el-button>
        <el-button
          v-if="canCancelTask"
          type="danger"
          plain
          :loading="controlBusy"
          :disabled="controlBusy"
          @click="cancelTask"
        >取消任务</el-button>
        <el-button
          v-if="canEstopTask"
          type="danger"
          :loading="controlBusy"
          :disabled="controlBusy"
          @click="emergencyStopTask"
        >远程急停</el-button>
        <el-button @click="router.push('/tasks')">返回列表</el-button>
      </template>
    </PageHeader>

    <el-row :gutter="16">
      <el-col :span="14">
        <el-card shadow="never" style="margin-bottom: 16px">
          <template #header>基本信息</template>
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="路线">{{ route?.name }}</el-descriptions-item>
            <el-descriptions-item label="机器人">{{ robot?.name }}</el-descriptions-item>
            <el-descriptions-item label="进度">
              <el-progress :percentage="execution?.progress ?? task.progress" style="width: 200px" />
            </el-descriptions-item>
            <el-descriptions-item label="当前检查点">第 {{ task.currentCheckpointSeq }} / {{ route?.checkpoints.length ?? 0 }} 个</el-descriptions-item>
            <el-descriptions-item label="创建时间">{{ fmt(task.createdAt) }}</el-descriptions-item>
            <el-descriptions-item label="开始时间">{{ execution?.startedAt ? fmt(execution.startedAt) : '-' }}</el-descriptions-item>
          </el-descriptions>
          <el-descriptions v-if="execution" :column="2" border size="small" style="margin-top: 12px">
            <el-descriptions-item label="执行 ID">{{ execution.executionId }}</el-descriptions-item>
            <el-descriptions-item label="路线修订">{{ execution.routeRevisionId }}</el-descriptions-item>
            <el-descriptions-item label="部署 ID">{{ execution.deploymentId || '-' }}</el-descriptions-item>
            <el-descriptions-item label="启动方式">{{ execution.startMode === 'LOCAL_CONFIRM' ? '机器人本地确认' : '远程立即启动' }}</el-descriptions-item>
            <el-descriptions-item label="任务接收状态">
              <span class="receipt-status">
                <el-tag size="small" :type="startReceipt.type">{{ startReceipt.label }}</el-tag>
                <span>{{ startReceipt.detail }}</span>
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="Bridge 命令">{{ execution.startCommandId ? shortId(execution.startCommandId) : '-' }}</el-descriptions-item>
            <el-descriptions-item label="任务下发时间">{{ execution.startRequestedAt ? fmt(execution.startRequestedAt) : '-' }}</el-descriptions-item>
            <el-descriptions-item label="机器人准备完成">{{ execution.robotReadyAt ? fmt(execution.robotReadyAt) : '-' }}</el-descriptions-item>
            <el-descriptions-item label="本地确认时间">{{ execution.localConfirmedAt ? fmt(execution.localConfirmedAt) : '-' }}</el-descriptions-item>
            <el-descriptions-item label="当前目标">{{ execution.currentTargetId || '-' }}</el-descriptions-item>
            <el-descriptions-item label="最后事件">{{ execution.lastEventAt ? fmt(execution.lastEventAt) : '-' }}</el-descriptions-item>
            <el-descriptions-item label="路线哈希">{{ shortHash(execution.routeContentSha256) }}</el-descriptions-item>
            <el-descriptions-item label="地图哈希">{{ shortHash(execution.mapImageSha256) }}</el-descriptions-item>
          </el-descriptions>
          <section v-if="startable" class="start-control-panel" aria-labelledby="start-control-title">
            <div class="start-control-head">
              <div>
                <h3 id="start-control-title">启动控制</h3>
                <p>选择启动方式后，平台会持续显示 Bridge 入队、机器人回传与真实运行状态。</p>
              </div>
              <el-tag :type="eligibility?.eligible ? 'success' : 'warning'">
                {{ eligibility?.eligible ? '启动条件已满足' : eligibility ? '启动条件未满足' : '正在核验启动条件' }}
              </el-tag>
            </div>
            <div class="start-mode-grid">
              <div class="start-mode-column">
                <div class="start-mode-title">
                  <el-icon><VideoPlay /></el-icon>
                  <strong>远程立即启动</strong>
                  <el-tag size="small" :type="remoteModeEligible ? 'success' : 'info'">
                    {{ remoteModeEligible ? '当前可用' : '当前不可用' }}
                  </el-tag>
                </div>
                <p>校验通过后立即向机器人下发 START，机器人可能随即开始移动。</p>
                <span class="start-mode-reason" :class="{ ready: !remoteStartDisabledReason }">
                  {{ remoteStartDisabledReason || '当前账号和机器人均允许远程启动' }}
                </span>
                <el-button
                  type="warning"
                  :loading="startBusy"
                  :disabled="startBusy || !!remoteStartDisabledReason"
                  :title="remoteStartDisabledReason"
                  @click="confirmRemoteStart"
                >
                  <el-icon><VideoPlay /></el-icon>
                  远程立即启动
                </el-button>
              </div>
              <div class="start-mode-column local-confirm-column">
                <div class="start-mode-title">
                  <el-icon><Pointer /></el-icon>
                  <strong>机器人本地确认</strong>
                  <el-tag size="small" :type="localModeEligible ? 'success' : 'info'">
                    {{ localModeEligible ? '当前可用' : '当前不可用' }}
                  </el-tag>
                </div>
                <p>先下发并校验路线、地图，现场人员在机器人触摸屏确认后才开始移动。</p>
                <span class="start-mode-reason" :class="{ ready: !localStartDisabledReason }">
                  {{ localStartDisabledReason || '当前账号和机器人均允许本地确认启动' }}
                </span>
                <el-button
                  type="primary"
                  :loading="startBusy"
                  :disabled="startBusy || !!localStartDisabledReason"
                  :title="localStartDisabledReason"
                  @click="startInspection('LOCAL_CONFIRM')"
                >
                  <el-icon><Pointer /></el-icon>
                  下发并等待本地启动
                </el-button>
              </div>
            </div>
          </section>
          <el-alert
            v-if="execution && ['CREATED', 'START_FAILED'].includes(taskStore.statusOf(task))"
            :title="eligibilityReason || `部署为${DEPLOYMENT_STATE_LABELS.READY_FOR_ROBOT}且身份、路线哈希、地图哈希一致后才允许启动`"
            :type="eligibility?.eligible ? 'success' : 'warning'"
            :closable="false"
            show-icon
            style="margin-top: 12px"
          />
          <el-alert
            v-if="execution && ['CREATED', 'START_FAILED'].includes(taskStore.statusOf(task)) && supportsLocalStart"
            title="本地确认启动"
            description="任务将下发到机器人。机器人完成路线和地图校验后，需要在机器人触摸屏上确认，机器人不会立即移动。"
            type="info"
            :closable="false"
            show-icon
            style="margin-top: 12px"
          />
          <el-alert
            v-if="executionStatus === 'WAITING_LOCAL_CONFIRM'"
            title="等待机器人本地确认"
            :description="`${robot?.name || execution?.robotId || '机器人'}已准备完成，已等待 ${waitingDuration}。请前往机器人触摸屏确认启动。`"
            type="warning"
            :closable="false"
            show-icon
            style="margin-top: 12px"
          />
          <el-alert
            v-if="execution?.lastErrorMessage"
            :title="`${execution.lastErrorCode || 'EXECUTION_ERROR'}：${execution.lastErrorMessage}`"
            type="error"
            :closable="false"
            show-icon
            style="margin-top: 12px"
          />
          <el-alert
            v-if="execution?.latestControl"
            :title="commandFeedback.title"
            :description="commandFeedback.description"
            :type="commandFeedback.type"
            :closable="false"
            show-icon
            style="margin-top: 12px"
          />
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="photo-section-header">
              <span>巡检照片</span>
              <span>{{ taskPhotos.length }} 张</span>
            </div>
          </template>
          <el-collapse v-if="taskPhotos.length" v-model="expandedPhotoGroups" class="photo-checkpoint-collapse">
            <el-collapse-item v-for="group in taskPhotoGroups" :key="group.id" :name="group.id">
              <template #title>
                <div class="checkpoint-group-title">
                  <span class="checkpoint-seq">{{ group.seq ?? '-' }}</span>
                  <span class="checkpoint-name">{{ group.name }}</span>
                  <span class="checkpoint-summary">
                    {{ group.photos.length }} 张照片
                    <template v-if="group.detectionCount"> · {{ group.detectionCount }} 张有检测结果</template>
                  </span>
                </div>
              </template>
              <div class="inspection-photo-list">
                <article v-for="photo in group.photos" :key="photo.id" class="inspection-photo-item">
                  <div class="photo-meta">
                    <span>{{ fmt(photo.capturedAt) }}</span>
                    <el-tag v-if="photo.run" size="small" :type="detectionStatusType(photo.run)">
                      {{ detectionStatusLabel(photo.run) }}
                    </el-tag>
                    <el-tag v-else size="small" type="info" effect="plain">仅巡检照片</el-tag>
                  </div>
                  <p v-if="photo.run?.errorMessage" class="muted">{{ photo.run.errorMessage }}</p>
                  <p v-if="!photo.originalAvailable" class="muted">原始图片已按保留策略清理</p>
                  <div class="photo-images" :class="{ single: !photo.run?.resultImageUrl }">
                    <figure v-if="photo.originalAvailable && photo.imageUrl">
                      <img :src="photo.imageUrl" :alt="`${group.name}巡检照片`" />
                      <figcaption>机器人巡检原图</figcaption>
                    </figure>
                    <figure v-if="photo.run?.resultImageUrl">
                      <img :src="photo.run.resultImageUrl" :alt="`${group.name}模型标注结果`" />
                      <figcaption>模型标注结果</figcaption>
                    </figure>
                  </div>
                  <p v-if="photo.run" class="muted">定位结果 {{ photo.run.findings.length }} 项；定位结果不等于异常结论</p>
                </article>
              </div>
            </el-collapse-item>
          </el-collapse>
          <div v-else class="empty-hint">暂无机器人巡检照片</div>
        </el-card>
      </el-col>

      <el-col :span="10">
        <el-card shadow="never" style="margin-bottom: 16px">
          <template #header>
            <div class="route-map-header">
              <span>任务二维路线图</span>
              <el-tag v-if="taskRevision" size="small" effect="plain">修订 {{ taskRevision.revisionNo }}</el-tag>
            </div>
          </template>
          <div v-loading="routeRevisionLoading" class="task-route-map">
            <div v-if="routeRevisionError" class="route-map-error">{{ routeRevisionError }}</div>
            <RosSlamMonitorMap
              v-else
              compact
              :route="taskRoutePreview"
              :robot-position="robotPos"
              :task-progress="execution?.progress ?? task.progress"
              :active-target-id="execution?.currentTargetId"
              :alarm-checkpoint-ids="alarmCheckpointIds"
              :route-abnormal="['FAILED', 'ESTOPPED', 'START_FAILED'].includes(taskStore.statusOf(task))"
            />
          </div>
        </el-card>
        <el-card shadow="never">
          <template #header>关联告警 ({{ taskAlarms.length }})</template>
          <el-table :data="taskAlarms" size="small" max-height="240">
            <el-table-column prop="message" label="内容" show-overflow-tooltip />
            <el-table-column label="级别" width="70">
              <template #default="{ row }">
                <el-tag size="small" :type="row.severity === 'CRITICAL' ? 'danger' : 'warning'">{{ row.severity }}</el-tag>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-col>
    </el-row>
  </div>
  <el-empty v-else description="任务不存在" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Pointer, VideoPlay } from '@element-plus/icons-vue'
import { resourcesApi } from '@/api/resources'
import PageHeader from '@/components/PageHeader.vue'
import RosSlamMonitorMap from '@/components/RosSlamMonitorMap.vue'
import TaskStatusTag from '@/components/TaskStatusTag.vue'
import { usePermission } from '@/composables/usePermission'
import { useAlarmStore } from '@/stores/alarm'
import { useRobotStore } from '@/stores/robot'
import { useRouteStore } from '@/stores/route'
import { useTaskStore } from '@/stores/task'
import { useDetectionStore } from '@/stores/detection'
import type { DetectionRun, RobotInspectionImage, Route, RouteRevision } from '@/types'
import type { RouteExecutorDocument, RouteTarget } from '@/types/routeExecutor'
import { DEPLOYMENT_STATE_LABELS } from '@/utils/routeDeployment'
import { startReceiptOf } from '@/utils/taskExecution'

const router = useRouter()
const routeParam = useRoute()
const taskStore = useTaskStore()
const detectionStore = useDetectionStore()
const startBusy = ref(false)
const expandedPhotoGroups = ref<string[]>([])
const taskRevision = ref<RouteRevision | null>(null)
const routeRevisionLoading = ref(false)
const routeRevisionError = ref('')
const routeStore = useRouteStore()
const robotStore = useRobotStore()
const alarmStore = useAlarmStore()
const { can } = usePermission()

const taskId = computed(() => routeParam.params.id as string)
const task = computed(() => taskStore.getTaskById(taskId.value))
const route = computed(() => (task.value ? routeStore.getRouteById(task.value.routeId) : undefined))
const robot = computed(() => (task.value ? robotStore.getRobotById(task.value.robotId) : undefined))
const taskRuns = computed<DetectionRun[]>(() => detectionStore.runs.filter((run) => run.taskId === taskId.value))
type TaskPhoto = RobotInspectionImage & { run?: DetectionRun }
const taskPhotos = computed<TaskPhoto[]>(() => detectionStore.images
  .filter((image) => image.taskId === taskId.value)
  .map((image) => ({
    ...image,
    run: taskRuns.value.find((run) => run.imageId === image.id),
  })))
const taskAlarms = computed(() => alarmStore.alarms.filter((a) => a.taskId === taskId.value))
const execution = computed(() => taskStore.executionFor(taskId.value))
const taskRevisionId = computed(() => execution.value?.routeRevisionId ?? task.value?.routeRevisionId)
const taskRoutePreview = computed<Route | null>(() => {
  const currentRoute = route.value
  if (!currentRoute) return null
  if (!taskRevisionId.value) return currentRoute
  if (taskRevision.value?.id !== taskRevisionId.value) return null
  return {
    ...currentRoute,
    mapId: taskRevision.value.mapAssetId,
    executorJson: taskRevision.value.executorJson as unknown as RouteExecutorDocument,
  }
})
const taskCheckpointMeta = computed(() => {
  const doc = taskRoutePreview.value?.executorJson
  if (doc) {
    const activeRoute = doc.routes.find((item) => item.id === doc.active_route_id) ?? doc.routes[0]
    const targetsById = new Map(doc.targets.map((target) => [target.id, target]))
    const targets = activeRoute?.target_ids?.length
      ? activeRoute.target_ids
        .map((id) => targetsById.get(id))
        .filter((target): target is RouteTarget => Boolean(target))
      : doc.targets
    return new Map(targets.map((target, index) => [target.id, { name: target.name, seq: index + 1 }]))
  }
  return new Map((route.value?.checkpoints ?? []).map((checkpoint) => [
    checkpoint.id,
    { name: checkpoint.name, seq: checkpoint.seq },
  ]))
})
const taskPhotoGroups = computed(() => {
  const groups = new Map<string, { id: string; name: string; seq: number | null; photos: TaskPhoto[] }>()
  for (const photo of taskPhotos.value) {
    const checkpoint = taskCheckpointMeta.value.get(photo.checkpointId)
    const group = groups.get(photo.checkpointId) ?? {
      id: photo.checkpointId,
      name: checkpoint?.name || photo.checkpointName || photo.checkpointId,
      seq: checkpoint?.seq ?? null,
      photos: [],
    }
    group.photos.push(photo)
    groups.set(photo.checkpointId, group)
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      detectionCount: group.photos.filter((photo) => photo.run).length,
      photos: group.photos.sort((left, right) => Number(Boolean(right.run)) - Number(Boolean(left.run))),
    }))
    .sort((left, right) => (left.seq ?? Number.MAX_SAFE_INTEGER) - (right.seq ?? Number.MAX_SAFE_INTEGER)
      || left.name.localeCompare(right.name, 'zh-CN'))
})
const eligibility = computed(() => taskStore.eligibilityFor(taskId.value))
const controlBusy = computed(() => !!taskStore.controlInFlight[taskId.value])
const executionStatus = computed(() => execution.value?.status)
const startable = computed(() => !!execution.value && !!task.value
  && ['CREATED', 'START_FAILED'].includes(taskStore.statusOf(task.value)))
const supportsLocalStart = computed(() =>
  eligibility.value?.supportsLocalConfirmStart ?? robot.value?.supportsLocalConfirmStart ?? false)
const supportsRemoteStart = computed(() =>
  eligibility.value?.supportsRemoteImmediateStart ?? robot.value?.supportsRemoteImmediateStart ?? true)
const remoteModeEligible = computed(() => eligibility.value?.remoteImmediateStartEligible ?? false)
const localModeEligible = computed(() => eligibility.value?.localConfirmStartEligible ?? false)
const canPause = computed(() => !!execution.value && can('task:control') && executionStatus.value === 'RUNNING')
const canResume = computed(() => !!execution.value && can('task:control') && executionStatus.value === 'PAUSED')
const canTakeover = computed(() => !!execution.value && can('task:takeover') && executionStatus.value === 'RUNNING')
const canCancelTask = computed(() => {
  if (!task.value || !can('task:control')) return false
  const status = taskStore.statusOf(task.value)
  if (task.value.executionId) return ['STARTING', 'WAITING_LOCAL_CONFIRM', 'RUNNING', 'PAUSED'].includes(status)
  return !['COMPLETED', 'CANCELLED', 'ESTOPPED'].includes(task.value.status)
})
const canEstopTask = computed(() => {
  if (!task.value || !can('task:estop')) return false
  const status = taskStore.statusOf(task.value)
  if (['COMPLETED', 'CANCELLED', 'ESTOPPED', 'ESTOPPING', 'CANCELLING'].includes(status)) return false
  if (task.value.executionId) return ['STARTING', 'WAITING_LOCAL_CONFIRM', 'RUNNING', 'PAUSED'].includes(status)
  return true
})
const commandFeedback = computed(() => {
  const control = execution.value?.latestControl
  const status = control?.status
  const title = ({
    PENDING_SEND: '命令发送中', SENDING: '命令发送中', QUEUED: '命令已受理，等待机器人 ACK',
    ACKED: '已被机器人 ACK，等待真实事件确认', RECONCILING: '对账中，尚未假定控制成功或失败',
    CONFIRMED: '已由真实事件确认', FAILED: '控制命令失败',
  } as Record<string, string>)[status ?? ''] ?? '控制命令状态未知'
  return { title, description: control?.resultMessage || '请等待轮询更新', type: status === 'FAILED' ? 'error' : status === 'CONFIRMED' ? 'success' : 'warning' as 'error' | 'success' | 'warning' }
})

const startReceipt = computed(() => startReceiptOf(execution.value))

const robotPos = computed(() => robot.value?.position ?? null)
const alarmCheckpointIds = computed(() => taskAlarms.value
  .map((alarm) => alarm.checkpointId)
  .filter((checkpointId): checkpointId is string => Boolean(checkpointId)))

watch(taskId, () => {
  expandedPhotoGroups.value = []
})

watch(taskRevisionId, async (revisionId) => {
  taskRevision.value = null
  routeRevisionError.value = ''
  if (!revisionId) return
  routeRevisionLoading.value = true
  try {
    const revision = await resourcesApi.getRouteRevision(revisionId)
    if (taskRevisionId.value === revisionId) taskRevision.value = revision
  } catch (error) {
    if (taskRevisionId.value === revisionId) {
      routeRevisionError.value = error instanceof Error ? error.message : '任务路线修订加载失败'
    }
  } finally {
    if (taskRevisionId.value === revisionId) routeRevisionLoading.value = false
  }
}, { immediate: true })

const breadcrumbs = [
  { label: '巡检业务' },
  { label: '任务调度', to: '/tasks' },
  { label: '任务详情' },
]

function fmt(iso: string) {
  return new Date(iso).toLocaleString('zh-CN')
}

function detectionStatusLabel(run: DetectionRun) {
  return run.status === 'SUCCEEDED' ? '检测成功' : run.status === 'FAILED' ? '检测失败' : '检测中'
}

function detectionStatusType(run: DetectionRun) {
  return run.status === 'SUCCEEDED' ? 'success' : run.status === 'FAILED' ? 'danger' : 'warning'
}

const eligibilityReason = computed(() => {
  if (!execution.value) return '任务未绑定不可变路线修订执行快照'
  if (!eligibility.value) return '正在核验启动条件'
  return eligibility.value.eligible ? '' : eligibility.value.ineligibleReason || '启动条件未满足'
})

const waitingDuration = computed(() => {
  if (!execution.value?.robotReadyAt) return '0 秒'
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(execution.value.robotReadyAt).getTime()) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
})

function startDisabledReason(mode: 'REMOTE_IMMEDIATE' | 'LOCAL_CONFIRM') {
  if (!startable.value) return '当前执行状态不允许启动'
  if (mode === 'LOCAL_CONFIRM' && !can('task:start-local')) {
    return '当前账号没有本地确认启动权限；如权限刚更新，请重新登录'
  }
  if (mode === 'REMOTE_IMMEDIATE' && !can('task:start-remote')) {
    return '当前账号没有远程立即启动权限；如权限刚更新，请重新登录'
  }
  if (!eligibility.value) return '正在核验启动条件'
  if (mode === 'LOCAL_CONFIRM' && !eligibility.value.localConfirmStartEligible) {
    return eligibility.value.localConfirmStartIneligibleReason || '本地确认启动条件未满足'
  }
  if (mode === 'REMOTE_IMMEDIATE' && !eligibility.value.remoteImmediateStartEligible) {
    return eligibility.value.remoteImmediateStartIneligibleReason || '远程立即启动条件未满足'
  }
  if (mode === 'LOCAL_CONFIRM' && !supportsLocalStart.value) return '本地确认有效能力未启用'
  if (mode === 'REMOTE_IMMEDIATE' && !supportsRemoteStart.value) return '设备未上报支持远程立即启动'
  return ''
}

const remoteStartDisabledReason = computed(() => startDisabledReason('REMOTE_IMMEDIATE'))
const localStartDisabledReason = computed(() => startDisabledReason('LOCAL_CONFIRM'))

function shortHash(value: string) {
  return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-8)}` : value
}

function shortId(value: string) {
  return value.length > 24 ? `${value.slice(0, 10)}…${value.slice(-8)}` : value
}

async function startInspection(startMode: 'REMOTE_IMMEDIATE' | 'LOCAL_CONFIRM') {
  if (!task.value || startBusy.value) return
  startBusy.value = true
  try {
    await taskStore.startInspection(task.value.id, startMode)
    ElMessage.success(startMode === 'LOCAL_CONFIRM'
      ? '任务已下发，等待机器人准备完成并在触摸屏确认'
      : '远程启动命令已受理，等待机器人 route_started 事件确认运行')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '启动巡检失败')
  } finally {
    startBusy.value = false
  }
}

function confirmRemoteStart() {
  ElMessageBox.confirm(
    '机器人将在任务校验成功后立即开始移动。请确认现场无人、通道无障碍且急停状态正常。',
    '确认远程立即启动',
    { type: 'warning', confirmButtonText: '确认启动', cancelButtonText: '取消' },
  ).then(() => startInspection('REMOTE_IMMEDIATE')).catch(() => {})
}

async function sendControl(action: 'PAUSE' | 'RESUME') {
  if (!task.value) return
  try {
    await taskStore.controlInspection(task.value.id, action)
    ElMessage.info('控制请求已受理，等待机器人 ACK 与真实事件确认')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '控制请求发送失败')
  }
}

function requestTakeover() {
  if (!task.value) return
  ElMessageBox.prompt('请说明人工接管原因', '确认人工接管', {
    confirmButtonText: '确认接管', cancelButtonText: '取消', inputPattern: /\S+/, inputErrorMessage: '必须填写接管原因', type: 'warning',
  }).then(async ({ value }) => {
    try {
      await taskStore.controlInspection(task.value!.id, 'TAKEOVER', value)
      ElMessage.info('人工接管请求已受理，等待机器人真实事件确认')
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : '人工接管请求发送失败')
    }
  }).catch(() => {})
}

function cancelTask() {
  if (!task.value) return
  ElMessageBox.confirm('确定取消该任务？这是业务取消，不是设备急停。', '确认取消', { type: 'warning' })
    .then(async () => {
      try {
        await taskStore.controlInspection(task.value!.id, 'CANCEL')
        ElMessage.info('取消请求已受理，等待机器人真实事件确认')
      } catch (error) {
        ElMessage.error(error instanceof Error ? error.message : '取消请求发送失败')
      }
    })
    .catch(() => {})
}

function emergencyStopTask() {
  if (!task.value) return
  ElMessageBox.prompt('请填写远程急停原因（必填）', '远程急停确认', {
    type: 'error',
    confirmButtonText: '确认急停',
    cancelButtonText: '取消',
    inputPattern: /\S+/,
    inputErrorMessage: '必须填写急停原因',
    inputPlaceholder: '例如：现场出现人员闯入，立即停机',
  }).then(async ({ value }) => {
    try {
      await taskStore.emergencyStop(task.value!.id, value.trim())
      ElMessage.warning('远程急停已受理，等待机器人 ACK 与确认事件')
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : '远程急停失败')
    }
  }).catch(() => {})
}

function openAgent() {
  router.push({ path: '/agents', query: { taskId: taskId.value } })
}
</script>

<style scoped>
.receipt-status {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.receipt-status span:last-child {
  color: var(--pi-muted);
  font-size: 12px;
}

.start-control-panel {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--pi-border-soft);
}

.start-control-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.start-control-head h3 {
  margin: 0;
  color: var(--pi-text);
  font-size: 16px;
}

.start-control-head p,
.start-mode-column p {
  margin: 5px 0 0;
  color: var(--pi-muted);
  font-size: 13px;
  line-height: 1.55;
}

.start-mode-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--pi-border-soft);
}

.start-mode-column {
  display: grid;
  grid-template-rows: auto minmax(44px, auto) minmax(38px, auto) 36px;
  gap: 8px;
  min-width: 0;
  padding: 14px 18px 0 0;
  border-right: 1px solid var(--pi-border-soft);
}

.start-mode-column.local-confirm-column {
  padding-right: 0;
  padding-left: 18px;
  border-right: 0;
}

.start-mode-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 24px;
  color: var(--pi-text);
}

.start-mode-title .el-icon {
  color: var(--pi-primary);
  font-size: 18px;
}

.start-mode-reason {
  color: var(--el-color-warning-dark-2);
  font-size: 12px;
  line-height: 1.45;
}

.start-mode-reason.ready {
  color: var(--el-color-success-dark-2);
}

@media (max-width: 920px) {
  .start-control-head {
    flex-direction: column;
  }

  .start-mode-grid {
    grid-template-columns: 1fr;
  }

  .start-mode-column,
  .start-mode-column.local-confirm-column {
    padding: 14px 0;
    border-right: 0;
    border-bottom: 1px solid var(--pi-border-soft);
  }

  .start-mode-column.local-confirm-column {
    border-bottom: 0;
  }
}

.muted {
  font-size: 12px;
  color: #909399;
}

.photo-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.photo-section-header span:last-child {
  color: var(--pi-muted);
  font-size: 12px;
  font-weight: 400;
}

.photo-checkpoint-collapse {
  border-top: 0;
}

.photo-checkpoint-collapse :deep(.el-collapse-item__header) {
  min-height: 54px;
  height: auto;
  padding: 8px 4px;
  line-height: 1.35;
}

.photo-checkpoint-collapse :deep(.el-collapse-item__content) {
  padding: 0 4px 14px 42px;
}

.checkpoint-group-title {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding-right: 10px;
}

.checkpoint-seq {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid #b9d2f7;
  border-radius: 50%;
  color: var(--pi-primary);
  font-size: 12px;
  font-weight: 700;
  background: #eef5ff;
}

.checkpoint-name {
  overflow: hidden;
  color: var(--pi-text);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.checkpoint-summary {
  color: var(--pi-muted);
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
}

.inspection-photo-list {
  display: flex;
  flex-direction: column;
}

.inspection-photo-item {
  padding: 16px 0;
  border-bottom: 1px solid var(--pi-border-soft);
}

.inspection-photo-item:first-child {
  padding-top: 0;
}

.inspection-photo-item:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.photo-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.photo-meta span {
  color: var(--pi-muted);
  font-size: 12px;
}

.route-map-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.task-route-map {
  position: relative;
  height: 420px;
  overflow: hidden;
  background: #f5f8fb;
}

.route-map-error {
  display: grid;
  place-items: center;
  height: 100%;
  padding: 24px;
  color: var(--el-color-danger);
  font-size: 13px;
  text-align: center;
}

.photo-images {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 10px;
}

.photo-images.single {
  grid-template-columns: minmax(0, 1fr);
}

.photo-images figure {
  min-width: 0;
  margin: 0;
}

.photo-images img {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: contain;
  background: #0f172a;
  border-radius: 4px;
}

.photo-images figcaption {
  margin-top: 6px;
  color: var(--pi-muted);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 720px) {
  .checkpoint-group-title {
    grid-template-columns: 28px minmax(0, 1fr);
  }

  .checkpoint-summary {
    grid-column: 2;
    white-space: normal;
  }

  .photo-checkpoint-collapse :deep(.el-collapse-item__content) {
    padding-left: 4px;
  }

  .photo-images {
    grid-template-columns: 1fr;
  }
}
</style>
