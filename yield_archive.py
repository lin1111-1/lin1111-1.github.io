"""Rebuild the verified dividend and Chinese government bond chart archive.

Daily jobs may use --recent: fetch only the recent rolling window, preserve the
historical archive and re-read the latest official valuation workbook.
"""
import argparse
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date, datetime, timedelta, timezone
from io import StringIO
import json
from math import isfinite
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import xlrd

ROOT = Path(__file__).parent
OUT = ROOT / "site/feeds/yield-archive.json"
CSI = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
CSI_RULES = "https://www.sse.com.cn/market/sseindex/calculation/c/10779732/files/8d71ca4badf14372a9659d3f7cadbbfc.pdf"
XLS = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/"
EM = "https://datacenter-web.eastmoney.com/api/data/v1/get"
TTM_URL = "https://xushilu.com/api/valuation/{}/history?metric=dividend_yield_ttm&window=all"
MIRROR = ("https://raw.githubusercontent.com/kuangxc/DividendIndexLearning/"
          "55f21677e7b95fe783e4703fdcb58be7b031717c/data/historical.csv")
SHEET_DIR = "/static/html/csindex/public/uploads/indices/detail/files/zh_CN/"
SHEET = "https://oss-ch.csindex.com.cn" + SHEET_DIR
ARCHIVED_SHEET = "https://csi-web-dev.oss-cn-shanghai-finance-1-pub.aliyuncs.com" + SHEET_DIR
INDICES = {"div": ("000922", "H00922", "2004-12-31"), "low": ("H30269", "H20269", "2005-12-30")}
START = date(1990, 12, 19)
TODAY = datetime.now(timezone(timedelta(hours=8))).date()


def get(url):
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=25) as response:
        return response.read()


def chinese_bonds(recent):
    def page(n):
        params = dict(reportName="RPTA_WEB_TREASURYYIELD", columns="SOLAR_DATE,EMM00166466",
                      sortColumns="SOLAR_DATE", sortTypes="-1", pageSize=500, pageNumber=n)
        if recent:
            params["filter"] = "(SOLAR_DATE>='" + (TODAY-timedelta(days=90)).isoformat() + "')"
        return json.loads(get(EM + "?" + urlencode(params)))["result"]
    first = page(1)
    rows = list(first["data"])
    with ThreadPoolExecutor(4) as pool:
        for result in pool.map(page, range(2, first["pages"]+1)):
            rows.extend(result["data"])
    if len({r["SOLAR_DATE"] for r in rows}) != first["count"]:
        raise ValueError("incomplete bond pages")
    return {r["SOLAR_DATE"][:10]: float(r["EMM00166466"]) for r in rows
            if r["EMM00166466"] is not None and START.isoformat() <= r["SOLAR_DATE"][:10] <= TODAY.isoformat()}


def index_prices(code, start):
    params = dict(indexCode=code, startDate=start.strftime("%Y%m%d"), endDate=TODAY.strftime("%Y%m%d"))
    data = json.loads(get(CSI + "?" + urlencode(params)))["data"]
    result = {}
    for row in data:
        day = datetime.strptime(row["tradeDate"], "%Y%m%d").date()
        if row["indexCode"] != code:
            raise ValueError("unexpected index code")
        if start <= day <= TODAY and day.weekday() < 5 and row.get("close") and row["close"] > 0:
            result[day] = float(row["close"])
    if not result or min(result) > start+timedelta(days=15) or max(result) < TODAY-timedelta(days=15):
        raise ValueError("index date range incomplete: " + code)
    return result


def contributions(price, total):
    days = sorted(price.keys() & total.keys())
    output = {}
    for day in days:
        target = day-timedelta(days=365)
        ix = bisect_right(days, target)-1
        if ix < 0 or (target-days[ix]).days > 12:
            continue
        start = days[ix]
        relative = (total[day]/total[start]) / (price[day]/price[start])
        output[day.isoformat()] = round(100*(relative-1), 4)
    return output


def cash_yields(price, total):
    """Infer historical dividend points using CSI's ex-dividend divisor adjustment."""
    trading_days = sorted(price.keys() & total.keys())
    days = [trading_days[0]]
    cash = [0.0]
    invalid = [0]
    for i, day in enumerate(trading_days[1:], 1):
        prev = days[-1]
        dividend = price[prev] - price[day] * total[prev] / total[day]
        # Both indices publish rounded levels. Keep signed rounding noise to
        # avoid creating dividends on days with no distribution.
        tolerance = 0.015 * (1 + price[prev] / total[prev])
        if dividend < -tolerance and i + 1 < len(trading_days):
            following = trading_days[i + 1]
            combined = price[prev] - price[following] * total[prev] / total[following]
            # An isolated spike that fully reverses within rounding tolerance
            # can be skipped. Use the two-session change on the following day.
            if abs(combined) <= tolerance:
                continue
        days.append(day)
        cash.append(cash[-1] + dividend)
        invalid.append(invalid[-1] + int(dividend < -tolerance or (day-prev).days > 15))
    result = {}
    for i, day in enumerate(days):
        target = day-timedelta(days=365)
        start = bisect_right(days, target)-1
        if start >= 0 and (target-days[start]).days <= 12 and invalid[i] == invalid[start]:
            result[day.isoformat()] = round(100*(cash[i]-cash[start])/price[day], 4)
    return result


def official_yields(code):
    sheet = xlrd.open_workbook(file_contents=get(XLS + code + "indicator.xls")).sheet_by_index(0)
    if "D/P2" not in str(sheet.cell_value(0, 9)):
        raise ValueError("D/P2 column is missing")
    result = {}
    for n in range(1, sheet.nrows):
        row = sheet.row_values(n)
        d = datetime.strptime(str(row[0]), "%Y%m%d").date()
        if str(row[1]).zfill(6) == code and d <= TODAY and isinstance(row[9], (float,int)):
            result[d.isoformat()] = float(row[9])
    return result


def published_ttm(code):
    payload = json.loads(get(TTM_URL.format(code)))
    rows, meta = payload["data"]["series"], payload["meta"]
    if meta["metric"] != "dividend_yield_ttm" or meta["rows"] != len(rows):
        raise ValueError("incomplete TTM response: " + code)
    values = {}
    for row in rows:
        if row["calc_src"] != "pingan_index" or row.get("value") is None:
            continue
        day = date.fromisoformat(row["trade_date"])
        if day > TODAY or day.weekday() > 4:
            continue
        value = float(row["value"])
        if not 0 <= value <= 100 or day.isoformat() in values:
            raise ValueError("unexpected TTM observation: " + code + " " + day.isoformat())
        values[day.isoformat()] = value
    return values


def archived_yields():
    data = {code: {} for code, _, _ in INDICES.values()}
    # Historical rows before the mirror's estimator cutoff can be synthetic.
    # Retain the later reported D/P2 rows with the official valuation columns.
    for row in csv.DictReader(StringIO(get(MIRROR).decode("utf-8-sig"))):
        code, day = row["index_code"], row["date"]
        if code in data and "2026-06-22" <= day <= "2026-11-11" and row["pe_static"] and row["dividend_yield"]:
            val = float(row["dividend_yield"])
            if not 0 < val < 100 or round(val, 2) != val:
                raise ValueError("unexpected precision in archived official valuation")
            data[code][day] = val
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recent", action="store_true")
    args = parser.parse_args()
    old = json.loads(OUT.read_text("utf8")) if OUT.exists() else {"series": {}}
    recent = args.recent and all(k in old["series"] for k in (
        "div","low","cn10","divContribution","lowContribution","divCashTTM","lowCashTTM"))
    series = {}
    def record(key, observations, method, sources):
        if not observations or not all(isfinite(v) for v in observations.values()):
            raise ValueError("incomplete " + key)
        points = dict(old["series"].get(key, {}).get("points", []))
        points.update(observations)
        series[key] = {"points": sorted(points.items()), "method": method, "sources": sources}
    with ThreadPoolExecutor(7) as pool:
        bond_job = pool.submit(chinese_bonds, recent)
        archive_job = None if recent else pool.submit(archived_yields)
        price_jobs, yield_jobs, ttm_jobs = {}, {}, {}
        for key, (code, total_code, base) in INDICES.items():
            start = date.fromisoformat(base)
            if recent:
                last = date.fromisoformat(old["series"][key+"CashTTM"]["points"][-1][0])
                start = max(start, min(TODAY-timedelta(days=440), last-timedelta(days=380)))
            for symbol in (code, total_code):
                price_jobs[symbol] = pool.submit(index_prices, symbol, start)
            yield_jobs[code] = pool.submit(official_yields, code)
            ttm_jobs[code] = pool.submit(published_ttm, code)
        record("cn10", bond_job.result(), "中国十年期国债收益率（%），仅保留有披露数值的日期。",
               [EM + "?reportName=RPTA_WEB_TREASURYYIELD&columns=SOLAR_DATE,EMM00166466"])
        archived = archive_job.result() if archive_job else {}
        for key, (code, total_code, _) in INDICES.items():
            values = archived.get(code, {})
            official = yield_jobs[code].result()
            overlap = values.keys() & official.keys()
            if any(abs(values[d]-official[d]) > .001 for d in overlap):
                raise ValueError("archive does not match D/P2: " + code)
            sources = [XLS + code + "indicator.xls", MIRROR, SHEET + code + "factsheet.pdf"]
            values["2025-10-31"] = 4.8 if key == "div" else 4.74
            if key == "low":
                values["2024-08-30"] = 5.58
                sources.append(ARCHIVED_SHEET + code + "factsheet.pdf")
            values.update(official)
            price, total = price_jobs[code].result(), price_jobs[total_code].result()
            record(key+"Contribution", contributions(price, total),
                   "滚动365天分红再投资贡献估算（%）＝100×[(全收益指数末值/初值)÷(价格指数末值/初值)−1]。"
                   "基日前不回填，发布日前含指数公司的回溯行情。",
                   [CSI + "?indexCode=" + code, CSI + "?indexCode=" + total_code])
            trading_days = {day for day, _ in series[key+"Contribution"]["points"]}
            trading_days.update(d.isoformat() for d in price)
            record(key, values, "按计算用股本的中证股息率（%），早期单点为指数月末事实表披露。", sources)
            series[key]["points"] = [(d, v) for d, v in series[key]["points"] if d in trading_days]
            record(key+"CashTTM", cash_yields(price, total),
                   "过去365天隐含现金派息点数合计÷当日价格指数点位×100%。根据中证除息修正规则，"
                   "用价格指数与全收益指数逐日反推，反映当期成份组合的历史派息。"
                   "保留四舍五入微差，跳过次日逆转的异常点，未能核实的负派息不参与滚动估算。"
                   "指数发布前为回溯行情。", [CSI_RULES, CSI+"?indexCode="+code, CSI+"?indexCode="+total_code])
            ttm_key = key + "TTM"
            try:
                ttm_values = {d: v for d, v in ttm_jobs[code].result().items() if d in trading_days}
                record(ttm_key, ttm_values,
                       "平安指数估值股息率 TTM（%），据 xushilu 公开接口的 pingan_index 记录。"
                       "按实际交易日期展示。接口含周频标记，历史采样以原始披露为准。",
                       [TTM_URL.format(code), "https://www.xushilu.com/valuation/" + code])
            except Exception as exc:
                if ttm_key not in old["series"]:
                    raise
                series[ttm_key] = old["series"][ttm_key]
                print("using previous", ttm_key, "after", type(exc).__name__, str(exc))
    for key, item in series.items():
        points = item["points"]
        print(key, len(points), points[0], points[-1])
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"series": series}, ensure_ascii=False, allow_nan=False, separators=(",",":")), "utf8")
    tmp.replace(OUT)


if __name__ == "__main__":
    main()

