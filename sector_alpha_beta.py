"""Estimate A-share industry alpha and beta from aligned daily closing prices."""
from collections import defaultdict
from hashlib import sha256
from itertools import pairwise
import json
from math import isfinite
from pathlib import Path
import ssl
from statistics import mean
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from market_series import DAY, NOW, PUBLIC, index, published

OUT = Path(__file__).parent / "site/feeds/sector-alpha-beta.json"
REPORT = "https://www.swsresearch.com/institute-sw/api/index_analysis/index_analysis_report/"
INTERMEDIATE = "https://cacerts.digicert.com/GeoTrustG2TLSCNRSA4096SHA2562022CA1.crt"
CERT_HASH = "05dc9edc0fddfa975a1432ef806ec780078b5362ad45af76db15c907630db25d"
DAYS = 60
COUNT = 31


def sw_report(first, last):
    query = urlencode(dict(page=1, page_size=4000, index_type="一级行业",
                           start_date=first, end_date=last, type="DAY", swindexcode="all"))
    request = Request(REPORT + "?" + query, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    try:
        response = urlopen(request, timeout=22)
    except URLError as error:
        if not isinstance(error.reason, ssl.SSLCertVerificationError):
            raise
        # Supply the intermediate omitted by SWS. Keep normal CA and hostname verification.
        with urlopen(INTERMEDIATE, timeout=12) as response:
            certificate = response.read()
        if sha256(certificate).hexdigest() != CERT_HASH:
            raise ValueError("Unexpected DigiCert intermediate fingerprint")
        context = ssl.create_default_context()
        context.load_verify_locations(cadata=ssl.DER_cert_to_PEM_cert(certificate))
        response = urlopen(request, timeout=22, context=context)
    with response:
        data = json.load(response)["data"]
    if len(data["results"]) != data["count"]:
        raise ValueError("Incomplete SWS report")
    return data["results"]


def estimate(market, sector):
    market_mean, sector_mean = mean(market), mean(sector)
    x = [v - market_mean for v in market]
    y = [v - sector_mean for v in sector]
    xx, yy = sum(v * v for v in x), sum(v * v for v in y)
    xy = sum(a * b for a, b in zip(x, y))
    beta = xy / xx
    return {
        "alpha": round(100 * len(market) * (sector_mean - beta * market_mean), 6),
        "beta": round(beta, 6),
        "r2": round(min(1, xy * xy / (xx * yy)), 6) if yy > 0 else 0,
    }


def calculate(market):
    raw = sw_report(market[-(DAYS + 11)][0], market[-1][0])
    sectors = defaultdict(dict)
    names = {}
    for row in raw:
        code = row["swindexcode"]
        names[code] = row["swindexname"]
        price = float(row["closeindex"])
        if isfinite(price) and price > 0:
            sectors[code][row["bargaindate"][:10]] = price
    if len(sectors) != COUNT or len(set(names.values())) != COUNT:
        raise ValueError(f"Expected {COUNT} first-level industry indices")

    # Skip an interval if either close is missing, including on the other side of a gap.
    shared = set.intersection(*(set(p) for p in sectors.values()))
    window = [(a[0], b[0]) for a, b in pairwise(market) if a[0] in shared and b[0] in shared][-DAYS:]
    if len(window) != DAYS:
        raise ValueError("Fewer than 60 common daily returns")
    start, end = window[0][0], window[-1][1]
    benchmark = dict(market)
    basis = [benchmark[b] / benchmark[a] - 1 for a, b in window]
    rows = []
    for code, prices in sorted(sectors.items()):
        daily = [prices[b] / prices[a] - 1 for a, b in window]
        rows.append(dict(code=code, name=names[code], change=round(100 * (prices[end] / prices[start] - 1), 6),
                         **estimate(basis, daily)))
    return dict(start=start, asOf=end, count=DAYS,
                omitted=sum(start < d <= end for d in benchmark) - DAYS,
                benchmarkChange=round(100 * (benchmark[end] / benchmark[start] - 1), 6), rows=rows)


def main():
    local = json.loads(OUT.read_text("utf8")) if OUT.exists() else {}
    online = published(PUBLIC.rsplit("/", 1)[0] + "/" + OUT.name, first_release=True) or {}
    saved = max([local, online], key=lambda packet: packet.get("asOf", ""))
    try:
        after_close = NOW.hour >= 17
        market = [(d, v) for d, v in index("sh000300", False) if d < DAY or (after_close and d == DAY)]
        if not saved or saved["asOf"] < market[-1][0]:
            result = calculate(market)
            if result["asOf"] >= saved.get("asOf", ""):
                saved = result
    except (OSError, ValueError, KeyError, StopIteration, IndexError, ZeroDivisionError) as error:
        if not saved:
            raise
        print("Preserving prior industry reading:", type(error).__name__, str(error)[:150])
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(saved, ensure_ascii=False, allow_nan=False, separators=(",", ":")), "utf8")
    tmp.replace(OUT)
    print("Industry alpha/beta:", saved["start"], saved["asOf"], len(saved["rows"]))


if __name__ == "__main__":
    main()
