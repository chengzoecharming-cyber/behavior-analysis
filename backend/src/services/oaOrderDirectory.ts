/**
 * OA 订单执行单目录查询（只读，admin-only）。
 *
 * 定位：展示与导出，不做任何分析——所有字段都是钉钉表单原文，
 * 不含客户匹配、交付状态推导等分析产物。
 * 数据来自 orderSyncService 同步落库的 oa_orders / oa_order_items / oa_order_events。
 */

import { pool } from "../db";

export interface OaOrderListQuery {
  keyword?: string;
  orderType?: "direct" | "agent";
  oaStatus?: string;
  /** 申请人（originator_name 精确匹配，来自 originators 级联选项） */
  originator?: string;
  start?: string; // YYYY-MM-DD，北京时间
  end?: string;
  offset: number;
  limit: number;
}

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

interface WhereClause {
  sql: string[];
  params: any[];
}

function buildWhere(q: Omit<OaOrderListQuery, "offset" | "limit">): WhereClause {
  const sql: string[] = [];
  const params: any[] = [];
  const push = (v: any) => `$${params.push(v)}`;

  if (q.orderType) sql.push(`o.order_type = ${push(q.orderType)}`);
  if (q.oaStatus) sql.push(`o.oa_status = ${push(q.oaStatus)}`);
  if (q.originator) sql.push(`o.originator_name = ${push(q.originator)}`);
  if (q.start) sql.push(`o.oa_create_time >= (${push(q.start)}::timestamp AT TIME ZONE 'Asia/Shanghai')`);
  // 结束日期取当天 23:59:59（北京时间）
  if (q.end) sql.push(`o.oa_create_time < ((${push(q.end)}::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')`);
  if (q.keyword) {
    const like = `%${q.keyword}%`;
    sql.push(
      `(o.customer_name_raw ILIKE ${push(like)} OR o.agent_name_raw ILIKE ${push(like)}` +
        ` OR o.contract_no_raw ILIKE ${push(like)} OR o.originator_name ILIKE ${push(like)}` +
        ` OR o.business_id ILIKE ${push(like)})`
    );
  }
  return { sql, params };
}

export async function listOaOrders(q: OaOrderListQuery) {
  const where = buildWhere(q);
  const whereSql = where.sql.length ? `WHERE ${where.sql.join(" AND ")}` : "";

  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS total FROM oa_orders o ${whereSql}`,
    where.params
  );

  const params = [...where.params];
  const limitIdx = params.push(q.limit);
  const offsetIdx = params.push(q.offset);

  const listRes = await pool.query(
    `SELECT o.id, o.process_instance_id, o.business_id, o.order_type,
            NULLIF(o.customer_name_raw, '') AS customer_name,
            o.agent_name_raw AS agent_name,
            o.contract_nos, o.contract_entity, o.oa_status, o.oa_result,
            o.originator_name, o.oa_create_time, o.oa_finish_time
     FROM oa_orders o
     ${whereSql}
     ORDER BY o.oa_create_time DESC NULLS LAST, o.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  return { total: countRes.rows[0].total as number, list: listRes.rows as OaOrderListItem[] };
}

export async function getOaOrderDetail(id: number) {
  const orderRes = await pool.query(`SELECT o.* FROM oa_orders o WHERE o.id = $1`, [id]);
  if (!orderRes.rows.length) return null;
  const order = orderRes.rows[0];
  delete order.form_json; // 原始表单 JSON 较大，前端详情用结构化字段渲染

  const itemsRes = await pool.query(
    `SELECT row_number, product_category, product_key, quantity, extra
     FROM oa_order_items WHERE order_id = $1 ORDER BY row_number`,
    [id]
  );

  // 操作事件时间线（对齐钉钉审批记录）：操作人 userid → 姓名解析（users 优先，兜底 dingtalk_users）
  const eventsRes = await pool.query(
    `SELECT node_name, operation_type, operation_result, operator_userid,
            operation_time, remark
     FROM oa_order_events
     WHERE process_instance_id = $1
     ORDER BY operation_time ASC NULLS LAST, id ASC`,
    [order.process_instance_id]
  );

  const userids = [...new Set(eventsRes.rows.map((e: any) => e.operator_userid).filter(Boolean))];
  let nameMap = new Map<string, string>();
  if (userids.length) {
    const namesRes = await pool.query(
      `SELECT userid, name FROM (
         SELECT user_id AS userid, user_name AS name FROM users WHERE user_id = ANY($1)
         UNION
         SELECT userid, name FROM dingtalk_users WHERE userid = ANY($1)
       ) t`,
      [userids]
    );
    for (const r of namesRes.rows) {
      if (r.name && !nameMap.has(r.userid)) nameMap.set(r.userid, r.name);
    }
  }

  const events = eventsRes.rows.map((e: any) => ({
    ...e,
    operator_name: e.operator_userid ? nameMap.get(e.operator_userid) || e.operator_userid : null,
    type_label: OPERATION_TYPE_LABELS[e.operation_type] || e.operation_type,
    result_label: e.operation_result === "AGREE" ? "同意" : e.operation_result === "REFUSE" ? "拒绝" : null,
  }));

  return { order, items: itemsRes.rows, events };
}

const OPERATION_TYPE_LABELS: Record<string, string> = {
  START_PROCESS_INSTANCE: "提交申请",
  EXECUTE_TASK_NORMAL: "审批任务",
  TERMINATE_PROCESS_INSTANCE: "撤销审批",
  ADD_REMARK: "评论",
  REDIRECT_TASK: "转交任务",
  REDIRECT_PROCESS: "流程跳转",
  APPEND_TASK_BEFORE: "前加签",
  APPEND_TASK_AFTER: "后加签",
  PROCESS_CC: "抄送",
};

/** 申请人级联选项：申请部门 → 申请人（来自 oa_orders 实际数据） */
export async function listOaOrderOriginators() {
  const res = await pool.query(
    `SELECT originator_dept, originator_name, COUNT(*)::int AS cnt
     FROM oa_orders
     WHERE originator_name IS NOT NULL AND originator_name <> ''
     GROUP BY originator_dept, originator_name
     ORDER BY originator_dept, cnt DESC`
  );
  const deptMap = new Map<string, { dept: string; names: string[] }>();
  for (const r of res.rows) {
    const dept = r.originator_dept || "未填写部门";
    if (!deptMap.has(dept)) deptMap.set(dept, { dept, names: [] });
    deptMap.get(dept)!.names.push(r.originator_name);
  }
  return [...deptMap.values()];
}

// ============ 导出（对齐钉钉表单字段，无分析产物）============

const OA_STATUS_LABELS: Record<string, string> = {
  COMPLETED: "已完结",
  RUNNING: "审批中",
  TERMINATED: "已撤销",
};

export async function exportOaOrders(q: Omit<OaOrderListQuery, "offset" | "limit">) {
  const where = buildWhere(q);
  const whereSql = where.sql.length ? `WHERE ${where.sql.join(" AND ")}` : "";
  const res = await pool.query(
    `SELECT o.id, o.order_type, o.business_id, o.customer_name_raw,
            o.agent_name_raw, o.contract_no_raw, o.contract_nos, o.contract_entity,
            o.factory_region, o.demand_type, o.radio_module_removed, o.order_note,
            o.agent_delivery_progress, o.custom_review_ref, o.delivery_address_raw,
            o.logistics_note, o.installer_name, o.delivery_date, o.delivery_service_note,
            o.oa_status, o.oa_result,
            o.originator_name, o.originator_dept, o.oa_create_time, o.oa_finish_time,
            ARRAY_AGG(json_build_object('category', i.product_category, 'quantity', i.quantity))
              FILTER (WHERE i.id IS NOT NULL) AS items
     FROM oa_orders o
     LEFT JOIN oa_order_items i ON i.order_id = o.id
     ${whereSql}
     GROUP BY o.id
     ORDER BY o.oa_create_time DESC NULLS LAST, o.id DESC
     LIMIT 10000`,
    where.params
  );

  const bj = (t: string | null) => {
    if (!t) return "";
    // TIMESTAMPTZ 存 UTC，统一按北京时间输出（不依赖容器 TZ）
    const d = new Date(new Date(t).getTime() + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 16).replace("T", " ");
  };

  return res.rows.map((r: any) => ({
    审批编号: r.business_id || "",
    订单类型: r.order_type === "agent" ? "代理商订单" : "普通订单",
    客户名称: r.customer_name_raw || "",
    代理商名称: r.agent_name_raw || "",
    合同编号: Array.isArray(r.contract_nos) && r.contract_nos.length ? r.contract_nos.join(", ") : r.contract_no_raw || "",
    签约主体: r.contract_entity || "",
    厂区区域: r.factory_region || "",
    需求类型: r.demand_type || "",
    是否拆除无线模块: r.radio_module_removed || "",
    需求产品: Array.isArray(r.items)
      ? r.items.map((it: any) => `${it.category || "?"}×${it.quantity ?? "?"}`).join("；")
      : "",
    订单备注: r.order_note || "",
    代理商发货进度: r.agent_delivery_progress || "",
    关联自定义审核: r.custom_review_ref || "",
    收货地址: r.delivery_address_raw || "",
    物流信息: r.logistics_note || "",
    安装负责人: r.installer_name || "",
    交付日期: r.delivery_date || "",
    交付服务说明: r.delivery_service_note || "",
    审批状态: OA_STATUS_LABELS[r.oa_status] || r.oa_status,
    审批结果: r.oa_result === "agree" ? "通过" : r.oa_result === "refuse" ? "拒绝" : r.oa_result || "",
    申请人: r.originator_name || "",
    申请部门: r.originator_dept || "",
    创建时间: bj(r.oa_create_time),
    完结时间: bj(r.oa_finish_time),
  }));
}
