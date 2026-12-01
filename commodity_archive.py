"""Backfill published commodity observations. Monthly benchmarks use their own dates and units."""
import argparse
import calendar
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from html import unescape
from io import BytesIO, TextIOWrapper
import json
from math import isfinite
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import xlrd

from market_series import DAY, FUTURES, MOA, SINA, get

OUT = Path(__file__).parent / "site/feeds/commodity-archive.json"
PINK_PAGE = "https://www.worldbank.org/en/research/commodity-markets"
PINK_2026 = ("https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/"
             "related/CMO-Historical-Data-Monthly.xlsx")
EIA = "https://www.eia.gov/dnav/pet/hist_xls/RBRTEd.xls"
USGS = "https://d9-wret.s3.us-west-2.amazonaws.com/assets/palladium/production/s3fs-public/media/files/ds140-lithium-2021.xlsx"
FAO = "https://bulks-faostat.fao.org/production/Prices_E_Asia.zip"
MONTHLY = {
    "gold": ("Gold", "国际黄金", "美元/金衡盎司", "($/troy oz)"),
    "silver": ("Silver", "国际白银", "美元/金衡盎司", "($/troy oz)"),
    "copper": ("Copper", "国际铜", "美元/吨", "($/mt)"),
    "aluminum": ("Aluminum", "国际铝", "美元/吨", "($/mt)"),
    "soybean": ("Soybeans", "国际大豆", "美元/吨", "($/mt)"),
    "coal": ("Coal, Australian", "澳大利亚动力煤", "美元/吨", "($/mt)"),
    "oil": ("Crude oil, average", "国际原油均价", "美元/桶", "($/bbl)"),
    "brent": ("Crude oil, Brent", "布伦特原油", "美元/桶", "($/bbl)"),
}
BRENT_START = "1979-01"
BRENT_NOTE = "世行较早版本从1979年1月列出独立布伦特月价，采用该月作为起点。"
DOMESTIC = {"gold": ("沪金", "元/克"), "silver": ("沪银", "元/千克"), "copper": ("沪铜", "元/吨"),
            "aluminum": ("沪铝", "元/吨"),
            "coal": ("焦煤", "元/吨"), "soybean": ("黄大豆一号", "元/吨"), "lithium": ("碳酸锂", "元/吨"),
            "oil": ("上海原油", "元/桶"), "brent": ("布伦特 CFD", "美元/桶")}


def record(category, name, unit, source, url, frequency, observations):
    values = {}
    for day, price in observations:
        day = date.fromisoformat(str(day)[:10]).isoformat()
        if day <= DAY and isfinite(float(price)) and float(price) > 0:
            values[day] = float(price)
    if len(values) < 2:
        raise ValueError("insufficient prices: " + name)
    return dict(category=category, name=name, unit=unit, source=source, url=url,
                frequency=frequency, points=sorted(values.items()))


def contract(key):
    name, unit = DOMESTIC[key]
    symbol = FUTURES[key]
    global_contract = key == "brent"
    method = "GlobalFuturesService.getGlobalFuturesDailyKLine" if global_contract else "InnerFuturesNewService.getDailyKLine"
    url = SINA + method + "?symbol=" + symbol
    rows = json.loads(fetch(url))
    day, price = ("date", "close") if global_contract else ("d", "c")
    return key, record(key, name, unit, "新浪财经", url, "日线", ((r[day], r[price]) for r in rows))


def spot():
    book = xlrd.open_workbook(file_contents=fetch(EIA))
    sheet = book.sheet_by_name("Data 1")
    if "Brent" not in str(sheet.cell_value(2, 1)):
        raise ValueError("unexpected EIA workbook")
    values = ((xlrd.xldate_as_datetime(row[0], book.datemode).date(), row[1])
              for row in (sheet.row_values(i) for i in range(3, sheet.nrows))
              if isinstance(row[0], (float, int)) and isinstance(row[1], (float, int)))
    return record("brent", "欧洲布伦特现货", "美元/桶", "美国能源信息署", EIA, "日线", values)


def download(url):
    return subprocess.run(["curl", "-fLsS", "--retry", "1", "-A", "Mozilla/5.0", "--max-time", "35", url],
                          capture_output=True, check=True).stdout


def fetch(url):
    try:
        return get(url)
    except OSError:
        return download(url)


def pink_url():
    html = download(PINK_PAGE).decode("utf8")
    matches = re.findall(r'href="([^"]*CMO-Historical-Data-Monthly\.xlsx[^"]*)"', html, re.I)
    return urljoin(PINK_PAGE, unescape(matches[0])) if matches else PINK_2026


def sheet_rows(workbook, name):
    with ZipFile(BytesIO(workbook)) as book:
        sheets = ET.fromstring(book.read("xl/workbook.xml"))
        sheet = next(s for s in sheets.findall(".//{*}sheet") if s.get("name") == name)
        rid = sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
        rels = ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))
        target = next(r.get("Target") for r in rels if r.get("Id") == rid)
        strings = ["".join(s.itertext()) for s in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        rows = ET.fromstring(book.read(urljoin("xl/workbook.xml", target).lstrip("/"))).findall(".//{*}row")
    def cells(row):
        values = {}
        for c in row.findall("{*}c"):
            raw = c.findtext("{*}v")
            if raw is not None:
                values[re.sub(r"\d", "", c.get("r"))] = strings[int(raw)] if c.get("t") == "s" else raw
        return values
    return [cells(r) for r in rows]


def monthly(workbook, url):
    rows = sheet_rows(workbook, "Monthly Prices")
    headings = {v: k for k, v in rows[4].items()}
    data = {}
    for category, (column, name, unit, source_unit) in MONTHLY.items():
        col = headings[column]
        if rows[5][col].lower().strip() != source_unit.lower():
            raise ValueError(f"Unexpected {column} unit {rows[5][col]}")
        values = []
        for row in rows[6:]:
            if not re.fullmatch(r"\d{4}M\d{2}", row.get("A", "")):
                continue
            year, month = map(int, row["A"].split("M"))
            if category == "brent" and f"{year:04d}-{month:02d}" < BRENT_START:
                continue
            try:
                price = float(row[col])
            except (KeyError, ValueError):
                continue
            values.append((date(year, month, calendar.monthrange(year, month)[1]), price))
        data["wb_" + category] = record(category, name, unit, "世界银行《大宗商品价格数据》",
                                        url, "月均", values)
        if category == "brent":
            data["wb_brent"]["note"] = BRENT_NOTE
        if category == "aluminum":
            data["wb_aluminum"]["note"] = "伦敦金属交易所原铝锭（纯度至少 99.7%），2005 年起使用结算价，此前使用现货价。"
    return data


def lithium_value():
    rows = sheet_rows(download(USGS), "Lithium statistics")
    header = next(row for row in rows if row.get("A") == "Year")
    col = next(k for k, name in header.items() if name == "Unit value ($/t)")
    values = [(date(int(row["A"]), 12, 31), row[col]) for row in rows
              if re.fullmatch(r"\d{4}", row.get("A", "")) and re.fullmatch(r"\d+(?:\.\d+)?", row.get(col, ""))]
    return record("lithium", "美国碳酸锂名义单位价值", "美元/吨",
                  "USGS DS140；2000 年及以前按碳酸锂报价折算，2001 年起按进口平均单位价值",
                  USGS, "年度", values)


def producer_pork():
    with ZipFile(BytesIO(download(FAO))) as book:
        with TextIOWrapper(book.open("Prices_E_Asia.csv"), encoding="utf-8-sig") as source:
            row = next(r for r in csv.DictReader(source)
                       if (r["Area Code"], r["Item Code"], r["Element Code"], r["Months Code"])
                       == ("41", "1035", "5530", "7021"))
    if row["Unit"] != "LCU" or row["Element"] != "Producer Price (LCU/tonne)":
        raise ValueError("unexpected China producer price unit")
    values = [(date(int(k[1:]), 12, 31), float(v) / 1000) for k, v in row.items()
              if re.fullmatch(r"Y\d{4}", k) and v]
    return record("pork", "中国大陆鲜冷带骨猪肉生产者年价", "元/公斤",
                  "联合国粮农组织 FAOSTAT，名义生产者价格", FAO, "年度", values)


def pork(previous):
    def publications(page):
        text = fetch(urljoin(MOA, f"index_{page}.htm" if page else "./")).decode("utf8")
        links = re.findall(r'<a\b[^>]*href="(\./\d{6}/t(\d{8})_\d+\.htm)"[^>]*title=[\'"]([^\'"]+)', text)
        return {datetime.strptime(d, "%Y%m%d").date().isoformat(): urljoin(MOA, path)
                for path, d, title in links if "200指数" in title}
    def reading(item):
        day, url = item
        try:
            text = re.sub(r"\s+", "", unescape(re.sub(r"<[^>]*>", "", fetch(url).decode("utf-8-sig"))))
            match = re.search(r"全国农产品批发市场猪肉平均价格(?:为|是)?([0-9.]+)元[/／]公斤", text)
            if match:
                return day, float(match[1])
        except Exception as exc:
            print("pork", day, type(exc).__name__)
        return None
    front = fetch(MOA).decode("utf8")
    count = int(re.search(r"var countPage\s*=\s*(\d+)", front)[1])
    old = dict(previous)
    with ThreadPoolExecutor(4) as pool:
        articles = {}
        for part in pool.map(publications, range(count)):
            articles.update(part)
        missing = [(d, u) for d, u in articles.items() if d not in old]
        print("Pork: filling", len(missing), "daily bulletins", flush=True)
        old.update(row for row in pool.map(reading, missing) if row)
    return record("pork", "全国猪肉平均批发价", "元/公斤", "农业农村部", MOA, "日度披露", old.items())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--backfill", action="store_true", help="Re-read full daily series and the official bulletin archive.")
    parser.add_argument("--pink-file", type=Path, help="Use a previously downloaded official workbook.")
    args = parser.parse_args()
    archive = json.loads(OUT.read_text("utf8")) if OUT.exists() else {"series": {}}
    series = archive["series"]
    def update(key, load):
        previous = dict(series.get(key, {}).get("points", []))
        try:
            item = load()
            item["points"] = sorted((previous | dict(item["points"])).items())
            series[key] = item
            return True
        except Exception as exc:
            if not previous:
                raise
            print(f"Retaining {key}: {exc}", flush=True)
            return False
    if "usgs_lithium" not in series:
        update("usgs_lithium", lithium_value)
    if archive.get("annualChecked", "")[:7] != DAY[:7]:
        if update("fao_pork", producer_pork):
            archive["annualChecked"] = DAY
    if args.backfill:
        with ThreadPoolExecutor(5) as pool:
            jobs = {key: pool.submit(contract, key) for key in FUTURES}
            fj = pool.submit(spot)
            for key, job in jobs.items():
                update(key, lambda: job.result()[1])
            update("brentSpot", fj.result)
        daily = json.loads(OUT.with_name("market-series.json").read_text("utf8"))["series"]["pork"]["points"]
        old = dict(series.get("pork", {}).get("points", [])) | dict(daily)
        update("pork", lambda: pork(old.items()))
    else:
        for key in FUTURES:
            if key not in series:
                update(key, lambda: contract(key)[1])
    if args.backfill or archive.get("monthlyChecked") != DAY or any("wb_" + k not in series for k in MONTHLY):
        try:
            url = PINK_2026 if args.pink_file else pink_url()
            book = args.pink_file.read_bytes() if args.pink_file else download(url)
            new = monthly(book, url)
            for key, row in new.items():
                prior = dict(series.get(key, {}).get("points", []))
                if key == "wb_brent":
                    prior = {d: v for d, v in prior.items() if d >= BRENT_START}
                if prior and row["points"][-1][0] < max(prior):
                    raise ValueError("source workbook regressed for " + key)
                row["points"] = sorted((prior | dict(row["points"])).items())
            series.update(new)
            archive["monthlyChecked"] = DAY
        except Exception as exc:
            if not all("wb_" + k in series for k in MONTHLY):
                raise
            print(f"Retaining monthly prices: {exc}", flush=True)
    raw = json.dumps(archive, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(raw, encoding="utf8")
    tmp.replace(OUT)
    for key, entry in series.items():
        print(key, len(entry["points"]), entry["points"][0], entry["points"][-1])

if __name__ == "__main__":
    main()

