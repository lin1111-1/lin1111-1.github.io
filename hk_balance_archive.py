"""Build HKMA closing-balance histories in HK$ million on their published frequencies."""
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "site/feeds/hk-balance-archive.json"
BASE = "https://api.hkma.gov.hk/public/market-data-and-statistics/"
DOCS = "https://apidocs.hkma.gov.hk/documentation/market-data-and-statistics/"
DAILY = "monthly-statistical-bulletin/monetary-operation/market-operation-daily"
MONTHLY = "monthly-statistical-bulletin/monetary-operation/market-operation-periodaverage"
LIVE = "daily-monetary-statistics/daily-figures-interbank-liquidity"
TODAY = datetime.now(timezone(timedelta(hours=8))).date()


def records(route, field, *, newest=False, limit=None):
    offset = 0
    size = min(limit or 10000, 10000)
    while True:
        query = urlencode(dict(sortby=field, sortorder="desc" if newest else "asc",
                               pagesize=size, offset=offset))
        request = Request(BASE + route + "?" + query, headers={"User-Agent": "Mozilla/5.0"})
        with urlopen(request, timeout=25) as response:
            data = json.load(response)
        if not data["header"]["success"]:
            raise ValueError(data["header"]["err_msg"])
        page = data["result"]["records"]
        yield from page
        offset += len(page)
        if len(page) < size or (limit is not None and offset >= limit):
            return


def month_end_values(rows):
    for row in rows:
        year, month = map(int, row["end_of_month"].split("-"))
        # HKMA split December 1996 at the RTGS launch. Only 9–31 is month-end.
        if row["end_of_month"] == "1996-12" and row["specific_data"] == "1-8":
            continue
        if row["specific_data"] not in (None, "9-31"):
            raise ValueError("Unexpected partial-month period: " + str(row))
        end = date(year, month, monthrange(year, month)[1])
        if end <= TODAY and row["closing_balance"] is not None:
            yield end.isoformat(), row["closing_balance"]


def recent_monthly():
    """Current RTGS month-end series for the scheduled dashboard refresh."""
    rows = records(MONTHLY, "end_of_month", newest=True, limit=24)
    return sorted((d, v) for d, v in month_end_values(rows) if d >= "1996-12-31")


def daily_values(route, field, **kwargs):
    return {r[field]: r["closing_balance"] for r in records(route, field, **kwargs)
            if r["closing_balance"] is not None and date.fromisoformat(r[field]) <= TODAY}


def entry(values, route, frequency, method):
    points = sorted(values.items())
    if not points or any(type(value) not in (int, float) for _, value in points):
        raise ValueError("Missing or non-numeric HKMA observations")
    return dict(source="香港金融管理局", url=DOCS + route + "/", unit="百万港元",
                frequency=frequency, method=method, points=points)


def main():
    with ThreadPoolExecutor(3) as pool:
        long_job = pool.submit(daily_values, DAILY, "end_of_day")
        live_job = pool.submit(daily_values, LIVE, "end_of_date", newest=True, limit=350)
        monthly = dict(month_end_values(records(MONTHLY, "end_of_month")))
        daily, live = long_job.result(), live_job.result()
    overlaps = daily.keys() & live.keys()
    if not overlaps or any(daily[d] != live[d] for d in overlaps):
        raise ValueError("HKMA historical and current closing balances do not reconcile")
    daily.update(live)
    verified = {d: v for d, v in monthly.items() if d >= "1996-12-31"}
    legacy = {d: v for d, v in monthly.items() if d < "1996-12-01"}
    data = {
        "hkbalance": entry(daily, DAILY, "日度", "持牌银行在外汇基金结算账户的收市总结余。历史取自金管局市场操作日表，最近日期取自银行同业流动资金日表，两者均使用 closing_balance。"),
        "hkbalanceMonthly": entry(verified, MONTHLY, "月末", "金管局市场操作月表的 closing_balance 是期末数。按自然月末标记最后结算日的收市余额。1996年12月起采用即时支付结算系统口径。"),
        "hkclearingMonthly": entry(legacy, MONTHLY, "月末", "旧结算安排下，香港银行公会结算所管理银行在外汇基金的单个账户月末余额。1996年12月9日改制，本线止于1996年11月最后一个完整月。"),
    }
    data["hkbalance"]["sources"] = [DOCS + DAILY + "/", DOCS + LIVE + "/"]
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"series": data}, ensure_ascii=False, separators=(",", ":"),
                              allow_nan=False), "utf8")
    tmp.replace(OUT)
    print("verified daily overlap:", len(overlaps))
    for key, item in data.items():
        print(key, len(item["points"]), item["points"][0], item["points"][-1])


if __name__ == "__main__":
    main()
