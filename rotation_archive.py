"""Build the daily ChiNext Price Index / CSI Dividend Low Volatility price ratio."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
from math import isfinite
from pathlib import Path

from market_series import NOW, PUBLIC, published
from volume_archive import SZ, download
from yield_archive import index_prices

OUT = Path(__file__).parent / "site/feeds/rotation-archive.json"
FIRST_CLOSE = date(2010, 6, 1)
END = NOW.date() if NOW.hour >= 17 else NOW.date() - timedelta(days=1)
# Check once per phase so that a later official close is picked up on the same date.
CHECK = NOW.date().isoformat() + f"-{NOW.hour if NOW.hour >= 17 else 0:02d}"


def chinext(start):
    points = {}
    while start <= END:
        end = min(END, date(start.year + 2, 12, 31))
        raw = download(SZ, indexCode="399006", startDate=start.isoformat(), endDate=end.isoformat())["data"]
        if raw["indexCode"] != "399006" or not raw["data"]:
            raise ValueError("Missing official 399006 history")
        time_col, close_col = (raw["item"].index(field) for field in ("timestamp", "close"))
        for row in raw["data"]:
            day = date.fromisoformat(row[time_col])
            close = float(row[close_col])
            if start <= day <= end and day.weekday() < 5 and isfinite(close) and close > 0:
                points[day] = close
        start = end + timedelta(days=1)
    return points


def update(prior, backfill):
    old = prior.get("series", {}).get("techDividendRatio", {})
    if old.get("levels") and not backfill:
        previous_end = date.fromisoformat(old["points"][-1][0])
        start = max(FIRST_CLOSE, min(END, previous_end) - timedelta(days=45))
    else:
        start = FIRST_CLOSE
    with ThreadPoolExecutor(2) as pool:
        tech_job = pool.submit(chinext, start)
        dividend_job = pool.submit(index_prices, "H30269", start)
        tech, dividend = tech_job.result(), dividend_job.result()
    shared = sorted(day for day in tech.keys() & dividend.keys() if day <= END)
    if (not shared or (start == FIRST_CLOSE and shared[0] != FIRST_CLOSE)
            or (END - shared[-1]).days > 12):
        raise ValueError("Incomplete common closing series")
    recent = {day.isoformat(): round(tech[day] / dividend[day], 8) for day in shared}
    points = sorted((dict(old.get("points", [])) | recent).items())
    levels = {row[0]: row[1:] for row in old.get("levels", [])}
    levels.update((day.isoformat(), [tech[day], dividend[day]]) for day in shared)
    ordered = [[day, *prices] for day, prices in sorted(levels.items())]
    if [day for day, _ in points] != [row[0] for row in ordered]:
        raise ValueError("Price levels and ratio dates do not match")
    return {"checked": CHECK, "series": {
        "techDividendRatio": {"points": points, "latestLevels": ordered[-1], "levels": ordered}
    }}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backfill", action="store_true")
    args = parser.parse_args()
    local = json.loads(OUT.read_text("utf8")) if OUT.exists() else {}
    online = published(PUBLIC.rsplit("/", 1)[0] + "/" + OUT.name, first_release=True) or {}
    prior = max((local, online), key=lambda item: item.get("checked", ""))
    result = prior
    if args.backfill or prior.get("checked") != CHECK or not prior.get("series", {}).get("techDividendRatio", {}).get("levels"):
        try:
            result = update(prior, args.backfill)
        except (OSError, ValueError, KeyError, TypeError) as error:
            if not prior:
                raise
            print("Keeping the last verified rotation reading:", error)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(result, allow_nan=False, separators=(",", ":")), "utf8")
    tmp.replace(OUT)
    row = result["series"]["techDividendRatio"]
    print("Tech / dividend:", len(row["points"]), row["points"][0], row["points"][-1], row["latestLevels"])


if __name__ == "__main__":
    main()
