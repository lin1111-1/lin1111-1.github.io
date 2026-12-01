"""Backfill the two independently published composite-index volume series (lots)."""
import ast
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlencode
from urllib.request import Request, urlopen


OUT = Path(__file__).parent / "site/feeds/volume-archive.json"
SH = "https://finance.sina.com.cn/realstock/company/sh000001/hisdata/klc_kl.js"
DECODER = ("https://raw.githubusercontent.com/akfamily/akshare/"
           "688ba21d94b429f178fcb81544d77f8ec8603ba4/akshare/stock/cons.py")
DECODER_HASH = "39a599c94dde4df1c2eb0882d4bff9560160cfd52ead0797cebb04b3122c2f52"
SZ = "https://hq.cnindex.com.cn/market/market/getIndexDailyDataWithDataFormat"
TX = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
START = "1990-12-19"
TODAY = datetime.now(timezone(timedelta(hours=8))).date().isoformat()


def download(endpoint, **params):
    url = endpoint + "?" + urlencode(params)
    request = Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": endpoint.rsplit("/", 1)[0]+"/"})
    with urlopen(request, timeout=30) as response:
        return json.loads(response.read(), parse_float=Decimal)


def valid_points(rows):
    result = {}
    for day, lots in rows:
        date.fromisoformat(day)
        if not START <= day <= TODAY or lots is None:
            continue
        if lots < 0 or lots != int(lots) or day in result:
            raise ValueError(f"invalid volume on {day}")
        if lots > 0:
            result[day] = int(lots)
    return result


def shanghai():
    # Use only AKShare's pinned decoding function. The upstream quote is
    # supplied via stdin as ordinary data, never evaluated as JavaScript.
    with urlopen(DECODER, timeout=25) as response:
        module = ast.parse(response.read().decode("utf-8"))
    assignment = next(item for item in module.body if isinstance(item, ast.Assign)
                      and any(isinstance(t, ast.Name) and t.id == "hk_js_decode" for t in item.targets))
    decoder = ast.literal_eval(assignment.value)
    if sha256(decoder.encode()).hexdigest() != DECODER_HASH:
        raise ValueError("unexpected K-line decoder")
    with urlopen(SH, timeout=25) as response:
        quote = re.search(rb'var KLC_KL_sh000001="([A-Za-z0-9+/=]+)"', response.read())
    if not quote:
        raise ValueError("unexpected Shanghai K-line data")
    program = decoder + "console.log(JSON.stringify(d(require('fs').readFileSync(0,'utf8'))))"
    decoded = subprocess.run(["node", "-e", program], input=quote[1], capture_output=True,
                             check=True, timeout=20)
    bars = json.loads(decoded.stdout)
    # Sina provides shares, Tencent's public index quote displays whole lots.
    return valid_points((r["date"][:10], round(Decimal(r["volume"]) / 100)) for r in bars)


def shenzhen():
    # The CNI table reports 10,000 lots rounded to two decimal places.
    # Earlier volumes smaller than that resolution can be published as 0.00.
    points = {}
    for start_year in range(1990, int(TODAY[:4]) + 1, 5):
        start, end = f"{start_year}-01-01", min(TODAY, f"{start_year+4}-12-31")
        data = download(SZ, indexCode="399106", startDate=start, endDate=end)["data"]
        if data["indexCode"] != "399106":
            raise ValueError("unexpected Shenzhen security")
        fields = data["item"]
        day_col, volume_col = fields.index("timestamp"), fields.index("volume")
        if not data["data"] and start_year < int(TODAY[:4]):
            raise ValueError(f"missing Shenzhen period {start} to {end}")
        points.update(valid_points((r[day_col], r[volume_col] * 10000)
                                   for r in data["data"] if r[volume_col] is not None))
    return points


def check_modern_units(points, symbol):
    data = download(TX, param=f"{symbol},day,,,25,qfq")["data"][symbol]["day"]
    # Today's intraday snapshot may differ. CNI volumes are rounded to 100 lots.
    shared = [(points[r[0]], Decimal(r[5])) for r in data if r[0] in points and r[0] < TODAY]
    matches = sum(abs(measured - quote) <= 100 for measured, quote in shared)
    if len(shared) < 5 or matches < 0.8 * len(shared):
        raise ValueError(f"{symbol} volume units not confirmed across sources: {matches}/{len(shared)}")


def main():
    sh, sz = shanghai(), shenzhen()
    if min(sh) != START or min(sz) != "1991-04-03":
        raise ValueError("incomplete start of historical series")
    check_modern_units(sh, "sh000001")
    check_modern_units(sz, "sz399106")
    archive = {"series": {
        "shvol": {"unit": "手", "source": "新浪上证综指日线，成交股数折合为手", "url": SH,
                  "points": sorted(sh.items())},
        "szvol": {"unit": "手", "source": "国证指数网深证综指日线（万手，精确到 0.01 万手）",
                  "url": "https://www.cnindex.com.cn/module/index-detail.html?act_menu=1&indexCode=399106",
                  "points": sorted(sz.items())}}}
    if OUT.exists():
        previous = json.loads(OUT.read_text("utf-8"))["series"]
        for key, entry in archive["series"].items():
            points = dict(entry["points"])
            if not set(dict(previous[key]["points"])).issubset(points):
                raise ValueError(f"{key} history has lost previously archived dates")
    temp = OUT.with_suffix(".tmp")
    temp.write_text(json.dumps(archive, ensure_ascii=False, separators=(",", ":")), "utf-8")
    temp.replace(OUT)
    for key, points in [("shvol", sh), ("szvol", sz)]:
        print(key, min(points), max(points), len(points))


if __name__ == "__main__":
    main()
