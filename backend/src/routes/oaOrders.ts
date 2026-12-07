import { Router, Response } from "express";
import * as XLSX from "xlsx";
import { authMiddleware, AuthRequest, requireRole } from "../services/auth";
import { listOaOrders, getOaOrderDetail, exportOaOrders, listOaOrderOriginators, getOaOrderMeta } from "../services/oaOrderDirectory";

const router = Router();

/**
 * OA 订单执行单（只读展示，admin-only，不做分析）。
 * 列表 + 详情 + Excel 导出。业务逻辑在 services/oaOrderDirectory.ts。
 */

function parseListQuery(req: AuthRequest) {
  const page = Math.max(parseInt(String(req.query.page || "1"), 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(String(req.query.pageSize || "20"), 10) || 20, 1), 100);
  const orderType = String(req.query.order_type || "");
  return {
    keyword: String(req.query.keyword || "") || undefined,
    orderType: (orderType === "direct" || orderType === "agent" ? orderType : undefined) as
      | "direct"
      | "agent"
      | undefined,
    oaStatus: String(req.query.oa_status || "") || undefined,
    originator: String(req.query.originator || "") || undefined,
    // 勾选导出：ids=1,2,3 逗号分隔；空 = 不启用（导出全部筛选结果）
    ids: String(req.query.ids || "")
      .split(",")
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n)),
    start: String(req.query.start || "") || undefined,
    end: String(req.query.end || "") || undefined,
    page,
    pageSize,
  };
}

// GET /oa-orders —— 列表（筛选 + 分页）
router.get("/", authMiddleware, requireRole("admin"), async (req: AuthRequest, res: Response) => {
  try {
    const q = parseListQuery(req);
    const result = await listOaOrders({ ...q, offset: (q.page - 1) * q.pageSize, limit: q.pageSize });
    res.json(result);
  } catch (err) {
    console.error("oa-orders list error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// GET /oa-orders/export —— 按当前筛选导出 Excel（最多 10000 行）
router.get("/export", authMiddleware, requireRole("admin"), async (req: AuthRequest, res: Response) => {
  try {
    const q = parseListQuery(req);
    const rows = await exportOaOrders(q);

    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet["!cols"] = rows.length
      ? Object.keys(rows[0]).map((key) => ({ wch: Math.max(key.length * 2 + 6, 14) }))
      : [];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "订单执行单");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="oa-orders-${Date.now()}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    console.error("oa-orders export error:", err);
    res.status(500).json({ error: "Export failed" });
  }
});

// GET /oa-orders/meta —— 数据覆盖范围（min/max 创建时间），供 DatePicker 展示
router.get("/meta", authMiddleware, requireRole("admin"), async (_req: AuthRequest, res: Response) => {
  try {
    res.json(await getOaOrderMeta());
  } catch (err) {
    console.error("oa-orders meta error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// GET /oa-orders/originators —— 申请人级联选项（申请部门 → 申请人）
router.get("/originators", authMiddleware, requireRole("admin"), async (_req: AuthRequest, res: Response) => {
  try {
    res.json(await listOaOrderOriginators());
  } catch (err) {
    console.error("oa-orders originators error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// GET /oa-orders/:id —— 详情（订单字段 + 产品明细 + 操作事件时间线 + 里程碑）
router.get("/:id", authMiddleware, requireRole("admin"), async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const detail = await getOaOrderDetail(id);
    if (!detail) {
      res.status(404).json({ error: "订单不存在" });
      return;
    }
    res.json(detail);
  } catch (err) {
    console.error("oa-orders detail error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

export default router;
