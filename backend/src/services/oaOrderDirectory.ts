/**
 * OA 订单执行单目录查询（只读，admin-only）。
 *
 * 定位：展示与导出，不做任何分析。数据来自 orderSyncService 同步落库的
 * oa_orders / oa_order_items / oa_order_events 三张表。
 * 语义红线（与 AGENTS.md 一致）：「审批通过 ≠ 已发货」，交付状态只是
 * 保守推导（delivery_status + delivery_status_basis），导出与展示均使用
 * 「待核实/交付资料较完整」类文案，不出现「已成交/已回款」。
 */

import { pool } from "../db";

export interface OaOrderListQuery {
  keyword?: string;
  orderType?: "direct" | "agent";
  oaStatus?: string;
  matchStatus?: string;
  deliveryStatus?: string;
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
  customer_match_status: string;
  agent_name: string | null;
  contract_nos: string[];
  contract_entity: string | null;
  oa_status: string;
  oa_result: string | null;
  delivery_status: string;
  originator_name: string | null;
  oa_create_time: string | null;
  oa_finish_time: string | null;
  item_count: number;
  total_quantity: number | null;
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
  if (q.matchStatus) sql.push(`o.customer_match_status = ${push(q.matchStatus)}`);
  if (q.deliveryStatus) sql.push(`o.delivery_status = ${push(q.deliveryStatus)}`);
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

/** 客户展示名：匹配上 CRM 的用 CRM 名，否则用表单原文 */
const customerNameSql = `COALESCE(c.name, NULLIF(o.customer_name_raw, ''))`;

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
            ${customerNameSql} AS customer_name,
            o.customer_match_status, o.agent_name_raw AS agent_name,
            o.contract_nos, o.contract_entity, o.oa_status, o.oa_result,
            o.delivery_status, o.originator_name,
            o.oa_create_time, o.oa_finish_time,
            COUNT(i.id)::int AS item_count, SUM(i.quantity) AS total_quantity
     FROM oa_orders o
     LEFT JOIN crm_customers c ON c.id = o.customer_id
     LEFT JOIN oa_order_items i ON i.order_id = o.id
     ${whereSql}
     GROUP BY o.id, c.name
     ORDER BY o.oa_create_time DESC NULLS LAST, o.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  return { total: countRes.rows[0].total as number, list: listRes.rows as OaOrderListItem[] };
}

export async function getOaOrderDetail(id: number) {
  const orderRes = await pool.query(
    `SELECT o.*, ${customerNameSql} AS customer_name_resolved,
            c.name AS crm_customer_name, c.follow_status AS crm_follow_status
     FROM oa_orders o
     LEFT JOIN crm_customers c ON c.id = o.customer_id
     WHERE o.id = $1`,
    [id]
  );
  if (!orderRes.rows.length) return null;
  const order = orderRes.rows[0];
  delete order.form_json; // 原始表单 JSON 较大，列表页不需要；前端详情用结构化字段渲染

  const itemsRes = await pool.query(
    `SELECT row_number, product_category, product_key, quantity, extra
     FROM oa_order_items WHERE order_id = $1 ORDER BY row_number`,
    [id]
  );

  // 操作事件时间线（里程碑归属在 milestone 字段）
  const eventsRes = await pool.query(
    `SELECT node_name, operation_type, operation_result, operator_userid,
            operation_time, remark, milestone, confidence
     FROM oa_order_events
     WHERE process_instance_id = $1
     ORDER BY operation_time ASC NULLS LAST, id ASC`,
    [order.process_instance_id]
  );

  return {
    order,
    items: itemsRes.rows,
    events: eventsRes.rows,
    milestones: order.milestones || null,
  };
}

// ============ 导出（给财务的 Excel 数据源）============

const OA_STATUS_LABELS: Record<string, string> = {
  COMPLETED: "已完结",
  RUNNING: "审批中",
  TERMINATED: "已撤销",
};

export const MATCH_STATUS_LABELS: Record<string, string> = {
  matched_by_verified_id: "已确认（CRM ID 命中）",
  matched_by_exact_name: "名称匹配（待复核）",
  ambiguous: "候选歧义（待核查）",
  unmatched: "未匹配 CRM 客户",
};

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  unknown: "未知",
  pending: "已通过·无交付证据",
  shipped: "已发货（物流文本）",
  delivered: "交付资料较完整（待核实）",
  unverified: "部分交付证据（待核实）",
};

export async function exportOaOrders(q: Omit<OaOrderListQuery, "offset" | "limit">) {
  const where = buildWhere(q);
  const whereSql = where.sql.length ? `WHERE ${where.sql.join(" AND ")}` : "";
  const res = await pool.query(
    `SELECT o.id, o.order_type, o.business_id,
            ${customerNameSql} AS customer_name, o.customer_name_raw,
            o.customer_match_status, o.agent_name_raw, o.contract_no_raw,
            o.contract_nos, o.contract_entity, o.factory_region, o.demand_type,
            o.oa_status, o.oa_result, o.delivery_status, o.delivery_status_basis,
            o.delivery_date, o.logistics_note, o.installer_name,
            o.originator_name, o.originator_dept,
            o.oa_create_time, o.oa_finish_time,
            ARRAY_AGG(json_build_object('category', i.product_category, 'quantity', i.quantity))
              FILTER (WHERE i.id IS NOT NULL) AS items
     FROM oa_orders o
     LEFT JOIN crm_customers c ON c.id = o.customer_id
     LEFT JOIN oa_order_items i ON i.order_id = o.id
     ${whereSql}
     GROUP BY o.id, c.name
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
    订单类型: r.order_type === "agent" ? "代理商订单" : "普通订单",
    审批编号: r.business_id || "",
    客户名称: r.customer_name || r.customer_name_raw || "",
    客户匹配状态: MATCH_STATUS_LABELS[r.customer_match_status] || r.customer_match_status,
    代理商名称: r.agent_name_raw || "",
    合同编号: Array.isArray(r.contract_nos) && r.contract_nos.length ? r.contract_nos.join(", ") : r.contract_no_raw || "",
    签约主体: r.contract_entity || "",
    厂区区域: r.factory_region || "",
    需求类型: r.demand_type || "",
    产品明细: Array.isArray(r.items)
      ? r.items.map((it: any) => `${it.category || "?"}×${it.quantity ?? "?"}`).join("；")
      : "",
    审批状态: OA_STATUS_LABELS[r.oa_status] || r.oa_status,
    审批结果: r.oa_result === "agree" ? "通过" : r.oa_result === "refuse" ? "拒绝" : r.oa_result || "",
    交付状态: DELIVERY_STATUS_LABELS[r.delivery_status] || r.delivery_status,
    交付日期: r.delivery_date || "",
    物流信息: r.logistics_note || "",
    安装负责人: r.installer_name || "",
    申请人: r.originator_name || "",
    申请部门: r.originator_dept || "",
    创建时间: bj(r.oa_create_time),
    完结时间: bj(r.oa_finish_time),
  }));
}
