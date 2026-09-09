# GigE camera checkpoint

ใช้รายการนี้ตรวจทีละขั้นก่อนแจ้งว่า Apply หรือ preview ใช้งานไม่ได้

## ขอบเขตปัจจุบัน

ตอนนี้ Edge รองรับ GigE/MVS แค่ระดับ **ตั้งค่ากล้อง** เท่านั้น: discover, `Read from
camera`, `Apply to camera`, `Reset` และ `Live preview` (WebRTC) บนหน้าเว็บพอร์ต 9090

**สถาปัตยกรรม:** discover/read/apply/preview ทั้งหมดรันใน native `ai-edge-ingest-manager`
(C++) — ไม่มี Python แล้ว กล้องถูกเปิดโดย process เดียว thread เดียว จึงไม่มี race
`0x80000203` ระหว่าง preview กับ apply. edge-agent คุยกับ runtime ผ่าน NDJSON;
preview เป็น WebRTC (media Edge→browser ตรง, Agent relay แค่ SDP/ICE ผ่าน SSE)

ต้องเปิด **`SINGLE_INGEST_V2=true`** — ถ้าปิด หน้า GigE จะได้ HTTP 503 และต้องมี MVS SDK
ที่ `/opt/MVS`

ยัง **ไม่ได้ต่อเข้า data plane** — Workflow ที่ published แล้วอ้าง Camera Key ของกล้อง GigE
จะ error `camera_key ... is not configured on this Edge` เพราะ single-ingest/DeepStream กับ
evidence buffer ยังรับเฉพาะ RTSP ต้องทำ MVS→single-ingest bridge ก่อน ระหว่างนี้ heartbeat
รายงานกล้อง GigE เป็นสถานะ `configured`

## 1. Network และกล้อง

- [ ] กล้องเปิดอยู่และสาย/PoE เชื่อมต่อเรียบร้อย
- [ ] กล้องอยู่ subnet เดียวกับ NIC ของ Edge (ตัวอย่าง `10.10.10.2` และ `10.10.10.51`)
- [ ] ไม่มี IP ซ้ำกับอุปกรณ์อื่น
- [ ] หยุดโปรแกรม MVS/จับภาพอื่นก่อนทดสอบ เพราะ Edge เปิดกล้องแบบ Exclusive

## 2. MVS discovery

- [ ] กด `Scan connected GigE cameras`
- [ ] พบ Model, Serial Number และ Device IP ถูกต้อง
- [ ] ถ้าไม่พบ ให้ตรวจ MVS SDK, `LD_LIBRARY_PATH`, NIC และ firewall ก่อน

## 3. Camera configuration

- [ ] Source เป็น `GigE / MVS`
- [ ] Camera Key ไม่ซ้ำ และเป็น key ที่ workflow ใช้อยู่
- [ ] Serial Number และ Device IP มาจาก discovery ไม่พิมพ์เดาเอง
- [ ] กด `Read from camera` เพื่ออ่านค่าจริงก่อนแก้ไข
- [ ] ตรวจ Exposure, Gain, FPS, Pixel Format และ Flip บนหน้าจอ
- [ ] Crop/ROI: กด `Draw on preview` แล้วลากกรอบบนภาพสด ไม่ต้องพิมพ์ pixel เอง — Edge จะ snap
      ให้ตรง increment ของกล้องตอน Apply; กด `Full frame` เพื่อคืนเต็มเซ็นเซอร์
- [ ] ROI ของ GigE เป็นสี่เหลี่ยมเสมอ ถ้ากล้องเอียง/ต้องการรูปทรงอื่น ให้ crop กว้าง ๆ ไว้ก่อน
      แล้วไปกำหนด zone รูป polygon ใน workflow แทน

## 4. Apply flow

- [ ] กด `Save Settings` ก่อน Apply เพื่อบันทึกค่าปัจจุบันลง Edge
- [ ] กด `Apply to camera`
- [ ] ผลลัพธ์ต้องมี `applied` และ `warnings` ว่าง หรือยอมรับ warning ที่เกิดจาก feature ไม่รองรับ
- [ ] ถ้าเจอ `exit status 1` ให้ใช้รายละเอียด MVS ที่แสดงใน toast ตรวจต่อ

## 5. Preview และ reset

- [ ] กด `Live preview` เห็นภาพจริงจากกล้อง
- [ ] หลังเปลี่ยนค่า ให้ปิด preview ก่อน Apply หากกล้องถูกล็อกอยู่
- [ ] ใช้ `Reset image settings` เมื่อต้องการคืน Auto exposure/gain, full-frame ROI และปิด flip
- [ ] กด `Read from camera` อีกครั้งเพื่อยืนยันค่าที่กล้องใช้อยู่จริง

## 6. Edge service

- [ ] `edge-agent` อยู่สถานะ active
- [ ] เปิดหน้าเว็บที่พอร์ต 9090 ได้
- [ ] กล้องยังถูกแสดงเป็น `configured` ใน status
- [ ] หลัง restart ให้ตรวจ config ว่า Camera Key และ GigE identity ยังอยู่ครบ

## เก็บข้อมูลเมื่อแจ้งปัญหา

แนบข้อมูลเหล่านี้โดยไม่ส่ง password/token:

- ข้อความ toast ล่าสุดจากหน้าเว็บ
- Model, Serial Number, Device IP และ NIC IP
- ขั้นตอนที่กดก่อนเกิดปัญหา (`Read`, `Apply`, `Reset` หรือ `Preview`)
- ค่า config ที่ตั้งไว้ (ยกเว้น credentials)
