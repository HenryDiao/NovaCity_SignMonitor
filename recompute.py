# -*- coding: utf-8 -*-
"""离线重算：为逐套房源补面积段，回填全部历史批次的面积段归属与反推价格"""
import os, json
import segments

BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(BASE, 'data')


def load(name, default):
    p = os.path.join(DATA, name)
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else default


def save(name, obj):
    with open(os.path.join(DATA, name), 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))


def main():
    latest = load('latest.json', {})
    desc_seg = segments.assign_segments(latest.get('projects', []))
    desc_info = segments.build_desc_info(latest.get('projects', []))
    seg_listed_avg = {int(k): v['listed_avg'] for k, v in (latest.get('seg_stats') or {}).items()
                      if v.get('listed_avg')}

    # 回填每条历史的 price_delta 与面积段统计
    H = latest.get('history', [])
    for i, h in enumerate(H):
        h['price_delta'] = segments.infer_price_delta(h, H[i - 1] if i > 0 else None, desc_seg, desc_info, seg_listed_avg)
        nbc = h.get('new_by_category') or {}
        if not nbc and h.get('new_units'):
            for x in h['new_units']:
                cat = '车位' if '地下车库' in x else ('库房' if '库房' in x else '住宅')
                c = nbc.setdefault(cat, {'count': 0, 'units': []})
                c['count'] += 1
                c['units'].append(x)
            h['new_by_category'] = nbc
            h['new_counts'] = {c: nbc.get(c, {}).get('count', 0) for c in ('住宅', '车位', '库房')}
        # 按面积段统计本批次新增住宅
        seg_new = {}
        for d in h['price_delta']:
            if d['category'] == '住宅' and d['seg_attributed']:
                seg_new[str(d['seg'])] = seg_new.get(str(d['seg']), 0) + d['delta_count']
        h['new_by_seg'] = seg_new

    # 面积段总览
    seg_stats = {}
    for p in latest.get('projects', []):
        for b in p.get('buildings', []):
            if b.get('category') != '住宅':
                continue
            for u in b.get('units', []):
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

    latest['seg_stats'] = seg_stats
    latest['price_delta'] = H[-1]['price_delta'] if H else []
    save('latest.json', latest)
    save('history.json', H)
    with open(os.path.join(DATA, 'data.js'), 'w', encoding='utf-8') as f:
        f.write('window.WANGQIAN_DATA = ')
        json.dump(latest, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';')

    print('seg_stats:', seg_stats)
    for h in H:
        if h.get('new_signed_count'):
            print(h['ts'], 'new', h['new_counts'], 'segs', h.get('new_by_seg'))
            for d in h['price_delta']:
                print('  ', d['project'], d['usage'], 'seg', d['seg'], 'attributed', d['seg_attributed'],
                      'avg', d['delta_avg_price'], 'units', d['units'])


if __name__ == '__main__':
    main()
