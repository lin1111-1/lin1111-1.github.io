"""Rebuild the index closing-level archive. Ongoing updates use market_series.py."""
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date, datetime, time, timedelta, timezone
from io import StringIO
import json
from math import isfinite
from pathlib import Path
from time import sleep
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

FEEDS = Path(__file__).resolve().parent / "site/feeds"
OUT = FEEDS / "overseas-indices-archive.json"
START = date(1990, 12, 19)
# The live feed handles today's trading session. The archive uses completed days.
END = datetime.now(timezone(timedelta(hours=8))).date() - timedelta(days=1)
TENCENT = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="
YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/"
EARLY_DOW = "https://vincentarelbundock.github.io/Rdatasets/csv/stevedata/DJIA.csv"
DOW_DOC = "https://search.r-project.org/CRAN/refmans/stevedata/html/DJIA.html"


def get(url):
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=25) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            sleep(attempt + 1)


def yahoo(symbol):
    def epoch(day):
        return int(datetime.combine(day, time.min, tzinfo=timezone.utc).timestamp())
    url = YAHOO + quote(symbol) + "?" + urlencode({
        "period1": epoch(START), "period2": epoch(END + timedelta(days=1)), "interval": "1d",
    })
    result = json.loads(get(url))["chart"]["result"][0]
    if result["meta"]["symbol"] != symbol or result["meta"]["instrumentType"] != "INDEX":
        raise ValueError(f"Unexpected instrument for {symbol}")
    values = {}
    for stamp, close in zip(result["timestamp"], result["indicators"]["quote"][0]["close"], strict=True):
        # New York and Hong Kong regular trading sessions both open on the same UTC date.
        day = datetime.fromtimestamp(stamp, timezone.utc).date()
        if START <= day <= END and close is not None:
            values[day.isoformat()] = round(close, 2)
    return values


def hsi():
    values = {}
    start = START
    while start <= END:
        # Two full trading years fit within the advertised 640-row response size.
        end = min(END, date(start.year + 1, 12, 31))
        url = TENCENT + f"hkHSI,day,{start},{end},640,qfq"
        rows = json.loads(get(url))["data"]["hkHSI"]["day"]
        if len(rows) >= 640:
            raise ValueError(f"Truncated HSI range {start} to {end}")
        for row in rows:
            day = date.fromisoformat(row[0])
            if start <= day <= end:
                values[row[0]] = float(row[2])
        start = end + timedelta(days=1)
    return values


def dow():
    newer = yahoo("^DJI")
    early = {row["date"]: float(row["value"]) for row in csv.DictReader(StringIO(get(EARLY_DOW).decode()))
             if START.isoformat() <= row["date"] <= "1992-12-31"}
    compare("1992 DJIA source overlap", early, newer, minimum=200, tolerance=0.07)
    return {d: v for d, v in early.items() if d < min(newer)} | newer


def compare(label, series, reference, *, minimum=100, tolerance=0.02):
    shared = sorted(series.keys() & reference.keys())
    if len(shared) < minimum:
        raise ValueError(f"{label}: only {len(shared)} common days")
    errors = sorted(abs(series[d]-reference[d]) for d in shared)
    if errors[int(.99 * (len(errors)-1))] > tolerance:
        raise ValueError(f"{label}: close mismatch at the 99th percentile")
    print(f"{label}: {len(shared)} common days; median, p99, max absolute point difference "
          f"{errors[len(errors)//2]:.3f}, {errors[int(.99*(len(errors)-1))]:.3f}, {errors[-1]:.3f}")


def main():
    url = "https://finance.yahoo.com/quote/"
    definitions = {
        "hsi": (hsi, "腾讯行情 · 恒生指数", TENCENT + "hkHSI,day,1990-12-19,1991-12-31,640,qfq"),
        "sp": (lambda: yahoo("^GSPC"), "Yahoo Finance · S&P 500", url + "%5EGSPC/history/"),
        "nas": (lambda: yahoo("^IXIC"), "Yahoo Finance · Nasdaq Composite", url + "%5EIXIC/history/"),
        "dow": (dow, "stevedata（1990–1991）与 Yahoo Finance（1992 年起）", url + "%5EDJI/history/"),
    }
    current = json.loads((FEEDS / "market-series.json").read_text("utf8"))["series"]
    archive = {}
    with ThreadPoolExecutor(5) as pool:
        jobs = {key: pool.submit(load) for key, (load, _, _) in definitions.items()}
        hsi_check = pool.submit(yahoo, "^HSI")
        for key, job in jobs.items():
            points = job.result()
            if key == "hsi":
                other = hsi_check.result()
                # Use matched trading dates: Tencent sometimes emits a bar on a Hong
                # Kong holiday or typhoon closure. Keep the Tencent closing value.
                points = {day: value for day, value in points.items() if day in other}
                pct = {day: 100*(value/other[day]-1) for day, value in points.items()}
                compare("HSI vs Yahoo (% difference)", pct, dict.fromkeys(other, 0.0),
                        minimum=len(other)-30, tolerance=0.05)
            ordered = sorted(points)
            days = list(map(date.fromisoformat, ordered))
            if (days[0] != START or END - days[-1] > timedelta(days=8)
                    or max(b-a for a, b in zip(days, days[1:])) > timedelta(days=16)
                    or not all(isfinite(v) and v > 0 for v in points.values())):
                raise ValueError(f"{key}: incomplete or invalid history")
            compare(key + " vs recent Tencent", points, dict(current[key]["points"]))
            _, source, link = definitions[key]
            archive[key] = {"source": source, "url": link, "frequency": "交易日",
                            "method": "当地交易日的价格指数收盘点位，休市日留空。",
                            "points": [[d, points[d]] for d in ordered]}
            if key == "dow":
                archive[key]["sources"] = [DOW_DOC, EARLY_DOW, link]
            if key == "hsi":
                archive[key]["method"] = "取腾讯收盘点位，仅收录能与 Yahoo Finance 对上交易日期的历史记录。"
                archive[key]["sources"] = [link, url + "%5EHSI/history/"]
            print(key, len(ordered), ordered[0], points[ordered[0]], ordered[-1], points[ordered[-1]])
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"series": archive}, ensure_ascii=False, separators=(",", ":")), "utf8")
    tmp.replace(OUT)


if __name__ == "__main__":
    main()
