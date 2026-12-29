# -*- coding: utf-8 -*-
"""
一键更新：抓取最新网签数据 → 提交并推送到 GitHub（GitHub Pages 自动重新发布）
供定时任务每天两次调用；凭据由系统 Git 凭据管理器保管，不在代码中出现。
"""
import os, sys, time, subprocess
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))

def run(cmd, retries=1):
    for i in range(retries + 1):
        r = subprocess.run(cmd, cwd=BASE, capture_output=True, text=True, encoding='utf-8', errors='replace')
        if r.returncode == 0:
            return True, (r.stdout or '') + (r.stderr or '')
        if i < retries:
            time.sleep(8)
    return False, (r.stdout or '') + (r.stderr or '')

def main():
    now = datetime.now(timezone(timedelta(hours=8)))
    print(f'[{now:%Y-%m-%d %H:%M:%S}] 开始抓取...', flush=True)
    ok, out = run([sys.executable, 'fetch.py'], retries=2)
    print(out[-4000:], flush=True)
    if not ok:
        print('抓取失败，跳过推送', flush=True)
        sys.exit(1)

    ok, out = run(['git', 'add', 'data/'])
    if not ok:
        print('git add 失败:', out, flush=True)
        sys.exit(1)

    ok, diff = run(['git', 'diff', '--cached', '--quiet'])
    if ok:
        print('数据无变化，无需推送', flush=True)
        return

    msg = f'自动更新网签数据 {now:%Y-%m-%d %H:%M}'
    ok, out = run(['git', 'commit', '-m', msg])
    if not ok:
        print('git commit 失败:', out, flush=True)
        sys.exit(1)

    ok, out = run(['git', 'push', 'origin', 'main'], retries=3)
    if not ok:
        print('git push 失败:', out, flush=True)
        sys.exit(1)
    print(f'[{datetime.now(timezone(timedelta(hours=8))):%Y-%m-%d %H:%M:%S}] 已推送，线上站点即将更新', flush=True)

if __name__ == '__main__':
    main()
