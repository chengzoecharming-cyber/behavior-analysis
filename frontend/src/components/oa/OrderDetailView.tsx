import { useEffect, useState } from "react";
import { Card, Descriptions, Empty, Image, Spin, Table, Tag, Timeline, Typography } from "@douyinfe/semi-ui";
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

/** 统一总结字段样式：常规字号，不要默认的大字号 */
const descValueStyle: React.CSSProperties = { fontSize: 13, fontWeight: 400 };

/** 附件字段渲染：
 * - URL 数组（服务交付图片等）：直接展示缩略图，点击看原图；
 * - 对象数组（合同/需求/验收附件，钉钉只存 fileId）：显示文件名，
 *   下载需走「在钉钉中打开」进原审批单。 */
function renderAttachments(value: any): JSX.Element {
  if (!value) return <Text type="tertiary" style={descValueStyle}>-</Text>;
  if (Array.isArray(value) && value.length) {
    const first = value[0];
    if (typeof first === "string") {
      // 图片 URL 数组
      return (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {value.map((url: string, i: number) => (
            <Image key={i} src={url} width={72} height={72} style={{ borderRadius: 4 }} />
          ))}
        </div>
      );
    }
    // 附件对象数组：只有 fileId/spaceId/fileName，没有可直接下载的 URL
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {value.map((f: any, i: number) => (
          <Text key={i} style={descValueStyle}>
            {f?.fileName || f?.name || `附件 ${i + 1}`}
            {f?.fileSize ? `（${(f.fileSize / 1024).toFixed(0)} KB）` : ""}
          </Text>
        ))}
        <Text type="tertiary" size="small">钉钉附件需点击「在钉钉中打开」后下载</Text>
      </div>
    );
  }
  if (typeof value === "string") return <Text style={descValueStyle}>{value}</Text>;
  return <Text style={descValueStyle}>{JSON.stringify(value)}</Text>;
}

function FieldRow({ label, children }: { label: string; children: JSX.Element | string | null | undefined }) {
  return (
    <Descriptions.Item itemKey={label}>
      {typeof children === "string" || !children ? <Text style={descValueStyle}>{children || "-"}</Text> : children}
    </Descriptions.Item>
  );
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
  const dingtalkUrl = `https://aflow.dingtalk.com/dingtalk/web/home/pc?procsInstanceId=${encodeURIComponent(o.process_instance_id)}`;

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
      {/* 总结性字段：常规字号展示 */}
      <Card style={{ marginBottom: 16 }}>
        <Descriptions align="left" row>
          <Descriptions.Item itemKey="审批编号">
            <Text style={descValueStyle}>{o.business_id || "-"}</Text>
          </Descriptions.Item>
          <Descriptions.Item itemKey="审批状态">{renderOaStatus(o.oa_status, o.oa_result)}</Descriptions.Item>
          <Descriptions.Item itemKey="申请人">
            <Text style={descValueStyle}>{o.originator_name || "-"}</Text>
          </Descriptions.Item>
          <Descriptions.Item itemKey="申请部门">
            <Text style={descValueStyle}>{o.originator_dept || "-"}</Text>
          </Descriptions.Item>
          <Descriptions.Item itemKey="创建时间">
            <Text style={descValueStyle}>{fmtTime(o.oa_create_time)}</Text>
          </Descriptions.Item>
          <Descriptions.Item itemKey="完结时间">
            <Text style={descValueStyle}>{fmtTime(o.oa_finish_time)}</Text>
          </Descriptions.Item>
        </Descriptions>
        <div style={{ marginTop: 8 }}>
          <a href={dingtalkUrl} target="_blank" rel="noreferrer" style={{ color: "var(--semi-color-primary)" }}>
            在钉钉中打开（可下载附件）→
          </a>
        </div>
      </Card>

      {/* 表单内容：按钉钉原表单字段顺序 */}
      <Card title="表单内容" style={{ marginBottom: 16 }}>
        <Descriptions align="left">
          <FieldRow label="客户名称">{o.customer_name_raw}</FieldRow>
          {o.agent_name_raw && <FieldRow label="要发货的代理商名称">{o.agent_name_raw}</FieldRow>}
          <FieldRow label="合同编号">
            {Array.isArray(o.contract_nos) && o.contract_nos.length
              ? o.contract_nos.join(", ")
              : o.contract_no_raw || "-"}
          </FieldRow>
          {o.contract_entity && <FieldRow label="签约主体">{o.contract_entity}</FieldRow>}
          {o.factory_region && (
            <Descriptions.Item itemKey="厂区区域">
              <Tag color="cyan">{o.factory_region}</Tag>
            </Descriptions.Item>
          )}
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
          <Text strong style={descValueStyle}>需求产品（{detail.items.length} 行）</Text>
          <Table
            style={{ marginTop: 8 }}
            columns={itemColumns}
            dataSource={detail.items}
            rowKey="row_number"
            pagination={false}
          />
        </div>
      </Card>

      {/* 审批记录：对齐钉钉审批动态（节点名 + 友好操作 + 操作人姓名） */}
      <Card title={`审批记录（${detail.events.length} 条）`}>
        {detail.events.length === 0 ? (
          <Empty description="暂无审批记录（历史回拉窗口外的单可能未同步事件）" />
        ) : (
          <Timeline mode="left">
            {detail.events.map((e: OaOrderEventRow, i: number) => (
              <Timeline.Item key={i} time={fmtTime(e.operation_time)}>
                <Text strong style={descValueStyle}>
                  {e.node_name || e.type_label}
                  {e.result_label ? ` · ${e.result_label}` : ""}
                </Text>
                <div style={{ fontSize: 12, color: "var(--semi-color-text-2)" }}>
                  {e.type_label}
                  {e.operator_name ? ` · ${e.operator_name}` : ""}
                </div>
                {e.remark && <div style={{ fontSize: 13, marginTop: 4 }}>{e.remark}</div>}
              </Timeline.Item>
            ))}
          </Timeline>
        )}
      </Card>
    </div>
  );
}
