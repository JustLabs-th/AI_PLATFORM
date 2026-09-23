เข้าใจแล้วครับ — คุณจะไปนั่งหน้าเครื่องแล้วเปิด /opt/MVS/bin/MVS (GUI) เองเพื่อเช็ค/ตั้งค่า GevSCPSPacketSize และ GevSCPD (packet size / inter-packet delay) ที่น่าจะเป็นสาเหตุของ fps ต่ำที่เราคุยกันไป

ระหว่างนี้ยังมีค้างอยู่ 2 เรื่อง:

1. Production edge-agent ยังหยุดอยู่ (ตั้งแต่ตอนดึงค่ากล้องมาดู) — ต้องการให้ผมสั่ง start กลับเลยไหม หรือรอให้คุณเช็ค/แก้ค่าใน GUI เสร็จก่อนแล้วค่อย start
2. Diagnostic build ที่เหลืออยู่ใน /home/edge/build/deepstream-runtime-refactor-test/ — จะเก็บไว้เผื่อใช้ต่อ หรือให้ลบทิ้ง

✻ Baked for 6s · done 4:45 PM

> ผมต้อง set อะไรบ้างให้กล้องมันวิงได้ถึง 23 fps

เช็คลิสต์ตั้งค่าใน MVS GUI ให้กล้องวิ่งได้ 23fps จริง

จากข้อมูลที่ดึงมา (exposure=42.66ms, AcquisitionFrameRateEnable=false, TriggerMode=Off) กล้อง "พร้อม" 23fps ในทางทฤษฎีแล้ว แต่มีคอขวดที่ network/GigE streaming layer ต้องเช็ค 3 จุดหลัก:

1. Inter-Packet Delay (สาเหตุที่น่าจะใช่ที่สุด)

- หา node GevSCPD (Inter-Packet Delay) ใน tab Transport Layer / GigEVision
- ถ้าเป็นค่าสูง (หลักพัน-หมื่น) → นี่คือตัวหน่วงหลัก ลดลงให้เหลือ 0 หรือค่าต่ำสุดที่ยังไม่มี packet loss (ถ้ามีกล้องเดียวบน NIC นี้ ตั้ง 0 ได้เลย)

2. Packet Size

- หา node GevSCPSPacketSize
- ใน MVS GUI ปกติจะมีปุ่ม "Optimal Packet Size" / "Detect Optimal Packet Size" — กดปุ่มนี้ก่อน มันจะ auto-negotiate ตาม MTU ของ NIC จริง
- ถ้า NIC (10.10.10.54) ตั้ง MTU ปกติ 1500 → packet size ควรอยู่แถว ~1500 (ไม่ใช่ jumbo 9000) ถ้าตั้ง jumbo (9000) ไว้ในกล้องแต่ NIC ไม่รองรับ jumbo frame → packet loss/resend หนักมาก ทำให้ fps ตกฮวบแบบที่เจอ

3. เช็ค NIC MTU บนตัว Jetson ให้ตรงกับกล้อง

บนเครื่องจริง (นั่งหน้าเครื่อง หรือ terminal อื่น):
ip link show | grep -A1 10.10.10.54
ถ้า MTU ไม่ตรงกับ Packet Size ที่ตั้งในกล้อง ต้องปรับให้ตรงกัน (แนะนำ: ถ้าอยาก throughput สูงสุดจริง ให้ตั้ง jumbo frame ทั้งคู่ — ip link set <iface> mtu 9000 ฝั่ง NIC + ตั้ง packet size ~8192 ฝั่งกล้อง)

4. หลังปรับ packet/delay แล้ว ค่อยเปิด frame rate limit

- AcquisitionFrameRateEnable = true
- AcquisitionFrameRate = 23 (หรือค่าที่ต้องการ ไม่เกิน resulting ma

> เดียวเราไปเป็น GUI ที่เครื่องเอง

เข้าใจแล้วครับ — คุณจะไปนั่งหน้าเครื่องแล้วเปิด /opt/MVS/bin/MVS (GUI) เองเพื่อเช็ค/ตั้งค่า GevSCPSPacketSize และ GevSCPD (packet size / inter-packet delay)
ที่น่าจะเป็นสาเหตุของ fps ต่ำที่เราคุยกันไป

ระหว่างนี้ยังมีค้างอยู่ 2 เรื่อง:

1. Production edge-agent ยังหยุดอยู่ (ตั้งแต่ตอนดึงค่ากล้องมาดู) — ต้องการให้ผมสั่ง start กลับเลยไหม หรือรอให้คุณเช็ค/แก้ค่าใน GUI เสร็จก่อนแล้วค่อย start
2. Diagnostic build ที่เหลืออยู่ใน /home/edge/build/deepstream-runtime-refactor-test/ — จะเก็บไว้เผื่อใช้ต่อ หรือให้ลบทิ้ง

✻ Baked for 6s · done 4:45 PM

> ผมต้อง set อะไรบ้างให้กล้องมันวิงได้ถึง 23 fps

เช็คลิสต์ตั้งค่าใน MVS GUI ให้กล้องวิ่งได้ 23fps จริง

จากข้อมูลที่ดึงมา (exposure=42.66ms, AcquisitionFrameRateEnable=false, TriggerMode=Off) กล้อง "พร้อม" 23fps ในทางทฤษฎีแล้ว แต่มีคอขวดที่ network/GigE streaming layer ต้องเช็ค 3 จุดหลัก:

1. Inter-Packet Delay (สาเหตุที่น่าจะใช่ที่สุด)

- หา node GevSCPD (Inter-Packet Delay) ใน tab Transport Layer / GigEVision
- ถ้าเป็นค่าสูง (หลักพัน-หมื่น) → นี่คือตัวหน่วงหลัก ลดลงให้เหลือ 0 หรือค่าต่ำสุดที่ยังไม่มี packet loss (ถ้ามีกล้องเดียวบน NIC นี้ ตั้ง 0 ได้เลย)

2. Packet Size

- หา node GevSCPSPacketSize
- ใน MVS GUI ปกติจะมีปุ่ม "Optimal Packet Size" / "Detect Optimal Packet Size" — กดปุ่มนี้ก่อน มันจะ auto-negotiate ตาม MTU ของ NIC จริง
- ถ้า NIC (10.10.10.54) ตั้ง MTU ปกติ 1500 → packet size ควรอยู่แถว ~1500 (ไม่ใช่ jumbo 9000) ถ้าตั้ง jumbo (9000) ไว้ในกล้องแต่ NIC ไม่รองรับ jumbo frame → packet loss/resend หนักมาก ทำให้ fps ตกฮวบแบบที่เจอ

3. เช็ค NIC MTU บนตัว Jetson ให้ตรงกับกล้อง

บนเครื่องจริง (นั่งหน้าเครื่อง หรือ terminal อื่น):
ip link show | grep -A1 10.10.10.54
ถ้า MTU ไม่ตรงกับ Packet Size ที่ตั้งในกล้อง ต้องปรับให้ตรงกัน (แนะนำ: ถ้าอยาก throughput สูงสุดจริง ให้ตั้ง jumbo frame ทั้งคู่ — ip link set <iface> mtu 9000 ฝั่ง NIC + ตั้ง packet size ~8192 ฝั่งกล้อง)

4. หลังปรับ packet/delay แล้ว ค่อยเปิด frame rate limit

- AcquisitionFrameRateEnable = true
- AcquisitionFrameRate = 23 (หรือค่าที่ต้องการ ไม่เกิน resulting ma

5. Save เป็นค่าถาวรในกล้อง (สำคัญ — ไม่งั้นรีบูตแล้วหาย)

กด "Save User Set" แล้วตั้งเป็น Power-up Default (มักอยู่ใน tab User Set) — เพราะโค้ดฝั่งเรา (ai-edge-ingest-manager) จะไม่ไปแตะ AcquisitionFrameRate เลยถ้า add_camera ไม่ได้ส่ง frame_rate มา (ตามที่คุยกันก่อนหน้า) ดังนั้นค่าที่ตั้งใน GUI ต้อง persist อยู่ในตัวกล้องเอง ระบบถึงจะใช้ค่านั้นทุกครั้งที่ boot

ตั้งเสร็จแล้วบอกผมได้ ผมจะช่วยรัน mvs_read/test อีกรอบเพื่อยืนยันว่า fps ขึ้นจริงไหม

✻ Cooked for 32s · done 4:47 PM

> ใน Gui มันปรับ resolution ที่เราต้องการได้ใช่ไหม

ได้ครับ ปรับได้ใน GUI เลย — ใช้ node ชื่อ Width, Height, OffsetX, OffsetY (อยู่ใน tab Image Format Control ปกติ)

สถานะปัจจุบันของกล้องตัวนี้ (จากที่ดึงมาก่อนหน้า):
width=2416, height=828, offset_x=0, offset_y=656
width_max=2448, height_max=2048
crop: x=0, y=0.32, w=0.987, h=0.404 → ครอปเหลือแค่ ~40% ของค
คือตอนนี้มันถูกครอปไว้แล้ว (ไม่ใช่ full-frame) — แถบแนวนอนช่วงกลางภาพ

ข้อควรระวังตอนปรับใน GUI:

1. ROI เล็กลง = bandwidth น้อยลง = fps ทำได้สูงขึ้น (ทิศทางเดียวกับที่อยากได้ 23fps) แต่ถ้าปรับให้ใหญ่ขึ้น/full-frame กลับมา จะแข่งกับ throughput/packet-delay ที่คุยกันไปรอบก่อน อาจต้องแลก fps ลง
2. Width/Height ต้องหารลงตัวตาม increment ที่กล้องกำหนด (ปกติ GigEรือ 8 พิกเซล — GUI จะ snap ให้เองถ้าใส่เลขไม่ตรง step)
3. ฝั่งโค้ดเรา (grab_and_push ใน mvs_camera.ipp) จะ pad ภาพเป็นทวีคูณของ 16 อัตโนมัติ ก่อนส่งเข้า DeepStream (comment ในโค้ดบอกไว้ตรงๆ ว่าเพราะ nvstreammux/nvinfer
   ต้องการ surface ที่ luma width/height หาร 16 ลงตัว) — เพราะงั้นโค้ดรองรับให้แล้ว ไม่ต้องพยายามเซ็ตให้ลงตัว 16 เป๊ะในกล้องเอง
4. ตั้งเสร็จก็กด Save User Set → Power-up Default เหมือนเคสก่อนหน้า ไม่งั้นรีบูตแล้วค่าหาย (เพราะโค้ด add_camera ของเราก็ไม่ได้ตั้ง ROI ให้อัตโนมัติเช่นกัน ถ้า workflow ไม่ได้ส่ง crop_x/crop_y/crop_w/crop_h มา)

ปรับเสร็จแล้วบอกได้ ผมจะช่วยดึงค่ามาเช็คอีกรอบให้

✻ Cooked for 23s · done 4:50 PM

> คำถามสุดท้ายเกี่ยวกับ portlan ไหม เพราะตอนนี้ poe เราวิ่งได้แค่ 100 Mbps

ใช่เลย — และนี่น่าจะเป็นสาเหตุหลักจริงๆ ไม่ใช่แค่ปัจจัยรอง มาคำนวณให้ดู:

ทำไม 100 Mbps ถึงเป็นตัวจำกัดตัวจริง

ความละเอียดที่ครอปอยู่ตอนนี้: 2416 x 828 px, BayerRG8 (1 byte/pixel)
ขนาดต่อเฟรม ≈ 2416 × 828 × 1 byte ≈ 2.0 MB/frame

ที่ 23 fps ต้องการ bandwidth:
2.0 MB × 23 fps ≈ 46 MB/s ≈ 368 Mbps

แต่ PoE port วิ่งแค่ 100 Mbps = ทางทฤษฎีสูงสุด ~12.5 MB/s (จริงเหลือใช้ได้ ~11 MB/s หลังหัก overhead)

11 MB/s ÷ 2.0 MB/frame ≈ 5-6 fps สูงสุดที่เป็นไปได้จริง — ไม่ใช่ 23 f

และนี่คือ hard ceiling ทางฟิสิกส์ — ต่อให้ปรับ GevSCPD, packet size, หรือ ROI ในกล้องยังไงก็ตาม ถ้า link ยังอยู่ที่ 100 Mbps จะไม่มีทาง 23fps ได้เลย ต่อให้ resolution เล็กลงกว่านี้ก็ยังโดนจำกัดตามสัดส่วน

ทำไมวัดได้แค่ 0.5fps (ต่ำกว่า 5-6fps ที่ควรจะได้ด้วยซ้ำ)

มีความเป็นไปได้สูงว่า: กล้องส่งข้อมูลแบบ Gigabit-rate เข้ามาชน bottleneck ที่ port 100Mbps → เกิด packet loss หนัก ที่ switch/PoE injector → GVSP resend request รัว → effective throughput ตกลงไปไกลกว่าทฤษฎีอีก (นี่คือกลไกทั่วไปของ GigE Vision เวลาลิงก์ไม่พอ ไม่ใช่แค่ "ช้าลงตามสัดส่วน" แต่ตกฮวบเพราะ retransmission storm)

ต้องแก้ตรงไหน

เช็คทั้ง 3 จุดในเส้นทาง เพราะจุดใดจุดหนึ่งเป็น 100Mbps ก็พอที่จะบีบทั้งเส้นแล้ว:

1. PoE injector/switch port — ถ้าเป็น PoE 10/100 (Fast Ethernet) ไม่ใช่ PoE+ /Gigabit PoE ต้องเปลี่ยนตัวที่รองรับ Gigabit
2. สายแลน — ต้องเป็น Cat5e ขึ้นไป (Cat5 ธรรมดาบางเส้นบังคับ negotiate ที่ 100Mbps)
3. NIC ฝั่ง Jetson — เช็ค negotiated speed:
   ethtool <interface ต่อกับกล้อง> | grep Speed

ถ้าทั้งเส้นไม่ใช่ Gigabit ทั้งหมด → ต่อให้ตั้งค่ากล้องยังไงก็ไม่ถึง 23fps ตามที่ต้องการ ต้องแก้ hardware/network ก่อนถึงจะไปปรับ GenICam settings ต่อได้อย่างมีความหมาย
