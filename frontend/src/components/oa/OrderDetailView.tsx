import { useEffect, useState } from "react";
import { Card, Descriptions, Empty, Spin, Table, Tag, Timeline, Typography } from "@douyinfe/semi-ui";
import { fetchOaOrderDetail, OaOrderDetail, OaOrderEventRow } from "../../api";

const { Text } = Typography;

/** 对齐钉钉审批状态展示：审批中 / 已通过 / 已拒绝 / 已撤销，统一用 Tag */
function renderOaStatus(status: string, result: string | null): JSX.Element {
  if (status === "COMPLETED") {
    return result === "refuse" ? <Tag color="red">已拒绝</Tag> : <Tag color="green">已通过</Tag>;
  }
  if (status === "RUNNING") return <Tag color="blue">审批中</Tag>;
  if (status === "TERMINATED") return <Tag color="grey">已撤销</Tag>;
  return <Tag>{status}</Tag>;
}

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
  return <Descriptions.Item itemKey={label}>{children || "-"}</Descriptions.Item>;
}

/**
 * 订单详情视图：与钉钉原表单对齐（只展示原始字段，不含分析产物）。
 * 列表页抽屉和 /orders/:id 独立页共用。
 */
export default function OrderDetailView({ id }: { id: number }) {
  const [detail, setDetail] = useState<OaOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetchOaOrderDetail(id)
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
    <div style={{ padding: 16, background: "#fff" }}>
      {/* 总结性字段：对齐钉钉审批详情页头 */}
      <Card style={{ marginBottom: 16 }}>
        <Descriptions align="left" row>
          <Descriptions.Item itemKey="审批编号">{o.business_id || "-"}</Descriptions.Item>
          <Descriptions.Item itemKey="审批状态">{renderOaStatus(o.oa_status, o.oa_result)}</Descriptions.Item>
          <Descriptions.Item itemKey="申请人">{o.originator_name || "-"}</Descriptions.Item>
          <Descriptions.Item itemKey="申请部门">{o.originator_dept || "-"}</Descriptions.Item>
          <Descriptions.Item itemKey="创建时间">{fmtTime(o.oa_create_time)}</Descriptions.Item>
          <Descriptions.Item itemKey="完结时间">{fmtTime(o.oa_finish_time)}</Descriptions.Item>
        </Descriptions>
      </Card>

      {/* 表单内容：按钉钉原表单字段顺序 */}
      <Card title="表单内容" style={{ marginBottom: 16 }}>
        <Descriptions align="left">
          <FieldRow label="客户名称">{o.customer_name_raw || "-"}</FieldRow>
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

        {/* 需求产品子表 */}
        <div style={{ marginTop: 16 }}>
          <Text strong>需求产品（{detail.items.length} 行）</Text>
          <Table
            style={{ marginTop: 8 }}
            columns={itemColumns}
            dataSource={detail.items}
            rowKey="row_number"
            pagination={false}
          />
        </div>
      </Card>

      {/* 审批记录：对齐钉钉审批动态 */}
      <Card title={`审批记录（${detail.events.length} 条）`}>
        {detail.events.length === 0 ? (
          <Empty description="暂无审批记录（历史回拉窗口外的单可能未同步事件）" />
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
