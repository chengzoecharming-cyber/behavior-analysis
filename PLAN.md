# 销售外勤行为分析系统 - 开发计划

> 最后更新：2026-07-30
> 当前重点：住址白名单修复已上线，**洪晨备住址未匹配待后续人工确认**。

## P0 热修复（当前冲刺）

### 背景

接入真实数据后发现，系统存在两类阻断性风险：

1. **时间轴语义不统一**：Excel 日期解析异常、部分代码未按北京时间处理业务日期、前端日期选择器受浏览器时区影响，导致"选 7 月 1 日查不到数据"、"风险摘要算错日期"、"工作日/周末误判"。
2. **权限系统未收口**：大量核心业务接口未挂载认证与角色过滤，存在数据泄露和越权操作风险。

这两类问题不解决，后续所有分析功能都建立在不可信的数据和不受控的访问之上。

---

### P0-1 时间轴语义统一

#### 产品目标

> 定义并落地「业务时间契约」：**任何无显式时区的日期/时间字符串，统一按 Asia/Shanghai（UTC+8）解释；数据库继续以 UTC 时间戳存储；前端日期选择器反映业务日期，而非浏览器本地日期。**

#### 核心原则

| 原则 | 说明 |
|---|---|
| 业务日期唯一解释 | `2026-07-01` = 2026-07-01 00:00:00 +08:00，不受服务器/浏览器时区影响 |
| 数据库统一存 UTC | 使用 `TIMESTAMPTZ`，写入前完成 +08:00 → UTC 转换 |
| 前后端参数简化 | 前端传 `YYYY-MM-DD`，后端按 +08:00 解释 |
| 工作日按北京时间 | 周末/工作日判断基于 Asia/Shanghai 的星期几 |

#### 任务拆分

- [x] **T1. Excel 日期解析标准化**
  - 修复 `services/normalization.ts:25-30`：`XLSX.SSF.parse_date_code` 返回对象而非 `Date`，需显式转换为 JS `Date`
  - 验收：所有 Excel/钉钉导入记录的 `timestamp` 为有效 UTC 时间戳

- [x] **T2. 坐标缺失/无效防御**
  - 修复 `routes/upload.ts` / `services/normalization.ts`：`parseFloat("")` 会产生 `NaN` 且 `NaN ?? 0` 不触发 fallback
  - 验收：`visits.lat` / `visits.lng` 无 `NaN`；无效记录标记 `geocode_status='failed'` 并可进入"待修正坐标"列表

- [x] **T3. 地理编码兜底策略修正**
  - 修复 `services/geocoding.ts`：移除随机抖动；高德失败时查询 `address_fallback_coordinates` 兜底地址表；仍失败返回 `null`
  - `visits.lat` / `visits.lng` 改为可空，不再入库 `0,0`
  - 下游 `stopDetection`、`routePlanning`、`anomalyDetection` 均跳过/防御 `null` 坐标
  - 验收：同一地址多次 geocode 返回同一结果；无效地址坐标为 `null` 并标记 `geocode_status='failed'`

- [x] **T4. 后端查询接口时区统一**
  - 扫描并修复 `routes/visits.ts`、`routes/stops.ts`、`routes/routes.ts`、`routes/analytics.ts`、`routes/riskSummary.ts`、`routes/dingtalk.ts`
  - 替换所有 `new Date(dateStr)` / `getDay()` 等本地时区依赖，统一使用 `services/utils/timezone.ts`
  - 验收：服务器无论部署在何种时区，按 `start`/`end`/`date` 查询的结果一致

- [x] **T5. 计算逻辑时区统一**
  - 修复 `services/anomalyDetection.ts`、`services/riskSummaryService.ts`、`services/scheduler.ts`
  - 工作日判断、日期格式化、定时任务调度全部基于北京时间
  - 验收：定时任务在北京时间每天 02:00 / 02:30 触发；周末异常不误判

- [x] **T6. 前端日期组件时区统一**
  - 全局配置 `dayjs.tz.setDefault("Asia/Shanghai")`
  - 修复 `ConsolePage.tsx`、`MapPage.tsx`、`DecisionPage.tsx`、`FeedbackPage.tsx`、`DataSyncPage.tsx`、`MapContainer.tsx` 中的日期格式化
  - 验收：浏览器不在东八区时，选择"2026-07-01"仍查询北京时间的 2026-07-01

- [x] **T7. 历史脏数据清洗**
  - 编写 `backend/scripts/cleanHistoricalData.ts` 一次性脚本，幂等执行
  - 自动修复：负里程 → NULL、`anomalies.anomaly_date` 缺失 → 按北京时间推断
  - 分类报告：`routes` 零距离 18 条、`visits` null 坐标 3 条（预期状态）
  - 报告已保存：`backend/clean-report-2026-07-01.json`
  - 验收：核心表无负里程、无缺失业务日期；剩余异常项均为预期状态或待人工复核

---

### P0-2 权限系统收口

#### 产品目标

> **"数据范围"必须与"用户身份"绑定：staff 仅看自己，manager 看本部门，admin 看全部；写操作仅对 admin/manager 开放。**

#### 角色权限矩阵

| 角色 | 数据范围 | 可读接口 | 可写操作 |
|---|---|---|---|
| admin | 全部 | 全部 | 全部 |
| manager | 本部门员工 | 全部（按部门过滤） | 上传 Excel、部门别名维护、钉钉同步、规则配置 |
| staff | 仅自己 | `/visits`、`/stops`、`/routes`、`/analytics/*`（仅自己） | 提交申诉反馈 |

#### 任务拆分

- [ ] **P2-1. 后端路由统一认证**
  - 为 `/analytics/*`、`/visits/*`、`/routes/*`、`/stops/*`、`/upload-excel`、`/dingtalk/*` 挂载 `authMiddleware`
  - 验收：无 `X-User-Id` 请求头时返回 `401 Unauthorized`

- [ ] **P2-2. 后端数据范围过滤**
  - staff：`user_id = 当前用户`
  - manager：`department = 本部门` 或 `user_id` 在下属列表
  - admin：无限制
  - 验收：staff 通过 `?user=他人` 访问时返回 `403` 或空结果

- [ ] **P2-3. 写操作角色限制**
  - 上传 Excel、修改异常权重、初始化部门别名、钉钉同步、刷新风险摘要缓存 仅 admin/manager
  - 验收：staff 调用写接口返回 `403 Forbidden`

- [ ] **P2-4. 前端菜单与路由守卫**
  - `App.tsx` 按 `currentUser.role` 过滤 `navItems`
  - 无权限页面重定向或显示"无权限"
  - 验收：staff 看不到"规则配置"、"数据同步"、"用户管理"等入口

- [ ] **P2-5. 前端组件级权限**
  - 按钮、卡片、下钻链接按角色禁用或隐藏
  - 验收：staff 无法点击他人下钻链接，无法访问管理功能

### P0-3 控制台日期下钻状态修复（已修复）

#### 问题

个人周期总览图表点击某日（如 6 月 18 日）后，新标签页没有正确加载该日期数据，而是跳转到了该员工最近有数据的日期（如 7 月 13 日）。

业务方一度怀疑是「这一天该员工属于别的部门」导致数据被过滤，但实际原因是 `ConsolePage.tsx` 中「获取可用日期列表」与「设置 selectedDate」放在同一个 `useEffect` 里，异步返回时闭包中的 `dateRange` 已经过期。

#### 修复

- 将单一 `useEffect` 拆分为两个：
  1. 仅在 `scope` / `userId` 变化时获取可用日期列表。
  2. 在 `dateRange` 或可用日期列表变化时，根据最新 `dateRange` 设置 `selectedDate`。
- 文件：`frontend/src/pages/ConsolePage.tsx`
- 已验证：通过浏览器自动化打开 `/console?user=282454695925857408&date=2026-06-18`，页面正确选中 6 月 18 日并加载当日轨迹与异常数据。

---

### P0-4 周期风险-里程偏差按审批单聚合（已修复）

#### 问题

- 里程偏差异常原先按“相邻签到点分段”生成，导致一个审批单在周期风险 timeline 中出现多条记录。
- 当某段估算距离极小（如 <1 km）时，偏差率会异常放大，出现 `60566.7%` 这类极端数值。
- 周期风险 timeline 中同一日期存在多个审批单时，出现多个并列 dot，不符合时间线阅读习惯。

#### 修复

- **后端 `backend/src/services/anomalyDetection.ts`**：
  - 按 `approval_id` 聚合同一审批单的全部里程段，计算总填报里程 / 总估算里程 / 总偏差率。
  - 仅在审批单起始业务日生成一次异常，避免跨天审批单重复生成。
- **后端 `backend/src/services/mileageAnalysis.ts`**：
  - 无 `approval_id` 的数据按 `user_id + 业务日期` 兜底分组，避免把不同日期的 Excel 导入记录错误聚合。
- **前端 `frontend/src/pages/ConsolePage.tsx`**：
  - 周期风险-里程偏差不再展示分段明细。
  - 按日期分组 timeline，同一日期下有多个审批单时只显示一个 dot，日期下列出所有审批单。

#### 验收

- 前后端 `npm run build` 通过。
- 本地重新运行 `npm run recompute:anomalies`，794 个 user/date 对无报错。
- 抽查「邹闽」：6.26 仅保留一条 `审批单 ...00485407 填报 297 km / 估算 81.22 km / 超出 265.7%`，原 `60566.7%` 异常消失。
- 相关提交：`f59036a`、`cb1e95a`。

---

### P0-5 非驾车行程（公共交通/陪同拜访/特殊签到/虚拟客户）不参与里程统计与填报异常（已修复）

#### 问题

- 只有「拜访客户签到-开车（统计里里程）」属于驾车行程，需要里程读数与里程偏差计算。
- 其余 trip_type（公共交通/陪同拜访、特殊签到、虚拟客户）仅用于记录拜访客户数，不应被统计里程，也不应报「缺少出发里程读数」等填报异常。
- 原代码只跳过 `公共交通`，导致 `陪同拜访` 等仍参与里程估算和填报异常检测。

#### 修复

- 新增 `backend/src/services/tripType.ts` / `frontend/src/utils/tripType.ts`：
  - 统一函数 `isMileageRequiredTrip(tripType)`，仅当 `trip_type` 包含「开车」或「驾车」时返回 true。
- `backend/src/services/routeService.ts`：移除公共交通跳过，同一审批单内相邻点都绘制轨迹。
- `backend/src/services/mileageAnalysis.ts`：跳过所有非驾车段，不再只跳过「公共交通」。
- `backend/src/services/anomalyDetection.ts`：
  - `mileage_reading_invalid` 检测到审批单内存在非驾车 visit 时直接跳过。
  - `mileage_deviation` 自然跟随 `mileageAnalysis.ts` 的过滤。
- `backend/src/routes/analytics.ts` `/analytics/mileage`：通过 `computeMileageSegments` 只累加驾车段的填报/估算里程。
- `backend/src/services/userOverviewService.ts`：周期总览的每日填报/估算里程均按驾车行程过滤。
- `frontend/src/pages/ConsolePage.tsx`：审批单分组统计只累加驾车段。
- `frontend/src/components/MapContainer.tsx`：非驾车段叠加紫色虚线；点选非驾车拜访不显示「填报里程/交通工具」。

#### 验收

- 前后端 `npm run build` 通过。
- 重新运行 `npm run recompute:routes`（796 对 user/date）和 `npm run recompute:anomalies` 无报错。
- 抽查「彭珅豪」7.1-7.19：原 24 条 `mileage_reading_invalid`（缺少出发里程读数）全部消失，该区间无异常。
- 相关提交：`d6f2179`、`5c84397`。

---

### P0-6 周期视图无风险时布局优化（已修复）

#### 问题

周期视图下，当筛选时间范围内没有任何风险时，「周期风险」卡片隐藏，但「每日趋势」卡片仍只占 16 列，导致右侧出现空白区域。

#### 修复

- `frontend/src/pages/ConsolePage.tsx`：`OverviewPanel` 中根据 `data?.anomalies` 是否存在动态调整列宽：
  - 有风险时：周期风险 8 列 + 每日趋势 16 列。
  - 无风险时：每日趋势占满 24 列。

#### 验收

- 前端 `npm run build` 通过。
- 相关提交：`a2f7534`。

---

### P0-7 里程聚合口径统一：按审批单首次签到时间

> 发现时间：2026-07-22
> 状态：已实施（2026-07-22）

#### 背景

2026-07-21 线上排查（徐家乐 7-21、李艳茹 7-14）发现系统内存在多处里程口径不统一：

| 模块 | 当前填报里程口径 | 当前估算里程口径 | 问题 |
|---|---|---|---|
| `/analytics/mileage`（单人单日控制台） | 审批单内驾车段差值求和 | 驾车段 route 求和 | ✅ 口径正确 |
| `userOverviewService.ts`（周期总览） | 驾车，但按 approval 取 `MAX` | 驾车 route 求和 | 填报里程仍用累计读数 |
| `orgService.ts`（排行榜/组织总览） | 非公共交通 MAX per approval | 所有 route 求和 | 非驾车计入，且是累计读数 |
| `companyDashboard.ts`（公司 Dashboard） | 非公共交通 MAX per approval | 所有 route 求和 | 同上 |
| `reportGenerationService.ts`（报告） | 所有类型 MAX per approval | 所有 route 求和 | 同上，且不过滤 |
| `export.ts`（单日报表导出） | MAX per approval | 所有 route 求和 | 累计读数 |
| `riskSummaryService.ts`（风险摘要） | 无 | 所有 route 求和 | 估算里程含非驾车段 |
| `anomalyDetection.ts`（异常检测） | 驾车段差值求和 | 驾车段 route 求和 | ✅ 正确，但输入只含当天数据 |
| `ConsolePage.tsx`（按审批单分组卡片） | 该组 `MAX` | 驾车 route 求和 | 填报里程仍用累计读数 |

李艳茹 7-14 出现「两条审批单」的排查结论：并非系统拆分，而是存在一个 **7-13 创建的审批单**（`202607131001000173869`），其第二个签到点落在 7-14 早上 10:44；按当前「按 visit 日期」的聚合口径，它会出现在 7-14 的查询结果中，导致业务方误以为重复。

#### 决策

1. **里程聚合维度统一为审批单**。
2. **日期归属**：该审批单**第一次签到**的 `business_date`。
3. **填报里程**：审批单内驾车 visit 的 `reported_distance_km` 用相邻段差值求和，得到真实总里程。
4. **估算里程**：仅统计审批单内驾车相邻段的 route 距离之和。
5. **非驾车**（公共交通、陪同拜访、特殊签到、虚拟客户）不计入里程。
6. **「今日累计里程」**作为校验字段读取，用于与系统计算值交叉验证，发现不一致时打「填报异常」标记。

#### 影响

- 跨天审批单不再按 visit 日期拆分，整体归入起始日。
- 排行榜、决策页、控制台周期总览、导出、风险摘要的里程数字会统一。
- 历史数据需重新计算 `routes`、`anomalies`、`risk_summary_cache`。

#### 任务

- [x] 新增统一 helper `computeMileageByApprovalForUsers`（`backend/src/services/mileageAnalysis.ts`），按审批单首次签到日期聚合真实填报/估算里程。
- [x] 替换 `orgService.ts`、`companyDashboard.ts`、`userOverviewService.ts`、`reportGenerationService.ts`、`export.ts`、`riskSummaryService.ts` 的里程计算。
- [x] 更新 `/analytics/mileage` 路由，使用新 helper。
- [x] 控制台单日前端 `ConsolePage.tsx` 中按审批单分组的里程卡片同步使用新口径。
- [x] 钉钉解析读取「今日累计里程」作为校验字段，并存入 `visits.cumulative_mileage_km`（`backend/src/services/dingtalk.ts`、`backend/src/services/excelParser.ts`）。
- [x] 在异常检测中增加 `cumulative_mileage_mismatch`，段差值/总里程与系统计算值不一致时打数据质量异常（`backend/src/services/anomalyDetection.ts`）。
- [x] 数据库 `anomaly_weights` 初始化新增 `cumulative_mileage_mismatch` 规则（`backend/src/db.ts`）。
- [x] 提供脚本重算历史 derived 数据（`routes`、`anomalies`、`risk_summary_cache`）：使用 `npm run recompute:routes`（`backend/scripts/recomputeMileageAndRoutes.ts`），会先清空 routes、按 user/date 重算并持久化，再逐日刷新风险摘要缓存（内部会重算 anomalies）。
- [x] 前后端 `npm run build` 验证通过。

#### 本地验证中发现并修复的派生问题

- **问题**：`/analytics/mileage` 在 `date` 模式下把 `start`/`end`（undefined）原样传给了 `computeMileageByApprovalForUsers`，导致 `first_business_date >= null` / `<= null` 恒为假，单人控制台单日里程返回 0。
- **修复**：`backend/src/routes/analytics.ts` 中提取 `helperStartDate` / `helperEndDate`（`YYYY-MM-DD`）再传入 helper。
- **验证**：本地用户 `016143130224185664` 2026-07-21 返回 `{"reportedDistanceKm":88,"totalKm":87.2}`，与数据库审批单段差值一致。
- **问题**：`routeService.ts` 在 `routes` 表写入 `business_date` 时，把 `Date` 对象直接转成字符串（`Fri Jul 21 ... GMT+0800`），PostgreSQL 报 `time zone "gmt+0800" not recognized`，导致 `/routes` 以及依赖 route 重算的接口（控制台轨迹、单日异常）返回 Database error。
- **修复**：新增 `formatBusinessDate` 辅助函数，统一输出 `YYYY-MM-DD` 字符串；`mileageAnalysis.ts` 中的 `firstStopBusinessDate` 也统一格式化为 `YYYY-MM-DD`，避免 `aggregateMileageByDate` 的 Map key 变成 `Date.toString()`，导致决策页趋势 / 排行榜趋势里程为 0。
- **验证**：`/routes?user=016143130224185664&start=2026-07-21T00:00:00&end=2026-07-21T23:59:59` 返回 4 条轨迹；`/analytics/org-overview` 和 `/analytics/company-dashboard` 的 7-21 趋势里程显示为 `reportedKm=2653 / estimatedKm=1742.91`；李朝晖 6-4 单日里程 `840 / 789.4`，6-1~6-7 周期查询中 6-4 每日趋势估算里程不再为 0。
- **新增根因（2026-07-22）**：`routes` 表只保存了少部分 user/date 的轨迹（本地 823 对有 visits，只有 820 条 route 段且分布不均）。周期视图/排行榜直接读 `routes` 表做估算，单日控制台则每次调用 `/routes` 实时重算，所以出现「单日正确，周期 0」的现象。
- **处理**：
  - 新增 `backend/scripts/fillMissingRoutes.ts` 并注册 `npm run fill:routes`：只计算缺失的 route，不删除已有数据，避免高德 QPS/日限流。
  - 将 `backend/scripts/recomputeMileageAndRoutes.ts` 改为**增量模式**（默认），只补缺失的 route；只有显式加 `--full` 才会全量清空重算。
  - 本地已执行 `npm run recompute:routes`（后因高德 `CUQPS_HAS_EXCEEDED_THE_LIMIT` 部分失败），随后执行 `npm run fill:routes` 补全剩余缺失的 route。
  - **二次根因**：第一次 `npm run fill:routes` 实际未写入任何 route。原因是脚本把 PostgreSQL 返回的 `business_date`（`date` 类型，被 `pg` 驱动解析为 UTC 午夜 `Date`）直接用 `.toISOString().split("T")[0]` 转成日期字符串，得到的是 UTC 日期（比北京时间晚一天）。例如 2026-07-21 被转成 2026-07-20，导致 `computeAndPersistRoutes` 查询不到 visits，所有缺失对都被判定为无 route。
  - **二次修复**：以下脚本/文件统一改用 `formatBeijingDate(date)` 把 UTC `Date` 转回北京日期：
    - `backend/scripts/fillMissingRoutes.ts`
    - `backend/scripts/recomputeMileageAndRoutes.ts`
    - `backend/scripts/recomputeAnomalies.ts`
    - `backend/scripts/refreshRiskCache.ts`
    - `backend/scripts/refreshRiskCacheFromExistingRoutes.ts`
    - `backend/scripts/seed.ts`（同时补填缺失的 `business_date` 插入值）
    - `backend/src/services/syncCheckService.ts`（昨日日期取 `getYesterdayBeijing()`）
  - 修复后再次执行 `npm run fill:routes`，504 对缺失 user/date 成功补算 route；`routes` 表从 786 条增加到 1290 条；`drive_count >= 2` 且 `route_count = 0` 的对只剩 1 条（01352741115136031574 @ 2026-07-22，该审批单实际首次签到在 2026-07-21，route 已按首次签到日期归入 2026-07-21）。
  - 随后执行 `npm run recompute:routes`，对 49 个日期刷新 `risk_summary_cache`，确保 `/analytics/risk-summary` 与周期视图一致。
  - **验证**：李朝晖 6-1~6-7 周期总览中，6-4 每日趋势估算里程由 0 变为 `789.4`，与单日控制台 `840 / 789.4` 一致；其余多日估算里程也均由 0 补全。前后端 `npm run build` 通过。
  - 线上部署后建议先跑 `npm run fill:routes`；若需要彻底重建，再跑 `npm run recompute:routes -- --full`。

---

#### 今日累计里程校验逻辑

1. **字段读取**：钉钉多 stop 解析器读取每个签到点的「今日累计里程」，存入 `visits.cumulative_mileage_km`。
2. **段差值校验**：对审批单内每一对相邻驾车签到点，比较：
   - `系统段差值` = 当前 stop 终点读数 - 上一 stop 终点读数（或 `reported_distance_km` 差值）。
   - `字段段差值` = 当前 stop 今日累计里程 - 上一 stop 今日累计里程。
   - 若 `|字段段差值 - 系统段差值| > 阈值（1 km 或 5%）`，则对该段打异常标记。
3. **总里程兜底校验**：比较审批单最后一个 stop 的「今日累计里程」与系统计算的真实总里程，若不一致也打异常标记。
4. **不修改真实里程**：校验仅作为异常提示，真实里程仍使用里程表读数计算。

---

## 已上线

### Phase 1：数据治理 + 控制台增强

- ✅ 1A 钉钉宽表解析 & 数据模型扩展
- ✅ 1B 批量地理编码 + 失败 fallback + 手动坐标修正接口
- ✅ 1C 里程对比分析 + 新增异常类型
- ✅ 1D Dashboard 合并地图轨迹 + 决策系统下钻

### Phase 2：可配置权重后台 + 行为评分

- ✅ 创建 `anomaly_weights` 配置表并初始化 8 条规则
- ✅ 后端权重 CRUD 接口
- ✅ `detectAnomalies` 读取权重配置
- ✅ 风险评分接口与决策系统排序
- ✅ 前端「规则配置」页面

### 数据质量修复

- ✅ Excel 重复导入去重
- ✅ 清理历史重复/mock 数据
- ✅ 地图点位防御性去重

### Dashboard UI/UX 优化

- ✅ 异常事件结构化展示
  - 涉及两地（mileage_deviation / route_detour）显示为 `A → B` 标题
  - 副标题显示 `填报 xx km vs 高德 xx km · 偏差 xx%`
  - 风险等级 tag 位于文字左侧
  - 后端 `anomalies` 表新增 `metadata` JSONB 字段
- ✅ 日期选择自动填充第一个可用日期，仍需点击「查询」加载
- ✅ 统计卡片调整
  - 「总里程 vs 估算里程」卡片移到第二行
  - 总里程 = 用户填报里程
  - 估算里程 = 高德路线规划里程
  - 无填报时显示「未填报」
- [ ] 字段命名待讨论：「停留点数」「停留时长」是否改名或移除

### Step 1：查询优化

- ✅ 数据库索引（visits / stops / routes / anomalies / risk_summary_cache）
- ✅ 新建 `risk_summary_cache` 预计算缓存表
- ✅ 每日凌晨 2 点定时任务增量计算前一天缓存
- ✅ `/analytics/risk-summary` 历史日期优先读缓存，今天实时计算
- ✅ 决策系统默认展示昨天数据
- ✅ 路线规划结果已持久化到 `routes` 表，缺失时补算

### Step 2：Date Range 支持

- ✅ 决策系统增加快捷筛选：今天 / 昨天 / 本周 / 本月 / 自定义
- ✅ 本周/本月默认不包含今天；自定义范围含今天时给出提示
- ✅ 新增 `/analytics/risk-summary/range` 基于日缓存聚合
- ✅ Dashboard 日期选择器改为 RangePicker，默认昨天单日
- ✅ 后端 `/stops`、`/routes`、`/analytics/mileage`、`/analytics/anomaly` 支持 `start` + `end`
- ✅ 员工卡片下钻链接携带 `start`/`end`，Dashboard 可按范围加载

---

## 一期反馈需求

> 来源：一期功能上线后业务方反馈收集与产品经理沟通确认。
> 核心原则：**尽量少做新功能，尽量复用现有能力；不重新调用高德 API，以数据聚合计算为主。**

### 背景与定位

一期上线后暴露出两个核心问题：

1. **入口分散**：控制台、日历视图、周期总览、决策系统各自为战，用户需要在多个页面间跳转。
2. **视角混乱**：团队 / 个人 / 区域等概念未统一，导致地图、排行榜、轨迹等内容的展示方式不一致。

结论：**把项目当作 Dashboard + 查询工具来设计**。Dashboard 负责总览和下钻入口；查询页负责承载所有查询视角。

### 产品架构决策

#### 1. 页面结构：Dashboard + 统一查询页

| 页面 | 职责 | 内容 |
|---|---|---|
| **Dashboard（决策系统首页）** | 总览 + 下钻入口 | 核心指标卡、趋势图、Top 异常、快捷入口 |
| **查询页（原 Console / 日历视图 / 周期总览）** | 所有查询与分析 | 一个页面，通过级联选择器和日期选择器切换查询范围与视图 |

**注意**：CalendarView 与 PeriodOverview 不再作为独立页面存在，它们是查询页在个人层级下不同日期模式的表现。

#### 2. 查询范围：四级级联选择

基于钉钉通讯录的部门树，查询范围四级级联：

```
全公司 > 部门 > 子部门 > 个人
```

- **"子部门"不是独立实体**，它就是部门树中的下一级节点；前端不会展示"子部门"这种字段，只显示真实部门名称。
- 组织架构直接走钉钉通讯录同步，当前只有销售部等部门划分了子部门，但系统层面统一按树形处理。
- 父级查询结果支持下钻到子级，**另开标签页**打开并自动带入对应筛选条件。

#### 3. 单选互斥规则

| 选择层级 | 说明 |
|---|---|
| 全公司 | 部门、人员选择器不可用 |
| 部门 | 只能选一个部门，人员选择器不可用；可从结果下钻到子部门或个人 |
| 子部门 | 同部门逻辑，范围限定在该子部门 |
| 个人 | 只能选一个人，部门选择器不可用 |

#### 4. 日期选择器

使用统一的日期范围选择器，**本身同时支持单日和范围**，无需额外的单日 / 区间切换开关。

#### 5. 视图内容

| 查询范围 | 日期模式 | 展示内容 |
|---|---|---|
| 全公司 / 部门 / 子部门 | 单日或区间 | 指标卡 + 热力图 + 排行榜 + 趋势图 + 里程对比图 |
| 个人 | 单日 | 日历视图 / 单日轨迹 / 异常清单 |
| 个人 | 区间 | 周期总览（趋势、拜访统计、里程对比等） |

**排行榜**：不需要维度切换，就是一个表格，用户通过点击表头字段排序。

**趋势图**：复用当前决策台的图表设计，展示拜访次数、里程情况。

**热力图**：在公司 / 部门 / 子部门层级均展示，只是数据范围不同。

**个人轨迹**：仅在个人单日模式下展示，避免多人轨迹叠加成"毛线团"。

#### 6. 行为报告

每一层级都可以生成对应范围的行为报告：

- 全公司行为报告
- 部门行为报告
- 子部门行为报告
- 个人周期报告（已有功能保留）

**发送方式**：暂定统一发送到当前群聊，个人单独发送延后处理。

#### 7. 权限与数据范围

| 角色 | 可查询范围 |
|---|---|
| admin | 全公司 / 任意部门 / 任意个人 |
| manager | 自己部门及其子部门 / 自己团队成员 |
| staff | 仅个人 |

### 任务拆分

- [x] **F1. 前端：重构查询页为统一入口**
  - 合并 ConsolePage / CalendarView / PeriodOverview 为单一查询页
  - 顶部放置四级级联选择器 + 日期范围选择器
  - 根据选择范围动态渲染组织视角或个人视角

- [x] **F2. 前端：组织视角看板**
  - 指标卡（总拜访、人均拜访、总里程、人均里程、异常数、平均停留时长）
  - 热力图
  - 排行榜表格（支持表头排序）
  - 趋势图（复用现有决策台图表）
  - 里程对比图（填报里程 vs 估算里程）

- [x] **F3. 前端：个人视角内容迁移**
  - 单日模式：迁移现有日历视图 + 单日轨迹 + 异常清单
  - 区间模式：迁移现有周期总览

- [x] **F4. 前端：Dashboard 下钻入口**
  - Dashboard 增加下钻到查询页的快捷入口
  - 从 Dashboard 的 Top 异常 / Top 部门 / Top 人员点击后，新标签页打开查询页并带入条件

- [x] **F5. 后端：按部门层级聚合数据**
  - 新增 `/analytics/org-overview` 接口，支持按公司 / 部门 / 子部门范围聚合拜访、里程、异常、停留等数据
  - 不重新调用高德 API，基于现有 `visits`、`stops`、`routes`、`anomalies` 表做聚合

- [x] **F6. 后端：组织架构数据支持**
  - 新增 `/analytics/org-tree` 接口，从 `visits.department` 解析部门树
  - 与 `users` 表打通，按用户最常出现的叶子部门确定归属

- [x] **F7. 前端：排行榜表头排序**
  - 移除维度切换器，改为表格表头排序

- [x] **F8. 前端：父级下钻子级（新标签页）**
  - 组织视角排行榜中，点击部门 / 子部门 / 人员行，新标签页打开查询页并自动定位
  - Dashboard 部门分布表也支持下钻到对应组织范围

- [x] **F9. 行为报告发送到钉钉文档（知识库）**
  - 全公司 / 部门 / 子部门 / 个人周期报告均支持生成并写入钉钉文档
  - 文档目录结构：`外勤行为分析报告 / 公司报告 / {日报,周报,月报}`、`01. 销售部 / 00. 部门报告 / {日报,周报,月报}`、`01. 销售部 / 01. 子部门 / 员工姓名 / {日报,周报,月报}`
  - 目录支持手动 `XX. ` 序号前缀，代码按 base 名称匹配
  - 自动同步调度：日报每天 21:00、周报每周日 18:00、月报每月 30 日 18:00（北京时间）
  - 范围：最近 14 天有数据的节点/人员；无数据时生成「无拜访」占位报告
  - 实现：`backend/src/services/reportGenerationService.ts`、`dingtalkDoc.ts`；调度入口 `startReportGenerationScheduler()`
  - 前端控制台顶部筛选区增加「导出到钉钉文档」按钮
  - 后端手动重跑接口：`POST /export/generate-reports`（`daily|weekly|monthly`）
  - 待完善：AI 摘要、地图截图嵌入、消息通知

- [x] **F9.5 全公司部门归属与角色治理（F10 前置阻塞项）**
  - 背景：系统需支持全公司员工，不只销售部。部分销售人员因客户群管理同时挂在销售渠道，但其拜访数据应归属销售部子部门。`visits.user_id` 存在姓名/离职/测试账号等异常情况，需要统一对齐钉钉 `userid`。leader 角色需具体到部门，并预留 `super_admin`（老板/管理员）角色。
  - 目标：
    - 全公司员工 `user_id` 统一对齐钉钉 `userid`，离职人员标记，测试/车辆账号标记无效；
    - 仅将「销售渠道」中同时也是销售部子部门员工的数据，按人合并到对应销售部子部门；
    - 其他部门（软件业务部、产品部、供应链管理部等）数据保持原样；
    - 在 `users` 表中增加 `leader_dept_ids` 和 `is_super_admin` 字段，并初始化。
  - 治理步骤（按此顺序执行）：
    1. **user_id 归一化**（`npm run f9:normalize-user-ids`）：
       - 精确匹配：visits.user_id = dingtalk_users.userid；
       - 姓名匹配：visits.user_name = dingtalk_users.name；
       - 已离职且对不上：标记 `is_resigned = true`；
       - 车辆/测试账号：标记 `is_invalid = true`；
       - 同步更新 `routes`、`stops` 的 `user_id`。
    2. **角色字段初始化**（`npm run f9:init-leader-roles`）：
       - `users` 表增加 `leader_dept_ids BIGINT[]` 和 `is_super_admin BOOLEAN`；
       - 从钉钉 `dept_manager_userid_list` 读取各部门 leader；
       - 设置 `super_admin`：陈盐、陈列。
    3. **销售渠道数据归并**（`npm run f9:merge-sales-channel`）：
       - 仅处理 `visits.department` 属于销售渠道相关字符串的记录；
       - 优先按用户是 leader 的销售部子部门归并，其次按钉钉中属于的销售部子部门归并；
       - 同时修正所有 `销售部-%` 记录中错误的子部门归属；
       - 非销售部员工（含客户公司、渠道管理部）的记录保持原样。
    4. **重算派生数据**：
       - `npm run recompute:anomalies`（内部会刷新 `risk_summary_cache`）。
  - 输出物：3 个治理脚本 + 部署执行文档。
  - 本地验证结果（2026-07-15）：
    - 同步 144 部门 / 268 用户；
    - 32 个 visits 用户中，30 精确匹配、2 按姓名匹配、2 已离职、2 无效；
    - 销售渠道 398 条记录全部归并到销售部子部门；
    - 初始化 23 位 leader、2 位 super_admin；
    - 跨部门用户数为 0，销售渠道无残留记录。

- [x] **F10. 组织排行榜行内展开下钻（F9.5 完成后实施）**
  - 前置条件：F9.5 完成。
  - 展示规则：
    - **销售部**：全部子部门都展示，包括暂无数据的海外业务部、软件业务部；
    - **以下部门不展示**：财务、人力资源、市场营销、销售渠道、销售渠道2、供应商、渠道及销售管理部、研发；
    - **其他部门**：有外勤数据时展示，无数据时不展示。
  - 后端：`/analytics/org-overview` 支持按部门节点聚合，返回节点是否有下一级可展开；销售部子部门始终返回，被排除部门过滤，其他部门按当前日期范围内是否有数据决定是否返回。
    - 实现：`backend/src/services/orgService.ts` 增加 `hasChildren` 字段、`EXCLUDED_TOP_DEPARTMENTS` 过滤、销售部子部门兜底查询。
  - 前端：`OrgQueryPanel` 的排行榜表格支持行内展开（Semi Table `expandedRowRender`），懒加载下一级数据；展开路径跟随上述规则。
    - 实现：`frontend/src/components/OrgQueryPanel.tsx` 维护 `expandedKeys`、`childMap`、`loadingChildren`，按需调用 `fetchOrgOverview`。
  - 交互：行首展开箭头用于行内浏览，名称列继续新标签页下钻；人员名称按普通文字链接展示，不使用 Tag。
  - UI 细节：Semi UI 默认 stroke 风格展开箭头（`IconChevronRight`/`IconChevronDown`）；嵌套表格缩进 4px；表格尺寸 `size="small"`；内容超出卡片宽度时内部横向滚动，不撑破布局。
  - 补充修正（级联选择器）：控制台 `ConsolePage` 的查询范围级联选择器与后端 `/analytics/org-tree` 同步应用 `EXCLUDED_TOP_DEPARTMENTS` 过滤，财务、人力资源等被排除部门不再出现在选择器中。
    - 实现：`backend/src/services/orgService.ts#buildOrgTree` 过滤被排除父部门；`frontend/src/pages/ConsolePage.tsx#buildCascaderData` 再次兜底过滤。
    - 匹配规则：支持前缀匹配，因此「财务部」「人力资源」「市场营销部」「销售渠道2」「销售渠道-xxx」等变体均会被过滤。
  - 本地验证结果（2026-07-15）：
    - 公司视角返回销售部（置顶）、供应链管理部、产品部；
    - 销售部展开返回 7 个子部门（含海外业务部、软件业务部 0 数据）；
    - 子部门展开返回人员列表；
    - `/analytics/org-tree` 仅返回产品部、供应链管理部、销售部；
    - 前后端 `npm run build` 通过。

- [x] **F10.5 控制台级联选择器支持父部门直属人员 & 钉钉同步按最深部门归属**
  - 问题：从部门排行榜点击李朝晖跳转到个人控制台后，级联选择器空白，仅右侧显示「当前：个人 李朝晖（date）」。
  - 根因：
    1. 前端 `ConsolePage` 渲染级联选择器时，父部门有子部门的情况下会丢弃父部门直属人员；
    2. 后端 `syncContacts` 按部门遍历顺序决定 `source_dept_id`，李朝晖被先遍历到的「销售部」收走，未落到其真实子部门。
  - 修复：
    1. 前端 `buildCascaderData` 为父部门直属人员增加「直属」虚拟子节点；`getCascaderValueFromState` 同步支持从父部门 `userIds` 中定位用户；`parseCascaderValue` 将「直属」节点按部门范围解析。
    2. 后端 `syncContacts` 先聚合每个用户的完整 `dept_id_list`，再按部门深度取最深部门作为 `source_dept_id`；仅挂在父部门的人员（如总 leader）仍保留在父部门。
  - 文件：`frontend/src/pages/ConsolePage.tsx`、`backend/src/services/dingtalk.ts`
  - 本地验证（2026-07-16）：前后端 `npm run build` 通过。

### 架构落地后待继续细化的原始需求

以下是一期反馈中的其他需求，已通过统一查询页奠定数据基础，下一步可按优先级逐个实现：

- [ ] **手动同步会失败**：排查钉钉同步失败根因，增加错误提示与重试机制。
- [ ] **首页布局优化**：Dashboard 进一步突出热力图，优化信息层级。
- [x] **单人单日轨迹内容展示**：把「异常事件」扩展为「轨迹内容 & 异常」，展示起点/途径点/终点、客户名称、相邻点高德距离；异常事件拆分为「轨迹内容」和「异常事件」两个区块；Timeline 上仅展示可解释清楚的异常 tag（里程异常、异常出行、缺原因）。详见下方「轨迹内容 & 异常卡片设计」。
- [x] **住址白名单（home 地址）**：已支持从 `backend/data/employee_addresses.xlsx` 导入员工常住地址到 `users.home_address`，重复签到检测时自动排除命中住址的 visit。LCS 子串匹配 + 地理编码 500 米半径兜底，可处理门牌号/楼栋号插入等模糊地址。
- [ ] **办公室白名单**：管理员维护办公室地址/坐标，重复签到检测时排除。待业务方提供办公室地址表。
- [ ] **洪晨备住址未匹配**：2026-07-20 导入员工住址时，Excel 中的「洪晨备」在系统 `users` 表和 `visits` 表均无匹配记录，暂无法自动写入 `home_address`。后续需人工确认其在系统中的真实姓名，或补充钉钉通讯录同步后重新导入。
- [ ] **周期总览导出并发钉钉**：个人/组织报告均支持发送到当前群聊。
- [ ] **日历视图页面优化**：调整单日视图布局。
- [ ] **地图加载优化**：排查 40 秒加载慢的原因（地图脚本/数据量/路径规划），针对性优化。
- [ ] **网站栏目标题优化**：统一导航命名，提升可读性。
- [ ] **手动调整 `dingtalk_users.source_dept_id`**：管理员页面允许修正特殊角色（如 sub leader、跨部门人员）在组织架构树中的默认归属部门。优先级低，待有明确业务场景后再实现。

### 排除项 / 延后项

- **风险相关改动**：风险评分、风险摘要等暂不改，下一步再处理。
- **个人单独发送钉钉**：延后。
- **新的高德 API 调用**：本期不涉及。
- **车辆 / 油卡 / 油耗模型**：维持暂缓状态。

---

## 已完成的细化设计：轨迹内容 & 异常卡片

> 完成时间：2026-07-14
> 相关文件：`frontend/src/components/TrajectoryTimeline.tsx`、`frontend/src/pages/ConsolePage.tsx`

### 设计结论

1. **卡片结构**
   - 左侧卡片标题改为「轨迹内容」
   - 内部分为「轨迹内容」和「异常事件」两个可折叠区块
   - 「轨迹内容」默认展开，右侧显示 stroke 风格展开/收起 icon
   - 「异常事件」默认收起，右侧显示 stroke 风格展开/收起 icon，展开后展示当天异常列表
   - 轨迹内容使用 Timeline 组件，节点标记与右侧地图 marker 完全对应

2. **Timeline 节点字段**
   - 时间：`HH:mm`（不显示秒）
   - 地址：`visit.address` 或 `visit.location_name`，超过 20 字省略，hover 显示全部
   - 客户名称：`visit.customer_name`（有则展示）
   - 下一段距离：`routes.distance_km`，用灰色 tag 展示
   - 起/途/终 mark 颜色与地图一致：起=绿 `#52c41a`、途=蓝 `#1890ff`、终=红 `#ff4d4f`、公=紫 `#722ed1`

3. **Timeline 异常 tag**
   - 橙色主题（浅橙背景 `#fff7e6`、橙边框 `#ffbb96`、橙文字 `#fa8c16`）
   - 所有异常 tag 统一样式，无 icon
   - hover tag 展示详情
   - 仅展示三类 tag：
     - 里程异常（合并 `mileage_deviation` / `route_detour` / `mileage_reading_invalid`）
     - 异常出行（`invalid_trip_type`）
     - 缺原因（`missing_special_reason`）

4. **不展示的异常（保留在异常事件列表）**
   - 停留过长 / 长时间未移动：打卡时间无法区分到达/离开，口径不清
   - 重复签到：需要住址/办公室白名单
   - 拜访量不足：跨日期聚合，不适合单日 Timeline

### 后端规则清理

- [x] 删除 `route_detour` 异常规则，弃用两点直线距离
- [x] `mileage_deviation` 改名为「里程异常」，权重调整为 0.30
- [x] 清理 Excel 上传结果中的 `totalDistanceKm` 直线距离摘要
- [x] 清理 `ConsolePage.tsx` 中的直线距离 fallback 计算
- [x] 新增 `backend/scripts/recomputeAnomalies.ts`，用于重新跑历史异常检测
- [x] 已执行：本地和线上分别运行 `npm run recompute:anomalies`（2026-07-20）

### 待业务同事补充的规则

- [ ] 停留时长/停留过长口径：打卡时间是到达还是离开，是否需要 30 分钟阈值
- [ ] 重复签到白名单：住址/办公室地址排除
- [ ] 异常出行方式阈值：目前 5 km 是否合适

### 数据治理方向

- 后续治理目标：**一个成员对应一个部门**
- 当前跨部门记录先保留，等 HR 部门树整理后再统一处理

---

## 异常标签体系三层分类（2026-07-16 讨论确定）

> 结论：异常标签不再统一作为「违规判定」，而是按用途分为三层，分别服务于数据修正、行为观察与系统判定。

### 分层定义

| 层级 | 定义 | 用途 | 前端展示位置 |
|---|---|---|---|
| **事实层** | 填报或操作本身存在的问题 | 指出数据缺漏，可推给员工补全 | 轨迹内容 Timeline、导出报告 |
| **分析层** | 对员工行为模式的描述 | 供管理者观察判断，不下结论 | Console Page 卡片、导出报告 |
| **判定层** | 基于数据可直接得出的统计结论 | 作为管理参考，但不直接处罚 | Console Page 卡片（暂缓外显） |

### 规则清单与状态

| 层级 | 规则 key | 名称 | 状态 | 说明 |
|---|---|---|---|---|
| 事实层 | `mileage_reading_invalid` | 填报异常 | active | 出发/终点读数缺失、读数倒挂、超上限 |
| 事实层 | `missing_special_reason` | 特殊签到缺原因 | active | 特殊签到未填写原因 |
| 分析层 | `duplicate_location` | 重复签到 | active | 过去两周同一地点重复签到 ≥ 8 次 |
| 判定层 | `low_visit_count` | 拜访量不足 | active | 过去 5 个工作日累计签到 < 15 次 |
| 判定层 | `mileage_deviation` | 里程偏差 | active | 填报里程 vs 高德推荐差异较大 |
| 判定层 | `route_detour` | 路径绕行 | 已弃用 | 两点直线距离口径已弃用 |
| 判定层/事实层 | `invalid_trip_type` | 异常出行方式 | deactivate | 出行方式与里程不匹配 |
| 分析层 | `long_idle` | 长时间未移动 | deactivate | 相邻签到间隔较长 |
| 分析层 | `long_stop` | 停留过长 | deactivate | 同地点多次打卡聚合，口径不清 |

### 关键决策

1. **重复签到阈值**
   - 过去两周同一地点 ≥ 8 次
   - 后续需补充住址/办公室白名单，避免出发点等固定位置误报

2. **停留时长/停留过久规则暂缓**
   - 原因：钉钉数据多为单次打卡，无法精确计算停留时长；出差住宿、吃饭、客户难缠等都会导致停留久，解释理由难证伪
   - 待补充：住址/办公室白名单、拜访内容 300 字强制填写、订单/出货数据接入后再评估

3. **判定层规则保留 active，但降低展示强度**
   - 拜访量不足、里程偏差作为「数据结论」展示，不直接等同于「异常」
   - 文案避免使用「异常」「违规」等定性词汇

4. **风险评分暂缓**
   - 当前风险分计算逻辑暂不调整
   - 决策系统首页风险分卡片先留空或隐藏
   - 待标签体系稳定后重新设计风险分算法

5. **不同层级展示位置**
   - Console Page 卡片：分析标签 + 判定标签（以数据结论形式展示）
   - 轨迹内容 Timeline：事实标签
   - 导出报告：事实标签 + 分析标签

---

## 风险内容更新（2026-07-20 讨论确定）

> 来源：业务方对风险规则、周期口径、展示入口的重新梳理。
> 核心原则：**以 ConsolePage 作为主要风险展示入口，按业务周/月查看；判定层风险简化为 3 条，其余禁用。**

### 业务周期定义

- 以每年 **6 月 1 日（周一）** 为第 1 周起点。
- 业务周与自然周重合：**周一 00:00 ~ 周日 23:59**。
- 月：当前先按自然月，后续再决定是否改为业务月。

### 启用的风险规则（判定层，参与评分）

| 规则 key | 名称 | 触发条件 | 周期 | 权重 |
|---|---|---|---|---|
| `low_visit_count` | 拜访量不足 | 当前完整业务周拜访量 < 10 次 | 当前业务周（仅在周日展示） | 0.25 |
| `duplicate_location` | 重复签到 | 当前业务周（周一到当前日）同一地点签到 ≥ 3 次 | 当前业务周已过的部分 | 0.15 |
| `mileage_deviation` | 里程偏差 | 填报里程 > 高德估算里程 × 1.30 | 单日（按审批单分段） | 0.20 |

### 禁用规则

以下规则暂不启用（`enabled = false`）：
- `long_stop` 停留过长
- `long_idle` 长时间未移动
- `route_detour` 路径绕行
- `invalid_trip_type` 异常出行方式
- `missing_special_reason` 特殊签到缺原因
- `mileage_reading_invalid` 里程读数异常

### 排除地址

- 员工住址（已有 `users.home_address` + 白名单匹配）
- 公司地址：`广东省深圳市宝安区创维数字大厦`（新增全局排除）

### ConsolePage 展示方案

#### 1. 日期选择器快捷选项

在 DatePicker 左侧垂直排列 5 个快捷选项：
- 本周
- 上周
- 过去两周
- 过去三周
- 上月

点击后自动设置对应 date range，不支持今日/昨日。

#### 2. 单日视图

- 里程偏差：每日展示
- 重复签到：按当前业务周（周一到当前日）实时计算，每日展示
- 拜访量不足：仅在当前业务周周日展示本周数据；非周日不展示

#### 3. 范围视图（OverviewPanel）

- 选择 5 个快捷选项之一时，每日趋势图上方的 alert 区域展示三个风险 tag。
- 每个 tag 可展开，展开后展示该 tag 对应的具体日期（与现有 UI 一致，只改内容）。
- 月范围（上月）与周范围展示方式相同。

#### 4. 组织视角风险展示（待实现）

ConsolePage 作为统一查询入口，已支持全公司 / 部门 / 子部门 / 个人四级查询。当前组织视角（`scope != person`）只展示排行榜和热力图，缺少风险聚合。需要补充：

- **统一的风险列**：在 `OrgQueryPanel` 排行榜中增加风险列，展示 4 个 tag：
  - 拜访量不足（判定层，参与评分）
  - 重复签到（判定层，参与评分）
  - 里程偏差（判定层，参与评分）
  - 填报异常（事实层，不参与评分，仅展示）
- **展示规则**：在公司 / 部门 / 子部门任意维度下，排行榜结构保持一致，都有风险列。只要该节点下级有命中某规则，就在对应行显示该 tag；不展示具体数量、比例或异常详情。
- **下钻规则**：点击部门 / 子部门 / 人员行，新标签页打开 ConsolePage 并带入当前 filter（`scope`、`node`、`user`、`start`、`end` 保持一致）。进入下一层后，才能看到该层更详细的风险内容（如个人维度的具体异常描述）。
- **风险指标卡**：不展示“命中多少人”这类负向指标。改为展示正向指标，如：
  - 拜访达标率：周期内拜访量达标人数 / 总人数
  - 里程准确率：周期内无里程偏差审批单数 / 有里程审批单总数
  - 其他正向指标待补充
- **Tag 样式**：沿用 ConsolePage 当前颜色，本期不重新设计。
- **后端接口**：复用 `/analytics/org-overview` 增加 `risk` 相关字段，或新增 `/analytics/org-risk-overview`，基于 `anomalies` 表和当前启用规则聚合，不依赖 `risk_summary_cache`。
- **实现顺序**：先完成 ConsolePage 高维度风险聚合，再改造 DecisionPage。

#### 5. 组织视角布局与省份分布（待实现）

- **布局调整**：非人员视角下，将「趋势分析」与「拜访热力图」放在同一行（等宽），下方放置「排行榜」及「其他卡片」。
- **省份分布 Donut Chart**：在组织视角增加一个 donut chart，展示拜访次数按省份分布。默认展示前 5 个省份，其余合并为「其他」。公司视角意义最大，部门 / 子部门视角可酌情展示或折叠。
- **数据来源**：当前 `visits` 表没有 `province` 字段，需从 `address` 中按前缀提取省份，或后续通过 geocoding 补全。具体方案待实现时确定。
- **其他卡片**：人均拜访次数、客户覆盖数。

### 文案规范

异常描述中不展示「第 N 周」，直接展示日期范围，例如：
- 拜访量不足：`2026-06-02 ~ 2026-06-08 拜访量 8 次，低于 10 次阈值`
- 重复签到：`2026-06-09 ~ 2026-06-11 同一地点重复签到 3 次，超过 2 次阈值`
- 里程偏差：`A → B 填报 15 km vs 估算 10 km，超出 50%`

### 待后续处理

- **ConsolePage 与 DecisionPage 定位确认**：
  - ConsolePage 是统一查询入口，承载全公司 / 部门 / 子部门 / 个人四个层级的查询与分析。
  - DecisionPage 是 Dashboard（全局风险驾驶舱），负责全局风险总览与下钻入口，不重复做查询页功能。
- **下一步顺序**：先完成 ConsolePage 的「组织视角风险展示」（高维度风险聚合），待稳定后再改造 DecisionPage。
- **DecisionPage 改造方向（先写入计划）**：
  - 去掉 `高风险 / 可疑 / 正常` 分级卡片，因为风险评分算法仍处于暂缓状态，分级缺乏可靠依据。
  - 顶部展示正向指标卡：拜访达标率、里程准确率等（与 ConsolePage 组织视角保持一致）。
  - 部门风险排行表：按部门展示风险 tag（规则同 ConsolePage 组织视角），点击下钻 ConsolePage 部门 / 子部门视图。
  - 区域拜访热力图保留，但折叠或置于第二屏，作为补充分析。
  - 数据接口：复用 ConsolePage 高维度风险聚合接口，不单独新增。
- **总览入口与日期定位**：当前由 ConsolePage 的快捷选项承担周期总览；全局视角（公司/部门维度）后续在 DecisionPage 实现。

---

## 待开发

---

### Step 3：钉钉 API 自动接入

#### 前置条件

- ✅ 钉钉开放平台企业内部应用
- ✅ `appKey` / `appSecret`
- ✅ 审批模板 ID（`process_code`）
- ✅ 「OA 审批管理」权限 `qyapi_aflow`
- ✅ 「通讯录读取」权限（用于反查 user_name，可见范围需覆盖全部员工）

#### 已搭建框架

- ✅ AccessToken 获取与内存缓存（`backend/src/services/dingtalk.ts`）
- ✅ 拉取审批实例列表（`topapi/processinstance/listids`）
- ✅ 拉取审批实例详情（`topapi/processinstance/get`）
- ✅ 新增 `raw_approvals` 表保存完整审批实例原始 JSON
- ✅ 专用解析器处理「用车里程登记&客户签到」多段行程表单
  - 一条审批拆成多个 visit 点
  - 从车辆字段提取用户名/车牌
  - 通过 `topapi/v2/user/get` 反查真实姓名
  - 跳过公共交通出行记录
- ✅ 手动同步接口 `POST /dingtalk/sync`
- ✅ 连接测试接口 `GET /dingtalk/test`
- ✅ 状态查询接口 `GET /dingtalk/status`
- ✅ 根据模板名称反查 `process_code` 接口 `GET /dingtalk/discover`
- ✅ 每日凌晨 2:30 定时同步任务
- ✅ 前端「数据同步」页面（/sync）
- ✅ 环境变量模板（`backend/.env.example`）

#### 待完成 / 已知问题

- [ ] 通讯录可见范围生效后，公共交通记录的真实姓名会自动补全
- [ ] 根据实际表单使用一段时间后再微调解析规则（如客户名称、特殊签到）
- [ ] 从钉钉同步用户/部门信息到 `users` 表（可选，目前从 visits 聚合用户）

---

### Step 3.5：钉钉同步后的数据修复与质量治理（当前重点）

接入真实钉钉数据后发现的问题：

#### 3.5.1 时区统一（高优先级）

- **问题**：数据库存 UTC，但钉钉返回北京时间；前后端部分接口按 UTC、部分按 `+08:00` 查询，导致选日期后内容为空、地图不显示、缓存算空。
- **方案**：所有时间统一按 **北京时间（Asia/Shanghai）** 处理。
  - 钉钉解析时把北京时间字符串正确转 UTC 存储
  - 所有查询接口把前端传入的日期按 `+08:00` 解释
  - 清空 `risk_summary_cache`，按新规则重新预计算
- **任务**：
  - [x] 统一后端 `/visits`、`/routes`、`/stops`、`/analytics/*` 的时区处理（初版）
  - [x] 统一前端日期传参格式（后端已兼容，前端保持 `YYYY-MM-DDTHH:mm:ss` 无 tz 格式）
  - [x] 清空并重建风险摘要缓存（2026-06-17 / 18 / 26 已重算）
  - [ ] **待收口**：仍有 `new Date(dateStr)` / `getDay()` / 前端 `dayjs()` 本地时区依赖（详见 P0-1 时间轴语义统一）

#### 3.5.2 用户去重（中优先级）

- **问题**：`/visits/users` 按 `(user_id, user_name, department)` 去重，同一人 department 不同导致下拉框重复。
- **方案**：按 `user_id` 去重，department 取最常出现的组合。
- **任务**：
  - [x] 修改 `/visits/users` 去重逻辑（`ROW_NUMBER` 取每组出现次数最多的一条）
  - [x] 下拉框 label 只显示 `user_name`，部门作为副标题展示

#### 3.5.3 清理旧脏数据（中优先级）

- **问题**：历史同步残留 4 条 `reported_distance_km` 为负数的记录（如季昕亚 -187920），导致总里程异常。
- **方案**：
  - 删除或修正这 4 条旧记录
  - 统计时过滤负数里程
- **任务**：
  - [x] 定位并修复负里程记录（已置 NULL）
  - [x] 在 `/analytics/mileage` 加防御性过滤（仅累加大于 0 的值）

#### 3.5.4 Dashboard 与控制台定位区分（已完成 V2）

- **决策系统首页（/）**：在风险卡片下方集成「区域拜访热力图 + 部门分布」，作为管理驾驶舱。
- **控制台（/console）**：按 **单个员工 + 时间范围** 查询，展示该员工的行驶轨迹、拜访点、里程、异常。
- **任务**：
  - [x] 决策系统首页新增区域拜访分析模块
    - 新增 `/analytics/regional-overview` 接口
    - 新增 `HeatMapContainer` 组件（高德 `AMap.HeatMap`）
    - 模块包含：日期范围筛选器、部门筛选器、区域拜访热力图、部门分布表
    - 筛选器使用 Semi Design 组件
    - 日期范围与顶部决策系统筛选器独立
  - [x] 控制台保留「个人轨迹 + 风险分析」
    - 原 `Dashboard.tsx` 改名为 `ConsolePage.tsx`
    - 导航只保留「决策系统」和「控制台」，移除独立的「区域看板」tab
    - 决策系统员工卡片下钻改为 `/console`
  - [x] 地区/部门筛选器数据源：通过 `department_aliases` 映射表规范化

#### 3.5.5 部门/区域名称标准化（待补充映射，当前先探测钉钉通讯录）

> 现状：接入钉钉审批后，`visits.department` 出现 18 种不同写法，无法直接作为 Dashboard 部门筛选器。

##### 当前 department 分类

1. **已干净（无需处理）**
   - `华东宁波`、`华东昆山`、`华北一部`、`华南一部`

2. **带前缀/路径，可规则清洗**
   - `销售部-华东宁波`、`销售部-华东昆山`、`销售部-华北一部`、`销售部-华南一部`
     - → 去掉 `销售部-` 前缀即可归入干净部门
   - `销售渠道-华南区域`、`销售渠道-江苏区域`、`销售渠道-浙江区域`
     - → 待定：是映射到对应区域，还是作为独立分组？

3. **多部门拼接，需要人工映射表**
   - `华北一部,华北区域`
   - `华南区域,东南区域,华南一部`
   - `华南区域,华南一部,东南一部,销售部`
   - `江苏区域,华东昆山`
   - `浙江区域,华东宁波`
   - `深圳丹弗科技有限公司,采购部,销售部,海外业务部`

4. **需要确认是否等价**
   - `软件产品线` 是否对应 `软件业务部`？

##### 目标部门（钉钉销售部实际架构）

> 由业务方确认：华南一部、华东昆山、华东宁波、华北一部、东南一部、海外业务部、软件业务部。

##### 推进方式

- [x] **第一步：探测钉钉通讯录同步能力**
  - 调用 `topapi/v2/department/listsub` 拉取官方部门树
    - 接口已接入：`GET /dingtalk/departments?deptId=1`
    - **结论**：默认根部门 `deptId=1` 返回 `50004`（不在应用可见范围内）
    - `GET /dingtalk/probe-user?userid=xxx` 同样返回 `50002`，说明当前应用没有通讯录可见范围
    - **暂时放弃钉钉通讯录同步方案**
- [x] **第二步：实施替代方案——部门别名映射表**
  - 新增 `department_aliases` 表：`alias`（原始 department 字符串）→ `canonical_name`（规范部门）
  - 新增 `POST /analytics/init-department-aliases`：扫描 `visits` 自动生成初始映射
  - 新增 `GET /analytics/department-aliases` 和 `PUT /analytics/department-aliases` 供后续维护
  - 当前 18 条原始写法中，14 条已自动映射到 7 个规范部门，4 条待人工确认
- [x] **第三步：应用映射到 Dashboard/控制台**
  - `/visits/users` 返回规范部门
  - `/analytics/regional-overview` 按规范部门聚合
  - 保留原始 `visits.department` 不变，查询时通过 `department_aliases` 映射

##### 已处理的 4 条映射

| 原始 department | 规范部门 | 说明 |
|---|---|---|
| `软件产品线` | `软件产品线` | 按业务方要求保留原名 |
| `销售渠道-华南区域` | `销售渠道-华南区域` | 单独保留 |
| `销售渠道-江苏区域` | `销售渠道-江苏区域` | 单独保留 |
| `销售渠道-浙江区域` | `销售渠道-浙江区域` | 单独保留 |

##### 当前规范部门列表

全部数据聚合后共 10 个部门/分组：

- 华南一部、华东昆山、华东宁波、华北一部、东南一部、海外业务部、软件产品线
- 销售渠道-华南区域、销售渠道-江苏区域、销售渠道-浙江区域

> 注意：季昕亚、文武江、贺鹏程 3 人同时出现在目标部门和销售渠道分组中（因为他们的审批里既有 `销售部-xxx` 也有 `销售渠道-xxx` 的 department 写法）。

##### 待核对

业务方提到销售部实际有 21 人，分布在 7 个部门 + 陈盐（老板）。当前 visits 数据里共有 27 个不同 user_id，可能与以下因素有关：
- 部分用户只有销售渠道的审批记录
- 存在非销售部人员（如采购部、海外业务部）的审批
- 钉钉可见范围不足导致部分用户无法解析真实姓名

建议业务方核对人员名单，确认是否需要过滤非销售部用户。

##### 待 HR 输入

- 销售部正式部门树（7 个目标部门是否调整、销售渠道是否合并或重命名）。
- 每个人员的最终归属部门（尤其当前存在跨部门记录的人员：季昕亚、文武江、贺鹏程 等）。
- 历史跨部门记录处理规则：本期决定保留原样，等 HR 给定论后再处理。

---

#### 3.5.6 里程累计值口径与地图按审批隔离

> 发现时间：2026-07-02

##### 问题

接入真实钉钉审批数据后发现，`visits.reported_distance_km` 被直接 `SUM` 作为员工填报总里程，但钉钉表单里的 `累计里程N` 实际是**截至本次签到的累计值**（后一段包含前一段），导致同一审批内的多次签到被重复累加，偏差可达数倍。

数据验证（311 条有里程的审批单）：

| 校验项 | 结果 |
|---|---|
| 最后一个累计值 = 今日累计里程 | 300 / 311（96.5%） |
| 各段累计值直接相加 = 今日累计里程 | 76 / 311（24.4%） |
| 累计值与里程表读数（终点 − 起点）一致 | 272 / 311（87.5%） |
| 相邻累计值之差 = 相邻终点读数之差 | 276 / 311（88.7%） |

结论：**应取每个审批单的最后一个累计值作为该次出差总里程**，同时清洗负值、>5000 km 等异常读数。

##### 方案

**后端口径修正：**
- `/analytics/mileage` 按 `approval_id` 分组，每组取 `MAX(reported_distance_km)`，过滤异常值后再跨组求和。
- `routeService` 计算路线时按 `approval_id` 分组，组内相邻点连线，**不同审批单之间不连线**。
- `mileageAnalysis` 分段里程优先使用里程表读数差（`curr.end_odometer − prev.end_odometer`），补全首段计算。
- 导入时校验：若 `end_odometer < start_odometer` 或单次差值 > 5000 km，标记为异常读数，不写入 `reported_distance_km`。
- 历史数据：清空 `routes` 表，按新规则重算；刷新 `risk_summary_cache` 与 `anomalies`。

**前端展示调整：**
- 控制台/地图在同一天、同一员工存在多个 `approval_id` 时，需要按审批单拆分展示（如 Tab、下拉选择或卡片列表），避免把多个独立出差串成一条轨迹。
- 单个审批单内仍按时间顺序展示完整轨迹；跨审批的“汇总视图”可作为可选功能，但需明确标注“多行程合并”。

##### 任务

- [x] 后端：修正 `/analytics/mileage` 填报总里程计算逻辑
- [x] 后端：`routeService` 按 `approval_id` 分组计算路线
- [x] 后端：`riskSummaryService` 复用按审批分组的路线
- [x] 后端：`mileageAnalysis` 补全首段分段里程
- [x] 后端：钉钉/Excel 导入时校验里程读数
- [x] 后端：新增脚本清空并重算历史 `routes`、`risk_summary_cache`、`anomalies`
- [x] 前端：控制台/地图支持按审批单切换轨迹（Tab 或选择器）
- [x] 产品：里程读数异常阈值已改为环境变量配置（`MILEAGE_VALIDATION_MAX_KM` / `VITE_MILEAGE_MAX_KM`），当前默认 5000 km

---

#### 3.5.7 控制台重构：日历视图与周期总览

> 发现时间：2026-07-02

##### 背景

控制台（ConsolePage）目前以「下拉选员工 + 日期选择器 + 查询按钮」作为入口，交互较重，且没有承载「用户 + 周/月」的周期分析能力。管理者实际有两个核心查询场景：

1. **单日复盘**：看某个员工某一天的轨迹、里程、异常。
2. **周期总览**：看某个员工本周/本月的拜访趋势、里程偏差、异常分布。

Dashboard 已承担「部门维度团队总览」的职责，因此控制台应聚焦在**单个员工**的查询与分析。

##### 目标结构

控制台拆分为两个 Tab：

###### Tab 1：日历视图（单日复盘）

- **顶部**：用户选择器 + 横向日期轴（覆盖该员工所有有数据日期）。
  - 无数据日期置灰。
  - 有异常日期显示小红点（无需数量）。
  - 提供「今天」快捷定位按钮。
- **当日详情面板**（选中日期后整页刷新）：
  1. 审批单 Tab：全天总览 / 各审批单
  2. 汇总卡片：拜访点数、停留点数、总里程 vs 估算里程、异常事件
  3. 左右分栏：左侧地图轨迹，右侧异常列表

###### Tab 2：周期总览（周/月）

- **顶部**：用户选择器 + 时间范围（本周 / 本月 / 自定义），默认本月且不含今天。
- **内容**：
  - 周期汇总卡片：总拜访次数、总停留时长、总填报里程 vs 总估算里程、异常事件总数
  - 趋势图 1：每日「填报里程 vs 估算里程」折线图
  - 趋势图 2：每日拜访次数 + 停留时长柱状图
  - 用户拜访热力图（周期内所有拜访点聚合）
  - 异常事件时间线（按日期分组，点击跳转日历视图该日）

##### 后端接口需求

| 功能 | 已有接口 | 需新增 |
|---|---|---|
| 日历日期轴 | `/visits/available-dates` | 可选：标记含异常的日期 |
| 单日详情 | `/visits`、`/routes`、`/stops`、`/analytics/mileage`、`/analytics/anomaly` | 无 |
| 周期趋势图 + 汇总 | — | `/analytics/user-overview?user=&start=&end=`，返回每日聚合 |
| 周期热力图 | `/visits`（范围查询） | 无 |

##### 任务

- [x] 前端：控制台新增「日历视图 / 周期总览」两个 Tab（周期总览当前为占位，后续补内容）
- [x] 前端：日历视图横向日期轴（覆盖全部有数据日期，无数据置灰，异常红点）
- [x] 后端：`/visits/available-dates` 支持 `with_anomaly` 标记异常日期
- [x] 前端：当日详情面板按「审批单 Tab → 卡片 → 地图+异常列表」重排
- [ ] 后端：新增 `/analytics/user-overview` 聚合接口
- [ ] 前端：周期总览趋势图与热力图
- [ ] 前端：异常事件时间线及跳转日历视图

---

### Step 3.6：钉钉审批表单版本切换（新建表单 + 新映射）

> 记录时间：2026-07-30；方案确认：2026-08-05；上线：2026-08-07
> 状态：**已上线**。旧表单已停用（2026-08-07），新表单启用；**2026-08-06 18:36 之前的 v2 单均为测试数据，不入库/需清除**

#### 背景与决策

钉钉原审批表单计划修改字段：**删除「填报里程」，新增拜访情况相关字段**。已确认方案为**新建表单（新 process_code）**，不在原表单上修改。

- 旧表单（v1）：「用车里程登记&客户签到」，`PROC-F16F0514-AEE4-4E74-BBE3-574D19687EFC`
- 新表单（v2）：「用车里程登记&拜访客户签到」，`PROC-1BF061D3-38F0-4961-B41D-D41CDDDF9212`

决策理由：

- 历史数据无论如何都安全：钉钉侧历史审批单是提交时快照，改模板不回溯；系统侧原始数据完整保留在 `raw_approvals`。所以"怕影响旧数据"不是真正原因。
- 真正原因：同一 process_code 下混两套字段结构，解析映射被迫做新旧分支判断，容易静默错位（组件 ID 复用、字段改名）；且统计口径在同一表单内断裂，无法向报告读者解释分界点。
- 新表单 = 新 process_code，`raw_approvals.process_code` 天然成为 schema 版本号；**解析分发一律按 process_code，不按表单中文名**，出问题可切回旧表单回滚。

#### v2 表单结构（2026-08-05 从钉钉 API 拉取确认；2026-08-06 改版已同步）

- `出行方式`（DDSelectField）：`开车（统计里程+签到）` / `其他（签到）`，带行为联动——选「其他」时车辆、出发前读数、起终点打卡、终点读数、今日出行总里程全部隐藏（测试单证实均为 null）
- `选择出行车辆`（CascadeField）、`出发前里程读数`（NumberField）
- 拜访块 ×5：`TimeAndLocationField` 打卡 → `拜访客户N`（N=1 为 OpenDataField；N=2~5 嵌在 TableField 内）→ `现场交流照片N` → `沟通内容详情N` / `存在问题点N` → `是否前往下一地点N+1`
  - 2026-08-06 改版：删除「交流对象」字段；两个内容字段名加编号（`沟通内容详情1`…）
- 结尾：终点打卡（TimeAndLocationField）→ `终点里程读数` → `今日出行总里程`（CalculateField，= 终点−出发前，两值同源必然一致）
- **`AI总结`（DDAIField，2026-08-06 新增）**：整单一个字段，钉钉侧 AI 按块生成「总结内容1/总结内容2/…」，N 与拜访块序号对齐
- v1 的特殊签到（打卡地/特殊签到原因/签到图片）、逐段终点读数、逐段累计里程、签到次数、虚拟客户出行方式选项**全部删除**
- **拜访客户N 为必填**：v2 拜访块必有客户名，「客户名为空」只出现在开车单的起点/终点打卡（无客户字段，落入情况B 只作里程依据）及个别异常快照

#### 核心口径：「出行方式」×「客户名称」，无起终点概念

内部判断不区分起点/终点（起终点只是开车单前端呈现的字段）。每个打卡点按客户名称逐个判定（拆分多客户名后）：

- **情况A**：存在非占位的真实客户名（住址/公司/酒店不拦截，照计拜访）
- **情况B**：真实客户名数为 0——客户名为空，或全部为占位名（占位 = 匹配 `/虚拟|签到用/`，覆盖「虚拟客户」家族与 CRM 遗留占位「住址/公司（签到用）」；混合填写时真实客户照计）

| | 情况A | 情况B |
|---|---|---|
| 开车 | 计里程 + 计拜访 | 计里程，不计拜访 |
| 其他 | 展示轨迹 + 计拜访 | 展示轨迹，不计拜访 |

推论（已与业务方确认）：

- **有真实客户名即算拜访，即使在住址/公司/酒店**——v2 数据不再应用地址白名单排除；`exclude_from_visit_count` 对 v2 = 情况B 判定。v1 及 Excel 数据的地址排除逻辑完全不变。
- **一个打卡点填 N 家客户 = N 次拜访**：`visits.customer_count` 记录该打卡点客户数（v2 按 TableField 行数/OpenDataField 单值计算，无客户为 0；v1/Excel 按 customer_name 分隔符 `[,，、]` 拆分计，空名单值按 1——v1 是地址制口径，无客户名的有效签到点仍计 1 次）。全系统「拜访次数」类统计从 `COUNT(*)` 改为 `COALESCE(SUM(customer_count), 0)`（决策页/控制台/区域热力/风险摘要/日周月报/导出报告共 9 个文件约 15 处）；轨迹、停留点、里程、热力图点位数不受影响的仍按行数。
- **「客户数」同步拆分**：`COUNT(DISTINCT customer_name)` 会把「A、B」整体算一个客户，已改为 JS 侧 `splitCustomerNames` 拆分去重（orgService totalCustomers、companyDashboard 汇总与部门雷达 customer_coverage、reportGenerationService 每日/全局 customer_count、报告「拜访客户数」与「客户拜访列表」——列表中多客户拆成多行、每家各计一次，涉及人员按拆分后匹配）。SQL 侧不展开 LATERAL（会导致同行其他聚合翻倍），一律单独查询 + JS 拆分。存量 v1 数据用 `npm run backfill:customer-count` 回填（12 行实测，幂等）。
- 已知口径不一致（暂未动）：报告全局 customer_count（reportGenerationService 原 globalCustomerResult 路径）不加 exclude_from_visit_count 过滤，与每日口径不一致，属历史行为，需要时单独决策。
- 开车单的出发点/终点打卡天然无客户名 → 情况B，只作里程依据，无需位置特判。
- 里程口径：**总里程（填报）= 终点里程读数 − 出发前里程读数**（挂在最后一个打卡点）；中间拜访点无逐段读数；**估算里程 = routes 按实际轨迹点分段叠加**（原有逻辑，不受影响）。
- 「其他」单无车辆/里程概念，一个打卡点 = 一个签到，轨迹照画、routes 照算。

#### v2 实例值格式（2026-08-05 测试单证实）

- 手动输入客户：纯文本（如 `腾讯`）
- CRM 下拉客户：`客户名称:龙兴（杭州）…` 字符串（剥前缀）；TableField 内取 `rowValue[i]` 中 OpenDataField 项的 `value`，`extendValue` 仅作 fallback；CRM 关联带 `relateId`（`crm_customer`），可与手动输入区分（暂不存储该区分）
- **未填写字段不是 null，是 schema 回显 JSON**（组件定义，含 `children`/`props`，无 `rowValue`/真实 `value`）——解析必须显式判空
- 详情接口不返回 `originator_user_name`，姓名走现有通讯录 fallback

#### 字段映射（v2 → ParsedVisit，输出字段与 v1 完全一致）

| v2 表单字段 | 映射 |
|---|---|
| 出行方式 | `trip_type`（原文），是否开车决定里程字段解析 |
| 选择出行车辆 | `vehicle`（复用 parseVehicle） |
| 出发前里程读数 | 第一个打卡点 `start_odometer` |
| 终点里程读数 | 最后一个打卡点 `end_odometer`；`reported_distance_km = 终点 − 出发前`（合法性校验沿用 MAX_MILEAGE_KM） |
| 今日出行总里程 | 最后一个打卡点 `cumulative_mileage_km` |
| TimeAndLocationField | 打卡点（time/lat/lng/address），`location_name` = 出发点/签到点N |
| 拜访客户N（打卡点之后，向后找） | `customer_name` |
| 现场交流照片N | `photos` |
| AI总结（DDAIField，按「总结内容N」拆块） | `visit_note`（首选）；无值时兜底拼接 `沟通内容详情N`/`存在问题点N`（旧快照还有「交流对象」），保留原文 |

#### 任务拆分

- [x] 配置：新增 `DINGTALK_PROCESS_CODE_V2` 环境变量（`.env.example`、本地 `.env` 已加；**服务器 `.env` 待部署时添加**）
- [x] 同步侧：`getApprovalInstances`/`fetchAllApprovalIds`/`syncApprovals` 支持多 process_code 轮询；解析分发按 process_code（`saveRawApproval` 落库 process_code）
- [x] v2 解析器 `parseApprovalInstanceV2`：schema 回显判空、TableField 客户提取、拜访情况三字段拼接、里程字段按字段名直取
- [x] `normalization.ts`：`ParsedVisit.form_version='v2'` 时 `exclude_from_visit_count` 按情况B 判定，跳过地址白名单；`backfillVisitExclusion` 脚本同步分流
- [x] `lineageViewerService` 重新解析路径按 `raw_approvals.process_code` 分发
- [x] 用测试单 202608051339000482892（开车）与 202608051148000213179（其他）验证解析输出（2026-08-05 通过）
- [x] 更新 AGENTS.md（双表单、v2 口径）
- [ ] 周五上线：按下方「上线步骤」执行（部署、开开关、清理测试单、观察首日）
- [ ] （后续，等业务方导出新格式 Excel）`excelParser.ts` 宽表新增 v2 映射
- [x] ~~（P2）AI 摘要~~：**2026-08-06 改由钉钉表单 AI 字段承担**（DDAIField「AI总结」，提交时生成「总结内容N」），解析器直接取 AI 内容进 `visit_note`，原始字段拼接作兜底
- [ ] （后续 P2）**自建 LLM 摘要兜底**：钉钉 AI 字段额度不明，若额度耗尽/生成失败导致「AI总结」为空，用我们自己的 LLM（OpenAI 兼容协议，env 配置，DeepSeek/百炼）按 `沟通内容详情N`/`存在问题点N` 异步生成摘要补写 `visit_note`；触发时机=同步后检查 v2 单 AI总结缺失的块

- **里程读数异常 v2 口径**（2026-08-07 上线）：v2 只判起点/终点读数（途经点无读数属正常），RUNNING 单不判终点缺失；v1 逐点判定不变。上线后需清理首日误报（12 条 v1 式「第 N 个签到点缺少终点里程读数」）：`DELETE FROM anomalies WHERE type='mileage_reading_invalid' AND anomaly_date='2026-08-07' AND description ~ '审批单 20260807'`，受影响用户的风险摘要/异常在下次同步或 `POST /analytics/risk-summary/refresh?date=2026-08-07` 时按新口径自动重建（computeRiskSummary 对该 user+date 先删后插）。

#### 前端展示与 AI 总结延迟（2026-08-07 追加）

- **AI 总结延迟问题**：钉钉 AI总结在审批单结束后才生成，而 processParsedVisits 是「存在即跳过」——RUNNING 期入库的兜底文本不会被后续同步覆盖。解决：`processParsedVisits` 对 v2 重复行开放 **visit_note / visit_detail 刷新通道**（`IS DISTINCT FROM` 才写，其他字段维持存在即跳过），定时/手动/RUNNING 刷新三条同步路径自动覆盖。
- **新增列**：`visits.form_version`（'v2' 标记，供前端版本化展示）、`visits.visit_detail` JSONB（`{comm: 沟通内容详情, issues: 存在问题点, ai: 该块AI总结}`，弹窗按 v2 表单字段名原样展示）。`visit_note` 维持「AI 优先/兜底拼接」合并文本供时间线使用。
- **前端**：时间线「本次拜访情况」改标签「拜访情况：」，默认最多 3 行（-webkit-line-clamp），hover Popover 全文且卡片 maxWidth 400；地图弹窗 v2 行标签版本化（拜访客户/沟通内容详情/存在问题点/AI总结/现场交流照片），v1 行不变。
- **部署后一次性 SQL**（✅ 2026-08-07 已执行，28 行）：首批 v2 行在部署新后端前同步入库、form_version 为 NULL，已用下述 SQL 补标：
  `UPDATE visits v SET form_version='v2' FROM raw_approvals r WHERE v.approval_id=r.approval_id AND r.process_code='PROC-1BF061D3-38F0-4961-B41D-D41CDDDF9212' AND v.form_version IS NULL;`

#### 上线步骤（2026-08-07 旧表单已停用、新表单启用）

采用「代码先上、开关后开」：代码向后兼容，不配 `DINGTALK_PROCESS_CODE_V2` 时行为与现状完全一致。

- [x] **第一步：部署代码**（2026-08-07 完成，镜像 digest 已核对）。
- [x] **第一步附（同批部署后执行一次）**：`docker exec sales-map-backend npm run backfill:customer-count` 回填 v1 存量多客户行的 customer_count（2026-08-07 完成，12 行）。
- [x] **第二步：开启 v2 同步**（2026-08-07 完成）：服务器 `.env` 添加 `DINGTALK_PROCESS_CODE_V2`，compose 显式环境变量列表同步补充（仓库 commit 01fa89f；注意：compose 的 `environment:` 是显式列表，新增 env 变量必须同时加进 compose 文件，否则不会注入容器）。
- [x] **清理测试单**：**2026-08-06 18:36 之前提交的 v2 单全部为测试数据**——业务方已于 2026-08-07 在钉钉后台全部删除，源端 listids 不再返回，系统侧零操作。
- [ ] **旧表单 env 保留一周再清**：旧表单虽已停用，但停用前提交的在途 v1 单（RUNNING）仍可能审批完成，保留 `DINGTALK_PROCESS_CODE` 让同步窗口覆盖；约一周后（2026-08-14 起）无在途单再清空该 env。v1 解析代码永久保留用于历史重跑。
- [ ] **观察首日**：查看 `dingtalk_sync_logs`（missing_count/duplicate_count 应为 0）、同步健康告警、数据血缘页抽查几张 v2 单的三步对照（原始表单 → 重新解析 → 已入库）。
- [ ] **回滚预案**：清空 `DINGTALK_PROCESS_CODE_V2` 重启即退回只同步旧表单；已入库的 v2 数据不受影响（可按 approval_id 定向删除后重跑）。
- [x] **验证 AI总结**（2026-08-06 通过，测试单 202608061542000384525 / 202608061539000381706）：DDAIField 值格式为 `总结内容1:…`（半角冒号、每块一行），**块编号 = 拜访块编号（拜访客户N），与打卡点序号无关**，起点/终点不占编号；解析器按「有客户块的打卡点顺序」对齐，已验证对应正确。

#### 2026-08-06 测试单实测补充结论

- **TableField 拜访客户可填多行**：一个打卡点可填多家客户（如「咖啡行」「微微公司」两行 rowValue），解析器收集全部行去重后以「、」连接为 `customer_name`，并写 `customer_count`（该点客户数）；拜访次数统计按 `SUM(customer_count)` 计。
- **RUNNING 单防误标**：审批单未完成时终点打卡/读数未填，最后一个已填打卡点不再误标「终点」、不追加「缺少终点里程读数」；「终点」标签只在终点读数有值时出现，缺读数备注只在审批 COMPLETED 后追加——COMPLETED 的开车单最后一个打卡点即终点打卡（表单必填），与原设计一致。
- AI总结为空的块（或整字段为空）自动回退到 `沟通内容详情N`/`存在问题点N` 拼接，新旧快照均兼容。

#### 已知边界：占位客户名与住址排除（2026-08-06 莫龙案例诊断）

案例：莫龙 8/2 签到点3 的 customer_name 为「住址（签到用）」，未被 `exclude_from_visit_count` 排除，混入拜访次数。诊断（只读排查，未修改）：

- 该签到坐标 (34.84786, 113.52992) 与其登记住址坐标 (34.846901, 113.538595) 相距约 **800 米，超出 500 米匹配半径**；
- 文本匹配也失效：签到地址是高德反向解析的「中原区西四环323号」，登记住址是「高新区郭村新城A区」，行政区划命名不一致，无子串匹配；
- v1 排除口径只看地址，不读 customer_name 的自描述（「住址（签到用）」）。

可选项（未决策）：人工修正该员工 home 坐标 / 放宽匹配半径 / 利用 customer_name 自描述。

**对 v2 口径的影响（2026-08-06 已决策）**：v1 历史数据（含客户列表误滤「虚拟客户（签到用）」、住址混入等）认定为源头数据问题，**不修**——v1 客户字段只能下拉选择，名字是 CRM 选项本身带的；v1 拜访次数维持纯地址制口径（不看客户名，虚拟客户打卡一直计入拜访，与「v1 虚拟客户=合作伙伴/陌拜/展会真实拜访」的新认知恰好一致）。

v2 按「打卡 + 客户名称」判定，与地址无关：**占位写法 = 虚拟客户家族 + 「（签到用）」类 CRM 遗留占位**（业务约定：住址、公司、酒店类未真实拜访的打卡，源头统一写「虚拟客户」；v2 支持手动输入，源头名字干净）。逐个客户名判定：非占位名数为 0 → 情况B 不计拜访；混合填写（真实客户 + 占位）真实客户照计；多客户按个数计拜访。实现：`splitRealCustomerNames`（normalization.ts），模式 `/虚拟|签到用/`。
- [ ] **观察首日**：查看 `dingtalk_sync_logs`（missing_count/duplicate_count 应为 0）、同步健康告警、数据血缘页抽查几张 v2 单的三步对照（原始表单 → 重新解析 → 已入库）。
- [ ] **回滚预案**：清空 `DINGTALK_PROCESS_CODE_V2` 重启即退回只同步旧表单；已入库的 v2 数据不受影响（可按 approval_id 定向删除后重跑）。

#### 混用期口径（v1/v2 并存时无需额外开发）

- 控制台/地图按 user + business_date 查 visits 天然合并；轨迹按 approval_id 分组回放。
- 日/周/月报基于 visits 聚合，自动合并；拜访次数按各行写入时已定的 `exclude_from_visit_count` 过滤。
- 里程：v1 逐段读数与 v2 全程读数同落 `reported_distance_km`，统计口径同为「按审批单取 MAX」；估算里程（routes 分段叠加）两版相同。
- 观感差异（非问题）：v2 的 `visit_note` 为「交流对象/沟通内容/存在问题」三段，v1 为「本次拜访情况」。

#### 旧表单退役

- 旧表单从钉钉工作台下架后，把 `DINGTALK_PROCESS_CODE`（v1）从 env 移除即停止同步旧单；v1 解析代码保留用于历史数据重跑。

#### 销售填报规则宣贯与 8/7 问题单待重录（2026-08-10）

**已宣贯的填报规则**（源自钉钉文档「用车表单V2 销售对应问题」）：

1. 全局禁用「虚拟客户」；
2. 住址/出差住址等统一用「住址（签到用）」，公司统一用「公司（签到用）」，**不要手写「住址」**（系统占位识别只认 `/虚拟|签到用/`，手写「住址」会被当成真实客户 → 多计拜访 + 污染客户名单）；
3. 在住址/公司等需要接待客户，务必录入客户名（手写或选择），**无客户名默认无效拜访**；
4. 终点为「住址」时，在前一个打卡点选「不前往下一地点」即可，无需打卡两次（优先级不高，仅影响地图「途N/终」展示）。

**流程**：销售在钉钉自行修改表单 → 修改成功后反馈 → 重新录入对应审批单。

**⚠️ 技术前提与风险**：

- 钉钉侧：已完成审批单要可改，需在表单设置开启「审批单修改」功能。
- 系统侧：**同步是「存在即跳过」，v2 重复行只刷新 `visit_note`/`visit_detail`**，客户名等字段不会随钉钉表单修改自动更新——必须走「重新录入」通道（待做：`reparseApproval` 脚本：重拉钉钉实例 → 更新 raw_approvals → 重解析替换 visits → 重算派生数据：拜访排除标记、routes、stops、异常、风险摘要）。

**8/7（周五）待重录问题单**（已与库中数据逐条核对）：

| 人员 | 审批单 | 问题 | 当前系统影响 |
|---|---|---|---|
| 林伟东 | 202608071057000303031 | 签1 真实客户（鑫永泰）选了「虚拟客户」 | 漏计 1 次拜访 |
| 林伟东 | 202608071332000399569 | 签1 真实客户选了「虚拟客户」 | 漏计 1 次拜访 |
| 谭国豪 | 202608071101000142591 | 公司（创维数字大厦）接待需写客户名 | 库中已写「丹弗」，现状合规，待与销售确认 |
| 罗易 | 202608070832000358617 | 文档标注「公司接待需写客户名」，但截图贴错（与谭国豪重复）；库中实际问题是签4 手写「住址」 | 手写「住址」被当真实客户：多计 1 次 + 客户名单污染 |
| 贺鹏程 | 202608071037000177135 | 签2 真实客户选了「虚拟客户」 | 漏计 1 次拜访 |
| 杨天序 | 202608070851000562349 | 签4 手写「住址」 | 多计 1 次拜访 + 客户名单混入「住址」 |
| 黄小川 | 202608070759000049995 | 签2 真实拜访（吴总）未写客户名 | 漏计 1 次拜访 |

附带观察：林伟东客户名带句号（「深圳市宝旭机械有限公司。」），客户名按文本去重会被算成不同客户，已提醒销售勿带标点。

**2026-08-10 补丁（已提交，待随「一起改」部署）**：占位识别从 `/虚拟|签到用/` 扩展为 `/虚拟|签到用|住址|住所|住处|回家|到家|在家|家里/`（`normalization.ts` 的 `PLACEHOLDER_CUSTOMER_PATTERN`）——员工绕过下拉手写「住址」类字眼也按住址处理、不计拜访；不匹配单独的「家」字（避免误伤「厂家」等真实客户名）。入库打标（processParsedVisits）与回填脚本（backfillVisitExclusion）共用该模式，改一处全链路生效。

**进度备注（2026-08-10）**：`reparseApproval --dry` 对 7 张单验证通过；黄小川已完成表单修改（签2 已补「苏州博锐鑫机械技术有限公司」），其余 6 单销售尚未修改（贺鹏程那单钉钉侧仍为 RUNNING）。

**✅ 已执行：手工修正 + 重算（2026-08-10 晚）**：因钉钉侧修改有风险（杨天序事件），改为系统内一次性 SQL 手改（未走 reparseApproval、未改任何代码规则）：林伟东 ...0303031 签1 →「鑫永泰」、林伟东 ...0399569 签1 →「深圳市鸿盟精密科技有限公司」、罗易 ...0358617 签4 →「住址（签到用）」、杨天序 ...0562349 签4 →「住址（签到用）」、贺鹏程 ...0177135 签2 →「代理商定利工具」、黄小川 ...0049995 签2 →「苏州博锐鑫机械技术有限公司」（对应行 `exclude_from_visit_count`/`customer_count` 同步修正）；谭国豪单保持「丹弗」不动。8/7 异常与风险摘要已重算（refreshRiskCache）。**7 张单继续锁定**，后续同步永远跳过；这几个人有新录入由管理员手动写入。**raw_approvals 未动**（保留原始填报），注意这些单不能再用 reparseApproval（会把手工修正冲掉）。住址模糊识别补丁（06f1a0c）已随锁定机制部署（1934923）实际上线，仅对**新入库**数据生效；存量遗留：桂君 8/7 手写「住址」仍计为拜访（待决策）。

**⚠️ 杨天序事件与审批单锁定机制（2026-08-10 晚）**：杨天序在钉钉点击「修改」后其审批单在钉钉侧进入修改中间态。为防止同步把中间态（状态回退/字段清空）刷进库，新增 `locked_approvals` 表（approval_id + reason）：**同步链路（`syncApprovals` 与 `syncRunningApprovals`）对锁定单整体跳过**——不更新 raw_approvals、不解析、不触碰 visits；`reparseApproval` 重录脚本不受锁定影响（刻意通道）。7 张问题单已于当晚全部锁定。「一起改」时每张单重录完成后解锁：
```sql
-- 重录完成后解锁（可逐张或全部）
DELETE FROM locked_approvals WHERE approval_id = '<approval_id>';
```

**待办**：

- [ ] 确认钉钉表单已开启「审批单修改」；
- [x] 实现 `reparseApproval` 重录脚本：`cd backend && npm run reparse:approval -- <approval_id> [--dry]`（重拉钉钉实例 → 更新 raw_approvals → 删旧 visits 重解析入库 → 重算派生数据；`--dry` 只打印新旧对照不写库）；
- [ ] 收齐销售修改反馈后「一起改」，服务器完整步骤：
  ```bash
  cd /root/sales-map
  # 1. 部署（含住址模糊识别补丁）
  docker compose -f docker-compose.ghcr.yml pull backend
  docker compose -f docker-compose.ghcr.yml up -d
  # 2. 逐张重录问题审批单（先 --dry 预览确认销售已改，再去掉 --dry 实跑）
  docker exec sales-map-backend npx ts-node scripts/reparseApproval.ts \
    202608071057000303031 202608071332000399569 202608071101000142591 \
    202608070832000358617 202608071037000177135 202608070851000562349 \
    202608070759000049995 --dry
  docker exec sales-map-backend npx ts-node scripts/reparseApproval.ts \
    202608071057000303031 202608071332000399569 202608071101000142591 \
    202608070832000358617 202608071037000177135 202608070851000562349 \
    202608070759000049995
  # 3. 住址模糊识别补丁对存量数据重打标（幂等，--dry 可预览）
  docker exec sales-map-backend npx ts-node scripts/backfillVisitExclusion.ts
  # 4. 重算受影响日期的异常与风险摘要
  docker exec sales-map-backend npx ts-node scripts/refreshRiskCache.ts date=2026-08-07
  docker exec sales-map-backend npx ts-node scripts/refreshRiskCache.ts date=2026-08-08
  docker exec sales-map-backend npx ts-node scripts/refreshRiskCache.ts date=2026-08-09
  # 5. 复核：控制台抽查上述人员的拜访点数与客户名单
  ```

---

### Step 3.7：风险标签规则调整（进行中）

> 记录时间：2026-07-30
> 状态：部分已上线，「拜访量不足」规则待重新设计

#### 已完成（已上线）

- **全系统「拜访次数」口径排除住址/公司地址**：`visits.exclude_from_visit_count` 标记命中员工本人住址或 `company_addresses` 白名单的签到；新数据在 `processParsedVisits` 入库时自动打标，存量用 `npm run backfill:visit-exclusion` 回填（幂等，住址/公司地址变更后重跑刷新）。决策页（总拜访/周趋势/员工活跃度/部门人均）、控制台（拜访频率/人均/排行榜/拜访点数）、风险摘要 visit_count、日周月报与导出报告共约 20 处统计统一过滤；轨迹、停留点、里程不受影响。生产约 36% 签到被排除（主要为在家「出发点」与公司「回公司」打卡），拜访次数整体下降约三分之一属预期。
- **「重复签到」规则接入同一套排除**：统计前剔除本人住址 + 公司地址签到；公司地址由硬编码创维数字大厦改为读 `company_addresses` 表（`anomalyDetection.ts` 的 `filterExcludedVisits`），新增公司地址不用改代码。阈值维持同一地点 >= 3 次（>= 5 次升 high），按当前业务周（周一到当天）统计。
- **决策页雷达图**：固定对比销售部下「华南一部/华东昆山/华东宁波/华北一部」四个子部门；目标部门列表同步更新（新增新品业务部/软件业务部，移除东南一部/软件产品线）。

#### TODO：「拜访量不足」规则重新设计

当前规则（刻意保持原口径，未随拜访次数口径调整）：业务周最后一天评估，当周 visits 全部签到条数 < 阈值即触发。待重新设计，要点：

- [ ] **统计口径**：应改为只统计「有效拜访」——排除住址/公司地址（可直接复用 `exclude_from_visit_count` 标记），是否进一步限定签到类型待定。
- [ ] **签到类型过滤**：业务方曾提出排除「代理商客户签到」「其他签到」，但库里 `trip_type` 实际只有 4 个值（`拜访客户签到-开车（统计里里程）`、`拜访客户签到-公共交通-陪同拜访`、`其他特殊签到（如在办公室，拜访行业伙伴）`、`虚拟客户(合作伙伴/陌拜/展会)`），需与业务确认准确选项名后再实现。
- [ ] **分区阈值**：不同地区（子部门）的拜访量阈值可能不同，规则配置需支持按区定制（当前 `anomaly_weights` 是全局单阈值）。
- [ ] **确认阈值基线**：业务记忆是「周拜访量 < 10 次」，但 `anomaly_weights` 表里 `low_visit_count` 的 `threshold_value` 实际是 15，重新设计时一并确认。
- [ ] 「重复签到」阈值后续也可能按区调整，与拜访量规则一起设计配置结构。
- [ ] 规则定稿并上线后，历史日期的 `low_visit_count` 异常需按新口径定向重算（参考已删除的 `recomputeLowVisitCount.ts` 思路：只重算该类型异常 + 同步风险分/缓存，可从 git 历史 `bbf2cd6` 找回）。

---

### Step 4：车辆 / 油卡 / 油耗模型（暂缓）

> 注：车辆/油耗信息可从钉钉表单的车辆字段部分解析，但当前 demo 阶段先聚焦行程与轨迹分析，车辆主数据模型暂缓。

#### 4.1 表结构

```sql
CREATE TABLE vehicles (
  id SERIAL PRIMARY KEY,
  plate VARCHAR(32),
  model VARCHAR(64),
  fuel_consumption_per_100km DOUBLE PRECISION,
  user_id INTEGER REFERENCES users(id),
  is_public BOOLEAN DEFAULT false
);

CREATE TABLE fuel_cards (
  id SERIAL PRIMARY KEY,
  card_no VARCHAR(64),
  vehicle_id INTEGER REFERENCES vehicles(id),
  user_id INTEGER REFERENCES vehicles(id)
);

CREATE TABLE fuel_records (
  id SERIAL PRIMARY KEY,
  card_id INTEGER REFERENCES fuel_cards(id),
  user_id INTEGER REFERENCES users(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  refuel_time TIMESTAMP,
  amount_yuan DOUBLE PRECISION,
  volume_liter DOUBLE PRECISION,
  odometer_km DOUBLE PRECISION,
  created_at TIMESTAMP DEFAULT NOW()
);
```

#### 4.2 计算逻辑

```text
预估油耗(升) = 实际里程(km) × 车型百公里油耗 × 1.2 / 100
油耗偏差(升) = 实际加油量(升) - 预估油耗(升)
```

#### 4.3 任务

- [ ] 创建 vehicles / fuel_cards / fuel_records 表
- [ ] 车辆信息 Excel/CSV 导入
- [ ] 油卡信息 Excel/CSV 导入
- [ ] 加油记录 Excel/CSV 导入
- [ ] 油耗预估接口
- [ ] 控制台显示预估油耗 vs 实际加油

---

### Step 5：月维度数据导出

- [ ] 后端 `GET /analytics/export/monthly?month=&department=` 导出 Excel
- [ ] 导出字段：员工、部门、拜访次数、总里程、停留次数、异常次数、预估油耗、实际加油、风险评分
- [ ] 前端「月报导出」入口
- [ ] 时间筛选支持「过去一个月」「过去两周」「过去五个工作日」

---

### Step 6：权限系统（框架已完成，核心业务接口待收口）

> 详见上方 **P0-2 权限系统收口**，本节保留历史记录。

#### 角色设计

| 角色 | 权限 |
|---|---|
| admin | 查看全部 |
| manager | 查看本部门 |
| staff | 仅查看自己 |

#### 已完成

- ✅ `users` 表补充 `role`、`department`、`manager_id` 字段
- ✅ `authMiddleware`、`requireRole` 等认证辅助函数
- ✅ `/users`、`/feedback` 接口已按角色过滤
- ✅ 前端 `App.tsx` 用户切换与角色展示

#### 待收口（已拆分为 P0-2 任务）

- [ ] P2-1. 后端路由统一认证：`/analytics/*`、`/visits/*`、`/routes/*`、`/stops/*`、`/upload-excel`、`/dingtalk/*`
- [ ] P2-2. 后端数据范围过滤（staff=自己 / manager=本部门 / admin=全部）
- [ ] P2-3. 写操作角色限制（上传、权重、部门别名、钉钉同步、缓存刷新）
- [ ] P2-4. 前端菜单与路由守卫
- [ ] P2-5. 前端组件级权限控制

---

## OA 订单执行单接入（订单执行 / 【代理商】订单执行，2026-10-20）

背景与设计见 PRD-002/PRD-006 及实施设计（真实字段调查 2026-10-20 完成）。成交事实以 OA 两张订单执行单为准；普通单与代理商单分开建模（「客户名称」= 终端客户，「要发货的代理商名称」= 代理商）。

**上线步骤（代码与数据是一次变更的两半）**：

1. 服务器 `.env` 添加：
   - `DINGTALK_PROCESS_CODE_ORDER=PROC-C7E24D17-88EB-4AE1-BA2E-1B96B45B7AC0`
   - `DINGTALK_PROCESS_CODE_ORDER_AGENT=PROC-EB1872CE-B31A-4228-8D79-E839808959A7`
2. 部署代码（后端启动时自动幂等建 `oa_orders` / `oa_order_items` / `oa_order_sync_windows` 三表；订单调度自动注册，与拜访同步隔离）。
3. **部署后立即执行历史回拉**：`docker exec sales-map-backend npm run backfill:oa-orders`（30 天分窗断点续跑，上限 365 天；预计普通单 ~1042 + 代理商单 ~800，每 code 约 15-25 分钟）。失败窗口重跑同一命令续跑。
4. 抽样核验：抽查 20 单与 OA 后台对照（客户名、合同号、产品明细、OA 状态）。
5. 每次 CRM Excel 导入后执行 `docker exec sales-map-backend npm run rematch:oa-orders`（存量订单客户重匹配，只升级不降级）。

**注意事项**：

- 钉钉 listids 实测仅支持 365 天窗口（超过报 400003），更早订单为数据缺口，页面已标注 history_since。
- 订单绝不进入 visits：`getAllProcessCodes()` 不含订单 code，`parseApprovalInstance` 顶部有防御拦截；上线前后需对比 visits 总数/business_date 分布快照。
- 「审批通过 ≠ 已发货」：delivery_status 仅从交付日期/交付图片/物流文本保守推导。
- 表单无金额字段，成交金额分析需后续接「订单」PROC-17C8AF50 或合同表单（待业务决策）。

---

## CRM 主数据源切换 MCP + 订单 Tag 名称归并（2026-10-26）

背景：控制台客户 Tag「无 CRM」误报——CRM 数据此前是 2026-09-08 的 Excel 手工快照，且 `visitOrderStatusService` 只做 name_norm 精确匹配。本次：① Excel 导入停用（`importCrmExcel.ts` 需 `--force-deprecated-excel` 才执行，数据不删）；② Tag 的 CRM 阶段/公海/负责人展示接入三层归并（复用 `customerMatch.ts` 的 `resolveCrmName`，与 cross/stuck 同口径；订单关联口径不变）；③ 开启 MCP 定时增量同步。

**上线步骤**：

1. 服务器 `.env` 设置 `CRM_MCP_SYNC_ENABLED=true`（`CRM_MCP_TOKEN` 已配）。
2. 部署代码（前端词云 seriesField 修复随同一镜像上线）。
3. 清理进程重启遗留的僵尸日志：`docker exec -i sales-map-postgres psql -U sales -d sales_map -c "UPDATE crm_sync_logs SET status='failed', error_message='进程重启遗留' WHERE status='running'"`
4. 验证：后端日志出现 `CRM MCP incremental sync will run in ...`；下一轮 :40 后查 `crm_sync_logs` 新增 success 记录；控制台抽几个之前显示「无 CRM」的拜访确认 Tag 出现 CRM 阶段。

---

## 待讨论 / 低优先级

- [ ] Dashboard 字段命名：「停留点数」「停留时长」是否改名/移除
- [ ] Dashboard 热力图实现方案（前端地图聚合 or 后端生成热力图数据）
- [ ] 坐标补齐：当前 3 个 geocoding 失败地址（公司/翡翠滨江/莲花苑）暂不处理
- [ ] 更多异常规则：夜间/节假日签到、短时间密集签到等
- [ ] 上传接口查重策略细化（接入钉钉 API 后评估）
- [ ] 钉钉通讯录可见范围生效后，公共交通记录是否重新纳入
- [ ] 部门归属改为「按人归属」根治：每个 user_id 唯一归属其最近一次出现的「销售部-X」子部门，该用户全部签到（含挂在「销售渠道-XX区域」下的区总记录）统一算进归属子部门（历史数据融合重归属，不删除）；没有任何销售部记录的人不进系统统计（exclude_from_stats 用户除外）。落地后废除 `department_aliases` 中 销售渠道-X区域 三条别名映射与归一化机制，组织树/排行榜/区域概览/报告分组/级联选择器/对账白名单收口到同一个「user_id → 归属部门」解析函数。背景：2026-08-31 贺鹏程/季昕亚因白名单误标无法登录（7/28 对账上线 ~ 8/20 归一化上线之间的窗口期打标，只置位不恢复导致残留）；当年度别名映射已覆盖全部现实渠道签到（华南/江苏/浙江 → 华南一部/华东昆山/华东宁波），无存量统计错误，故不紧急。
- [ ] 用户对账整点限流（2026-11-09 发现，待大调整时修复）：每天 3:00 整点跑 `reconcileUsers` 撞上钉钉 `department/listsub` 企业级 QPS 共享窗口（subcode=90002，「建议错开整点时刻调用」），通讯录缓存自 2026-09-16 起全部未刷新（`dingtalk_users`/`dingtalk_departments` 的 synced_at 均停在该时刻），导致钉钉侧部门变更（如陈列 11 月调入华东昆山）不会反映到 users 表，新人入职/离职标记同样失灵。修复方向：对账挪到非整点（如 3:17）+ 通讯录同步加限流退避重试。与 2026-11-06 日报 wiki ListNodes 整点限流事故同类。临时处置：人工 UPDATE users.department（陈列已于 2026-11-09 人工修正为 销售部-华东昆山）。
