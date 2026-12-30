/* 国誉星城网签监测看板 —— 全部基于 data/data.js 的 window.WANGQIAN_DATA */
const D = window.WANGQIAN_DATA || { projects: [], history: [], totals: {} };
const COLORS = {
  '可售': '#33CC00', '网上联机备案': '#d2691e', '已签约': '#FF0000',
  '已预订': '#FFCC99', '不可售': '#CCCCCC', '已抵押': '#ffff00', '资格核验中': '#00FFFF', '未知': '#888'
};
const STATUS_ORDER = ['网上联机备案', '已签约', '已预订', '可售', '已抵押', '资格核验中', '不可售'];
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 }));
const fmtInt = n => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));

let curProj = 0, curBldg = 0, curView = 'grid';
let activeStatus = new Set(STATUS_ORDER);

function init() {
  document.getElementById('updatedAt').textContent = D.updated_at || '—';
  document.getElementById('footMeta').textContent =
    `最近批次 ${D.snap || '—'} · 共 ${(D.history || []).length} 次抓取记录 · 数据文件 data/latest.json`;
  renderKPI();
  renderProjTable();
  renderCharts();
  renderBatchSelect();
  renderProjTabs();
  renderUnitArea();
}

/* ---------- KPI ---------- */
function renderKPI() {
  const t = D.totals || {};
  const bc = t.by_category || {};
  const rUnits = t.residential_units != null ? t.residential_units : (bc['住宅'] ? bc['住宅'].units : 0);
  const rSigned = t.residential_signed != null ? t.residential_signed : (bc['住宅'] ? bc['住宅'].signed : 0);
  const rate = rUnits ? (rSigned / rUnits * 100).toFixed(1) : '0.0';
  const items = [
    { lab: '住宅已签约（逐套）', val: fmtInt(rSigned), unit: '套', foot: `住宅批准销售 ${fmtInt(rUnits)} 套`, cls: 'red' },
    { lab: '住宅去化率', val: rate, unit: '%', foot: '住宅已签约 / 住宅批准销售', cls: 'green' },
    { lab: '住宅成交加权均价', val: fmt(t.weighted_price), unit: '元/㎡', foot: '官方期房签约统计', cls: '' },
    { lab: '本次新增签约', val: '+' + fmtInt(t.new_signed_count), unit: '套', foot: `抓取时间 ${D.updated_at || ''}`, cls: 'orange' },
    { lab: '车位 / 库房已签约', val: fmtInt((bc['车位'] ? bc['车位'].signed : 0)), unit: '套',
      foot: `车位 ${fmtInt(bc['车位'] ? bc['车位'].units : 0)} 套 · 库房 ${fmtInt(bc['库房'] ? bc['库房'].units : 0)} 套`, cls: '' },
  ];
  document.getElementById('kpiGrid').innerHTML = items.map(i =>
    `<div class="kpi ${i.cls}"><div class="lab">${i.lab}</div><div class="val">${i.val}<span class="unit">${i.unit}</span></div><div class="foot">${i.foot}</div></div>`
  ).join('');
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

/* ---------- SVG 图表 ---------- */
function svgWrap(w, h, inner) {
  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}
function niceMax(v) {
  if (!v || v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
function shortTime(ts) { return (ts || '').slice(5, 16); }

function lineChart(el, data, getY, color, unit) {
  const w = 620, h = 220, pad = { l: 62, r: 16, t: 18, b: 38 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  if (data.length === 0) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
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
    // 渐变面积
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

function barChart(el, data, getY, color, unit) {
  const w = 620, h = 220, pad = { l: 48, r: 16, t: 18, b: 38 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  if (data.length === 0) { el.innerHTML = '<div class="empty">暂无数据</div>'; return; }
  const vals = data.map(getY);
  const ymax = niceMax(Math.max(...vals, 1) * 1.2);
  let g = '';
  for (let k = 0; k <= 4; k++) {
    const y = pad.t + ih * k / 4;
    g += `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#2a3446" stroke-width="1"/>
          <text x="${pad.l - 8}" y="${y + 4}" fill="#64748b" font-size="10" text-anchor="end">${Math.round(ymax - ymax * k / 4)}</text>`;
  }
  const slot = iw / data.length, bw = Math.min(42, slot * 0.55);
  data.forEach((d, i) => {
    const v = getY(d), x = pad.l + slot * i + (slot - bw) / 2;
    const bh = v / ymax * ih, y = pad.t + ih - bh;
    g += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(bh, 1)}" rx="3" fill="${color}" opacity="0.85">
            <title>${shortTime(d.ts)}: +${v}${unit || ''}</title></rect>`;
    g += `<text x="${x + bw / 2}" y="${y - 6}" fill="#e8edf5" font-size="10" font-weight="600" text-anchor="middle">+${v}</text>`;
    if (data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1)
      g += `<text x="${x + bw / 2}" y="${h - 12}" fill="#64748b" font-size="9.5" text-anchor="middle">${shortTime(d.ts)}</text>`;
  });
  el.innerHTML = svgWrap(w, h, g);
}

function renderCharts() {
  const H = D.history || [];
  lineChart(document.getElementById('priceChart'), H, d => d.weighted_price, '#6c8cff', ' 元/㎡');
  barChart(document.getElementById('addChart'), H.slice(-16), d => d.new_signed_count, '#ef5350', ' 套');
  lineChart(document.getElementById('cumChart'), H, d => (d.residential_signed != null ? d.residential_signed : d.total_signed), '#38d9c0', ' 套');
  const notice = document.getElementById('trendNotice');
  if (H.length <= 1) {
    notice.textContent = '提示：首次抓取已建立基线，趋势图将在每天 11:00 / 17:00 自动更新后逐步显示新增签约与均价变化曲线。';
  } else {
    const first = H[0], last = H[H.length - 1];
    const dp = (last.weighted_price - first.weighted_price).toFixed(2);
    notice.textContent = `自 ${first.ts} 起累计 ${H.length} 次抓取：新增签约合计 ${fmtInt(last.total_signed - first.total_signed)} 套，` +
      `成交均价变化 ${Number(dp) >= 0 ? '+' : ''}${dp} 元/㎡（当前 ${fmt(last.weighted_price)} 元/㎡）。`;
  }
}

/* ---------- 新增签约明细 ---------- */
function renderBatchSelect() {
  const H = D.history || [];
  const sel = document.getElementById('batchSelect');
  sel.innerHTML = H.slice().reverse().map((h, idx) => {
    const realIdx = H.length - 1 - idx;
    return `<option value="${realIdx}">${h.ts} · 新增 ${h.new_signed_count} 套</option>`;
  }).join('');
  sel.onchange = () => renderNewList(Number(sel.value));
  renderNewList(H.length - 1);
}
function renderNewList(idx) {
  const h = (D.history || [])[idx];
  const box = document.getElementById('newListBody');
  if (!h) { box.innerHTML = '<div class="empty">暂无记录</div>'; return; }
  const list = h.new_units || [];
  if (idx === 0) {
    box.innerHTML = '<div class="empty">该批次为首次抓取基线，无对比数据。</div>';
  } else if (!list.length) {
    box.innerHTML = '<div class="empty">与上一次抓取相比，本批次无新增签约房源。</div>';
  } else {
    box.innerHTML = `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">共 <b style="color:var(--up)">${list.length}</b> 套由「未签约」转为「网上联机备案/已签约」：</div>
      <div class="newlist">${list.map(x => `<div class="newitem">${x}</div>`).join('')}</div>`;
  }
}

/* ---------- 逐套楼盘表 ---------- */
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
function unitVisible(u) { return activeStatus.has(u.status); }

function renderUnitArea() {
  const p = D.projects[curProj], b = p.buildings[curBldg];
  renderStatusFilter();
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
    content.innerHTML = '<div class="empty">该楼栋暂无可解析的逐套房号（可能为车库/库房等特殊楼盘表结构）</div>';
    return;
  }
  if (curView === 'grid') {
    // 按自然楼层分组，从高到低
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
        return `<div class="room ${vis ? '' : 'dim'}" style="background:${COLORS[u.status] || '#888'}" onclick="showRoom('${u.no}','${k}')" title="${u.status}">${u.no}${price}</div>`;
      }).join('');
      html += `<div class="floor-row"><div class="floor-label"><b>${k}</b> 层</div>${rooms}</div>`;
    });
    html += '</div><div class="legend">' + STATUS_ORDER.map(s =>
      `<span><i style="background:${COLORS[s]}"></i>${s}</span>`).join('') + '</div>';
    html += '<div class="hint" style="margin-top:8px">色块右下角 "xxk" 为按建筑面积拟售单价（千元/㎡）；灰色半透明表示被状态筛选隐藏。</div>';
    content.innerHTML = html;
  } else {
    const list = b.units.filter(unitVisible).slice().sort((a, z) => (parseInt(z.floor) || 0) - (parseInt(a.floor) || 0) || a.no.localeCompare(z.no));
    let rows = list.map(u => {
      const d = u.detail || {};
      return `<tr onclick="showRoom('${u.no}','${u.floor}')" style="cursor:pointer">
        <td class="num">${u.floor}</td><td class="name">${u.no}</td>
        <td><span class="status-badge" style="background:${COLORS[u.status] || '#888'}">${u.status}</span></td>
        <td class="num">${d.layout || '—'}</td>
        <td class="num">${d.area ? fmt(d.area) : '—'}</td>
        <td class="num">${d.inner_area ? fmt(d.inner_area) : '—'}</td>
        <td class="num">${d.unit_price ? fmt(d.unit_price) : '—'}</td>
      </tr>`;
    }).join('');
    content.innerHTML = `<div class="table-scroll"><table class="tbl"><thead><tr>
      <th>楼层</th><th>房号</th><th>销售状态</th><th>户型</th><th>建筑面积(㎡)</th><th>套内面积(㎡)</th><th>拟售单价(元/㎡)</th>
      </tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">当前筛选无房源</td></tr>'}</tbody></table></div>`;
  }
}
function showRoom(no, floor) {
  const b = D.projects[curProj].buildings[curBldg];
  const u = b.units.find(x => x.no === no && (x.floor || '其他') === floor);
  if (!u) return;
  const d = u.detail || {};
  const cells = [
    ['销售状态', u.status], ['自然楼层', u.floor + ' 层'],
    ['户型', d.layout || '—'], ['规划设计用途', d.usage || '—'],
    ['建筑面积', d.area ? fmt(d.area) + ' ㎡' : '—'], ['套内面积', d.inner_area ? fmt(d.inner_area) + ' ㎡' : '—'],
    ['按建面拟售单价', d.unit_price ? fmt(d.unit_price) + ' 元/㎡' : '—'],
    ['按建面拟售总价', (d.unit_price && d.area) ? fmt(d.unit_price * d.area) + ' 万元' : '—'],
  ];
  document.getElementById('modalBody').innerHTML = `
    <h3>${u.no}</h3><div class="msub">${D.projects[curProj].name} · ${b.name}</div>
    <div style="margin-bottom:14px"><span class="status-badge" style="background:${COLORS[u.status] || '#888'}">${u.status}</span></div>
    <div class="mgrid">${cells.map(c => `<div class="mcell"><div class="k">${c[0]}</div><div class="v">${c[1]}</div></div>`).join('')}</div>`;
  document.getElementById('modal').classList.add('show');
}
function closeModal() { document.getElementById('modal').classList.remove('show'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

document.getElementById('btnGrid').onclick = () => { curView = 'grid'; document.getElementById('btnGrid').classList.add('active'); document.getElementById('btnTable').classList.remove('active'); renderUnitArea(); };
document.getElementById('btnTable').onclick = () => { curView = 'table'; document.getElementById('btnTable').classList.add('active'); document.getElementById('btnGrid').classList.remove('active'); renderUnitArea(); };

init();
