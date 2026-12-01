"""Carry forward the published history and refresh its slowly changing series."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import sys
from market_series import DAY, NOW, PUBLIC, published

ROOT = Path(__file__).resolve().parent
YIELD_CHECK = DAY + ("-close" if NOW.hour >= 19 else "")


def refresh(group):
    path = ROOT / "site/feeds" / (group + "-archive.json")
    local = json.loads(path.read_text("utf8"))
    url = PUBLIC.rsplit("/", 1)[0] + "/" + path.name
    previous = published(url, first_release=True)
    if previous:
        for key, entry in previous["series"].items():
            if key not in local["series"]:
                local["series"][key] = entry
                continue
            seed = local["series"][key]
            # Preserve vetted backfills and carry forward later observations from past runs.
            end = seed["points"][-1][0]
            seed["points"].extend(point for point in entry["points"] if point[0] > end)
        for field in ("monthlyChecked", "annualChecked", "lastRefresh"):
            if field in previous:
                local[field] = max(local.get(field, ""), previous[field])
    path.write_text(json.dumps(local, ensure_ascii=False, separators=(",", ":")), "utf8")
    if group == "yield" and local.get("lastRefresh", "") >= YIELD_CHECK:
        return
    command = [sys.executable, "-B", str(ROOT / (group + "_archive.py"))]
    if group == "yield":
        command.append("--recent")
    try:
        subprocess.run(command, check=True, timeout=110)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        print("Preserving verified", group, "history:", error)
        return
    if group == "yield":
        result = json.loads(path.read_text("utf8"))
        result["lastRefresh"] = YIELD_CHECK
        path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), "utf8")


if __name__ == "__main__":
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(refresh, ("commodity", "yield")))

