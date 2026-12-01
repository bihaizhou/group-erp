#!/usr/bin/env python3
"""Import the Qinwang group organization subjects into the ERP.

Usage (production):
    ERP_URL=http://192.168.5.189:13010 ERP_EMAIL=admin@group-erp.local \
    ERP_PASSWORD=... python3 scripts/import-qinwang-orgs.py --dry-run
    ... python3 scripts/import-qinwang-orgs.py

Or with an API key instead of a password:
    ERP_URL=... ERP_API_KEY=... python3 scripts/import-qinwang-orgs.py

The script is idempotent: it matches existing subjects by code or name and only
creates what is missing. It creates the 炉渣 sector and the platform if absent.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("ERP_URL", "http://192.168.5.189:13010").rstrip("/")
EMAIL = os.environ.get("ERP_EMAIL", "")
PASSWORD = os.environ.get("ERP_PASSWORD", "")
API_KEY = os.environ.get("ERP_API_KEY", "")
DRY = "--apply" not in sys.argv or "--dry-run" in sys.argv

BASE_PATH = os.environ.get("ERP_BASE_PATH", "/main")
API = f"{BASE}{BASE_PATH}/api"

_cookies: dict[str, str] = {}


def call(method: str, path: str, body: dict | None = None):
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Origin": BASE,
        "Referer": BASE + BASE_PATH + "/",
    }
    if API_KEY:
        headers["x-api-key"] = API_KEY
    if _cookies:
        headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in _cookies.items())
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            for k, v in resp.headers.items():
                if k.lower() == "set-cookie":
                    pair = v.split(";", 1)[0]
                    if "=" in pair:
                        ck, cv = pair.split("=", 1)
                        _cookies[ck.strip()] = cv.strip()
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode()
        try:
            return exc.code, json.loads(raw)
        except json.JSONDecodeError:
            return exc.code, raw


def sign_in():
    if API_KEY:
        return
    status, body = call(
        "POST", "/auth/sign-in/email", {"email": EMAIL, "password": PASSWORD}
    )
    if status >= 300:
        sys.exit(f"sign-in failed: {status} {body}")


def fetch_all(kind: str):
    records, page = [], 1
    while True:
        status, body = call("GET", f"/organization/{kind}?page={page}&pageSize=100")
        if status >= 300:
            sys.exit(f"list {kind} failed: {status} {body}")
        rows = body.get("rows") or body.get("data") or []
        records.extend(rows)
        if len(rows) < 100:
            return records
        page += 1


PLATFORM = {
    "code": "QWKJ",
    "name": "上海秦望科技集团有限公司",
    "type": "group",
    "notes": "集团平台。统一社会信用代码 91310114MA1GURHB9A；法定代表人 李创；2018-06-26 成立；注册资本 1000 万元。",
}

COMPANIES = [
    ("QWCL", "上海秦望环保材料有限公司", "李创；2011-10-09；注册资本 6800 万元", "913101155834527022"),
    ("SHKJ", "上海秦望科技有限公司", "李创；上海签约与招聘主体", ""),
    ("JXQWCL", "江西秦望环保材料有限公司", "陈洪武；2025-06-12；注册资本 1000 万元", ""),
    ("JAQW", "吉安秦望环保科技有限公司", "陈洪武；吉安高新区", ""),
    ("EEDS", "鄂尔多斯秦望环保科技有限公司", "李创；2025-08-15；注册资本 1000 万元（实缴 900 万元）", ""),
    ("QWKJ-TJ", "天津秦望环保科技有限公司", "梁涛；2020-06-09 成立", "91120113MA07259X5U"),
    ("SSQW", "石首市秦望环保科技有限公司", "孙其植；2020-12-17；注册资本 1000 万元", "91421081MA49MP1U21"),
    ("SSJC", "石首市秦望环保建材有限公司", "孙其植；石首项目配套", ""),
    ("JHQT", "景洪市秦泰环保科技有限公司", "梁涛；2020-10-23 成立；云南西双版纳", ""),
    ("JSQJ", "江苏秦郡环保科技有限公司", "瞿建新；2016-04-12；注册资本 1800 万元", "91320281MA1MHTUU7E"),
    ("JSQJJX", "江苏秦郡机械科技有限公司", "计扎良；2019-01-16；注册资本 1000 万元", ""),
    ("FCQJ", "丰城秦郡环保科技有限公司", "孙其植；2019-07-11；注册资本 1000 万元；江苏秦郡 100%", ""),
    ("LTQJ", "临洮县秦郡环保科技有限公司", "邓平基；2020-08-11；注册资本 1000 万元", ""),
    ("DGZM", "东莞众淼环保科技有限公司", "梁海飞；2016-04-26 成立；东莞麻涌", ""),
    ("HEB", "哈尔滨秦望环保科技有限公司", "曾振宇；黑龙江", ""),
    ("ZJJQW", "张家界秦望环保科技有限公司", "冉斌；2022-04-12 成立", ""),
    ("MZQW", "梅州市秦望环保科技有限公司", "冯展熹；广东五华县安流镇", ""),
    ("CSQW", "长沙秦望环保科技有限公司", "孙其植；2023-06-26 成立；湖南宁乡", ""),
    ("ZJQW", "中江秦望环保科技有限公司", "符保山；四川德阳中江", ""),
    ("QHQW", "琼海秦望环保科技有限公司", "杨家海；2025-10-11 成立；海南", ""),
    ("HZQT", "杭州秦泰环保科技有限公司", "张旭；浙江杭州钱塘区", ""),
    ("WWQT", "武威市秦泰环保科技有限公司", "孙其植；2018-11-16 成立；甘肃", ""),
]

SECTOR = {"code": "01", "name": "炉渣业务"}


def main():
    sign_in()
    sectors = fetch_all("sectors")
    regions = fetch_all("regions")
    subjects = fetch_all("subjects")

    sector = next(
        (s for s in sectors if s.get("status") == "active" and "炉渣" in s["name"]),
        None,
    )
    if sector is None:
        if DRY:
            print("would create sector 炉渣")
            sector = {"id": "<new sector>"}
        else:
            status, body = call("POST", "/organization/sectors", SECTOR)
            if status >= 300:
                sys.exit(f"create sector failed: {status} {body}")
            print(f"created sector 炉渣 ({body['data']['id']})")
            sector = body["data"]

    domestic = next(
        (r for r in regions if r.get("status") == "active" and r["code"] == "DOMESTIC"),
        None,
    )
    if domestic is None:
        sys.exit("region DOMESTIC not found")

    by_code = {s["code"]: s for s in subjects}
    by_name = {s["name"]: s for s in subjects}

    platform = by_code.get(PLATFORM["code"]) or by_name.get(PLATFORM["name"])
    if platform is None:
        payload = {
            **PLATFORM,
            "sortOrder": 0,
            "sectorId": sector["id"],
            "regionId": domestic["id"],
        }
        if DRY:
            print(f"would create platform {PLATFORM['name']}")
            platform = {"id": "<new platform>"}
        else:
            status, body = call("POST", "/organization/subjects", payload)
            if status >= 300:
                sys.exit(f"create platform failed: {status} {body}")
            print(f"created platform {PLATFORM['name']} ({body['data']['id']})")
            platform = body["data"]

    created, skipped = 0, 0
    for index, (code, name, note, reg_no) in enumerate(COMPANIES, start=1):
        if by_code.get(code) or by_name.get(name):
            print(f"skip   {name}")
            skipped += 1
            continue
        payload = {
            "code": code,
            "name": name,
            "type": "company",
            "shortName": None,
            "parentId": None if str(platform["id"]).startswith("<") else platform["id"],
            "sectorId": sector["id"],
            "regionId": domestic["id"],
            "sortOrder": index * 10,
            "registrationCountry": "中国",
            "registrationNumber": reg_no or None,
            "notes": note,
        }
        if DRY:
            print(f"would create {name}")
            created += 1
            continue
        status, body = call("POST", "/organization/subjects", payload)
        if status >= 300:
            sys.exit(f"create {name} failed: {status} {body}")
        created += 1
        print(f"created {name}")

    print(f"\ndone: {created} created, {skipped} skipped, sector={sector['id']}")


if __name__ == "__main__":
    main()
