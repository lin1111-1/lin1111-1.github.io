"""Rebuild the three dated Hong Kong interest-rate series from HKMA's public tables."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


API = "https://api.hkma.gov.hk/public/market-data-and-statistics/"
BULLETIN = API + "monthly-statistical-bulletin/"
DISCOUNT = BULLETIN + "monetary-operation/disc-win-liquid-adj-win-rates-daily"
INTERBANK = BULLETIN + "er-ir/hk-interbank-ir-daily"
LIQUIDITY = API + "daily-monetary-statistics/daily-figures-interbank-liquidity"
OUTPUT = Path(__file__).resolve().parent / "site" / "feeds" / "hk-rates-archive.json"
SERIES = {
    "hkbase": (DISCOUNT, "", "disc_win_base_rate", "1998-09-07", "香港贴现窗基本利率"),
    "hibor": (INTERBANK, "hibor.fixing", "ir_1m", "1996-07-01", "香港银行公会一个月港元拆息定盘"),
    "hiborClose": (INTERBANK, "hibor", "ir_1m", "1982-01-04", "一个月港元拆息收市中间价"),
}


def page(url, params):
    request = Request(url + "?" + urlencode(params), headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(request, timeout=35) as response:
        result = json.load(response)
    if result["header"]["success"] is not True:
        raise ValueError(f"HKMA did not return a successful response for {url}")
    return result["result"]["records"]


def observations(rows, date_field, value_field, today):
    readings = {}
    for row in rows:
        day = date.fromisoformat(row[date_field])
        value = row[value_field]
        if value is None or day > today:
            continue
        if not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"Invalid {value_field} on {day}")
        readings[day.isoformat()] = value
    return readings


def history(key, latest, today):
    url, segment, field, first_day, name = SERIES[key]
    params = {"pagesize": 2000, "sortby": "end_of_day", "sortorder": "asc", "offset": 0}
    if segment:
        params["segment"] = segment
    readings = {}
    previous_day = ""
    while True:
        rows = page(url, params)
        if not rows:
            break
        days = [r["end_of_day"] for r in rows]
        if days != sorted(set(days)) or days[0] <= previous_day:
            raise ValueError(f"HKMA returned overlapping or unordered {key} data")
        readings.update(observations(rows, "end_of_day", field, today))
        previous_day = days[-1]
        params["offset"] += len(rows)
    if not readings or min(readings) != first_day:
        raise ValueError(f"Unexpected start of historical {key} coverage")
    source_url = url + ("?" + urlencode({"segment": segment}) if segment else "")
    if key == "hiborClose":
        method = "金管局独立收市报价序列（segment=hibor），渣打银行同业市场收市中间价。公开日表截至2012-12-31。"
    else:
        daily_field = "disc_win_base_rate" if key == "hkbase" else "hibor_fixing_1m"
        tail = observations(latest, "end_of_date", daily_field, today)
        # The monthly bulletin has more decimal places than the daily liquidity bulletin.
        # Use the latter only on days the detailed series has yet to publish.
        for day, value in tail.items():
            readings.setdefault(day, value)
        method = ("贴现窗自1998-09-07实施，数据取金管局每日基本利率。"
                  if key == "hkbase" else "香港银行公会一个月港元利息结算率，按香港交易日定盘。")
        method += "近端由金管局银行同业市场流动资金状况日表补齐。"
    return key, {"name": name, "source": "香港金融管理局", "url": source_url,
                 "method": method, "frequency": "日度", "unit": "%", "points": sorted(readings.items())}


def main():
    today = datetime.now(timezone(timedelta(hours=8))).date()
    latest = page(LIQUIDITY, {"pagesize": 200, "sortby": "end_of_date", "sortorder": "desc"})
    with ThreadPoolExecutor(3) as pool:
        series = dict(pool.map(lambda k: history(k, latest, today), SERIES))
    tmp = OUTPUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"series": series}, ensure_ascii=False,
                              allow_nan=False, separators=(",", ":")), "utf-8")
    tmp.replace(OUTPUT)
    for key, row in series.items():
        print(key, len(row["points"]), row["points"][0], row["points"][-1])


if __name__ == "__main__":
    main()
