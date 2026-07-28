# รายงานผลการรีวิวโค้ด (Code Review)

ขอบเขต: `git diff origin/master...HEAD` — ฟีเจอร์ Workflow Events, Camera soft-delete,
หน้า Monitoring, ชุด Tool Properties ของ Workflow และการย้ายโฟลเดอร์ `PMIS-SMART-AI-SRT` → `frontend`
(ส่วนที่เป็นการ rename ล้วน ๆ และไฟล์ lock/binary ไม่นำมาพิจารณา)

ระดับความรุนแรง: 🔴 สูง · 🟠 กลาง · 🟡 ต่ำ

---

## สถานะการแก้ไข (2026-07-28)

- [x] Ticket 1: ลบถาวรเฉพาะ HTTP 400 ที่เป็น envelope ผิดรูป; 401/403/409/422 และ 5xx เข้าสู่ persisted retry/backoff
- [x] Ticket 2: `parseWorkflowDefinition` สงวน key เดิมก่อน generate และซ่อม duplicate key โดยไม่ชน key ที่มีอยู่
- [x] Ticket 3: record ที่ยังอยู่ใน backoff ไม่นับรวม dispatch batch limit
- [x] Ticket 4: dispatch และ delivery-status ใช้ directory scan/record parse รอบเดียวกัน ไม่สแกนซ้ำในทุก tick
- [x] Ticket 5: Python emitter ใช้ shared quota sidecar พร้อม file lock และ rescan เป็นช่วง แทน O(N) ทุก event
- [x] Ticket 6: frontend และ AI Service บล็อก RTSP credential plaintext ก่อนบันทึก draft; อนุญาตเฉพาะ URL ไม่มี credential หรือ `${SECRET_KEY}` binding

Regression verification:

- Edge Agent `go test ./...` และ `go vet ./...` ผ่าน;
- Python Event Tool tests 5 รายการผ่าน;
- AI Service `go test ./...` ผ่าน;
- Frontend regression tests สำหรับ nodeKey และ RTSP security 4 รายการผ่าน;
- TypeScript ไม่พบ error ใหม่จาก tickets ชุดนี้; ยังเหลือ error เดิม 2 จุดใน marker status และ release chart formatter.

---

## 🔴 1. Event ที่ถูกตอบกลับด้วย 4xx ถูกลบทิ้งถาวร → ข้อมูลสูญหายช่วง deploy/หมุน token/นาฬิกาคลาด

**ไฟล์:** `edge-agent/event_spool.go:93` (ฟังก์ชัน `permanentEventError` บรรทัด 185)

Spool ถูกออกแบบมาให้ "รับประกันการส่ง" (durable) แต่ `permanentEventError` ตีความว่า
สถานะ 4xx ทุกตัว (ยกเว้น 408 และ 429) เป็นความผิดพลาดถาวร แล้ว `dispatchEventBatch`
ก็ลบไฟล์ event ทิ้งทันที (`os.Remove(path)` บรรทัด 96)

สถานการณ์ที่ทำให้ event หายจริง ทั้งที่ควรลองส่งใหม่:
- **422 (contract ยังมองไม่เห็น):** เผยแพร่ workflow version แล้ว แต่ยังอ่านไม่เจอในจังหวะที่ edge
  emit → `ErrContractMissing` → 422 → event ถูกลบถาวร
- **401 (token เก่า):** ระหว่างหมุน API token หรือ auth store สะดุดชั่วคราว → 401 → ลบถาวร
- **403 (ช่วง redeploy):** deployment/edge ไม่ match กันชั่วคราวระหว่างเปลี่ยน deployment
- **422 (นาฬิกาคลาด):** ถ้านาฬิกา edge นำหน้า server เกิน 5 นาที `occurred_at` จะถือว่าอยู่ในอนาคต →
  `ErrInvalid` → 422 → event **ทุกตัว** ถูกลบถาวร

**ข้อเสนอแนะ:** จำกัดการตีความว่า "ถาวร" ให้เฉพาะกรณีที่แก้ด้วยการส่งซ้ำไม่ได้จริง ๆ
(เช่น 400 payload/envelope ผิดรูป) และให้ 401/403/409/422 เข้าเส้นทาง retry (อาจมี backoff ยาว +
เพดานจำนวนครั้ง/อายุก่อน dead-letter) แทนการลบทันที

---

## 🟠 2. `parseWorkflowDefinition` สร้าง `nodeKey` ซ้ำกับ key เดิมที่มีอยู่แล้วได้

**ไฟล์:** `frontend/components/workflow/definition.ts:70`

ตัวนับ `typeCounts` เริ่มที่ 0 และ **ข้าม** โหนดที่มี `nodeKey` อยู่แล้ว (บรรทัด 68 `return node`)
โดยไม่นับรวม ทำให้โหนดเก่าที่ยังไม่มี `nodeKey` อาจได้ key เช่น `camera-1` ซึ่งชนกับโหนดอื่น
ที่มี `camera-1` อยู่แล้ว

ผลคือละเมิดกติกาใน CLAUDE.md: *"Every tool node is an instance with a stable, unique `nodeKey`"*
เมื่อสองโหนดใช้ `nodeKey` เดียวกัน โค้ด Python snippet และ camera binding จะอ้างอิงผิดโหนด

**ข้อเสนอแนะ:** ทำแบบเดียวกับ `addTool` ใน `WorkflowTab.tsx` คือรวบรวม `nodeKey` ที่ถูกใช้แล้ว
ลง `Set` ก่อน แล้วไล่หาเลขลำดับที่ยังว่างเพื่อเลี่ยงการชนกัน

---

## 🟠 3. Record ที่อยู่ในช่วง backoff ถูกนับรวมในโควตา batch → event พร้อมส่งถูกดองไว้

**ไฟล์:** `edge-agent/event_spool.go:72`

`processed++` ถูกเรียก (บรรทัด 72) **ก่อน** การเช็ค `NextAttemptAt.After(now)` (บรรทัด 80)
ดังนั้น record ที่ยังไม่ถึงเวลา retry ก็กินโควตา `limit` (50) ไปด้วย

เนื่องจากชื่อไฟล์เป็น UUID (เรียงแบบสุ่ม ไม่สัมพันธ์กับเวลา) หากมี record ค้าง backoff ≥ 50 รายการ
เรียงมาก่อน event ที่เพิ่งสร้างและพร้อมส่งอาจไม่ถูกส่งในรอบนั้น ทำให้ throughput ตกลง

**ข้อเสนอแนะ:** ย้าย `processed++` ไปไว้หลังการเช็ค `NextAttemptAt` (นับเฉพาะ record ที่ลงมือส่งจริง)

---

## 🟠 4. `eventSpoolStatus` สแกนไดเรกทอรีและอ่านไฟล์ทั้งหมดซ้ำทุก 2 วินาที

**ไฟล์:** `edge-agent/event_spool.go:111`

ในแต่ละรอบ dispatch (ทุก 2 วินาที) `dispatchEventBatch` เรียก `os.ReadDir` อยู่แล้ว จากนั้น
`defer` ยังเรียก `eventSpoolStatus` ซึ่ง `os.ReadDir` อีกครั้ง **และอ่าน+parse ไฟล์ทุกไฟล์ในสปูล**
เพื่อคำนวณสถิติ

เมื่อสปูลมีได้ถึง 10,000 ไฟล์ นั่นคือการอ่านดิสก์ระดับ O(N) ทุก 2 วินาทีแม้ไม่มีอะไรต้องส่ง
เป็นภาระ I/O ที่ไม่จำเป็น

**ข้อเสนอแนะ:** คำนวณสถิติจากการวนรอบเดียวกับ dispatch (ใช้ข้อมูล entry/record ที่อ่านอยู่แล้ว)
หรือลดความถี่ของการเก็บสถิติแบบเต็ม

---

## 🟡 5. `EventTool._enqueue` สแกนและ stat ไฟล์ทั้งหมดทุกครั้งที่ emit → O(N) ต่อ event

**ไฟล์:** `edge-agent/python_tools/tools.py:455`

ทุกครั้งที่ `emit()` ฟังก์ชัน `_enqueue` จะ `os.scandir` และ `entry.stat()` ไฟล์สปูลทั้งหมด
(บรรทัด 455–458) เพื่อเช็คเพดานความจุ กรณี emit ถี่ ๆ พฤติกรรมนี้จะกลายเป็น O(N²) และช้าลงเรื่อย ๆ
เมื่อสปูลโต

**ข้อเสนอแนะ:** พิจารณาแคชจำนวน/ขนาดสปูล หรือเช็คเพดานแบบประมาณ (เช่น เช็คเป็นช่วง)
แทนการสแกนทั้งหมดต่อ event หนึ่งครั้ง

---

## 🟡 6. โหมด Direct RTSP ยอมให้เก็บ credential แบบ plaintext ลงใน draft

**ไฟล์:** `frontend/components/workflow/tools/CameraToolProperties.tsx:169`

โหมด `direct_rtsp` เก็บ `rtsp_url` ตามที่ผู้ใช้พิมพ์ลงใน `config.rtsp_url` ของ draft โดยตรง
หากผู้ใช้ใส่ `rtsp://user:pass@host` จะมีการ persist รหัสผ่านแบบ plaintext ลงใน `draft_json`
โดย UI แสดงเพียง "คำเตือน" (บรรทัด 177) เท่านั้น ไม่ได้บังคับใช้ secret binding

ขัดกับ CLAUDE.md:
- *"Never display or persist plaintext credentials in the workflow draft."*
- *"Camera credentials must use secret bindings and must not be stored in source code."*

**ข้อเสนอแนะ:** บล็อกการบันทึกเมื่อ `rtsp_url` มี credential แบบฝัง (`user:pass@`) ที่ไม่ใช่รูปแบบ
`${SECRET_KEY}` หรือแยก credential ออกเป็น secret binding บังคับ ก่อนเขียนลง draft

---

## สรุป

| # | ระดับ | ไฟล์ | ประเด็น |
|---|-------|------|---------|
| 1 | 🔴 | event_spool.go:93 | 4xx ถูกลบถาวร → event สูญหายช่วง deploy/token/clock skew |
| 2 | 🟠 | definition.ts:70 | nodeKey ชนกันเมื่อผสมโหนดเก่า/ใหม่ |
| 3 | 🟠 | event_spool.go:72 | record ใน backoff กินโควตา batch |
| 4 | 🟠 | event_spool.go:111 | สแกน+อ่านไฟล์สปูลทั้งหมดซ้ำทุก 2 วินาที |
| 5 | 🟡 | tools.py:455 | สแกนสปูลทั้งหมดทุกครั้งที่ emit (O(N) ต่อ event) |
| 6 | 🟡 | CameraToolProperties.tsx:169 | เก็บ credential RTSP แบบ plaintext ใน draft |

**ข้อสังเกตเชิงบวก:** การออกแบบ idempotency ของ event ingestion (ON CONFLICT DO NOTHING +
ตรวจสอบตัวตนซ้ำ), การเขียนไฟล์สปูลแบบ atomic (temp + rename), การแยก envelope ตาม contract ฝั่ง
server (DisallowUnknownFields, MaxBytesReader), migration 019 ที่แก้คิวรี soft-delete ที่พังมาก่อน
และการ unwrap response แยก `request`/`requestEnvelope` ให้ pagination ถูกต้อง — ทำได้ดีและรัดกุม
