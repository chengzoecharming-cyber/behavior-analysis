import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input, Select, Spin, Table, Tag, Toast, DatePicker, SideSheet, Cascader } from "@douyinfe/semi-ui";
import { IconSearch } from "@douyinfe/semi-icons";
import { fetchOaOrders, downloadOaOrdersExport, fetchOaOrderOriginators, OaOrderListItem } from "../api";
import OrderDetailView from "../components/oa/OrderDetailView";

const PAGE_SIZE = 20;

const ORDER_TYPE_LABELS: Record<string, string> = {
  direct: "普通订单",
  agent: "代理商订单",
};

/** 对齐钉钉审批状态展示：审批中 / 已通过 / 已拒绝 / 已撤销，统一用 Tag */
function renderOaStatus(status: string, result: string | null): JSX.Element {
  if (status === "COMPLETED") {
    return result === "refuse" ? <Tag color="red">已拒绝</Tag> : <Tag color="green">已通过</Tag>;
  }
  if (status === "RUNNING") return <Tag color="blue">审批中</Tag>;
  if (status === "TERMINATED") return <Tag color="grey">已撤销</Tag>;
  return <Tag>{status}</Tag>;
}

function fmtTime(t: string | null): string {
  if (!t) return "-";
  const d = new Date(new Date(t).getTime() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

const fmtDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** 本周一（与控制台「本周」口径一致：周一 ~ 今天） */
function mondayOfThisWeek(): Date {
  const now = new Date();
  const dow = now.getDay() === 0 ? 7 : now.getDay(); // 周日按 7
  const monday = new Date(now);
  monday.setDate(now.getDate() - (dow - 1));
  return monday;
}

/** 快捷数据范围：与控制台口径一致（本周/近两周/近三周按周一起算）+ 近 30 天 */
const RANGE_PRESETS: { label: string; daysBack: number }[] = [
  { label: "本周", daysBack: 0 },
  { label: "近两周", daysBack: 7 },
  { label: "近三周", daysBack: 14 },
  { label: "近 30 天", daysBack: 29 },
];

export default function OrdersPage() {
  const [data, setData] = useState<{ total: number; list: OaOrderListItem[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [orderType, setOrderType] = useState<"" | "direct" | "agent">("");
  const [oaStatus, setOaStatus] = useState("");
  const [originator, setOriginator] = useState("");
  const [originatorOptions, setOriginatorOptions] = useState<{ value: string; label: string; children: { value: string; label: string }[] }[]>([]);
  const [dateRange, setDateRange] = useState<[Date | null, Date | null] | null>(null);
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);

  const start = dateRange?.[0] ? fmtDate(dateRange[0]) : undefined;
  const end = dateRange?.[1] ? fmtDate(dateRange[1]) : undefined;

  useEffect(() => {
    fetchOaOrderOriginators()
      .then((opts) =>
        setOriginatorOptions(
          opts.map((o) => ({
            value: o.dept,
            label: o.dept,
            children: o.names.map((n) => ({ value: n, label: n })),
          }))
        )
      )
      .catch((err) => console.error("加载申请人选项失败:", err));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchOaOrders({
        keyword,
        order_type: orderType,
        oa_status: oaStatus,
        originator,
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
  }, [keyword, orderType, oaStatus, originator, start, end, page]);

  useEffect(() => {
    load();
  }, [load]);

  const resetPageAnd = (fn: () => void) => {
    setPage(1);
    fn();
  };

  const applyRangePreset = (daysBack: number) => {
    const monday = mondayOfThisWeek();
    const from = new Date(monday);
    from.setDate(monday.getDate() - daysBack);
    const to = new Date();
    resetPageAnd(() => setDateRange([from, to]));
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadOaOrdersExport({ keyword, order_type: orderType, oa_status: oaStatus, originator, start, end });
      Toast.success("导出完成");
    } catch (err) {
      console.error("导出失败:", err);
      Toast.error("导出失败，请稍后重试");
    } finally {
      setExporting(false);
    }
  };

  const detailRecord = data?.list.find((r) => r.id === detailId) || null;

  const columns = [
    {
      title: "审批编号",
      dataIndex: "business_id",
      width: 200,
      render: (v: string | null, record: OaOrderListItem) => (
        <a
          style={{ color: "var(--semi-color-primary)", cursor: "pointer" }}
          onClick={() => setDetailId(record.id)}
        >
          {v || "-"}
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
      title: "客户名称",
      dataIndex: "customer_name",
      render: (v: string | null) => v || "-",
    },
    {
      title: "代理商",
      dataIndex: "agent_name",
      width: 110,
      render: (v: string | null) => v || "-",
    },
    {
      title: "合同编号",
      dataIndex: "contract_nos",
      render: (v: string[]) => (Array.isArray(v) && v.length ? v.join(", ") : "-"),
    },
    {
      title: "审批状态",
      dataIndex: "oa_status",
      width: 100,
      render: (s: string, record: OaOrderListItem) => renderOaStatus(s, record.oa_result),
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
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
          <Input
            prefix={<IconSearch />}
            placeholder="审批编号 / 客户名 / 代理商 / 合同号 / 申请人，回车搜索"
            value={keywordInput}
            onChange={(v) => setKeywordInput(v)}
            onEnterPress={() => resetPageAnd(() => setKeyword(keywordInput.trim()))}
            style={{ width: 340 }}
            showClear
            onClear={() => resetPageAnd(() => setKeyword(""))}
          />
          <Select
            placeholder="订单类型"
            value={orderType}
            onChange={(v) => resetPageAnd(() => setOrderType(v as any))}
            style={{ width: 140 }}
            showClear
            onClear={() => resetPageAnd(() => setOrderType(""))}
            optionList={[
              { label: "普通订单", value: "direct" },
              { label: "代理商订单", value: "agent" },
            ]}
          />
          <Select
            placeholder="审批状态"
            value={oaStatus}
            onChange={(v) => resetPageAnd(() => setOaStatus(v as string))}
            style={{ width: 130 }}
            showClear
            onClear={() => resetPageAnd(() => setOaStatus(""))}
            optionList={[
              { label: "审批中", value: "RUNNING" },
              { label: "已完结", value: "COMPLETED" },
              { label: "已撤销", value: "TERMINATED" },
            ]}
          />
          <Cascader
            placeholder="部门 / 申请人"
            treeData={originatorOptions}
            value={originator || undefined}
            changeOnSelect={false}
            style={{ width: 220 }}
            showClear
            onClear={() => resetPageAnd(() => setOriginator(""))}
            onChange={(v) => {
              const val = Array.isArray(v) ? String(v[v.length - 1] || "") : "";
              if (!val) {
                resetPageAnd(() => setOriginator(""));
                return;
              }
              const isName = originatorOptions.some((o) => o.children.some((c) => c.value === val));
              if (isName) resetPageAnd(() => setOriginator(val));
            }}
          />
          <DatePicker
            type="dateRange"
            placeholder={["创建开始", "创建结束"]}
            value={dateRange as any}
            onChange={(v) => resetPageAnd(() => setDateRange(v as any))}
            style={{ width: 240 }}
          />
          {RANGE_PRESETS.map((p) => (
            <Button key={p.label} theme="light" onClick={() => applyRangePreset(p.daysBack)}>
              {p.label}
            </Button>
          ))}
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
      </Card>

      <SideSheet
        title={detailRecord?.business_id || "订单详情"}
        visible={detailId !== null}
        onCancel={() => setDetailId(null)}
        width={720}
        bodyStyle={{ padding: 0 }}
      >
        {detailId !== null && <OrderDetailView id={detailId} />}
      </SideSheet>
    </div>
  );
}
