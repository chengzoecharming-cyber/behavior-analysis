import axios from "axios";
import { Toast } from "@douyinfe/semi-ui";
import {
  Visit,
  Stop,
  Route,
  Anomaly,
  MileageStats,
  User,
  AnomalyWeight,
  DingTalkSyncLog,
  SyncHealthItem,
  SyncAlert,
  CustomerVisitFrequencyResponse,
} from "./types";

const api = axios.create({
  baseURL: "/api",
});

api.interceptors.request.use((config) => {
  // 优先真实登录 session（钉钉扫码/应急密码登录签发）
  const token = localStorage.getItem("auth_token");
  if (token) {
    config.headers["Authorization"] = `Bearer ${token}`;
    return config;
  }
  // 过渡期回退：旧的 X-User-Id 头（后端需 AUTH_HEADER_FALLBACK=true 才接受）
  const userId = localStorage.getItem("user_id");
  if (userId) {
    // HTTP header 必须 ASCII，对中文 user_id 做 URL 编码
    config.headers["X-User-Id"] = encodeURIComponent(userId);
  }
  return config;
});

// 401 统一处理：清登录态并跳回登录页（登录/回调页本身除外，避免循环）
api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem("auth_token");
      localStorage.removeItem("user_id");
      if (!window.location.pathname.startsWith("/login") && !window.location.pathname.startsWith("/report")) {
        window.location.href = "/login";
      }
    } else if (error.response?.status === 403) {
      // 越权统一友好提示，避免页面白屏
      const msg = error.response?.data?.error;
      Toast.error(typeof msg === "string" ? msg : "无权访问该数据");
    }
    return Promise.reject(error);
  }
);

export async function fetchUsers(): Promise<User[]> {
  const res = await api.get("/visits/users");
  return res.data;
}

export interface AvailableDate {
  date: string;
  has_anomaly: boolean;
}

export async function fetchAvailableDates(
  options:
    | { userId: string; scope?: never; node?: never }
    | { userId?: never; scope: "company" | "department" | "sub_department"; node?: string },
  withAnomaly = false
): Promise<AvailableDate[]> {
  const params: Record<string, any> = { with_anomaly: withAnomaly };
  if (options.userId) {
    params.user = options.userId;
  } else {
    params.scope = options.scope;
    if (options.node) params.node = options.node;
  }
  const res = await api.get("/visits/available-dates", { params });
  // 兼容旧版返回字符串数组
  if (Array.isArray(res.data) && typeof res.data[0] === "string") {
    return res.data.map((d: string) => ({ date: d, has_anomaly: false }));
  }
  return res.data;
}

// 钉钉同步已成功覆盖的日期（全局口径），用于日历轴展示「已同步但无数据」的置灰日期
export async function fetchSyncedDates(): Promise<string[]> {
  const res = await api.get("/visits/synced-dates");
  return res.data;
}

export interface DataCoverage {
  min_date: string | null;
  max_date: string | null;
}

export async function fetchDataCoverage(): Promise<DataCoverage> {
  const res = await api.get("/visits/data-coverage");
  return res.data;
}

export async function fetchVisits(
  userId: string,
  start: string,
  end: string
): Promise<Visit[]> {
  const res = await api.get("/visits", {
    params: { user: userId, start, end },
  });
  return res.data;
}

/** 陪同对象类型识别：名字 → 同事/客户/代理商（未识别不返回该名字） */
export type AccompanyType = "同事" | "客户" | "代理商";
export async function fetchAccompanyTypes(
  names: string[]
): Promise<Record<string, AccompanyType>> {
  if (names.length === 0) return {};
  const res = await api.get("/visits/accompany-types", {
    params: { names: names.join(",") },
  });
  return res.data.types || {};
}

/** 拜访客户 → OA 订单状态速览（admin-only；names 可传整串，后端拆分去占位） */
export interface VisitOrderStatusOrder {
  process_instance_id: string;
  order_type: "direct" | "agent";
  match_status: string;
  oa_status: string;
  oa_result: string | null;
  delivery_status: string;
  oa_create_time: string | null;
  contract_received_at: string | null;
  erp_entered_at: string | null;
  erp_pushed_at: string | null;
  erp_closed_at: string | null;
}

export interface VisitOrderStatus {
  status: "has_orders" | "pending_review" | "no_orders";
  customer_id: string | null;
  customer_name: string | null;
  reliable_count: number;
  direct_count: number;
  agent_count: number;
  has_exact_name_match: boolean;
  candidate_count: number;
  orders: VisitOrderStatusOrder[];
  crm_stage: string | null;
  crm_in_pool: boolean | null;
  crm_owner: string | null;
  stage_maybe_outdated: boolean;
}

export interface VisitOrderStatusResponse {
  results: Record<string, VisitOrderStatus>;
  coverage_from: string | null;
}

export async function fetchVisitOrderStatus(
  names: string[]
): Promise<VisitOrderStatusResponse> {
  if (names.length === 0) return { results: {}, coverage_from: null };
  const res = await api.post("/visits/order-status", { names });
  return res.data;
}

export async function fetchStops(
  userId: string,
  start: string,
  end: string
): Promise<Stop[]> {
  const res = await api.get("/stops", {
    params: { user: userId, start, end },
  });
  return res.data;
}

export async function fetchRoutes(
  userId: string,
  start: string,
  end: string
): Promise<Route[]> {
  const res = await api.get("/routes", {
    params: { user: userId, start, end },
  });
  return res.data;
}

export async function fetchMileage(
  userId: string,
  start: string,
  end: string
): Promise<MileageStats> {
  const res = await api.get("/analytics/mileage", {
    params: { user: userId, start, end },
  });
  return res.data;
}

export interface DailyOverview {
  date: string;
  visit_count: number;
  accompany_count: number;
  reported_distance_km: number;
  estimated_distance_km: number;
  anomaly_count: number;
  has_mileage_reading_invalid?: boolean;
}

export interface UserOverviewAnomaly {
  id: number;
  type: string;
  description: string;
  severity: "low" | "medium" | "high";
  anomaly_date: string;
  metadata: Record<string, any>;
}

export interface UserOverviewResult {
  user_id: string;
  start: string;
  end: string;
  totals: {
    visit_count: number;
    reported_distance_km: number;
    estimated_distance_km: number;
    anomaly_count: number;
  };
  daily: DailyOverview[];
  anomalies: UserOverviewAnomaly[];
}

export async function fetchUserOverview(
  userId: string,
  start: string,
  end: string
): Promise<UserOverviewResult> {
  const res = await api.get("/analytics/user-overview", {
    params: { user: userId, start, end },
  });
  return res.data;
}

export async function fetchAnomalies(
  userId: string,
  start: string,
  end: string
): Promise<Anomaly[]> {
  const res = await api.get("/analytics/anomaly", {
    params: { user: userId, start, end },
  });
  return res.data;
}

export interface RiskReason {
  type: string;
  description: string;
  severity: "low" | "medium" | "high";
  count: number;
}

export interface EmployeeRiskSummary {
  user_id: string;
  user_name: string;
  department: string;
  risk_score: number;
  risk_level: "high" | "medium" | "low";
  anomaly_count: number;
  high_anomaly_count: number;
  medium_anomaly_count: number;
  low_anomaly_count: number;
  visit_count: number;
  total_distance_km: number;
  risk_reasons: RiskReason[];
  summary_text: string;
}

export interface RiskSummaryResponse {
  date: string;
  start_date?: string;
  end_date?: string;
  total_employees: number;
  high_risk_count: number;
  medium_risk_count: number;
  low_risk_count: number;
  employees: EmployeeRiskSummary[];
  from_cache?: boolean;
}

export async function fetchRiskSummary(date: string): Promise<RiskSummaryResponse> {
  const res = await api.get("/analytics/risk-summary", {
    params: { date },
  });
  return res.data;
}

export async function fetchRiskSummaryRange(
  start: string,
  end: string
): Promise<RiskSummaryResponse> {
  const res = await api.get("/analytics/risk-summary/range", {
    params: { start, end },
  });
  return res.data;
}

export interface RegionalOverviewResponse {
  start: string;
  end: string;
  department?: string;
  totalVisits: number;
  totalEmployees: number;
  totalLocations: number;
  departments: {
    name: string;
    key: string;
    visitCount: number;
    employeeCount: number;
  }[];
  heatMapPoints: {
    lat: number;
    lng: number;
    count: number;
    userName: string;
    locationName: string;
    address: string;
    timestamp: string;
  }[];
}

export interface OrgTreeNode {
  name: string;
  shortName: string;
  level: number;
  children: OrgTreeNode[];
  userIds?: string[];
}

export interface OrgRankingItem {
  key: string;
  name: string;
  level: "department" | "sub_department" | "person";
  visitCount: number;
  /** 陪同拜访次数（陪同对象非空的打卡点数） */
  accompanyCount: number;
  employeeCount: number;
  reportedKm: number;
  estimatedKm: number;
  anomalyCount: number;
  /** 该节点是否还有可展开的下一级 */
  hasChildren: boolean;
  /** 风险命中标记（只要下级有命中即 true） */
  hasLowVisitCount: boolean;
  hasDuplicateLocation: boolean;
  hasMileageDeviation: boolean;
  hasMileageReadingInvalid: boolean;
}

export interface OrgTrendItem {
  date: string;
  visitCount: number;
  accompanyCount: number;
  reportedKm: number;
  estimatedKm: number;
  anomalyCount: number;
}

export interface CompanyDashboardSummary {
  totalVisits: number;
  activeEmployees: number;
  customerCoverage: number;
  avgVisitFrequency: number;
}

export interface WeeklyTrendItem {
  week: string;
  weekStart: string;
  weekEnd: string;
  visitCount: number;
  avgVisitsPerEmployee: number;
  reportedKm: number;
  estimatedKm: number;
  activeEmployees: number;
}

export interface WordCloudEmployee {
  userId: string;
  userName: string;
  department: string;
  visitCount: number;
  anomalyCount: number;
}

export interface DepartmentRadarItem {
  department: string;
  avgVisitsPerEmployee: number;
  avgCustomerCoverage: number;
  avgEstimatedKm: number;
}

export interface CompanyDashboardResponse {
  start: string;
  end: string;
  summary: CompanyDashboardSummary;
  weeklyTrend: WeeklyTrendItem[];
  dailyTrend: WeeklyTrendItem[]; // 日粒度趋势，结构与 weeklyTrend 相同（week 为日标签，weekStart=weekEnd=当天）
  employeeWordCloud: WordCloudEmployee[];
  departmentRadar: DepartmentRadarItem[];
}

export interface OrgOverviewResponse {
  scope: "company" | "department" | "sub_department";
  node: string;
  start: string;
  end: string;
  stats: {
    totalVisits: number;
    totalEmployees: number;
    totalLocations: number;
    totalCustomers: number;
    totalReportedKm: number;
    totalEstimatedKm: number;
    totalAnomalies: number;
  };
  ranking: OrgRankingItem[];
  trend: OrgTrendItem[];
  heatMapPoints: {
    lat: number;
    lng: number;
    count: number;
    userName: string;
    locationName: string;
    address: string;
    timestamp: string;
  }[];
  provinceDistribution: { name: string; count: number }[];
}

export async function fetchRegionalOverview(
  start: string,
  end: string,
  department?: string
): Promise<RegionalOverviewResponse> {
  const res = await api.get("/analytics/regional-overview", {
    params: { start, end, department: department && department !== "all" ? department : undefined },
  });
  return res.data;
}

export async function fetchOrgTree(): Promise<OrgTreeNode[]> {
  const res = await api.get("/analytics/org-tree");
  return res.data;
}

export async function fetchDingTalkOrgTree(): Promise<OrgTreeNode[]> {
  const res = await api.get("/dingtalk/org-tree");
  return res.data.tree || [];
}

export async function fetchDingTalkOrgUsers(): Promise<User[]> {
  const res = await api.get("/dingtalk/users");
  return res.data.users || [];
}

/** 控制台人员选择器数据源：staff 返回「自己 + 本区 leader」，manager/admin 返回可见成员全集 */
export async function fetchConsoleMembers(): Promise<Pick<User, "user_id" | "user_name">[]> {
  const res = await api.get("/dingtalk/console-members");
  return res.data.members || [];
}

export async function fetchCompanyDashboard(
  start: string,
  end: string
): Promise<CompanyDashboardResponse> {
  const res = await api.get("/analytics/company-dashboard", {
    params: { start, end },
  });
  return res.data;
}

/** 同客户高频拜访关注清单（仅 flagged 条目） */
export async function fetchCustomerVisitFrequency(
  start: string,
  end: string
): Promise<CustomerVisitFrequencyResponse> {
  const res = await api.get("/analytics/customer-visit-frequency", {
    params: { start, end },
  });
  return res.data;
}

export async function fetchOrgOverview(
  scope: "company" | "department" | "sub_department",
  node: string,
  start: string,
  end: string
): Promise<OrgOverviewResponse> {
  const res = await api.get("/analytics/org-overview", {
    params: { scope, node, start, end },
  });
  return res.data;
}

export async function fetchDepartments(): Promise<string[]> {
  const res = await api.get("/analytics/departments");
  return res.data;
}

export async function fetchAnomalyWeights(): Promise<AnomalyWeight[]> {
  const res = await api.get("/analytics/anomaly-weights");
  return res.data;
}

export async function updateAnomalyWeight(
  ruleKey: string,
  updates: Partial<Pick<AnomalyWeight, "weight" | "threshold_value" | "enabled" | "rule_name" | "description">>
): Promise<AnomalyWeight> {
  const res = await api.put(`/analytics/anomaly-weights/${ruleKey}`, updates);
  return res.data;
}

export interface PreviewRow {
  user_name: string;
  time: string;
  location_name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  customer_name: string;
  approval_id?: string;
  sequence?: number;
  trip_type?: string;
  vehicle?: string;
  start_odometer?: number;
  end_odometer?: number;
  reported_distance_km?: number;
  visit_note?: string;
}

export async function previewExcel(file: File): Promise<{
  success: boolean;
  preview: PreviewRow[];
  isDingTalk: boolean;
}> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await api.post("/upload-excel?preview=true", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
}

export interface GeocodeFailure {
  row: number;
  location: string;
  user: string;
}

export async function uploadExcel(file: File): Promise<{
  success: boolean;
  rawInserted: number;
  normalizedInserted: number;
  geocodeFailures?: GeocodeFailure[];
  geocodeFailureSamples?: GeocodeFailure[];
}> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await api.post("/upload-excel", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
}

export interface DingTalkStatus {
  configured: boolean;
  appKey: string | null;
  processCode: string | null;
  tokenValid: boolean;
  tokenError: string | null;
}

export interface DingTalkSyncResult {
  success: boolean;
  startDate: string;
  endDate: string;
  totalInstances: number;
  parsedVisits: number;
  parseFailures: number;
  rawInserted: number;
  normalizedInserted: number;
  skipped: number;
  geocodeFailures: { row: number; location: string; user: string }[];
  error?: string;
}

export interface DingTalkSyncLogsResponse {
  success: boolean;
  limit: number;
  logs: DingTalkSyncLog[];
}

export interface AuthUser {
  id: number;
  user_id: string;
  user_name: string;
  department: string | null;
  role: "admin" | "manager" | "staff";
  manager_id: number | null;
  is_resigned: boolean;
  created_at: string;
  /** 最近签到日期（来自 visits.business_date 的 MAX），无签到记录时为 null */
  last_visit_date?: string | null;
}

/** 用户对账结果（与后端 userSyncService 的 ReconcileResult 一致） */
export interface UserReconcileResult {
  added: string[];
  updated: number;
  resigned: string[];
  restored: string[];
  /** 近期活跃、跳过离职标记的用户（需人工复核） */
  skippedRecentActive: string[];
  /** 部门白名单外被置 is_invalid 的用户（只置位不自动恢复，只能管理员手工恢复） */
  invalidated: string[];
  contactsSynced: boolean;
  errors: string[];
}

export async function fetchManagedUsers(): Promise<AuthUser[]> {
  const res = await api.get("/users");
  return res.data;
}

export async function syncUsers(dryRun: boolean): Promise<UserReconcileResult> {
  const res = await api.post("/users/sync", { dryRun });
  return res.data;
}

export async function updateUserRole(
  id: number,
  role: "admin" | "manager" | "staff"
): Promise<AuthUser> {
  const res = await api.put(`/users/${id}`, { role });
  return res.data;
}

export async function updateUserResigned(
  id: number,
  isResigned: boolean
): Promise<AuthUser> {
  const res = await api.put(`/users/${id}`, { is_resigned: isResigned });
  return res.data;
}

export interface FeedbackItem {
  id: number;
  user_id: string;
  start_date: string;
  end_date: string;
  description: string;
  status: "pending" | "approved" | "denied";
  reviewer_id: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  submitter_name?: string;
}

export async function fetchCurrentUser(): Promise<AuthUser> {
  const res = await api.get("/users/me");
  return res.data;
}

export interface LoginResult {
  token: string;
  user: Pick<AuthUser, "user_id" | "user_name" | "department" | "role">;
}

/** 应急密码登录（管理员通道，后端需 AUTH_PASSWORD_LOGIN_ENABLED=true） */
export async function login(username: string, password: string): Promise<LoginResult> {
  const res = await api.post("/auth/login", { username, password });
  return res.data;
}

/** 获取钉钉扫码登录授权页 URL（origin 传当前前端地址） */
export async function getDingtalkAuthorizeUrl(): Promise<{ url: string }> {
  const res = await api.get("/auth/dingtalk/authorize-url", {
    params: { origin: window.location.origin },
  });
  return res.data;
}

/** 钉钉扫码回调：authCode + state 换 session token */
export async function dingtalkCallback(
  authCode: string,
  state: string
): Promise<LoginResult> {
  const res = await api.post("/auth/dingtalk/callback", { authCode, state });
  return res.data;
}

/** 退出登录（删除服务端 session） */
export async function logoutApi(): Promise<void> {
  await api.post("/auth/logout");
}

export async function createFeedback(payload: {
  start_date: string;
  end_date: string;
  description: string;
}): Promise<FeedbackItem> {
  const res = await api.post("/feedback", payload);
  return res.data;
}

export async function fetchFeedbackList(): Promise<FeedbackItem[]> {
  const res = await api.get("/feedback");
  return res.data;
}

export async function reviewFeedback(
  id: number,
  payload: { status: "approved" | "denied"; review_note?: string }
): Promise<FeedbackItem> {
  const res = await api.put(`/feedback/${id}/review`, payload);
  return res.data;
}

export async function fetchDingTalkStatus(): Promise<DingTalkStatus> {
  const res = await api.get("/dingtalk/status");
  return res.data;
}

export async function testDingTalkConnection(): Promise<any> {
  const res = await api.get("/dingtalk/test");
  return res.data;
}

export async function syncDingTalk(
  startDate: string,
  endDate: string
): Promise<DingTalkSyncResult> {
  const res = await api.post("/dingtalk/sync", { startDate, endDate });
  return res.data;
}

export async function fetchSyncLogs(limit = 50): Promise<DingTalkSyncLogsResponse> {
  const res = await api.get("/dingtalk/sync-logs", { params: { limit } });
  return res.data;
}

export async function retrySyncLog(id: number): Promise<DingTalkSyncResult> {
  const res = await api.post(`/dingtalk/sync-logs/${id}/retry`);
  return res.data;
}

export interface SyncHealthResponse {
  success: boolean;
  limit: number;
  items: SyncHealthItem[];
}

export interface SyncAlertsResponse {
  success: boolean;
  acknowledged: boolean;
  alerts: SyncAlert[];
}

export async function fetchSyncHealth(limit = 7): Promise<SyncHealthResponse> {
  const res = await api.get("/dingtalk/sync-health", { params: { limit } });
  return res.data;
}

export async function fetchSyncAlerts(acknowledged = false): Promise<SyncAlertsResponse> {
  const res = await api.get("/dingtalk/sync-alerts", { params: { acknowledged } });
  return res.data;
}

export async function ackSyncAlert(id: number): Promise<{ success: boolean; id: number }> {
  const res = await api.post(`/dingtalk/sync-alerts/${id}/ack`);
  return res.data;
}

export async function forceSyncDateRange(
  startDate: string,
  endDate: string
): Promise<DingTalkSyncResult> {
  const res = await api.post("/dingtalk/sync-force", { startDate, endDate });
  return res.data;
}

// ===== CRM MCP 同步 =====

export interface CrmSyncEntityStats {
  fetched: number;
  inserted: number;
  updated: number;
  failed: number;
  marked_deleted?: number;
  remote_total?: number;
  local_count?: number;
  drift?: number;
  customers_refreshed?: number;
  backstop_customers?: number;
}

export interface CrmSyncLogStats {
  customers: Record<string, CrmSyncEntityStats>;
  contacts: CrmSyncEntityStats;
  follows: CrmSyncEntityStats;
  images: { downloaded: number; failed: number; skipped_old: number };
  duration_ms?: number;
}

export interface CrmSyncLog {
  id: number;
  run_id: string;
  trigger_source: string;
  status: "running" | "success" | "partial" | "failed";
  full_sync: boolean;
  stats: CrmSyncLogStats;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface CrmSyncLogsResponse {
  success: boolean;
  total: number;
  page: number;
  pageSize: number;
  logs: CrmSyncLog[];
}

export async function fetchCrmSyncLogs(params: {
  page?: number;
  pageSize?: number;
  status?: string;
}): Promise<CrmSyncLogsResponse> {
  const res = await api.get("/crm-mcp/sync-logs", { params });
  return res.data;
}

export interface CrmSyncStatusResponse {
  success: boolean;
  configured: boolean;
  sync_enabled: boolean;
  latest: CrmSyncLog | null;
  watermarks: Array<{
    form_key: string;
    last_update_time: string | null;
    last_run_at: string | null;
    last_total: number | null;
    last_status: string | null;
  }>;
}

export async function fetchCrmSyncStatus(): Promise<CrmSyncStatusResponse> {
  const res = await api.get("/crm-mcp/sync-status");
  return res.data;
}

export async function triggerCrmSync(full: boolean): Promise<{ success: boolean; message: string }> {
  const res = await api.post("/crm-mcp/sync", { full });
  return res.data;
}

// ===== 报告生成日志 =====

export interface ReportGenerationLog {
  id: number;
  run_id: string;
  report_type: string;
  period_start: string;
  period_end: string;
  scope: string;
  scope_name: string | null;
  status: string;
  doc_url: string | null;
  error_message: string | null;
  duration_ms: number | null;
  trigger_source: string;
  created_at: string;
}

export interface ReportGenerationLogsResponse {
  success: boolean;
  total: number;
  page: number;
  pageSize: number;
  logs: ReportGenerationLog[];
}

export async function fetchReportGenerationLogs(params: {
  page?: number;
  pageSize?: number;
  report_type?: string;
  status?: string;
  start?: string;
  end?: string;
}): Promise<ReportGenerationLogsResponse> {
  const res = await api.get("/export/generation-logs", { params });
  return res.data;
}

export interface HeatMapPoint {
  lat: number;
  lng: number;
  count: number;
}

export interface ExportConsoleReportPayload {
  scope?: "company" | "department" | "sub_department" | "person";
  node?: string;
  userId?: string;
  start: string;
  end: string;
  amapKey: string;
  points: HeatMapPoint[];
}

export interface ExportConsoleReportResult {
  success: boolean;
  message: string;
}

export async function exportConsoleReport(
  payload: ExportConsoleReportPayload
): Promise<ExportConsoleReportResult> {
  const res = await api.post("/export/console-report", payload);
  return res.data;
}

export interface ExportConsoleReportToDocPayload {
  userId: string;
  start: string;
  end: string;
}

export interface ExportConsoleReportToDocResult {
  success: boolean;
  message: string;
  url: string;
  docKey: string;
  nodeId: string;
  workspaceId: string;
  reportType: "日报" | "周报" | "月报";
  reportDate: string;
}

export async function exportConsoleReportToDoc(
  payload: ExportConsoleReportToDocPayload
): Promise<ExportConsoleReportToDocResult> {
  const res = await api.post("/export/console-report-to-doc", payload);
  return res.data;
}

export interface ExportScopeReportToDocPayload {
  scope: "company" | "department" | "sub_department" | "person";
  node?: string;
  userId?: string;
  start: string;
  end: string;
}

export interface ExportScopeReportToDocResult {
  success: boolean;
  message: string;
  url: string;
  docKey: string;
  nodeId: string;
  scope: string;
  reportType: "日报" | "周报" | "月报";
  hasData: boolean;
}

export async function exportScopeReportToDoc(
  payload: ExportScopeReportToDocPayload
): Promise<ExportScopeReportToDocResult> {
  const res = await api.post("/export/scope-report-to-doc", payload);
  return res.data;
}

// ============ 数据血缘查看器 ============

export interface LineageApprovalItem {
  approvalId: string;
  processInstanceId?: string;
  title?: string;
  userName?: string;
  department?: string;
  createTime?: string;
  finishTime?: string;
  status?: string;
  result?: string;
  visitCount: number;
  qualityErrorCount: number;
  qualityWarningCount: number;
}

export interface LineageApprovalListResponse {
  success: boolean;
  total: number;
  items: LineageApprovalItem[];
}

export interface RawFormField {
  name: string;
  componentType: string;
  displayValue: string;
  isLocation: boolean;
  empty: boolean;
}

export interface LineageParsedVisit {
  time?: string;
  customer_name?: string;
  location_name?: string;
  visit_note?: string;
  trip_type?: string;
  vehicle?: string;
  reported_distance_km?: number;
  department?: string;
  user_name?: string;
  user_id?: string;
  approval_status?: string;
  special_sign_reason?: string;
  sequence?: number;
  [key: string]: unknown;
}

export interface LineageStoredVisit {
  id: number;
  user_id: string;
  user_name: string;
  department?: string;
  timestamp?: string;
  business_date?: string;
  lat?: number;
  lng?: number;
  location_name?: string;
  address?: string;
  customer_name?: string;
  sequence?: number;
  trip_type?: string;
  vehicle?: string;
  start_odometer?: number;
  end_odometer?: number;
  reported_distance_km?: number;
  cumulative_mileage_km?: number;
  visit_note?: string;
  geocode_status?: string;
}

export interface LineageQualityRecord {
  id: number;
  record_index?: number;
  user_id?: string;
  business_date?: string;
  check_type: string;
  severity: "ERROR" | "WARNING" | "INFO";
  message: string;
  raw_value?: string;
  resolved: boolean;
  created_at?: string;
}

export interface LineageDetail {
  success: boolean;
  approvalId: string;
  meta: {
    userName?: string;
    department?: string;
    createTime?: string;
    finishTime?: string;
    status?: string;
    result?: string;
  };
  rawForm: RawFormField[];
  parsedVisits: LineageParsedVisit[];
  parseOk: boolean;
  parseError?: string;
  storedVisits: LineageStoredVisit[];
  qualityRecords: LineageQualityRecord[];
}

export async function fetchLineageApprovals(params: {
  start?: string;
  end?: string;
  user?: string;
  limit?: number;
  offset?: number;
}): Promise<LineageApprovalListResponse> {
  const res = await api.get("/data-lineage/approvals", { params });
  return res.data;
}

export async function fetchLineageDetail(approvalId: string): Promise<LineageDetail> {
  const res = await api.get(`/data-lineage/approvals/${encodeURIComponent(approvalId)}`);
  return res.data;
}

// ============ 客户分析（探迹 CRM，/crm-analytics，登录角色均可见，行级口径后端已收敛）============

import type {
  CrmOverview,
  CrmCrossResponse,
  CrmCrossType,
  CrmWordCloudItem,
  CrmOpportunityMapResponse,
  CrmStuckResponse,
  CrmStuckKind,
  CrmRecoveryListResponse,
  CrmPoolHealthResponse,
  CrmFunnelResponse,
} from "./types";

export async function fetchCrmOverview(): Promise<CrmOverview> {
  const res = await api.get("/crm-analytics/overview");
  return res.data;
}

export async function fetchCrmCross(
  type: CrmCrossType | "" ,
  page: number,
  pageSize: number
): Promise<CrmCrossResponse> {
  const res = await api.get("/crm-analytics/cross", {
    params: { type: type || undefined, page, pageSize },
  });
  return res.data;
}

export async function fetchCrmWordCloud(): Promise<CrmWordCloudItem[]> {
  const res = await api.get("/crm-analytics/wordcloud");
  return res.data;
}

export async function fetchCrmOpportunityMap(): Promise<CrmOpportunityMapResponse> {
  const res = await api.get("/crm-analytics/opportunity-map");
  return res.data;
}

export async function fetchCrmStuck(
  kind: CrmStuckKind | "",
  page: number,
  pageSize: number
): Promise<CrmStuckResponse> {
  const res = await api.get("/crm-analytics/stuck", {
    params: { kind: kind || undefined, page, pageSize },
  });
  return res.data;
}

export async function fetchCrmRecoveryList(
  stage: string,
  owner: string,
  page: number,
  pageSize: number
): Promise<CrmRecoveryListResponse> {
  const res = await api.get("/crm-analytics/recovery-list", {
    params: { stage: stage || undefined, owner: owner || undefined, page, pageSize },
  });
  return res.data;
}

export async function fetchCrmPoolHealth(): Promise<CrmPoolHealthResponse> {
  const res = await api.get("/crm-analytics/pool-health");
  return res.data;
}

export async function fetchCrmFunnel(): Promise<CrmFunnelResponse> {
  const res = await api.get("/crm-analytics/funnel");
  return res.data;
}


// ============ 客户库（/crm-customers，第一版仅 admin）============

import type { CrmCustomerListResponse, CrmCustomerDetailResponse } from "./types";

export interface CrmCustomerListQuery {
  keyword?: string;
  customer_type?: string;
  pool?: "pool" | "private" | "";
  owner?: string;
  stage?: string;
  page: number;
  pageSize: number;
}

export async function fetchCrmCustomers(
  query: CrmCustomerListQuery
): Promise<CrmCustomerListResponse> {
  const res = await api.get("/crm-customers", {
    params: {
      keyword: query.keyword || undefined,
      customer_type: query.customer_type || undefined,
      pool: query.pool || undefined,
      owner: query.owner || undefined,
      stage: query.stage || undefined,
      page: query.page,
      pageSize: query.pageSize,
    },
  });
  return res.data;
}

export async function fetchCrmCustomerDetail(id: string): Promise<CrmCustomerDetailResponse> {
  const res = await api.get(`/crm-customers/${encodeURIComponent(id)}`);
  return res.data;
}


// ============ OA 订单执行单（/oa-orders，只读展示，admin-only）============

export interface OaOrderListItem {
  id: number;
  process_instance_id: string;
  business_id: string | null;
  order_type: "direct" | "agent";
  customer_name: string | null;
  agent_name: string | null;
  contract_nos: string[];
  contract_entity: string | null;
  oa_status: string;
  oa_result: string | null;
  originator_name: string | null;
  oa_create_time: string | null;
  oa_finish_time: string | null;
}

export interface OaOrderListQuery {
  keyword?: string;
  order_type?: "direct" | "agent" | "";
  oa_status?: string;
  originator?: string;
  start?: string;
  end?: string;
  page: number;
  pageSize: number;
}

export interface OaOrderExportQuery {
  keyword?: string;
  order_type?: "direct" | "agent" | "";
  oa_status?: string;
  originator?: string;
  start?: string;
  end?: string;
  /** 勾选导出行（oa_orders.id）；空数组 = 导出全部筛选结果 */
  ids?: number[];
}

function buildOaOrderParams(q: Partial<OaOrderListQuery & { ids?: number[] }>) {
  return {
    keyword: q.keyword || undefined,
    order_type: q.order_type || undefined,
    oa_status: q.oa_status || undefined,
    originator: q.originator || undefined,
    start: q.start || undefined,
    end: q.end || undefined,
    ids: q.ids && q.ids.length ? q.ids.join(",") : undefined,
  };
}

export async function fetchOaOrders(
  query: OaOrderListQuery
): Promise<{ total: number; list: OaOrderListItem[] }> {
  const res = await api.get("/oa-orders", {
    params: { ...buildOaOrderParams(query), page: query.page, pageSize: query.pageSize },
  });
  return res.data;
}

/** 导出 Excel：直接触发浏览器下载 */
export async function downloadOaOrdersExport(
  query: OaOrderExportQuery
): Promise<void> {
  const res = await api.get("/oa-orders/export", {
    params: buildOaOrderParams(query),
    responseType: "blob",
  });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `订单执行单_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export interface OaOrderItemRow {
  row_number: string;
  product_category: string;
  product_key: string;
  quantity: number | null;
  extra: Record<string, string>;
}

export interface OaOrderEventRow {
  node_name: string | null;
  operation_type: string;
  operation_result: string | null;
  operator_userid: string | null;
  operation_time: string | null;
  remark: string | null;
  operator_name: string | null;
  type_label: string;
  result_label: string | null;
  cc_users: { userid: string; name: string }[];
}

export interface OaOrderDetail {
  order: Record<string, any> & {
    id: number;
    order_type: "direct" | "agent";
  };
  items: OaOrderItemRow[];
  events: OaOrderEventRow[];
}

export async function fetchOaOrderDetail(id: number): Promise<OaOrderDetail> {
  const res = await api.get(`/oa-orders/${id}`);
  return res.data;
}


export interface OaOrderOriginatorOption {
  dept: string;
  names: string[];
}

export async function fetchOaOrderOriginators(): Promise<OaOrderOriginatorOption[]> {
  const res = await api.get("/oa-orders/originators");
  return res.data;
}


export interface OaOrderMeta {
  min_date: string | null;
  max_date: string | null;
  total: number;
}

export async function fetchOaOrderMeta(): Promise<OaOrderMeta> {
  const res = await api.get("/oa-orders/meta");
  return res.data;
}
