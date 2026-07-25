/** 检测项类型 */
export type {
  MapAsset,
  MapAssetFiles,
  MapAssetQuery,
  MapAssetReviewInput,
  MapAssetSource,
  MapAssetStatus,
  MapAssetUploadFiles,
  MapAssetUploadInput,
} from './mapAsset'
export type { SceneAsset, SceneAssetFormat, SceneAssetKind, SceneAssetQuery, SceneAssetReviewInput, SceneAssetStatus } from './sceneAsset'

export type PresetDetectionType =
  | 'PERSON'
  | 'HELMET'
  | 'NO_HELMET'
  | 'OBSTACLE'
  | 'FIRE'
  | 'FIRE_SMOKE'
  | 'SWITCH'
  | 'SWITCH_STATE'
  | 'METER'
  | 'METER_READING'
  | 'OIL_LEAK'
  | 'FOREIGN_OBJECT'
  | 'CUSTOM'

export type DetectionType = PresetDetectionType | (string & {})

/** 路线级检测项 */
export const ROUTE_DETECTIONS: PresetDetectionType[] = ['PERSON', 'NO_HELMET', 'OBSTACLE', 'FIRE_SMOKE']

/** 检查点级检测项 */
export const CHECKPOINT_DETECTIONS: PresetDetectionType[] = [
  'SWITCH_STATE',
  'METER_READING',
  'OIL_LEAK',
  'FIRE_SMOKE',
  'FOREIGN_OBJECT',
]

export const DETECTION_LABELS: Record<string, string> = {
  PERSON: '人员检测',
  HELMET: '安全帽检测',
  NO_HELMET: '未佩戴安全帽',
  OBSTACLE: '障碍物检测',
  FIRE: '火源/烟雾检测',
  FIRE_SMOKE: '明火/烟雾风险',
  SWITCH: '开关/刀闸状态',
  SWITCH_STATE: '开关/刀闸状态',
  METER: '表计/指示灯',
  METER_READING: '表计读数',
  OIL_LEAK: '漏油检测',
  FOREIGN_OBJECT: '异物检测',
  CUSTOM: '自定义检测',
}

export const DETECTION_TARGET_LABELS: Record<string, string> = {
  PERSON: '人员',
  HELMET: '安全帽',
  NO_HELMET: '未佩戴安全帽',
  OBSTACLE: '障碍物',
  FIRE: '明火烟雾',
  FIRE_SMOKE: '明火烟雾',
  SWITCH: '刀闸开关',
  SWITCH_STATE: '刀闸开关',
  METER: '压力表',
  METER_READING: '表计读数',
  OIL_LEAK: '漏油区域',
  FOREIGN_OBJECT: '异物',
  CUSTOM: '自定义目标',
}

export const DETECTION_TYPE_OPTIONS: Array<{ value: PresetDetectionType; label: string }> = [
  { value: 'PERSON', label: '人员' },
  { value: 'HELMET', label: '安全帽目标' },
  { value: 'NO_HELMET', label: '未佩戴安全帽' },
  { value: 'FIRE', label: '火源/烟雾（兼容类型）' },
  { value: 'FIRE_SMOKE', label: '明火/烟雾' },
  { value: 'OIL_LEAK', label: '漏油' },
  { value: 'FOREIGN_OBJECT', label: '异物' },
  { value: 'OBSTACLE', label: '障碍物' },
  { value: 'SWITCH', label: '开关/刀闸（兼容类型）' },
  { value: 'SWITCH_STATE', label: '开关/刀闸状态' },
  { value: 'METER', label: '表计（兼容类型）' },
  { value: 'METER_READING', label: '表计读数' },
  { value: 'CUSTOM', label: '自定义' },
]

export type TaskStatus =
  | 'CREATED'
  | 'DISPATCHED'
  | 'STARTING'
  | 'WAITING_LOCAL_CONFIRM'
  | 'RUNNING'
  | 'PAUSING'
  | 'PAUSED'
  | 'RESUMING'
  | 'CANCELLING'
  | 'ESTOPPING'
  | 'TAKEOVER_PENDING'
  | 'MANUAL_TAKEOVER'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ESTOPPED'
  | 'START_FAILED'
  | 'FAILED'
  | 'DISCONNECTED'
  | 'RECOVERING'

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  CREATED: '已创建',
  DISPATCHED: '已下发',
  STARTING: '启动中',
  WAITING_LOCAL_CONFIRM: '等待机器人本地确认',
  RUNNING: '执行中',
  PAUSING: '暂停请求中',
  PAUSED: '已暂停',
  RESUMING: '恢复请求中',
  CANCELLING: '取消请求中',
  ESTOPPING: '急停请求中',
  TAKEOVER_PENDING: '人工接管请求中',
  MANUAL_TAKEOVER: '人工接管',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  ESTOPPED: '已急停',
  START_FAILED: '启动失败',
  FAILED: '执行失败',
  DISCONNECTED: '机器人断联',
  RECOVERING: '执行恢复中',
}

export type AlarmSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
export type AlarmMode = 'OFF' | 'ON_FINDING'
export type AlarmWorkOrderMode = 'AUTO' | 'MANUAL'
export type WorkOrderConversionStatus = 'PROCESSING' | 'WAITING_MANUAL' | 'SUCCEEDED' | 'FAILED'

export interface AlarmWorkOrderPolicy {
  id: string
  rules: Record<AlarmSeverity, AlarmWorkOrderMode>
  updatedBy?: string
  updatedAt?: string
}

export const ALARM_SEVERITY_LABELS: Record<AlarmSeverity, string> = {
  LOW: '低',
  MEDIUM: '中',
  HIGH: '高',
  CRITICAL: '紧急',
}

export interface LatLng {
  lat: number
  lng: number
  x?: number
  y?: number
  yaw?: number
}

export interface Site {
  id: string
  name: string
  address: string
  description: string
  center: LatLng
  lingbotMapId?: string
  /** 设备端建图是否已上传（由设备推送地图数据后标记） */
  deviceMapUploaded?: boolean
  createdAt: string
}

export interface Area {
  id: string
  siteId: string
  name: string
  polygon: LatLng[]
}

export interface DetectionItem {
  itemId?: string
  type: DetectionType
  name?: string
  enabled: boolean
  displayLabel: string
  prompt?: string
  threshold: number
  alarmMode?: AlarmMode
  /** Legacy fields are accepted while stored route/template data is upgraded. */
  alarmEnabled?: boolean
  alarmOnFinding?: boolean
  alarmSeverity?: AlarmSeverity
  alarmMessage?: string
}

export interface Checkpoint {
  id: string
  routeId: string
  name: string
  seq: number
  position: LatLng
  pan: number
  tilt: number
  detections: DetectionItem[]
  dwellSeconds: number
}

export interface Route {
  id: string
  siteId: string
  name: string
  description: string
  path: LatLng[]
  routeDetections: DetectionItem[]
  checkpoints: Checkpoint[]
  mapMode: '2d' | '3d'
  /** 关联的 ROS 地图资产 ID（/api/v1/map-assets） */
  mapId?: string
  /** ROS map route executor JSON (version 2). */
  executorJson?: import('@/types/routeExecutor').RouteExecutorDocument | null
  status?: 'ACTIVE' | 'ARCHIVED'
  /** List endpoint summary fields. Full route data is fetched after selection. */
  targetCount?: number
  configured?: boolean
  published?: boolean
  createdAt: string
}

export interface RouteDeletionResult {
  routeId: string
  archived: boolean
}

export interface RobotPose {
  frame?: string
  x: number
  y: number
  yaw: number
}

export interface RobotTelemetry {
  bridgeBaseUrl?: string
  bridgeReachable?: boolean
  bridgeSyncedAt?: string
  online?: boolean
  canStatus?: string
  zlacStatus?: string
  taskStatus?: string
  systemMode?: string
  mappingStatus?: 'running' | 'not_running'
  nav2Status?: 'running' | 'not_running'
  patrolState?: string
  patrolExecutorRunning?: boolean
  patrolMessage?: string
  activeRouteId?: string
  activeTargetId?: string
  lastOdomAgeSec?: number | null
  lastScanAgeSec?: number | null
  velocity?: { linear_x: number; angular_z: number }
  pose?: RobotPose
}

export interface RouteRevision {
  id: string
  routeId: string
  revisionNo: number
  contentSha256: string
  mapAssetId: string
  mapImageSha256: string
  executorJson: Record<string, unknown>
  validationReport: {
    valid: boolean
    validatedAt: string
    issues: unknown[]
    [key: string]: unknown
  }
  createdBy?: string
  createdAt: string
}

export interface Robot {
  id: string
  name: string
  model: string
  serialNo: string
  siteId?: string
  status: 'ONLINE' | 'OFFLINE' | 'BUSY'
  position?: LatLng & { x?: number; y?: number; yaw?: number }
  currentTaskId?: string
  firmware?: string
  lastOnlineAt?: string
  telemetry?: RobotTelemetry
  supportsRemoteImmediateStart?: boolean
  supportsLocalConfirmStart?: boolean
  reportedSupportsRemoteImmediateStart?: boolean
  reportedSupportsLocalConfirmStart?: boolean
  localConfirmStartEnabled?: boolean
  localConfirmProtocolVersion?: string | null
  localConfirmProtocolCompatible?: boolean
  localConfirmStartReady?: boolean
  localConfirmStartError?: string | null
  capabilityReportedAt?: string | null
}

export type TaskStartMode = 'REMOTE_IMMEDIATE' | 'LOCAL_CONFIRM'

export interface StartTaskRequest {
  startMode: TaskStartMode
}

export interface TaskEvent {
  id: string
  taskId: string
  type: 'DISPATCH' | 'ARRIVE' | 'INSPECT' | 'DETECT' | 'ALARM' | 'PAUSE' | 'RESUME' | 'COMPLETE' | 'VOICE'
  message: string
  checkpointName?: string
  imageUrl?: string
  createdAt: string
}

export interface DetectionTemplate {
  id: string
  name: string
  scope: 'ROUTE' | 'CHECKPOINT'
  types: DetectionType[]
  description: string
  prompts: Record<string, string>
  items: DetectionItem[]
  createdAt: string
}

export type LingBotMapStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
export type LingBotMapInputKind = 'video' | 'image_sequence'
export type LingBotMapOutputProfile = 'preview' | 'viewer-ready' | 'rendered-video' | 'predictions'

export interface LingBotMapArtifacts {
  pointCloudUrl?: string
  meshUrl?: string
  trajectoryUrl?: string
  previewVideoUrl?: string
  metadataUrl?: string
}

export interface LingBotMapJob {
  id: string
  siteId: string
  siteName: string
  name: string
  status: LingBotMapStatus
  progress: number
  pointCount: number
  videoCount: number
  inputKind?: LingBotMapInputKind
  videoUrl?: string
  imageFolderUrl?: string
  fps?: number
  stride?: number
  keyframeInterval?: number
  windowSize?: number
  outputProfile?: LingBotMapOutputProfile
  maskSky?: boolean
  externalJobId?: string
  frameCount?: number
  mapId?: string
  artifacts?: LingBotMapArtifacts
  errorMessage?: string
  createdAt: string
  completedAt?: string
}

export interface LingBotVideoUploadResponse {
  videoUrl: string
  filename: string
  size: number
}

export interface InspectionTask {
  id: string
  name: string
  routeId: string
  robotId: string
  status: TaskStatus
  progress: number
  currentCheckpointSeq: number
  startedAt?: string
  completedAt?: string
  createdAt: string
  routeRevisionId?: string
  executionId?: string
  routeContentSha256?: string
  mapImageSha256?: string
}

export interface TaskExecution {
  taskId: string
  executionId: string
  previousExecutionId?: string | null
  routeRevisionId: string
  robotId: string
  deploymentId?: string | null
  executorRouteId?: string | null
  routeContentSha256: string
  mapImageSha256: string
  status: TaskStatus
  startMode: TaskStartMode
  operatorId?: string | null
  startRequestId?: string | null
  startCommandId?: string | null
  startRequestedAt?: string | null
  robotReadyAt?: string | null
  localConfirmedAt?: string | null
  startedAt?: string | null
  currentTargetId?: string | null
  progress: number
  lastRobotSequence: number
  lastEventAt?: string | null
  lastErrorCode?: string | null
  lastErrorMessage?: string | null
  manualReconciliationRequired: boolean
  latestControl?: TaskExecutionControl | null
  createdAt: string
  updatedAt: string
}

export interface TaskExecutionControl {
  action: 'PAUSE' | 'RESUME' | 'TAKEOVER' | 'CANCEL'
  requestId: string
  status: 'PENDING_SEND' | 'SENDING' | 'QUEUED' | 'ACKED' | 'RECONCILING' | 'CONFIRMED' | 'FAILED'
  commandId?: string | null
  takeoverReason?: string | null
  requestedBy?: string | null
  requestedAt?: string | null
  ackedAt?: string | null
  confirmedAt?: string | null
  recoveryAction?: string | null
  resultCode?: string | null
  resultMessage?: string | null
}

export interface TaskStartEligibility extends TaskExecution {
  eligible: boolean
  ineligibleReason?: string | null
  supportsRemoteImmediateStart: boolean
  supportsLocalConfirmStart: boolean
  reportedSupportsRemoteImmediateStart?: boolean
  reportedSupportsLocalConfirmStart?: boolean
  localConfirmStartEnabled?: boolean
  localConfirmProtocolVersion?: string | null
  localConfirmProtocolCompatible?: boolean
  localConfirmStartReady?: boolean
  localConfirmStartError?: string | null
  capabilityReportedAt?: string | null
  remoteImmediateStartEligible?: boolean
  remoteImmediateStartIneligibleReason?: string | null
  localConfirmStartEligible?: boolean
  localConfirmStartIneligibleReason?: string | null
}

export interface Alarm {
  id: string
  taskId?: string
  routeName: string
  checkpointName?: string
  type: DetectionType
  severity: AlarmSeverity
  message: string
  imageUrl?: string
  acknowledged: boolean
  workOrderModeApplied?: AlarmWorkOrderMode
  workOrderConversionStatus?: WorkOrderConversionStatus
  workOrderConversionSource?: 'AUTO' | 'MANUAL' | 'AGENT'
  workOrderConversionError?: string
  workOrderId?: string
  convertedAt?: string
  /** Detection provenance is optional for legacy alarms. */
  sourceType?: string
  detectionRunId?: string
  imageId?: string
  checkpointId?: string
  itemId?: string
  itemName?: string
  displayLabel?: string
  finding?: AlarmFinding
  createdAt: string
}

export interface AlarmFinding {
  itemId?: string
  type?: DetectionType
  prompt?: string
  score?: number
  bbox?: number[]
  label?: string
  imageUrl?: string
  rawResult?: Record<string, unknown>
}

export interface InspectionRecord {
  id: string
  taskId: string
  taskName: string
  routeName: string
  robotName: string
  alarmCount: number
  checkpointCount: number
  duration: string
  summary: string
  completedAt: string
}

export interface LocateAnythingFinding {
  itemId?: string
  type: DetectionType
  prompt?: string
  score: number
  bbox: number[]
  label: string
  imageUrl?: string
  rawResult?: Record<string, unknown>
}

export interface ManualDetectionResponse {
  requestId: string
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'
  inputImageUrl: string
  resultImageUrl?: string
  detections?: DetectionItem[]
  findings: LocateAnythingFinding[]
  warnings: string[]
  errorMessage?: string
  createdAt?: string
  startedAt?: string
  completedAt?: string
  alarmCount: number
}

export interface RobotInspectionImage {
  id: string
  source: 'ADMIN_IMPORT' | 'ROBOT_BRIDGE'
  robotId: string
  robotName: string
  taskId: string
  taskName: string
  executionId?: string
  routeId: string
  routeRevisionId?: string
  checkpointId: string
  checkpointName: string
  capturedAt: string
  contentType: string
  width?: number
  height?: number
  sizeBytes: number
  sha256: string
  status: 'AVAILABLE' | 'ORIGINAL_PURGED'
  originalAvailable: boolean
  imageUrl?: string
  createdAt: string
  originalPurgedAt?: string
}

export interface DetectionRun extends Omit<ManualDetectionResponse, 'inputImageUrl'> {
  runId: string
  sourceType: 'LOCAL_UPLOAD' | 'ROBOT_IMAGE' | 'TASK_CHECKPOINT'
  imageId?: string
  taskId?: string
  checkpointId?: string
  detections: DetectionItem[]
  inputImageUrl?: string
  originalAvailable?: boolean
}
