"""Refresh the dashboard's monthly China investment clock, using matched periods."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from html import unescape
import json
from pathlib import Path
import re
import time
from urllib.parse import urljoin
from urllib.request import Request, urlopen

OUT = Path(__file__).parent / "site/feeds/economic-cycle.json"
PUBLIC = "https://lin1111-1.github.io/feeds/economic-cycle.json"
NBS = "https://www.stats.gov.cn/sj/zxfb/"
EM = "https://datacenter-web.eastmoney.com/api/data/v1/get?"
FIELDS = {"pmi": "MAKE_INDEX", "cpi": "NATIONAL_SAME"}
CN = timezone(timedelta(hours=8))


def get(url):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(2):
        try:
            with urlopen(req, timeout=8) as r:
                return r.read().decode("utf-8-sig")
        except OSError as error:
            if attempt or getattr(error, "code", None) == 404:
                raise
            time.sleep(0.5)


def prior(month):
    return (date.fromisoformat(month + "-01") - timedelta(days=1)).isoformat()[:7]


def number(series, raw):
    value = float(raw)
    if not (0 < value < 100 if series == "pmi" else -40 < value < 100):
        raise ValueError("Invalid " + series + " value")
    return round(value, 1)


def eastmoney(series):
    url = (EM + "reportName=RPT_ECONOMY_" + series.upper()
           + "&columns=ALL&pageNumber=1&pageSize=6&sortColumns=REPORT_DATE&sortTypes=-1&source=WEB&client=WEB")
    values = {}
    for row in json.loads(get(url))["result"]["data"]:
        if row.get(FIELDS[series]) is not None:
            month = date.fromisoformat(row["REPORT_DATE"][:10]).isoformat()[:7]
            values[month] = {"value": number(series, row[FIELDS[series]]), "source": "eastmoney"}
    return {series: values}


def clean(html):
    return re.sub(r"\s+", "", unescape(re.sub("<[^>]*>", "", html))).replace("％", "%")


def releases(html):
    cpi, pmi = {}, {}
    for href, title in re.findall(r"""<a\b[^>]*href=["'](\./\d{6}/t\d+_\d+\.html)["'][^>]*title=['"]([^'"]+)""", html):
        match = re.match(r"(\d{4})年(\d{1,2})月份?(.+)", clean(title))
        if not match:
            continue
        month = date(int(match[1]), int(match[2]), 1).isoformat()[:7]
        url = urljoin(NBS, href)
        if match[3].startswith("中国采购经理指数运行情况"):
            pmi[month] = url
        change = re.match(r"全国居民消费价格同比|居民消费价格同比", match[3])
        if change:
            trend = re.match(r"(?:上涨|上升|下降|下跌)(\d+(?:\.\d+)?)%|持平", match[3][change.end():])
            if trend:
                sign = -1 if trend[0].startswith(("下降", "下跌")) else 1
                cpi[month] = {"value": number("cpi", trend[1] or 0) * sign, "source": url}
    return cpi, pmi


def nbs_pmi(month, url):
    html = get(url)
    content = clean(html)
    if (month[:4] + "年" + str(int(month[5:])) + "月中国采购经理指数") not in content:
        raise ValueError("Unexpected NBS report period")
    headline = re.search(r"(?<!非)制造业采购经理指数[（(]PMI[）)]为(\d+(?:\.\d+)?)%", content)
    if not headline:
        raise ValueError("Missing manufacturing PMI")
    values = {month: {"value": number("pmi", headline[1]), "source": url}}
    # Table 1 reports the preceding months alongside the headline PMI.
    for tr in re.findall(r"<tr\b.*?</tr>", html, re.S | re.I):
        cells = re.findall(r"<td\b.*?>(.*?)</td>", tr, re.S | re.I)
        if len(cells) < 2:
            continue
        period = re.fullmatch(r"(\d{4})年(\d{1,2})月", clean(cells[0]))
        if period and re.fullmatch(r"\d+(?:\.\d+)?", clean(cells[1])):
            key = date(int(period[1]), int(period[2]), 1).isoformat()[:7]
            values.setdefault(key, {"value": number("pmi", clean(cells[1])), "source": url})
            if len(values) >= 13 or key == month:
                break
    return {"pmi": values}


def classify(pmi, cpi):
    """Require three consecutive PMI and two CPI observations with no look-ahead."""
    for month in sorted(pmi.keys() & cpi.keys(), reverse=True):
        prev = prior(month)
        if prev not in cpi or prev not in pmi or prior(prev) not in pmi:
            continue
        rising = cpi[month]["value"] > cpi[prev]["value"]
        if pmi[month]["value"] < 50:
            phase = "stagflation" if rising else "recession"
        elif rising:
            phase = "overheat"
        elif min(pmi[prev]["value"], pmi[prior(prev)]["value"]) >= 50:
            phase = "late"
        else:
            phase = "early"
        return month, phase
    raise ValueError("No complete period")


def combine(now, old, official, backup):
    result = {}
    for series in FIELDS:
        readings = {}
        for batch in (old, backup, official):
            for month, row in batch.get(series, {}).items():
                if not re.fullmatch(r"\d{4}-(0[1-9]|1[012])", month) or month > now.strftime("%Y-%m"):
                    continue
                source = row["source"]
                if source == "eastmoney":
                    if month in readings and readings[month]["source"] != source:
                        continue
                elif not re.fullmatch(re.escape(NBS) + r"\d{6}/t\d+_\d+\.html", source):
                    continue
                readings[month] = {"value": number(series, row["value"]), "source": source}
        result[series] = {m: readings[m] for m in sorted(readings, reverse=True)[:6]}
    month, phase = classify(**result)
    confirmed = all(month in official.get(s, {}) or month in backup.get(s, {}) for s in FIELDS)
    return dict(result, month=month, phase=phase, confirmed=confirmed,
                checked=now.isoformat(timespec="minutes"))


def main():
    now = datetime.now(CN)
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    official, backup, reports = {"cpi": {}}, {}, {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        tasks = {pool.submit(eastmoney, s): s for s in FIELDS}
        tasks[pool.submit(get, PUBLIC + "?v=" + now.strftime("%Y%m%d%H%M"))] = "published"
        for page in ("", "index_1.html"):
            tasks[pool.submit(get, NBS + page)] = "index"
        for future in as_completed(tasks):
            key = tasks[future]
            try:
                data = future.result()
                if key == "published":
                    deployed = json.loads(data)
                    if (deployed["month"], deployed["checked"]) > (old.get("month", ""), old.get("checked", "")):
                        old = deployed
                elif key == "index":
                    cpi, pmi = releases(data)
                    official["cpi"].update(cpi)
                    reports.update(pmi)
                else:
                    backup.update(data)
            except Exception as error:
                print(key, str(error)[:160])
    if reports:
        try:
            month = max(reports)
            official.update(nbs_pmi(month, reports[month]))
        except Exception as error:
            print("NBS manufacturing PMI", str(error)[:160])
    packet = combine(now, old, official, backup)
    print(packet["checked"], packet["month"], packet["phase"], "verified", packet["confirmed"],
          "NBS:", {s: max(v, default=None) for s, v in official.items()},
          "Eastmoney:", {s: max(v, default=None) for s, v in backup.items()})
    temp = OUT.with_suffix(".tmp")
    temp.write_text(json.dumps(packet, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(OUT)


if __name__ == "__main__":
    main()
