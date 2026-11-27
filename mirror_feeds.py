"""Write a static HTTPS-friendly copy of the approved public readings."""
import argparse
import gzip
import json
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlsplit


def mirror(packet, output):
    if packet.get("version") != 1 or not packet.get("feeds"):
        raise ValueError("Invalid public packet")
    root = output / "feeds"
    for key, entry in sorted(packet["feeds"].items()):
        parts = urlsplit(key)
        if not re.fullmatch(r"/api/[a-z0-9/-]+", parts.path) or ".." in parts.path:
            raise ValueError("Invalid public feed path")
        if parts.path in {"/api/changes", "/api/snapshot", "/api/good-stocks"}:
            continue
        suffix = "_".join(f"{name}-{value}" for name, value in parse_qsl(parts.query))
        if suffix and not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", suffix):
            raise ValueError("Invalid public feed query")
        target = root / (parts.path[5:] + ("/"+suffix if suffix else "") + ".json")
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_text(json.dumps(entry,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n",encoding="utf-8")
    health = {"ok":True,"service":"market-watch-atlas","generated_at":packet["generated_at"],
              "feeds":len(packet["feeds"]),"storage":"mirror"}
    (root / "health.json").write_text(json.dumps({"body":health,"state":"cached","fetched":packet["generated_at"]})+"\n",encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("packet",type=Path)
    parser.add_argument("output",type=Path)
    args = parser.parse_args()
    read = gzip.open if args.packet.suffix == ".gz" else open
    with read(args.packet,"rt",encoding="utf-8") as source:
        mirror(json.load(source),args.output)
