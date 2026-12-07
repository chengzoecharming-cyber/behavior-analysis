import { useEffect, useState } from "react";
import { Avatar, Card, Empty, Image, Spin, Tag, Typography } from "@douyinfe/semi-ui";
import { IconTick, IconClose, IconMail } from "@douyinfe/semi-icons";
import { fetchOaOrderDetail, OaOrderDetail, OaOrderEventRow, OaOrderItemRow } from "../../api";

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

/** 图一样式时间：MM-DD HH:mm */
function fmtTimeShort(t: string | null | undefined): string {
  if (!t) return "";
  const d = new Date(new Date(t).getTime() + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 名字头像：无照片，用名字尾两字 + 稳定配色（对齐钉钉首字母头像观感） */
const AVATAR_COLORS = ["#3b82f6", "#8b5cf6", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#ec4899"];
function nameColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function NameAvatar({ name, size = 32 }: { name: string; size?: number }) {
  const short = name.length > 2 ? name.slice(-2) : name;
  return (
    <Avatar style={{ backgroundColor: nameColor(name), fontSize: 12, width: size, height: size }}>
      {short}
    </Avatar>
  );
}

/** 图一的关键元素：头像右下角的状态小圆标（同意=绿勾 / 拒绝=红叉） */
function StatusBadge({ result }: { result: string | null }) {
  if (result === "已同意") {
    return (
      <span
        style={{
          position: "absolute",
          right: -3,
          bottom: -3,
          width: 16,
          height: 16,
          borderRadius: "50%",
          background: "#10b981",
          border: "2px solid #fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#fff",
        }}
      >
        <IconTick size="extra-small" />
      </span>
    );
  }
  if (result === "已拒绝") {
    return (
      <span
        style={{
          position: "absolute",
          right: -3,
          bottom: -3,
          width: 16,
          height: 16,
          borderRadius: "50%",
          background: "#ef4444",
          border: "2px solid #fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#fff",
        }}
      >
        <IconClose size="extra-small" />
      </span>
    );
  }
  return null;
}

/** 表单字段：图二样式——灰色小标签在上，黑色值在下 */
function FormField({ label, children }: { label: string; children: JSX.Element | string | null | undefined }) {
  const empty = children === undefined || children === null || children === "";
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ fontSize: 13, color: "var(--semi-color-text-2)", marginBottom: 6 }}>{label}</div>
      {typeof children === "string" || empty ? (
        <div style={{ fontSize: 15, fontWeight: 600, color: empty ? "var(--semi-color-text-2)" : "inherit" }}>
          {empty ? "-" : children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/** 附件字段渲染：URL 数组（服务交付图片）→ 缩略图；对象数组（fileId 型）→ 文件名 */
function renderAttachments(value: any): JSX.Element {
  if (!value) return <div style={{ fontSize: 15, color: "var(--semi-color-text-2)" }}>-</div>;
  if (Array.isArray(value) && value.length) {
    if (typeof value[0] === "string") {
      return (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {value.map((url: string, i: number) => (
            <Image key={i} src={url} width={72} height={72} style={{ borderRadius: 4 }} />
          ))}
        </div>
      );
    }
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {value.map((f: any, i: number) => (
          <div key={i} style={{ fontSize: 14 }}>
            {f?.fileName || f?.name || `附件 ${i + 1}`}
            {f?.fileSize ? `（${(f.fileSize / 1024).toFixed(0)} KB）` : ""}
          </div>
        ))}
        <Text type="tertiary" size="small">钉钉附件需点击「在钉钉中打开」后下载</Text>
      </div>
    );
  }
  if (typeof value === "string") return <div style={{ fontSize: 15 }}>{value}</div>;
  return <div style={{ fontSize: 15 }}>{JSON.stringify(value)}</div>;
}

/** 需求产品竖块：图二样式——灰色横条「需求产品 N」+ 产品分类/产品数量字段 */
function ProductBlock({ item, index }: { item: OaOrderItemRow; index: number }) {
  return (
    <div>
      <div
        style={{
          background: "var(--semi-color-fill-0)",
          color: "var(--semi-color-text-2)",
          padding: "10px 14px",
          borderRadius: 4,
          fontSize: 13,
          marginBottom: 20,
        }}
      >
        需求产品 {index + 1}
      </div>
      <FormField label="产品分类">{item.product_category || "-"}</FormField>
      <FormField label="产品数量">{item.quantity === null ? "-" : String(item.quantity)}</FormField>
      {item.extra &&
        Object.entries(item.extra).map(([k, v]) => (
          <FormField key={k} label={k}>{v}</FormField>
        ))}
    </div>
  );
}

/** 审批记录单条：完全对齐图一的钉钉审批动态样式 */
function EventRow({ e }: { e: OaOrderEventRow }) {
  const isCc = e.operation_type === "PROCESS_CC";
  const actor = e.operator_name || "";
  return (
    <div style={{ display: "flex", gap: 12, marginBottom: 28 }}>
      <div style={{ position: "relative", flexShrink: 0, width: 32, height: 32 }}>
        {isCc ? (
          <Avatar style={{ backgroundColor: "#3b82f6", width: 32, height: 32 }}>
            <IconMail />
          </Avatar>
        ) : (
          <NameAvatar name={actor || "?"} size={32} />
        )}
        <StatusBadge result={e.result_label || (isCc ? "已同意" : null)} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <Text strong style={{ fontSize: 15 }}>{e.node_name || e.type_label}</Text>
          <Text type="tertiary" size="small">{fmtTimeShort(e.operation_time)}</Text>
        </div>
        <div style={{ fontSize: 13, color: "var(--semi-color-text-2)", marginTop: 2 }}>
          {isCc ? (
            <>已抄送{e.cc_users.length}人</>
          ) : (
            <>{actor}{e.result_label ? `（${e.result_label}）` : ""}</>
          )}
        </div>
        {isCc && e.cc_users.length > 0 && (
          <div style={{ display: "flex", gap: 12, marginTop: 8, flexWrap: "wrap" }}>
            {e.cc_users.map((u) => (
              <div key={u.userid} style={{ textAlign: "center" }}>
                <NameAvatar name={u.name} size={28} />
                <div style={{ fontSize: 12, color: "var(--semi-color-text-2)", marginTop: 2 }}>{u.name}</div>
              </div>
            ))}
          </div>
        )}
        {e.remark && (
          <div
            style={{
              marginTop: 8,
              background: "var(--semi-color-fill-0)",
              padding: "10px 12px",
              borderRadius: 4,
              fontSize: 14,
              whiteSpace: "pre-wrap",
            }}
          >
            {e.remark}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 订单详情视图：严格忠于钉钉原表单（图二样式 + 原字段标签）。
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

  return (
    <div style={{ padding: 16, background: "#fff" }}>
      {/* 表单内容：图二样式——灰色小标签在上、黑色值在下，字段名忠于原表单。
          实例元信息（审批编号/状态/申请人/部门/时间）也作为表单字段展示，不再单独做总览卡 */}
      <Card title="表单内容" style={{ marginBottom: 16 }}>
        <FormField label="审批编号">{o.business_id || "-"}</FormField>
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 13, color: "var(--semi-color-text-2)", marginBottom: 6 }}>审批状态</div>
          {renderOaStatus(o.oa_status, o.oa_result)}
        </div>
        <FormField label="申请人">{o.originator_name}</FormField>
        <FormField label="申请部门">{o.originator_dept}</FormField>
        <FormField label="创建时间">{fmtTime(o.oa_create_time)}</FormField>
        <FormField label="完结时间">{fmtTime(o.oa_finish_time)}</FormField>
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 13, color: "var(--semi-color-text-2)", marginBottom: 6 }}>钉钉审批原文</div>
          <a href={dingtalkUrl} target="_blank" rel="noreferrer" style={{ color: "var(--semi-color-primary)", fontSize: 14 }}>
            在钉钉中打开（可下载附件）→
          </a>
        </div>
        <FormField label="客户名称">{o.customer_name_raw}</FormField>
        {o.agent_name_raw && <FormField label="要发货的代理商名称">{o.agent_name_raw}</FormField>}
        <FormField label="合同编号">
          {Array.isArray(o.contract_nos) && o.contract_nos.length
            ? o.contract_nos.join(", ")
            : o.contract_no_raw || "-"}
        </FormField>
        {o.contract_entity && <FormField label="签约主体">{o.contract_entity}</FormField>}
        {o.factory_region && <FormField label="客户工厂所属地区">{o.factory_region}</FormField>}
        <FormField label="订单说明">{o.order_note}</FormField>
        <FormField label="需求类型(选错会耽误执行)">{o.demand_type}</FormField>
        <FormField label="是否去掉4G、WIFI、蓝牙模块">{o.radio_module_removed}</FormField>
        {detail.items.map((item, i) => (
          <ProductBlock key={item.row_number} item={item} index={i} />
        ))}
        {o.agent_delivery_progress && (
          <FormField label="代理商合同发货进度">{o.agent_delivery_progress}</FormField>
        )}
        {o.custom_review_ref && <FormField label="关联自定义审核">{o.custom_review_ref}</FormField>}
        <FormField label="收货地址联系人（业务）">{o.delivery_address_raw}</FormField>
        <FormField label="物流信息（彭玉林/郭磊）">{o.logistics_note}</FormField>
        <FormField label="安装调试交付人员">{o.installer_name}</FormField>
        <FormField label="交付日期">{o.delivery_date || "-"}</FormField>
        <FormField label="交付服务情况（服务）">{o.delivery_service_note}</FormField>
        <FormField label="合同（需填写上传终端的合同）">{renderAttachments(o.contract_attachments)}</FormField>
        {o.requirement_attachments && (
          <FormField label="需求附件">{renderAttachments(o.requirement_attachments)}</FormField>
        )}
        {o.jjy_attachments && (
          <FormField label="附件（比如二维码压缩包）">{renderAttachments(o.jjy_attachments)}</FormField>
        )}
        {o.acceptance_attachments && (
          <FormField label="终端客户完成验收资料">{renderAttachments(o.acceptance_attachments)}</FormField>
        )}
        <FormField label="服务交付附件">{renderAttachments(o.delivery_photos)}</FormField>
      </Card>

      {/* 审批记录：图一样式 */}
      <Card title={`审批记录（${detail.events.length} 条）`}>
        {detail.events.length === 0 ? (
          <Empty description="暂无审批记录（历史回拉窗口外的单可能未同步事件）" />
        ) : (
          detail.events.map((e, i) => <EventRow key={i} e={e} />)
        )}
      </Card>
    </div>
  );
}
