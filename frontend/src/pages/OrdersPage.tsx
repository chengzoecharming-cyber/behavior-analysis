import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, Input, Select, Spin, Table, Tag, Typography, Toast, DatePicker } from "@douyinfe/semi-ui";
import { IconSearch } from "@douyinfe/semi-icons";
import { fetchOaOrders, downloadOaOrdersExport, OaOrderListItem } from "../api";

const { Text } = Typography;

const PAGE_SIZE = 20;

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
  matched_by_verified_id: { label: "已确认", color: "green" },
  matched_by_exact_name: { label: "名称匹配·待复核", color: "amber" },
  ambiguous: { label: "候选歧义·待核查", color: "orange" },
  unmatched: { label: "未匹配 CRM 客户", color: "red" },
};

// 语义红线：不出现「已交付/已成交」，delivered 是「交付资料较完整（待核实）」
const DELIVERY_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  unknown: { label: "未知", color: "grey" },
  pending: { label: "已通过·无交付证据", color: "blue" },
  shipped: { label: "已发货（物流文本）", color: "cyan" },
  delivered: { label: "交付资料较完整（待核实）", color: "green" },
  unverified: { label: "部分交付证据（待核实）", color: "amber" },
};

function fmtTime(t: string | null): string {
  if (!t) return "-";
  const d = new Date(new Date(t).getTime() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

export default function OrdersPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<{ total: number; list: OaOrderListItem[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [orderType, setOrderType] = useState<"" | "direct" | "agent">("");
  const [oaStatus, setOaStatus] = useState("");
  const [matchStatus, setMatchStatus] = useState("");
  const [deliveryStatus, setDeliveryStatus] = useState("");
  const [dateRange, setDateRange] = useState<[Date | null, Date | null] | null>(null);
  const [page, setPage] = useState(1);

  const start = dateRange?.[0] ? dateRange[0].toISOString().slice(0, 10) : undefined;
  const end = dateRange?.[1] ? dateRange[1].toISOString().slice(0, 10) : undefined;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchOaOrders({
        keyword,
        order_type: orderType,
        oa_status: oaStatus,
        match_status: matchStatus,
        delivery_status: deliveryStatus,
        start,
        end,
        page,
        pageSize: PAGE_SIZE,
      });
      setData(res);
    } catch (err) {
      console.error("加载订单列表失败:", err);
    } finally {
      setLoading(false);
    }
  }, [keyword, orderType, oaStatus, matchStatus, deliveryStatus, start, end, page]);

  useEffect(() => {
    load();
  }, [load]);

  const resetPageAnd = (fn: () => void) => {
    setPage(1);
    fn();
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadOaOrdersExport({
        keyword,
        order_type: orderType,
        oa_status: oaStatus,
        match_status: matchStatus,
        delivery_status: deliveryStatus,
        start,
        end,
      });
      Toast.success("导出完成");
    } catch (err) {
      console.error("导出失败:", err);
      Toast.error("导出失败，请稍后重试");
    } finally {
      setExporting(false);
    }
  };

  const columns = [
    {
      title: "客户名称",
      dataIndex: "customer_name",
      render: (name: string | null, record: OaOrderListItem) => (
        <a style={{ cursor: "pointer" }} onClick={() => navigate(`/orders/${record.id}`)}>
          {name || "-"}
        </a>
      ),
    },
    {
      title: "类型",
      dataIndex: "order_type",
      width: 110,
      render: (t: string) => (
        <Tag color={t === "agent" ? "orange" : "blue"}>{ORDER_TYPE_LABELS[t] || t}</Tag>
      ),
    },
    {
      title: "审批编号",
      dataIndex: "business_id",
      width: 180,
      render: (v: string | null) => <Text copyable={!!v}>{v || "-"}</Text>,
    },
    {
      title: "合同编号",
      dataIndex: "contract_nos",
      render: (v: string[]) => (Array.isArray(v) && v.length ? v.join(", ") : "-"),
    },
    {
      title: "客户匹配",
      dataIndex: "customer_match_status",
      width: 150,
      render: (s: string) => {
        const m = MATCH_STATUS_LABELS[s];
        return m ? <Tag color={m.color as any}>{m.label}</Tag> : s;
      },
    },
    {
      title: "审批状态",
      dataIndex: "oa_status",
      width: 100,
      render: (s: string, record: OaOrderListItem) => {
        const label = OA_STATUS_LABELS[s] || s;
        const result = record.oa_result === "agree" ? "·通过" : record.oa_result === "refuse" ? "·拒绝" : "";
        return <Text>{label}{result}</Text>;
      },
    },
    {
      title: "交付状态",
      dataIndex: "delivery_status",
      width: 190,
      render: (s: string) => {
        const m = DELIVERY_STATUS_LABELS[s];
        return m ? <Tag color={m.color as any}>{m.label}</Tag> : s;
      },
    },
    {
      title: "申请人",
      dataIndex: "originator_name",
      width: 90,
      render: (v: string | null) => v || "-",
    },
    {
      title: "创建时间",
      dataIndex: "oa_create_time",
      width: 150,
      render: fmtTime,
    },
  ];

  return (
    <div style={{ padding: 24, background: "#fff", minHeight: "100%" }}>
      <Card bordered={false} style={{ background: "#fff" }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          <Input
            prefix={<IconSearch />}
            placeholder="客户名 / 代理商 / 合同号 / 审批编号 / 申请人"
            value={keywordInput}
            onChange={(v) => setKeywordInput(v)}
            onEnterPress={() => resetPageAnd(() => setKeyword(keywordInput.trim()))}
            style={{ width: 320 }}
            showClear
          />
          <Button theme="solid" onClick={() => resetPageAnd(() => setKeyword(keywordInput.trim()))}>
            搜索
          </Button>
          <Select
            placeholder="订单类型"
            value={orderType}
            onChange={(v) => resetPageAnd(() => setOrderType(v as any))}
            style={{ width: 140 }}
            optionList={[
              { label: "全部类型", value: "" },
              { label: "普通订单", value: "direct" },
              { label: "代理商订单", value: "agent" },
            ]}
          />
          <Select
            placeholder="审批状态"
            value={oaStatus}
            onChange={(v) => resetPageAnd(() => setOaStatus(v as string))}
            style={{ width: 130 }}
            optionList={[
              { label: "全部审批状态", value: "" },
              { label: "已完结", value: "COMPLETED" },
              { label: "审批中", value: "RUNNING" },
              { label: "已撤销", value: "TERMINATED" },
            ]}
          />
          <Select
            placeholder="客户匹配"
            value={matchStatus}
            onChange={(v) => resetPageAnd(() => setMatchStatus(v as string))}
            style={{ width: 190 }}
            optionList={[
              { label: "全部匹配状态", value: "" },
              { label: "已确认（CRM ID 命中）", value: "matched_by_verified_id" },
              { label: "名称匹配（待复核）", value: "matched_by_exact_name" },
              { label: "候选歧义（待核查）", value: "ambiguous" },
              { label: "未匹配 CRM 客户", value: "unmatched" },
            ]}
          />
          <Select
            placeholder="交付状态"
            value={deliveryStatus}
            onChange={(v) => resetPageAnd(() => setDeliveryStatus(v as string))}
            style={{ width: 210 }}
            optionList={[
              { label: "全部交付状态", value: "" },
              ...Object.entries(DELIVERY_STATUS_LABELS).map(([value, m]) => ({
                label: m.label,
                value,
              })),
            ]}
          />
          <DatePicker
            type="dateRange"
            placeholder={["创建开始", "创建结束"]}
            onChange={(v) => resetPageAnd(() => setDateRange(v as any))}
            style={{ width: 240 }}
          />
          <Button loading={exporting} onClick={handleExport}>
            导出 Excel
          </Button>
        </div>
        <Spin spinning={loading}>
          <Table
            columns={columns}
            dataSource={data?.list || []}
            rowKey="id"
            pagination={{
              currentPage: page,
              pageSize: PAGE_SIZE,
              total: data?.total || 0,
              onPageChange: setPage,
            }}
          />
        </Spin>
        <Text type="tertiary" size="small">
          数据来自 OA「订单执行 / 【代理商】订单执行」审批单同步（钉钉 listids 上限 365 天）。交付状态为保守推导：审批通过 ≠ 已发货，「交付资料较完整」仍需人工核实。
        </Text>
      </Card>
    </div>
  );
}
