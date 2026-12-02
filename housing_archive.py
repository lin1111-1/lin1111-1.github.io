"""Track China's national average selling price of new commercial buildings."""
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from html import unescape
from html.parser import HTMLParser
import argparse
import json
from pathlib import Path
import re
from urllib.parse import urljoin

from market_series import DAY, NOW, PUBLIC, get, published

OUT = Path(__file__).parent / "site/feeds/housing-archive.json"
INDEX = "https://www.stats.gov.cn/sj/zxfb/"
FIRST = "https://www.stats.gov.cn/english/Statisticaldata/yearlydata/YB1999e/f37e.htm"
EARLY = "https://www.stats.gov.cn/sj/ndsj/2005/html/F0638C.HTM"
YEARBOOK = "https://www.stats.gov.cn/sj/ndsj/2025/html/C19-11.jpg"
FY2025 = INDEX + "202601/t20260119_1962324.html"
RELEASE_TITLE = re.compile(r"^(\d{4})年(?:(?:1[—–－至～-](\d{1,2})月份)|(?:上半年))?全国房地产市场基本情况$")
CHECK = DAY + ("-pm" if NOW.hour >= 12 else "")
# National annual price column, China Statistical Yearbook 2025, table 19-11.
YEARBOOK_2005_2024 = (
    3168, 3367, 3864, 3800, 4681, 5045, 5384, 5839, 6328, 6427,
    6932, 7699, 8160, 9045, 9673, 10248, 10546, 10210, 10438, 9935,
)


class TableRows(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append(re.sub(r"\s+", "", "".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)


def early_years():
    first = next(row for row in TableRows(get(FIRST).decode("gb18030", errors="replace")).rows
                 if row and row[0] == "1990")
    yearbook = TableRows(get(EARLY).decode("gb18030", errors="replace")).rows
    prices = {str(int(row[0]))+"-12-31": int(row[1]) for row in yearbook
              if len(row) >= 2 and re.fullmatch(r"19\d\d|20\d\d", row[0])}
    prices["1990-12-31"] = round(int(first[4]) / float(first[1]))
    if sorted(prices) != [f"{year}-12-31" for year in range(1990, 2005)]:
        raise ValueError("Early NBS yearbook dates did not match")
    prices.update((f"{year}-12-31", price) for year, price in enumerate(YEARBOOK_2005_2024, 2005))
    return prices


def discover(page):
    listing = urljoin(INDEX, f"index_{page}.html") if page else INDEX
    html = get(listing).decode("utf-8")
    links = {}
    for href, title in re.findall(r"<a\b[^>]*href=\"(\./\d{6}/t\d+_\d+\.html)\"[^>]*title=['\"]([^'\"]+)", html):
        match = RELEASE_TITLE.fullmatch(unescape(title))
        if match:
            year = int(match[1])
            month = int(match[2]) if match[2] else (6 if "上半年" in title else 12)
            day = date(year, month, monthrange(year, month)[1]).isoformat()
            if day <= DAY:
                links[day] = urljoin(INDEX, href)
    return links


def calculate(url):
    page = TableRows(get(url).decode("utf-8")).rows
    measures = {}
    for row in page:
        if len(row) < 2:
            continue
        match = re.fullmatch(r"(?:新建)?商品房销售(面积|额)[（(](万平方米|亿元)[）)]", row[0])
        if match and re.fullmatch(r"[\d,]+(?:\.\d+)?", row[1]):
            measures[(match[1], match[2])] = float(row[1].replace(",", ""))
    area = measures["面积", "万平方米"]
    value = measures["额", "亿元"]
    price = round(10000 * value / area)
    if not 1000 < price < 100000:
        raise ValueError("Unexpected NBS sales price")
    return price


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--backfill", action="store_true")
    args = parser.parse_args()
    base = json.loads(OUT.read_text("utf8")) if OUT.exists() else {}
    live = published(PUBLIC.rsplit("/", 1)[0] + "/" + OUT.name, first_release=True) or {}
    prior = live if live.get("checked", "") >= base.get("checked", "") else base
    if prior.get("checked", "") >= CHECK and not args.backfill:
        result = prior
    else:
        result = refresh(prior, args.backfill)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), "utf8")
    tmp.replace(OUT)
    print("Housing annual", len(result["annual"]), result["annual"][0], result["annual"][-1],
          "cumulative", len(result["monthly"]), result["monthly"][-1])


def refresh(prior, backfill):
    annual = dict(prior["annual"]) if prior else early_years()
    monthly = dict(prior.get("monthly", []))
    urls = dict(prior.get("urls", {}))
    candidates = {}
    if "2025-12-31" not in annual:
        candidates["2025-12-31"] = FY2025
    try:
        with ThreadPoolExecutor(4) as pool:
            for links in pool.map(discover, range(14 if backfill else 3)):
                for day, url in links.items():
                    if day >= "2025-12-31" and day not in urls:
                        candidates[day] = url
        for day, url in sorted(candidates.items()):
            price = calculate(url)
            if day.endswith("-12-31"):
                annual[day] = price
            monthly[day] = price
            urls[day] = url
    except (OSError, ValueError, KeyError, StopIteration) as error:
        if not prior:
            raise
        print("Retaining published housing observations:", type(error).__name__, str(error)[:150])
        return prior
    if not monthly:
        raise ValueError("No recent housing release")
    return dict(checked=CHECK, annual=sorted(annual.items()), monthly=sorted(monthly.items()), urls=urls,
                sources=[FIRST, EARLY, YEARBOOK])


if __name__ == "__main__":
    main()
