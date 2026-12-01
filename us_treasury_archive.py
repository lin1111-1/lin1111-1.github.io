"""U.S. ten-year constant-maturity Treasury yield, daily H.15 observations."""
import csv
from datetime import date, timedelta
from io import StringIO
import json
from math import isfinite
from pathlib import Path
from urllib.request import urlopen
from xml.etree import ElementTree

OPENING = date(1990, 12, 19)
SOURCE = "https://fred.stlouisfed.org/series/DGS10"
TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml"
OUT = Path(__file__).parent / "site/feeds/us-treasury-archive.json"


def observations(start):
    url = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10&cosd=" + start.isoformat()
    with urlopen(url, timeout=35) as response:
        rows = csv.DictReader(StringIO(response.read().decode("utf-8-sig")))
        points = []
        for row in rows:
            if row["DGS10"] in ("", "."):
                continue
            day = date.fromisoformat(row["observation_date"])
            value = float(row["DGS10"])
            if day < start or not isfinite(value) or (points and day.isoformat() <= points[-1][0]):
                raise ValueError("Unexpected H.15 observation")
            points.append((day.isoformat(), value))
    if len(points) < 2:
        raise ValueError("No usable H.15 history")
    return points


def recent():
    today = date.today()
    url = TREASURY + "?data=daily_treasury_yield_curve&field_tdr_date_value=" + str(today.year)
    try:
        with urlopen(url, timeout=35) as response:
            entries = ElementTree.parse(response).findall(".//{*}properties")
        points = {}
        for entry in entries:
            day = date.fromisoformat(entry.findtext("{*}NEW_DATE")[:10])
            rate = entry.findtext("{*}BC_10YEAR")
            if rate and day <= today and isfinite(float(rate)):
                points[day.isoformat()] = float(rate)
        if points and date.fromisoformat(max(points)) >= today - timedelta(days=7):
            return sorted(points.items())
    except (OSError, ValueError, ElementTree.ParseError):
        pass
    return observations(today - timedelta(days=120))


if __name__ == "__main__":
    points = observations(OPENING)
    if points[0][0] != OPENING.isoformat():
        raise ValueError("Incomplete H.15 backfill")
    official = dict(points)
    tail = dict(recent())
    if any(abs(official[d] - tail[d]) > .001 for d in official.keys() & tail.keys()):
        raise ValueError("Overlapping Treasury and H.15 yields differ")
    points = sorted((official | tail).items())
    entry = {"source": "美联储 H.15，经圣路易斯联储 FRED 发布", "url": SOURCE,
             "sources": [SOURCE, "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"],
             "method": "美国十年期恒定期限国债市场收益率，百分比，按美国披露日。", "points": points}
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"series": {"us10Cmt": entry}}, ensure_ascii=False,
                              allow_nan=False, separators=(",", ":")), "utf8")
    tmp.replace(OUT)
    print("DGS10", len(points), points[0], points[-1])
