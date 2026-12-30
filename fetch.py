# -*- coding: utf-8 -*-
"""
北京市住建委 · 国誉星城（星洵家园 / 誉淙家园）网签数据抓取脚本
- 抓取 4 个预售证下全部楼栋的逐套销售状态
- 缓存逐套户型/面积/拟售单价（仅首次或补齐缺失，静态信息不变）
- 保存完整最新数据 latest.json、历史汇总 history.json、逐套快照 snapshots/
- 计算与上一次快照相比的新增签约明细并写入 latest.json

运行: python fetch.py
"""
import os, re, json, time, urllib.request, urllib.error, urllib.parse
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor, as_completed
from html.parser import HTMLParser
import segments


# ---------- 轻量 HTML DOM 解析（仅用 Python 标准库，免第三方依赖） ----------
class Node:
    __slots__ = ('tag', 'attrs', 'parent', 'children')

    def __init__(self, tag, attrs=None, parent=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.parent = parent
        self.children = []

    def text_content(self):
        out = []
        for c in self.children:
            out.append(c if isinstance(c, str) else c.text_content())
        return ''.join(out)

    def get(self, key, default=None):
        return self.attrs.get(key, default)

    def getparent(self):
        return self.parent

    def iters(self):
        yield self
        for c in self.children:
            if isinstance(c, Node):
                yield from c.iters()

    def find_all(self, tag, pred=None):
        return [n for n in self.iters() if n.tag == tag and (pred is None or pred(n))]

    def child_tags(self, tag):
        return [c for c in self.children if isinstance(c, Node) and c.tag == tag]


class _TreeBuilder(HTMLParser):
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
            'link', 'meta', 'param', 'source', 'track', 'wbr'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node('#document')
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.children.append(n)
        if tag not in self.VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        p = self.cur
        while p is not None and p.tag != tag:
            p = p.parent
        if p is not None and p.parent is not None:
            self.cur = p.parent

    def handle_data(self, data):
        self.cur.children.append(data)


class html:
    @staticmethod
    def fromstring(s):
        b = _TreeBuilder()
        b.feed(s)
        b.close()
        return b.root


BASE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE, 'data')
SNAP_DIR = os.path.join(DATA_DIR, 'snapshots')
os.makedirs(SNAP_DIR, exist_ok=True)

HOST = 'http://bjjs.zjw.beijing.gov.cn'
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'}

# 状态颜色 -> (中文名称, 单字符代码, 是否计入"已签约/网签")
COLOR_MAP = {
    '#CCCCCC': ('不可售', 'N', False),
    '#33CC00': ('可售', 'A', False),
    '#FFCC99': ('已预订', 'R', False),
    '#FF0000': ('已签约', 'S', True),
    '#FFFF00': ('已抵押', 'M', False),
    '#D2691E': ('网上联机备案', 'S', True),   # 官方"已签约"即此状态
    '#00FFFF': ('资格核验中', 'Q', False),
}
CODE_INFO = {v[1]: (v[0], v[2]) for v in COLOR_MAP.values()}

PROJECTS = [
    {'id': '8106368', 'name': '星洵家园', 'label': '西区 1-3、5-8 号楼', 'zone': '西区'},
    {'id': '8158008', 'name': '星洵家园', 'label': '西区 4# 及地下车库', 'zone': '西区'},
    {'id': '8161845', 'name': '誉淙家园', 'label': '东区 2-8 号楼', 'zone': '东区'},
    {'id': '8243353', 'name': '誉淙家园', 'label': '东区 1 号楼', 'zone': '东区'},
]


def fetch(url, retries=3):
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode('utf-8', errors='replace')
        except Exception as e:
            if i == retries - 1:
                raise
            time.sleep(1.2 * (i + 1))


def txt(el):
    return re.sub(r'\s+', ' ', el.text_content()).strip() if el is not None else ''


def parse_project(pid):
    """解析项目页：基本信息、楼盘表行、期房签约统计、抵押信息"""
    s = fetch(f'{HOST}/eportal/ui?pageId=320794&projectID={pid}&systemID=2&srcId=1')
    doc = html.fromstring(s)
    full = txt(doc)

    def field(label):
        m = re.search(label + r'\s*(\S+)', full)
        return m.group(1) if m else ''

    info = {
        'name': field('项目名称'),
        'location': (re.search(r'坐落位置\s*(.*?)\s*开发企业', full).group(1)
                     if re.search(r'坐落位置\s*(.*?)\s*开发企业', full) else ''),
        'company': field('开发企业'),
        'permit': (re.search(r'预售许可证编号\s*(京房售证字\([^)]*\)\d+号)', full).group(1)
                   if re.search(r'预售许可证编号\s*(京房售证字\([^)]*\)\d+号)', full) else ''),
        'issue_date': field('发证日期'),
        'approved_area': field('准许销售面积'),
    }

    # 楼盘表行：从含 pageId=320833 的链接往上找 tr
    buildings = {}
    for a in doc.find_all('a', lambda n: 'pageId=320833' in (n.get('href') or '')):
        href = a.get('href', '')
        mb = re.search(r'buildingId=(\d+)', href)
        if not mb:
            continue
        bid = mb.group(1)
        tr = a.getparent()
        while tr is not None and tr.tag != 'tr':
            tr = tr.getparent()
        if tr is None:
            continue
        tds = [txt(t) for t in tr.child_tags('td')]
        if len(tds) >= 5:
            buildings[bid] = {
                'id': bid, 'name': tds[0], 'approved_count': tds[1],
                'approved_area': tds[2], 'sale_status': tds[3], 'listed_price': tds[4],
            }

    # 若项目页有"查看更多"楼栋列表，用完整列表补全
    m_more = re.search(r'共有\s*(\d+)\s*个楼栋信息', full)
    total_declared = int(m_more.group(1)) if m_more else len(buildings)
    if total_declared > len(buildings):
        ms = fetch(f'{HOST}/eportal/ui?pageId=411612&systemId=2&srcId=1&id={pid}&rowcount={total_declared}')
        sdoc = html.fromstring(ms)
        for a in sdoc.find_all('a', lambda n: bool(n.find_all('img'))):
            mb = re.search(r'buildingId=(\d+)', a.get('href', ''))
            if not mb:
                continue
            bid = mb.group(1)
            tr = a.getparent()
            while tr is not None and tr.tag != 'tr':
                tr = tr.getparent()
            if tr is None:
                continue
            tds = [txt(t) for t in tr.child_tags('td')]
            if len(tds) >= 5 and bid not in buildings:
                buildings[bid] = {
                    'id': bid, 'name': tds[0], 'approved_count': tds[1],
                    'approved_area': tds[2], 'sale_status': tds[3], 'listed_price': tds[4],
                }

    # 期房签约统计
    stats = []
    for tr in doc.find_all('tr'):
        tds = [txt(t) for t in tr.child_tags('td')]
        if len(tds) == 4 and re.fullmatch(r'[\d.]+', tds[1]) and re.fullmatch(r'[\d.]+', tds[2]) and re.fullmatch(r'[\d.]+', tds[3]):
            if tds[0] in ('住宅', '车位', '商业', '办公', '库房', '地下仓储', '其他') or '住宅' in tds[0] or '车位' in tds[0]:
                stats.append({'usage': tds[0], 'signed_count': int(float(tds[1])),
                              'signed_area': float(tds[2]), 'avg_price': float(tds[3])})

    # 抵押信息
    mortgages = []
    full_doc = doc.text_content()
    if '土地使用权抵押' in full_doc:
        m = re.search(r'土地使用权抵押\s*([^\s·]+)', full_doc)
        if m:
            mortgages.append({'type': '土地使用权抵押', 'holder': m.group(1)})

    return info, list(buildings.values()), stats, mortgages


def parse_building(pid, building):
    """解析楼盘表页：逐层逐套状态"""
    bid = building['id']
    url = f'{HOST}/eportal/ui?pageId=320833&systemId=2&categoryId=1&salePermitId={pid}&buildingId={bid}'
    s = fetch(url)
    doc = html.fromstring(s)
    full = txt(doc)

    # 楼栋概要
    summary = {}
    m = re.search(r'建筑面积:([\d.]+)m2\s*地上:(\d+)层\s*地下:(\d+)层\s*合同竣工日期:([\d-]+)', full)
    if m:
        summary = {'building_area': float(m.group(1)), 'floors_above': int(m.group(2)),
                   'floors_below': int(m.group(3)), 'completion_date': m.group(4)}
    mp = re.search(r'拟售参考均价\(由开发企业提供\):住宅：([\d.]+)元/平', full)
    if mp:
        summary['ref_price'] = float(mp.group(1))

    units = []
    # 楼层表：tr 中前两列为自然楼层/销售楼层，第三列为房号 div
    for tr in doc.find_all('tr'):
        tds = tr.child_tags('td')
        if len(tds) < 3:
            continue
        f_natural = txt(tds[0])
        f_sale = txt(tds[1])
        if not (re.fullmatch(r'-?\d+', f_natural) or f_natural in ('夹层', '附属机房层', '')):
            continue
        divs = tds[2].find_all('div', lambda n: 'background:' in (n.get('style') or '') and bool(n.find_all('a')))
        for d in divs:
            a = d.find_all('a')[0]
            house_no = txt(a)
            if not house_no:
                continue
            mc = re.search(r'background:\s*(#[0-9A-Fa-f]{6})', d.get('style', ''))
            color = mc.group(1).upper() if mc else ''
            status, code, is_signed = COLOR_MAP.get(color, ('未知', '?', False))
            mh = re.search(r'houseId=(\d+)', a.get('href', ''))
            units.append({
                'house_id': mh.group(1) if mh else '',
                'no': house_no,
                'floor': f_natural,
                'sale_floor': f_sale,
                'status': status,
                'code': code,
                'signed': is_signed,
            })

    # 去重（页面结构可能导致重复）
    seen, uniq = set(), []
    for u in units:
        key = (u['no'], u['floor'])
        if key not in seen:
            seen.add(key)
            uniq.append(u)

    counts = {}
    for u in uniq:
        counts[u['status']] = counts.get(u['status'], 0) + 1
    b = dict(building)
    # 楼栋类别：车位 / 库房 / 住宅
    if '车库' in b['name'] or '车位' in b['name']:
        b['category'] = '车位'
    elif pid == '8158008' and b['name'] != '1-4#住宅楼':
        b['category'] = '库房'   # 该证地下戊类库房（挂在住宅楼名下）
    else:
        b['category'] = '住宅'
    b['summary'] = summary
    b['units'] = uniq
    b['unit_count'] = len(uniq)
    b['status_counts'] = counts
    b['signed_count'] = sum(1 for u in uniq if u['signed'])
    return b


def fetch_detail(item):
    """抓取单套详情：户型、建筑面积、套内面积、拟售单价"""
    hid, pid, no = item
    url = (f'{HOST}/eportal/ui?pageId=373432&houseId={hid}&houseNo={urllib.parse.quote(no)}'
           f'&categoryId=1&salePermitId={pid}&systemId=2')
    try:
        s = fetch(url, retries=2)
        doc = html.fromstring(s)
        full = txt(doc)
        d = {}
        m = re.search(r'户\s*型\s*(\S+)', full)
        if m: d['layout'] = m.group(1)
        m = re.search(r'建筑面积(?:\(m2\))?\s*([\d.]+)\s*平方米', full)
        if m: d['area'] = float(m.group(1))
        m = re.search(r'套内面积(?:\(m2\))?\s*([\d.]+)\s*平方米', full)
        if m: d['inner_area'] = float(m.group(1))
        m = re.search(r'按建筑面积拟售单价\s*([\d.]+)\s*元/平方米', full)
        if m: d['unit_price'] = float(m.group(1))
        m = re.search(r'规划设计用途\s*(\S+)|用\s*途\s*(\S+)', full)
        if m: d['usage'] = m.group(1) or m.group(2)
        return hid, d
    except Exception:
        return hid, {}


def load_json(path, default):
    if os.path.exists(path):
        try:
            with open(path, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            return default
    return default


def save_json(path, obj):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))


def main():
    now = datetime.now(timezone(timedelta(hours=8)))  # 固定北京时间，兼容 GitHub Actions(UTC) 环境
    ts = now.strftime('%Y-%m-%d %H:%M:%S')
    snap_name = now.strftime('%Y%m%d_%H%M')
    print(f'[{ts}] 开始抓取...', flush=True)

    details_cache = load_json(os.path.join(DATA_DIR, 'details_cache.json'), {})
    no_map = load_json(os.path.join(DATA_DIR, 'house_no_map.json'), {})  # "pid|楼栋|房号" -> house_id
    history = load_json(os.path.join(DATA_DIR, 'history.json'), [])
    prev_snap = load_json(os.path.join(DATA_DIR, 'prev_snapshot.json'), {'units': {}})
    prev_units = prev_snap.get('units', {})

    projects_out = []
    current_units = {}   # key -> (code, desc, status, category)
    detail_tasks = []

    for p in PROJECTS:
        print(f'  项目 {p["id"]} {p["name"]} {p["label"]} ...', flush=True)
        info, blist, stats, mortgages = parse_project(p['id'])
        b_out = []
        for b0 in blist:
            b = parse_building(p['id'], b0)
            b_out.append(b)
            for u in b['units']:
                key = u['house_id'] or f"{b['id']}|{u['no']}"
                desc = f"{p['name']}·{b['name']}·{u['no']}"
                current_units[key] = (u['code'], desc, u['status'], b['category'])
                map_key = f"{p['id']}|{b['name']}|{u['no']}"
                if u['house_id']:
                    no_map[map_key] = u['house_id']
                    if u['house_id'] not in details_cache:
                        detail_tasks.append((u['house_id'], p['id'], u['no']))
            print(f'    楼栋 {b["name"]}: {b["unit_count"]} 套 / 已签约 {b["signed_count"]}', flush=True)

        # 项目汇总
        tot_units = sum(b['unit_count'] for b in b_out)
        tot_signed = sum(b['signed_count'] for b in b_out)
        status_all = {}
        for b in b_out:
            for k, v in b['status_counts'].items():
                status_all[k] = status_all.get(k, 0) + v
        projects_out.append({
            'id': p['id'], 'name': p['name'], 'label': p['label'], 'zone': p['zone'],
            'info': info, 'stats': stats, 'mortgages': mortgages,
            'buildings': b_out,
            'summary': {'building_count': len(b_out), 'total_units': tot_units,
                        'total_signed': tot_signed, 'status_counts': status_all},
        })

    # 补齐缺失的单套详情（并发）
    if detail_tasks:
        print(f'  补齐 {len(detail_tasks)} 套房源详情...', flush=True)
        done = 0
        with ThreadPoolExecutor(max_workers=10) as ex:
            futs = [ex.submit(fetch_detail, t) for t in detail_tasks]
            for f in as_completed(futs):
                hid, d = f.result()
                if d:
                    details_cache[hid] = d
                done += 1
                if done % 200 == 0:
                    print(f'    已完成 {done}/{len(detail_tasks)}', flush=True)
        save_json(os.path.join(DATA_DIR, 'details_cache.json'), details_cache)
    save_json(os.path.join(DATA_DIR, 'house_no_map.json'), no_map)

    # 关联详情到逐套（已签约房源虽无 houseId，但可通过房号映射复用历史缓存）
    for p in projects_out:
        for b in p['buildings']:
            for u in b['units']:
                hid = u['house_id'] or no_map.get(f"{p['id']}|{b['name']}|{u['no']}")
                if hid in details_cache:
                    u['detail'] = details_cache[hid]
                    u['detail_house_id'] = hid

    # 为每个住宅房源归属面积段（81/97/112/126），车位/库房标注其业态
    desc_seg = segments.assign_segments(projects_out)

    # 与上次快照对比：新增签约明细（首次抓取仅建立基线，不计新增）
    new_signed = []
    if prev_units:
        for key, (code, desc, status, category) in current_units.items():
            prev = prev_units.get(key)
            prev_code = prev[0] if isinstance(prev, list) else (prev if isinstance(prev, str) else None)
            if code == 'S' and prev_code != 'S':
                pid_s, bname_s, uno_s = desc.split('·', 2)
                area = price = layout = None
                for p in projects_out:
                    if p['name'] != pid_s:
                        continue
                    for b in p['buildings']:
                        if b['name'] != bname_s:
                            continue
                        for u in b['units']:
                            if u['no'] == uno_s and u.get('detail'):
                                d = u['detail']
                                area = d.get('area')
                                price = d.get('unit_price')
                                layout = d.get('layout')
                                break
                new_signed.append({'key': key, 'desc': desc, 'status': status, 'category': category,
                                   'project': pid_s, 'building': bname_s, 'no': uno_s,
                                   'area': area, 'listed_price': price, 'layout': layout,
                                   'area_seg': desc_seg.get(desc)})

    # 分业态新增统计
    new_by_category = {}
    for n in new_signed:
        c = new_by_category.setdefault(n['category'], {'count': 0, 'units': []})
        c['count'] += 1
        c['units'].append(n['desc'])
    new_counts = {cat: new_by_category.get(cat, {}).get('count', 0) for cat in ('住宅', '车位', '库房')}

    # 写入紧凑快照
    compact = {k: v[0] for k, v in current_units.items()}
    save_json(os.path.join(SNAP_DIR, f'{snap_name}.json'), {'ts': ts, 'units': compact})
    save_json(os.path.join(DATA_DIR, 'prev_snapshot.json'), {'ts': ts, 'units': compact})

    # 汇总时间序列
    all_signed = sum(p['summary']['total_signed'] for p in projects_out)
    all_units = sum(p['summary']['total_units'] for p in projects_out)
    # 加权成交均价（按官方期房签约统计）
    num, den = 0.0, 0.0
    for p in projects_out:
        for st in p['stats']:
            if st['usage'] == '住宅':
                num += st['signed_area'] * st['avg_price']
                den += st['signed_area']
    weighted_price = round(num / den, 2) if den else 0

    # 分业态统计
    by_cat = {}
    for p in projects_out:
        for b in p['buildings']:
            c = by_cat.setdefault(b['category'], {'units': 0, 'signed': 0})
            c['units'] += b['unit_count']
            c['signed'] += b['signed_count']

    # 面积段汇总（住宅）：批准/已签约套数、拟售均价
    seg_stats = {}
    for p in projects_out:
        for b in p['buildings']:
            if b.get('category') != '住宅':
                continue
            for u in b['units']:
                sg = u.get('area_seg')
                if not isinstance(sg, int):
                    continue
                s = seg_stats.setdefault(sg, {'seg': sg, 'units': 0, 'signed': 0,
                                              'listed_sum': 0.0, 'listed_n': 0})
                s['units'] += 1
                if u['signed']:
                    s['signed'] += 1
                lp = (u.get('detail') or {}).get('unit_price')
                if lp:
                    s['listed_sum'] += lp
                    s['listed_n'] += 1
    for s in seg_stats.values():
        s['listed_avg'] = round(s['listed_sum'] / s['listed_n'], 2) if s['listed_n'] else None
        del s['listed_sum'], s['listed_n']

    # 由官方累计「签约面积 × 成交均价」反推本批次新增成交金额与均价，并尽量归属面积段
    seg_listed_avg = {sg: s['listed_avg'] for sg, s in seg_stats.items() if s.get('listed_avg')}
    price_delta = segments.infer_price_delta(
        {'projects': {p['id']: {'name': p['name'], 'label': p['label'], 'stats': p['stats']}
                      for p in projects_out}, 'new_units': [n['desc'] for n in new_signed]},
        history[-1] if history else None, desc_seg, segments.build_desc_info(projects_out), seg_listed_avg)

    seg_new = {}
    for d in price_delta:
        if d['category'] == '住宅' and d.get('seg_attributed'):
            seg_new[str(d['seg'])] = seg_new.get(str(d['seg']), 0) + d['delta_count']

    hist_item = {
        'ts': ts, 'snap': snap_name,
        'total_signed': all_signed, 'total_units': all_units,
        'residential_signed': by_cat.get('住宅', {}).get('signed', 0),
        'residential_units': by_cat.get('住宅', {}).get('units', 0),
        'weighted_price': weighted_price,
        'new_signed_count': len(new_signed),
        'new_by_category': new_by_category,
        'new_counts': new_counts,
        'new_units': [n['desc'] for n in new_signed],
        'price_delta': price_delta,
        'new_by_seg': seg_new,
        'seg_stats': seg_stats,
        'projects': {p['id']: {
            'name': p['name'], 'label': p['label'],
            'signed': p['summary']['total_signed'],
            'units': p['summary']['total_units'],
            'stats': p['stats'],
        } for p in projects_out},
    }
    history.append(hist_item)
    save_json(os.path.join(DATA_DIR, 'history.json'), history)

    latest = {
        'updated_at': ts, 'snap': snap_name,
        'projects': projects_out,
        'totals': {'total_signed': all_signed, 'total_units': all_units,
                   'residential_signed': by_cat.get('住宅', {}).get('signed', 0),
                   'residential_units': by_cat.get('住宅', {}).get('units', 0),
                   'by_category': by_cat,
                   'weighted_price': weighted_price, 'new_signed_count': len(new_signed),
                   'new_counts': new_counts, 'new_by_category': new_by_category},
        'new_signed': new_signed,
        'price_delta': price_delta,
        'seg_stats': seg_stats,
        'history': history,
    }
    save_json(os.path.join(DATA_DIR, 'latest.json'), latest)
    # 同时输出 JS 数据文件，方便本地直接双击打开网站（无 CORS 限制）
    with open(os.path.join(DATA_DIR, 'data.js'), 'w', encoding='utf-8') as f:
        f.write('window.WANGQIAN_DATA = ')
        json.dump(latest, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';')

    print(f'[{ts}] 完成：共 {len(projects_out)} 证 / {all_units} 套 / 已签约 {all_signed} 套 '
          f'/ 新增 住宅{new_counts["住宅"]} 车位{new_counts["车位"]} 库房{new_counts["库房"]} '
          f'/ 加权均价 {weighted_price}', flush=True)
    for d in price_delta:
        print(f'   反推 {d["project"]} {d["usage"]}: +{d["delta_count"]}套/{d["delta_area"]}㎡ '
              f'金额≈{d["delta_amount"]:,.0f}元 均价≈{d["delta_avg_price"]:,.2f}元/㎡ (±{d["error"]})', flush=True)
    if new_signed:
        for n in new_signed[:20]:
            print('   +', n['category'], n['desc'])


if __name__ == '__main__':
    main()
