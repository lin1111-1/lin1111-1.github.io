"""Update gold dashboard observations, preserving verified history on source outages."""
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from datetime import date, datetime, timedelta, timezone
from html import unescape
from io import StringIO
import json
from math import isfinite
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen

FEEDS = Path(__file__).resolve().parent / 'site' / 'feeds'
OUT = FEEDS / 'gold-archive.json'
PUBLIC = 'https://lin1111-1.github.io/feeds/gold-archive.json'
WGC = 'https://www.gold.org/goldhub/research/'
XAU = ('https://stock2.finance.sina.com.cn/futures/api/json.php/'
       'GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=XAU')
TODAY = datetime.now(timezone(timedelta(hours=8))).date()


def download(url):
    with urlopen(Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=18) as response:
        return response.read().decode('utf-8-sig')


def month_end(y, m):
    return date(y, m, monthrange(y, m)[1])


def shift_month(d, count):
    y, m = divmod(d.year * 12 + d.month - 1 + count, 12)
    return month_end(y, m + 1)


def parse_fred(body, code, monthly):
    rows = csv.DictReader(StringIO(body))
    points = {}
    for row in rows:
        if row[code] in ('', '.'):
            continue
        d = date.fromisoformat(row['observation_date'])
        if monthly:
            d = month_end(d.year, d.month)
        points[d.isoformat()] = float(row[code])
    return points


def fred(key, code, last):
    monthly = key.endswith('M')
    start = last - timedelta(days=65 if monthly else 14)
    url = f'https://fred.stlouisfed.org/graph/fredgraph.csv?id={code}&cosd={start}'
    body = subprocess.check_output(
        ['curl', '-fsSL', '--compressed', '--max-time', '20', '--retry', '1', url],
        timeout=44, encoding='utf-8-sig')
    points = parse_fred(body, code, monthly)
    if not points:
        raise ValueError('No FRED readings')
    return {key: points}


def gold():
    return {'gold': {r['date']: float(r['close']) for r in json.loads(download(XAU))
                     if r['date'] >= '2023-01-01' and r.get('close')}}


def plain(html):
    return ' '.join(unescape(re.sub(r'<[^>]*>', ' ', html)).split())


def etf_total(body, end):
    text = plain(body)
    if end.strftime('%B %Y') not in text:
        raise ValueError('Wrong ETF reporting month')
    match = re.search(r'\bholdings\b[^.;]{0,95}?\b(\d,\d{3}|\d{4})\s*(?:t\b|tonnes\b)', text, re.I)
    if not match:
        raise ValueError('No global ETF total found')
    return float(match[1].replace(',', ''))


def etf(end):
    publication = shift_month(end, 1)
    url = WGC + f'gold-etfs-holdings-and-flows/{publication:%Y/%m}'
    return {'etf': {end.isoformat(): etf_total(download(url), end)}}


def parse_demand(body):
    # Read column labels so annual totals never get spliced into quarterly flows.
    result = {'cb': {}, 'cbQ': {}}
    for table in re.findall(r'<table\b[^>]*>(.*?)</table>', body, re.S | re.I):
        columns = []
        for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.S | re.I):
            cells = [plain(s) for s in re.findall(r'<t[hd]\b[^>]*>(.*?)</t[hd]>', row, re.S | re.I)]
            if not cells:
                continue
            if any(re.fullmatch(r"Q[1-4]['’ ](?:20)?\d\d|20\d\d", c) for c in cells):
                columns = cells
            if not re.fullmatch(r'Central Banks? (?:and|&) Other (?:Institutions|inst\.)', cells[0], re.I):
                continue
            for header, raw in zip(columns[1:], cells[1:]):
                q = re.fullmatch(r"Q([1-4])['’ ](?:20)?(\d\d)", header)
                if q:
                    key, end = 'cbQ', month_end(2000 + int(q[2]), int(q[1])*3)
                elif re.fullmatch('20[0-9]{2}', header):
                    key, end = 'cb', date(int(header), 12, 31)
                else:
                    continue
                result[key][end.isoformat()] = float(raw.replace(',', '').replace('−','-'))
    if not any(result.values()):
        raise ValueError('Missing WGC demand table')
    return result


def demand(end):
    part = 'full-year' if end.month == 12 else 'q' + str(end.month // 3)
    url = WGC + f'gold-demand-trends/gold-demand-trends-{part}-{end.year}'
    result = parse_demand(download(url))
    if end.isoformat() not in result['cbQ'] and end.isoformat() not in result['cb']:
        raise ValueError('Wrong WGC demand period')
    return result


def merge(series, changes):
    for key, values in changes.items():
        for stamp, value in values.items():
            if date.fromisoformat(stamp) > TODAY or not isfinite(value):
                continue
            if key in ('gold','goldM','usd','usdM') and value <= 0:
                continue
            if key == 'etf' and not 1000 <= value <= 20000:
                continue
            series[key][stamp] = value


def update():
    seed = json.loads(OUT.read_text('utf8'))['series']
    series = {key: dict(entry['points']) for key, entry in seed.items()}
    try:
        previous = json.loads(download(PUBLIC))['series']
        for key, values in series.items():
            cutoff = max(values)
            merge(series, {key:{d:v for d,v in previous[key]['points'] if d >= cutoff}})
    except Exception as error:
        print('Gold history: using repository snapshot:', error)
    try:
        monthly = json.loads((FEEDS/'commodity-archive.json').read_text('utf8'))['series']['wb_gold']
        last = max(series['goldM'])
        merge(series, {'goldM': {d:v for d,v in monthly['points'] if d > last}})
    except Exception as error:
        print('Retaining monthly gold:', error)

    def latest(key):
        return date.fromisoformat(max(series[key]))

    with ThreadPoolExecutor(7) as pool:
        jobs = {pool.submit(gold): 'XAU'}
        for key, code in [('rate','DFII10'), ('usd','DTWEXBGS'), ('rateM','FII10'), ('usdM','TWEXBGSMTH')]:
            if not key.endswith('M') or latest(key) < shift_month(TODAY,-1):
                jobs[pool.submit(fred, key, code, latest(key))] = code
        next_etf = shift_month(latest('etf'),1)
        if next_etf < TODAY:
            jobs[pool.submit(etf, next_etf)] = 'ETF'
        next_q = shift_month(latest('cbQ'), 3)
        if next_q + timedelta(days=20) <= TODAY:
            jobs[pool.submit(demand, next_q)] = 'WGC'
        for task in as_completed(jobs):
            try:
                changes = task.result()
                merge(series, changes)
                if jobs[task]=='WGC' and next_q.month==12 and next_q.isoformat() not in changes['cbQ']:
                    # Some annual reports only carry the full-year total. Do not infer Q4.
                    following = shift_month(next_q,3)
                    if following + timedelta(days=20) <= TODAY:
                        merge(series, demand(following))
            except Exception as error:
                print('Retaining', jobs[task], 'history:', error)

    packet = {'series': {key: {'points': sorted(values.items())} for key, values in series.items()}}
    tmp = OUT.with_suffix('.tmp')
    tmp.write_text(json.dumps(packet, separators=(',',':'))+'\n','utf8')
    tmp.replace(OUT)
    print('Gold dashboard through', {key:max(a) for key,a in series.items()})


if __name__ == '__main__':
    update()
