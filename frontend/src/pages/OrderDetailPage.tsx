import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Card, Descriptions, Spin, Table, Tag, Timeline, Typography, Empty } from "@douyinfe/semi-ui";
import { IconArrowLeft } from "@douyinfe/semi-icons";
import { fetchOaOrderDetail, OaOrderDetail, OaOrderEventRow } from "../api";

const { Title, Text } = Typography;

const ORDER_TYPE_LABELS: Record<string, string> = {
  direct: "普通订单",
  agent: "代理商订单",
};

const OA_STATUS_LABELS: Record<string, string> = {
  COMPLETED: "已完结",
  RUNNING: "审批中",
  TERMINATED: "已撤销",
};

const MATCH_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  matched_by_verified_id: { label: "已确认（CRM ID 命中）", color: "green" },
  matched_by_exact_name: { label: "名称匹配（待复核）", color: "amber" },
  ambiguous: { label: "候选歧义（待核查）", color: "orange" },
  unmatched: { label: "未匹配 CRM 客户", color: "red" },
};

const DELIVERY_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  unknown: { label: "未知", color: "grey" },
  pending: { label: "已通过·无交付证据", color: "blue" },
  shipped: { label: "已发货（物流文本）", color: "cyan" },
  delivered: { label: "交付资料较完整（待核实）", color: "green" },
  unverified: { label: "部分交付证据（待核实）", color: "amber" },
};

const MILESTONE_LABELS: Record<string, string> = {
  contract_received: "确认收到合同",
  erp_entered: "ERP 录入确认（评论确认）",
  erp_pushed: "ERP 下推发货单",
  erp_closed: "关闭 ERP 订单",
};

function fmtTime(t: string | null | undefined): string {
  if (!t) return "-";
  const d = new Date(new Date(t).getTime() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

/** 附件字段防御性渲染：可能是 [{name,url}] / 字符串数组 / 原始字符串 */
function renderAttachments(value: any): JSX.Element {
  if (!value) return <Text type="tertiary">-</Text>;
  let arr: any[] = [];
  if (Array.isArray(value)) arr = value;
  else if (typeof value === "string") return <Text>{value}</Text>;
  else return <Text>{JSON.stringify(value)}</Text>;
  if (!arr.length) return <Text type="tertiary">-</Text>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {arr.map((f, i) => {
        const name = typeof f === "string" ? f : f?.name || f?.fileName || `附件 ${i + 1}`;
        const url = typeof f === "object" ? f?.url : undefined;
        return url ? (
          <a key={i} href={url} target="_blank" rel="noreferrer">{name}</a>
        ) : (
          <Text key={i}>{name}</Text>
        );
      })}
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: JSX.Element | string | null | undefined }) {
  return (
    <Descriptions.Item itemKey={label}>{children || "-"}</Descriptions.Item>
  );
}

export default function OrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<OaOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    fetchOaOrderDetail(Number(id))
      .then(setDetail)
      .catch((err) => console.error("加载订单详情失败:", err))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div style={{ padding: 48, textAlign: "center" }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div style={{ padding: 48 }}>
        <Empty description="订单不存在或加载失败" />
      </div>
    );
  }

  const o = detail.order;
  const match = MATCH_STATUS_LABELS[o.customer_match_status];
  const delivery = DELIVERY_STATUS_LABELS[o.delivery_status];
  const milestones = detail.milestones?.items || {};
  const milestoneValid = detail.milestones?.final_status?.valid !== false;

  const itemColumns = [
    { title: "行号", dataIndex: "row_number", width: 70 },
    { title: "产品分类", dataIndex: "product_category", render: (v: string) => v || "-" },
    { title: "数量", dataIndex: "quantity", width: 80, render: (v: number | null) => v ?? "-" },
    {
      title: "其他字段",
      dataIndex: "extra",
      render: (v: Record<string, string>) =>
        v && Object.keys(v).length
          ? Object.entries(v).map(([k, val]) => `${k}: ${val}`).join("；")
          : "-",
    },
  ];

  return (
    <div style={{ padding: 24, background: "#fff", minHeight: "100%" }}>
      <Button
        icon={<IconArrowLeft />}
        theme="borderless"
        onClick={() => navigate("/orders")}
        style={{ marginBottom: 16 }}
      >
        返回列表
      </Button>

      {/* 头部：审批信息（类似钉钉表单页头） */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Title heading={4} style={{ margin: 0 }}>
            {ORDER_TYPE_LABELS[o.order_type] || o.order_type}执行单
          </Title>
          <Tag color={o.oa_status === "COMPLETED" ? "green" : o.oa_status === "RUNNING" ? "blue" : "red"}>
            {OA_STATUS_LABELS[o.oa_status] || o.oa_status}
            {o.oa_result === "agree" ? "·通过" : o.oa_result === "refuse" ? "·拒绝" : ""}
          </Tag>
          <Tag color={o.order_type === "agent" ? "orange" : "blue"}>
            {ORDER_TYPE_LABELS[o.order_type]}
          </Tag>
          {delivery && <Tag color={delivery.color as any}>{delivery.label}</Tag>}
        </div>
        <Descriptions align="left" row style={{ marginTop: 16 }}>
          <Descriptions.Item itemKey="审批编号">
            <Text copyable>{o.business_id || "-"}</Text>
          </Descriptions.Item>
          <Descriptions.Item itemKey="申请人">{o.originator_name || "-"}</Descriptions.Item>
          <Descriptions.Item itemKey="申请部门">{o.originator_dept || "-"}</Descriptions.Item>
          <Descriptions.Item itemKey="创建时间">{fmtTime(o.oa_create_time)}</Descriptions.Item>
          <Descriptions.Item itemKey="完结时间">{fmtTime(o.oa_finish_time)}</Descriptions.Item>
          <Descriptions.Item itemKey="同步时间">{fmtTime(o.synced_at)}</Descriptions.Item>
        </Descriptions>
      </Card>

      {/* 表单字段：按钉钉表单顺序 */}
      <Card title="表单内容" style={{ marginBottom: 16 }}>
        <Descriptions align="left">
          <FieldRow label="客户名称">
            <span>
              {o.customer_name_resolved || o.customer_name_raw || "-"}{" "}
              {match && <Tag color={match.color as any} size="small">{match.label}</Tag>}
              {o.crm_customer_name && o.crm_customer_name !== o.customer_name_resolved && (
                <Text type="tertiary" size="small">（CRM：{o.crm_customer_name}）</Text>
              )}
            </span>
          </FieldRow>
          {o.agent_name_raw && <FieldRow label="要发货的代理商名称">{o.agent_name_raw}</FieldRow>}
          <FieldRow label="合同编号">
            {Array.isArray(o.contract_nos) && o.contract_nos.length
              ? o.contract_nos.join(", ")
              : o.contract_no_raw || "-"}
          </FieldRow>
          {o.contract_entity && <FieldRow label="签约主体">{o.contract_entity}</FieldRow>}
          <FieldRow label="厂区区域">{o.factory_region}</FieldRow>
          <FieldRow label="需求类型">{o.demand_type}</FieldRow>
          <FieldRow label="是否拆除无线模块">{o.radio_module_removed}</FieldRow>
          <FieldRow label="订单备注">{o.order_note}</FieldRow>
          {o.agent_delivery_progress && (
            <FieldRow label="代理商发货进度">{o.agent_delivery_progress}</FieldRow>
          )}
          {o.custom_review_ref && <FieldRow label="关联自定义审核">{o.custom_review_ref}</FieldRow>}
          <FieldRow label="收货地址">{o.delivery_address_raw}</FieldRow>
          <FieldRow label="物流信息">{o.logistics_note}</FieldRow>
          <FieldRow label="安装负责人">{o.installer_name}</FieldRow>
          <FieldRow label="交付日期">{o.delivery_date || "-"}</FieldRow>
          <FieldRow label="交付服务说明">{o.delivery_service_note}</FieldRow>
          <FieldRow label="合同附件">{renderAttachments(o.contract_attachments)}</FieldRow>
          <FieldRow label="需求附件">{renderAttachments(o.requirement_attachments)}</FieldRow>
          {o.jjy_attachments && <FieldRow label="金额校验附件">{renderAttachments(o.jjy_attachments)}</FieldRow>}
          {o.acceptance_attachments && (
            <FieldRow label="验收附件">{renderAttachments(o.acceptance_attachments)}</FieldRow>
          )}
          <FieldRow label="服务交付图片">{renderAttachments(o.delivery_photos)}</FieldRow>
        </Descriptions>
      </Card>

      {/* 产品明细 */}
      <Card title={`需求产品（${detail.items.length} 行）`} style={{ marginBottom: 16 }}>
        <Table columns={itemColumns} dataSource={detail.items} rowKey="row_number" pagination={false} />
      </Card>

      {/* 业务里程碑 */}
      <Card title="业务里程碑" style={{ marginBottom: 16 }}>
        {!milestoneValid && (
          <Text type="danger" size="small" style={{ display: "block", marginBottom: 8 }}>
            该单已撤销/被拒，里程碑仅作记录、不代表有效履约。
          </Text>
        )}
        <Timeline mode="left">
          {Object.entries(MILESTONE_LABELS).map(([key, label]) => {
            const m = milestones[key];
            return (
              <Timeline.Item
                key={key}
                type={m ? "default" : "ongoing"}
                time={m?.at ? fmtTime(m.at) : "未发生"}
              >
                <Text strong={!!m}>{label}</Text>
                {m && (
                  <div style={{ fontSize: 12, color: "var(--semi-color-text-2)" }}>
                    {m.node ? `节点：${m.node}` : ""}
                    {m.remark_excerpt ? ` ${m.remark_excerpt.slice(0, 80)}` : ""}
                  </div>
                )}
              </Timeline.Item>
            );
          })}
        </Timeline>
        <Text type="tertiary" size="small">
          口径提示：合同接收 ≠ 盖章归档；ERP 录入确认 ≠ ERP 系统校验；下推 ≠ 实物出库；关闭 ≠ 履约完成。
        </Text>
      </Card>

      {/* 操作事件时间线 */}
      <Card title={`审批操作记录（${detail.events.length} 条）`}>
        {detail.events.length === 0 ? (
          <Empty description="暂无操作事件（历史回拉窗口外的单可能未同步事件）" />
        ) : (
          <Timeline mode="left">
            {detail.events.map((e: OaOrderEventRow, i: number) => (
              <Timeline.Item key={i} time={fmtTime(e.operation_time)}>
                <Text strong>{e.node_name || e.operation_type}</Text>
                <div style={{ fontSize: 12, color: "var(--semi-color-text-2)" }}>
                  {e.operation_type}
                  {e.operation_result ? ` / ${e.operation_result}` : ""}
                  {e.operator_userid ? ` · ${e.operator_userid}` : ""}
                </div>
                {e.remark && <div style={{ fontSize: 12, marginTop: 4 }}>{e.remark}</div>}
              </Timeline.Item>
            ))}
          </Timeline>
        )}
      </Card>
    </div>
  );
}
