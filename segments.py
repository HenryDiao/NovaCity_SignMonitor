# -*- coding: utf-8 -*-
"""面积段归属与新增成交价反推（纯函数，供 fetch.py 与历史回填共用）

住宅面积段固定为 81 / 97 / 112 / 126 四档；车位与库房不参与住宅面积段分析。
归属优先级：房源自身详情面积 → 同楼栋+单元+户位多数面积段 → 同楼栋多数面积段 → 未知。
价格反推原则：官方仅公示「预售证 × 用途」的累计签约面积与累计成交均价，
因此只有当同一批次、同一预售证、同一用途的新增住宅全部属于单一面积段时，
才把反推均价归属到该面积段；混合面积段一律不强行拆分。
"""
import re
from collections import Counter, defaultdict

SEGS = [81, 97, 112, 126]

# 面积段容差区间（㎡）——按官网实际户型面积分布设定
SEG_RANGE = {
    81: (76, 88),
    97: (92, 102),
    112: (108, 117),
    126: (123, 130),
}


def area_to_seg(area):
    if area is None:
        return None
    a = float(area)
    for seg, (lo, hi) in SEG_RANGE.items():
        if lo <= a <= hi:
            return seg
    return min(SEGS, key=lambda s: abs(a - s)) if abs(a - min(SEGS, key=lambda s: abs(a - s))) <= 6 else None


def parse_room(no):
    """拆出 (单元, 户位尾号)，如 '一单元-1502' -> ('一单元','02')"""
    m = re.match(r'^(.+单元)-(\d+)$', no or '')
    if not m:
        return None, None
    return m.group(1), m.group(2)[-2:]


def build_seg_maps(projects):
    """从全部房源的详情面积构建两级推断表"""
    unit_votes = defaultdict(Counter)
    bldg_votes = defaultdict(Counter)
    for p in projects:
        pid = p['id']
        for b in p['buildings']:
            if b.get('category') != '住宅':
                continue
            for u in b['units']:
                d = u.get('detail') or {}
                seg = area_to_seg(d.get('area'))
                if seg is None:
                    continue
                bldg_votes[(pid, b['name'])][seg] += 1
                cell, tail = parse_room(u['no'])
                if cell and tail:
                    unit_votes[(pid, b['name'], cell, tail)][seg] += 1
    return unit_votes, bldg_votes


def assign_segments(projects, unit_votes=None, bldg_votes=None):
    """为逐套房源标注 area_seg 与 seg_source，返回 房号描述 -> 面积段 的查找表"""
    if unit_votes is None or bldg_votes is None:
        unit_votes, bldg_votes = build_seg_maps(projects)
    desc_seg = {}
    for p in projects:
        pid = p['id']
        for b in p['buildings']:
            cat = b.get('category')
            if cat != '住宅':
                for u in b['units']:
                    desc_seg[f"{p['name']}·{b['name']}·{u['no']}"] = cat or '非住宅'
                continue
            for u in b['units']:
                d = u.get('detail') or {}
                seg = area_to_seg(d.get('area'))
                src = 'detail' if seg else ''
                if not seg:
                    cell, tail = parse_room(u['no'])
                    votes = unit_votes.get((pid, b['name'], cell, tail)) if (cell and tail) else None
                    if votes:
                        seg, src = votes.most_common(1)[0][0], 'unit'
                if not seg:
                    votes = bldg_votes.get((pid, b['name']))
                    if votes:
                        seg, src = votes.most_common(1)[0][0], 'building'
                u['area_seg'] = seg
                u['seg_source'] = src or 'unknown'
                desc_seg[f"{p['name']}·{b['name']}·{u['no']}"] = seg
    return desc_seg


def segments_of_units(unit_descs, desc_seg, project_name=None):
    """给定新增房号描述列表，返回 {面积段: 套数} 与单一面积段（仅住宅）"""
    counts = Counter()
    for desc in unit_descs:
        pname, _, _ = desc.split('·', 2)
        if project_name and pname != project_name:
            continue
        seg = desc_seg.get(desc)
        if isinstance(seg, int):
            counts[seg] += 1
    unique = list(counts.keys())[0] if len(counts) == 1 else None
    return dict(counts), unique


def build_desc_info(projects):
    """房号描述 -> {area, listed_price, area_seg, layout}，用于反推时对比拟售价"""
    out = {}
    for p in projects:
        for b in p['buildings']:
            for u in b['units']:
                d = u.get('detail') or {}
                out[f"{p['name']}·{b['name']}·{u['no']}"] = {
                    'area': d.get('area'), 'listed_price': d.get('unit_price'),
                    'area_seg': u.get('area_seg'), 'layout': d.get('layout'),
                }
    return out


def infer_price_delta(hist_item, prev_hist_item, desc_seg, desc_info=None, seg_listed_avg=None):
    """从两次历史记录的官方 stats 反推新增金额/均价，并尽量归属面积段"""
    out = []
    prev_stats_map = {}
    if prev_hist_item:
        for pid, pdata in (prev_hist_item.get('projects') or {}).items():
            prev_stats_map[pid] = {s['usage']: s for s in (pdata.get('stats') or [])}
    for pid, pdata in (hist_item.get('projects') or {}).items():
        old_map = prev_stats_map.get(pid, {})
        pname = pdata['name']
        for st in pdata.get('stats') or []:
            old = old_map.get(st['usage'])
            if not old:
                continue
            dcnt = st['signed_count'] - old['signed_count']
            darea = round(st['signed_area'] - old['signed_area'], 2)
            if dcnt <= 0 or darea <= 0:
                continue
            damt = st['signed_area'] * st['avg_price'] - old['signed_area'] * old['avg_price']
            davg = damt / darea
            err = ((st['signed_area'] + old['signed_area']) * 0.005
                   + (st['avg_price'] + old['avg_price']) * 0.005) / darea
            cat = '车位' if '车位' in st['usage'] else ('住宅' if '住宅' in st['usage'] else '库房')
            matched = [x for x in (hist_item.get('new_units') or [])
                       if x.startswith(pname + '·')
                       and (('车库' in x) == (cat == '车位'))
                       and (cat != '住宅' or isinstance(desc_seg.get(x), int))]
            seg_counts, unique_seg = segments_of_units(matched, desc_seg, pname)
            # 仅当全部新增套数都识别出面积段、且唯一时才归属
            seg_attributed = (cat == '住宅' and unique_seg is not None
                              and sum(seg_counts.values()) == dcnt)
            # 对应房源的拟售均价与折扣率（按已知建筑面积加权）
            listed_num = listed_den = 0.0
            if desc_info:
                for desc in matched:
                    info = desc_info.get(desc) or {}
                    lp, ar = info.get('listed_price'), info.get('area')
                    if lp and ar:
                        listed_num += lp * ar
                        listed_den += ar
            listed_avg = round(listed_num / listed_den, 2) if listed_den else None
            ref_price = (seg_listed_avg or {}).get(unique_seg) if seg_attributed else None
            base_price = listed_avg or ref_price
            discount = round((davg / base_price - 1) * 100, 2) if base_price else None
            out.append({
                'pid': pid, 'project': pname, 'label': pdata.get('label', ''),
                'listed_avg': listed_avg, 'listed_ref': ref_price if not listed_avg else None,
                'discount_pct': discount,
                'usage': st['usage'], 'category': cat,
                'delta_count': dcnt, 'delta_area': darea,
                'delta_amount': round(damt, 2), 'delta_avg_price': round(davg, 2),
                'error': round(err, 2),
                'cum_avg_price': st['avg_price'], 'prev_avg_price': old['avg_price'],
                'units': matched,
                'single_unit': (dcnt == 1 and len(matched) == 1),
                'seg': unique_seg if seg_attributed else None,
                'seg_attributed': seg_attributed,
                'seg_counts': seg_counts,
            })
    return out
