#!/usr/bin/env python3
"""用一个真正 UTF-8 的 multipart 请求建单，验证中文不被破坏。

bash 里的 curl -F 在 Windows 上会把中文参数按 ANSI 传给 curl.exe，
所以会出现"页面显示 ����"的假象——那是发送端编码问题，不是服务端。
这个脚本直接用 bytes 拼 multipart，绕开 shell 编码。
"""
import json
import os
import sys
import urllib.request
import uuid

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")

# Cloudflare 会拒掉空/默认真空 UA（python-urllib 默认 UA 直接 403，回 body
# `error code: 1010`）。应用内反馈也必须带一个自己的 UA。
UA = os.environ.get("UA", "LyricAlign/0.2.2")


def post(subject: str, body: str, kind: str = "bug", files=None):
    boundary = "----la" + uuid.uuid4().hex
    parts = []

    def field(name, value):
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            ).encode("utf-8")
            + value.encode("utf-8")
            + b"\r\n"
        )

    field("kind", kind)
    field("subject", subject)
    field("body", body)
    field("platform", "Windows 10 · v0.2.2 · 中文测试")

    for name, content in (files or []):
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="files"; filename="{name}"\r\n'
                f"Content-Type: text/plain\r\n\r\n"
            ).encode("utf-8")
            + content
            + b"\r\n"
        )

    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    data = b"".join(parts)

    req = urllib.request.Request(
        BASE + "/api/tickets",
        data=data,
        headers={"content-type": f"multipart/form-data; boundary={boundary}", "user-agent": UA},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def get(tid: str):
    with urllib.request.urlopen(f"{BASE}/api/ticket/{tid}", timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


if __name__ == "__main__":
    subject = "《Hotel California》现场版第一句晚了 12 秒"
    body = (
        "前奏拖长到 113 秒，On a dark desert highway 这句被写到了 101 秒。\n"
        "用的是 DSD128 的整轨，U 盘拷来的。\n"
        "另外副歌第二遍少唱了一句，LRC 里却还在。"
    )
    res = post(subject, body, "bug", [("lalign.log", b"line one\nline two\n")])
    print("create:", res)
    tid = res["id"]
    t = get(tid)["ticket"]
    print("subject:", t["subject"])
    print("body ok:", t["body"].startswith("前奏拖长到 113 秒"))
    print("platform:", t["platform"])
    print("attachments:", t["attachments"])
    ok = (
        t["subject"] == subject
        and t["body"] == body
        and t["platform"].startswith("Windows 10")
        and len(t["attachments"]) == 1
    )
    print("RESULT:", "PASS 中文与换行无损" if ok else "FAIL 内容被改写")
    sys.exit(0 if ok else 1)
