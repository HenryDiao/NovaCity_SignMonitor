# -*- coding: utf-8 -*-
"""
一键更新：抓取最新网签数据 → 通过 GitHub API 同步 data/ → GitHub Pages 自动重新发布
供定时任务每天两次调用。仅依赖 Python 标准库，凭据由系统 Git 凭据管理器保管，
代码中不出现令牌，也不受本机 git CONNECT 通道波动影响。
"""
import os, sys, time, json, base64, hashlib, subprocess, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE, 'data')
REPO = 'HenryDiao/NovaCity_SignMonitor'
BRANCH = 'main'
API = 'https://api.github.com'


def run(cmd, retries=1):
    for i in range(retries + 1):
        r = subprocess.run(cmd, cwd=BASE, capture_output=True, text=True, encoding='utf-8', errors='replace')
        if r.returncode == 0:
            return True, (r.stdout or '') + (r.stderr or '')
        if i < retries:
            time.sleep(8)
    return False, (r.stdout or '') + (r.stderr or '')


def get_token():
    p = subprocess.run(['git', 'credential', 'fill'], cwd=BASE, input='protocol=https\nhost=github.com\n\n',
                       capture_output=True, text=True, encoding='utf-8')
    for line in p.stdout.splitlines():
        if line.startswith('password='):
            return line[len('password='):].strip()
    return ''


def api_req(url, token, method='GET', body=None):
    data = json.dumps(body).encode('utf-8') if body is not None else None
    headers = {'Authorization': 'Bearer ' + token, 'User-Agent': 'WorkBuddy-SignMonitor',
               'Accept': 'application/vnd.github+json'}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception:
            if i == 2:
                raise
            time.sleep(5)


def blob_sha(raw):
    return hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()


def sync_data(msg):
    token = get_token()
    if not token:
        return False, '未能从系统凭据库读取令牌'
    files = []
    for root, _, names in os.walk(DATA_DIR):
        for n in names:
            full = os.path.join(root, n)
            rel = os.path.relpath(full, BASE).replace('\\', '/')
            files.append((rel, full))
    files.sort()
    updated = []
    for rel, full in files:
        raw = open(full, 'rb').read()
        local_sha = blob_sha(raw)
        url = f'{API}/repos/{REPO}/contents/{rel}'
        remote_sha = None
        try:
            cur = api_req(url + f'?ref={BRANCH}', token)
            remote_sha = cur.get('sha')
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
        if remote_sha == local_sha:
            continue
        body = {'message': msg, 'content': base64.b64encode(raw).decode('ascii'), 'branch': BRANCH}
        if remote_sha:
            body['sha'] = remote_sha
        api_req(url, token, 'PUT', body)
        updated.append(rel)
    return True, updated


def main():
    now = datetime.now(timezone(timedelta(hours=8)))
    print(f'[{now:%Y-%m-%d %H:%M:%S}] 开始抓取...', flush=True)
    ok, out = run([sys.executable, 'fetch.py'], retries=2)
    print(out[-4000:], flush=True)
    if not ok:
        print('抓取失败，跳过同步', flush=True)
        sys.exit(1)

    msg = f'自动更新网签数据 {now:%Y-%m-%d %H:%M}'
    try:
        ok2, updated = sync_data(msg)
    except Exception as e:
        print('同步到 GitHub 失败:', type(e).__name__, e, flush=True)
        sys.exit(1)
    if not ok2:
        print(updated, flush=True)
        sys.exit(1)
    if updated:
        print(f'[{datetime.now(timezone(timedelta(hours=8))):%Y-%m-%d %H:%M:%S}] 已同步 {len(updated)} 个文件到线上: '
              + ', '.join(updated), flush=True)
    else:
        print('数据无变化，线上无需更新', flush=True)


if __name__ == '__main__':
    main()
