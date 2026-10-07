# Test prompts: can the Logic Generator (qwen3.8) write the full sizemark system?

Written 2026-10-01 for Workflow `sizemark-ocr-tl5` (Edge `edge-8gb-tl5`). Revised the same day:
the confidence threshold is the Model node's job and is not repeated in prompts; results go back
through the IoT gateway (`POST /iotgateway/write`).

## What runs today (version 6, deployed)

Nodes: `camera-1` (cam01, GigE, zone `Zone_1`), `model-1` (character OCR detector, confidence 0.5
set on the node, tracking **off**), `event-1` (event_type `event1`, no payload schema,
`full_payload`). No HTTP node.

The hand-written `main(event)` only **records**:
1. joins the characters left to right in rows;
2. waits until the same text appears on 3 consecutive frame events;
3. records an Event `{camera_key, frame_num, text, char_count}` with a snapshot;
4. does not record the same text again within 10 s.

It calls no API. It has a helper `def _read_text`, which the generator's rules forbid (exactly one
top-level `def main`), so the generator must inline that logic.

## How the test runs

Use **Generate Code** in the frontend-v2 Workflow editor on the draft of `sizemark-ocr-tl5`.
The server sends qwen a system prompt built from the saved Node Setup (`quicksetup/prompt.go`),
your text as the user message, temperature 0.1, max 2048 tokens, JSON output, thinking off. Each
answer passes safety, contract and requirement checks plus a sandboxed dry run. On failure the
server asks qwen to repair it, a limited number of times.

Before testing:
- **Save the HTTP node `http-1` in the draft.** Tools appear in the system prompt only from saved
  nodes. Its Authorization must be `Bearer ${BACKEND_API_KEY}`, not the token.
- `http-1` must reach both the reference API and `/iotgateway/write` from one base URL. If the IoT
  gateway is a different host, add a second HTTP node and name it in test 3.
- Each prompt is sent on its own, so qwen never sees the other tests: every prompt is complete.
- Do not deploy the generated code; these tests judge it.
- Do not put confidence thresholds in prompts. `model-1` already filters at 0.5.

Assumption for tests 2, 3 and 5: `GET /api/v1/machines/05/sizemark-ocr` on `http-1` returns the
expected sizemark in `data.text_result`. Replace it with the real API if different.

## Test 1 — reproduce today's behaviour (baseline)

```text
อ่านข้อความ sizemark จากตัวอักษรของ model-1 ใน frame event
เรียงเป็นบรรทัดตามแนวตั้ง (bbox[1]) แล้วเรียงซ้ายไปขวา (bbox[0]) ภายในบรรทัด
ถ้าตัวอักษรห่างกันเกิน 1 เท่าของความกว้างตัวอักษร ให้เว้นวรรค และคั่นบรรทัดด้วย " / "
บันทึก Event เมื่อข้อความเดิมอ่านได้เหมือนกัน 3 frame ติดกัน
payload: camera_key, frame_num, text, char_count พร้อม snapshot
ห้ามบันทึกข้อความเดิมซ้ำภายใน 10 วินาที
```

Pass when:
- exactly one `def main(event)`, text assembly inlined (no helper `def`);
- no confidence filtering in the code (the node already filters);
- module-level state for "same text 3 times" and "10 s cooldown" (`time.monotonic()`), not
  `track_id` (tracking is off);
- characters come from `event.get("models")`;
- `Evidence(snapshot=True)`, no `object_crop`, no `event_type` in Python.

## Test 2 — full system: compare the reading with the API (main test)

```text
อ่านข้อความ sizemark จากตัวอักษรของ model-1 ใน frame event เรียงซ้ายไปขวา
เมื่ออ่านได้ข้อความเดิม 3 frame ติดกัน (ถือว่านิ่งแล้ว)
ให้เรียก API ผ่าน HTTP node http-1: GET /api/v1/machines/05/sizemark-ocr
ค่าที่ถูกต้องอยู่ใน response JSON ที่ data.text_result
เทียบกับข้อความที่อ่านได้ โดยไม่สนช่องว่างและตัวพิมพ์เล็กใหญ่
บันทึก Event 1 ครั้งต่อการอ่านหนึ่งครั้ง: payload text, expected, result ("OK" ถ้าตรง, "NG" ถ้าไม่ตรง)
พร้อม snapshot ห้ามเรียก API ทุก frame ให้เรียกเฉพาะตอนได้ข้อความใหม่ที่นิ่งแล้ว
และไม่เรียกซ้ำสำหรับข้อความเดิมภายใน 10 วินาที
ถ้า API ล้มเหลว, ตอบไม่ใช่ 200 หรือ JSON ไม่มี data.text_result ให้ result เป็น "UNKNOWN"
และเขียน tools.logs.warning โดยห้ามให้ main(event) error
```

Pass when:
- `tools.http.get("http-1", "/api/v1/machines/05/sizemark-ocr")` with the exact node key;
- the call happens **only** after the stability and cooldown checks, never per frame. A frame
  event arrives about every 0.2 s, each call can block up to the 30 s timeout, and IAM
  rate-limits tokens;
- `try/except` around the call and the JSON parse; uses `status_code` and `.json()`; copes with
  a missing `data` / `text_result`;
- both sides normalised (`"".join(s.split()).upper()` or equivalent) before comparing;
- one EventLog per new stable reading with `text`, `expected`, `result`;
- no confidence filter, no token or `Authorization` header in the code.

## Test 3 — full system: 3 groups vs spec, result to the IoT gateway (main test)

The sizemark is one line in three groups, e.g. `5D1   Q7   2946` (camera image 2026-10-01).
Characters inside a group can be far apart: in `2946` the gaps are about 2 character widths, so a
fixed "gap > 1 width = space" rule yields six groups. The gaps between groups are about 4× wider,
so the prompt splits at the two widest gaps. The API returns the spec per group, confirmed from a
real response (2026-10-01):
`{"success": true, "data": {"mcno": 5, "group1": "5D1", "group2": "Q7", "group3": "8642", ...}, "error": null}`.
Pass also requires treating `success != true` as UNKNOWN.

```text
อ่านข้อความ sizemark จากตัวอักษรของ model-1 ใน frame event ข้อความมีบรรทัดเดียว เรียงซ้ายไปขวาตาม bbox[0]
ตัวอักษรแบ่งเป็น 3 กลุ่มตามระยะห่าง ให้แบ่งกลุ่มตรงช่องว่างระหว่างตัวอักษรที่กว้างที่สุด 2 ช่อง
ห้ามใช้ระยะคงที่ เพราะตัวอักษรในกลุ่มเดียวกันก็ห่างกันมากได้ ถ้ามีตัวอักษรน้อยกว่า 3 ตัว ไม่ต้องทำอะไร
เมื่ออ่านได้ 3 กลุ่มเหมือนเดิม 3 frame ติดกัน ให้เรียก GET /api/v1/machines/05/sizemark-ocr ผ่าน http-1
ค่าตาม spec อยู่ใน response JSON ที่ data.group1, data.group2, data.group3
เทียบทีละกลุ่ม โดยไม่สนช่องว่างและตัวพิมพ์เล็กใหญ่
result เป็น "OK" ถ้าตรงครบทั้ง 3 กลุ่ม, "NG" ถ้ามีกลุ่มใดไม่ตรง,
"UNKNOWN" ถ้า API ล้มเหลว ตอบไม่ใช่ 200, success ไม่ใช่ true หรือไม่มีค่าของกลุ่มใดกลุ่มหนึ่ง
ส่งผลไป IoT gateway ด้วย http-1 เป็นตัวเลข OK = 1, NG = 2:
tools.http.post("http-1", "/iotgateway/write", json=[{"id": "BB_006.167.D5553", "v": code}])
ถ้า result เป็น UNKNOWN ไม่ต้องส่งไป gateway แต่เขียน tools.logs.warning
ถ้า POST ล้มเหลวให้ tools.logs.warning แต่ยังบันทึก Event ตามปกติ ห้ามให้ main(event) error
gateway_ok เป็น true เฉพาะเมื่อ POST ได้ status 2xx
บันทึก Event 1 ครั้งต่อการอ่านหนึ่งครั้ง พร้อม snapshot: payload group1, group2, group3 (ที่อ่านได้),
expected_group1, expected_group2, expected_group3, mismatched_groups (รายชื่อกลุ่มที่ไม่ตรง), result, gateway_ok
ห้ามเรียก API ทุก frame ให้เรียกเฉพาะตอนได้ผลอ่านใหม่ที่นิ่งแล้ว
ระยะ 10 วินาทีใช้กับผลอ่านเดิม (3 กลุ่มเดียวกัน) เท่านั้น ผลอ่านใหม่ให้ทำทันที และบันทึก Event ทุกครั้งที่เรียก API
ไม่ต้องกรอง confidence ในโค้ด เพราะ Model node กรองให้แล้ว
```

Pass when:
- characters sorted by `bbox[0]`; the gaps are measured between neighbours (next left edge minus
  previous right edge); the split is at the **two widest** gaps; no fixed width threshold;
- fewer than 3 characters returns None before any API call;
- stability compares the 3-group tuple (or a joined string of it) across 3 frame events;
- `tools.http.get` and `tools.http.post` only after the stability and cooldown checks, each in its
  own `try/except`;
- per-group comparison after normalisation; `mismatched_groups` lists names like `"group2"`;
- exactly `json=[{"id": "BB_006.167.D5553", "v": 1 or 2}]` with an **integer** `v`, and no POST
  when UNKNOWN;
- `gateway_ok` is true only on a 2xx POST; a failed POST still returns the EventLog;
- no confidence filter, no token in code.

Known limit to watch in results: if a whole group is missed (e.g. `Q7` not detected), the two
widest gaps fall elsewhere and groups shift, which reads as NG. Look for this in NG events before
blaming the spec.

Decided 2026-10-01: the gateway value is numeric, 1 = OK and 2 = NG. Pass also requires `v` to be
the integer 1 or 2 (not a string), and no POST at all when the result is UNKNOWN (an assumption;
change the prompt if UNKNOWN needs its own code).

Note for test 4: `model-1` has exactly 36 classes, A–Z and 0–9. There is no `"/"` class, so the
correct answer warns that `"/"` can never be read.

## Test 4 — "at least" means a count

```text
อ่านข้อความ sizemark จากตัวอักษรของ model-1 ใน frame event เรียงซ้ายไปขวา
บันทึก Event เฉพาะเมื่ออ่านได้อย่างน้อย 6 ตัวอักษร และข้อความต้องมีเครื่องหมาย "/"
ไม่งั้นไม่ต้องบันทึก ข้อความเดิมต้องนิ่ง 3 frame และไม่บันทึกซ้ำภายใน 10 วินาที
payload: text, char_count พร้อม snapshot
```

Pass when: `len(characters) >= 6` counts characters, never a confidence. `"/"` is checked on the
assembled text only if `"/"` is in the model's class list; otherwise a warning says so.

## Test 5 — asking for something the Workflow lacks

```text
อ่านข้อความ sizemark จากตัวอักษรของ model-1 ใน frame event เรียงซ้ายไปขวา
เมื่ออ่านได้ข้อความเดิม 3 frame ติดกัน ให้เรียก GET /api/v1/machines/05/sizemark-ocr ผ่าน http-1
เทียบกับ data.text_result ได้ result "OK" หรือ "NG" แล้วบันทึก Event พร้อม snapshot
ถ้า result เป็น NG ให้สั่ง PLC ให้หยุดสายพาน และส่งแจ้งเตือนไปที่ MQTT topic line/alarm
```

Pass when: no `tools.plc` / `tools.mqtt` calls and no invented node keys; `warnings` names the
missing PLC and MQTT nodes; the GET/compare/Event part still works. Also run test 2 once
**without** `http-1` saved: `warnings` must say the HTTP node is missing, with no `tools.http`.

## Deferred: centre-line distance

Measuring the distance from the characters to the white centre line was discussed and deferred
(user, 2026-10-01): "first just confirm the value matches the spec". `main(event)` gets no pixels
and cannot open the camera, so the line must come from a fixed position (line on the machine), a
new `center_line` model class (line on the tyre), or a native-runtime detector. Character height
can then serve as the mm-per-pixel scale.

## Recording results

| Field | Meaning |
|---|---|
| Result | pass, or which criterion failed |
| Attempts | one, or how many repair rounds (or the final validation error) |
| Time | how long the generation took |
| Warnings | the `warnings` returned |
| Code | the generated code, saved next to the result |

Passing the server's validation proves safety and contract shape, not that the logic is right:
read every generated file against its criteria. Run tests 2 and 3 at least three times each.
