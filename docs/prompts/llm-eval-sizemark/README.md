# ทดสอบ LLM (qwen3.8-27b) เขียน logic ของ Workflow `sizemark ocr tl5`

คำถามที่ชุดนี้ตอบ: **LLM ที่ AI Service ใช้สร้างโค้ด (`LOGIC_GENERATOR_MODEL=qwen3.8-27b`) เขียน `main(event)` สำหรับงาน size mark
ได้ถูกต้องและปลอดภัยหรือไม่** ถ้าได้ ก็วางใจให้ผู้ใช้ปล่อยให้มันสร้าง logic ของ full system ได้ ถ้าไม่ได้ ก็รู้ว่าพลาดตรงไหน

## สิ่งที่ทดสอบ และสิ่งที่ไม่ได้ทดสอบ

| ทดสอบ | ไม่ได้ทดสอบ |
|---|---|
| LLM อ่านสัญญา (prompt จริงของระบบ) แล้วเขียน Python ที่ **ทำตามกติกา** (ฟังก์ชันเดียว ไม่มี while/import ต้องห้าม ไม่เดาคลาส/ฟิลด์) | ความแม่นของ OCR จากภาพจริง (นั่นเป็นของ model `ocr-sizemark` ไม่ใช่ LLM) |
| โค้ดที่ได้ **ทำงานถูก** กับเหตุการณ์จำลองที่รู้คำตอบ (เรียงตัวอักษร, กรองความมั่นใจ, ตัดซ้อนทับ, หลายบรรทัด, กันซ้ำ, เรียก Threadline) | การรันบน Edge จริง/DeepStream (ใช้ Edge ทดสอบต่างหาก) |
| ความ **นิ่ง**: รันหลายรอบ (sampling) แล้วดูว่าผ่านทุกรอบหรือไม่ | คุณภาพของ explanation/warnings (แสดงให้ดู แต่ไม่ตัดคะแนน) |

## ระดับความต้องการ (requirement) 3 ระดับ

ตรงกับที่ระบบจะทำเป็นขั้น ๆ (ตอนนี้อยู่ขั้น A/B: บันทึก event ทุกครั้งที่เจอ ส่วน C คือเทียบกับ Threadline ใน full system)

| ระดับ | งาน | Node ที่ใช้ |
|---|---|---|
| **A** | อ่านข้อความจากตัวอักษร แล้วบันทึก event **หนึ่งรายการต่อเฟรม** ที่อ่านได้ (ข้อความยาว ≥ 4) | Camera, Model `model-1`, Event `event-1` |
| **B** | เหมือน A แต่บันทึก **หนึ่งรายการต่อป้ายหนึ่งป้าย** (ข้อความเดิมต่อเนื่องห่างกัน ≤ 2 วินาที ถือเป็นป้ายเดียวกัน) ต้องจำสถานะข้ามเฟรม | เหมือน A (ไม่มี Variables node) |
| **C** | เหมือน B + เรียก Threadline `GET /api/v1/machines/05/sizemark-ocr` ประกอบ `expected` จาก `data.group2` + `data.group3` เทียบกับที่อ่านได้ ใส่ `expected`/`match` | เพิ่ม HTTP node `http-1` + Event schema (`text`, `mcno`, `expected`, `match`) |

ข้อความความต้องการภาษาไทยอยู่ใน `eval_sizemark.py` (`REQUIREMENTS`) ดูได้ด้วย
`python eval_sizemark.py --req B --show-prompt` (พิมพ์ทั้ง system prompt และข้อความที่ผู้ใช้พิมพ์)

## วิธีรัน 3 แบบ

### 1) สคริปต์ (วัดคุณภาพรอบแรกของ LLM แบบเทียบกันได้ — แนะนำ)

ใช้เฉพาะ Python มาตรฐาน ไม่ต้องติดตั้งอะไร ส่งคำขอแบบเดียวกับที่ AI Service ส่ง (`/chat/completions`, temperature 0.1,
ปิด thinking, บังคับ JSON, system = สัญญาจริง, user = ความต้องการ) ใช้ base URL/ชื่อโมเดลเดียวกับที่ตั้งใน AI Service
(`LOGIC_GENERATOR_BASE_URL`, `LOGIC_GENERATOR_MODEL`)

```bash
python eval_sizemark.py --base-url http://<host>:<port>/v1 --model qwen3.8-27b --req A --runs 5
python eval_sizemark.py --base-url ...                       --model qwen3.8-27b --req B --runs 5
python eval_sizemark.py --base-url ...                       --model qwen3.8-27b --req C --runs 5 --out result-c.json
# ถ้ามี API key:  --api-key ...  หรือ  LOGIC_GENERATOR_API_KEY=...
```

อ่านผลของแต่ละรอบ: `contract ok` (ตามกติกา), `core 12/12` (อ่านป้ายถูกในเคสพื้นฐาน), `all 18/18` (ครบตามความต้องการ),
และสรุปท้ายสุด `reads size marks` / `meets the requirement` / `cases passed in every graded run` ใช้ `--out` เก็บโค้ด
คำอธิบายและ warnings ของทุกรอบไว้อ่าน

### 2) ผ่านหน้าเว็บ AI_Platform (วัดผลปลายทางรวมการลองซ้ำและการตรวจของระบบ)

เปิดโปรเจกต์ Size Mark Detection → Workflow `sizemark ocr tl5` → แท็บ Generate Code → วางข้อความความต้องการระดับ A หรือ B
(ดูด้วย `--show-prompt`) แล้วกด Generate logic ระบบจะตรวจ contract + dry-run + ลองซ้ำให้ 1 ครั้งก่อนแสดงโค้ด
(ระดับ C ต้องเพิ่ม HTTP node และ Event schema ใน Workflow ก่อน ตาม `contracts/stage2_json.txt`)
แล้วคัดลอกโค้ดที่ได้ไปเป็นไฟล์ `.py` ตรวจต่อด้วย `python eval_sizemark.py --code-file answer.py --req B`

### 3) วางใน LLM ตัวไหนก็ได้ (เช่นแชต)

ใช้ `contracts/stage1_python.txt` (หรือ `stage2_python.txt`) เป็นข้อความแรก แล้วตามด้วยความต้องการ จากนั้นบันทึกคำตอบเป็นไฟล์
แล้วตรวจด้วย `--code-file`

> **หมายเหตุเรื่อง Threadline (2026-10-01):** stored procedure เปลี่ยน คอลัมน์ `text_result` หายไป endpoint จึงคืน `group1`/`group2`/`group3`
> (และ `DateCode`, `Shift`, `OrderINPUTDAY`) แยกกันโดยไม่ประกอบข้อความให้ ระดับ C จึงให้ workflow ประกอบ `expected = group2 + group3`
> (ไม่เอา `group1` ที่ดูเป็นรหัสเครื่อง/วัน/กะ) **นี่เป็นสมมติฐานของการทดสอบ** ต้องให้โรงงานยืนยันว่าป้ายยางพิมพ์อะไรจริง แล้วค่อยปรับกติกานี้
> ใน `REQUIREMENTS["C"]` และ `ok_body()`

## เหตุการณ์จำลองและสิ่งที่แต่ละเคสพิสูจน์

รูปแบบ event และ `bbox` (`[x, y, กว้าง, สูง]` ค่า normalized 0-1) ตรงกับสัญญา ตัวอักษรกว้าง 0.04 สูง 0.10 เว้นระยะ 0.05

| กลุ่ม | เคส | พิสูจน์ว่า |
|---|---|---|
| core | ป้ายสะอาด (ลำดับวัตถุสลับ), ลำดับกลับด้าน | เรียงตาม `bbox[0]` ไม่ใช่ตามลำดับที่ได้มา |
| core | ตัวอักษรมั่นใจต่ำ, ขอบเขต 0.5 / 0.49 | กรอง `>= 0.5` ถูกด้าน |
| core | วัตถุซ้อนทับตำแหน่งเดียวกัน | ตัดซ้ำ เหลือตัวที่มั่นใจสูงสุด (ไม่ได้ `W133813B`) |
| core | สองบรรทัด, ป้ายยาว 12 ตัว | จัดแถวบนลงล่างก่อน แล้วซ้ายไปขวา |
| core | ข้อความสั้นกว่า 4, ไม่มีวัตถุ, ไม่มี `models`, model key อื่น | ไม่บันทึก ไม่ล้ม (`event.get`, ไม่ใช่ `event.models`) |
| core | payload | มีคีย์ที่ขอ (`text`, `characters`, `min_confidence`) |
| per-frame (A) | 3 เฟรมเหมือนกัน → 3 event | ทำตามความต้องการ A |
| dedupe (B, C) | 5 เฟรมป้ายเดียว → 1 event; เว้น 3 วินาที → ป้ายใหม่; เว้นพอดี 2.0 → ป้ายเดิม, 2.2 → ใหม่ | จำสถานะข้ามเฟรม ใช้ `frame_pts_ns` หน่วยนาโนวินาทีถูก |
| dedupe | ข้อความเปลี่ยน → บันทึกทันที; เฟรมอ่านไม่ได้คั่นกลางไม่ล้างสถานะ | ตรรกะสถานะละเอียด |
| http (C) | ตรงกัน / ไม่ตรง / ตัวพิมพ์ต่าง | เรียก `tools.http.get("http-1", "/api/v1/machines/05/sizemark-ocr")` ถูก ใช้ `.json()` ของผลลัพธ์, ประกอบ `group2`+`group3`, เทียบไม่สนตัวพิมพ์ |
| http | 404, 401, 500, timeout, body ไม่ตรงรูปแบบ | ยังบันทึก event, ไม่ใส่ `expected`/`match`, **ไม่ล้ม** |
| http | 5 เฟรมป้ายเดียว → เรียก API 1 ครั้ง; เฟรมอ่านไม่ได้ → ไม่เรียก | ไม่เรียก API ทุกเฟรม |

นอกจากนี้ตรวจกติกาของสัญญาแบบสถิต (`ast`): ฟังก์ชันเดียว `main`, ไม่มี `while`/class/async/`range`/`iter`/`sleep`/dunder/`eval`/`getattr`,
import เฉพาะ allowlist, ไม่ตั้ง `event_type`, ไม่เทียบ `class_name` กับสตริงนอก 36 คลาส (เช่น `'character'` ที่เคยเจอ), ไม่ใช้ `track_id`
(tracking ปิดอยู่), ใช้ได้เฉพาะ `tools.logs.*` (และ `tools.http.get/post("http-1", ...)` ในระดับ C)

## การอ่านผล

- **`does NOT read size marks reliably`**: ล้มเคส core หรือผิดกติกา → LLM ตัวนี้ยังไม่พอสำหรับงานนี้ (หรือ prompt ต้องแก้ ดูหัวข้อถัดไป)
- **`reads size marks, but misses part of the requirement`**: อ่านถูก แต่พลาดเรื่องสถานะ/HTTP → ดูว่าพลาดเคสไหน มักแก้ได้ด้วยการเติมข้อความความต้องการ
- **`MEETS the requirement`** ในทุกรอบ (เช่น 5/5 ที่ระดับ B) → วางใจใช้ได้ในระดับนั้น ถ้าผ่านบางรอบ แปลว่าไม่นิ่ง ระบบจริงลองซ้ำให้ 1 ครั้ง
  จึงดูทั้งตัวเลขรอบแรก (สคริปต์) และผลปลายทาง (หน้าเว็บ) เปรียบเทียบกัน
- เมื่อผลต่ำ ให้ตรวจว่าเป็นความผิดของ LLM หรือของ prompt: ดูโค้ดที่ได้ใน `--out` ว่าตีความ contract ผิด หรือ contract เองไม่ได้บอก

## ช่องว่างของ prompt/ระบบที่เจอตอนเขียนชุดนี้ (ยังไม่ได้แก้ในผลิตภัณฑ์)

1. **ผลลัพธ์ของ `tools.http.get` ไม่ถูกบอกใน prompt** (เป็น `httpx.Response`: `.status_code`, `.json()`) LLM อาจเดาเป็น dict (`r["data"]`) แล้วพัง
   เคสระดับ C ตรวจเรื่องนี้โดยตรง (ตัวจำลองส่ง Response จริง) ถ้า LLM พลาดบ่อย ควรเพิ่มประโยคนี้ใน `writeTools` ของ `prompt.go`
2. **ไม่มี Variables node** ใน Workflow นี้ จึงเก็บสถานะข้ามเฟรม (ระดับ B/C) ได้เฉพาะตัวแปรระดับโมดูล แต่กติกาเขียนว่า "module-level constants are fine"
   (คลุมเครือว่ายอมให้ตัวแปรที่ถูกแก้ไขหรือไม่) ถ้า LLM ปฏิเสธ/เลี่ยง ควรเพิ่ม Variables node หรือปรับกติกาให้ชัด
   (ตัวตรวจนี้ยอมให้ dict ระดับโมดูลที่ถูกแก้ไข เพราะ Edge เรียก `main` ซ้ำในโปรเซสเดียว)
3. `Installed Workflow packages (importable): null` เมื่อไม่มีแพ็กเกจ (Go แปลง slice ว่างเป็น `null`) เป็นเรื่องเล็กแต่ทำให้ prompt ดูแปลก
4. ข้อความ `at least N <class>` ในความต้องการถูกตีความเป็น "จำนวนวัตถุ" โดยระบบ (กติกาข้อ 5) จึงเขียนความต้องการโดยเลี่ยงคำว่า "อย่างน้อย"
   ตอนพูดถึงความยาวข้อความ

## ข้อจำกัดของการตรวจ

- ผมตรวจชุดนี้ด้วย self-test (`python eval_sizemark.py --selftest`): โค้ดอ้างอิงผ่านทุกเคส (13/13, 18/18, 28/28) และโค้ดที่ผิดโดยตั้งใจ
  26 แบบ (ไม่เรียง, ไม่กรอง, ไม่ตัดซ้ำ, ใช้ `track_id`, `while`, `import requests`, ล้างสถานะเมื่อเจอเฟรมเสีย, หน่วยเวลาผิด, ปฏิบัติกับ Response เป็น dict ฯลฯ)
  ถูกปฏิเสธทั้งหมด และทดสอบเส้นทางเรียก LLM ด้วยเซิร์ฟเวอร์จำลอง (คำขอเหมือนของระบบจริง, อ่านคำตอบที่ห่อ Markdown ได้)
- **ยังไม่ได้รันกับ qwen3.8 จริง** (ผมไม่มี URL/สิทธิ์ของ LLM) ตัวเลขของโมเดลต้องให้คุณรันบนเครื่องที่เข้าถึง LLM ได้
- เหตุการณ์เป็นข้อมูลสังเคราะห์: ป้ายจริงอาจมีรูปแบบที่ต่างไป (เช่นช่องว่างระหว่างกลุ่มตัวอักษร ตัวอักษรกลับหัว)
  ถ้ามี event จริงที่บันทึกไว้ (`sizemark.read`) ส่งตัวอย่างมา ผมเพิ่มเป็นเคสได้
- สคริปต์**รันโค้ดที่ LLM สร้างบนเครื่องคุณ** ในตัวจำกัด (builtins จำกัด, import ตาม allowlist, จำกัด CPU/หน่วยความจำเมื่อ OS รองรับ)
  ไม่ใช่ sandbox ที่ปลอดภัยเต็มรูปแบบ ถ้าไม่ไว้ใจโมเดล ให้รันในเครื่อง/คอนเทนเนอร์ที่แยก

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `eval_sizemark.py` | ตัวทดสอบ: เรียก LLM, ตรวจกติกา, รันกับเหตุการณ์จำลอง, `--selftest`, `--code-file`, `--show-prompt` |
| `_runner.py` | ตัวรัน `main(event)` ในโปรเซสแยก จำลอง `EventLog`/`Evidence`/`tools` เหมือน Edge |
| `contracts/stage1_json.txt`, `stage1_python.txt` | system prompt จริงของระบบสำหรับ Workflow `sizemark ocr tl5` (ระดับ A/B): แบบ JSON (ที่ระบบส่ง) และแบบไฟล์ Python (AI coding guide) |
| `contracts/stage2_json.txt`, `stage2_python.txt` | เหมือนกันสำหรับ Workflow ที่เพิ่ม HTTP node `http-1` และ Event schema (ระดับ C) |

### สร้าง `contracts/` ใหม่เมื่อ prompt ของระบบเปลี่ยน

ไฟล์ใน `contracts/` เรนเดอร์จากโค้ดจริงของ `ai-service/internal/usecase/quicksetup` (ฟังก์ชัน `logicPrompt` กับ fixture `sizemarkDraft`
ใน `fixtures_test.go`; ระดับ C คือ fixture เดียวกันที่เพิ่ม HTTP node `http-1` และ `output_schema` ที่มี `text`, `expected`, `match`, `mcno`)
ถ้า prompt ใน `prompt.go` เปลี่ยน ให้เรนเดอร์ใหม่ด้วย test ชั่วคราวในแพ็กเกจนั้น (เขียนผลลงโฟลเดอร์ผ่านตัวแปร `EVAL_OUT`) แล้วลบ test ทิ้ง
