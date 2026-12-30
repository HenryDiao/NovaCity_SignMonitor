/* 国誉星城网签监测看板 —— 全部基于 data/data.js 的 window.WANGQIAN_DATA */
const D = window.WANGQIAN_DATA || { projects: [], history: [], totals: {} };
const COLORS = {
  '可售': '#33CC00', '网上联机备案': '#d2691e', '已签约': '#FF0000',
  '已预订': '#FFCC99', '不可售': '#CCCCCC', '已抵押': '#ffff00', '资格核验中': '#00FFFF', '未知': '#888'
};
const STATUS_ORDER = ['网上联机备案', '已签约', '已预订', '可售', '已抵押', '资格核验中', '不可售'];
const SEGS = [81, 97, 112, 126];
const SEG_COLORS = { 81: '#f5a742', 97: '#38d9c0', 112: '#ef5350', 126: '#9b8cff' };
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 }));
const fmtInt = n => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));
const shortTime = ts => (ts || '').slice(5, 16);
const segChip = s => s ? `<span class="seg-chip seg-${s}">${s}㎡段</span>` : '<span class="seg-chip seg-NA">—</span>';

let curProj = 0, curBldg = 0, curView = 'grid', curRange = 7;
let activeStatus = new Set(STATUS_ORDER);
let activeSeg = new Set(SEGS);
let layoutFilter = '';

function init() {
  document.getElementById('updatedAt').textContent = D.updated_at || '—';
  document.getElementById('footMeta').textContent =
    `最近批次 ${D.snap || '—'} · 共 ${(D.history || []).length} 次抓取记录 · 数据文件 data/latest.json`;
  renderKPI();
  renderRecent();
  renderProjTable();
  renderSegTable();
  renderSegChart();
  renderCharts();
  renderBatchSelect();
  renderRanking();
  renderTimeline();
  renderProjTabs();
  renderUnitArea();
  bindEvents();
}

/* ---------- KPI ---------- */
function renderKPI() {
  const t = D.totals || {};
  const bc = t.by_category || {};
  const rUnits = t.residential_units != null ? t.residential_units : (bc['住宅'] ? bc['住宅'].units : 0);
  const rSigned = t.residential_signed != null ? t.residential_signed : (bc['住宅'] ? bc['住宅'].signed : 0);
  const rate = rUnits ? (rSigned / rUnits * 100).toFixed(1) : '0.0';
  const H = D.history || [];
  let lastNew = null;
  for (let i = H.length - 1; i >= 1; i--) {
    if ((H[i].new_signed_count || 0) > 0) { lastNew = H[i]; break; }
  }
  const nc = lastNew ? (lastNew.new_counts || {}) : (t.new_counts || {});
  const nRes = nc['住宅'] != null ? nc['住宅'] : (lastNew ? lastNew.new_signed_count : (t.new_signed_count || 0));
  const items = [
    { lab: '住宅已签约（逐套）', val: fmtInt(rSigned), unit: '套', foot: `住宅批准销售 ${fmtInt(rUnits)} 套`, cls: 'red' },
    { lab: '住宅去化率', val: rate, unit: '%', foot: '住宅已签约 / 住宅批准销售', cls: 'green' },
    { lab: '住宅成交加权均价', val: fmt(t.weighted_price), unit: '元/㎡', foot: '东西区整体（官方统计）', cls: '' },
    { lab: '最近一次新增住宅', val: '+' + fmtInt(nRes), unit: '套',
      foot: `车位 +${fmtInt(nc['车位'] || 0)} 个 · 库房 +${fmtInt(nc['库房'] || 0)} 套${lastNew ? ' · ' + shortTime(lastNew.ts) : ''}`, cls: 'orange' },
    { lab: '车位 / 库房已签约', val: fmtInt((bc['车位'] ? bc['车位'].signed : 0)), unit: '套',
      foot: `车位 ${fmtInt(bc['车位'] ? bc['车位'].units : 0)} 套 · 库房 ${fmtInt(bc['库房'] ? bc['库房'].units : 0)} 套`, cls: '' },
  ];
  document.getElementById('kpiGrid').innerHTML = items.map(i =>
    `<div class="kpi ${i.cls}"><div class="lab">${i.lab}</div><div class="val">${i.val}<span class="unit">${i.unit}</span></div><div class="foot">${i.foot}</div></div>`
  ).join('');
}

/* ---------- 近期签约汇总（功能4） ---------- */
function renderRecent() {
  document.getElementById('rangeTabs').innerHTML = [7, 30, 9999].map(d =>
    `<button class="${curRange === d ? 'active' : ''}" data-d="${d}">${d > 1000 ? '全部' : '近 ' + d + ' 天'}</button>`).join('');
  document.querySelectorAll('#rangeTabs button').forEach(b => b.onclick = () => {
    curRange = Number(b.dataset.d); renderRecent();
  });
  const H = D.history || [];
  const since = curRange > 1000 ? '' : (() => {
    const dt = new Date(); dt.setDate(dt.getDate() - curRange);
    return dt.toISOString().slice(0, 10);
  })();
  const picked = H.filter(h => !since || h.ts.slice(0, 10) >= since);
  let resCnt = 0, resArea = 0, resAmt = 0, parkCnt = 0, parkAmt = 0, batches = 0;
  picked.forEach(h => {
    if ((h.new_signed_count || 0) > 0) batches++;
    (h.price_delta || []).forEach(pd => {
      if (pd.category === '住宅') { resCnt += pd.delta_count; resArea += pd.delta_area; resAmt += pd.delta_amount; }
      if (pd.category === '车位') { parkCnt += pd.delta_count; parkAmt += pd.delta_amount; }
    });
  });
  const resAvg = resArea ? resAmt / resArea : 0;
  const cards = [
    ['新增住宅', '+' + fmtInt(resCnt) + ' 套', `${batches} 个有新增的批次`],
    ['新增住宅面积', fmt(resArea) + ' ㎡', '按官方累计面积差'],
    ['新增住宅总额', '¥ ' + fmt(resAmt / 10000) + ' 万', '按累计金额差反推'],
    ['新增住宅均价', fmt(resAvg) + ' 元/㎡', '仅住宅，不含车位'],
    ['新增车位', '+' + fmtInt(parkCnt) + ' 个', '¥ ' + fmt(parkAmt / 10000) + ' 万 · 单独统计'],
  ];
  document.getElementById('recentBody').innerHTML = cards.map(c =>
    `<div class="recent-card"><div class="k">${c[0]}</div><div class="v">${c[1]}</div><div class="s">${c[2]}</div></div>`).join('');
}

/* ---------- 项目总览表 ---------- */
function renderProjTable() {
  let rows = '';
  D.projects.forEach(p => {
    const res = p.stats.find(s => s.usage === '住宅') || {};
    const park = p.stats.find(s => s.usage === '车位') || {};
    const rate = p.summary.total_units ? p.summary.total_signed / p.summary.total_units * 100 : 0;
    rows += `<tr>
      <td><div class="name">${p.name}</div><span class="tag">${p.label}</span></td>
      <td class="num">${p.info.permit}</td>
      <td class="num">${p.info.issue_date}</td>
      <td class="num">${p.buildings.length}</td>
      <td class="num">${fmtInt(p.summary.total_units)}</td>
      <td class="num"><b>${fmtInt(p.summary.total_signed)}</b></td>
      <td style="min-width:120px">${rate.toFixed(1)}%<div class="bar"><i style="width:${rate}%"></i></div></td>
      <td class="num">${fmt(res.signed_count)} 套 / ${fmt(res.signed_area)}㎡</td>
      <td class="num">${fmt(res.avg_price)}</td>
      <td class="num">${park.signed_count ? fmt(park.signed_count) + ' 套 · ' + fmt(park.avg_price) : '—'}</td>
    </tr>`;
  });
  document.getElementById('projTable').innerHTML = `
    <thead><tr><th>案名 / 范围</th><th>预售许可证</th><th>发证日期</th><th>楼栋</th>
    <th>批准套数</th><th>已签约(逐套)</th><th>去化率</th><th>官方签约(住宅)</th><th>成交均价</th><th>车位签约</th></tr></thead>
    <tbody>${rows}</tbody>`;
}

/* ---------- 面积段价格分析 ---------- */
function renderSegTable() {
  const ss = D.seg_stats || {};
  const H = D.history || [];
  const samples = {};
  H.forEach(h => (h.price_delta || []).forEach(pd => {
    if (pd.category === '住宅' && pd.seg_attributed && pd.seg) {
      const s = samples[pd.seg] || (samples[pd.seg] = { cnt: 0, amt: 0, area: 0 });
      s.cnt += pd.delta_count; s.amt += pd.delta_amount; s.area += pd.delta_area;
    }
  }));
  let rows = '';
  SEGS.forEach(sg => {
    const s = ss[sg] || { units: 0, signed: 0, listed_avg: null };
    const sm = samples[sg];
    const rate = s.units ? (s.signed / s.units * 100).toFixed(1) : '0.0';
    const dealAvg = sm && sm.area ? sm.amt / sm.area : null;
    const discount = (dealAvg && s.listed_avg) ? (dealAvg / s.listed_avg - 1) * 100 : null;
    rows += `<tr>
      <td>${segChip(sg)}</td>
      <td class="num">${s.units}</td>
      <td class="num"><b>${s.signed}</b></td>
      <td style="min-width:110px">${rate}%<div class="bar"><i style="width:${rate}%"></i></div></td>
      <td class="num">${fmt(s.listed_avg)}</td>
      <td class="num" style="color:${dealAvg ? 'var(--up)' : 'var(--dim)'}"><b>${dealAvg ? fmt(dealAvg) : '暂未反推'}</b></td>
      <td class="num">${sm ? '+' + sm.cnt + ' 套 / ' + fmt(sm.area) + '㎡' : '—'}</td>
      <td class="num">${discount != null ? (discount >= 0 ? '+' : '') + discount.toFixed(1) + '%' : '—'}</td>
    </tr>`;
  });
  document.getElementById('segTable').innerHTML = `
    <thead><tr><th>面积段</th><th>批准套数</th><th>已签约</th><th>去化率</th>
    <th>拟售均价(元/㎡)</th><th>反推成交均价(元/㎡)</th><th>反推样本</th><th>成交/拟售</th></tr></thead>
    <tbody>${rows}</tbody>`;
  // 东西区官方累计均价对照（最可靠的整体价格口径）
  let wAmt = 0, wArea = 0, eAmt = 0, eArea = 0;
  D.projects.forEach(p => {
    const st = (p.stats || []).find(s => s.usage === '住宅');
    if (!st) return;
    if (p.zone === '西区') { wAmt += st.signed_area * st.avg_price; wArea += st.signed_area; }
    else { eAmt += st.signed_area * st.avg_price; eArea += st.signed_area; }
  });
  const wAvg = wArea ? wAmt / wArea : 0, eAvg = eArea ? eAmt / eArea : 0;
  const diff = wAvg - eAvg;
  document.getElementById('segNotice').innerHTML =
    `<div style="padding:10px 14px;background:var(--bg2);border:1px solid var(--line);border-radius:8px;margin-bottom:10px">
      <b>官方累计均价对照（整体口径，最可靠）</b>：西区 <b style="color:var(--up)">${fmt(wAvg)} 元/㎡</b>（${fmt(wArea)}㎡） vs
      东区 <b>${fmt(eAvg)} 元/㎡</b>（${fmt(eArea)}㎡） → 西区高 <b style="color:var(--up)">${fmt(diff)} 元/㎡（+${(diff / eAvg * 100).toFixed(1)}%）</b>。
      上表「反推成交均价」仅来自<b>个别单一面积段批次</b>（样本有限、受楼层/特价影响），不能代表该面积段整体价格。
    </div>
    面积段按「房源详情面积 → 同楼栋同单元同户位推断 → 同楼栋推断」归属（81/97/112/126 四档）；
    官方仅公示「预售证 × 用途」的累计面积与均价，故仅当同批次同预售证新增住宅全部属于单一面积段时才反推该面积段均价，混合面积段一律不计入。
    官方公示的成交均价与拟售均价均按建筑面积计算；该项目实际网签价普遍比拟售价低约 20%~30%（如东区 1# 8 套 112㎡ 官方公示成交均价 44,731.46 元/㎡，拟售 62,364.85 元/㎡）。`;
}

/* ---------- 分面积段新增成交均价走势 ---------- */
function renderSegChart() {
  const H = D.history || [];
  const points = {};
  H.forEach((h, idx) => (h.price_delta || []).forEach(pd => {
    if (pd.category === '住宅' && pd.seg_attributed && pd.seg) {
      (points[pd.seg] || (points[pd.seg] = [])).push({ idx, ts: h.ts, val: pd.delta_avg_price, project: pd.project, count: pd.delta_count });
    }
  }));
  const w = 620, h = 220, pad = { l: 62, r: 16, t: 18, b: 38 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const all = Object.values(points).flat();
  if (!all.length) {
    document.getElementById('segChart').innerHTML = '<div class="empty">暂无单一面积段的反推成交均价，待后续批次积累</div>';
    return;
  }
  const vals = all.map(p => p.val);
  const ymax = niceMax(Math.max(...vals) * 1.12), ymin = Math.max(0, Math.min(...vals) * 0.9);
  const span = (ymax - ymin) || 1;
  const X = i => H.length <= 1 ? pad.l + iw / 2 : pad.l + (i / (H.length - 1)) * iw;
  const Y = v => pad.t + ih - ((v - ymin) / span) * ih;
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const y = pad.t + ih * k / 4;
    g += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#2a3446" stroke-width="1"/>
          <text x="${pad.l - 8}" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end">${Math.round(ymax - span * k / 4)}</text>`;
  }
  SEGS.forEach(sg => {
    const arr = points[sg] || [];
    if (!arr.length) return;
    const col = SEG_COLORS[sg];
    if (arr.length > 1) g += `<polyline points="${arr.map(p => `${X(p.idx)},${Y(p.val)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2.2"/>`;
    arr.forEach(p => {
      g += `<circle cx="${X(p.idx)}" cy="${Y(p.val)}" r="5" fill="${col}" stroke="#161d29" stroke-width="1.5">
              <title>${sg}㎡段 ${shortTime(p.ts)} ${p.project} +${p.count}套: ${fmt(p.val)}元/㎡</title></circle>`;
      g += `<text x="${X(p.idx)}" y="${Y(p.val) - 10}" fill="${col}" font-size="10" font-weight="600" text-anchor="middle">${fmt(p.val)}</text>`;
    });
  });
  H.forEach((h, i) => {
    if (H.length <= 12 || i % Math.ceil(H.length / 8) === 0 || i === H.length - 1)
      g += `<text x="${X(i)}" y="${h - 12}" fill="#64748b" font-size="9.5" text-anchor="middle">${shortTime(h.ts)}</text>`;
  });
  g += `<g transform="translate(${pad.l},${h - 2})">` + SEGS.map((sg, j) =>
    `<rect x="${j * 72}" y="-8" width="9" height="9" rx="2" fill="${SEG_COLORS[sg]}"/>
     <text x="${j * 72 + 13}" y="0" fill="#64748b" font-size="9.5">${sg}㎡段</text>`).join('') + '</g>';
  document.getElementById('segChart').innerHTML = svgWrap(w, h, g);
}

/* ---------- SVG 图表通用 ---------- */
function svgWrap(w, h, inner) {
  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}
function niceMax(v) {
  if (!v || v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
function lineChart(el, data, getY, color, unit) {
  const w = 620, h = 220, pad = { l: 62, r: 16, t: 18, b: 38 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  if (!data.length) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
  const vals = data.map(getY);
  const ymax = niceMax(Math.max(...vals) * 1.12);
  const ymin = Math.max(0, Math.min(...vals) * 0.9);
  const span = (ymax - ymin) || 1;
  const X = i => data.length === 1 ? pad.l + iw / 2 : pad.l + (i / (data.length - 1)) * iw;
  const Y = v => pad.t + ih - ((v - ymin) / span) * ih;
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const y = pad.t + ih * k / 4;
    const lab = (ymax - span * k / 4);
    g += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#2a3446" stroke-width="1"/>
          <text x="${pad.l - 8}" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end">${lab >= 1000 ? Math.round(lab) : lab.toFixed(0)}</text>`;
  }
  const pts = data.map((d, i) => `${X(i)},${Y(getY(d))}`).join(' ');
  if (data.length > 1) {
    g += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
    g += `<polygon points="${X(0)},${pad.t + ih} ${pts} ${X(data.length - 1)},${pad.t + ih}" fill="${color}" opacity="0.08"/>`;
  }
  data.forEach((d, i) => {
    const x = X(i), y = Y(getY(d));
    g += `<circle cx="${x}" cy="${y}" r="4" fill="${color}" stroke="#161d29" stroke-width="1.5"><title>${shortTime(d.ts)}: ${fmt(getY(d))}${unit || ''}</title></circle>`;
    if (data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1) {
      g += `<text x="${x}" y="${h - 12}" fill="#64748b" font-size="9.5" text-anchor="middle">${shortTime(d.ts)}</text>`;
      g += `<text x="${x}" y="${y - 9}" fill="#e8edf5" font-size="10" font-weight="600" text-anchor="middle">${fmt(getY(d))}</text>`;
    }
  });
  el.innerHTML = svgWrap(w, h, g);
}
function stackedBarChart(el, data) {
  const w = 620, h = 220, pad = { l: 48, r: 16, t: 18, b: 38 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  if (!data.length) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
  const getParts = d => {
    const nc = d.new_counts || {};
    if (nc['住宅'] != null) return [nc['住宅'] || 0, nc['车位'] || 0, nc['库房'] || 0];
    return [d.new_signed_count || 0, 0, 0];
  };
  const totals = data.map(d => getParts(d).reduce((a, b) => a + b, 0));
  const ymax = niceMax(Math.max(...totals, 1) * 1.2);
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const y = pad.t + ih * k / 4;
    g += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#2a3446" stroke-width="1"/>
          <text x="${pad.l - 8}" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end">${Math.round(ymax - ymax * k / 4)}</text>`;
  }
  const slot = iw / data.length, bw = Math.min(42, slot * 0.55);
  const palette = ['#ef5350', '#f5a742', '#8b9bb4'], names = ['住宅', '车位', '库房'];
  data.forEach((d, i) => {
    const parts = getParts(d), total = parts.reduce((a, b) => a + b, 0);
    const x = pad.l + slot * i + (slot - bw) / 2;
    let acc = 0;
    parts.forEach((v, j) => {
      if (v <= 0) return;
      const bh = v / ymax * ih, y = pad.t + ih - (acc + v) / ymax * ih;
      g += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${palette[j]}" opacity="0.9">
              <title>${shortTime(d.ts)} ${names[j]} +${v}</title></rect>`;
      acc += v;
    });
    if (total > 0) g += `<text x="${x + bw / 2}" y="${pad.t + ih - total / ymax * ih - 6}" fill="#e8edf5" font-size="10" font-weight="600" text-anchor="middle">+${total}</text>`;
    if (data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1)
      g += `<text x="${x + bw / 2}" y="${h - 12}" fill="#64748b" font-size="9.5" text-anchor="middle">${shortTime(d.ts)}</text>`;
  });
  g += `<g transform="translate(${pad.l},${h - 2})">` + names.map((n, j) =>
    `<rect x="${j * 62}" y="-8" width="9" height="9" rx="2" fill="${palette[j]}"/>
     <text x="${j * 62 + 13}" y="0" fill="#64748b" font-size="9.5">${n}</text>`).join('') + '</g>';
  el.innerHTML = svgWrap(w, h, g);
}
function renderCharts() {
  const H = D.history || [];
  lineChart(document.getElementById('priceChart'), H, d => d.weighted_price, '#6c8cff', ' 元/㎡');
  stackedBarChart(document.getElementById('addChart'), H.slice(-16));
  lineChart(document.getElementById('cumChart'), H, d => (d.residential_signed != null ? d.residential_signed : d.total_signed), '#38d9c0', ' 套');
  const notice = document.getElementById('trendNotice');
  if (H.length <= 1) {
    notice.textContent = '提示：首次抓取已建立基线，趋势图将在每天 11:00 / 17:00 自动更新后逐步显示新增签约与均价变化曲线。';
  } else {
    const first = H[0], last = H[H.length - 1];
    const dp = (last.weighted_price - first.weighted_price).toFixed(2);
    notice.textContent = `自 ${first.ts} 起累计 ${H.length} 次抓取：住宅累计新增 ${fmtInt(last.residential_signed - first.residential_signed)} 套，` +
      `东西区整体成交均价变化 ${Number(dp) >= 0 ? '+' : ''}${dp} 元/㎡（当前 ${fmt(last.weighted_price)} 元/㎡）。`;
  }
}

/* ---------- 新增签约明细与反推 ---------- */
function renderBatchSelect() {
  const H = D.history || [];
  const sel = document.getElementById('batchSelect');
  sel.innerHTML = H.slice().reverse().map((h, idx) => {
    const realIdx = H.length - 1 - idx;
    const nc = h.new_counts || {};
    const label = nc['住宅'] != null
      ? `住宅 +${nc['住宅']} / 车位 +${nc['车位'] || 0}`
      : `新增 ${h.new_signed_count} 套`;
    return `<option value="${realIdx}">${h.ts} · ${label}</option>`;
  }).join('');
  sel.onchange = () => renderNewList(Number(sel.value));
  let lastNew = -1;
  for (let i = H.length - 1; i >= 1; i--) {
    if ((H[i].new_signed_count || 0) > 0) { lastNew = i; break; }
  }
  const defaultIdx = lastNew >= 0 ? lastNew : H.length - 1;
  sel.value = String(defaultIdx);
  renderNewList(defaultIdx);
}
function renderNewList(idx) {
  const h = (D.history || [])[idx];
  const box = document.getElementById('newListBody');
  const pbox = document.getElementById('priceDeltaBody');
  if (!h) { box.innerHTML = '<div class="empty">暂无记录</div>'; pbox.innerHTML = ''; return; }
  const byCat = h.new_by_category || {};
  const list = h.new_units || [];
  if (idx === 0) {
    box.innerHTML = '<div class="empty">该批次为首次抓取基线，无对比数据。</div>';
  } else if (!list.length) {
    box.innerHTML = '<div class="empty">与上一次抓取相比，本批次无新增签约房源。</div>';
  } else {
    const cats = ['住宅', '车位', '库房'].filter(c => byCat[c] && byCat[c].count);
    const groups = cats.length ? cats.map(c => {
      const extra = c === '住宅' ? '套' : (c === '车位' ? '个' : '套');
      return `<div style="margin-bottom:14px">
        <div style="font-size:12.5px;font-weight:650;margin-bottom:7px;color:${c === '住宅' ? 'var(--up)' : 'var(--accent2)'}">
          ${c}新增 <b>${byCat[c].count}</b> ${extra}</div>
        <div class="newlist">${byCat[c].units.map(x => `<div class="newitem">${x}</div>`).join('')}</div>
      </div>`;
    }).join('') : `<div class="newlist">${list.map(x => `<div class="newitem">${x}</div>`).join('')}</div>`;
    const segs = h.new_by_seg || {};
    const segLine = Object.keys(segs).length
      ? `<div style="margin-top:8px">面积段分布：${Object.keys(segs).map(s => segChip(Number(s)) + ' ×' + segs[s]).join(' ')}</div>` : '';
    box.innerHTML = `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">
      共 <b style="color:var(--up)">${(byCat['住宅'] || {}).count || 0}</b> 套住宅、
      <b style="color:var(--accent2)">${(byCat['车位'] || {}).count || 0}</b> 个车位由「未签约」转为「网上联机备案/已签约」（住宅与车位分开统计）：</div>${groups}${segLine}`;
  }
  const pd = h.price_delta || [];
  if (!pd.length) {
    pbox.innerHTML = '<div class="empty">本批次无可反推的新增成交数据。</div>';
    return;
  }
  const rows = pd.map(d => {
    // 优先取对应楼栋的拟售均价，其次全盘同面积段拟售均价
    let bldgRef = null, bldgName = '';
    if (d.units && d.units.length) {
      bldgName = d.units[0].split('·')[1] || '';
      for (const p of D.projects) {
        const b = (p.buildings || []).find(x => x.name === bldgName && x.listed_price);
        if (b) { bldgRef = Number(b.listed_price); break; }
      }
    }
    const base = d.listed_avg || bldgRef || d.listed_ref;
    const relPct = base ? (d.delta_avg_price / base - 1) * 100 : null;
    const baseLabel = d.listed_avg ? fmt(d.listed_avg)
      : (bldgRef ? fmt(bldgRef) + '（' + bldgName + '拟售）'
      : (d.listed_ref ? fmt(d.listed_ref) + '（面积段参考）' : '—'));
    const disc = relPct != null
      ? `<span class="${relPct < 0 ? 'down' : 'up'}">${relPct >= 0 ? '+' : ''}${fmt(relPct)}%</span>` : '—';
    const tag = d.single_unit ? '<span class="tag" style="color:var(--accent2);border-color:var(--accent2)">单套精确反推</span>' : '';
    return `<tr>
      <td><div class="name">${d.project}</div><span class="tag">${d.label}</span></td>
      <td>${d.usage}</td>
      <td>${d.seg_attributed ? segChip(d.seg) : '<span class="seg-chip seg-NA">' + (d.category === '住宅' ? '混合/未知' : '非住宅') + '</span>'}</td>
      <td class="num"><b>+${d.delta_count}</b></td>
      <td class="num">${fmt(d.delta_area)} ㎡</td>
      <td class="num">¥ ${fmt(d.delta_amount / 10000)} 万</td>
      <td class="num" style="color:var(--up)"><b>${fmt(d.delta_avg_price)}</b></td>
      <td class="num">${baseLabel}</td>
      <td class="num">${disc}</td>
      <td class="num">±${fmt(d.error)}</td>
      <td style="text-align:left;white-space:normal;min-width:180px">${d.units.map(u => `<div>${u}</div>`).join('')} ${tag}</td>
    </tr>`;
  }).join('');
  const resRows = pd.filter(d => d.category === '住宅');
  const resAmt = resRows.reduce((s, d) => s + d.delta_amount, 0);
  const resArea = resRows.reduce((s, d) => s + d.delta_area, 0);
  const resCnt = resRows.reduce((s, d) => s + d.delta_count, 0);
  const resAvg = resArea ? resAmt / resArea : 0;
  pbox.innerHTML = `
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px">
      本批次住宅新增 <b style="color:var(--up)">${resCnt} 套 / ${fmt(resArea)} ㎡</b>，反推合计成交金额约
      <b>¥ ${fmt(resAmt / 10000)} 万</b>，新增住宅均价约 <b style="color:var(--up)">${fmt(resAvg)} 元/㎡</b>。（车位另计，不混入住宅）</div>
    <div class="table-scroll"><table class="tbl"><thead><tr>
      <th>案名 / 范围</th><th>用途</th><th>面积段</th><th>新增套数</th><th>新增面积</th><th>反推新增总额</th>
      <th>反推新增均价</th><th>拟售均价</th><th>成交/拟售</th><th>误差上界</th><th>对应房号</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    <div class="hint" style="margin-top:10px;line-height:1.7">
      原理：官方公示每个预售证、每种用途的「累计签约面积 × 累计成交均价」，两次相减即得新增总金额与新增均价。
      <b>面积段归属</b>：仅当同批次同预售证新增住宅全部属于单一面积段（81/97/112/126）时才标注该面积段，混合面积段不强行拆分。
      官网不公开单套实际成交价（合同查询需买方姓名/证件号/密码）；拟售均价优先取对应新增房源的精确拟售价，缺失时以同面积段拟售均价作参考并注明。
    </div>`;
}

/* ---------- 楼栋去化排行（功能5） ---------- */
function renderRanking() {
  const rows = [];
  D.projects.forEach(p => p.buildings.forEach(b => {
    if (b.category !== '住宅') return;
    const rate = b.unit_count ? b.signed_count / b.unit_count * 100 : 0;
    rows.push({ name: `${p.name} · ${b.name}`, label: p.label, signed: b.signed_count,
                units: b.unit_count, rate, ref: b.summary && b.summary.ref_price });
  }));
  rows.sort((a, b) => b.rate - a.rate || b.signed - a.signed);
  document.getElementById('rankingBody').innerHTML = '<div class="rank-list">' + rows.map((r, i) =>
    `<div class="rank-row">
      <div class="rank-no">${i + 1}</div>
      <div class="rank-name">${r.name}</div>
      <div class="rank-bar"><i style="width:${r.rate}%"></i></div>
      <div class="rank-val">${r.signed} / ${r.units} 套 · <b>${r.rate.toFixed(1)}%</b>${r.ref ? ' · 拟售 ' + fmt(r.ref) : ''}</div>
    </div>`).join('') + '</div>';
}

/* ---------- 历史变动时间轴（功能8） ---------- */
function renderTimeline() {
  const H = D.history || [];
  const items = H.slice().reverse().filter(h => (h.new_signed_count || 0) > 0);
  if (!items.length) {
    document.getElementById('timelineBody').innerHTML = '<div class="empty">暂无新增签约记录（每天 11:00 / 17:00 自动更新）</div>';
    return;
  }
  document.getElementById('timelineBody').innerHTML = '<div class="tl-list">' + items.map(h => {
    const nc = h.new_counts || {};
    const pds = (h.price_delta || []).filter(d => d.category === '住宅');
    const amt = pds.reduce((s, d) => s + d.delta_amount, 0);
    const area = pds.reduce((s, d) => s + d.delta_area, 0);
    const avg = area ? amt / area : 0;
    const segs = h.new_by_seg || {};
    const tags = (h.new_units || []).map(u => {
      const cls = u.includes('车库') ? 'park' : 'res';
      return `<span class="tl-tag ${cls}">${u}</span>`;
    }).join('');
    return `<div class="tl-item">
      <div class="tl-head">
        <b>${h.ts}</b>
        <span class="tl-meta">住宅 +${nc['住宅'] || 0} 套 · 车位 +${nc['车位'] || 0} 个${
          area ? ` · 住宅 ${fmt(area)}㎡ · ≈¥${fmt(amt / 10000)}万 · 均价 ${fmt(avg)} 元/㎡` : ''}</span>
      </div>
      ${Object.keys(segs).length ? `<div style="margin-bottom:6px">${Object.keys(segs).map(s => segChip(Number(s)) + ' ×' + segs[s]).join(' ')}</div>` : ''}
      <div class="tl-units">${tags}</div>
    </div>`;
  }).join('') + '</div>';
}

/* ---------- 逐套楼盘表（功能1/6） ---------- */
function renderProjTabs() {
  document.getElementById('projTabs').innerHTML = D.projects.map((p, i) =>
    `<button class="${i === curProj ? 'active' : ''}" data-i="${i}">${p.name} · ${p.label}</button>`).join('');
  document.querySelectorAll('#projTabs button').forEach(b => b.onclick = () => {
    curProj = Number(b.dataset.i); curBldg = 0;
    renderProjTabs(); renderBldgTabs(); renderUnitArea();
  });
  renderBldgTabs();
  renderStatusFilter();
}
function renderBldgTabs() {
  const p = D.projects[curProj];
  document.getElementById('bldgTabs').innerHTML = p.buildings.map((b, i) =>
    `<button class="${i === curBldg ? 'active' : ''}" data-i="${i}">${b.name} <span style="opacity:.6">${b.signed_count}/${b.unit_count}</span></button>`).join('');
  document.querySelectorAll('#bldgTabs button').forEach(b => b.onclick = () => {
    curBldg = Number(b.dataset.i); renderBldgTabs(); renderUnitArea();
  });
}
function renderStatusFilter() {
  const p = D.projects[curProj], b = p.buildings[curBldg];
  const counts = b.status_counts || {};
  document.getElementById('statusFilter').innerHTML = STATUS_ORDER.map(s => {
    const c = counts[s] || 0;
    return `<span class="fchip ${activeStatus.has(s) ? 'active' : 'off'}" data-s="${s}">
      <i class="dot" style="background:${COLORS[s] || '#888'}"></i>${s} <b>${c}</b></span>`;
  }).join('') + `<span style="font-size:11px;color:var(--dim);margin-left:6px">点击筛选显示 / 隐藏</span>`;
  document.querySelectorAll('#statusFilter .fchip').forEach(el => el.onclick = () => {
    const s = el.dataset.s;
    if (activeStatus.has(s)) activeStatus.delete(s); else activeStatus.add(s);
    renderStatusFilter(); renderUnitArea();
  });
}
function renderExtraFilter() {
  const b = D.projects[curProj].buildings[curBldg];
  const layouts = Array.from(new Set(b.units.map(u => (u.detail || {}).layout).filter(Boolean))).sort();
  let html = '<span style="font-size:11px;color:var(--dim)">面积段：</span>' + SEGS.map(sg =>
    `<span class="fchip ${activeSeg.has(sg) ? 'sel' : 'off'}" data-seg="${sg}">${sg}㎡</span>`).join('');
  html += '<span style="font-size:11px;color:var(--dim);margin-left:12px">户型：</span>';
  html += `<span class="fchip ${!layoutFilter ? 'sel' : ''}" data-layout="">全部</span>` +
    layouts.map(l => `<span class="fchip ${layoutFilter === l ? 'sel' : ''}" data-layout="${l}">${l}</span>`).join('');
  document.getElementById('extraFilter').innerHTML = html;
  document.querySelectorAll('#extraFilter [data-seg]').forEach(el => el.onclick = () => {
    const sg = Number(el.dataset.seg);
    if (activeSeg.has(sg)) activeSeg.delete(sg); else activeSeg.add(sg);
    renderExtraFilter(); renderUnitArea();
  });
  document.querySelectorAll('#extraFilter [data-layout]').forEach(el => el.onclick = () => {
    layoutFilter = el.dataset.layout;
    renderExtraFilter(); renderUnitArea();
  });
}
function unitVisible(u) {
  if (!activeStatus.has(u.status)) return false;
  if (typeof u.area_seg === 'number' && !activeSeg.has(u.area_seg)) return false;
  if (layoutFilter && (u.detail || {}).layout !== layoutFilter) return false;
  return true;
}
function renderUnitArea() {
  const p = D.projects[curProj], b = p.buildings[curBldg];
  renderStatusFilter(); renderExtraFilter();
  const rate = b.unit_count ? (b.signed_count / b.unit_count * 100).toFixed(1) : '0.0';
  const sm = b.summary || {};
  document.getElementById('bldgSummary').innerHTML =
    `<span>楼栋 <b>${b.name}</b></span>
     <span>批准销售 <b>${fmtInt(b.approved_count)}</b> 套 / ${fmt(b.approved_area)}㎡</span>
     <span>逐套解析 <b>${b.unit_count}</b> 套</span>
     <span>已签约 <b style="color:var(--up)">${b.signed_count}</b> 套（${rate}%）</span>
     ${sm.building_area ? `<span>建筑面积 ${fmt(sm.building_area)}㎡</span>` : ''}
     ${sm.completion_date ? `<span>合同竣工 ${sm.completion_date}</span>` : ''}
     ${sm.ref_price ? `<span>拟售参考均价 ${fmt(sm.ref_price)} 元/㎡</span>` : ''}`;
  const content = document.getElementById('unitContent');
  if (!b.units || !b.units.length) {
    content.innerHTML = '<div class="empty">该楼栋暂无可解析的逐套房号</div>';
    return;
  }
  if (curView === 'grid') {
    const groups = new Map();
    b.units.forEach(u => {
      const key = u.floor || '其他';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(u);
    });
    const keys = Array.from(groups.keys()).sort((a, z) => {
      const na = parseInt(a), nz = parseInt(z);
      if (!isNaN(na) && !isNaN(nz)) return nz - na;
      return String(z).localeCompare(String(a));
    });
    let html = '<div class="floor-grid">';
    keys.forEach(k => {
      const rooms = groups.get(k).map(u => {
        const vis = unitVisible(u);
        const price = u.detail && u.detail.unit_price ? `<span class="sm">${Math.round(u.detail.unit_price / 1000)}k</span>` : '';
        return `<div class="room ${vis ? '' : 'dim'}" style="background:${COLORS[u.status] || '#888'}" onclick="showRoom('${u.no}','${k}')" title="${u.status}${u.area_seg ? ' · ' + u.area_seg + '㎡段' : ''}">${u.no}${price}</div>`;
      }).join('');
      html += `<div class="floor-row"><div class="floor-label"><b>${k}</b> 层</div>${rooms}</div>`;
    });
    html += '</div><div class="legend">' + STATUS_ORDER.map(s =>
      `<span><i style="background:${COLORS[s]}"></i>${s}</span>`).join('') + '</div>';
    html += '<div class="hint" style="margin-top:8px">色块右下角 "xxk" 为按建筑面积拟售单价（千元/㎡）；灰色半透明表示被筛选隐藏。</div>';
    content.innerHTML = html;
  } else {
    const list = b.units.filter(unitVisible).sort((a, z) => (parseInt(z.floor) || 0) - (parseInt(a.floor) || 0) || a.no.localeCompare(z.no));
    const rows = list.map(u => {
      const d = u.detail || {};
      return `<tr onclick="showRoom('${u.no}','${u.floor}')" style="cursor:pointer">
        <td class="num">${u.floor}</td><td class="name">${u.no}</td>
        <td><span class="status-badge" style="background:${COLORS[u.status] || '#888'}">${u.status}</span></td>
        <td>${u.area_seg ? segChip(u.area_seg) : '—'}</td>
        <td class="num">${d.layout || '—'}</td>
        <td class="num">${d.area ? fmt(d.area) : '—'}</td>
        <td class="num">${d.inner_area ? fmt(d.inner_area) : '—'}</td>
        <td class="num">${d.unit_price ? fmt(d.unit_price) : '—'}</td>
      </tr>`;
    }).join('');
    content.innerHTML = `<div class="table-scroll"><table class="tbl"><thead><tr>
      <th>楼层</th><th>房号</th><th>销售状态</th><th>面积段</th><th>户型</th><th>建筑面积(㎡)</th><th>套内面积(㎡)</th><th>拟售单价(元/㎡)</th>
      </tr></thead><tbody>${rows || '<tr><td colspan="8" class="empty">当前筛选无房源</td></tr>'}</tbody></table></div>`;
  }
}
function showRoom(no, floor) {
  const p = D.projects[curProj], b = p.buildings[curBldg];
  const u = b.units.find(x => x.no === no && (x.floor || '其他') === floor);
  if (!u) return;
  const d = u.detail || {};
  const cells = [
    ['销售状态', u.status], ['自然楼层', u.floor + ' 层'],
    ['面积段', u.area_seg ? u.area_seg + '㎡段' + (u.seg_source === 'detail' ? '' : '（同户型推断）') : (u.category || '—')],
    ['户型', d.layout || '—'], ['规划设计用途', d.usage || '—'],
    ['建筑面积', d.area ? fmt(d.area) + ' ㎡' : '—'], ['套内面积', d.inner_area ? fmt(d.inner_area) + ' ㎡' : '—'],
    ['按建面拟售单价', d.unit_price ? fmt(d.unit_price) + ' 元/㎡' : '—'],
    ['按建面拟售总价', (d.unit_price && d.area) ? fmt(d.unit_price * d.area / 10000) + ' 万元' : '—'],
  ];
  const noDetail = u.signed && !d.area;
  const segRef = u.area_seg && (D.seg_stats || {})[u.area_seg];
  const note = noDetail
    ? `<div class="empty-note">该房源已网签，官网不再公示已签约房源的单套详情（面积/户型/拟售单价）。
       ${segRef ? `同面积段（${u.area_seg}㎡）参考拟售均价约 <b>${fmt(segRef.listed_avg)} 元/㎡</b>，参考面积约 <b>${u.area_seg}㎡</b>（仅供参考，非官方单套数据）。` : ''}
       自 2026-12-30 起，所有房源在签约前的可售阶段均已被抓取缓存，今后新签约房源点开即可看到完整信息。</div>`
    : '';
  document.getElementById('modalBody').innerHTML = `
    <h3>${u.no}</h3><div class="msub">${p.name} · ${b.name}</div>
    <div style="margin-bottom:14px"><span class="status-badge" style="background:${COLORS[u.status] || '#888'}">${u.status}</span>
      ${u.area_seg ? ' ' + segChip(u.area_seg) : ''}</div>
    <div class="mgrid">${cells.map(c => `<div class="mcell"><div class="k">${c[0]}</div><div class="v">${c[1]}</div></div>`).join('')}</div>
    ${note}`;
  document.getElementById('modal').classList.add('show');
}
function closeModal() { document.getElementById('modal').classList.remove('show'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ---------- CSV 导出（功能6） ---------- */
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function exportCsv(all) {
  const head = ['案名', '范围', '楼栋', '楼层', '房号', '销售状态', '面积段', '业态', '户型', '建筑面积(m2)', '套内面积(m2)', '拟售单价(元/m2)', '拟售总价(万元)'];
  const rows = [];
  const list = all ? D.projects : [D.projects[curProj]];
  list.forEach(p => (p.buildings || []).forEach(b => (b.units || []).forEach(u => {
    if (!all && !unitVisible(u)) return;
    const d = u.detail || {};
    rows.push([p.name, p.label, b.name, u.floor, u.no, u.status,
      u.area_seg || '', b.category || '', d.layout || '',
      d.area || '', d.inner_area || '', d.unit_price || '',
      (d.unit_price && d.area) ? (d.unit_price * d.area / 10000).toFixed(2) : '']);
  })));
  const csv = '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `国誉星城网签逐套_${all ? '全部' : D.projects[curProj].name + '_' + D.projects[curProj].buildings[curBldg].name}_${(D.updated_at || '').slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function bindEvents() {
  document.getElementById('btnGrid').onclick = () => { curView = 'grid'; document.getElementById('btnGrid').classList.add('active'); document.getElementById('btnTable').classList.remove('active'); renderUnitArea(); };
  document.getElementById('btnTable').onclick = () => { curView = 'table'; document.getElementById('btnTable').classList.add('active'); document.getElementById('btnGrid').classList.remove('active'); renderUnitArea(); };
  document.getElementById('btnExportCsv').onclick = () => exportCsv(false);
  document.getElementById('btnExportAll').onclick = () => exportCsv(true);
}

init();
