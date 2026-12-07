/**
 * 过路费对账测试脚本（只读，不写库）
 *
 * 用法：
 *   SERVER_DB_URL="postgres://user:pass@server:5432/sales_map" \
 *   npx ts-node scripts/testTollFeeCompare.ts <报销Excel路径> [YYYY-MM]
 *
 * 流程：
 *   1. 解析财务整理后的报销 Excel（表头驱动定位列：报销人/日期/费用名称/金额，
 *      「金额」优先取「小计里程金额」每段实扣列；报销人缺失回退文件名；
 *      日期支持 Excel 序列号与 "2026/8/13-2026/8/14" 文本区间（取起始日并标注）；
 *      过滤「费用名称=过路费」），按 日期 汇总金额；
 *   2. 连库（SERVER_DB_URL 优先，否则 DATABASE_URL）按报销人姓名找到 user_id，查 visits（只读）；
 *   3. 每天按时间排序的相邻签到点逐段调高德驾车路径规划，取 paths[0].tolls（预估过路费，元）；
 *   4. 输出 日期 × 报销金额 × 高德预估 对照表（含分段明细）与偏差统计。
 *
 * 注意：只发 SELECT；高德调用为 v3/direction/driving（与 routePlanning.ts 同一接口）。
 */
import dotenv from "dotenv";
dotenv.config();

import * as path from "path";
import * as XLSX from "xlsx";
import { Pool } from "pg";
import { fetchJson } from "../src/services/httpClient";

const AMAP_KEY = process.env.AMAP_KEY || "";
const ROUTE_TIMEOUT_MS = 15000;

interface TollRow {
  date: string; // YYYY-MM-DD
  amount: number;
  from: string;
  to: string;
  dateNote?: string; // 日期异常标注（如文本区间）
}

function excelSerialToDate(n: number): string | null {
  const dc = XLSX.SSF.parse_date_code(n);
  if (!dc || !dc.y) return null;
  return `${dc.y}-${String(dc.m).padStart(2, "0")}-${String(dc.d).padStart(2, "0")}`;
}

// 解析 "2026/8/13" 或 "2026/8/13-2026/8/14" 文本日期，区间取起始日
function parseTextDate(s: string): { date: string; note?: string } | null {
  const m = s.trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s*[-~]\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2}))?/);
  if (!m) return null;
  const date = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  if (m[4]) {
    const end = `${m[4]}-${m[5].padStart(2, "0")}-${m[6].padStart(2, "0")}`;
    return { date, note: `区间${date}~${end}取起始日` };
  }
  return { date };
}

function parseExcel(filePath: string): { person: string; rows: TollRow[]; warns: string[] } {
  const wb = XLSX.readFile(filePath); // 不用 cellDates（时区处理有 bug），日期序列号用 SSF 解析
  const ws = wb.Sheets[wb.SheetNames[0]];
  const raw: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
  const warns: string[] = [];

  // 表头行：含「序号」「费用名称」的那一行
  let headerIdx = -1;
  let colDate = 1, colFee = 2, colFrom = 3, colTo = 4, colAmount = 6;
  for (let i = 0; i < Math.min(raw.length, 10); i++) {
    const cells = (raw[i] || []).map((c) => (c == null ? "" : String(c).trim()));
    if (!cells.includes("费用名称")) continue;
    headerIdx = i;
    colDate = cells.findIndex((c) => c === "日期");
    colFee = cells.findIndex((c) => c === "费用名称");
    colFrom = cells.findIndex((c) => c.startsWith("初始地"));
    colTo = cells.findIndex((c) => c === "目的地");
    // 金额：优先「小计里程金额」（每段实扣），否则精确「金额」列
    const sub = cells.findIndex((c) => c === "小计里程金额");
    const exact = cells.findIndex((c) => c === "金额");
    colAmount = sub >= 0 ? sub : exact;
    break;
  }
  if (headerIdx < 0 || colDate < 0 || colFee < 0 || colAmount < 0) {
    throw new Error(`无法识别表头结构（headerIdx=${headerIdx} date=${colDate} fee=${colFee} amount=${colAmount}）`);
  }

  // 报销人：扫描表头行之前所有单元格，「报销人」右侧单元格
  let person = "";
  for (let i = 0; i < headerIdx && !person; i++) {
    const cells = raw[i] || [];
    for (let j = 0; j < cells.length; j++) {
      if (String(cells[j]).trim() === "报销人" && cells[j + 1]) {
        person = String(cells[j + 1]).trim();
        break;
      }
    }
  }
  if (!person) {
    person = path.basename(filePath).replace(/\.xlsx?$/i, "").replace(/[0-9\-~月至]+(过路费|报销|停车费|明细).*$/, "").trim();
    warns.push(`报销人未填写，回退文件名: 「${person}」`);
  }

  const rows: TollRow[] = [];
  for (let i = headerIdx + 1; i < raw.length; i++) {
    const r = raw[i] || [];
    const feeName = r[colFee] ? String(r[colFee]).trim() : "";
    if (feeName !== "过路费") continue;
    const amount = Number(r[colAmount]);
    if (!isFinite(amount) || amount <= 0) continue;

    const dc = r[colDate];
    let parsed: { date: string; note?: string } | null = null;
    if (typeof dc === "number") {
      const d = excelSerialToDate(dc);
      if (d) parsed = { date: d };
    } else if (dc instanceof Date) {
      parsed = { date: dc.toISOString().slice(0, 10) };
    } else if (typeof dc === "string") {
      parsed = parseTextDate(dc);
    }
    if (!parsed) {
      warns.push(`第 ${i + 1} 行日期无法解析: ${JSON.stringify(dc)}`);
      continue;
    }
    rows.push({
      date: parsed.date,
      amount,
      from: r[colFrom] ? String(r[colFrom]).trim() : "",
      to: r[colTo] >= 0 && r[colTo] ? String(r[colTo]).trim() : "",
      dateNote: parsed.note,
    });
  }
  return { person, rows, warns };
}

async function amapTolls(
  fromLng: number, fromLat: number, toLng: number, toLat: number
): Promise<{ tolls: number; distanceKm: number } | null> {
  const url =
    `https://restapi.amap.com/v3/direction/driving?` +
    `origin=${fromLng},${fromLat}&destination=${toLng},${toLat}&key=${AMAP_KEY}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const data = await fetchJson<any>(url, ROUTE_TIMEOUT_MS);
      if (data.status === "1" && data.route?.paths?.[0]) {
        const p = data.route.paths[0];
        return {
          tolls: parseFloat(p.tolls) || 0,
          distanceKm: parseFloat(p.distance) / 1000 || 0,
        };
      }
      const qps = String(data.info || "").includes("QPS");
      if (!qps) {
        console.warn(`  高德返回异常: status=${data.status} info=${data.info}`);
        return null;
      }
      await sleep(1000 * (attempt + 1)); // QPS 限流退避
    } catch (e: any) {
      console.warn(`  高德调用失败: ${e.message || e}`);
      return null;
    }
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const file = process.argv[2];
  const monthFilter = process.argv[3] || ""; // 为空 = 文件覆盖的所有月份
  if (!file) {
    console.error("用法: npx ts-node scripts/testTollFeeCompare.ts <excel路径> [YYYY-MM]");
    process.exit(1);
  }
  if (!AMAP_KEY || AMAP_KEY === "YOUR_AMAP_KEY") {
    console.error("未配置 AMAP_KEY");
    process.exit(1);
  }

  const { person, rows, warns } = parseExcel(file);
  for (const w of warns) console.warn(`⚠ ${w}`);
  console.log(`报销人: ${person}，过路费明细 ${rows.length} 行`);
  if (rows.length === 0) process.exit(0);

  const months = Array.from(new Set(rows.map((r) => r.date.slice(0, 7)))).sort()
    .filter((m) => !monthFilter || m === monthFilter);
  console.log(`覆盖月份: ${months.join(", ")}\n`);

  const pool = new Pool({
    connectionString: process.env.SERVER_DB_URL || process.env.DATABASE_URL,
    max: 1,
  });

  try {
    const u = await pool.query(
      `SELECT user_id, user_name FROM users WHERE user_name = $1`,
      [person]
    );
    if (u.rows.length === 0) {
      console.error(`users 表中找不到「${person}」，请核对姓名口径`);
      process.exit(1);
    }
    const userId = u.rows[0].user_id;
    console.log(`匹配用户: ${u.rows[0].user_name} (${userId})\n`);

    const minMonth = months[0], maxMonth = months[months.length - 1];
    const v = await pool.query(
      `SELECT id, business_date::text AS bdate, timestamp AS time, lat, lng, location_name AS location, customer_name
       FROM visits
       WHERE user_id = $1
         AND business_date >= $2::date
         AND business_date < (($3::date + interval '1 month'))::date
       ORDER BY business_date, time`,
      [userId, `${minMonth}-01`, `${maxMonth}-01`]
    );
    const byDate = new Map<string, any[]>();
    for (const r of v.rows) {
      if (!byDate.has(r.bdate)) byDate.set(r.bdate, []);
      byDate.get(r.bdate)!.push(r);
    }
    console.log(`库中 visits: ${v.rows.length} 条，覆盖 ${byDate.size} 天\n`);

    const tollByDate = new Map<string, { amount: number; legs: TollRow[] }>();
    for (const r of rows) {
      const e = tollByDate.get(r.date) || { amount: 0, legs: [] };
      e.amount += r.amount;
      e.legs.push(r);
      tollByDate.set(r.date, e);
    }

    let grandActual = 0, grandEst = 0, grandDays = 0;

    for (const month of months) {
      const dates = Array.from(
        new Set([
          ...Array.from(byDate.keys()).filter((d) => d.startsWith(month)),
          ...Array.from(tollByDate.keys()).filter((d) => d.startsWith(month)),
        ])
      ).sort();

      console.log(`########## ${month} ##########`);
      console.log("日期        | 报销(元) | 高德预估(元) | 偏差   | 高德里程km | 明细");
      console.log("------------+----------+--------------+--------+-----------+------");

      let sumActual = 0, sumEst = 0, daysBoth = 0, daysOk = 0, monthTollTotal = 0;
      for (const d of dates) {
        const tollEntry = tollByDate.get(d);
        const actual = tollEntry?.amount ?? null;
        if (actual != null) monthTollTotal += actual;
        const visits = byDate.get(d) || [];

        let est: number | null = null;
        let estKm = 0;
        let failed = 0;
        const segLines: string[] = [];
        if (visits.length >= 2) {
          est = 0;
          for (let i = 0; i < visits.length - 1; i++) {
            const a = visits[i], b = visits[i + 1];
            if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) { failed++; continue; }
            const r = await amapTolls(a.lng, a.lat, b.lng, b.lat);
            if (r) {
              est += r.tolls; estKm += r.distanceKm;
              segLines.push(`    [seg] ${a.location || "?"} → ${b.location || "?"}  ¥${r.tolls.toFixed(0)} / ${r.distanceKm.toFixed(0)}km`);
            } else failed++;
            await sleep(350); // 限流保护（CUQPS 为账号级，与线上共享）
          }
        }

        const estStr = est == null ? "-" : est.toFixed(2) + (failed ? `(${failed}段失败)` : "");
        let diffStr = "-";
        if (actual != null && est != null) {
          const diff = actual - est;
          diffStr = `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}`;
          sumActual += actual; sumEst += est; daysBoth++;
          if (Math.abs(diff) <= Math.max(20, est * 0.25)) daysOk++;
        }
        const legs = tollEntry?.legs.map((l) =>
          `${l.from}→${l.to} ¥${l.amount}${l.dateNote ? `(${l.dateNote})` : ""}`
        ).join("; ") || "";
        console.log(
          `${d} | ${actual == null ? "-" : actual.toFixed(2).padStart(8)} | ${estStr.padStart(12)} | ${diffStr.padStart(6)} | ${estKm ? estKm.toFixed(0).padStart(9) : "-"} | ${legs}`
        );
        for (const s of segLines) console.log(s);
      }

      // 月度汇总：报销全月总额 vs 高德全月预估总额（含无报销日）
      const monthEstDates = dates.filter((d) => (byDate.get(d) || []).length >= 2);
      console.log(`\n-- ${month} 月度汇总 --`);
      console.log(`报销总额: ¥${monthTollTotal.toFixed(2)}（${Array.from(tollByDate.keys()).filter((d) => d.startsWith(month)).length} 天有报销）`);
      console.log(`双侧都有数据的天: ${daysBoth}，报销 ¥${sumActual.toFixed(2)} vs 高德 ¥${sumEst.toFixed(2)}，容差内 ${daysOk}/${daysBoth}`);
      grandActual += sumActual; grandEst += sumEst; grandDays += daysBoth;
      console.log("");
    }

    console.log("===== 总计（仅双侧都有数据的天） =====");
    console.log(`天数: ${grandDays}，报销合计: ¥${grandActual.toFixed(2)}，高德预估合计: ¥${grandEst.toFixed(2)}`);
    if (grandEst > 0) {
      console.log(`总偏差: ¥${(grandActual - grandEst).toFixed(2)} (${(((grandActual - grandEst) / grandEst) * 100).toFixed(1)}%)`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
