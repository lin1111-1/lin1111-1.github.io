"""Refresh dated dashboard series, retaining the last valid reading per source."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone, timedelta
from html import unescape
from html.parser import HTMLParser
import json
from math import isfinite
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import urljoin
import xlrd
from hk_balance_archive import recent_monthly
from us_treasury_archive import recent as us_treasury_recent

OUT = Path(__file__).parent / "site/feeds/market-series.json"
PUBLIC = "https://lin1111-1.github.io/feeds/market-series.json"
SINA = "https://stock2.finance.sina.com.cn/futures/api/json.php/"
MOA = "https://scs.moa.gov.cn/jcyj/"
REFERENCE = "https://www.jzzglod.site/new.html"
NOW = datetime.now(timezone(timedelta(hours=8)))
DAY = NOW.date().isoformat()
FUTURES = {"gold": "AU0", "silver": "AG0", "copper": "CU0", "aluminum": "AL0", "oil": "SC0",
           "coal": "JM0", "soybean": "A0", "lithium": "LC0", "brent": "OIL"}
INDEXES = {"hsi": "hkHSI", "sp": "us.INX", "nas": "us.IXIC", "dow": "us.DJI",
           "shvol": "sh000001", "szvol": "sz399106"}

def get(url):
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=12) as response:
        return response.read()

def published(url, *, first_release=False):
    for attempt in range(3):
        try:
            return json.loads(get(url))
        except HTTPError as error:
            if first_release and error.code == 404:
                return None
            if attempt == 2:
                raise
        except (OSError, ValueError):
            if attempt == 2:
                raise
        time.sleep(attempt + 1)

def series(rows, *, recent=True):
    values = {}
    for day, raw in rows:
        if raw is None or raw == "":
            continue
        day = str(day)[:10]
        date.fromisoformat(day)
        value = float(raw)
        if day <= DAY and isfinite(value):
            values[day] = value
    if len(values) < 2:
        raise ValueError("insufficient history")
    points = sorted(values.items())
    return points[-760:] if recent else points

def futures(symbol):
    if symbol == "OIL":
        data = json.loads(get(SINA + "GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=OIL"))
        return series((r["date"], r["close"]) for r in data)
    data = json.loads(get(SINA + "InnerFuturesNewService.getDailyKLine?symbol=" + symbol))
    return series((r["d"], r["c"]) for r in data)

def index(symbol, volume):
    url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=" + symbol + ",day,,,360,qfq"
    data = json.loads(get(url))["data"][symbol]["day"]
    return series((r[0], r[5 if volume else 2]) for r in data if float(r[5 if volume else 2]) > 0)

def brent_spot():
    book = xlrd.open_workbook(file_contents=get("https://www.eia.gov/dnav/pet/hist_xls/RBRTEd.xls"))
    sheet = book.sheet_by_name("Data 1")
    if "Brent" not in str(sheet.cell_value(2, 1)):
        raise ValueError("unexpected EIA series")
    return series((xlrd.xldate_as_datetime(row[0], book.datemode).date(), row[1])
                  for row in (sheet.row_values(i) for i in range(3, sheet.nrows))
                  if isinstance(row[0], (float,int)) and isinstance(row[1], (float,int)))

def yields(code):
    url = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/" + code + "indicator.xls"
    sheet = xlrd.open_workbook(file_contents=get(url)).sheet_by_index(0)
    if "D/P2" not in str(sheet.cell_value(0, 9)):
        raise ValueError("unexpected dividend field")
    return series((datetime.strptime(str(row[0]), "%Y%m%d").date(), row[9])
                  for row in (sheet.row_values(i) for i in range(1, sheet.nrows))
                  if str(row[1]).zfill(6) == code and isinstance(row[9], (int, float)))

def treasuries():
    url = ("https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_TREASURYYIELD"
           "&columns=SOLAR_DATE,EMM00166466,EMG00001310&sortColumns=SOLAR_DATE&sortTypes=-1&pageSize=500")
    rows = json.loads(get(url))["result"]["data"]
    return {k: series((r["SOLAR_DATE"], r[field]) for r in rows)
            for k, field in [("cn10", "EMM00166466"), ("us10", "EMG00001310")]}

def hkma():
    url = "https://api.hkma.gov.hk/public/market-data-and-statistics/daily-monetary-statistics/daily-figures-interbank-liquidity?pagesize=200"
    rows = json.loads(get(url))["result"]["records"]
    return {k: series((r["end_of_date"], r[field]) for r in rows) for k, field in
            [("hkbase", "disc_win_base_rate"), ("hibor", "hibor_fixing_1m"), ("hkbalance", "closing_balance")]}

def pork(old):
    points = dict(old)
    candidates = {}
    for i in range(4):
        page = get(MOA + (f"index_{i}.htm" if i else "")).decode("utf-8-sig")
        links = re.findall(r'<a\b[^>]*href="(\./\d{6}/t(\d{8})_\d+\.htm)"[^>]*title=[\'"]([^\'"]+)', page)
        for path, stamp, title in links:
            day = datetime.strptime(stamp, "%Y%m%d").date().isoformat()
            if "200指数" in title and day <= DAY:
                candidates[day] = urljoin(MOA, path)
        if not links or (points and candidates and min(candidates) < max(points)):
            break
    if not candidates:
        raise ValueError("empty pork bulletin index")
    def article(item):
        day, url = item
        text = re.sub(r"\s+", "", unescape(re.sub("<[^>]*>", "", get(url).decode("utf-8-sig"))))
        match = re.search(r"全国农产品批发市场猪肉平均价格(?:为|是)?([0-9.]+)元[/／]公斤", text)
        if not match:
            raise ValueError("no pork price in " + day)
        return day, float(match[1])
    latest = max(candidates)
    with ThreadPoolExecutor(4) as pool:
        for job in as_completed([pool.submit(article, item) for item in candidates.items()
                                 if item[0] not in points or item[0] == latest]):
            try:
                day, value = job.result()
                points[day] = value
            except Exception as exc:
                print("pork bulletin:", exc)
    if latest not in points:
        raise ValueError("newest pork price unavailable")
    return series(points.items())

class Navigation(HTMLParser):
    def __init__(self):
        super().__init__()
        self.items = []
        self.current = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div" and "data-g" in attrs and "hidden" not in attrs and "data-hidden" not in attrs:
            key = attrs.get("data-s", attrs["data-g"])
            if re.fullmatch("[sg][0-9]+", key):
                self.current = [key, attrs["data-g"], ""]
    def handle_data(self, data):
        if self.current:
            self.current[2] += data
    def handle_endtag(self, tag):
        if tag == "div" and self.current:
            self.items.append(self.current)
            self.current = None

def main():
    data = json.loads(OUT.read_text("utf8")) if OUT.exists() else {"series": {}}
    online = published(PUBLIC)
    if online:
        for k, entry in online["series"].items():
            if entry["checked"] >= data["series"].get(k, {}).get("checked", ""):
                data["series"][k] = entry
        if online.get("navChecked", "") > data.get("navChecked", ""):
            data.update(nav=online["nav"], navChecked=online["navChecked"])
    stamp = NOW.isoformat(timespec="seconds")
    try:
        nav = Navigation()
        nav.feed(get(REFERENCE).decode("utf8"))
        if sum(r[0].startswith("s") for r in nav.items) >= 8:
            data.update(nav=nav.items, navChecked=stamp)
    except Exception as exc:
        print("reference navigation:", type(exc).__name__)
    with ThreadPoolExecutor(7) as pool:
        jobs = {pool.submit(futures, symbol): k for k, symbol in FUTURES.items()}
        jobs.update({pool.submit(index, symbol, k.endswith("vol")): k for k, symbol in INDEXES.items()})
        jobs.update({pool.submit(yields, code): k for k, code in [("div", "000922"), ("low", "H30269")]})
        jobs[pool.submit(pork, data["series"].get("pork", {}).get("points", []))] = "pork"
        jobs[pool.submit(treasuries)] = "treasuries"
        jobs[pool.submit(hkma)] = "hkma"
        jobs[pool.submit(recent_monthly)] = "hkbalanceMonthly"
        jobs[pool.submit(us_treasury_recent)] = "us10Cmt"
        jobs[pool.submit(brent_spot)] = "brentSpot"
        for job in as_completed(jobs):
            k = jobs[job]
            try:
                result = job.result()
                if not isinstance(result, dict):
                    result = {k: result}
                for key, points in result.items():
                    old = data["series"].get(key, {}).get("points", [])
                    if old and points[-1][0] < old[-1][0]:
                        raise ValueError("older upstream reading")
                    # The provider request needs only the recent overlap, but future
                    # observations must keep extending the checked-in archive.
                    points = series((dict(old) | dict(points)).items(), recent=False)
                    data["series"][key] = {"points": points, "checked": stamp}
                    print(key, len(points), points[-1])
            except Exception as exc:
                print("retaining prior series:", k, type(exc).__name__, str(exc)[:100])
    OUT.parent.mkdir(exist_ok=True, parents=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), "utf8")

if __name__ == "__main__":
    main()

