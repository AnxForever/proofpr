#!/usr/bin/env python3
"""P0 source probe: verify dataset metadata and row access without downloading big tables."""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request

DATASET = "hao-li/AIDev"
HF_API = f"https://huggingface.co/api/datasets/{DATASET}"
DS_SERVER = (
    "https://datasets-server.huggingface.co/first-rows"
    f"?dataset={DATASET}&config={{config}}&split=train"
)
TIMEOUT = 30


def get_json(url: str) -> dict:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "proofpr-p0-probe/0.1"},
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


def main() -> int:
    print(f"== {DATASET} metadata ==")
    try:
        meta = get_json(HF_API)
        print(
            json.dumps(
                {
                    "id": meta.get("id"),
                    "gated": meta.get("gated"),
                    "private": meta.get("private"),
                    "lastModified": meta.get("lastModified"),
                    "downloads": meta.get("downloads"),
                    "license": (meta.get("cardData") or {}).get("license"),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    except (urllib.error.URLError, ValueError, TimeoutError) as error:
        print(f"metadata check failed: {error}", file=sys.stderr)
        return 1

    for config in ("pull_request", "repository"):
        print(f"\n== {config} first-rows ==")
        try:
            data = get_json(DS_SERVER.format(config=config))
            rows = data.get("rows") or []
            features = [feature.get("name") for feature in data.get("features") or []]
            print(f"rows={len(rows)} error={data.get('error')}")
            print(f"features={features}")
        except (urllib.error.URLError, ValueError, TimeoutError) as error:
            print(f"{config} check failed: {error}", file=sys.stderr)
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
