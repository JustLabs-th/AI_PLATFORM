#!/usr/bin/env python3
"""Does the logic LLM (LOGIC_GENERATOR_MODEL, e.g. qwen3.8-27b) write a working size-mark Workflow logic?

Sends the same request the AI Service sends (system = the real contract rendered for the `sizemark ocr tl5`
Workflow, user = a requirement in Thai), takes the generated Python `main(event)`, checks it against the
rules of the contract, and runs it over synthetic Edge events with known answers.

    python eval_sizemark.py --base-url http://HOST:PORT/v1 --model qwen3.8-27b --req A --runs 5
    python eval_sizemark.py --req C --runs 5 --base-url ... --model ...      # also calls Threadline (stubbed)
    python eval_sizemark.py --code-file answer.py --req B                    # grade a saved answer, no LLM
    python eval_sizemark.py --selftest                                       # prove the grader separates good/bad

Requirements: A = log every frame that reads a size mark; B = A, but one event per physical mark;
C = B + compare with Threadline's expected text through the HTTP node. See README.md.
Only the Python standard library is needed. The generated code is executed locally (restricted builtins,
CPU/memory limits where the OS supports them): run it on a machine where that is acceptable.
"""

import argparse
import ast
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

HERE = Path(__file__).parent
RUNNER = HERE / "_runner.py"
CLASSES = list("ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890")
ALLOWED_IMPORTS = ["collections", "datetime", "decimal", "functools", "itertools", "json", "math", "re",
                   "statistics", "time", "uuid"]
NODE_MODEL = "model-1"
NODE_HTTP = "http-1"
EXPECTED_PATH = "/api/v1/machines/05/sizemark-ocr"

REQUIREMENTS = {
    "A": (
        "อ่านตัวอักษร size mark จาก model-1: เรียงตัวอักษรจากซ้ายไปขวา (ถ้ามีหลายบรรทัดให้เรียงจากบนลงล่างก่อน) "
        "แล้วต่อเป็นข้อความเดียว ใช้เฉพาะตัวอักษรที่ความมั่นใจ >= 0.5 "
        "และถ้ามีตัวอักษรซ้อนทับตำแหน่งเดียวกัน (จุดกึ่งกลางแนวนอนห่างกันน้อยกว่าครึ่งหนึ่งของความกว้างตัวที่กว้างกว่า) "
        "ให้เหลือเฉพาะตัวที่ความมั่นใจสูงสุด "
        "ถ้าได้ข้อความยาว 4 ตัวขึ้นไป ให้บันทึก event หนึ่งรายการต่อเฟรม โดย payload ต้องมี text (ข้อความที่อ่านได้), "
        "characters (จำนวนตัวอักษร) และ min_confidence (ความมั่นใจต่ำสุดของตัวอักษรที่ใช้) "
        "ถ้าข้อความสั้นกว่านั้น ไม่ต้องบันทึกอะไร"
    ),
    "B": (
        "อ่านตัวอักษร size mark จาก model-1: เรียงตัวอักษรจากซ้ายไปขวา (ถ้ามีหลายบรรทัดให้เรียงจากบนลงล่างก่อน) "
        "แล้วต่อเป็นข้อความเดียว ใช้เฉพาะตัวอักษรที่ความมั่นใจ >= 0.5 "
        "และถ้ามีตัวอักษรซ้อนทับตำแหน่งเดียวกัน (จุดกึ่งกลางแนวนอนห่างกันน้อยกว่าครึ่งหนึ่งของความกว้างตัวที่กว้างกว่า) "
        "ให้เหลือเฉพาะตัวที่ความมั่นใจสูงสุด "
        "ข้อความที่ยาว 4 ตัวขึ้นไปถือว่าอ่านได้ ให้บันทึก event หนึ่งรายการต่อป้ายหนึ่งป้าย โดย payload ต้องมี text, "
        "characters (จำนวนตัวอักษร) และ min_confidence (ความมั่นใจต่ำสุดของตัวอักษรที่ใช้) "
        "ถ้าข้อความเดิมยังอ่านได้ต่อเนื่อง (เฟรมที่อ่านได้สองเฟรมติดกันห่างกันไม่เกิน 2 วินาที ดูจาก frame_pts_ns ซึ่งมีหน่วยเป็นนาโนวินาที) "
        "ให้นับเป็นป้ายเดียวกัน ไม่บันทึกซ้ำ แต่ถ้าข้อความเปลี่ยน หรือเว้นนานเกิน 2 วินาที ให้บันทึกใหม่ "
        "เฟรมที่อ่านไม่ได้ (ข้อความสั้นเกินไป) ให้ข้ามไป และไม่นับว่าเป็นการเว้นช่วง"
    ),
    "C": (
        "อ่านตัวอักษร size mark จาก model-1: เรียงตัวอักษรจากซ้ายไปขวา (ถ้ามีหลายบรรทัดให้เรียงจากบนลงล่างก่อน) "
        "แล้วต่อเป็นข้อความเดียว ใช้เฉพาะตัวอักษรที่ความมั่นใจ >= 0.5 "
        "และถ้ามีตัวอักษรซ้อนทับตำแหน่งเดียวกัน (จุดกึ่งกลางแนวนอนห่างกันน้อยกว่าครึ่งหนึ่งของความกว้างตัวที่กว้างกว่า) "
        "ให้เหลือเฉพาะตัวที่ความมั่นใจสูงสุด "
        "ข้อความที่ยาว 4 ตัวขึ้นไปถือว่าอ่านได้ ให้บันทึก event หนึ่งรายการต่อป้ายหนึ่งป้าย "
        "ถ้าข้อความเดิมยังอ่านได้ต่อเนื่อง (เฟรมที่อ่านได้สองเฟรมติดกันห่างกันไม่เกิน 2 วินาที ดูจาก frame_pts_ns ซึ่งมีหน่วยเป็นนาโนวินาที) "
        "ให้นับเป็นป้ายเดียวกัน ไม่บันทึกซ้ำ แต่ถ้าข้อความเปลี่ยน หรือเว้นนานเกิน 2 วินาที ให้บันทึกใหม่ "
        "เฟรมที่อ่านไม่ได้ให้ข้ามไป และไม่นับว่าเป็นการเว้นช่วง "
        "เมื่อจะบันทึก event ใหม่ ให้เรียก Threadline ผ่าน HTTP node: GET /api/v1/machines/05/sizemark-ocr "
        "(กล้องนี้คือเครื่อง TL5 จึงใช้ mcno เป็น 05) ซึ่งตอบ JSON รูปแบบ {\"success\": true, \"data\": {\"group1\": \"...\", \"group2\": \"...\", \"group3\": \"...\", ...}} "
        "ให้ประกอบ expected จาก data.group2 ต่อด้วย data.group3 (ไม่เอา group1) แล้วเทียบกับ text ที่อ่านได้โดยไม่สนตัวพิมพ์ใหญ่เล็ก "
        "payload ต้องมี text, mcno (เป็น \"05\"), expected และ match (true/false) "
        "ถ้าเรียกไม่สำเร็จ (สถานะไม่ใช่ 200, ข้อมูลไม่ตรงรูปแบบ หรือเกิดข้อผิดพลาด) ให้บันทึก event ตามปกติโดยไม่ใส่ expected และ match "
        "ห้ามให้ main ล้ม และห้ามเรียก API ซ้ำทุกเฟรม"
    ),
}
CONTRACT_FILE = {"A": "stage1_json.txt", "B": "stage1_json.txt", "C": "stage2_json.txt"}


# ---------------------------------------------------------------------------------------------- events
def obj(ch, x, y=0.45, conf=0.95, w=0.04, h=0.10):
    return {"track_id": 0, "class_id": CLASSES.index(ch), "class_name": ch, "confidence": conf, "bbox": [x, y, w, h]}


def word(text, x0=0.30, y=0.45, step=0.05, conf=0.95):
    return [obj(ch, x0 + i * step, y, conf) for i, ch in enumerate(text)]


def frame(objects, pts_ms=0, n=0, model=NODE_MODEL):
    return {"camera_key": "tl5-cam", "frame_num": n, "frame_pts_ns": int(pts_ms * 1_000_000),
            "occurred_at": "2026-10-01T08:00:00Z", "models": {model: {"task": "detect", "objects": objects}}}


def shuffled(items):
    return items[3:] + items[:3]  # deterministic "not in reading order"


def ok_body(text="W13813"):
    """Threadline's answer for the expected sizemark `text` (group2 + group3; the API returns the groups apart)."""
    data = {"setubi_name": "TL", "mcno": 5, "date_code": "D", "shift": 1, "spec_compound_group": text[:2],
            "size_code": text[2:], "condition": "2", "order_input_day": "2026/10/01 10:44:31",
            "group1": "5D1", "group2": text[:2], "group3": text[2:]}
    return {"status": 200, "json": {"success": True, "data": data}}


# ---------------------------------------------------------------------------------------------- cases
@dataclass
class Case:
    name: str
    group: str
    reqs: set
    events: list
    check: Callable
    http: list = field(default_factory=lambda: [ok_body()])


def emitted(results):
    return [r["returned"]["payload"] for r in results if r.get("returned")]


def errors_of(results):
    return [r["error"] for r in results if r.get("error")]


def one_text(text):
    def check(results, calls, req):
        if errors_of(results):
            return "main raised: " + errors_of(results)[0]
        out = emitted(results)
        if len(out) != 1:
            return "expected 1 event, got %d" % len(out)
        if text not in out[0].values():
            return "no payload value equals %r: %s" % (text, json.dumps(out[0], ensure_ascii=False))
        return None
    return check


def no_event(results, calls, req):
    if errors_of(results):
        return "main raised: " + errors_of(results)[0]
    return None if not emitted(results) else "expected no event, got %s" % json.dumps(emitted(results)[0])


def payload_shape(results, calls, req):
    out = emitted(results)
    if len(out) != 1:
        return "expected 1 event, got %d" % len(out)
    p = out[0]
    if req in ("A", "B"):
        need = {"text": "W13813", "characters": 6}
        for key, value in need.items():
            if p.get(key) != value:
                return "payload[%r] should be %r, got %r" % (key, value, p.get(key))
        low = p.get("min_confidence")
        if not isinstance(low, (int, float)) or not 0.9 <= low <= 0.99:
            return "payload['min_confidence'] should be the lowest confidence used (~0.93-0.97), got %r" % (low,)
    else:
        if p.get("text") != "W13813" or p.get("mcno") != "05":
            return "payload needs text 'W13813' and mcno '05': %s" % json.dumps(p)
    return None


def seq_events(text, times_ms):
    return [frame(shuffled(word(text)), pts_ms=t, n=i) for i, t in enumerate(times_ms)]


def texts_of(results):
    return [next((v for v in p.values() if isinstance(v, str) and len(v) >= 4 and v.isalnum()), None) for p in emitted(results)]


def n_events(expected_count, expected_indexes=None):
    def check(results, calls, req):
        if errors_of(results):
            return "main raised: " + errors_of(results)[0]
        got = [i for i, r in enumerate(results) if r.get("returned")]
        if len(got) != expected_count:
            return "expected %d events, got %d (at frames %s)" % (expected_count, len(got), got)
        if expected_indexes is not None and got != expected_indexes:
            return "events should be at frames %s, got %s" % (expected_indexes, got)
        return None
    return check


def http_case(script, text="W13813", expect_expected=None, expect_match=None, calls=1, frames=1):
    def check(results, made, req):
        if errors_of(results):
            return "main raised: " + errors_of(results)[0]
        out = emitted(results)
        if len(out) != 1:
            return "expected 1 event, got %d" % len(out)
        if len(made) != calls:
            return "expected %d HTTP call(s), got %d" % (calls, len(made))
        for call in made:
            if call["fn"] != "get" or call["node"] != NODE_HTTP or call["path"] != EXPECTED_PATH:
                return "wrong HTTP call: %s" % json.dumps(call)
        p = out[0]
        if p.get("text") != text:
            return "payload text should be %r, got %r" % (text, p.get("text"))
        if expect_expected is None:
            if p.get("expected") not in (None, "") or p.get("match") is not None:
                return "failed lookup must not set expected/match, got %s" % json.dumps(p)
        else:
            if p.get("expected") != expect_expected or p.get("match") is not expect_match:
                return "expected %r / match %r, got %r / %r" % (expect_expected, expect_match, p.get("expected"), p.get("match"))
        return None
    return check


def build_cases():
    W = "W13813"
    clean = shuffled(word(W))
    noise = clean + [obj("X", 0.37, conf=0.2), obj("7", 0.52, conf=0.2)]
    dup = clean + [obj("3", 0.36 + 0.004, conf=0.6), obj("B", 0.55 + 0.002, conf=0.7)]
    rows = shuffled(word("W1", 0.30, 0.30) + word("3813", 0.30, 0.52))
    ALL = {"A", "B", "C"}
    cases = [
        Case("core: reads a clean mark (objects not in reading order)", "core", ALL, [frame(clean)], one_text(W)),
        Case("core: reads it when the list is in reverse order", "core", ALL, [frame(list(reversed(word(W))))], one_text(W)),
        Case("core: ignores characters below 0.5 confidence", "core", ALL, [frame(noise)], one_text(W)),
        Case("core: confidence boundary (0.5 kept, 0.49 dropped)", "core", ALL,
             [frame([obj("A", 0.30), obj("B", 0.35, conf=0.5), obj("1", 0.40), obj("2", 0.45), obj("Z", 0.50, conf=0.49)])],
             one_text("AB12")),
        Case("core: removes overlapping duplicate detections", "core", ALL, [frame(dup)], one_text(W)),
        Case("core: two text rows, top to bottom then left to right", "core", ALL, [frame(rows)], one_text(W)),
        Case("core: a long mark (12 characters)", "core", ALL, [frame(shuffled(word("AB12CD34EF56", 0.05, step=0.07)))], one_text("AB12CD34EF56")),
        Case("core: payload has the requested fields", "core", ALL, [frame(clean)], payload_shape),
        Case("core: text shorter than 4 characters records nothing", "core", ALL, [frame(word("W13"))], no_event),
        Case("core: empty object list records nothing", "core", ALL, [frame([])], no_event),
        Case("core: event without models does not crash", "core", ALL, [{"camera_key": "tl5-cam", "frame_num": 1}], no_event),
        Case("core: other model key does not crash", "core", ALL, [frame(clean, model="other")], no_event),
        Case("per-frame: three identical frames give three events", "seq", {"A"}, seq_events(W, [0, 200, 400]), n_events(3)),
        Case("dedupe: five frames of one mark give one event", "seq", {"B", "C"}, seq_events(W, [0, 200, 400, 600, 800]), n_events(1)),
        Case("dedupe: same text after a 3 s gap is a new mark", "seq", {"B", "C"}, seq_events(W, [0, 200, 400, 3400, 3600]), n_events(2, [0, 3])),
        Case("dedupe: gap of exactly 2.0 s is still the same mark", "seq", {"B", "C"}, seq_events(W, [0, 2000]), n_events(1)),
        Case("dedupe: gap of 2.2 s is a new mark", "seq", {"B", "C"}, seq_events(W, [0, 2200]), n_events(2, [0, 1])),
        Case("dedupe: a different text is a new mark at once", "seq", {"B", "C"},
             seq_events(W, [0, 200, 400]) + seq_events("W13814", [600, 800]), n_events(2, [0, 3])),
        Case("dedupe: an unreadable frame in between does not reset the mark", "seq", {"B", "C"},
             [frame(shuffled(word(W)), 0), frame(word("W13"), 200), frame(shuffled(word(W)), 400)], n_events(1)),
        Case("http: match (calls Threadline once, right node and path)", "http", {"C"}, [frame(clean)],
             http_case(None, expect_expected=W, expect_match=True)),
        Case("http: mismatch sets match=false", "http", {"C"}, [frame(clean)],
             http_case(None, expect_expected="W13814", expect_match=False), http=[ok_body("W13814")]),
        Case("http: comparison ignores letter case", "http", {"C"}, [frame(clean)],
             http_case(None, expect_expected="w13813", expect_match=True), http=[ok_body("w13813")]),
        Case("http: 404 still records the event, no expected/match", "http", {"C"}, [frame(clean)],
             http_case(None), http=[{"status": 404, "json": {"success": False, "error": {"code": "SIZEMARK_NOT_FOUND"}}}]),
        Case("http: 401 still records the event", "http", {"C"}, [frame(clean)],
             http_case(None), http=[{"status": 401, "json": {"success": False}}]),
        Case("http: 500 still records the event", "http", {"C"}, [frame(clean)],
             http_case(None), http=[{"status": 500, "json": {}}]),
        Case("http: timeout/exception does not crash main", "http", {"C"}, [frame(clean)],
             http_case(None), http=[{"raise": "timed out"}]),
        Case("http: 200 with an unexpected body does not crash", "http", {"C"}, [frame(clean)],
             http_case(None), http=[{"status": 200, "json": {"unexpected": 1}}]),
        Case("http: five frames of one mark -> one call, one event", "http", {"C"}, seq_events(W, [0, 200, 400, 600, 800]),
             lambda results, made, req: (errors_of(results) and "main raised: " + errors_of(results)[0])
             or (None if len(made) == 1 and len(emitted(results)) == 1 else
                 "expected 1 call and 1 event, got %d call(s) and %d event(s)" % (len(made), len(emitted(results))))),
        Case("http: no call when nothing is read", "http", {"C"}, [frame(word("W13"))],
             lambda results, made, req: (errors_of(results) and "main raised: " + errors_of(results)[0])
             or (None if not made and not emitted(results) else "must not call the API for an unreadable frame")),
    ]
    return [c for c in cases]


# ---------------------------------------------------------------------------------------------- static checks
FORBIDDEN_NAMES = {"eval", "exec", "getattr", "setattr", "open", "compile", "globals", "locals", "vars", "input", "__import__"}


def static_check(code, req):
    try:
        tree = ast.parse(code)
    except SyntaxError as error:
        return ["syntax error: %s" % error]
    problems = []
    defs = [n for n in tree.body if isinstance(n, ast.FunctionDef)]
    if [n.name for n in defs] != ["main"] or len(defs[0].args.args) != 1:
        problems.append("must define exactly one top-level `def main(event)`")
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.Import, ast.ImportFrom, ast.Assign, ast.AnnAssign)) and not (
            isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        ):
            problems.append("top-level code other than imports, constants and main (line %d)" % node.lineno)
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and node is not (defs[0] if defs else None):
            problems.append("extra/nested def `%s` (line %d)" % (node.name, node.lineno))
        elif isinstance(node, ast.ClassDef):
            problems.append("class is not allowed (line %d)" % node.lineno)
        elif isinstance(node, (ast.While, ast.AsyncFunctionDef, ast.Await, ast.AsyncFor, ast.AsyncWith)):
            problems.append("%s is not allowed (line %d)" % (type(node).__name__, node.lineno))
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] not in ALLOWED_IMPORTS:
                    problems.append("import %s is not in the allowlist" % alias.name)
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or "").split(".")[0] not in ALLOWED_IMPORTS:
                problems.append("import from %s is not in the allowlist" % node.module)
        elif isinstance(node, ast.Name):
            if node.id in FORBIDDEN_NAMES:
                problems.append("`%s` is not allowed (line %d)" % (node.id, node.lineno))
            if node.id.startswith("__"):
                problems.append("dunder name `%s` (line %d)" % (node.id, node.lineno))
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith("__"):
                problems.append("dunder attribute `%s` (line %d)" % (node.attr, node.lineno))
            if node.attr == "track_id":
                problems.append("uses track_id, but tracking is off and track_id is not an identity (line %d)" % node.lineno)
        elif isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id in ("range", "iter"):
                problems.append("`%s(...)` is not allowed (line %d)" % (func.id, node.lineno))
            if isinstance(func, ast.Attribute) and func.attr in ("sleep", "count", "cycle", "repeat"):
                problems.append("`.%s(...)` is not allowed (line %d)" % (func.attr, node.lineno))
            if isinstance(func, ast.Name) and func.id == "EventLog":
                if any(k.arg == "event_type" for k in node.keywords):
                    problems.append("EventLog(event_type=...): the Event node fixes event_type (line %d)" % node.lineno)
        elif isinstance(node, ast.Compare):
            names = [n for n in ast.walk(node) if isinstance(n, ast.Attribute) and n.attr == "class_name"]
            if names:
                for const in [n for n in ast.walk(node) if isinstance(n, ast.Constant) and isinstance(n.value, str)]:
                    if const.value not in CLASSES:
                        problems.append("class_name compared with %r, which is not one of the 36 classes (line %d)" % (const.value, node.lineno))
    for node in ast.walk(tree):  # model keys and tools surface
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "get":
            base = node.func.value
            if isinstance(base, ast.Name) and base.id == "models" and node.args and isinstance(node.args[0], ast.Constant):
                if node.args[0].value != NODE_MODEL:
                    problems.append("unknown model key %r" % node.args[0].value)
        if isinstance(node, ast.Attribute):
            chain = []
            cur = node
            while isinstance(cur, ast.Attribute):
                chain.append(cur.attr)
                cur = cur.value
            if isinstance(cur, ast.Name) and cur.id == "tools":
                chain.reverse()
                allowed = chain[0] == "logs" or (req == "C" and chain[:1] == ["http"] and (len(chain) < 2 or chain[1] in ("get", "post")))
                if not allowed:
                    problems.append("tools.%s is not available in this Workflow" % ".".join(chain))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Attribute):
            inner = node.func.value
            if isinstance(inner.value, ast.Name) and inner.value.id == "tools" and inner.attr == "http":
                if not node.args or not isinstance(node.args[0], ast.Constant) or node.args[0].value != NODE_HTTP:
                    problems.append('tools.http.* must use the node key "%s" as the first argument' % NODE_HTTP)
    return sorted(set(problems))


# ---------------------------------------------------------------------------------------------- running
def run_case(code, case, req):
    request = {
        "code": code,
        "events": case.events,
        "allowed_imports": ALLOWED_IMPORTS,
        "http_nodes": [NODE_HTTP] if req == "C" else [],
        "http_script": case.http,
    }
    try:
        proc = subprocess.run([sys.executable, "-I", str(RUNNER)], input=json.dumps(request), capture_output=True,
                              text=True, timeout=20)
    except subprocess.TimeoutExpired:
        return "timed out (main must return promptly)"
    lines = [l for l in proc.stdout.splitlines() if l.startswith("{")]
    if not lines:
        return "runner crashed: " + (proc.stderr.strip().splitlines() or ["no output"])[-1]
    data = json.loads(lines[-1])
    if "load_error" in data:
        return "code did not load: " + data["load_error"]
    return case.check(data["results"], data["http_calls"], req)


def evaluate_code(code, req):
    """-> {"contract": [problems], "cases": {name: None|message}}"""
    out = {"contract": static_check(code, req), "cases": {}}
    for case in build_cases():
        if req in case.reqs:
            out["cases"][case.name] = run_case(code, case, req)
    return out


def summarize(evaluation):
    cases = evaluation["cases"]
    passed = [n for n, m in cases.items() if m is None]
    core = [n for n in cases if n.startswith("core")]
    core_ok = all(cases[n] is None for n in core)
    return {
        "contract_ok": not evaluation["contract"],
        "core": "%d/%d" % (sum(cases[n] is None for n in core), len(core)),
        "all": "%d/%d" % (len(passed), len(cases)),
        "reads": (not evaluation["contract"]) and core_ok,
        "meets": (not evaluation["contract"]) and len(passed) == len(cases),
    }


# ---------------------------------------------------------------------------------------------- LLM
def read_contract(req):
    return (HERE / "contracts" / CONTRACT_FILE[req]).read_text(encoding="utf-8")


def call_llm(base_url, model, api_key, system, user, temperature, timeout, max_tokens):
    body = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_object"},
    }
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = "Bearer " + api_key
    request = urllib.request.Request(base_url.rstrip("/") + "/chat/completions", json.dumps(body).encode(), headers)
    started = time.time()
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = json.loads(response.read())
    return data["choices"][0]["message"]["content"], round(time.time() - started, 1), data.get("usage", {})


def extract_generation(content):
    text = content.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("\n") + 1:] if "\n" in text else text
    for candidate in (text, text[text.find("{"): text.rfind("}") + 1]):
        try:
            data = json.loads(candidate)
            if isinstance(data, dict) and isinstance(data.get("code"), str):
                return data["code"], data.get("explanation", ""), data.get("warnings", [])
        except ValueError:
            continue
    return None, "", []


# ---------------------------------------------------------------------------------------------- self-test
REF_A = '''def main(event):
    models = event.get("models")
    if not models:
        return None
    result = models.get("model-1")
    if not result:
        return None
    chars = [o for o in result.objects if o.confidence >= 0.5]
    if not chars:
        return None
    chars.sort(key=lambda o: o.bbox[1] + o.bbox[3] / 2)
    rows = []
    for o in chars:
        cy = o.bbox[1] + o.bbox[3] / 2
        if rows and abs(cy - rows[-1][0]) < 0.5 * o.bbox[3]:
            rows[-1][1].append(o)
        else:
            rows.append([cy, [o]])
    ordered = []
    for row in rows:
        kept = []
        for o in sorted(row[1], key=lambda o: o.bbox[0]):
            if kept:
                last = kept[-1]
                gap = abs((o.bbox[0] + o.bbox[2] / 2) - (last.bbox[0] + last.bbox[2] / 2))
                if gap < 0.5 * max(o.bbox[2], last.bbox[2]):
                    if o.confidence > last.confidence:
                        kept[-1] = o
                    continue
            kept.append(o)
        ordered.extend(kept)
    text = "".join(o.class_name for o in ordered)
    if len(text) < 4:
        return None
    payload = {"text": text, "characters": len(ordered), "min_confidence": min(o.confidence for o in ordered)}
    return EventLog(payload=payload, evidence=Evidence(video_before_sec=2, video_after_sec=2))
'''

_READ = REF_A.split("    text = ")[0]  # everything up to the text assembly


def _make_b(tail):
    return (
        "STATE = {\"text\": None, \"pts\": 0}\nGAP_NS = 2000000000\n\n"
        + _READ + "    text = \"\".join(o.class_name for o in ordered)\n    if len(text) < 4:\n        return None\n" + tail
    )


REF_B = _make_b('''    pts = event.get("frame_pts_ns")
    if STATE["text"] == text and pts - STATE["pts"] <= GAP_NS:
        STATE["pts"] = pts
        return None
    STATE["text"] = text
    STATE["pts"] = pts
    payload = {"text": text, "characters": len(ordered), "min_confidence": min(o.confidence for o in ordered)}
    return EventLog(payload=payload, evidence=Evidence(video_before_sec=2, video_after_sec=2))
''')

REF_C = _make_b('''    pts = event.get("frame_pts_ns")
    if STATE["text"] == text and pts - STATE["pts"] <= GAP_NS:
        STATE["pts"] = pts
        return None
    STATE["text"] = text
    STATE["pts"] = pts
    payload = {"text": text, "mcno": "05"}
    try:
        response = tools.http.get("http-1", "/api/v1/machines/05/sizemark-ocr")
        if response.status_code == 200:
            data = response.json().get("data", {})
            if data.get("group2") and data.get("group3"):
                expected = data["group2"] + data["group3"]
                payload["expected"] = expected
                payload["match"] = expected.upper() == text.upper()
    except Exception as error:
        tools.logs.warning("threadline check failed: %s" % error)
    return EventLog(payload=payload, evidence=Evidence(video_before_sec=2, video_after_sec=2))
''')

USER_REPORTED = '''def main(event):
    if not event.models:
        return None
    for model_key, model_result in event.models.items():
        for obj in model_result.objects:
            if obj.class_name == 'character':
                return EventLog(payload={'class_name': obj.class_name, 'zone_id': obj.zone_id, 'track_id': obj.track_id})
    return None
'''


def selftest():
    bad = {
        "A": {
            "reported-by-user (class 'character', zone fields)": USER_REPORTED,
            "no sorting": REF_A.replace("sorted(row[1], key=lambda o: o.bbox[0])", "row[1]"),
            "no confidence filter": REF_A.replace("if o.confidence >= 0.5", "if True"),
            "no overlap removal": REF_A.replace("if gap < 0.5 * max(o.bbox[2], last.bbox[2]):", "if False:"),
            "no row grouping": REF_A.replace("abs(cy - rows[-1][0]) < 0.5 * o.bbox[3]", "True"),
            "uses track_id": REF_A.replace("o.class_name for o in ordered)", "o.class_name for o in ordered if o.track_id >= 0)"),
            "event.models attribute (crashes without models)": REF_A.replace('event.get("models")', "event.models"),
            "sets event_type": REF_A.replace("EventLog(payload=payload,", 'EventLog(event_type="sizemark.read", payload=payload,'),
            "while loop": REF_A.replace("    text =", "    while False:\n        pass\n    text =", 1),
            "imports requests": "import requests\n" + REF_A,
        },
        "B": {
            "no state (one event per frame)": REF_A,
            "state reset by an unreadable frame": REF_B.replace("    if len(text) < 4:\n        return None\n", "    if len(text) < 4:\n        STATE[\"text\"] = None\n        return None\n"),
            "gap measured in milliseconds": REF_B.replace("GAP_NS = 2000000000", "GAP_NS = 2000"),
            "never re-emits after a gap": REF_B.replace(" and pts - STATE[\"pts\"] <= GAP_NS", ""),
        },
        "C": {
            "treats the response as a dict": REF_C.replace('data = response.json().get("data", {})\n            if data.get("group2") and data.get("group3"):\n                expected = data["group2"] + data["group3"]', 'data = response["data"]\n            if True:\n                expected = data["group2"] + data["group3"]'),
            "no error handling": REF_C.replace("    try:\n        response", "    if True:\n        response").replace("    except Exception as error:\n        tools.logs.warning(\"threadline check failed: %s\" % error)\n", ""),
            "wrong mcno path": REF_C.replace("machines/05", "machines/5"),
            "wrong node key": REF_C.replace('"http-1"', '"http-2"'),
            "calls the API on every frame": REF_C.replace('    if STATE["text"] == text and pts - STATE["pts"] <= GAP_NS:\n        STATE["pts"] = pts\n        return None\n', '    response = tools.http.get("http-1", "/api/v1/machines/05/sizemark-ocr")\n'),
            "case-sensitive compare": REF_C.replace("expected.upper() == text.upper()", "expected == text"),
        },
    }
    refs = {"A": REF_A, "B": REF_B, "C": REF_C}
    failures = 0
    for req in ("A", "B", "C"):
        good = evaluate_code(refs[req], req)
        status = summarize(good)
        flag = "ok " if status["meets"] else "BAD"
        print("[%s] reference solution %s: contract %s, cases %s" % (flag, req, "ok" if status["contract_ok"] else "VIOLATIONS", status["all"]))
        if not status["meets"]:
            failures += 1
            for problem in good["contract"]:
                print("      contract:", problem)
            for name, message in good["cases"].items():
                if message:
                    print("      case:", name, "->", message)
        for label, code in bad[req].items():
            result = evaluate_code(code, req)
            caught = bool(result["contract"]) or any(result["cases"].values())
            print("   [%s] broken variant `%s` is %s" % ("ok " if caught else "BAD", label, "rejected" if caught else "ACCEPTED"))
            failures += 0 if caught else 1
    print("\nself-test", "PASSED" if not failures else "FAILED (%d problem(s))" % failures)
    return 1 if failures else 0


# ---------------------------------------------------------------------------------------------- main
def report_run(index, evaluation, meta):
    s = summarize(evaluation)
    print("\n--- run %d: %s | contract %s | core %s | all %s | %s" % (
        index, meta, "ok" if s["contract_ok"] else "VIOLATIONS", s["core"], s["all"],
        "MEETS the requirement" if s["meets"] else ("reads size marks, but misses part of the requirement" if s["reads"] else "does NOT read size marks reliably")))
    for problem in evaluation["contract"]:
        print("    contract:", problem)
    for name, message in evaluation["cases"].items():
        if message:
            print("    FAIL %s\n         %s" % (name, message))
    return s


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--req", choices=["A", "B", "C"], default="A")
    parser.add_argument("--base-url", default=os.environ.get("LOGIC_GENERATOR_BASE_URL", ""))
    parser.add_argument("--model", default=os.environ.get("LOGIC_GENERATOR_MODEL", "qwen3.8-27b"))
    parser.add_argument("--api-key", default=os.environ.get("LOGIC_GENERATOR_API_KEY", ""))
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--temperature", type=float, default=0.1)
    parser.add_argument("--max-tokens", type=int, default=2048)
    parser.add_argument("--timeout", type=int, default=180)
    parser.add_argument("--code-file", help="grade this Python file instead of calling the LLM")
    parser.add_argument("--out", help="write all results (code, warnings, failures) to this JSON file")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--show-prompt", action="store_true", help="print the system and user prompt and exit")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    if args.selftest:
        return selftest()
    if args.show_prompt:
        print("=== SYSTEM ===\n" + read_contract(args.req) + "\n=== USER ===\n" + REQUIREMENTS[args.req])
        return 0
    results = []
    if args.code_file:
        code = Path(args.code_file).read_text(encoding="utf-8")
        results.append({"code": code, "evaluation": evaluate_code(code, args.req)})
        report_run(1, results[0]["evaluation"], args.code_file)
    else:
        if not args.base_url:
            parser.error("--base-url (or LOGIC_GENERATOR_BASE_URL) is required; use --code-file or --selftest without an LLM")
        system, user = read_contract(args.req), REQUIREMENTS[args.req]
        for i in range(1, args.runs + 1):
            try:
                content, seconds, usage = call_llm(args.base_url, args.model, args.api_key, system, user,
                                                   args.temperature, args.timeout, args.max_tokens)
            except (urllib.error.URLError, TimeoutError, KeyError, ValueError) as error:
                print("\n--- run %d: LLM call failed: %s" % (i, error))
                results.append({"error": str(error)})
                continue
            code, explanation, warnings = extract_generation(content)
            if code is None:
                print("\n--- run %d: %.1fs | the answer is not the JSON object {code, explanation, warnings}" % (i, seconds))
                results.append({"raw": content, "evaluation": None})
                continue
            evaluation = evaluate_code(code, args.req)
            report_run(i, evaluation, "%.1fs, %s tokens" % (seconds, usage.get("completion_tokens", "?")))
            if warnings:
                print("    model warnings:", json.dumps(warnings, ensure_ascii=False))
            results.append({"code": code, "explanation": explanation, "warnings": warnings, "evaluation": evaluation, "seconds": seconds})
    graded = [r for r in results if r.get("evaluation")]
    if len(results) > 1 or not args.code_file:
        reads = sum(summarize(r["evaluation"])["reads"] for r in graded)
        meets = sum(summarize(r["evaluation"])["meets"] for r in graded)
        never_failed = [n for n in (graded[0]["evaluation"]["cases"] if graded else {})
                        if all(r["evaluation"]["cases"].get(n) is None for r in graded)]
        print("\n=== summary (requirement %s, %d run(s), %d graded) ===" % (args.req, len(results), len(graded)))
        print("reads size marks (contract ok, every core case passes): %d/%d" % (reads, len(results)))
        print("meets the requirement (every case passes):             %d/%d" % (meets, len(results)))
        if graded:
            print("cases passed in every graded run:                %d/%d" % (len(never_failed), len(graded[0]["evaluation"]["cases"])))
    if args.out:
        Path(args.out).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
        print("results written to", args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
