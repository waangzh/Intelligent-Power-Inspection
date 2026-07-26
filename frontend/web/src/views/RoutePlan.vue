<template>
  <div v-loading="initialLoading" class="route-page">
    <PageHeader
      title="巡检路线规划"
      description="基于 ROS 地图配置起点、巡检点、朝向、禁行区及执行参数，校验通过后发布至机器人执行。"
      :breadcrumbs="[{ label: '巡检业务' }, { label: '巡检规划' }]"
    >
      <template #actions>
        <el-select v-model="selectedSiteId" placeholder="选择站点" class="site-select" :disabled="savingRoute" @change="onSiteChange">
          <el-option v-for="s in siteStore.sites" :key="s.id" :label="s.name" :value="s.id" />
        </el-select>
        <el-button v-if="can('route:edit')" type="primary" :disabled="!selectedSiteId || savingRoute" :loading="creatingRoute" @click="createRoute">
          <el-icon><Plus /></el-icon>
          新建路线
        </el-button>
      </template>
    </PageHeader>

    <el-alert v-if="initialLoadError" class="load-alert" type="error" :closable="false" :title="initialLoadError" />

    <template v-if="currentRoute">
      <section class="route-context" aria-label="当前路线信息">
        <div class="context-identity">
          <span class="context-kicker">路线信息</span>
          <div class="context-title-row">
            <h2>{{ currentRoute.name }}</h2>
            <el-tag size="small" effect="plain">草稿 v{{ draftState?.draft?.version ?? 1 }}</el-tag>
          </div>
          <p>{{ currentRouteSiteName }} <span /> {{ targetCount(currentRoute) }} 个巡检点</p>
        </div>

        <dl class="context-facts">
          <div class="context-map">
            <dt>地图资产</dt>
            <dd>
              <el-select :model-value="selectedMapAssetId" filterable placeholder="选择地图资产" popper-class="route-map-asset-popper" :loading="mapAssetsLoading || mapSwitching" :disabled="mapSwitching" @change="onMapAssetChange">
                <el-option v-for="asset in availableAssets" :key="asset.id" :label="`${asset.yamlName} · ${asset.width}×${asset.height}`" :value="asset.id">
                  <span class="map-asset-option">
                    <span class="map-asset-option-name">{{ asset.yamlName }} · {{ asset.width }}×{{ asset.height }}</span>
                    <time class="map-asset-option-time">{{ mapAssetTimeLabel(asset) }}</time>
                  </span>
                </el-option>
              </el-select>
            </dd>
          </div>
          <div>
            <dt>保存状态</dt>
            <dd><span class="status-dot" :class="draftSaveState" />{{ draftSaveLabel }}</dd>
            <small>{{ currentSavedAt }}</small>
          </div>
          <div>
            <dt>发布检查</dt>
            <dd :class="validationTone"><el-icon><CircleCheckFilled v-if="draftValidation?.publishable" /><WarningFilled v-else /></el-icon>{{ validationLabel }}</dd>
          </div>
        </dl>

        <div v-if="can('route:edit')" class="context-actions">
          <el-button :loading="validatingRoute" :disabled="hasUnsavedChanges || savingRoute" @click="validateDraft">校验</el-button>
          <el-button :loading="savingRoute" @click="saveDraft">保存草稿</el-button>
          <el-button type="primary" :title="publishBlockReason" :disabled="!canCreateRevision" :loading="creatingRevision" @click="createRevision">发布</el-button>
          <el-dropdown trigger="click" @command="handleMoreCommand">
            <el-button>更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="revision" :disabled="!canCreateRevision">新建修订</el-dropdown-item>
                <el-dropdown-item command="export">导出 route.json</el-dropdown-item>
                <el-dropdown-item command="delete" divided class="danger-menu-item">删除路线</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </section>

      <nav class="route-steps" aria-label="路线发布流程">
        <template v-for="(step, index) in workflowSteps" :key="step.title">
          <div class="step" :class="{ 'is-complete': workflowStage > index + 1, 'is-active': workflowStage === index + 1 }">
            <span><el-icon v-if="workflowStage > index + 1"><Check /></el-icon><template v-else>{{ index + 1 }}</template></span>
            <div><strong>{{ step.title }}</strong><small>{{ step.description }}</small></div>
          </div>
          <i v-if="index < workflowSteps.length - 1" :class="{ 'is-complete': workflowStage > index + 1 }" />
        </template>
      </nav>
    </template>

    <el-card shadow="never" class="workspace-card">
      <div class="route-workspace">
        <aside class="route-nav">
          <div class="nav-heading"><strong>路线列表</strong><span>{{ siteRoutes.length }}</span></div>
          <el-input v-model="routeKeyword" placeholder="搜索路线名称" clearable class="nav-search">
            <template #prefix>
              <el-icon><Search /></el-icon>
            </template>
          </el-input>
          <div class="nav-filters" aria-label="路线筛选">
            <button type="button" :class="{ active: routeStatusFilter === 'all' }" @click="routeStatusFilter = 'all'">全部</button>
            <button type="button" :class="{ active: routeStatusFilter === 'draft' }" @click="routeStatusFilter = 'draft'">草稿</button>
            <button type="button" :class="{ active: routeStatusFilter === 'published' }" @click="routeStatusFilter = 'published'">已发布</button>
            <button type="button" :title="routeSort === 'time' ? '当前按创建时间排序，点击改为按名称排序' : '当前按名称排序，点击改为按创建时间排序'" @click="routeSort = routeSort === 'time' ? 'name' : 'time'"><el-icon><Sort /></el-icon></button>
          </div>
          <div class="nav-list">
            <button
              v-for="r in filteredSiteRoutes"
              :key="r.id"
              type="button"
              class="nav-item"
              :class="{ active: selectedRouteId === r.id }"
              :disabled="savingRoute || deletingRoute"
              @click="selectRoute(r.id)"
            >
              <span class="nav-dot" :class="targetCount(r) > 0 ? 'ok' : 'idle'" />
              <span class="nav-content">
                <strong class="nav-name">{{ r.name }}</strong>
                <small>{{ targetCount(r) }} 个点 · {{ routeLifecycleLabel(r) }}</small>
                <time>{{ formatRouteTime(r.createdAt) }}</time>
              </span>
              <el-icon class="nav-more"><MoreFilled /></el-icon>
            </button>
            <div v-if="!filteredSiteRoutes.length" class="nav-empty">
              {{ siteRoutes.length ? '无匹配路线' : '暂无路线，请先新建' }}
            </div>
          </div>
          <ListPagination :total="routeStore.total" :page="routePage" @change="loadRoutePage" />
          <div v-if="can('route:edit')" class="nav-footer">
            <el-button type="primary" plain :disabled="!selectedSiteId || savingRoute" :loading="creatingRoute" @click="createRoute"><el-icon><Plus /></el-icon>新建路线</el-button>
            <div class="nav-footer-secondary">
              <el-button :disabled="!currentRoute || savingRoute || creatingCopy" :loading="creatingCopy" @click="copyRoute"><el-icon><CopyDocument /></el-icon>复制路线</el-button>
              <el-button :disabled="!currentRoute || savingRoute" @click="openRouteImport"><el-icon><Download /></el-icon>导入路线</el-button>
            </div>
          </div>
        </aside>

        <main class="route-main">
          <template v-if="currentRoute">
            <div class="editor-shell">
              <RosMapRouteEditor
                ref="editorRef"
                :key="currentRoute.id"
                embedded
                :initial-json="editorInitialJson ?? undefined"
                :default-route-id="currentRoute.id"
                :default-route-name="currentRoute.name"
                :map-id="effectiveMapAssetId"
                @change="onEditorChange"
                @map-files-change="onMapFilesChange"
              />
            </div>

            <el-collapse v-model="bottomPanels" class="bottom-panels">
              <el-collapse-item v-if="draftValidation" name="validation">
                <template #title>
                  <div class="panel-title">
                    <span class="table-title">发布检查</span>
                    <el-tag size="small" :type="draftValidation.publishable ? 'success' : draftValidation.valid ? 'warning' : 'danger'" effect="light">
                      {{ draftValidation.publishable ? '允许发布' : draftValidation.valid ? '不可发布' : '存在错误' }}
                    </el-tag>
                    <small v-if="draftValidation.checkedAt" class="panel-meta">最近校验：{{ formatTime(draftValidation.checkedAt) }}</small>
                  </div>
                </template>
                <div
                  v-if="!draftValidation.issues.length"
                  class="validation-summary"
                  :class="{ 'is-publishable': draftValidation.publishable }"
                  role="status"
                >
                  <el-icon><CircleCheckFilled v-if="draftValidation.publishable" /><WarningFilled v-else /></el-icon>
                  <div>
                    <strong>{{ draftValidation.publishable ? '检查已通过' : '当前不可发布' }}</strong>
                    <span>
                      {{ draftValidation.publishable
                        ? '草稿结构与地图身份校验通过，可创建路线修订。'
                        : '未发现字段错误，但草稿或地图身份状态不满足发布条件，请重新保存草稿。' }}
                    </span>
                  </div>
                </div>
                <ul v-else class="validation-issues">
                  <li v-for="issue in draftValidation.issues" :key="`${issue.severity}:${issue.code}:${issue.jsonPointer}`">
                    <el-tag size="small" :type="issue.severity === 'ERROR' ? 'danger' : 'warning'">{{ issue.severity }}</el-tag>
                    <code>{{ issue.code }}</code>
                    <code>{{ issue.jsonPointer || '/' }}</code>
                    <span>{{ issue.message }}</span>
                  </li>
                </ul>
              </el-collapse-item>

              <el-collapse-item name="deployment">
                <template #title>
                  <div class="panel-title">
                    <span class="table-title">机器人部署</span>
                    <el-tag size="small" effect="plain" type="info">{{ currentSiteRobots.length }} 台已绑定</el-tag>
                  </div>
                </template>
                <div v-loading="deploymentLoading">
                  <div v-if="currentSiteRobots.length" class="site-robot-list" aria-label="当前站点机器人状态">
                    <article v-for="robot in currentSiteRobots" :key="robot.id" class="site-robot-item">
                      <div class="site-robot-heading">
                        <div><strong>{{ robot.name }}</strong><span>{{ robot.model || '型号未登记' }} · {{ robot.serialNo || '序列号未登记' }}</span></div>
                        <div class="site-robot-tags">
                          <el-tag size="small" :type="heartbeatVisual(robot.status)">{{ robot.status.online ? '在线' : connectionLabel(robot.status.connectionStatus) }}</el-tag>
                          <el-tag size="small" effect="plain" :type="robot.eligibility.eligible ? 'success' : 'warning'">{{ robot.eligibility.reason }}</el-tag>
                        </div>
                      </div>
                      <dl class="site-robot-details">
                        <div><dt>平台状态</dt><dd>{{ robot.platformStatus || '-' }}</dd></div>
                        <div><dt>Bridge 配置</dt><dd>{{ robot.status.source?.bridgeConfigured ? '已配置' : '未配置' }}</dd></div>
                        <div><dt>最近心跳</dt><dd>{{ formatTime(robot.status.lastHeartbeatAt) }}</dd></div>
                        <div><dt>状态原因</dt><dd>{{ robot.status.online ? '心跳正常' : offlineReasonLabel(robot.status.offlineReason) }}</dd></div>
                        <div v-if="robot.status.diagnosticSummary" class="site-robot-diagnostic"><dt>诊断摘要</dt><dd>{{ robot.status.diagnosticSummary }}</dd></div>
                      </dl>
                    </article>
                  </div>
                  <el-empty v-else-if="!deploymentLoading" description="当前站点尚未绑定机器人，请先在机器人管理中完成站点绑定。" :image-size="48" />
                </div>
                <div class="deployment-diagnosis-actions">
                  <el-button link type="primary" @click="router.push('/robots/status')">查看在线状态</el-button>
                  <el-button v-if="can('robot:manage')" link type="primary" @click="router.push('/robots')">前往机器人管理</el-button>
                  <el-button link type="primary" :loading="deploymentLoading" @click="loadDeploymentData(selectedRouteId, true)">刷新状态</el-button>
                </div>
                <template v-if="can('task:dispatch')">
                  <el-divider content-position="left">部署路线</el-divider>
                  <div class="deployment-controls">
                    <el-select v-model="selectedRevisionId" placeholder="选择路线修订" :loading="deploymentLoading" class="deployment-select">
                      <el-option v-for="revision in revisions" :key="revision.id" :label="`r${revision.revisionNo} · ${shortHash(revision.contentSha256)}`" :value="revision.id" />
                    </el-select>
                    <el-select v-model="selectedDeploymentRobotId" placeholder="选择符合条件的机器人" :loading="deploymentLoading" class="deployment-select">
                      <el-option v-for="robot in currentSiteRobots" :key="robot.id" :label="`${robot.name} · ${robot.eligibility.reason}`" :value="robot.id" :disabled="!robot.eligibility.eligible" />
                    </el-select>
                    <el-button type="primary" :loading="creatingDeployment" :disabled="!canCreateDeployment" @click="createDeployment">发起部署</el-button>
                  </div>
                  <el-alert v-if="selectedDeploymentRobot && !selectedDeploymentRobot.eligibility.eligible" class="deployment-alert" type="warning" :closable="false" :title="selectedDeploymentRobot.eligibility.reason" />
                  <el-alert v-if="deploymentError" class="deployment-alert" type="error" :closable="false" :title="deploymentError" />
                  <el-empty v-if="!deployments.length && !deploymentLoading" description="尚无路线部署记录" :image-size="48" />
                  <el-table v-else :data="deployments" v-loading="deploymentLoading" size="small" class="deployment-table table-card">
                    <el-table-column label="修订 / 机器人" min-width="180">
                      <template #default="{ row }"><div class="deployment-identity"><strong>{{ revisionLabel(row.routeRevisionId) }}</strong><span>{{ robotName(row.robotId) }}</span></div></template>
                    </el-table-column>
                    <el-table-column label="状态" width="136"><template #default="{ row }"><el-tag size="small" :type="deploymentStateType(row.state)">{{ deploymentStateLabel(row.state) }}</el-tag></template></el-table-column>
                    <el-table-column label="最近尝试" min-width="164"><template #default="{ row }">{{ formatTime(row.lastAttemptAt) }}<small v-if="row.attemptCount">第 {{ row.attemptCount }} 次</small></template></el-table-column>
                    <el-table-column label="路线 / 地图哈希" min-width="205"><template #default="{ row }"><code>{{ shortHash(row.routeContentSha256) }}</code><code>{{ shortHash(row.mapImageSha256) }}</code></template></el-table-column>
                    <el-table-column label="错误摘要" min-width="210"><template #default="{ row }"><span v-if="row.errorCode" class="deployment-error">{{ row.errorCode }} · {{ row.errorMessage }}</span><span v-else>-</span></template></el-table-column>
                    <el-table-column v-if="can('task:dispatch')" label="操作" width="106" fixed="right">
                      <template #default="{ row }">
                        <el-button v-if="canManualReconcile(row)" link type="warning" size="small" :loading="reconcilingDeploymentId === row.id" @click="reconcileDeployment(row)">重新对账</el-button>
                        <span v-else>-</span>
                      </template>
                    </el-table-column>
                  </el-table>
                </template>
              </el-collapse-item>
            </el-collapse>
          </template>
          <el-empty v-else description="请选择或创建巡检路线" :image-size="80" />
        </main>
      </div>
    </el-card>

    <el-dialog
      v-model="planningHandoffVisible"
      title="选择规划路线"
      width="min(620px, 92vw)"
      :close-on-click-modal="!applyingPlanningHandoff"
      :close-on-press-escape="!applyingPlanningHandoff"
      :show-close="!applyingPlanningHandoff"
      @closed="clearPlanningHandoffQuery"
    >
      <div v-if="planningHandoffAsset" class="planning-handoff">
        <div class="planning-handoff-map">
          <span><el-icon><MapLocation /></el-icon></span>
          <div>
            <small>已审核二维地图</small>
            <strong>{{ planningHandoffAsset.yamlName }}</strong>
            <p>{{ currentHandoffSiteName }} · {{ planningHandoffAsset.width }}×{{ planningHandoffAsset.height }} px · {{ planningHandoffAsset.resolution }} m/px</p>
          </div>
          <el-tag type="success" effect="light">可用于规划</el-tag>
        </div>
        <p class="planning-handoff-intro">选择一个现有草稿，或新建路线。确认后地图会自动加载到规划画布。</p>
        <el-radio-group v-model="planningHandoffRouteId" class="planning-route-options">
          <el-radio value="__new__" border>
            <span class="route-option-copy"><strong>新建路线</strong><small>创建空白路线并从该地图开始标注</small></span>
          </el-radio>
          <el-radio v-for="routeOption in siteRoutes" :key="routeOption.id" :value="routeOption.id" border>
            <span class="route-option-copy"><strong>{{ routeOption.name }}</strong><small>{{ targetCount(routeOption) }} 个巡检点 · {{ routeLifecycleLabel(routeOption) }}</small></span>
          </el-radio>
        </el-radio-group>
      </div>
      <template #footer>
        <el-button :disabled="applyingPlanningHandoff" @click="planningHandoffVisible = false">取消</el-button>
        <el-button type="primary" :loading="applyingPlanningHandoff" :disabled="!planningHandoffRouteId" @click="applyPlanningHandoff">加载地图并规划</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Search } from '@element-plus/icons-vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { resourcesApi } from '@/api/resources'
import PageHeader from '@/components/PageHeader.vue'
import ListPagination from '@/components/ListPagination.vue'
import RosMapRouteEditor from '@/components/RosMapRouteEditor.vue'
import { usePermission } from '@/composables/usePermission'
import { useRouteStore } from '@/stores/route'
import { useSiteStore } from '@/stores/site'
import type { MapAsset, MapAssetUploadFiles, Route, RouteRevision } from '@/types'
import type { RouteDeployment } from '@/types/routeDeployment'
import type { PersistedRouteDraftReport, RouteDraftValidationReport, RouteExecutorDocument } from '@/types/routeExecutor'
import type { RobotHeartbeatStatus } from '@/types/robotHeartbeat'
import { applySavedRouteDraft, keepLocalDraftAfterSaveFailure, restoreRouteDraft, routePublishBlockReason, serializeRouteDocument, type DraftSaveState } from '@/utils/route/draftPersistence'
import { DEPLOYMENT_STATE_LABELS, deploymentEligibility, deploymentStateType, shortHash, shouldPollDeployment } from '@/utils/routeDeployment'
import { useRobotStore } from '@/stores/robot'
import { connectionLabel, heartbeatVisual, offlineReasonLabel } from '@/utils/robotHeartbeatStatus'
import { availableMapAssets } from '@/utils/mapAssetReview'

const siteStore = useSiteStore()
const routeStore = useRouteStore()
const { can } = usePermission()
const robotStore = useRobotStore()
const pageRoute = useRoute()
const router = useRouter()

const selectedSiteId = ref(siteStore.sites[0]?.id ?? '')
const routePage = ref(0)
const selectedRouteId = ref('')
const pendingDoc = shallowRef<RouteExecutorDocument | null>(null)
const editorInitialJson = shallowRef<RouteExecutorDocument | null>(null)
const editorRef = ref<InstanceType<typeof RosMapRouteEditor> | null>(null)
const creatingRoute = ref(false)
const creatingCopy = ref(false)
const savingRoute = ref(false)
const deletingRoute = ref(false)
const creatingRevision = ref(false)
const validatingRoute = ref(false)
const pendingMapFiles = ref<MapAssetUploadFiles | null>(null)
const draftValidation = shallowRef<(RouteDraftValidationReport | PersistedRouteDraftReport) | null>(null)
const draftState = shallowRef<PersistedRouteDraftReport | null>(null)
const draftSaveState = ref<DraftSaveState>('unsaved')
const hasUnsavedChanges = ref(false)
const persistedDocument = shallowRef<string | null>(null)
const switchingSite = ref(false)
const revisions = ref<RouteRevision[]>([])
const deployments = ref<RouteDeployment[]>([])
const deploymentRobotStatuses = ref<RobotHeartbeatStatus[]>([])
const selectedRevisionId = ref('')
const selectedDeploymentRobotId = ref('')
const deploymentLoading = ref(false)
const creatingDeployment = ref(false)
const deploymentError = ref('')
const reconcilingDeploymentId = ref('')
let deploymentLoadedRouteId = ''
let deploymentLoadingRouteId = ''
const mapAssets = ref<MapAsset[]>([])
const mapAssetsLoading = ref(false)
const mapSwitching = ref(false)
const selectedMapAssetId = ref('')
const planningHandoffVisible = ref(false)
const planningHandoffAsset = shallowRef<MapAsset | null>(null)
const planningHandoffRouteId = ref('')
const applyingPlanningHandoff = ref(false)
const initialLoading = ref(false)
const initialLoadError = ref('')
const initializing = ref(false)
let initializeRequest = 0
const routeKeyword = ref('')
const routeStatusFilter = ref<'all' | 'draft' | 'published'>('all')
const routeSort = ref<'time' | 'name'>('time')
const bottomPanels = ref<string[]>(['validation'])

const siteRoutes = computed<Route[]>(() => routeStore.getRoutesBySite(selectedSiteId.value))
const filteredSiteRoutes = computed(() => {
  const keyword = routeKeyword.value.trim().toLowerCase()
  return [...siteRoutes.value]
    .filter((route) => !keyword || route.name.toLowerCase().includes(keyword))
    .filter((route) => routeStatusFilter.value === 'all' || (routeStatusFilter.value === 'published' ? routeLifecycleLabel(route) === '已发布' : routeLifecycleLabel(route) !== '已发布'))
    .sort((left, right) => routeSort.value === 'name' ? left.name.localeCompare(right.name, 'zh-CN') : right.createdAt.localeCompare(left.createdAt))
})
const currentRoute = computed<Route | null>(() => siteRoutes.value.find((route) => route.id === selectedRouteId.value) ?? null)
const availableAssets = computed(() => availableMapAssets(mapAssets.value, selectedSiteId.value))
const effectiveMapAssetId = computed(() => selectedMapAssetId.value || draftState.value?.mapAssetId || currentRoute.value?.mapId)
const draftSaveLabel = computed(() => ({ unsaved: '未保存', saving: '保存中', saved: '已保存', failed: '保存失败' })[draftSaveState.value])
const publishBlockReason = computed(() => routePublishBlockReason(Boolean(currentRoute.value), hasUnsavedChanges.value, draftState.value))
const canCreateRevision = computed(() => Boolean(can('route:edit') && !publishBlockReason.value))
const currentRouteSiteName = computed(() => currentRoute.value ? siteStore.getSiteById(currentRoute.value.siteId)?.name ?? currentRoute.value.siteId : '-')
const currentHandoffSiteName = computed(() => planningHandoffAsset.value ? siteStore.getSiteById(planningHandoffAsset.value.siteId)?.name ?? planningHandoffAsset.value.siteId : '-')
const currentSavedAt = computed(() => draftState.value?.draft?.updatedAt ? `最近保存 ${formatTime(draftState.value.draft.updatedAt)}` : '尚未保存')
const validationLabel = computed(() => {
  if (!draftValidation.value) return '待校验'
  if (draftValidation.value.publishable) return '已通过'
  return draftValidation.value.valid ? '待完善' : '有错误'
})
const validationTone = computed(() => draftValidation.value?.publishable ? 'is-success' : draftValidation.value?.valid ? 'is-warning' : 'is-muted')
const workflowSteps = [
  { title: '地图准备', description: '地图已上传' },
  { title: '路线标注', description: '设置起点与巡检点' },
  { title: '参数配置', description: '配置执行参数' },
  { title: '发布校验', description: '检查路线与配置' },
  { title: '发布部署', description: '发布到机器人' },
]
const workflowStage = computed(() => {
  if (revisions.value.length) return 5
  if (draftValidation.value?.checkedAt && !hasUnsavedChanges.value && draftSaveState.value === 'saved') return 4
  if (draftSaveState.value === 'saved') return 3
  if (effectiveMapAssetId.value || pendingMapFiles.value) return 2
  return 1
})
const currentSiteRobots = computed(() => deploymentRobotStatuses.value.flatMap((status) => {
  const robot = robotStore.getRobotById(status.robotId)
  if (!robot || robot.siteId !== currentRoute.value?.siteId) return []
  return [{
    id: status.robotId,
    name: robot?.name || status.displayName || status.robotId,
    model: robot.model,
    serialNo: robot.serialNo || status.serialNo,
    platformStatus: robot.status,
    status,
    eligibility: deploymentEligibility(status, true),
  }]
}))
const selectedDeploymentRobot = computed(() => currentSiteRobots.value.find((robot) => robot.id === selectedDeploymentRobotId.value) ?? null)
const canCreateDeployment = computed(() => Boolean(
  can('task:dispatch') && selectedRevisionId.value && selectedDeploymentRobot.value?.eligibility.eligible && !creatingDeployment.value,
))

watch(
  () => siteStore.sites.map((site) => site.id),
  (ids) => {
    if (ids.length > 0 && !ids.includes(selectedSiteId.value)) {
      selectedSiteId.value = ids[0]
    }
  },
  { immediate: true },
)

watch(
  siteRoutes,
  (routes) => {
    if (initializing.value) return
    if (routes.length && !routes.some((route) => route.id === selectedRouteId.value)) {
      if (!switchingSite.value) void selectRoute(routes[0].id)
    } else if (!routes.length) {
      selectedRouteId.value = ''
      pendingDoc.value = null
      pendingMapFiles.value = null
    }
  },
  { immediate: true },
)

watch(selectedSiteId, (siteId) => {
  if (!siteId) {
    mapAssets.value = []
    return
  }
  void loadAvailableMapAssets(siteId)
}, { immediate: true })

watch(
  [selectedRouteId, () => bottomPanels.value.includes('deployment')],
  ([routeId, deploymentOpen]) => {
    if (routeId && deploymentOpen) void loadDeploymentData(routeId)
  },
)

function targetCount(route: Route) {
  if (typeof route.targetCount === 'number') return route.targetCount
  if (Array.isArray(route.executorJson?.targets)) return route.executorJson.targets.length
  return Array.isArray(route.checkpoints) ? route.checkpoints.length : 0
}

function routeLifecycleLabel(route: Route) {
  if (route.published || (route.id === selectedRouteId.value && revisions.value.length)) return '已发布'
  return route.configured || route.executorJson ? '草稿' : '未配置'
}

function formatRouteTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '更新时间未知'
  return `${date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })} ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
}

async function initializeRoutePlan() {
  const requestId = ++initializeRequest
  initialLoading.value = true
  initialLoadError.value = ''
  initializing.value = true
  routePage.value = 0
  selectedRouteId.value = ''
  routeStore.clear()
  try {
    await siteStore.loadSites()
    if (requestId !== initializeRequest) return

    const handoffSiteId = queryText(pageRoute.query.siteId)
    const handoffMapAssetId = queryText(pageRoute.query.mapAssetId)
    if (handoffMapAssetId && !handoffSiteId) throw new Error('路线规划链接缺少站点信息，请从建图审核页重新进入')
    if (handoffSiteId && !siteStore.sites.some(site => site.id === handoffSiteId)) throw new Error('目标地图所属站点不存在或当前账号不可访问')

    selectedSiteId.value = handoffSiteId || siteStore.sites[0]?.id || ''
    if (!selectedSiteId.value) return

    const applied = await routeStore.load(selectedSiteId.value, { page: 0, size: 20 })
    if (!applied || requestId !== initializeRequest) return

    const firstRouteId = siteRoutes.value[0]?.id ?? ''
    selectedRouteId.value = firstRouteId
    initialLoading.value = false
    await loadDraft(firstRouteId)
    if (handoffMapAssetId) await preparePlanningHandoff(handoffSiteId, handoffMapAssetId)
  } catch (error) {
    if (requestId === initializeRequest) {
      initialLoadError.value = errorMessage(error, '请检查网络连接、登录状态和后端服务')
      if (pageRoute.query.mapAssetId) clearPlanningHandoffQuery()
    }
  } finally {
    if (requestId === initializeRequest) {
      initializing.value = false
      initialLoading.value = false
    }
  }
}

async function onSiteChange() {
  const previousSiteId = routeStore.getRouteById(selectedRouteId.value)?.siteId ?? selectedSiteId.value
  switchingSite.value = true
  try {
    if (!(await confirmDiscardChanges())) {
      selectedSiteId.value = previousSiteId
      return
    }
    routePage.value = 0
    const applied = await routeStore.load(selectedSiteId.value, { page: 0, size: 20 })
    if (!applied) return
    selectedRouteId.value = siteRoutes.value[0]?.id ?? ''
    await loadDraft(selectedRouteId.value)
  } finally {
    switchingSite.value = false
  }
}

async function loadRoutePage(page: number) {
  if (!(await confirmDiscardChanges())) return
  routePage.value = page
  const applied = await routeStore.load(selectedSiteId.value, { page, size: 20 })
  if (!applied) return
}

async function selectRoute(id: string) {
  if (id === selectedRouteId.value) return true
  if (!(await confirmDiscardChanges())) return false
  selectedRouteId.value = id
  await loadDraft(id)
  return true
}

async function loadDraft(routeId: string) {
  pendingMapFiles.value = null
  selectedMapAssetId.value = ''
  pendingDoc.value = null
  editorInitialJson.value = null
  draftValidation.value = null
  draftState.value = null
  persistedDocument.value = null
  hasUnsavedChanges.value = false
  draftSaveState.value = 'unsaved'
  revisions.value = []
  deployments.value = []
  selectedRevisionId.value = ''
  selectedDeploymentRobotId.value = ''
  deploymentError.value = ''
  deploymentLoadedRouteId = ''
  if (!routeId) {
    return
  }
  try {
    const [state] = await Promise.all([
      resourcesApi.getRouteDraft(routeId),
      routeStore.loadOne(routeId),
    ])
    if (routeId !== selectedRouteId.value) return
    draftState.value = state
    selectedMapAssetId.value = state.mapAssetId || routeStore.getRouteById(routeId)?.mapId || ''
    draftValidation.value = state
    const restored = restoreRouteDraft(state, routeStore.getRouteById(routeId)?.executorJson ?? null)
    pendingDoc.value = restored.document
    editorInitialJson.value = restored.document
    persistedDocument.value = restored.persistedDocument
    draftSaveState.value = restored.state
    hasUnsavedChanges.value = false
  } catch (error) {
    if (routeId !== selectedRouteId.value) return
    pendingDoc.value = routeStore.getRouteById(routeId)?.executorJson ?? null
    selectedMapAssetId.value = routeStore.getRouteById(routeId)?.mapId || ''
    editorInitialJson.value = pendingDoc.value
    draftSaveState.value = 'failed'
    ElMessage.error(errorMessage(error, '草稿加载失败'))
  }
}

async function loadAvailableMapAssets(siteId: string) {
  mapAssetsLoading.value = true
  try {
    const assets = await resourcesApi.listMapAssets({ status: 'AVAILABLE', siteId })
    mapAssets.value = availableMapAssets(assets, siteId)
  } catch (error) {
    mapAssets.value = []
    ElMessage.error(errorMessage(error, '可用地图列表加载失败'))
  } finally {
    mapAssetsLoading.value = false
  }
}

async function onMapAssetChange(value: unknown) {
  const mapAssetId = typeof value === 'string' ? value : ''
  if (mapAssetId) await applyMapAssetSelection(mapAssetId)
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

async function createRoute() {
  if (creatingRoute.value || savingRoute.value) return null
  if (!(await confirmDiscardChanges())) return null
  creatingRoute.value = true
  try {
    const siteId = selectedSiteId.value
    const route = await routeStore.createRoute(siteId, `巡检路线 ${siteRoutes.value.length + 1}`)
    routePage.value = 0
    try {
      const applied = await routeStore.load(siteId, { page: 0, size: 20 })
      if (!applied || selectedSiteId.value !== siteId) return
      routeStore.ensureRoute(route)
    } catch (error) {
      if (selectedSiteId.value !== siteId) return
      ElMessage.warning(errorMessage(error, '路线已创建，但列表刷新失败，请稍后重试'))
    }
    selectedRouteId.value = route.id
    await loadDraft(route.id)
    ElMessage.success('路线已创建，请加载 YAML/PGM 地图并开始标注')
    return route
  } catch (error) {
    ElMessage.error(errorMessage(error, '路线创建失败'))
    return null
  } finally {
    creatingRoute.value = false
  }
}

function onEditorChange(doc: RouteExecutorDocument) {
  pendingDoc.value = doc
  draftValidation.value = null
  hasUnsavedChanges.value = serializeRouteDocument(doc) !== persistedDocument.value
  if (hasUnsavedChanges.value) draftSaveState.value = 'unsaved'
}

function onMapFilesChange(files: MapAssetUploadFiles) {
  pendingMapFiles.value = files
  selectedMapAssetId.value = ''
  hasUnsavedChanges.value = true
  draftSaveState.value = 'unsaved'
}

async function saveDraft() {
  const route = currentRoute.value
  const document = pendingDoc.value
  if (!route || !document) {
    ElMessage.warning('请先在地图上标注路线')
    return
  }
  const annotationProblems = editorRef.value?.validateForExport() ?? []
  if (annotationProblems.length) {
    ElMessage.error(`路线标注未通过安全检查：${annotationProblems.join('；')}`)
    return
  }
  if (!effectiveMapAssetId.value && !pendingMapFiles.value) {
    ElMessage.warning('请先导入完整的 YAML/PGM 地图')
    return
  }
  if (savingRoute.value) return
  savingRoute.value = true
  draftSaveState.value = 'saving'
  let uploadedAsset: MapAsset | null = null
  try {
    if (pendingMapFiles.value) {
      const form = new FormData()
      form.append('siteId', route.siteId)
      form.append('yaml', pendingMapFiles.value.yaml)
      form.append('pgm', pendingMapFiles.value.pgm)
      uploadedAsset = await resourcesApi.uploadMapAsset(form)
    }
    const mapId = uploadedAsset?.id ?? effectiveMapAssetId.value
    if (!mapId) throw new Error('地图资产上传失败')
    const saved = await resourcesApi.saveRouteDraft(
      route.id,
      document,
      draftState.value?.draft?.version,
      mapId,
    )
    const normalizedDocument = applySavedRouteDraft(saved)
    await routeStore.saveExecutorRoute(route.id, normalizedDocument, mapId)
    if (selectedRouteId.value !== route.id) return
    draftState.value = saved
    draftValidation.value = saved
    pendingDoc.value = normalizedDocument
    editorInitialJson.value = normalizedDocument
    persistedDocument.value = serializeRouteDocument(normalizedDocument)
    pendingMapFiles.value = null
    selectedMapAssetId.value = mapId
    void loadAvailableMapAssets(route.siteId)
    hasUnsavedChanges.value = false
    draftSaveState.value = 'saved'
    ElMessage[saved.publishable ? 'success' : 'warning'](saved.publishable ? '草稿已保存，可创建路线修订' : '草稿已保存，但存在 ERROR，暂不可发布')
  } catch (error) {
    draftSaveState.value = 'failed'
    pendingDoc.value = keepLocalDraftAfterSaveFailure(pendingDoc.value)
    if (uploadedAsset) {
      try {
        await resourcesApi.removeMapAsset(uploadedAsset.id)
      } catch {
        // 请求超时后资产可能已被草稿引用，交由后端引用保护处理。
      }
    }
    ElMessage.error(errorMessage(error, '草稿保存失败'))
  } finally {
    savingRoute.value = false
  }
}

async function copyRoute() {
  const sourceRoute = currentRoute.value
  if (!sourceRoute || creatingCopy.value || savingRoute.value) return
  if (pendingMapFiles.value) {
    ElMessage.warning('当前地图尚未保存，请先保存草稿再复制路线')
    return
  }
  creatingCopy.value = true
  try {
    const siteId = sourceRoute.siteId
    const copyName = `${sourceRoute.name} 副本`
    const created = await routeStore.createRoute(siteId, copyName, sourceRoute.description)
    const sourceDocument = pendingDoc.value ?? sourceRoute.executorJson ?? null
    const mapId = effectiveMapAssetId.value

    if (sourceDocument && mapId) {
      const copiedDocument = JSON.parse(JSON.stringify(sourceDocument)) as RouteExecutorDocument
      copiedDocument.active_route_id = created.id
      if (copiedDocument.routes[0]) {
        copiedDocument.routes[0].id = created.id
        copiedDocument.routes[0].name = copyName
      }
      const saved = await resourcesApi.saveRouteDraft(created.id, copiedDocument, undefined, mapId)
      await routeStore.saveExecutorRoute(created.id, applySavedRouteDraft(saved), mapId)
    }

    routePage.value = 0
    try {
      const applied = await routeStore.load(siteId, { page: 0, size: 20 })
      if (!applied || selectedSiteId.value !== siteId) return
      routeStore.ensureRoute(created)
    } catch (error) {
      ElMessage.warning(errorMessage(error, '路线已复制，但列表刷新失败，请稍后重试'))
    }
    selectedRouteId.value = created.id
    await loadDraft(created.id)
    ElMessage.success('路线已复制')
  } catch (error) {
    ElMessage.error(errorMessage(error, '复制路线失败'))
  } finally {
    creatingCopy.value = false
  }
}

function openRouteImport() {
  editorRef.value?.openRouteImport()
}

function queryText(value: unknown) {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

async function preparePlanningHandoff(siteId: string, mapAssetId: string) {
  const asset = await requireUsableMapAsset(mapAssetId, siteId)
  mapAssets.value = availableMapAssets([...mapAssets.value.filter(item => item.id !== asset.id), asset], siteId)
  planningHandoffAsset.value = asset
  planningHandoffRouteId.value = '__new__'
  planningHandoffVisible.value = true
}

function clearPlanningHandoffQuery() {
  if (!pageRoute.query.siteId && !pageRoute.query.mapAssetId) return
  const query = { ...pageRoute.query }
  delete query.siteId
  delete query.mapAssetId
  void router.replace({ query })
}

async function applyPlanningHandoff() {
  const asset = planningHandoffAsset.value
  if (!asset || !planningHandoffRouteId.value || applyingPlanningHandoff.value) return
  applyingPlanningHandoff.value = true
  try {
    if (planningHandoffRouteId.value === '__new__') {
      const created = await createRoute()
      if (!created) return
    } else if (!(await selectRoute(planningHandoffRouteId.value))) {
      return
    }
    await nextTick()
    const applied = await applyMapAssetSelection(asset.id)
    if (!applied && selectedMapAssetId.value !== asset.id) return
    planningHandoffVisible.value = false
    ElMessage.success('审核地图已加载，可以开始路线标注')
  } finally {
    applyingPlanningHandoff.value = false
  }
}

async function requireUsableMapAsset(mapAssetId: string, siteId: string) {
  const asset = await resourcesApi.getMapAsset(mapAssetId)
  if (asset.status !== 'AVAILABLE') throw new Error('目标地图已不再是审核通过状态，请返回建图审核页确认')
  if (asset.siteId !== siteId) throw new Error('目标地图不属于当前站点，已拒绝加载')
  if (asset.filesReady === false) throw new Error('目标地图文件不完整，请让机器人重新上传')
  return asset
}

async function applyMapAssetSelection(mapAssetId: string) {
  if (!currentRoute.value) {
    ElMessage.warning('请先选择或新建路线')
    return false
  }
  if (mapAssetId === selectedMapAssetId.value) return true
  mapSwitching.value = true
  try {
    const asset = await requireUsableMapAsset(mapAssetId, currentRoute.value.siteId)
    if (!(await confirmUnsavedMapSwitch())) return false
    const annotationMode = await chooseAnnotationModeForMapSwitch()
    if (!annotationMode) return false
    if (annotationMode === 'clear') editorRef.value?.clearRouteAnnotations()

    mapAssets.value = availableMapAssets([...mapAssets.value.filter(item => item.id !== asset.id), asset], currentRoute.value.siteId)
    pendingMapFiles.value = null
    selectedMapAssetId.value = asset.id
    draftValidation.value = null
    hasUnsavedChanges.value = true
    draftSaveState.value = 'unsaved'
    ElMessage.info(`正在加载地图 ${asset.yamlName}`)
    return true
  } catch (error) {
    ElMessage.error(errorMessage(error, '地图加载前校验失败'))
    return false
  } finally {
    mapSwitching.value = false
  }
}

async function confirmUnsavedMapSwitch() {
  if (!hasUnsavedChanges.value) return true
  try {
    await ElMessageBox.confirm(
      '当前路线存在未保存修改。切换地图会继续修改本地草稿，请确认是否继续。',
      '未保存的路线',
      { type: 'warning', confirmButtonText: '继续切换', cancelButtonText: '暂不切换' },
    )
    return true
  } catch {
    return false
  }
}

async function chooseAnnotationModeForMapSwitch(): Promise<'clear' | 'keep' | null> {
  if (!editorRef.value?.hasRouteAnnotations()) return 'clear'
  try {
    await ElMessageBox.confirm(
      '现有起点、巡检点和禁行区坐标基于旧地图。清空后更安全；如确认两张地图坐标系完全一致，也可以保留。',
      '处理已有地图标注',
      {
        type: 'warning',
        distinguishCancelAndClose: true,
        closeOnClickModal: false,
        confirmButtonText: '清空并切换',
        cancelButtonText: '保留坐标',
      },
    )
    return 'clear'
  } catch (action) {
    return action === 'cancel' ? 'keep' : null
  }
}

async function validateDraft() {
  if (!currentRoute.value || validatingRoute.value) return
  if (hasUnsavedChanges.value) {
    ElMessage.warning('请先保存当前草稿，再执行发布校验')
    return
  }
  validatingRoute.value = true
  try {
    const check = await resourcesApi.getRouteDraftCheck(currentRoute.value.id)
    draftState.value = check
    draftValidation.value = check
    ElMessage[check.publishable ? 'success' : 'warning'](check.publishable ? '发布检查已通过' : '发布检查未通过，请查看底部检查结果')
    if (!bottomPanels.value.includes('validation')) bottomPanels.value.push('validation')
  } catch (error) {
    ElMessage.error(errorMessage(error, '发布检查失败'))
  } finally {
    validatingRoute.value = false
  }
}

function handleMoreCommand(command: string) {
  if (command === 'revision') {
    void createRevision()
  } else if (command === 'export') {
    editorRef.value?.downloadJson()
  } else if (command === 'delete') {
    void deleteRoute()
  }
}

async function deleteRoute() {
  if (!currentRoute.value) return
  try {
    await ElMessageBox.confirm('确定删除该路线？', '确认', { type: 'warning' })
  } catch {
    return
  }
  deletingRoute.value = true
  try {
    const result = await routeStore.removeRoute(currentRoute.value.id)
    const nextRouteId = siteRoutes.value[0]?.id ?? ''
    selectedRouteId.value = nextRouteId
    await loadDraft(nextRouteId)
    ElMessage.success(result.archived ? '路线已归档，历史任务和发布记录已保留' : '路线已删除')
  } catch (error) {
    ElMessage.error(errorMessage(error, '路线删除失败'))
  } finally {
    deletingRoute.value = false
  }
}

async function createRevision() {
  if (!currentRoute.value || creatingRevision.value) return
  if (!canCreateRevision.value) {
    ElMessage.warning(publishBlockReason.value || '草稿尚不可发布')
    return
  }
  creatingRevision.value = true
  try {
    const check = await resourcesApi.getRouteDraftCheck(currentRoute.value.id)
    draftState.value = check
    draftValidation.value = check
    if (!check.publishable) {
      ElMessage.error('发布前检查未通过，请处理 ERROR 或地图身份不一致的问题')
      return
    }
    const revision = await resourcesApi.createRouteRevision(currentRoute.value.id)
    await loadDeploymentData(currentRoute.value.id, true)
    selectedRevisionId.value = revision.id
    ElMessage.success(`已创建路线修订 r${revision.revisionNo}`)
  } catch (error) {
    ElMessage.error(errorMessage(error, '创建路线修订失败'))
  } finally {
    creatingRevision.value = false
  }
}

async function loadDeploymentData(routeId: string, force = false) {
  if (!routeId || (deploymentLoadedRouteId === routeId && !force) || deploymentLoadingRouteId === routeId) return
  deploymentLoadingRouteId = routeId
  deploymentLoading.value = true
  deploymentError.value = ''
  try {
    const [loadedRevisions, statusPage] = await Promise.all([
      resourcesApi.listRouteRevisions(routeId),
      resourcesApi.listRobotHeartbeatStatus({ size: 100, sort: 'displayName', direction: 'asc' }),
      robotStore.robots.length ? Promise.resolve() : robotStore.load(),
    ])
    if (routeId !== selectedRouteId.value) return
    revisions.value = loadedRevisions
    deploymentRobotStatuses.value = statusPage.items
    if (!loadedRevisions.some((revision) => revision.id === selectedRevisionId.value)) {
      selectedRevisionId.value = loadedRevisions[0]?.id ?? ''
    }
    const groups = await Promise.all(loadedRevisions.map((revision) => resourcesApi.listRouteDeployments(revision.id)))
    if (routeId !== selectedRouteId.value) return
    deployments.value = groups.flat().sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    deploymentLoadedRouteId = routeId
  } catch (error) {
    if (routeId === selectedRouteId.value) deploymentError.value = errorMessage(error, '无法加载路线部署信息')
  } finally {
    if (deploymentLoadingRouteId === routeId) deploymentLoadingRouteId = ''
    if (routeId === selectedRouteId.value) deploymentLoading.value = false
  }
}

async function createDeployment() {
  const revisionId = selectedRevisionId.value
  const robot = selectedDeploymentRobot.value
  if (!revisionId || !robot?.eligibility.eligible || creatingDeployment.value) {
    ElMessage.warning(robot?.eligibility.reason || '请选择可部署的机器人和路线修订')
    return
  }
  creatingDeployment.value = true
  deploymentError.value = ''
  try {
    const idempotencyKey = `route-deploy:${revisionId}:${robot.id}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`
    const deployment = await resourcesApi.createRouteDeployment(revisionId, robot.id, idempotencyKey)
    deployments.value = [deployment, ...deployments.value.filter((item) => item.id !== deployment.id)]
    ElMessage.success('部署请求已提交，正在由后台同步到 Bridge')
  } catch (error) {
    deploymentError.value = errorMessage(error, '部署请求失败')
    ElMessage.error(deploymentError.value)
  } finally {
    creatingDeployment.value = false
  }
}

function canManualReconcile(deployment: RouteDeployment) {
  return deployment.state === 'UNKNOWN' && !deployment.nextReconcileAt
}

async function reconcileDeployment(deployment: RouteDeployment) {
  if (!canManualReconcile(deployment) || reconcilingDeploymentId.value) return
  try {
    await ElMessageBox.confirm(
      '将使用原部署 ID 再次向 Bridge 对账。不会删除部署记录，也不会跳过路线和地图哈希校验。',
      '重新对账',
      { type: 'warning', confirmButtonText: '开始对账', cancelButtonText: '取消' },
    )
  } catch {
    return
  }

  reconcilingDeploymentId.value = deployment.id
  deploymentError.value = ''
  try {
    const updated = await resourcesApi.reconcileRouteDeployment(deployment.id)
    deployments.value = deployments.value.map((item) => item.id === updated.id ? updated : item)
    ElMessage.success('已重新安排对账，正在由后台同步到 Bridge')
  } catch (error) {
    deploymentError.value = errorMessage(error, '重新对账失败')
    ElMessage.error(deploymentError.value)
  } finally {
    reconcilingDeploymentId.value = ''
  }
}

async function refreshDeploymentDetails() {
  if (!deployments.value.some((deployment) => shouldPollDeployment(deployment.state))) return
  try {
    const refreshed = await Promise.all(deployments.value.map((deployment) =>
      shouldPollDeployment(deployment.state) ? resourcesApi.getRouteDeployment(deployment.id) : Promise.resolve(deployment),
    ))
    deployments.value = refreshed.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  } catch (error) {
    deploymentError.value = errorMessage(error, '部署状态刷新失败')
  }
}

function deploymentStateLabel(state: RouteDeployment['state']) {
  return DEPLOYMENT_STATE_LABELS[state]
}

function revisionLabel(revisionId: string) {
  const revision = revisions.value.find((item) => item.id === revisionId)
  return revision ? `r${revision.revisionNo}` : revisionId
}

function robotName(robotId: string) {
  return robotStore.getRobotById(robotId)?.name || deploymentRobotStatuses.value.find((item) => item.robotId === robotId)?.displayName || robotId
}

function formatTime(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString('zh-CN', { hour12: false })
}

function mapAssetTimeLabel(asset: MapAsset) {
  const value = asset.capturedAt || asset.createdAt
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  const prefix = asset.capturedAt ? '建图' : '上传'
  const time = date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return `${prefix} ${time}`
}

async function confirmDiscardChanges() {
  if (!hasUnsavedChanges.value) return true
  try {
    await ElMessageBox.confirm('当前路线有未保存的本地编辑，是否放弃？', '未保存的草稿', { type: 'warning' })
    return true
  } catch {
    return false
  }
}

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasUnsavedChanges.value) return
  event.preventDefault()
  event.returnValue = ''
}

let deploymentPollTimer: number | undefined

function startDeploymentPolling() {
  if (deploymentPollTimer) return
  deploymentPollTimer = window.setInterval(() => void refreshDeploymentDetails(), 5000)
}

function stopDeploymentPolling() {
  if (!deploymentPollTimer) return
  window.clearInterval(deploymentPollTimer)
  deploymentPollTimer = undefined
}

onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  startDeploymentPolling()
  void initializeRoutePlan()
})
onActivated(startDeploymentPolling)
onDeactivated(stopDeploymentPolling)
onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopDeploymentPolling()
})
onBeforeRouteLeave(() => confirmDiscardChanges())
</script>

<style scoped>
.site-select {
  width: 220px;
}

.planning-handoff {
  display: grid;
  gap: 16px;
}

.planning-handoff-map {
  min-width: 0;
  padding: 14px;
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  border: 1px solid #cfe0d9;
  border-left: 4px solid #0b9a61;
  border-radius: 6px;
  background: #f5faf8;
}

.planning-handoff-map > span {
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: #173f4a;
  color: #fff;
  font-size: 21px;
}

.planning-handoff-map small,
.planning-handoff-map strong,
.planning-handoff-map p,
.route-option-copy strong,
.route-option-copy small {
  display: block;
}

.planning-handoff-map small {
  color: #6e817b;
  font-size: 11px;
}

.planning-handoff-map strong {
  margin-top: 2px;
  overflow: hidden;
  color: #163942;
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.planning-handoff-map p {
  margin: 3px 0 0;
  color: #687d78;
  font-size: 11px;
}

.planning-handoff-intro {
  margin: 0;
  color: #65758a;
  font-size: 13px;
}

.planning-route-options {
  max-height: 310px;
  display: grid;
  gap: 8px;
  overflow-y: auto;
}

.planning-route-options :deep(.el-radio.is-bordered) {
  width: 100%;
  height: auto;
  min-height: 58px;
  margin: 0;
  padding: 10px 14px;
  align-items: center;
  border-radius: 6px;
}

.planning-route-options :deep(.el-radio__label) {
  min-width: 0;
  flex: 1;
}

.route-option-copy strong {
  overflow: hidden;
  color: #263b54;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.route-option-copy small {
  margin-top: 3px;
  color: #8290a2;
  font-size: 11px;
}

.workspace-card :deep(.el-card__body) {
  padding: 0;
}

.route-workspace {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  min-height: 560px;
}

.route-nav {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 12px;
  border-right: 1px solid var(--pi-border-soft);
  background: #fafbfc;
}

.nav-search {
  flex-shrink: 0;
}

.nav-list {
  flex: 1;
  min-height: 120px;
  max-height: 480px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s;
}

.nav-item:hover:not(:disabled) {
  background: #eef2f8;
}

.nav-item.active {
  background: #e6f4ff;
}

.nav-item.active .nav-name {
  color: var(--pi-primary);
  font-weight: 700;
}

.nav-item:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.nav-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.nav-dot.ok {
  background: #12b76a;
}

.nav-dot.idle {
  background: #c0c4cc;
}

.nav-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--pi-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-badge {
  flex-shrink: 0;
  min-width: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #eef2f8;
  color: var(--pi-muted);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}

.nav-item.active .nav-badge {
  background: #d6e4ff;
  color: var(--pi-primary);
}

.nav-empty {
  padding: 16px 8px;
  font-size: 12px;
  color: var(--pi-muted);
  text-align: center;
}

.route-nav :deep(.el-pagination) {
  margin-top: auto;
  justify-content: center;
  flex-wrap: wrap;
}

.route-main {
  padding: 16px 18px 18px;
  min-width: 0;
}

.route-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 12px 20px;
  margin-bottom: 14px;
}

.toolbar-info {
  flex: 1;
  min-width: 180px;
}

.toolbar-info h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--pi-text);
}

.toolbar-info p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--pi-muted);
}

.toolbar-tags {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
}

.toolbar-actions :deep(.action-btn) {
  margin: 0;
  padding: 5px 12px;
  height: 28px;
  border-radius: 6px;
  font-weight: 500;
}

.toolbar-actions :deep(.action-submit) {
  background: #f6ffed;
  border-color: #b7eb8f;
  color: #52c41a;
}

.toolbar-actions :deep(.action-detail) {
  background: #e6f4ff;
  border-color: #91caff;
  color: #1677ff;
}

.toolbar-actions :deep(.action-danger) {
  background: #fff1f0;
  border-color: #ffa39e;
  color: #f5222d;
}

.map-asset-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid var(--pi-border-soft);
  border-radius: 10px;
  background: linear-gradient(100deg, #f8fafc, #f0f5fa);
}

.map-asset-info strong,
.map-asset-info small {
  display: block;
}

.map-asset-info strong {
  color: var(--pi-text);
  font-size: 14px;
}

.map-asset-info small {
  margin-top: 2px;
  color: var(--pi-muted);
  font-size: 12px;
}

.map-kicker {
  display: block;
  margin-bottom: 2px;
  color: #0b8b9c;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.map-asset-select {
  width: min(420px, 48%);
}

.editor-shell {
  border: 1px solid var(--pi-border-soft);
  border-radius: 10px;
  overflow: hidden;
  background: #fff;
}

.bottom-panels {
  margin-top: 14px;
  border: 1px solid var(--pi-border-soft);
  border-radius: 10px;
  overflow: hidden;
}

.bottom-panels :deep(.el-collapse-item__header) {
  padding: 0 14px;
  height: 46px;
  background: #fafbfc;
  border-bottom-color: var(--pi-border-soft);
}

.bottom-panels :deep(.el-collapse-item__wrap) {
  border-bottom: none;
}

.bottom-panels :deep(.el-collapse-item__content) {
  padding: 14px 16px 16px;
}

.panel-title {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.panel-meta {
  margin-left: auto;
  color: var(--pi-muted);
  font-size: 12px;
  font-weight: 400;
}

.deployment-controls {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-bottom: 12px;
}

.deployment-select {
  width: min(290px, 42%);
}

.deployment-alert {
  margin-bottom: 12px;
}

.site-robot-list {
  display: grid;
  gap: 8px;
  margin-bottom: 12px;
}

.site-robot-item {
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--pi-border-soft);
  border-radius: 8px;
  background: #fbfdff;
}

.site-robot-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.site-robot-heading strong,
.site-robot-heading span {
  display: block;
}

.site-robot-heading span,
.site-robot-details dt {
  margin-top: 3px;
  color: var(--pi-muted);
  font-size: 13px;
}

.site-robot-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.site-robot-details {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px 16px;
  margin: 0;
}

.site-robot-details div {
  min-width: 0;
}

.site-robot-details dt,
.site-robot-details dd {
  margin: 0;
}

.site-robot-details dd {
  overflow: hidden;
  color: var(--pi-text);
  font-size: 13px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-robot-diagnostic {
  grid-column: 1 / -1;
}

.site-robot-diagnostic dd {
  white-space: normal;
}

.deployment-diagnosis-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-bottom: 4px;
}

.deployment-table code,
.deployment-identity span,
.deployment-table small {
  display: block;
  color: var(--pi-muted);
  font-size: 12px;
}

.deployment-table code + code {
  margin-top: 4px;
}

.deployment-identity strong {
  color: var(--pi-text);
}

.deployment-error {
  color: #c45656;
  line-height: 1.45;
}

.validation-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 8px 10px;
  border: 1px solid #f3d19e;
  border-radius: 8px;
  color: #b88230;
  background: #fdf6ec;
}

.validation-summary.is-publishable {
  border-color: #d1edc4;
  color: #529b2e;
  background: #f0f9eb;
}

.validation-summary > .el-icon {
  flex: 0 0 auto;
  font-size: 22px;
}

.validation-summary strong,
.validation-summary span {
  display: block;
}

.validation-summary strong {
  color: var(--pi-text);
  font-size: 14px;
}

.validation-summary span {
  margin-top: 2px;
  color: #606266;
  font-size: 12px;
  line-height: 1.5;
}

.validation-issues {
  display: grid;
  gap: 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.validation-issues li {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f8fafc;
  color: var(--pi-text);
}

.validation-issues code {
  color: #606266;
}

@media (max-width: 960px) {
  .route-workspace {
    grid-template-columns: 1fr;
  }

  .route-nav {
    border-right: none;
    border-bottom: 1px solid var(--pi-border-soft);
  }

  .nav-list {
    max-height: 160px;
  }

  .toolbar-actions {
    margin-left: 0;
    width: 100%;
  }

  .map-asset-bar {
    flex-direction: column;
    align-items: stretch;
  }

  .map-asset-select {
    width: 100%;
  }

  .site-robot-heading {
    flex-direction: column;
  }

  .site-robot-tags {
    justify-content: flex-start;
  }

  .site-robot-details {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .deployment-controls {
    align-items: stretch;
    flex-direction: column;
  }

  .deployment-select {
    width: 100%;
  }

  .panel-meta {
    display: none;
  }
}

/* Route planning workbench */
.route-page {
  --route-border: #dfe6ef;
  --route-border-strong: #cbd6e4;
  --route-blue: #1768e5;
  --route-text: #172b4d;
  --route-muted: #6b7f99;
  min-width: 0;
}

.route-page :deep(.page-header-wrap) {
  margin-bottom: 10px;
}

.route-page :deep(.page-header h2) {
  color: #12294b;
  font-size: 19px;
}

.load-alert {
  margin-bottom: 10px;
}

.route-context {
  display: grid;
  grid-template-columns: minmax(240px, 1.1fr) minmax(500px, 2.2fr) auto;
  align-items: stretch;
  min-height: 94px;
  margin-bottom: 8px;
  border: 1px solid var(--route-border);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(37, 60, 88, 0.04);
}

.context-identity {
  padding: 13px 18px;
  border-right: 1px solid var(--route-border);
}

.context-kicker,
.context-facts dt {
  display: block;
  margin-bottom: 6px;
  color: var(--route-muted);
  font-size: 11px;
  font-weight: 600;
}

.context-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.context-title-row h2 {
  overflow: hidden;
  margin: 0;
  color: var(--route-text);
  font-size: 17px;
  line-height: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-identity p {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 0;
  color: var(--route-muted);
  font-size: 12px;
}

.context-identity p span {
  width: 1px;
  height: 12px;
  background: var(--route-border-strong);
}

.context-facts {
  display: grid;
  grid-template-columns: minmax(240px, 1.4fr) minmax(125px, .75fr) minmax(110px, .65fr);
  min-width: 0;
  margin: 0;
}

.context-facts > div {
  min-width: 0;
  padding: 13px 18px;
  border-right: 1px solid var(--route-border);
}

.context-facts dd {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  margin: 0;
  color: var(--route-text);
  font-size: 13px;
  font-weight: 600;
}

.context-facts small {
  display: block;
  margin-top: 2px;
  color: var(--route-muted);
  font-size: 10px;
  white-space: nowrap;
}

.context-map :deep(.el-select) {
  width: 100%;
}

.context-map :deep(.el-select__wrapper) {
  min-height: 28px;
  padding-left: 0;
  border: 0;
  box-shadow: none;
  background: transparent;
}

.map-asset-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-width: 0;
  width: 100%;
}

.map-asset-option-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.map-asset-option-time {
  flex: 0 0 auto;
  color: #7a8ba3;
  font-size: 12px;
}

:global(.route-map-asset-popper) {
  min-width: min(460px, calc(100vw - 24px)) !important;
  max-width: calc(100vw - 24px);
}

.status-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  background: #94a3b8;
}

.status-dot.saved { background: #24a866; }
.status-dot.unsaved { background: #e5a01c; }
.status-dot.failed { background: #e54d5d; }
.status-dot.saving { background: #4d86df; }
.context-facts .is-success { color: #239b5c; }
.context-facts .is-warning { color: #d88910; }
.context-facts .is-muted { color: #74869d; }

.context-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 16px;
  white-space: nowrap;
}

.context-actions :deep(.el-button) {
  min-width: 74px;
  height: 34px;
  margin: 0;
  border-radius: 6px;
  font-weight: 600;
}

.route-steps {
  display: grid;
  grid-template-columns: auto minmax(24px, 1fr) auto minmax(24px, 1fr) auto minmax(24px, 1fr) auto minmax(24px, 1fr) auto;
  align-items: center;
  gap: 10px;
  max-width: 920px;
  height: 62px;
  margin: 0 auto 8px;
  padding: 0 12px;
}

.route-steps > i {
  height: 1px;
  background: #ccd7e5;
}

.route-steps > i:first-of-type {
  background: #ccd7e5;
}

.route-steps > i.is-complete {
  background: #2dac78;
}

.step {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: #7e8fa6;
}

.step > span {
  display: grid;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  place-items: center;
  border-radius: 50%;
  color: #fff;
  background: #9baac0;
  font-size: 12px;
  font-weight: 700;
}

.step div { min-width: 0; }
.step strong,
.step small { display: block; white-space: nowrap; }
.step strong { color: #52647d; font-size: 13px; }
.step small { margin-top: 2px; font-size: 10px; }
.step.is-complete > span { background: #2dac78; }
.step.is-complete strong { color: #2b465f; }
.step.is-active > span { background: var(--route-blue); box-shadow: 0 0 0 4px #e7f0ff; }
.step.is-active strong { color: #163a72; }

.workspace-card {
  border-color: var(--route-border);
  border-radius: 8px;
  box-shadow: 0 3px 12px rgba(30, 56, 85, 0.05);
}

.route-workspace {
  grid-template-columns: 270px minmax(0, 1fr);
  min-height: 600px;
}

.route-nav {
  gap: 10px;
  padding: 14px 10px 10px;
  border-right-color: var(--route-border);
  background: #fbfcfe;
}

.nav-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
  color: var(--route-text);
  font-size: 15px;
}

.nav-heading span {
  min-width: 20px;
  padding: 1px 6px;
  border-radius: 10px;
  color: #58708d;
  background: #edf2f8;
  font-size: 11px;
  text-align: center;
}

.nav-search :deep(.el-input__wrapper) {
  min-height: 32px;
  border-radius: 6px;
  box-shadow: 0 0 0 1px var(--route-border-strong) inset;
}

.nav-filters {
  display: grid;
  grid-template-columns: repeat(3, 1fr) 30px;
  gap: 4px;
}

.nav-filters button {
  min-width: 0;
  height: 26px;
  padding: 0 5px;
  border: 1px solid var(--route-border);
  border-radius: 5px;
  color: #657892;
  background: #fff;
  font-size: 12px;
  cursor: pointer;
}

.nav-filters button.active {
  border-color: #a9c9f7;
  color: var(--route-blue);
  background: #eef5ff;
  font-weight: 600;
}

.nav-list {
  max-height: none;
  gap: 3px;
}

.nav-item {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) 16px;
  align-items: start;
  gap: 8px;
  min-height: 74px;
  padding: 11px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
}

.nav-item:hover:not(:disabled) {
  border-color: #dce5f0;
  background: #f3f7fb;
}

.nav-item.active {
  border-color: #bdd5f7;
  background: #edf4ff;
}

.nav-dot { margin-top: 6px; }
.nav-content { display: grid; min-width: 0; gap: 2px; }
.nav-name { color: #243a57; font-size: 14px; line-height: 20px; }
.nav-content small,
.nav-content time { color: #71849e; font-size: 12px; line-height: 17px; }
.nav-more { margin-top: 3px; color: #8ca0bb; font-size: 14px; }
.nav-footer { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--route-border); }
.nav-footer :deep(.el-button) { width: 100%; margin: 0; border-radius: 6px; }
.nav-footer-secondary { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.nav-footer-secondary :deep(.el-button) { min-width: 0; padding-inline: 7px; font-size: 12px; }

.route-main {
  padding: 0;
  background: #fff;
}

.editor-shell {
  border: 0;
  border-radius: 0;
}

.bottom-panels {
  margin: 10px;
  border-radius: 7px;
}

.bottom-panels :deep(.el-collapse-item__header) {
  min-height: 44px;
  height: 44px;
}

:global(.danger-menu-item) { color: #df4051 !important; }

@media (max-width: 1280px) {
  .route-context {
    grid-template-columns: minmax(210px, .9fr) minmax(420px, 1.8fr);
  }

  .context-actions {
    grid-column: 1 / -1;
    min-height: 48px;
    border-top: 1px solid var(--route-border);
  }

  .route-steps { max-width: 820px; }
  .step small { display: none; }
}

@media (max-width: 960px) {
  .route-context { grid-template-columns: 1fr; }
  .context-identity { border-right: 0; border-bottom: 1px solid var(--route-border); }
  .context-facts { grid-template-columns: 1fr 1fr; }
  .context-facts > div { border-bottom: 1px solid var(--route-border); }
  .context-map { grid-column: 1 / -1; }
  .context-actions { grid-column: auto; justify-content: flex-start; flex-wrap: wrap; padding-block: 8px; }
  .route-steps { overflow-x: auto; justify-content: start; }
  .route-steps > i { min-width: 28px; }
  .route-workspace { grid-template-columns: 1fr; }
}
</style>
