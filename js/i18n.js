// js/i18n.js
// ---------------------------------------------------------------------------
// สลับภาษาทั้งเว็บ: ไทย <-> อังกฤษ
// ---------------------------------------------------------------------------
// โจทย์: ปุ่มอยู่ขวาสุดของจอ แสดง "TH + ธงไทย" กดแล้วสลับเป็น "ENG + ธงอังกฤษ"
//       และต้องแปลทั้ง "หน้าเว็บ" และ "ข้อมูลที่เรนเดอร์จากฐานข้อมูล"
//
// เว็บนี้เป็น HTML + JS ล้วน ไม่มี build system จึงใช้วิธีที่แตะไฟล์เดิมน้อยที่สุด:
//   1) พจนานุกรม ไทย -> อังกฤษ (ทั้งแบบตรงตัว และแบบมีช่องว่างสำหรับค่าที่เปลี่ยนได้)
//   2) ตัวเดิน DOM ที่แปล "text node" และ attribute (placeholder/title/aria-label/alt)
//   3) MutationObserver — ของที่ JS เรนเดอร์ทีหลัง (การ์ดอุปกรณ์, ตารางใบจอง,
//      ปฏิทิน, ข้อความ error) จะถูกแปลตามโดยอัตโนมัติ ไม่ต้องแก้โค้ดทุกจุด
//
// หลักความปลอดภัยของงานแปล: **ถ้าไม่เจอในพจนานุกรม ให้คงภาษาไทยเดิมไว้เสมอ**
// การสลับภาษาจึงไม่มีทางทำให้ข้อความหายไป กลายเป็นช่องว่าง หรือทำให้ปุ่มพัง
// (ต่างจากการเก็บ key แบบ i18n ทั่วไปที่ถ้าลืมเติมคำแปลจะโชว์ key ดิบ ๆ)
//
// ปี พ.ศ./ค.ศ. แปลด้วยการแทนคำไม่ได้ (2569 -> 2026 เป็นเลข ไม่ใช่คำ)
// จึงเปิด I18N.yearOffset() / monthLong() / dowLong() ให้ฟังก์ชันวันที่ของแต่ละโมดูล
// เรียกใช้ แล้วรีโหลดหน้าเมื่อสลับภาษาเพื่อให้ทุกโมดูลเรนเดอร์ใหม่ด้วยยุคที่ถูกต้อง
// ---------------------------------------------------------------------------

const I18N = (() => {
  const STORAGE_KEY = 'lighting-gh-lang';
  const THAI_RE = /[\u0e00-\u0e7f]/;

  // ธงวาดเป็น SVG ในตัว — ไม่พึ่งไฟล์รูป และ emoji ธงไม่ขึ้นบนบางแพลตฟอร์ม
  const FLAG_TH = `<svg class="lang-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
    <rect width="60" height="30" fill="#A51931"></rect>
    <rect y="5" width="60" height="20" fill="#F4F5F8"></rect>
    <rect y="10" width="60" height="10" fill="#2D2A4A"></rect>
  </svg>`;
  const FLAG_EN = `<svg class="lang-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
    <clipPath id="langFlagUkClip"><rect width="60" height="30"></rect></clipPath>
    <g clip-path="url(#langFlagUkClip)">
      <rect width="60" height="30" fill="#012169"></rect>
      <path d="M0,0 L60,30 M60,0 L0,30" stroke="#FFFFFF" stroke-width="6"></path>
      <path d="M0,0 L60,30 M60,0 L0,30" stroke="#C8102E" stroke-width="4"></path>
      <path d="M30,0 V30 M0,15 H60" stroke="#FFFFFF" stroke-width="10"></path>
      <path d="M30,0 V30 M0,15 H60" stroke="#C8102E" stroke-width="6"></path>
    </g>
  </svg>`;

  const LABELS = {
    th: { code: 'TH', flag: FLAG_TH, tip: 'ภาษาไทย — กดเพื่อสลับเป็นอังกฤษ (English)', aria: 'สลับภาษาเป็นอังกฤษ' },
    en: { code: 'ENG', flag: FLAG_EN, tip: 'English — click to switch back to Thai (ภาษาไทย)', aria: 'Switch language to Thai' },
  };

  // ---- พจนานุกรม: ข้อความไทยแบบตรงตัว --------------------------------------
  // คีย์คือข้อความที่โผล่บนจอจริง (ตัดช่องว่างหัวท้ายแล้ว) — ดึงมาจากไฟล์ HTML ทุกหน้า
  const EXACT = {
    "\"จองชุดนี้\" จะแตกชุดเป็นรายชิ้นแล้วพาไปหน้าปฏิทินจอง — ระบบไม่มี \"ชุด\" เป็นก้อนที่มีสต็อกของตัวเอง จึงต้องจองเป็นชิ้น ๆ เสมอ": "\"Book this set\" breaks the set into individual items and takes you to the booking calendar — the system has no \"set\" with its own stock, so bookings are always per item",
    "\"วันนี้\" ของระบบคือเวลาไทย (": "The system's \"today\" is Thai time (",
    "(ซึ่งเติมจำนวนที่คืนทุกรายการและปลดสถานะค้างคืนในคราวเดียว)": "(which fills in the returned quantity for every line and clears the overdue flag in one go)",
    "(ตัวเลขถูกสร้างขึ้นในเบราว์เซอร์ ไม่บันทึกลงฐานข้อมูล) ใช้ดูหน้าตาก่อนได้": "(the numbers are generated in your browser and are never written to the database) use it to preview the layout",
    "(รวมรายการที่ค้างคืน) พ้นวันนี้จะกลับมาว่างอัตโนมัติ": "(including overdue items) becomes free again automatically after today",
    "(วันเดียวหลายคนจอง = หลายจุด) · เลื่อนซ้าย-ขวาเพื่อดูเดือนถัดไป ·": "(several people booking the same day = several dots) · scroll left/right for the next month ·",
    ") ถูกนับทับ": ") is counted over",
    ") แล้วแถวจะโผล่ที่นี่อัตโนมัติเป็นสิทธิ์": ") and the row appears here automatically with the role",
    ") ไม่ใช่ UTC — ช่วงตี 0 ถึง 7 โมงเช้าจึงไม่ไฮไลต์ผิดวัน": "), not UTC — so between midnight and 7am it never highlights the wrong day",
    "+ ชุด": "+ Set",
    "+ เข้าชุด": "+ Add to set",
    "ชุด": "Set",
    "0 ชิ้น": "0 items",
    "0 รายการในชุด": "0 items in set",
    "ติดจองพรุ่งนี้": "Booked tomorrow",
    "คอลัมน์ติดจองพรุ่งนี้แสดงยอดคิวของวันถัดไป — ดูคิวล่วงหน้าและจองวันอื่นได้ที่ปฏิทินจอง": "The booked tomorrow column shows bookings for the next day — use the booking calendar to see upcoming bookings and book other dates",
    "· คอลัมน์ติดจองพรุ่งนี้เป็นยอดของวันถัดไป": "· the booked tomorrow column shows bookings for the next day",
    "· ไม่สามารถอ่านยอดติดจองพรุ่งนี้ได้": "· unable to read the booked tomorrow total",
    "คอลัมน์ติดจองพรุ่งนี้แสดงยอดคิวของวันถัดไป": "The booked tomorrow column shows bookings for the next day",
    "220V (มาตรฐานไทย)": "220V (Thai standard)",
    "Accessories แยกหน้าเฉพาะ": "Accessories have their own page",
    "Reserved / In Use / Remaining มาจากระบบจองจริง": "Reserved / In Use / Remaining come from the real booking system",
    "sign in แล้ว": "signed in",
    "· จุดสีกลมเล็กคือ": "· the small round dots are",
    "กด Esc เพื่อปิด": "Press Esc to close",
    "กดที่กล่อง Verified / Partial / Pending เพื่อดูรายการในสถานะนั้นแบบ Popup": "Click the Verified / Partial / Pending boxes to see the items in that status in a popup",
    "กดปุ่ม": "Click",
    "กดปุ่มด้านซ้ายของรายการเพื่อขยายดู Accessories ที่ผูกอยู่กับอุปกรณ์นั้น": "Click the button on the left of a row to expand the accessories linked to that fixture",
    "กดวันที่": "Click a date",
    "กดวันที่ → ดูใบงานของวันนั้น → กด": "Click a date → see that day's booking sheets → press",
    "กดเพื่อดูรายการเต็ม": "Open the full list",
    "กระแสไฟที่ต้องใช้": "Current draw required",
    "กลับมาเดือนนี้ (T)": "Back to this month (T)",
    "กลุ่มข้อมูล": "Data group",
    "การซ่อนแผงนี้จากทีมงานไม่ใช่กำแพงความปลอดภัย — กำแพงจริงคือ RLS และ trigger ฝั่งฐานข้อมูล (ทีมงานอ่านใบจองของคนอื่นไม่เห็น แก้จำนวนที่คืนไม่ได้ และบันทึกการคืนไม่ผ่าน)": "Hiding this panel from crew is not the security wall — the real wall is RLS and the database triggers (crew cannot read other people's bookings, cannot change returned quantities, and cannot record a return)",
    "การนำคนออกใช้": "Removing someone uses",
    "การเชื่อมต่อ Supabase": "Supabase connection",
    "กำลังตรวจสถานะการเชื่อมต่อ Supabase...": "Checking the Supabase connection...",
    "กำลังเตรียมแผงจัดการใบจอง…": "Preparing the booking manager…",
    "กำลังโหลด...": "Loading...",
    "กำลังโหลดรายชื่อทีมงาน...": "Loading team list...",
    "กำลังไฟ น้อย → มาก": "Power: low → high",
    "กำลังไฟ มาก → น้อย": "Power: high → low",
    "กำลังไฟที่กินรวม": "Total power draw",
    "กำลังไฟไม่เกิน (W)": "Max power (W)",
    "ก่อนหน้า": "Previous",
    "ของผู้จองแต่ละคน (ถาวร ไม่สลับเมื่อรีเฟรช)": "of each person who booked (permanent, does not change on refresh)",
    "ของวันนี้": "for today",
    "ข้อมูล Power, Weight, Lux, Color, Wireless และ Stock": "Power, Weight, Lux, Color, Wireless and Stock data",
    "ข้อมูลจริง": "Live data",
    "ข้อมูลตัวอย่าง": "Sample data",
    "ข้อมูลหลักรันจาก Supabase เมื่อแผงสถานะด้านบนขึ้นป้ายสีเขียว — การ export ใช้สำหรับสำรองข้อมูลหรือดึง snapshot ออกมา": "The main data runs from Supabase once the status panel above shows a green badge — export is for backups or for pulling a snapshot out",
    "ข้อมูลในระบบนี้": "Data in this system",
    "คนที่จอง": "the person who booked",
    "ความจุแบตเตอรี่รวม": "Total battery capacity",
    "คำแนะนำการใช้งาน": "How to use",
    "คืนครบแล้ว": "All returned",
    "ค้นหา / กรอง": "Search / filter",
    "ค้นหา accessory...": "Search accessories...",
    "ค้นหา brand / model / category...": "Search brand / model / category...",
    "ค้นหา id / ยี่ห้อ / รุ่น / ชื่ออุปกรณ์เสริม...": "Search id / brand / model / accessory name...",
    "ค้างคืน": "Overdue",
    "จอง": "Book",
    "จองของวันนี้": "Book for today",
    "จองชุดนี้": "Book this set",
    "จองเกินจำนวนที่มีไม่ได้": "You cannot book more than the stock available",
    "จะขึ้น \"ยังไม่ระบุจำนวน — จองไม่ได้\" (ต่างจาก \"หมด\")": "shows \"quantity not set — cannot book\" (different from \"sold out\")",
    "จะเห็นข้อมูลบัญชีของตัวเองและปุ่มจองอุปกรณ์": "sees only their own account and the equipment booking button",
    "จะเห็นปุ่ม": "sees the",
    "จะเห็นเครื่องมือจัดการข้อมูลและสิทธิ์ ส่วน": "sees the data and permission tools, while",
    "จะไม่เห็นปุ่มเหล่านี้": "will not see these buttons",
    "จัดการข้อมูล": "Manage data",
    "จัดการใบจอง": "Manage bookings",
    "ประวัติใบจอง": "Booking history",
    "ลบประวัติใบจอง": "Delete booking history",
    "เปลี่ยนภาษา": "Change language",
    "สีประจำตัว": "Personal color",
    "เลือกสีประจำตัว": "Choose your personal color",
    "บันทึกสี": "Save color",
    "สีสำเร็จรูป": "Preset color",
    "บันทึกสีไม่ได้ — ตรวจสอบการเชื่อมต่อ": "Cannot save color — check the connection",
    "กำลังบันทึกสี…": "Saving color…",
    "บันทึกสีประจำตัวแล้ว": "Personal color saved",
    "บันทึกสีไม่สำเร็จ: {}": "Could not save the color: {}",
    "ลบใบจองประวัตินี้ใช่หรือไม่? การลบย้อนกลับไม่ได้": "Delete this booking history entry? This cannot be undone.",
    "ลบประวัติใบจองไม่สำเร็จ: {}": "Could not delete booking history: {}",
    "ลบประวัติ": "Delete history",
    "ลบประวัติใบจองนี้ถาวร": "Permanently delete this booking history",
    "ลบประวัติใบจองแล้ว": "Booking history deleted",
    "รายการย้อนหลังและงานที่จบแล้ว — สมาชิกเห็นได้เฉพาะใบจองของตนเอง": "Past and completed bookings — members only see their own bookings",
    "รวมใบจองปัจจุบันและประวัติย้อนหลัง — สมาชิกเห็นเฉพาะใบจองของตนเอง": "Current bookings and past history — members only see their own bookings",
    "กำลังโหลดประวัติใบจอง…": "Loading booking history…",
    "ยังไม่มีประวัติใบจอง": "No booking history yet",
    "ยังโหลดประวัติใบจองไม่ได้": "Booking history is unavailable",
    "โหลดประวัติใบจองไม่สำเร็จ: {}": "Could not load booking history: {}",
    "จำนวนชิ้นรวม": "Total pieces",
    "จำนวนรายการ": "Number of items",
    "จ่ายออกแล้ว": "Checked out",
    "ชื่อ A → Z": "Name A → Z",
    "ชื่อ Z → A": "Name Z → A",
    "ช่องสี่เหลี่ยมในตารางคือ": "Each square in the grid is",
    "ซ่อนอยู่": "hidden",
    "ดู Accessories": "View accessories",
    "ดู Inventory": "View inventory",
    "ดูกล่อง": "Check the",
    "ดูคิวล่วงหน้า": "View upcoming bookings",
    "ดูทีละเดือน เลื่อนซ้าย-ขวาได้": "One month at a time, scroll left/right",
    "ดูรายการอุปกรณ์": "View equipment list",
    "ดูสถานะสต็อกที่หน้า": "See stock status on the",
    "ด้านบนสุดของหน้านี้ก่อนเสมอ — ถ้าขึ้นป้ายสีเขียว “เชื่อมต่อ Supabase แล้ว” ข้อมูลที่บันทึกจะเขียนลงฐานข้อมูลกลางที่ใช้ร่วมกันทุกเครื่อง": "box at the very top of this page first — a green “Connected to Supabase” badge means anything you save is written to the shared central database used by every machine",
    "ตรวจซ้ำ": "Refresh",
    "ตั้งแต่วันจอง จนกว่า admin จะเคลียร์ — ปฏิทินจึงไม่บอกว่าวันถัดไปว่างทั้งที่ของยังไม่กลับคลัง": "from the booking date until an admin clears it — so the calendar never says the next day is free while the gear has not come back",
    "ติดจองวันนี้": "Reserved today",
    "ถัดไป": "Next",
    "ถัดไป (→)": "Next (→)",
    "ถ้าขึ้นป้ายสีเหลือง “โหมด local (fallback)” แปลว่า Supabase ใช้ไม่ได้ชั่วคราว ข้อมูลจะถูกลงไว้ในเครื่องนี้ก่อน กด": "A yellow “local mode (fallback)” badge means Supabase is temporarily unavailable, so data is saved on this device first. Press",
    "ถ้าต้องการสิทธิ์แก้ไขข้อมูล ให้ติดต่อ admin": "If you need edit rights, contact an admin",
    "ทั้งหมด": "All",
    "ทำไมต้องมีคิว \"ต้องตรวจของคืน\":": "Why there is a \"returns to check\" queue:",
    "ทีมงานและสิทธิ์": "Team and permissions",
    "ทุกกลุ่ม": "All groups",
    "ทุกวัน": "every day",
    "ทุกหมวด": "All categories",
    "ท้ายชื่อจะกดได้เมื่อระบบจองพร้อมใช้งาน": "at the end of your name becomes available once the booking system is ready",
    "นี่คือบัญชีของคุณ — สิทธิ์": "This is your account — role",
    "น้ำหนัก น้อย → มาก": "Weight: low → high",
    "น้ำหนัก มาก → น้อย": "Weight: high → low",
    "น้ำหนักรวม": "Total weight",
    "น้ำหนักไม่เกิน (kg)": "Max weight (kg)",
    "บัญชี:": "Account:",
    "บันทึก / พิมพ์ PDF": "Save / print PDF",
    "ปฏิทินจอง — ดูว่าวันไหนใครจองอะไรไว้": "Booking calendar — see who booked what on which day",
    "ปฏิทินจอง — ดูว่าวันไหนใครจองอะไรไว้ และจองล่วงหน้าได้ทั้งปี": "Booking calendar — see who booked what on which day, and book ahead for the whole year",
    "ปฏิทินจองอุปกรณ์": "Equipment booking calendar",
    "ปฏิทินจะเปิดโหมด \"ข้อมูลจริง\" ให้อัตโนมัติ — จุดสีคือ": "The calendar switches to \"live data\" automatically — the coloured dots are",
    "ประเภท": "Type",
    "ปิด": "Close",
    "ปิดใช้งาน": "Deactivate",
    "ปี (ภาพรวม)": "Year (overview)",
    "ปุ่ม": "button",
    "ปุ่มพิมพ์ PDF: กดแล้วเลือก Save as PDF ในหน้าพิมพ์ได้ทันที": "PDF button: press it, then choose Save as PDF in the print dialog",
    "ฟอร์มบังคับเพดานจากฐานข้อมูล:": "The form enforces the ceiling from the database:",
    "ภาพรวมทั้งปี 12 เดือนย่อในจอเดียว": "Whole-year overview — 12 months on one screen",
    "มี": "has",
    "มี Accessories": "Has accessories",
    "มี stock": "In stock",
    "มีทั้งหมด": "Total in stock",
    "มีแบตเตอรี่": "Has battery",
    "มีแบตเตอรี่ในตัว": "Built-in battery",
    "แสดงอุปกรณ์เสริม": "Show accessories",
    "ยังไม่มีอุปกรณ์ในชุด · กดปุ่ม + ด้านขวาบนเพื่อเพิ่มอุปกรณ์": "No equipment in the set yet · press the + button at the top right to add items",
    "ยังไม่ระบุจำนวน": "Quantity not set",
    "ยังไม่ได้ sign in = โหมด": "Not signed in =",
    "ย้อนกลับ (←)": "Back (←)",
    "รหัสผ่าน": "Password",
    "ระบบคืนของอัตโนมัติเมื่อพ้นวันจอง แต่ถ้าของ": "Gear returns automatically once the booking date passes, but if it",
    "ระบบรวมข้อมูลอุปกรณ์ไฟสำหรับงาน Film / Broadcast / Event ใช้สำหรับค้นหาอุปกรณ์ ดูรายละเอียด จัดชุดงาน และเช็กสถานะสต็อก": "A central database of lighting equipment for Film / Broadcast / Event work — search gear, view details, build job sets and check stock status",
    "ระบบไม่มีทางรู้เองได้ — admin ต้องปักเป็น": "the system has no way of knowing on its own — an admin must flag it as",
    "รับของออกจากคลัง · ปักค้างคืน · บันทึกว่าคืนครบ · ยกเลิก · แก้ใบจอง — งานเหล่านี้เดิมทำได้ผ่าน SQL Editor เท่านั้น": "Check out · flag overdue · record a full return · cancel · edit a booking — these used to be possible only through the SQL Editor",
    "รายการตามสถานะการตรวจสอบ": "Items by verification status",
    "รายการทั้งหมด": "Total items",
    "รายการที่ถูกซ่อน": "Hidden items",
    "รายการอุปกรณ์ที่เลือกสำหรับงานนี้": "Equipment selected for this job",
    "รายการอุปกรณ์เสริม แยกดูเป็นหมวดได้ พร้อมแสดงว่าใช้กับ fixture ตัวไหน และค้นหาด้วยชื่อ accessory ได้": "Accessory list, browsable by category, showing which fixture each one is used with and searchable by accessory name",
    "รายการอุปกรณ์ในชุดงาน": "Equipment in this job set",
    "รีเซ็ตข้อมูล local (ใช้ได้เฉพาะโหมด local)": "Reset local data (local mode only)",
    "รุ่น": "Model",
    "รุ่นที่มี RGB": "Models with RGB",
    "ล้างชุดทั้งหมด": "Clear the whole set",
    "ล้างตัวกรอง": "Clear filters",
    "ล้างตัวกรองทั้งหมด": "Clear all filters",
    "ติ๊กได้หลายช่อง — ในกลุ่มเดียวกันคือ \"อย่างใดอย่างหนึ่ง\" ต่างกลุ่มกันคือ \"ต้องตรงทุกกลุ่ม\"": "Tick as many boxes as you like — within one group it means \"any of these\", across groups it means \"must match all groups\"",
    "ล้างคำค้น": "Clear search",
    // ---- ข้อความที่เคยเขียนเป็นอังกฤษตายตัว (รอบ 14) ----
    // ระบบแปลภาษาของเว็บทำงานทางเดียวคือ ไทย -> อังกฤษ ข้อความที่เขียนอังกฤษไว้ใน HTML
    // จึง "ไม่ ever ถูกแปลกลับเป็นไทย" — ผู้ใช้บอกว่าคนไทยบางส่วนอ่านอังกฤษไม่ออก
    // รอบนี้จึงย้ายข้อความพวกนั้นมาเขียนเป็นไทย แล้วเก็บคำอังกฤษไว้ที่นี่เป็นคำแปล
    // (อังกฤษยังใช้ได้กับคำเฉพาะทาง: ชื่อแบรนด์/รุ่น · DMX · RGB · CRMX · IP · Wh · JSON · RLS)
    "แดชบอร์ด": "Dashboard",
    "จัดชุดอุปกรณ์": "Set Builder",
    "รายการที่เลือก": "Selected items",
    "รายการซ่อม": "Repair queue",
    "ของเสีย / รอซ่อม": "Faulty / awaiting repair",
    "จำนวนพร้อมใช้": "Available to use",
    "เสีย / รอซ่อม": "Faulty / awaiting repair",
    "อ่านข้อมูลรายการซ่อมไม่ได้": "Could not read repair data",
    "· อ่านข้อมูลรายการซ่อมไม่ได้": "· could not read repair data",
    "รายการซ่อม - Gear Head": "Repair queue - Gear Head",
    "บันทึกอุปกรณ์ไฟที่เสีย ติดตามอาการ และยืนยันเมื่อซ่อมเสร็จ": "Report faulty lights, track symptoms, and confirm when repaired",
    "เพิ่มรายการของเสีย": "Report faulty equipment",
    "เลือกไฟที่เสีย แล้วกรอกรหัสและอาการเสีย": "Select the faulty light, then enter its code and symptoms",
    "ค้นหาไฟจากชื่อ / แบรนด์ / รุ่น": "Search lights by name / brand / model",
    "อุปกรณ์ไฟที่เสีย": "Faulty light",
    "เลือกอุปกรณ์ไฟ": "Select a light",
    "ค้นหาแล้วเลือกจากรายการจริง จากนั้นกดตกลง": "Search and choose from the equipment list, then confirm",
    "ตกลง เลือกอุปกรณ์": "Confirm selection",
    "กลับไปกรอกข้อมูล": "Back to repair details",
    "พิมพ์ชื่อหรือรุ่นไฟ...": "Type a light name or model...",
    "ยังไม่ได้เลือกไฟ": "No light selected",
    "รหัสไฟที่เสีย": "Faulty light code",
    "เช่น รหัสทรัพย์สิน / Serial No.": "e.g. asset code / serial number",
    "อาการเสีย": "Symptoms",
    "เช่น เปิดไม่ติด, หรี่แสงเอง": "e.g. does not turn on, dims by itself",
    "หมายเหตุเพิ่มเติม": "Additional notes",
    "รายละเอียดเพิ่มเติม เช่น สิ่งที่ตรวจแล้วหรืออุปกรณ์ที่เกี่ยวข้อง": "Extra details such as checks performed or related equipment",
    "บันทึกรายการเสีย": "Save repair record",
    "กำลังซ่อม / รอซ่อม": "Open / awaiting repair",
    "ซ่อมเสร็จ": "Repaired",
    "ยังไม่มีรายการซ่อมในหมวดนี้": "No repair records in this category",
    "กรุณาเลือกรายการไฟก่อน": "Please select a light first",
    "กรุณากรอกรหัสไฟและอาการเสีย": "Please enter the light code and symptoms",
    "ยืนยันซ่อมเสร็จ": "Confirm repair complete",
    "ยืนยันว่าอุปกรณ์นี้ซ่อมเสร็จแล้ว?": "Confirm that this equipment has been repaired?",
    "เพิ่มรายการของเสียแล้ว": "Repair record added",
    "บันทึกสถานะซ่อมเสร็จแล้ว": "Repair marked as complete",
    "โหลดรายการซ่อมไม่ได้": "Could not load repair records",
    "โหลดรายการซ่อมไม่ได้: ": "Could not load repair records: ",
    "แจ้งเมื่อ ": "Reported ",
    "รายการที่เลือก - Gear Head": "Selected items - Gear Head",
    "จองรายการที่เลือก": "Book selected items",
    "เพื่อดูและจัดการรายการ ตรวจจำนวน กำลังไฟ และพิมพ์/บันทึก PDF": "to view and manage selected items, check quantities and power, and print/save a PDF",
    "\"จองรายการที่เลือก\" จะส่งอุปกรณ์ทุกชิ้นในรายการแล้วพาไปหน้าปฏิทินจอง — ระบบไม่มี \"ชุด\" เป็นก้อนที่มีสต็อกของตัวเอง จึงต้องจองเป็นชิ้น ๆ เสมอ": "\"Book selected items\" sends every item in the list to the booking calendar — the system has no stock unit for a whole set, so items are booked individually",
    "เพิ่มรายการที่เลือก": "Add selected items",
    "สรุปรายการที่เลือก": "Selected items summary",
    "สถานะสต็อก": "Inventory",
    "จองอุปกรณ์": "Booking",
    "booking.newEquipmentBooking": "Book equipment",
    "เพิ่มอุปกรณ์ในใบจอง": "Add equipment to booking",
    "เลือกรายการอุปกรณ์": "Choose equipment",
    "ค้นหาชื่อหรือแบรนด์…": "Search name or brand…",
    "ค้นหาชื่อหรือแบรนด์": "Search name or brand",
    "ประเภทอุปกรณ์": "Equipment type",
    "ค้นหา / กรองอุปกรณ์": "Search / filter equipment",
    "ปิดตัวกรอง": "Close filters",
    "แสดงผลลัพธ์": "Show results",
    "เปิดค้นหาและตัวกรอง": "Open search and filters",
    "จองได้": "Available to book",
    "ในคลัง": "In catalog",
    "ขาด": "Short",
    "อุปกรณ์ในใบจองมีจำนวนไม่พอในวันที่": "Some equipment in this booking is unavailable on",
    "วันที่ไม่พร้อมถูกทำเครื่องหมายสีแดงในปฏิทิน": "Unavailable dates are marked red in the calendar",
    "แจ้งเตือน: ใบจองมีอุปกรณ์ไม่พอในวันที่": "Warning: equipment in this booking is unavailable on",
    "กรุณาปรับจำนวนหรือวันที่ก่อนบันทึก": "Please adjust the quantities or dates before saving",
    "อุปกรณ์ - Gear Head": "Equipment - Gear Head",
    "อุปกรณ์เสริม - Gear Head": "Accessories - Gear Head",
    "สถานะสต็อก - Gear Head": "Inventory - Gear Head",
    "จัดชุดอุปกรณ์ - Gear Head": "Set Builder - Gear Head",
    "รายละเอียดอุปกรณ์ - Gear Head": "Fixture Detail - Gear Head",
    "เข้าสู่ระบบ - Gear Head": "Sign in - Gear Head",
    "โคมไฟ / ไฟส่อง": "Fixtures / lights",
    "อุปกรณ์เสริม แยกหน้าเฉพาะ": "Accessories have their own page",
    "ตัวควบคุม / DMX ไร้สาย": "Controllers / Wireless DMX",
    "แบตเตอรี่ / สถานีจ่ายไฟ": "Batteries / Power Station",
    "ข้อมูลกำลังไฟ, น้ำหนัก, ค่า Lux, สี, ไร้สาย และจำนวนในคลัง": "Power, weight, lux, colour, wireless and stock data",
    "Gear Head · เวอร์ชันหน้าเว็บ HTML (ไม่ต้องมีเซิร์ฟเวอร์ของตัวเอง)": "Gear Head · static HTML version (no server of your own needed)",
    "(ไม่ระบุแบรนด์)": "(brand not recorded)",
    "ค่า IP (กันน้ำ/ฝุ่น)": "IP Rating",
    "ไร้สาย": "Wireless",
    "ความสามารถเรื่องสี": "Color capability",
    "RGB / เปลี่ยนสีได้": "RGB / Color",
    "สองอุณหภูมิสี (Bi-Color)": "Bi-Color",
    "มีจำนวนในคลัง": "In stock",
    "กำลังไฟที่กิน": "Power draw",
    "น้ำหนัก": "Weight",
    "สี": "Color",
    "น้ำหนัก / 1 ชิ้น": "Weight / pc",
    "กำลังไฟ / 1 ชิ้น": "Power / pc",
    "กำลังไฟรวม": "Total power",
    "ตรวจสอบแล้ว": "Verified",
    "ตรวจสอบบางส่วน": "Partial",
    "ยังไม่ได้ตรวจสอบ": "Pending",
    "กดที่กล่อง ตรวจสอบแล้ว / ตรวจสอบบางส่วน / ยังไม่ได้ตรวจสอบ เพื่อดูรายการในสถานะนั้นแบบ Popup": "Click the Verified / Partial / Pending boxes to see the items in that state in a popup",
    "ส่งออก JSON อุปกรณ์": "Export Fixtures JSON",
    "ส่งออก JSON อุปกรณ์เสริม": "Export Accessories JSON",
    "ผู้ดูแลระบบ": "Administrator",
    "ผู้ดูแลระบบ (admin)": "Administrator (admin)",
    "ทีมงาน (crew)": "Crew (crew)",
    "ทีมงาน": "Crew",
    "รายการที่ตรวจสอบข้อมูลแล้ว": "Items already verified",
    "รายการที่ตรวจสอบแล้วบางส่วน": "Items partially verified",
    "รายการที่ยังไม่ได้ตรวจสอบ": "Items not verified yet",
    // ---- แผงกรองแบบติ๊กบนหน้าสต็อก / หน้าอุปกรณ์เสริม (รอบ 13) ----
    // ป้ายกลุ่มพวกนี้เป็น "ข้อความของหน้าเว็บ" จึงแปลผ่านพจนานุกรมได้ตามปกติ
    // (ต่างจาก "ชื่อตัวเลือก" ที่เป็นข้อมูล เช่น ชื่อแบรนด์/ชนิด/หมวด ซึ่ง js/facet-filter.js
    //  เลือกภาษาเองจาก labelEn และติด data-i18n-skip ไว้กันพจนานุกรมแปลทับ)
    "สถานะวันนี้": "Today",
    "จ่ายออกจากคลังแล้ว": "Checked out",
    "มีของติดจอง": "Reserved",
    "ยังว่างครบ": "Fully available",
    "Accessories ผูกอยู่": "Linked accessories",
    "มี Accessories ผูกอยู่": "Has linked accessories",
    "ข้อมูลไม่ครบ": "Missing data",
    "จำนวนในคลัง": "Stock",
    "จำนวนต่อชุด": "Units per set",
    "จำนวนที่เพิ่ม": "Quantity to add",
    "เกินจำนวนคงเหลือ": "Exceeds available stock",
    "เพิ่มลงรายการที่เลือก": "Add to selected items",
    "อุปกรณ์ในชุด": "Included in the set",
    "จำนวนไม่ระบุ": "Quantity not specified",
    "ตัว/ชุด": "items/set",
    "เช่น 4": "e.g. 4",
    "หมายเหตุเพิ่มเติมเกี่ยวกับจำนวนหรือการจัดชุด": "Additional notes about quantity or packing",
    "ระบุจำนวนไว้แล้ว": "Stock recorded",
    "ไม่พบข้อมูลตามตัวกรองที่เลือก": "No items match the selected filters",
    "ค้นหา accessory / แบรนด์ / รุ่นที่ใช้ด้วยกัน...": "Search accessory / brand / compatible model...",
    "ค้นหา brand / model / ชื่ออุปกรณ์เสริม...": "Search brand / model / accessory name...",
    "ซ่อนค้นหา / กรอง": "Hide search / filter",
    "วันนี้": "Today",
    "วิธีใช้งาน": "How to use",
    "สต็อกรวม": "Total stock",
    "สถานะการตรวจสอบข้อมูล": "Data verification status",
    "สถานะสต็อกอุปกรณ์": "Equipment stock status",
    "สรุปชุดอุปกรณ์": "Set summary",
    "สรุปตามกลุ่มข้อมูล": "Summary by data group",
    "สรุปตามแบรนด์": "Summary by brand",
    "สร้างชุดงาน": "Build a job set",
    "สร้างบัญชีที่ Supabase → Authentication → Users → Add user (ติ๊ก": "Create the account in Supabase → Authentication → Users → Add user (tick",
    "สิทธิ์": "Role",
    "หนึ่งวัน": "one day",
    "หน้านี้จึง": "so this page",
    "หน้านี้ทำงานกับฐานข้อมูลจริงแล้ว": "This page now works against the live database",
    "หรือ": "or",
    "อยู่ในส่วนจัดการข้อมูลของหน้านี้": "is in the Manage data section of this page",
    "ออกจากระบบ": "Sign out",
    "เข้าสู่ระบบ": "Sign in",
    "เข้าสู่ระบบด้วยบัญชี Supabase ของทีมงาน — สิทธิ์": "Sign in with your team Supabase account — the",
    "เข้าสู่ระบบแล้ว": "Signed in",
    "เช่น 5": "e.g. 5",
    "เช่น 500": "e.g. 500",
    "เดือน": "Month",
    "เดือนก่อนหน้า (←)": "Previous month (←)",
    "เดือนถัดไป (→)": "Next month (→)",
    "เปิดค้นหา / กรอง": "Open search / filter",
    "เปิดปฏิทินจอง": "Open booking calendar",
    "เปิดหน้า": "Open the",
    "เปิดหน้า Detail": "Open the Detail page",
    "เพิ่มข้อมูล": "Add data",
    "เพิ่มทีมงาน:": "Add a team member:",
    "เพิ่มอุปกรณ์": "Add equipment",
    "เพื่อกันคนอื่นจองซ้ำ ใบที่ค้างคืนจะกินสต็อกทุกวัน จนกว่าจะกด": "to stop other people booking it again. An overdue booking holds stock every day until you press",
    "เพื่อค้นหาอุปกรณ์": "to search equipment",
    "เพื่อตรวจจำนวน กำลังไฟ และพิมพ์/บันทึก PDF": "to check quantities and power draw, and to print/save a PDF",
    "เพื่อลองเชื่อมต่อใหม่": "to try connecting again",
    "เพื่อเปิดฟอร์มสร้างใบจอง (เลือกอุปกรณ์ ระบุจำนวน ชื่องาน สถานที่ แล้วบันทึก)": "to open the booking form (pick equipment, set quantities, job name and location, then save)",
    "เพื่อเพิ่มอุปกรณ์เข้าชุดงาน": "to add equipment to the job set",
    "เลี้ยงโหลดได้นานประมาณ": "Runs the load for about",
    "เลือกมุมมอง": "Choose a view",
    "เลือกรายการ": "Select items",
    "เลือกแหล่งข้อมูล": "Choose a data source",
    "เลื่อนช่วงเวลา": "Move the time range",
    "เลื่อนดูเดือนอื่น: กดปุ่มลูกศรข้างปฏิทิน · ลากด้วยเมาส์ · หมุนล้อ · ปัดบนจอโทรศัพท์ · หรือกด ← → บนคีย์บอร์ด": "Browse other months: press the arrow buttons beside the calendar · drag with the mouse · scroll the wheel · swipe on a phone · or press ← → on the keyboard",
    "เว็บสร้างบัญชีเข้าสู่ระบบเองไม่ได้ เพราะ publishable key ไม่มีสิทธิ์จัดการ Authentication และปิดการสมัครเองไว้แล้ว จึงมีเฉพาะผู้ดูแลระบบ (admin) ที่สร้างบัญชีใน Dashboard ได้": "The web app cannot create sign-in accounts itself, because the publishable key has no rights over Authentication and self-signup is disabled — only an admin can create accounts in the Dashboard",
    "เหลือให้จอง": "Left to book",
    "แก้ไข / ซ่อน / ลบ": "Edit / Hide / Delete",
    "แก้ไขข้อมูล": "Edit data",
    "แทนการลบ จึงกดคืนได้ทันที": "instead of deleting, so you can undo it instantly",
    "แบรนด์": "Brand",
    "แบรนด์ A → Z": "Brand A → Z",
    "แบรนด์ Z → A": "Brand Z → A",
    "แรงดันไฟฟ้า (V) สำหรับคำนวณกระแส": "Supply voltage (V) used to calculate current",
    "และ": "and",
    "และของที่": "and items that",
    "และใช้งานได้ทันทีโดยไม่ต้องกดอนุมัติ — กดแก้ไขเพื่อตั้งรหัสประจำตัว หรือเลื่อนสิทธิ์เป็นผู้ดูแลระบบ (admin)": "and it works immediately with no approval step — press Edit to set an ID code, or promote the role to admin",
    "แล้วกดดูรายละเอียดของรายการที่ต้องการ": "then open the details of the item you want",
    "แล้วจะเห็นใบงานของวันนั้นข้างล่าง และกดจองของวันนั้นได้": "and you will see that day's booking sheets below, with a button to book for that day",
    "แสดง 12": "Show 12",
    "แสดง 18": "Show 18",
    "แสดง 24": "Show 24",
    "แสดง 6": "Show 6",
    "แสดงทั้งหมด": "Show all",
    "แหล่งจ่ายไฟในชุด": "Power sources in the set",
    "ใคร login ได้ และใครแก้ไขข้อมูลได้": "Who can sign in, and who can edit data",
    "ใช้จองอุปกรณ์ได้อย่างเดียว จึงไม่เห็นปุ่มแก้ไขข้อมูลและไม่เห็นรายชื่อทีมงานคนอื่น": "can only book equipment, so no edit buttons and no other team members are visible",
    "ใช้แบตเตอรี่": "Uses battery",
    "ใน popup รายละเอียด ส่วน": "in the details popup, while",
    "ใบที่ค้างคืน (": "Overdue bookings (",
    "ไปที่วันที่": "Go to date",
    "ไม่กลับมาจริง": "does not actually come back",
    "ไม่มี": "None",
    "ไม่แสดงคิวของวันถัดไป": "does not show bookings for the following days",
    "— ดูคิวล่วงหน้าและจองวันอื่นได้ที่ปฏิทินจอง": "— see upcoming bookings and book another day on the booking calendar",
    "(ยังไม่ผูกบัญชี)": "(no account linked)",
    "(ไม่มีรหัส)": "(no code)",
    "(ไม่มีอีเมล)": "(no email)",
    "(ไม่ระบุชื่องาน)": "(job name not given)",
    "Import ไม่สำเร็จ:": "Import failed:",
    "Supabase client ไม่พร้อมใช้งาน": "The Supabase client is not ready",
    "Supabase client ไม่พร้อมใช้งาน — import ไม่ได้": "The Supabase client is not ready — cannot import",
    "admin — แก้ไขข้อมูลได้": "admin — can edit data",
    "crew — จองได้อย่างเดียว": "crew — can only book",
    "window.sb ไม่พร้อมใช้งาน": "window.sb is not ready",
    "ก.ค.": "Jul",
    "ก.พ.": "Feb",
    "ก.ย.": "Sep",
    "กรกฎาคม": "July",
    "กันยายน": "September",
    "กำลัง import...": "Importing...",
    "กำลังบันทึก…": "Saving…",
    "กำลังเข้าสู่ระบบ...": "Signing in...",
    "กุมภาพันธ์": "February",
    "ของไม่กลับ (ปักค้างคืน)": "Not returned (flag overdue)",
    "ข้อมูลจริง (ฐานข้อมูล)": "Live data (database)",
    "คงค้าง": "Outstanding",
    "คิวต้องตรวจ — ของเลยวันแล้วยังไม่รู้ว่ากลับคลังหรือยัง": "Queue to check — past its date and we do not know whether the gear came back",
    "คืนแล้ว": "Returned",
    "งาน": "Job",
    "งาน / สถานที่": "Job / location",
    "จองไว้": "Reserved",
    "จะแสดงค่าที่กรอกมือไว้เดิม (ส่วนใหญ่เป็น 0) ไม่ใช่ยอดจองจริง": "will show the old hand-entered values (mostly 0), not real bookings",
    "จัดการ": "Manage",
    "จันทร์": "Monday",
    "จำนวนที่จอง": "Booked qty",
    "จ่ายของแล้ว": "Checked out",
    "ชิ้น": "pcs",
    "ชื่องาน (จำเป็น)": "Job name (required)",
    "ช่วงวันที่ที่ขอเกินกว่าที่ฐานข้อมูลรับได้": "The requested date range is wider than the database accepts",
    "ซึ่งต่างจาก": "which is different from",
    "ดูคิว": "See queue",
    "ดูเดือนนี้": "View this month",
    "ต.ค.": "Oct",
    "ตรวจการเชื่อมต่อซ้ำแล้ว": "Connection re-checked",
    "ตรวจการเชื่อมต่อเน็ตเวิร์กหรือ key ใน js/supabase-config.js": "Check the network connection or the key in js/supabase-config.js",
    "ติดจอง": "Reserved",
    "ตุลาคม": "October",
    "ติดจองรวมวันนี้": "Reserved today (all jobs)",
    "ต้อง sign in ก่อนดูปฏิทินข้อมูลจริง": "You must sign in to see the live booking calendar",
    "ต้องการทำต่อหรือไม่?": "Do you want to continue?",
    "ถูกจองเต็มแล้ววันนี้": "Fully booked today",
    "ทำไม่สำเร็จ:": "Failed:",
    "ทุกรายการในคลังระบุจำนวนไว้แล้ว — จองได้ทุกชิ้น ✅": "Every item in the warehouse has a quantity set — all of them can be booked ✅",
    "ธ.ค.": "Dec",
    "ธันวาคม": "December",
    "นี่คือบัญชีของคุณ — สิทธิ์ crew ใช้จองอุปกรณ์ได้อย่างเดียว": "This is your account — the crew role can only book equipment",
    "บันทึกการแก้ไข": "Save changes",
    "บันทึกล่าสุดไม่สำเร็จ:": "Last save failed:",
    "บันทึกสมาชิกไม่สำเร็จ:": "Could not save the member:",
    "บันทึกแล้ว": "Saved",
    "บันทึกไม่สำเร็จ": "Save failed",
    "บันทึกไม่สำเร็จ — ไม่พบแถวนี้ในฐานข้อมูล": "Save failed — this row is not in the database",
    "บันทึกไม่สำเร็จ:": "Save failed:",
    "บางตารางยังใช้ข้อมูลในเครื่องอยู่ ดูรายละเอียดด้านล่าง": "Some tables are still using on-device data — see the details below",
    "ผู้จอง": "Booked by",
    "พ.ค.": "May",
    "พ.ย.": "Nov",
    "พฤ": "Thu",
    "พฤศจิกายน": "November",
    "พฤษภาคม": "May",
    "พฤหัสบดี": "Thursday",
    "พุธ": "Wednesday",
    "พ้นวันนี้จะกลับมานับเป็นว่างอัตโนมัติ": "Becomes free again automatically after today",
    "ม.ค.": "Jan",
    "มกราคม": "January",
    "มิ.ย.": "Jun",
    "มิถุนายน": "June",
    "มี.ค.": "Mar",
    "มีนาคม": "March",
    "ยกเลิก": "Cancel",
    "มีในคลัง": "In stock",
    "ยกเลิกซ่อนรายการแล้ว": "Item unhidden",
    "ยกเลิกแล้ว — ของกลับเข้าคลังทั้งหมด": "Cancelled — everything is back in stock",
    "ยอด 7 วันข้างหน้า": "Next 7 days",
    "ยอดจองอ่านจากระบบจองจริง": "Booking figures come from the real booking system",
    "ยังเชื่อมต่อ Supabase ไม่ได้": "Cannot connect to Supabase yet",
    "ยังไม่มีตาราง/วิวที่ปฏิทินต้องใช้ในฐานข้อมูล": "The tables/views the calendar needs do not exist in the database yet",
    "ยังไม่คืน": "Not returned",
    "ยังไม่มีฟังก์ชันฝั่งฐานข้อมูลที่ปฏิทินต้องใช้": "The database functions the calendar needs do not exist yet",
    "ยังไม่ระบุจำนวน — จองไม่ได้": "Quantity not set — cannot book",
    "ยังไม่ระบุจำนวนในสต็อก — จองไม่ได้": "No stock quantity set — cannot book",
    "รหัส": "Code",
    "รับของ": "Check out",
    "รหัสใบจอง": "Booking ID",
    "รายการ": "Items",
    "รายการที่ Partial": "Partially verified items",
    "รายการที่ Pending": "Pending items",
    "รายการที่ Verified แล้ว": "Verified items",
    "รายการที่ถูกจองวันนี้": "Items booked today",
    "รายการที่ยังไม่ระบุจำนวน = จองไม่ได้": "Items with no stock quantity set = cannot be booked",
    "รายการที่ยังไม่ระบุจำนวนในสต็อก": "Items with no stock quantity set",
    "รีเซ็ตข้อมูล local แล้ว": "Local data reset",
    "รายการเต็มของใบงาน": "Full list for this job",
    "วัน": "days",
    "รายการในใบงานนี้": "Items in this job",
    "วันที่": "Date",
    "วันที่จอง": "Booking date",
    "ว่าง": "Free",
    "ศุกร์": "Friday",
    "ส.ค.": "Aug",
    "สถานที่": "Location",
    "สถานะ": "Status",
    "สมาชิกรายอื่น": "another member",
    "สร้าง client": "create client",
    "สิงหาคม": "August",
    "สิทธิ์ crew แก้ไขข้อมูลทีมงานไม่ได้ — ติดต่อ admin": "The crew role cannot edit team data — contact an admin",
    "หน้านี้ยังดูได้เฉพาะโหมดข้อมูลตัวอย่าง": "This page is only available in sample-data mode",
    "หมายเหตุ": "Note",
    "หากต้องการแก้ไข Accessories ให้ปลดล็อกผ่านหน้า Admin ก่อน": "To edit accessories, unlock through the Admin page first",
    "อังคาร": "Tuesday",
    "อา": "Sun",
    "อาทิตย์": "Sunday",
    "อุปกรณ์": "Equipment",
    // พหูพจน์เพราะคำนี้โผล่เป็น "ชื่อหน้า/ชื่อหมวด" เป็นส่วนใหญ่ (แถบเมนู · หัวเรื่องหน้า ·
    // ลิงก์ในคำอธิบาย) ส่วนป้ายชนิดของอุปกรณ์ทีละชิ้นใช้ TYPE_LABELS ใน js/search.js
    // ซึ่งเลือกภาษาเองและให้ "Accessory" เอกพจน์อยู่แล้ว
    "อุปกรณ์เสริม": "Accessories",
    "อ่านข้อมูลปฏิทินจากฐานข้อมูลไม่สำเร็จ": "Could not read the calendar data from the database",
    "เกิดข้อผิดพลาด:": "Error:",
    "เข้าสู่ระบบ Admin": "Admin sign in",
    "เข้าสู่ระบบสำเร็จ กำลังโหลดข้อมูล...": "Signed in — loading data...",
    "เข้าสู่ระบบไม่สำเร็จ": "Sign in failed",
    "เซสชันหมดอายุ — กรุณา sign in ใหม่": "Session expired — please sign in again",
    "เปลี่ยนสถานะสมาชิกไม่สำเร็จ:": "Could not change the member status:",
    "เปลี่ยนสถานะไม่สำเร็จ": "Could not change the status",
    "เปิดใช้งาน": "Activate",
    "เพิ่มรายการแล้ว": "Item added",
    "เพิ่มลงใบจอง": "Add to booking",
    "เม.ย.": "Apr",
    "เมษายน": "April",
    "เลยมา": "Days past",
    "เสาร์": "Saturday",
    "เหลือ": "left",
    "แก้ไข": "Edit",
    "แก้ไขทีมงานและสิทธิ์": "Edit team member and permissions",
    "โหมด local ไม่มีรายชื่อทีมงานให้จัดการ": "Local mode has no team list to manage",
    "โหลด supabase-js จาก CDN": "load supabase-js from the CDN",
    "โหลดรายชื่อทีมงานใหม่แล้ว": "Team list reloaded",
    "โหลดรายชื่อทีมงานไม่สำเร็จ:": "Could not load the team list:",
    "ใช้งาน": "Active",
    "ใบจอง": "Booking sheets",
    "ใบที่ถูกปักว่าค้างคืน (กินสต็อกทุกวัน)": "Bookings flagged overdue (they hold stock every day)",
    "ใบที่เลยวันแล้วยังไม่ได้ตรวจของคืน": "Bookings past their date that still need a returns check",
    "ไปที่หน้า Sign in แล้วเข้าระบบอีกครั้ง": "Go to the Sign in page and sign in again",
    "ไม่ทราบสาเหตุ": "Unknown cause",
    "ไม่พบ accessory ตามคำค้น": "No accessories match your search",
    "ไม่พบบัญชีของคุณในตาราง members — ให้ admin ตรวจสอบ": "Your account is not in the members table — ask an admin to check",
    "ไม่พบบัญชีของคุณในตาราง members — ให้ admin เพิ่มรายชื่อก่อน": "Your account is not in the members table — ask an admin to add you first",
    "ไม่พบสมาชิกรายนี้ — กด \"ตรวจซ้ำ\" แล้วลองใหม่": "Member not found — press \"Refresh\" and try again",
    "ไม่มี id ของสมาชิก": "The member has no id",
    "ไม่มีรายการของ": "No item lines",
    "ไม่มีใบจองตรงตัวกรองที่เลือก": "No bookings match the selected filter",
    "ไม่มีใบจองที่เลยวันแล้วค้างอยู่ — ของทุกใบกลับคลังครบ ✅": "No overdue bookings waiting — every item is back in the warehouse ✅",
    "ไม่ระบุชื่อ": "Unnamed",
    "← คุณ": "← you",
    "วันนี้ถูกจองเต็มแล้ว — เปิดปฏิทินจองเพื่อดูวันอื่นที่ว่าง และจองล่วงหน้าได้": "Fully booked today — open the booking calendar to see other free days and book ahead",
    "⚠️ ยังอ่านยอดจองจากระบบจองไม่ได้ — คอลัมน์ ติดจอง/จ่ายออก/เหลือ จะแสดงค่าที่กรอกมือไว้เดิม (ส่วนใหญ่เป็น 0) ไม่ใช่ยอดจองจริง": "⚠️ Booking figures cannot be read yet — the Reserved/Checked out/Left columns will show the old hand-entered values (mostly 0), not real bookings",
    "ใบจองนี้บันทึกว่าคืนครบไว้อยู่แล้ว": "This booking was already recorded as fully returned",
    "— บัญชีเหล่านี้ login ไม่ได้จนกว่าจะกด \"เปิดใช้งาน\" คืน": "— these accounts cannot sign in until you press \"Activate\" again",
    "ยังไม่มีทีมงานในตาราง members — สร้างบัญชีที่ Supabase → Authentication → Users แล้วกด \"ตรวจซ้ำ\"": "No team members yet — create the account in Supabase → Authentication → Users, then press \"Refresh\"",
    "รายชื่อที่เห็นตอนนี้ไม่ใช่ข้อมูลจริง (โหมด local) — กด \"ตรวจซ้ำ\" เมื่อ Supabase กลับมาแล้ว": "The list you see now is not live data (local mode) — press \"Refresh\" once Supabase is back",
    "รีเซ็ตข้อมูล local ทั้งหมดกลับไปเป็นค่าตั้งต้น?": "Reset all local data back to the defaults?",
    "ต้องระบุชื่องาน (job_name) ทุกใบจอง": "Every booking must have a job name (job_name)",
    "ต้องระบุชื่องาน": "A job name is required",
    "ต้องเลือกอุปกรณ์อย่างน้อย 1 รายการ": "Pick at least one item",
    "ต้อง login ก่อนจองอุปกรณ์": "You must log in before booking equipment",
    "ต้อง sign in ก่อนจองอุปกรณ์ — และบัญชีของคุณต้องมีอยู่ในตาราง members": "You must sign in before booking equipment — and your account must exist in the members table",
    "บัญชีของคุณถูกปิดใช้งานไว้ — จองอุปกรณ์ไม่ได้จนกว่า admin จะเปิดให้": "Your account is deactivated — you cannot book equipment until an admin re-enables it",
    "สิทธิ์ crew แก้ \"จำนวนที่คืนแล้ว\" ไม่ได้ — ให้ admin ยืนยันว่าของกลับคลังก่อน": "The crew role cannot change \"returned quantity\" — an admin must confirm the gear is back first",
    "เฉพาะ admin เท่านั้นที่บันทึกการคืนของได้ — crew กดคืนเองจะทำให้สต็อกหลุดโดยไม่มีการตรวจของจริง": "Only an admin can record a return — if crew could do it themselves, stock would be released without anyone checking the physical gear",
    "ใบจองนี้ถูกยกเลิกไปแล้ว — ไม่มีการจ่ายของ จึงไม่ต้องบันทึกการคืน": "This booking was cancelled — nothing was handed out, so there is no return to record",
    "ต้องระบุ id ของใบจอง": "The booking id is required",
    "ไม่พบใบจองนี้ — สร้างใบจองก่อน แล้วค่อยเพิ่มรายการของ": "Booking not found — create the booking sheet first, then add item lines",
    "ต้องระบุช่วงวันที่ (d_from / d_to)": "A date range is required (d_from / d_to)",
    "trigger ไม่ทำงาน — จองเกินสต็อกได้ ต้องแก้ก่อนใช้งานจริง": "The trigger is not working — over-booking is possible, fix this before going live",
    "ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้ — ให้ admin เติมจำนวนก่อน": "No stock quantity is set, so it cannot be booked — ask an admin to fill it in first",
    "% ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้ — ให้ admin เติมจำนวนก่อน": "% has no stock quantity set, so it cannot be booked — ask an admin to fill it in first",
    "ยังไม่ระบุจำนวนในระบบ จึงจองไม่ได้": "No quantity is set in the system, so it cannot be booked",
    "กลับโหมด admin": "Back to admin mode",
    "ดูหน้าจองอย่างที่สิทธิ์ทีมงานเห็น — รวมการจองย้อนหลังที่ถูกปิดไว้ ใช้ตรวจว่าสมาชิกเจออะไรบ้าง": "See the booking page the way crew sees it — including past bookings that are hidden; use it to check what members actually see",
    "ดูหน้าจองแบบสมาชิก": "View the booking page as a member",
    "ดูแบบสมาชิก": "View as member",
    "ปฏิทินจองอุปกรณ์ - Gear Head": "Equipment booking calendar - Gear Head",
    "ออกจากโหมดดูแบบสมาชิก กลับมาใช้สิทธิ์ admin เต็ม": "Leave member view and go back to full admin rights",
    "เปิดหน้าจองอย่างที่สิทธิ์ crew เห็น — รวมการจองย้อนหลังที่ถูกปิดไว้": "Open the booking page as the crew role sees it — including the disabled back-dating",
    "โหมดดูแบบสมาชิก": "Member view",
    "โหมดดูแบบสมาชิก — กำลังเห็นสิ่งที่สิทธิ์ crew เห็น (จองย้อนหลังไม่ได้)": "Member view — you are seeing what the crew role sees (back-dating is off)",
    "รวมถึงกติกาวันจองที่ไม่อนุญาตให้จองย้อนหลัง": "including the rule that past-date bookings are not allowed",
    "เห็นอะไร รวมถึงกติกาวันจองที่ไม่อนุญาตให้จองย้อนหลัง": "see, including the rule that past-date bookings are not allowed",
    "— กำลังเห็นว่าสิทธิ์": "— you are seeing what the",
    "(ของกลับคลังอัตโนมัติหลังวันนี้อีก 1 วัน)": "(gear returns to the warehouse automatically one day after this)",
    "(จำเป็น)": "(required)",
    "Inventory วันนี้": "Inventory today",
    "กดวันที่บนปฏิทินเพื่อดูใบงานของวันนั้น": "Click a date on the calendar to see that day's booking sheets",
    "กรอบเหลือง = วันนี้": "yellow box = today",
    "กรอบแดง = มีรายการถูกจองจนหมด": "red box = some items are fully booked",
    "กรอบแดงปรุ = มีของค้างคืน": "dashed red box = something is overdue",
    "กลับไปหน้า Sign in": "Back to the Sign in page",
    "การย้ายวันจะทำให้ฐานข้อมูลตรวจสต็อกของวันใหม่ทุกรายการ — ถ้าของไม่พอจะถูกปฏิเสธพร้อมบอกเหตุผล": "Moving the date makes the database re-check stock for every line on the new day — if there is not enough, it is rejected with a reason",
    "กำลังโหลดรายการจากคลัง…": "Loading warehouse items…",
    "ก่อนจองอุปกรณ์ — ใบจองจะผูกกับชื่อของคุณอัตโนมัติ": "before booking equipment — the booking is tied to your name automatically",
    "ของกลับคลังครบแล้ว — เติม returned_quantity ทุกรายการ ใบนี้จะออกจากคิว": "everything is back — fills in returned_quantity for every line and removes this sheet from the queue",
    "ของยังไม่กลับ — ปักเป็นค้างคืนเพื่อกันคนอื่นจองซ้ำ": "the gear is not back — flag it overdue to stop others booking it again",
    "ของไม่กลับคลังจริง — จะกินสต็อกทุกวันจนกว่าจะบันทึกว่าคืนครบ": "the gear really has not come back — it holds stock every day until the return is recorded",
    "ของไม่กลับมาจริง": "does not actually come back",
    "ค้นหาชื่ออุปกรณ์…": "Search equipment name…",
    "ค้นหาอุปกรณ์": "Search equipment",
    "จ": "M",
    "จนกว่า admin จะตั้งสิทธิ์ให้": "until an admin assigns a role",
    "จนกว่าจะเติมจำนวน — เว็บจะขึ้น \"ยังไม่ระบุจำนวน — จองไม่ได้\" ซึ่งต่างจาก \"ของหมด\" ผู้ใช้จึงไม่เข้าใจผิด": "until the quantity is filled in — the site shows \"quantity not set — cannot book\", which is different from \"sold out\" so users are not misled",
    "จองของวันนี้ — ต้อง sign in": "Book for today — sign in required",
    "จองไม่ได้": "cannot be booked",
    "จากคลังของคุณ จึงเห็นได้ว่าการจองทับกันทำให้ของหมดหน้าตาเป็นยังไง · สีของคนจองถูกกำหนดตายตัวไว้ จึงไม่เปลี่ยนทุกครั้งที่รีเฟรช": "from your own warehouse, so you can see what overlapping bookings look like when items run out · booker colours are fixed, so they do not change on every refresh",
    "จากรายชื่อด้านล่างเพื่อเพิ่มลงใบจอง": "from the list below to add it to the booking",
    "จำนวน": "Qty",
    "ชื่อ": "Name",
    "ชื่องาน": "Job name",
    "ชื่ออุปกรณ์และจำนวนสต็อกเป็นของจริง": "the equipment names and stock numbers are real",
    "ดูทุกคน": "See everyone",
    "ต้อง": "must",
    "นำออก": "Remove",
    "บันทึกว่าจ่ายของออกจากคลังแล้ว": "Record that the gear has been handed out",
    "ประเภทของ": "Item type",
    "ปิดฟอร์ม": "Close form",
    "ปีก่อน": "previous year",
    "ปีถัดไป": "next year",
    "พ": "W",
    "ยกเลิกซ่อน": "Unhide",
    "ยกเลิกใบจอง — ของทั้งหมดกลับเข้าคลัง": "Cancel this booking — everything goes back to the warehouse",
    "ยังเหลือ": "still left",
    "ยังไม่ทราบสิทธิ์ของบัญชีนี้ —": "This account has no role yet —",
    "ยังไม่มีรายการไหนถูกจองจนหมด": "No item is fully booked out yet",
    "ยังไม่มีใบจองล่วงหน้า": "No upcoming bookings yet",
    "ยังไม่ได้เลือกอุปกรณ์ — กด": "No equipment selected yet — press",
    "รวม": "Total",
    "รวมทุกใบจองของวันนั้น — ของเหลือเท่าไหร่": "Nets out every booking on that day — how much is left",
    "ระบบคืนของอัตโนมัติเมื่อพ้นวันจอง แต่ถ้า": "Gear returns automatically once the booking date passes, but if it",
    "ระบบไม่มีทางรู้เอง ต้องกด": "the system cannot know on its own — press",
    "รายการเหล่านี้": "These items",
    "รายการในใบจอง": "Items on this booking",
    "ลด": "Decrease",
    "ลบ": "Delete",
    "วันที่แน่นที่สุดของปี": "Busiest days of the year",
    "ศ": "F",
    "ส": "S",
    "สถานที่ / โลเคชัน": "Location",
    "สร้างใบจองอุปกรณ์": "Create an equipment booking",
    "สร้างใบจองไม่ได้": "cannot create a booking",
    "สลับเป็นข้อมูลจริงได้เมื่อรัน SQL สร้าง view สรุปปฏิทินแล้ว — ปุ่ม \"ข้อมูลจริง\" ด้านบน": "switches to live data once the SQL that creates the calendar summary views has been run — the \"Live data\" button above",
    "สี = คนจอง (สีผูกถาวรกับแต่ละคน ไม่เปลี่ยนตามการรีเฟรช) · คลิกชื่อเพื่อดูเฉพาะคนนั้น": "colour = the person who booked (permanently tied to each person, does not change on refresh) · click a name to see only that person",
    "หมดแล้ว": "sold out",
    "หลายคนจองวันเดียวกัน (ช่องแบ่งสี)": "several people booked the same day (split-coloured box)",
    "อ": "T",
    "อีเมล": "Email",
    "เช่น กรุงเทพ / ต่างจังหวัด": "e.g. Bangkok / upcountry",
    "เช่น ถ่ายโฆษณา A — สตูดิโอ 2": "e.g. Commercial shoot A — Studio 2",
    "เช่น รับของวันก่อน 18:00": "e.g. pick up the day before at 18:00",
    "เติมจำนวนที่คืนทุกรายการ แล้วปลดสถานะค้างคืน — ของกลับเข้าคลัง": "fills in the returned quantity for every line and clears the overdue flag — the gear goes back to the warehouse",
    "เปิดหน้า detail": "Open the detail page",
    "เพิ่ม": "Add",
    "เพื่อกันคนอื่นจองซ้ำ — ใบที่ค้างคืนจะกินสต็อกทุกวันจนกว่าจะกด": "to stop others booking it again — an overdue booking holds stock every day until you press",
    "เลือกจากคลัง": "Pick from warehouse",
    "เหลือน้อย": "running low",
    "แก้วัน ชื่องาน สถานที่ หมายเหตุ และจำนวนต่อรายการ": "Change the date, job name, location, note and per-line quantities",
    "แก้ไขใบจอง": "Edit booking",
    "ใครจอง": "Who booked",
    "ใช้กับ": "Used with",
    "ใช้กับ:": "Used with:",
    "ใช้กับอุปกรณ์": "Used with fixtures",
    "ใบจองในปฏิทินนี้ถูกจำลองขึ้นเพื่อดูหน้าตาเท่านั้น (ชื่อคนและชื่องานไม่ใช่ข้อมูลจริง) แต่": "The bookings in this calendar are simulated for preview only (the names and job names are not real), but",
    "ไปที่หน้า Sign in": "Go to the Sign in page",
    "ไม่พบบัญชีของคุณในตาราง members": "Your account is not in the members table",
    "ไม่มีการหมด": "nothing sold out",
    "ไม่มีรายการในใบนี้": "No items on this sheet",
    "ไม่มีวันไหนที่ของถูกจองจนหมด": "No day is fully booked out",
    "ไม่มีใบจองวันนี้ — ของว่างทั้งหมด": "No bookings today — everything is free",
    "ใบงานนี้ยังทับวันอื่นอีก": "This job also covers these days",
    "— ให้ admin เพิ่มรายชื่อก่อน จึงจะสร้างใบจองได้": "— ask an admin to add you first, then you can create a booking",
    "🎨 โหมดข้อมูลตัวอย่าง — ยังไม่ได้อ่านจากฐานข้อมูล": "🎨 Sample-data mode — not reading from the database yet",
    "📅 วันถัดไปที่มีการจอง": "📅 Next booked days",
    "🔥 อุปกรณ์ที่ถูกจองจนหมดบ่อยที่สุด": "🔥 Most frequently fully-booked equipment",
    "🔴 วันที่ของจะหมด": "🔴 Days when items run out",
    "กำลังบันทึก...": "Saving...",
    "กำลังโหลดข้อมูลปฏิทิน…": "Loading calendar data…",
    "มีอีก": "plus",
    "ยังไม่ได้กรอกจำนวนของรายการนี้ในระบบ จึงเปิดให้จองไม่ได้ — ให้ admin เติมจำนวนก่อน": "This item has no quantity in the system yet, so it cannot be booked — ask an admin to fill it in first",
    "เช่น ตำแหน่ง / ทีม / หมายเหตุภายใน": "e.g. role / team / internal note",
    "เปิดการ์ดของรายการนั้น แล้วกด แก้ไข เพื่อเติม Stock": "Open that item's card and press Edit to fill in the Stock",
    "เปิดการ์ดของรายการนั้น แล้วกด แก้ไข เพื่อเติม Stock Count": "Open that item's card and press Edit to fill in the Stock Count",
    "ไปที่ปฏิทินจอง — กดวันที่ แล้วกด \"จองของวันนี้\" เพื่อสร้างใบจองในชื่อของคุณ": "Go to the booking calendar — click a date, then press \"Book for today\" to create a booking in your name",
    "⚠️ ยังอ่านยอดจองจากระบบจองไม่ได้ — คอลัมน์ ติดจอง/จ่ายออก/เหลือ": "⚠️ Booking figures cannot be read yet — the Reserved/Checked out/Left columns",
    // ---- รอบ 8: ข้อความที่ JS ประกอบขึ้นจาก template ซ้อน template (ชุดตรวจเดิมมองไม่เห็น) ----
    "เดือนตรงกลางคือเดือนที่ดูอยู่ (ใหญ่สุด) · สองข้างเล็กกว่าและซ้อนหลัง · เลื่อนดูเดือนอื่น: กดลูกศรข้างปฏิทิน · ลาก/ปัดบนปฏิทิน · หมุนล้อ · กด ← → · หรือกดที่แผงเดือนข้าง ๆ เพื่อให้เดือนนั้นหมุนเข้ามาตรงกลาง": "The month in the middle is the one you are viewing (largest) · the two sides are smaller and sit behind · Move to another month: press the arrows beside the calendar · drag/swipe on the calendar · scroll the wheel · press ← → · or click a side month to rotate it into the middle",
    "ดู": "View",
    "รายการที่ถูกจอง": "Items booked",
    "ℹ️ คลังนี้มีอีก": "ℹ️ This inventory has another",
    "รายการที่ยังไม่ระบุจำนวนในสต็อก → จองไม่ได้ ต้องให้ admin เติมจำนวนก่อน": "items with no stock quantity set → they cannot be booked, an admin must fill in the quantity first",
    "ยังโหลดรายการจากคลังไม่ได้ — ต้อง sign in ก่อน": "Inventory items cannot be loaded yet — sign in first",
    "ℹ️ ปฏิทินข้างบนกำลังแสดง": "ℹ️ The calendar above is showing",
    "— แต่ใบจองนี้และยอดคงเหลือในฟอร์มนี้มาจาก": "— but this booking sheet and its remaining-stock figures come from",
    "ฐานข้อมูลจริง": "the real database",
    "(สลับปุ่มมุมขวาบนเป็น \"ข้อมูลจริง\" เพื่อเห็นยอดตรงกัน)": "(switch the top-right button to \"Live data\" to see matching figures)",
    "ไปเติมจำนวน": "fill in the quantity",
    "โหลดข้อมูลไม่สำเร็จ": "Failed to load data",
    "ปฏิทินทำงานผิดพลาด": "The calendar hit an error",
    "ลองรีเฟรชหน้า หรือสลับกลับไปโหมดข้อมูลตัวอย่าง": "Try refreshing the page, or switch back to demo data mode",
    "คนที่เลือก": "the selected person",
    "อ่านข้อมูลไม่สำเร็จ": "Could not read the data",
    "ชิ้นที่ถูกจองรวม": "Total pieces booked",
    "วันที่ของหมด": "Sold-out days",
    "ถูกจองจนไม่เหลือ": "Booked until nothing is left",
    "วันที่หลายคนจองตรงกัน": "Days booked by several people",
    "ไม่มีของค้างคืน": "Nothing overdue",
    "ว่าง — ยังไม่มีใบจอง": "Free — no booking sheets yet",
    "⧸ มีของค้างคืนยังไม่กลับคลัง": "⧸ Some items are overdue and not back in stock yet",
    "ว่างทั้งเดือน": "No bookings all month",
    "ยังไม่มีข้อมูล": "No data yet",
    "ไม่ระบุชื่องาน": "No job name given",
    "ยังโหลดระบบ sign in ไม่ได้": "The sign-in system has not loaded yet",
    "ต้อง sign in ก่อนจองอุปกรณ์": "Sign in before booking equipment",
    "ยังไม่ทราบสิทธิ์ของบัญชีนี้": "This account's role is not known yet",
    "ปฏิทินด้านบนกำลังแสดงข้อมูลตัวอย่าง แต่ใบจองนี้จะบันทึกลงฐานข้อมูลจริง": "The calendar above is showing demo data, but this booking sheet will be saved to the real database",
    "เปิดฟอร์มสร้างใบจองของวันนั้น": "Open the booking sheet for that day",
    "ยังโหลดฟอร์มจองไม่ได้": "The booking form has not loaded yet",
    "window.BookingForm ไม่มีอยู่ — js/booking-form.js ยังไม่ได้ถูกโหลดในหน้านี้": "window.BookingForm is missing — js/booking-form.js has not been loaded on this page",
    "ตรวจว่า booking.html มี <script src=\"js/booking-form.js\"> อยู่ก่อน js/booking-calendar.js": "Check that booking.html loads js/booking-form.js before js/booking-calendar.js",
    "ยังโหลด js/booking-live.js ไม่ได้ — ฟอร์มจองใช้งานไม่ได้": "Could not load js/booking-live.js — the booking form is unavailable",
    "โหลดข้อมูลคลังไม่สำเร็จ": "Failed to load inventory data",
    "ตรวจยอดคงเหลือจากฐานข้อมูลไม่ได้": "Cannot check the remaining stock in the database",
    "ต้องเลือกวันที่จอง": "Choose a booking date",
    "ต้องเลือกวันที่จองอย่างน้อยหนึ่งวัน": "Choose at least one booking date",
    "เลือกวันที่จอง": "Choose booking dates",
    "เดือนก่อนหน้า": "Previous month",
    "เดือนถัดไป": "Next month",
    "ยืนยันวันที่": "Confirm dates",
    "วันที่เลือก": "selected dates",
    "ชื่อลูกค้า": "Client name",
    "ไม่ระบุชื่อลูกค้า": "Client name not specified",
    "(แก้ไข)": "(Edit)",
    "รายการต่อวัน": "Items per day",
    "งาน / ลูกค้า / สถานที่": "Job / Client / Location",
    "แก้ไขเฉพาะรายการของวันนี้ในใบจองนี้": "Edit the items for this date in this booking",
    "แก้ไขใบจองอุปกรณ์": "Edit equipment booking",
    "ใช้แทนชื่อเดิมทั้งใบงาน": "replaces the name for the entire job",
    "บันทึกแล้ว ชื่อลูกค้าจะเปลี่ยนทุกวันในใบงานเดียวกัน": "After saving, the client name will change for every date in this job",
    "ไม่พบประวัติที่ลบ หรือไม่มีสิทธิ์ลบ": "Booking history was not found or you do not have permission to delete it",
    "(เลือกได้หลายวันในปฏิทินเดียว)": "(select multiple dates in one calendar)",
    "เช่น บริษัท / ผู้ว่าจ้าง": "e.g. Company / client",
    "เลือกวันติดกันหรือเว้นช่วงได้ เช่น 1, 2, 3, 7, 8, 10 แล้วกดยืนยันวันที่ครั้งเดียว": "Choose consecutive or separate dates, such as 1, 2, 3, 7, 8, 10, then confirm once",
    "ออกกอง": "On location",
    "กำหนดสีประจำตัว": "Set member color",
    "กำหนดสีให้": "Set color for",
    "ยังเชื่อมต่อ Supabase ไม่ได้ — บันทึกใบจองไม่ได้": "Cannot reach Supabase — the booking sheet cannot be saved",
    "กำลังบันทึกใบจอง…": "Saving the booking sheet…",
    "บัญชีนี้ไม่มีสิทธิ์สร้างใบจอง — ต้อง sign in ด้วยบัญชี crew/admin ที่มีอยู่ในตาราง members": "This account cannot create booking sheets — sign in with a crew/admin account that exists in the members table",
    "(ไม่ระบุชื่อ)": "(no name given)",
    "ผู้จองคือคุณ — เปลี่ยนแทนคนอื่นไม่ได้": "You are the booker — this cannot be changed to someone else",
    "ยังไม่ได้เลือกวัน": "No day selected yet",
    "sign in ก่อนจึงจะบันทึกได้": "Sign in before saving",
    "บันทึกใบจอง": "Save booking sheet",
    "บันทึกใบจองแล้ว": "Booking sheet saved",
    "รายการนี้": "this item",
    "บัญชีนี้ไม่มีสิทธิ์ทำงานนี้ — แผงจัดการใบจองเป็นของ admin เท่านั้น": "This account cannot do that — the booking admin panel is for admins only",
    "ยังเชื่อมต่อ Supabase ไม่ได้ — ตรวจกล่อง \"การเชื่อมต่อ Supabase\" ด้านบนของหน้านี้": "Cannot reach Supabase — check the \"Supabase connection\" box at the top of this page",
    "ปักว่าเป็นของค้างคืน (จะกินสต็อกทุกวันจนกว่าจะบันทึกว่าคืนครบ)": "Mark as overdue (it keeps consuming stock every day until you record it as fully returned)",
    "ยกเลิกใบจองนี้ (ของทั้งหมดกลับเข้าคลัง)": "Cancel this booking sheet (all items go back to stock)",
    "กลับเป็นสถานะจองไว้": "Back to reserved",
    "ต้องระบุชื่องาน (job_name) ทุกใบจอง — ฐานข้อมูลจะปฏิเสธด้วย": "Every booking sheet needs a job name (job_name) — the database rejects it too",
    "วันที่ไม่ถูกต้อง — ต้องเป็นรูปแบบ วววว-ดด-วว": "Invalid date — it must be in YYYY-MM-DD format",
    "บันทึกการแก้ไขแล้ว": "Changes saved",
    "ไม่พบใบจองนี้ในรายการที่โหลดมา — กด \"ตรวจซ้ำ\" ก่อน": "This booking sheet is not in the loaded list — press \"Re-check\" first",
    "ยังไม่มีใบจองในช่วงนี้ — ทีมงานสร้างใบจองได้ที่หน้าปฏิทินจอง": "No booking sheets in this period — the crew can create them on the booking calendar page",
    "ของหมด": "Sold out",
    "กำลังโหลดใบจอง…": "Loading booking sheets…",
    "ยังโหลดข้อมูลไม่ได้": "The data has not loaded yet",
    "วันนี้และล่วงหน้า": "Today and upcoming",
    "ย้อนหลัง": "Past",
    "ไม่ระบุ Wh": "Wh not specified",
    "ซ่อน": "Hide",
    "ยังไม่ระบุ": "Not specified",
    "เว็บโหลดทีละไตรมาส (ไม่เกิน 92 วัน) อยู่แล้ว — ถ้าเห็นข้อความนี้แปลว่ามีบั๊กใน js/booking-calendar.js": "The web app already loads one quarter at a time (max 92 days) — if you see this message there is a bug in js/booking-calendar.js",
    "window.sb ไม่มีอยู่ — js/supabase-client.js ยังไม่ได้โหลด หรือยังไม่ได้กรอก URL/key": "window.sb is missing — js/supabase-client.js is not loaded, or the URL/key has not been filled in",

    // ---- รอบ 9: กลุ่มของในคลัง (แยกขาตั้งไฟ/อุปกรณ์กริปออกจากรายการไฟ) ----
    // รอบ 12 ยกเลิก "กลุ่ม" เขียนตายตัวแล้ว — ตอนนี้ "หมวดหมู่" เป็นข้อมูลในตาราง
    // public.item_categories ที่ admin เพิ่ม/แก้ชื่อ/ลบได้เองจากการ์ด
    // ป้ายหมวดจึงต้องมาจาก ItemGroups.label(key) ที่เลือกภาษาให้เอง (label_th / label_en)
    // "ห้าม" เอาชื่อหมวดมาใส่พจนานุกรมนี้เด็ดขาด เพราะ admin ตั้งชื่อใหม่ได้ตลอดเวลา
    // โค้ดจะตามไม่ทัน และโหมด ENG จะได้คำแปลเก่าที่เลิกใช้แล้ว
    // สองคำข้างล่างนี้ยังต้องเก็บไว้ เพราะยังเป็นตัวเลือกในช่อง "ชนิดข้อมูล" ของหน้าคลัง
    "ไฟ": "Lights",
    "ขาตั้งไฟ": "Stands",
    "อุปกรณ์กริป": "Grip",
    "เลือก Stand หรือ Grip เพื่อแยกของชิ้นนี้ออกจากกลุ่มไฟ — ใบจองจะขึ้นเป็นแท็บของตัวเอง ไม่ปนกับรายการไฟ": "Pick Stand or Grip to keep this item out of the lights — the booking sheet gives it its own tab instead of mixing it with the lighting list",

    // ---- รอบ 12: หมวดหมู่ใหญ่ (ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ) ----
    // เฉพาะ "คำของหน้าเว็บ" เท่านั้น — ชื่อหมวดจริง ๆ แปลโดย ItemGroups.label()
    "หมวดหมู่": "Category",
    "ชนิดข้อมูล": "Data type",
    "สรุปตามหมวดหมู่": "Summary by category",
    "จัดการหมวดหมู่": "Manage categories",
    "+ − จัดการหมวด": "+ − Manage categories",
    "+ เพิ่มหมวด": "+ Add category",
    "เพิ่ม / แก้ชื่อ / เลื่อนลำดับ / ลบหมวดหมู่": "Add / rename / reorder / delete categories",
    "เพิ่ม แก้ชื่อ เลื่อนลำดับ และลบได้เอง — มีผลทั้งเว็บทันที ไม่ต้องแก้โค้ด": "Add, rename, reorder and delete them yourself — it takes effect across the whole site immediately, with no code changes",
    "อัตโนมัติ (ระบบเดาจากชนิดให้)": "Automatic (inferred from the item type)",
    "หมวดที่แสดงในใบจองและบนการ์ด — เลือก \"อัตโนมัติ\" ระบบจะเดาจากชนิดให้": "The category shown on booking sheets and cards — pick \"Automatic\" to let the system infer it from the item type",
    "ชื่อหมวดภาษาไทย": "Category name in Thai",
    "ชื่อหมวดภาษาอังกฤษ": "Category name in English",
    "ชื่อหมวดใหม่ ภาษาไทย": "New category name in Thai",
    "ชื่อหมวดใหม่ ภาษาอังกฤษ": "New category name in English",
    "ชื่อหมวดใหม่ (ไทย) เช่น เสียง": "New category name (Thai), e.g. Sound",
    "English name เช่น Sound": "English name, e.g. Sound",
    "เลื่อนขึ้น": "Move up",
    "เลื่อนลง": "Move down",
    "ลบหมวด (ของในหมวดนี้ไม่หาย แค่กลับไปใช้หมวดที่ระบบเดาให้)": "Delete category (items in it are not lost — they fall back to the category the system infers)",
    "หมวด \"อื่น ๆ\" ลบไม่ได้ เพราะเป็นที่รองของที่จับหมวดไม่ได้ — ถ้าลบ ของที่ไม่รู้จักจะไปกองรวมในหมวดไฟ": "The \"Other\" category cannot be deleted because it catches items that match nothing — without it, unrecognised items would pile up under Lights",

    // ---- รอบ 14: ชื่อชนิด/ป้ายบนการ์ด · กล่องแก้ไขของ admin · ข้อความที่ยังปนอังกฤษ ----
    // เดิมเขียนอังกฤษตายตัว (Accessory/Hidden/Stock/sign in/login/import/Detail) จึงไม่เคยถูกแปลเป็นไทย
    // เพราะพจนานุกรมนี้ทำงานทางเดียวคือ ไทย -> อังกฤษ (ดู README หัวข้อ "สลับภาษา")
    "ถูกซ่อน": "Hidden",
    "แสดง": "Visible",
    "รหัส (ID) / หมวดหมู่": "ID / Category",
    "รหัส (ID)": "ID",
    "มุมลำแสง (Beam Angle)": "Beam Angle",
    "ขนาด": "Dimensions",
    "แสงขาว": "White light",
    "แสงสี": "Color light",
    "แบตเตอรี่": "Battery",
    "กระแสที่ 220V": "Current @ 220V",
    "ความจุแบตเตอรี่": "Battery Capacity",
    "กำลังไฟ": "Power",
    "ควบคุมไร้สาย": "Wireless control",
    "ยังไม่ระบุอุปกรณ์ที่ใช้ร่วมกัน": "No compatible items specified yet",
    "ผู้ดูแลระบบ: คลิกเพื่อแก้ไข / ซ่อน / ลบ": "Admin: click to edit / hide / delete",
    "จำนวนในคลังมาก → น้อย": "Stock: high → low",
    "จำนวนในคลังน้อย → มาก": "Stock: low → high",
    "ตรวจสอบเมื่อ:": "Checked:",
    "แหล่งอ้างอิง": "Sources",
    "ไม่มีแหล่งอ้างอิง": "No sources",
    "รายการเปลี่ยนแปลง": "Changes",
    "เพิ่มอุปกรณ์ใหม่": "Add a new item",
    "แก้ไขข้อมูลอุปกรณ์": "Edit item details",
    "+ เพิ่มอุปกรณ์": "+ Add item",
    "เพิ่มอุปกรณ์เสริมใหม่": "Add a new accessory",
    "เพิ่มอุปกรณ์เสริม": "Add accessory",
    "+ เพิ่มอุปกรณ์เสริม": "+ Add accessory",
    "แก้ไขอุปกรณ์เสริม": "Edit accessory",
    "แก้ไขอุปกรณ์": "Edit item",
    "แบรนด์ (brand)": "Brand (brand)",
    "ชื่อรุ่น (model)": "Model (model)",
    "ประเภท (category)": "Category (category)",
    "ชนิด (type)": "Type (type)",
    "กำลังไฟ หน่วย W (power)": "Power in W (power)",
    "น้ำหนัก หน่วย kg (weight)": "Weight in kg (weight)",
    "ค่า Lux (lux)": "Lux (lux)",
    "ค่า Lumens (lumens)": "Lumens (lumens)",
    "มุมลำแสง (beam)": "Beam angle (beam)",
    "ไร้สาย (wireless)": "Wireless (wireless)",
    "แบตเตอรี่ (battery)": "Battery (battery)",
    "ความจุแบตเตอรี่ หน่วย Wh (batteryWh)": "Battery capacity in Wh (batteryWh)",
    "แสงขาว (whiteLight)": "White light (whiteLight)",
    "แสงสี (color)": "Color light (color)",
    "สีของป้ายกำกับ (colorTagStyle)": "Color tag style (colorTagStyle)",
    "ค่า IP (ip)": "IP rating (ip)",
    "หน้าในไฟล์ PDF (pdfPage)": "PDF page (pdfPage)",
    "จำนวนในคลัง (stockCount)": "Stock count (stockCount)",
    "จำนวนชิ้นต่อชุด (unitsPerSet)": "Units per set (unitsPerSet)",
    "จำนวนชุดในคลัง (setCountInStock)": "Sets in stock (setCountInStock)",
    "ติดจอง (reserved)": "Reserved (reserved)",
    "ใช้อยู่ (inUse)": "In use (inUse)",
    "หมายเหตุเรื่องจำนวน (stockNote)": "Stock note (stockNote)",
    "ขนาด (dimensions)": "Dimensions (dimensions)",
    "อุปกรณ์เสริม (accessories)": "Accessories (accessories)",
    "รูป (image)": "Image (image)",
    "ชื่อ (name)": "Name (name)",
    "จำนวนในคลัง (stock)": "Stock (stock)",
    "รหัสอุปกรณ์ที่ใช้ร่วมกัน (compatibleWith)": "Compatible item IDs (compatibleWith)",
    "ใส่รหัสของอุปกรณ์ คั่นด้วยจุลภาค เช่น 28,29,30": "Enter item IDs separated by commas, e.g. 28,29,30",
    "เข้าสู่ระบบผู้ดูแลระบบ": "Sign in as admin",
    "กำลังนำเข้าข้อมูล...": "Importing…",
    "นำเข้าข้อมูลไม่สำเร็จ:": "Import failed:",
    "นี่คือบัญชีของคุณ — สิทธิ์ทีมงาน (crew) ใช้จองอุปกรณ์ได้อย่างเดียว": "This is your account — the crew role can only book equipment",
    "ไม่พบบัญชีของคุณในตาราง members — ให้ผู้ดูแลระบบ (admin) ตรวจสอบ": "Your account is not in the members table — ask an admin to check",
    "— บัญชีเหล่านี้เข้าสู่ระบบไม่ได้จนกว่าจะกด \"เปิดใช้งาน\" คืน": "— these accounts cannot sign in until you press \"Enable\"",
    "สิทธิ์ทีมงาน (crew) แก้ไขข้อมูลทีมงานไม่ได้ — ติดต่อผู้ดูแลระบบ (admin)": "The crew role cannot edit member data — contact an admin",
    "· ตอนนี้ปุ่ม \"แก้ไข / ซ่อน / ลบ\" จะปรากฏในกล่องรายละเอียดของอุปกรณ์และอุปกรณ์เสริม": "· the \"edit / hide / delete\" buttons now appear in the details panel of items and accessories",
    "· สิทธิ์ทีมงาน (crew) เห็นเฉพาะบัญชีของตัวเอง (ปุ่ม จอง จะพาไปหน้าปฏิทินจอง)": "· the crew role only sees their own account (the Book button opens the booking calendar)",
    "บัญชีนี้ถูกปิดใช้งานไว้ (active = false ในตาราง members) — ให้ผู้ดูแลระบบ (admin) เปิดก่อน": "This account is disabled (active = false in the members table) — ask an admin to enable it first",
    "โหมดผู้ดูแลระบบ (admin) ทำงานอยู่: มีปุ่มแก้ไข / ซ่อน / ลบ ในกล่องรายละเอียด": "Admin mode is on: edit / hide / delete buttons are in the details panel",
    "ถ้าเหลือผู้ดูแลระบบ (admin) ที่ใช้งานอยู่อีก ระบบจะบันทึกให้": "If another admin account is still active, the change is saved",

    // ---- รอบ 14: ข้อความเรื่องเข้าสู่ระบบ (เดิมเขียน sign in / login ปนไทย) ----
    "ใครเข้าสู่ระบบได้ และใครแก้ไขข้อมูลได้": "who can sign in and who can edit data",
    "ยังโหลดรายการจากคลังไม่ได้ — ต้องเข้าสู่ระบบก่อน": "The catalogue has not loaded yet — sign in first",
    "ยังโหลดระบบเข้าสู่ระบบไม่ได้": "The sign-in system has not loaded yet",
    "ต้องเข้าสู่ระบบก่อนจองอุปกรณ์": "Sign in first to book equipment",
    "ลองเข้าสู่ระบบบ่อยเกินไป — รอสักครู่แล้วลองใหม่": "Too many sign-in attempts — wait a moment and try again",
    "Supabase client ไม่พร้อมใช้งาน — เข้าสู่ระบบด้วย Supabase ไม่ได้": "The Supabase client is not ready — cannot sign in with Supabase",
    "เปิดใช้งาน (ให้เข้าสู่ระบบได้)": "Enabled (allowed to sign in)",

    // ---- รอบ 14: ข้อความฝั่ง admin ที่เดิมไม่เคยถูกตรวจ (js/admin*.js · js/inline-*-editor.js) ----
    "ข้อมูลวิ่งผ่านเน็ตจากฐานข้อมูลกลาง — แก้ไขแล้วซิงก์ทันทีทุกเครื่อง": "Data flows over the network from the central database — edits sync to every device at once",
    "ผ่าน": "OK",
    "ไม่ผ่าน": "Failed",
    "— รัน supabase/migration-2026-11-13-member-admin.sql แล้วกด \"ตรวจซ้ำ\"": "— run supabase/migration-2026-11-13-member-admin.sql, then press \"Re-check\"",
    "ปิดใช้งานบัญชีของคุณเอง?": "Disable your own account?",
    "สมาชิกรายนี้": "this member",
    "ปุ่มนี้ใช้ได้เฉพาะโหมด local — ตอนนี้ข้อมูลอยู่บน Supabase จึงไม่มีอะไรให้รีเซ็ต": "This button only works in local mode — the data now lives in Supabase, so there is nothing to reset",
    "โหลดข้อมูลตอนเปิดหน้าผู้ดูแลระบบไม่สำเร็จ:": "Failed to load data when opening the admin page:",
    "โหลด supabase-js ไม่สำเร็จ จึงเข้าสู่ระบบด้วย Supabase ไม่ได้ — ตรวจเน็ตแล้วรีเฟรชหน้าใหม่": "Failed to load supabase-js, so signing in with Supabase is not possible — check the network and refresh the page",
    "เหลือวันนี้": "Free today",
    "เชื่อมต่อ Supabase ไม่ได้ — ตรวจเน็ต / SUPABASE_URL / ว่า project ยัง active อยู่ไหม": "Cannot connect to Supabase — check the network / SUPABASE_URL / whether the project is still active",
    "บัญชีนี้ยังไม่ได้ยืนยันอีเมล — กดยืนยันในกล่องจดหมายก่อน หรือปิด Email confirm ใน Supabase": "This account has not confirmed its email — confirm it from the inbox first, or turn off Email confirm in Supabase",
    "API key ไม่ถูกต้องหรือหมดอายุ — ตรวจ SUPABASE_ANON_KEY ใน js/supabase-config.js": "The API key is invalid or expired — check SUPABASE_ANON_KEY in js/supabase-config.js",
    "ไม่พบบัญชีผู้ใช้นี้ใน Supabase — ต้องเพิ่มผู้ใช้ใน Authentication → Users ก่อน": "This user account was not found in Supabase — add the user under Authentication → Users first",
    "กรุณากรอกอีเมลและรหัสผ่านให้ครบ": "Please fill in both the email and the password",
    "เพิ่มรายการ": "Add",
    "บันทึก": "Save",
    "บันทึกข้อมูลอุปกรณ์ไม่สำเร็จ:": "Failed to save the item:",
    "รหัสประจำตัวห้ามเว้นว่าง": "The ID code cannot be empty",
    "บัญชีของคุณเอง": "your own account",
    "— รัน supabase/migration-2026-10-22-members.sql แล้วเข้าสู่ระบบใหม่": "— run supabase/migration-2026-10-22-members.sql, then sign in again",
    "ต้อง <strong>เข้าสู่ระบบ</strong> ก่อนจองอุปกรณ์ — ใบจองจะผูกกับชื่อของคุณอัตโนมัติ": "You must <strong>sign in</strong> before booking — the sheet is linked to your name automatically",
    // ป้ายกลุ่ม/ตัวเลือกของแผงกรองที่โมดูลเลือกภาษาเองผ่าน labelEn (ติด data-i18n-skip จึงไม่ถูกแปลซ้ำ)
    "อุปกรณ์เสริมที่ผูกอยู่": "Linked accessories",
    "มีอุปกรณ์เสริมผูกอยู่": "Has linked accessories",
    // เศษประโยคที่ JS ต่อท้ายแถวอุปกรณ์เสริมในหน้าสถานะสต็อก -> ดูใน PATTERN_PAIRS
    "หากต้องการแก้ไขอุปกรณ์เสริม ให้ปลดล็อกผู้ดูแลระบบผ่านหน้าเข้าสู่ระบบก่อน": "To edit accessories, unlock admin access on the sign-in page first",
    "ไม่พบอุปกรณ์เสริมตามคำค้น": "No accessories match the search",
    "ทีมงาน (crew) — จองได้อย่างเดียว": "crew — can only book",
    "ผู้ดูแลระบบ (admin) — แก้ไขข้อมูลได้": "admin — can edit data",
    "ไม่พบใบงานนี้ในข้อมูลที่โหลดอยู่": "This job is not in the data currently loaded",
    "ยังไม่ได้เข้าสู่ระบบ = โหมด": "Not signed in =",
    "จองของวันนี้ — ต้องเข้าสู่ระบบ": "Book for today — sign in required",
    "เข้าสู่ระบบก่อนจึงจะบันทึกได้": "Sign in before saving",
    "ต้องเข้าสู่ระบบก่อนดูปฏิทินข้อมูลจริง": "Sign in first to see the live calendar",
    "เซสชันหมดอายุ — กรุณาเข้าสู่ระบบใหม่": "Session expired — please sign in again",
    "ไปที่หน้าเข้าสู่ระบบ แล้วเข้าระบบอีกครั้ง": "Go to the sign-in page and sign in again",
    "ไปที่หน้าเข้าสู่ระบบ": "Go to the sign-in page",
    "กลับไปหน้าเข้าสู่ระบบ": "Back to the sign-in page",
    "บัญชีนี้ไม่มีสิทธิ์สร้างใบจอง — ต้องเข้าสู่ระบบด้วยบัญชีทีมงาน (crew) หรือผู้ดูแลระบบ (admin) ที่มีอยู่ในตาราง members": "This account cannot create bookings — sign in with a crew or admin account that exists in the members table",
    "ยังไม่ทราบสิทธิ์ของบัญชีนี้ — ": "This account's role is unknown — ",
    "จนกว่าผู้ดูแลระบบ (admin) จะตั้งสิทธิ์ให้": "until an admin assigns a role",
    "— ให้ผู้ดูแลระบบ (admin) เพิ่มรายชื่อก่อน จึงจะสร้างใบจองได้": "— ask an admin to add you first, then you can create bookings",
    "โหมดดูแบบสมาชิก — กำลังเห็นสิ่งที่สิทธิ์ทีมงาน (crew) เห็น (จองย้อนหลังไม่ได้)": "Member view — you see what the crew role sees (no backdated bookings)",
    "ข้อมูลจริงมีชื่อผู้จองอยู่ จึงเปิดให้เฉพาะบัญชีทีมงาน (crew) หรือผู้ดูแลระบบ (admin) ที่เข้าสู่ระบบแล้ว — ถ้าเข้าสู่ระบบแล้วยังติด แปลว่าบัญชีนี้ไม่มีแถวในตาราง members ให้ผู้ดูแลระบบ (admin) เพิ่มรายชื่อก่อน": "Live data contains booker names, so it is open only to signed-in crew or admin accounts — if it still fails after signing in, this account has no row in the members table and an admin must add it first",
    "ตั้งแต่วันจอง จนกว่าผู้ดูแลระบบ (admin) จะเคลียร์ — ปฏิทินจึงไม่บอกว่าวันถัดไปว่างทั้งที่ของยังไม่กลับคลัง": "from the booking date until an admin clears it — so the calendar will not show the next day as free while the gear has not come back",
    "ตรวจคิวคืนของและจัดการสถานะใบจอง": "Review returns and manage booking status",
    "วิธีใช้และข้อควรรู้": "How to use and important notes",
    "เมื่อของไม่กลับมาจริง ให้ปัก": "If gear has not actually been returned, mark it",
    "เพื่อกันการจองซ้ำ ใบค้างคืนจะกินสต็อกทุกวัน จนกด": "to prevent double booking. Overdue bookings reserve stock every day until you mark",
    "ระบบจึงบันทึกคืนทุกรายการและปล่อยสต็อกกลับ": "The system then records every item as returned and releases the stock",
    "การซ่อนแผงนี้จาก crew ไม่ใช่กำแพงความปลอดภัย — สิทธิ์จริงคุมด้วย RLS และ trigger ในฐานข้อมูล": "Hiding this panel from crew is not a security boundary — access is enforced by RLS and database triggers",
    "ตรวจยอดคงเหลือของวันที่เลือกไม่ได้": "Could not check availability for selected dates",
    "เลือกวันได้ไม่เกิน 45 วันต่อใบงาน": "Select no more than 45 dates per job",
    "เอาวันที่ออก": "Remove date",
    "เอาวันที่นี้ออก": "Remove this date",
    "เลือกวันที่ก่อน": "Choose a date first",
    "วันที่นี้อยู่ในรายการแล้ว": "This date is already selected",
    "วันที่ใช้งาน": "Usage dates",
    "(เลือกวันแยกกันได้ รวมถึงเว้นวัน)": "(Select separate dates, including gaps)",
    "เพิ่มวันที่": "Add date",
    "จำนวนที่เลือกจะถูกจองซ้ำในแต่ละวัน และตรวจสต็อกแยกทุกวันที่เลือก": "The selected quantities are booked on each chosen date and stock is checked for every date",
    "ใบจองของฉัน": "My bookings",
    "จบงาน": "Finish job",
    "จบงานแล้ว": "Job finished",
    "ยังไม่มีใบจอง": "No bookings yet",
    "ยังโหลดใบจองไม่ได้": "Could not load bookings",
    "กำลังโหลดใบจองของคุณ…": "Loading your bookings…",
    "ยืนยันจบงานและบันทึกว่าคืนของครบทุกวันที่เลือกแล้ว?": "Finish this job and confirm all items from all selected dates have been returned?",
    "โหลดใบจองไม่สำเร็จ": "Failed to load bookings",
    "สำรองและกู้คืนข้อมูลเว็บ": "Back up and restore website data",
    "บันทึกข้อมูลเว็บเป็นไฟล์บนเครื่องนี้ หรือ Restore จากไฟล์สำรอง": "Download website data to this device, or restore it from a backup file",
    "ไฟล์สำรองมีข้อมูลสมาชิกและรายการงาน เก็บไว้ในที่ปลอดภัย": "The backup contains member and job data. Store it securely.",
    "Restore จะแทนที่ข้อมูลเว็บปัจจุบันทั้งหมด และไม่รวมรหัสผ่าน/บัญชี Auth หรือการตั้งค่าระบบ Supabase": "Restore replaces all current website data. It does not include passwords, Auth accounts, or Supabase settings.",
    "ดาวน์โหลด Backup": "Download backup",
    "Restore จากไฟล์": "Restore from file",
    "กรอบ/พื้นแดง = ของไม่พอหรือถูกจองจนเต็ม · กดดูวันที่เพื่อเช็กยอดขาด/งานซ่อม": "Red border/fill means a shortage or fully booked day · open the date to check the shortage and repair details",
    "โหลดรายละเอียดงานซ่อมไม่สำเร็จ — ตรวจสาเหตุในหน้ารายการซ่อม": "Could not load repair details — check the repair list for the cause",
    "🔴 วันที่ของไม่พอ/มีของหมด": "🔴 Days with a shortage or fully booked items",
    "วันที่มีของไม่พอ/เต็ม": "Days with a shortage/full booking",
    "รวมวันที่มีงานซ่อมกระทบยอดจอง": "Includes days where repairs affect bookings",
    "· จำนวนพร้อมใช้น้อยกว่ายอดจอง": "· available stock is below the booked quantity",
    "ควรประสานยืมอุปกรณ์หรือปรับใบจองก่อนถึงวันงาน": "Arrange a loaner or adjust the booking before the job date",
    "ผู้จัดการจอง": "Booking manager",
    "ไฟล์ Backup": "Backup file",
    "· สิทธิ์ admin จัดการข้อมูลระบบและอุปกรณ์ได้": "· Admin can manage system data and equipment",
    "· สิทธิ์ booking จัดการใบจองทั้งหมดและรายการซ่อมได้": "· Booking can manage all reservations and repair records",
    "ตั้งรหัสผ่านใหม่ให้บัญชีเดิม": "Set a new password for the existing account",
    "ไม่เปลี่ยนบัญชีหรือประวัติการจอง · รหัสผ่านเดิมดูไม่ได้ · ต้องมีความยาวอย่างน้อย 12 ตัวอักษร": "Keeps the same account and booking history · old passwords cannot be viewed · at least 12 characters",
    "รหัสผ่านใหม่": "New password",
    "ยืนยันรหัสผ่านใหม่": "Confirm new password",
    "ตั้งรหัส": "Set password",
    "รหัสผ่านต้องยาว 12–128 ตัวอักษร": "Password must be 12–128 characters",
    "รหัสผ่านทั้งสองช่องไม่ตรงกัน": "The passwords do not match",
    "ไม่พบสมาชิกนี้แล้ว กรุณาปิดหน้าต่างและตรวจรายชื่อใหม่": "Member no longer found. Close this dialog and refresh the member list.",
    "ระบบตั้งรหัสผ่านยังไม่พร้อมใช้งาน": "Password management is not configured yet",
    "กำลังตั้งรหัสผ่าน…": "Setting password…",
    "ตั้งรหัสผ่านใหม่แล้ว · ส่งรหัสให้ผู้ใช้ผ่านช่องทางส่วนตัว": "Password updated · share it with the user through a private channel",
    "ตั้งรหัสผ่านไม่สำเร็จ": "Could not set the password",
    "ดูรายละเอียดการเชื่อมต่อ": "View connection details",
    "วันเดิมของใบงานยังคงอยู่ — เลือกวันเพิ่มได้ แล้วกดยืนยันวันที่ครั้งเดียว": "Keep the existing booking dates, add any new dates, then confirm once",
    "แก้ไขรายการในชุดใบงานเดิม · เพิ่มวันได้โดยคงรายการและกลุ่มเดิม": "Editing the existing booking group · add dates while keeping its items and group",
    "วันเดิมของใบงานยังเลือกอยู่ — เพิ่มวันใหม่ได้โดยไม่ทำให้ใบเดิมหาย": "Existing booking dates stay selected — add days without replacing the original booking",
    "วันเดิมของใบงาน — เพิ่มวันได้โดยคงวันนี้ไว้": "Existing booking date — keep this date selected when adding days",
  };

  // ---- พจนานุกรม: ข้อความที่มีค่าเปลี่ยนได้ --------------------------------
  // เขียนเป็น [แม่แบบไทย, แม่แบบอังกฤษ] โดยใช้ {} แทนช่องที่ JS เติมค่า
  // เช่น 'พบ {} รายการ' -> 'Found {} items'
  // ตอนใช้งาน แม่แบบไทยจะถูกแปลงเป็น regex (ทั้งประโยค ต้องตรงกับทั้งข้อความ)
  // เรียงตามความยาวจากมากไปน้อย เพื่อให้ประโยคเฉพาะเจาะจงชนะประโยคสั้น
  const PATTERN_PAIRS = [
    ["⚠ อุปกรณ์ในใบจองวันนี้มีไม่พอ — ขาดรวม {} ชิ้น", "⚠ Items in today's bookings are insufficient — short by {} pcs total"],
    ["{} รายการหมด", "{} items fully booked"],
    ["{} · {} ใบงาน", "{} · {} bookings"],
    ["ตรวจใบจองที่อาจได้รับผลกระทบไม่ได้ จึงยังไม่บันทึกงานซ่อม: {}", "Could not check affected bookings, so the repair was not saved: {}"],
    ["ใบงานที่ใช้รายการนี้: {}", "Jobs using this item: {}"],
    ["⚠ {} ขาด {} ชิ้น{}", "⚠ {} short {} pcs{}"],
    ["{} ขาด {}{}", "{} short {}{}"],
    ["{} ขาด {} ชิ้น{}", "{} short {} pcs{}"],
    ["{} ขาด {} ชิ้น", "{} short {} pcs"],
    ["ขาดรวม {} ชิ้น", "Total short: {} pcs"],
    ["ขาด {} ชิ้น", "Short {} pcs"],
    ["· ขาด {} รายการ", "· {} shortage(s)"],
    ["· ส่งซ่อม {} ชิ้น", "· {} pcs sent for repair"],
    ["ส่งซ่อม {} ชิ้น", "{} pcs sent for repair"],
    ["· ส่งซ่อม/งดใช้ {} ชิ้น", "· {} pcs in repair/unavailable"],
    ["ส่งซ่อม/งดใช้ {} ชิ้น", "{} pcs in repair/unavailable"],
    ["(ซ่อม {})", "({} under repair)"],
    ["· ของขาด {}", "· {} shortage(s)"],
    ["สิทธิ์ booking เห็นรายชื่อทีมงานเพื่อดูผู้จอง · booking ใช้งาน {} คน", "Booking role can see the staff roster · {} booking users active"],
    ["booking ใช้งาน {} คน", "{} booking users active"],
    ["จองได้ {} ชิ้น", "{} pcs available to book"],
    ["ขาด {} ชิ้น ({})", "Short {} pcs ({})"],
    ["{}: ขาด {} ชิ้น ({})", "{}: short {} pcs ({})"],
    ["{} — ขาด {} ชิ้น ({})", "{} — short {} pcs ({})"],
    ["เกินจำนวนที่มี สูงสุด {} ชุด", "Over stock limit; maximum {} sets"],
    ["เกินจำนวนที่มี สูงสุด {} ชิ้น", "Over stock limit; maximum {} items"],
    ["ใบงานเดียว · {} วัน", "One job · {} days"],
    ["ลูกค้า: {}", "Client: {}"],
    ["หมุนไปดู{}", "Go to {}"],
    ["พบ {} รายการ", "Found {} items"],
    ["พบ {} จาก {} รายการ", "Found {} of {} items"],
    ["กระแสรวมที่ {}V", "Total amps at {}V"],
    ["ค่าในฐานข้อมูล: {}", "Value in database: {}"],
    ["ทั้งหมด {} รายการ", "All {} items"],
    ["มีทั้งหมด {} ชิ้น", "Total in stock: {} pcs"],
    ["ถูกจองวันนี้ {} ชิ้น", "Booked today: {} pcs"],
    ["จ่ายออกจากคลังแล้ว {} ชิ้น", "Checked out: {} pcs"],
    ["จำนวนที่มี {} ชิ้น", "In stock: {} pcs"],
    ["วันนี้เหลือ {} ชิ้น", "{} pcs left today"],
    ["เปิดปฏิทินจอง แล้วเพิ่มรายการนี้ลงใบจองให้เลย — วันนี้เหลือ {} ชิ้น", "Opens the booking calendar and adds this item to a booking sheet — {} pcs left today"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ · คอลัมน์ติดจองพรุ่งนี้เป็นยอดของวันถัดไป", "Booking figures come from the real booking system — {} items are reserved today · the booked tomorrow column shows bookings for the next day"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ · ไม่สามารถอ่านยอดติดจองพรุ่งนี้ได้", "Booking figures come from the real booking system — {} items are reserved today · unable to read the booked tomorrow total"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ", "Booking figures come from the real booking system — {} items are reserved today"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ · จ่ายออกจากคลังแล้ว {} รายการ", "Booking figures come from the real booking system — {} items are reserved today · {} items checked out"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ · ยังมี {} รายการที่ไม่ระบุจำนวน (จองไม่ได้)", "Booking figures come from the real booking system — {} items are reserved today · {} items still have no quantity set (cannot be booked)"],
    ["ยอดจองอ่านจากระบบจองจริง — วันนี้มีของติดจอง {} รายการ · จ่ายออกจากคลังแล้ว {} รายการ · ยังมี {} รายการที่ไม่ระบุจำนวน (จองไม่ได้)", "Booking figures come from the real booking system — {} items are reserved today · {} items checked out · {} items still have no quantity set (cannot be booked)"],
    ["{} วันที่เลือก", "{} selected dates"],
    ["{} รายการ · คงค้าง {} ชิ้น", "{} lines · {} pcs outstanding"],
    ["บันทึกใบจองแล้ว — {} · {} รายการ · {} ชิ้นต่อวันที่เลือก", "Booking saved — {} · {} items · {} pcs on each selected date"],
    ["บันทึกแล้วจะโผล่บนปฏิทิน {} วันที่เลือกทันที", "It will appear on the calendar for all {} selected dates"],
    ["เลือกวันที่ {} แล้ว — กดเพิ่มวันที่เพื่อใส่วันเพิ่ม", "Selected {} — press Add date to include it"],
    ["ภาพรวมสต็อก {} วันข้างหน้า", "Stock overview for the next {} days"],
    ["รายการที่ยังไม่ระบุจำนวนในสต็อก · {} รายการ", "Items without a stock count · {} items"],
    ["รายการที่ถูกจองวันนี้ ({})", "Items booked today ({})"],
    ["โหลดแล้ว {} ใบจอง (แสดงสูงสุด {} ใบตามตัวกรอง)", "Loaded {} bookings (at most {} per filter)"],
    ["บันทึกว่าคืนครบแล้ว — เติมจำนวนที่คืนให้ {} รายการ ของกลับเข้าคลังและพ้นสถานะค้างคืน", "Return recorded — filled in the returned quantity for {} line(s); the gear is back in stock and no longer flagged overdue"],
    ["ภาพรวมปี {}", "Year {} overview"],
    ["ภาพรวมทั้งปี {} — แต่ละช่องคือหนึ่งวัน สีคือคนจอง", "Whole-year overview {} — each square is one day, the colour is the person who booked"],
    ["เปิดดู {} แบบเต็ม", "Open {} in full"],
    ["เดือน{} {}", "{} {}"],
    ["{} วัน", "{} days"],
    ["{} ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้ — ให้ admin เติมจำนวนก่อน", "{} has no stock quantity set, so it cannot be booked — ask an admin to fill it in first"],
    ["admin ใช้งาน {} คน · crew ใช้งาน {} คน · ปิดใช้งาน {} คน · ทั้งหมด {} แถว", "{} active admins · {} active crew · {} deactivated · {} rows in total"],
    ["มี {} บัญชีถูกปิดใช้งานไว้", "{} account(s) are deactivated"],
    ["อัปเดตล่าสุด {} · ตรวจโดย {} · แหล่งอ้างอิง {} แหล่ง", "Last updated {} · verified by {} · {} reference sources"],
    ["เพิ่ม {} จำนวน {} เข้าชุดแล้ว", "Added {} × {} to the set"],
    ["เพิ่ม {} จำนวน {} ชุดแล้ว", "Added {} × {} sets"],
    ["ซ่อน {} แล้ว", "Hidden {}"],
    ["ยกเลิกซ่อน {} แล้ว", "Unhid {}"],
    ["ลบ {} แล้ว", "Deleted {}"],
    ["บันทึกไม่สำเร็จ: {}", "Could not save: {}"],
    ["บันทึก {} แล้ว", "Saved {}"],
    ["ลบ Accessory “{}” ใช่หรือไม่?", "Delete accessory “{}”?"],
    ["ไม่พบรายการที่ตรงกับ {}", "No items match {}"],
    ["สมาชิก {}", "Member {}"],
    ["ต้องรัน {} เพื่อสร้าง {}, {} และ {}() ก่อน", "Run {} first to create {}, {} and {}()"],
    ["ต้องรัน {} เพื่อสร้าง {}() / {}() ก่อน", "Run {} first to create {}() / {}()"],
    ["ปิดใช้งาน {}?", "Deactivate {}?"],
    ["เพิ่ม {} เข้าชุดแล้ว", "Added {} to the set"],
    ["ตาราง {} ขาดคอลัมน์: {}", "Table {} is missing columns: {}"],
    ["ตาราง {}", "Table {}"],
    ["Accessories ของ {} {}", "Accessories for {} {}"],
    ["เลี้ยงโหลดได้นานประมาณ {}", "Runs the load for about {}"],
    ["บัญชีผู้จอง (member_id = {}) ไม่มีอยู่จริงหรือถูกปิดใช้งานไว้", "The booking member (member_id = {}) does not exist or is deactivated"],
    ["จำนวนที่คืน ({}) เกินจำนวนที่จอง ({})", "The returned quantity ({}) is more than the booked quantity ({})"],
    ["ไม่พบใบจองนี้ (id = {})", "Booking not found (id = {})"],
    ["ไม่พบรายการนี้ในฐานข้อมูล — {} id = {}", "This item is not in the database — {} id = {}"],
    ["รายการที่ {} ไม่มี item_id", "Line {} has no item_id"],
    ["รายการ {} ต้องจองอย่างน้อย 1 ชิ้น (ระบุมา {} ชิ้น)", "Line {} must book at least 1 piece (you sent {})"],
    ["item_type ต้องเป็น \"fixture\" หรือ \"accessory\" เท่านั้น (ได้ \"{}\")", "item_type must be \"fixture\" or \"accessory\" (got \"{}\")"],
    ["ช่วงวันที่กว้างเกิน 92 วัน (ขอมา {} วัน) — ให้แบ่งโหลดทีละไตรมาส", "The date range is wider than 92 days (you asked for {}) — load it one quarter at a time"],
    ["วันสิ้นสุด ({}) อยู่ก่อนวันเริ่มต้น ({})", "The end date ({}) is before the start date ({})"],
    ["{} ชิ้น", "{} pcs"],
    ["{} รายการ", "{} items"],
    ["{} รายการ · {} ชิ้น", "{} items · {} pcs"],
    ["คืนแล้ว {} ชิ้น · ยังไม่คืน {} ชิ้น", "Returned {} pcs · still out {} pcs"],
    ["{} ใบ", "{} sheets"],
    ["· {} รายการ", "· {} items"],
    ["อุปกรณ์ ({})", "Equipment ({})"],
    ["อุปกรณ์เสริม ({})", "Accessories ({})"],
    ["…และอีก {} รายการ", "…and {} more items"],
    ["ยอด {} วันข้างหน้า", "Next {} days"],
    ["หมด {} วันในปี {}", "Sold out on {} days in {}"],
    ["ภาพรวม {}", "Overview {}"],
    ["{} รายการหมด · {} ใบงาน · {}{}", "{} items sold out · {} booking sheets · {}{}"],
    ["วันนี้มี {} คนจอง ยอดด้านล่างหักของทุกใบแล้ว จึงเห็นจริงว่าเหลือให้คนอื่นอีกเท่าไหร่", "{} people booked today. The figures below net out every sheet, so you can see what is really left for others"],
    ["ภาพรวมทั้งปี {} — แต่ละช่องคือหนึ่งวัน สีคือคนจอง กดปุ่มเดือนมุมขวาบนของช่องเพื่อดูเดือนนั้นแบบเต็ม หรือกดวันที่เพื่อดูใบงาน", "Whole-year overview {} — each square is one day and the colour is the person who booked. Press the month button at the top-right corner of a square for the full month, or press a date to see its booking sheets"],
    ["ดูก่อนหน้า ปี {}", "View the previous year, {}"],
    ["ดูถัดไป ปี {}", "View the next year, {}"],
    ["ภาพรวมปี {} (←)", "Year {} overview (←)"],
    ["ภาพรวมปี {} (→)", "Year {} overview (→)"],
    ["กรองเฉพาะ {} ({} ใบจองในปี {})", "Filter to {} ({} bookings in {})"],
    ["{} — {} ใบงาน", "{} — {} booking sheets"],
    ["ใบจองปี {}", "Bookings in {}"],
    ["{} วันที่มีการจอง", "{} booked days"],
    ["มีของค้างคืน {} วัน", "{} days overdue"],
    ["⚠ ของหมด {} รายการ: {}", "⚠ {} items sold out: {}"],
    ["มี {}", "In stock: {}"],
    ["มี {} รายการที่ไม่พบในคลังตอนนี้ ({}) — ถูกลบออกจากระบบแล้ว จึงนำออกจากใบจอง", "{} items are no longer in the inventory ({}) — they were deleted, so they were removed from this sheet"],
    ["{} ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้", "{} has no quantity set in stock, so it cannot be booked"],
    ["{} ถูกจองเต็มจำนวนแล้วในวันที่ {}", "{} is fully booked on {}"],
    ["{} จองได้สูงสุด {} ชิ้นในวันที่ {} แล้ว", "{} can be booked up to {} pcs on {}"],
    ["{} เหลือ {} ชิ้นในวันที่ {} — ตั้งได้ไม่เกินนี้", "{} has {} pcs left on {} — you cannot set more than that"],
    ["จองย้อนหลังไม่ได้ — วันนี้คือ {}", "Back-dated booking is not allowed — today is {}"],
    ["ตรวจยอดคงเหลือของวันที่ {} แล้ว", "Remaining stock checked for {}"],
    ["บันทึกใบจองแล้ว — {} · {} รายการ · {} ชิ้น", "Booking sheet saved — {} · {} lines · {} pcs"],
    ["ไม่พบ {} id {} ในคลัง — เลือกรายการจากรายชื่อด้านล่าง", "{} id {} was not found in the inventory — pick an item from the list below"],
    ["มี {} · ติดจอง {} · เหลือ {}", "In stock {} · booked {} · left {}"],
    ["มี {} · เหลือ {}", "In stock {} · left {}"],
    ["{} — ต้องรัน supabase/migration-2026-11-13d-booking-calendar.sql และ -13e-booking-admin.sql ก่อน", "{} — run supabase/migration-2026-11-13d-booking-calendar.sql and -13e-booking-admin.sql first"],
    ["{} — ต้องรัน supabase/migration-2026-11-13d/-13e ก่อน (ยังไม่มีฟังก์ชันฝั่งฐานข้อมูล)", "{} — run supabase/migration-2026-11-13d/-13e first (the database functions do not exist yet)"],
    ["{}? กดตกลงเพื่อยืนยัน", "{}? Press OK to confirm"],
    ["{} แล้ว", "{} — done"],
    ["รายการ {}: {}", "Item {}: {}"],
    ["ของหมด {} · ค้างคืน {}", "{} sold out · {} overdue"],
    ["ของหมด {}", "{} sold out"],
    ["ไม่มีการหมด · ค้างคืน {}", "Nothing sold out · {} overdue"],
    ["{} นาที", "{} min"],
    ["{} ชม. {} นาที", "{} h {} min"],
    ["{} ชม.", "{} h"],
    ["{} · แบต {}", "{} · battery {}"],
    ["· ยังมี {} รายการที่ไม่ระบุจำนวน (จองไม่ได้)", "· {} items still have no quantity set (cannot be booked)"],
    ["มีจอง {} วัน", "{} booked days"],
    ["— {} ใบจอง · ของหมด {} รายการ", "— {} booking sheets · {} items sold out"],
    ["— {} ใบจอง", "— {} booking sheets"],
    ["วันนั้นมีอีก {} ใบงานของคนอื่น —", "That day has {} more job sheets from other people —"],
    ["ในใบจอง {}", "In this sheet: {}"],
    ["⚠️ {} — ฟอร์มจะยึดจำนวนสต็อกทั้งคลังเป็นเพดานชั่วคราว และฐานข้อมูลจะตรวจซ้ำอีกครั้งตอนบันทึก", "⚠️ {} — the form temporarily uses the total stock as its ceiling, and the database checks again when saving"],
    ["⚠️ บางส่วนโหลดไม่ได้: {}", "⚠️ Some parts failed to load: {}"],
    ["บันทึกแล้วจะโผล่บนปฏิทินวันที่ {} ทันที", "Once saved it shows up on the calendar for {} right away"],
    ["{} เหลือ {} ชิ้นในวันที่ {} แต่ระบุมา {} ชิ้น", "{} has {} pcs left on {} but {} pcs were entered"],
    ["{} ต้องจองอย่างน้อย 1 ชิ้น", "{} must be booked at least 1 pc"],
    ["· ค้างคืน {}", "· {} overdue"],
    ["รายการที่ถูกจอง{}", "Items booked {}"],
    ["คลังมี {} รายการ", "The inventory has {} items"],
    ["{} ใบจอง · {} คน · {} ชิ้น", "{} booking sheets · {} people · {} pcs"],
    ["{} ใบงาน · {} คน · {} รายการ · {} ชิ้น", "{} job sheets · {} people · {} lines · {} pcs"],
    ["อุปกรณ์ {} รายการ", "{} equipment items"],
    ["อุปกรณ์เสริม {} รายการ", "{} accessory items"],
    ["เหลือให้จอง {} ชิ้น", "{} pcs left to book"],
    ["— วันนี้มีของติดจอง {} รายการ", "— {} items are reserved today"],
    ["· จ่ายออกจากคลังแล้ว {} รายการ", "· {} items checked out"],

    // ---- รอบ 9: ป้ายแท็บกลุ่มของในใบจอง (ชื่อกลุ่ม + จำนวนในวงเล็บ) ----
    // "อุปกรณ์เสริม ({})" มีอยู่แล้วด้านบน จึงไม่ซ้ำที่นี่
    ["ไฟ ({})", "Lights ({})"],
    ["ขาตั้งไฟ ({})", "Stands ({})"],
    ["อุปกรณ์กริป ({})", "Grip ({})"],
    ["ตัวควบคุม ({})", "Controllers ({})"],
    ["แบตเตอรี่ ({})", "Power / Battery ({})"],

    // ---- รอบ 14: ประโยคที่มีค่าเปลี่ยนได้ของป้าย/ข้อความชุดใหม่ ----
    ["{} รายการ · จำนวน {}", "{} items · stock {}"],
    ["· จำนวน {}", "· stock {}"],
    ["อ่านสิทธิ์จากตาราง {} ไม่ได้", "Could not read the role from table {}"],
    // ---- รอบ 14: ประโยคเรื่องเข้าสู่ระบบที่มีชื่อตารางเปลี่ยนได้ ----
    ["ยังไม่มีตาราง {} ใน Supabase — รัน supabase/migration-2026-10-22-members.sql ก่อน แล้วเข้าสู่ระบบใหม่", "There is no {} table in Supabase yet — run supabase/migration-2026-10-22-members.sql first, then sign in again"],
    ["แก้ไขอุปกรณ์เสริม · {}", "Edit accessory · {}"],
    ["แก้ไขอุปกรณ์ · {}", "Edit item · {}"],
    ["นำเข้าข้อมูลแล้ว: อุปกรณ์ {} รายการ, อุปกรณ์เสริม {} รายการ", "Imported: {} items, {} accessories"],
    ["อุปกรณ์ {} รายการ · อุปกรณ์เสริม {} รายการ · ถูกซ่อน {} รายการ", "{} items · {} accessories · {} hidden"],
    ["ผู้ดูแลระบบ (admin) ใช้งาน {} คน · ทีมงาน (crew) ใช้งาน {} คน · ปิดใช้งาน {} คน · ทั้งหมด {} แถว", "{} admin accounts active · {} crew accounts active · {} disabled · {} rows in total"],
    ["เข้าสู่ระบบสำเร็จ แต่ไม่พบบัญชี {} ในตาราง {}", "Signed in successfully, but no account {} was found in table {}"],
    ["บัญชี {} เข้าสู่ระบบสำเร็จแล้ว สิทธิ์เป็น \"{}\"", "Account {} signed in successfully with the role \"{}\""],
    ["เพิ่มอุปกรณ์ {} {} แล้ว", "Added item {} {}"],
    ["เพิ่มอุปกรณ์ {} แล้ว", "Added item {}"],
    ["เพิ่มอุปกรณ์เสริม {} แล้ว", "Added accessory {}"],
  ];

  let patterns = null;

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function buildPatterns() {
    if (patterns) return patterns;
    patterns = PATTERN_PAIRS
      .map(([th, en]) => {
        const parts = String(th).split('{}');
        const re = new RegExp(`^\\s*${parts.map(escapeRe).join('([\\s\\S]+?)')}\\s*$`);
        return { re, slots: parts.length - 1, en: String(en), th, len: String(th).length };
      })
      .sort((a, b) => b.len - a.len);
    return patterns;
  }

  // ---- สถานะภาษา -----------------------------------------------------------
  let lang = 'th';

  function readStored() {
    try {
      const v = String((typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY)) || '');
      return v === 'en' ? 'en' : 'th';
    } catch (e) { return 'th'; }
  }

  function store(l) {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, l); } catch (e) { /* โหมดไม่เก็บถาวร */ }
  }

  function get() { return lang; }
  function isEn() { return lang === 'en'; }

  // ---- แปลข้อความ ----------------------------------------------------------
  function translate(text, depth = 0) {
    if (lang !== 'en') return text;
    const raw = String(text === null || text === undefined ? '' : text);
    if (!THAI_RE.test(raw)) return raw;

    // ข้อความใน HTML มักมีขึ้นบรรทัดใหม่/ย่อหน้าอยู่กลางประโยค
    // ถ้าเทียบแบบดิบ ๆ จะไม่เจอคำแปลทั้งที่มีอยู่ในพจนานุกรม
    // จึงยุบช่องว่างทุกชนิดให้เป็นช่องว่างเดียวก่อนค้น แล้วค่อยประกอบช่องว่างหัวท้ายคืน
    const lead = (raw.match(/^\s*/) || [''])[0];
    const trail = (raw.match(/\s*$/) || [''])[0];
    const norm = raw.replace(/\s+/g, ' ').trim();

    if (Object.prototype.hasOwnProperty.call(EXACT, norm)) {
      return `${lead}${EXACT[norm]}${trail}`;
    }

    const hit = buildPatterns().find((p) => p.re.test(norm));
    if (!hit) return raw;                       // ไม่รู้จัก -> คงภาษาไทยเดิม
    const m = hit.re.exec(norm);
    let i = 0;
    // ช่อง {} บางช่อง JS ยัด "ข้อความไทยอีกประโยค" เข้ามา (เช่น ข้อความผิดพลาดจาก provider)
    // ถ้าไม่แปลข้างในด้วย ผู้ใช้จะเห็นไทยครึ่งอังกฤษครึ่งในโหมด EN จึงแปลซ้อนลงไปอีก 1 ชั้น
    // (จำกัด depth ไว้ที่ 1 กันวนไม่จบ และข้อความที่ไม่รู้จักก็ยังคงเป็นไทยเหมือนเดิม)
    return hit.en.replace(/\{\}/g, () => {
      i += 1;
      const v = m[i] === undefined ? '' : m[i];
      return depth > 0 ? v : translate(v, 1);
    });
  }

  // แปลสำหรับใช้ในโค้ด JS (ข้อความที่ยังไม่ลง DOM)
  const t = translate;

  // ---- ตัวเดิน DOM ---------------------------------------------------------
  // เก็บต้นฉบับไทยของ node ที่แปลแล้วไว้ เพื่อให้สลับกลับเป็นไทยได้
  // และเพื่อให้รู้ว่าข้อความถูก JS เขียนทับหรือไม่ (ถ้าทับ ต้องแปลใหม่จากค่าใหม่)
  const memo = new WeakMap();

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'HEAD', 'TITLE']);
  const TRANS_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  function shouldSkip(el) {
    let node = el;
    while (node && node.tagName) {
      if (SKIP_TAGS.has(node.tagName)) return true;
      if (node.getAttribute && node.getAttribute('data-i18n-skip') !== null) return true;
      node = node.parentNode;
    }
    return false;
  }

  function textNodes(root) {
    const out = [];
    const walker = (typeof document !== 'undefined' && document.createTreeWalker)
      ? document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, null)
      : null;
    if (walker) {
      let n = walker.nextNode();
      while (n) { out.push(n); n = walker.nextNode(); }
      return out;
    }
    // fallback สำหรับชุดตรวจที่ไม่ได้จำลอง TreeWalker
    const rec = (node) => {
      if (!node) return;
      if (node.nodeType === 3) { out.push(node); return; }
      if (node.nodeType !== 1 || shouldSkip(node)) return;
      (node.children || []).forEach(rec);
    };
    rec(root);
    return out;
  }

  function applyToNode(node) {
    const current = node.nodeValue;
    if (!current) return;
    const m = memo.get(node);

    if (lang === 'th') {
      // กลับเป็นไทย: ทำเฉพาะเมื่อข้อความยังเป็นคำแปลที่เราใส่ไว้
      // (ถ้า JS เขียนทับไปแล้ว ให้แปลค่าใหม่แทน ไม่ใช่เอาของเก่าไปทับ)
      if (m && current === m.en) { node.nodeValue = m.th; memo.delete(node); return; }
      if (m) memo.delete(node);
      return;
    }

    // ลำดับสำคัญ: ต้องเช็คก่อนว่าข้อความยังเป็น "คำแปลที่เราใส่ไว้" หรือไม่
    // ถ้าเช็ค THAI_RE ก่อน memo จะถูกล้างตอน apply() รอบสอง แล้วสลับกลับไทยไม่ได้
    if (m && current === m.en) return;                  // แปลไว้แล้ว
    if (!THAI_RE.test(current)) { if (m) memo.delete(node); return; }
    const en = translate(current);
    if (en === current) return;                          // ไม่มีคำแปล -> คงไทย
    if (!m || m.th !== current) memo.set(node, { th: current, en });
    node.nodeValue = en;
  }

  function applyToAttrs(el) {
    if (!el || !el.attributes) return;
    const m = memo.get(el) || (memo.set(el, {}), memo.get(el));
    TRANS_ATTRS.forEach((a) => {
      if (!el.hasAttribute || !el.hasAttribute(a)) { if (m[a]) delete m[a]; return; }
      const v = el.getAttribute(a);
      if (!v) return;
      if (lang === 'th') {
        if (m[a] && v === m[a].en) { el.setAttribute(a, m[a].th); delete m[a]; }
        return;
      }
      if (m[a] && v === m[a].en) return;                // แปลไว้แล้ว (ตรวจก่อน THAI_RE เหมือนกัน)
      if (!THAI_RE.test(v)) { delete m[a]; return; }
      const en = translate(v);
      if (en === v) return;
      m[a] = { th: v, en };
      el.setAttribute(a, en);
    });
  }

  function elements(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const list = Array.prototype.slice.call(root.querySelectorAll('*'));
    if (root.tagName && root.tagName !== 'HTML') list.unshift(root);
    return list;
  }

  let applying = false;

  let origTitle = null;

  function applyTitle() {
    if (typeof document === 'undefined' || typeof document.title !== 'string') return;
    if (origTitle === null) origTitle = document.title;
    document.title = lang === 'en' ? translate(origTitle) : origTitle;
  }

  function apply(root) {
    const scope = root || (typeof document !== 'undefined' ? document.body : null);
    if (!scope) return;
    applying = true;
    try {
      applyTitle();
      textNodes(scope).forEach(applyToNode);
      elements(scope).forEach((el) => { if (!shouldSkip(el)) applyToAttrs(el); });
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.setAttribute('lang', lang === 'en' ? 'en' : 'th');
      }
    } finally {
      applying = false;
    }
  }

  // ---- ปุ่มสลับภาษา (ขวาสุดของจอ) ------------------------------------------
  function buttonHtml() {
    const L = LABELS[lang] || LABELS.th;
    return `${L.flag}<span class="lang-code">${L.code}</span>`;
  }

  function ensureButton() {
    if (typeof document === 'undefined' || !document.body) return null;
    let btn = document.getElementById('langToggle');
    const created = !btn;
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'langToggle';
      btn.type = 'button';
      if (btn.setAttribute) { btn.setAttribute('id', 'langToggle'); btn.setAttribute('type', 'button'); }
      btn.className = 'lang-toggle';
      btn.setAttribute('data-i18n-skip', '');
      document.body.appendChild(btn);
    }

    // ผูกเหตุการณ์คลิก "ไม่ว่าปุ่มจะมาจาก HTML หรือสร้างใหม่"
    //
    // บั๊กที่เคยเกิด: ปุ่มถูกวางไว้ใน HTML ทั้ง 8 หน้าแล้ว (เพื่อให้ไม่กระตุกตอนโหลด)
    // โค้ดเดิมผูก click ไว้ในกิ่ง "สร้างปุ่มใหม่" เท่านั้น -> getElementById เจอปุ่มจาก HTML
    // จึงข้ามกิ่งนั้นไปทั้งกิ่ง -> ปุ่มกดไม่ติดเลย สลับภาษาไม่ได้
    // (ชุดตรวจเดิมจับไม่ได้เพราะ DOM ปลอมไม่มีปุ่มนี้ไว้ก่อน จึงเดินเข้ากิ่งสร้างใหม่เสมอ)
    const mark = btn.dataset || (btn.dataset = {});
    if (!mark.i18nBound && typeof btn.addEventListener === 'function') {
      mark.i18nBound = '1';
      btn.addEventListener('click', (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        toggle();
      });
    }
    // ปุ่มถูกวางไว้ใน HTML ทุกหน้าแล้ว (hidden) — เติมธง/รหัสภาษาแล้วเปิดให้โผล่
    if (btn.hasAttribute && btn.hasAttribute('hidden')) btn.removeAttribute('hidden');
    const L = LABELS[lang] || LABELS.th;
    btn.innerHTML = buttonHtml();
    btn.setAttribute('title', L.tip);
    btn.setAttribute('aria-label', L.aria);
    btn.setAttribute('data-lang', lang);
    return btn;
  }

  function toggle() {
    const next = lang === 'en' ? 'th' : 'en';
    // ถ้ากำลังกรอกฟอร์มจองค้างไว้ การรีโหลดจะทำให้ข้อมูลที่พิมพ์หายไป
    // จึงถามก่อน — แต่ไม่ได้ห้าม (ผู้ใช้อาจตั้งใจสลับจริง ๆ)
    try {
      const F = typeof window !== 'undefined' ? window.BookingForm : null;
      if (F && typeof F.isOpen === 'function' && F.isOpen()
        && typeof window.confirm === 'function'
        && !window.confirm(lang === 'en'
          ? 'Switching language reloads the page — the booking form you are filling will be lost. Continue?'
          : 'การสลับภาษาจะรีโหลดหน้า — ฟอร์มจองที่กรอกค้างไว้จะหายไป ต้องการสลับต่อหรือไม่?')) {
        return;
      }
    } catch (e) { /* ถามไม่ได้ก็สลับไปเลย */ }
    set(next);
  }

  // ตั้งภาษาแล้วรีโหลด — ให้ทุกโมดูลเรนเดอร์ใหม่ด้วยภาษาและยุค (พ.ศ./ค.ศ.) ที่ถูก
  function set(next, opts) {
    const l = next === 'en' ? 'en' : 'th';
    store(l);
    lang = l;
    if (opts && opts.noReload) { apply(); ensureButton(); return l; }
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
    return l;
  }

  // ---- วันที่: ปี พ.ศ. (ไทย) / ค.ศ. (อังกฤษ) -------------------------------
  const TH_MONTHS_LONG = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const EN_MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const TH_DOW_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const EN_DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // พ.ศ. = ค.ศ. + 543 · โหมดอังกฤษต้องใช้ ค.ศ. (2026) ไม่ใช่ 2569
  function yearOffset() { return lang === 'en' ? 0 : 543; }
  function yearOf(ceYear) { return Number(ceYear) + yearOffset(); }
  function monthLong(i) { return (lang === 'en' ? EN_MONTHS_LONG : TH_MONTHS_LONG)[i] || ''; }
  function monthShort(i) { return (lang === 'en' ? EN_MONTHS_SHORT : TH_MONTHS_SHORT)[i] || ''; }
  function dowLong(i) { return (lang === 'en' ? EN_DOW_LONG : TH_DOW_LONG)[i] || ''; }

  function splitISO(iso) {
    const p = String(iso || '').split('-').map(Number);
    if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return null;
    // เดือน/วันเกินจริงต้องปฏิเสธ ไม่ใช่เดาเป็นวันอื่นให้ผู้ใช้งง
    if (p[1] < 1 || p[1] > 12 || p[2] < 1 || p[2] > 31) return null;
    return { y: p[0], m: p[1] - 1, d: p[2] };
  }

  // 'long' -> "พฤหัสบดี 13 พฤศจิกายน 2569" / "Thu 13 November 2026"
  // 'short' -> "13 พ.ย." / "13 Nov"
  // 'mini' -> "พ.ย. 69" / "Nov 26"
  function formatDate(iso, style) {
    const p = splitISO(iso);
    if (!p) return iso || '';
    if (style === 'short') return `${p.d} ${monthShort(p.m)}`;
    // 'shortYear' -> "13 พ.ย. 69" (ไทย) / "13 Nov 26" (อังกฤษ)
    if (style === 'shortYear') return `${p.d} ${monthShort(p.m)} ${String(yearOf(p.y)).slice(-2)}`;
    if (style === 'mini') return `${monthShort(p.m)} ${String(yearOf(p.y)).slice(-2)}`;
    if (style === 'monthYear') return `${monthLong(p.m)} ${yearOf(p.y)}`;
    const dow = lang === 'en'
      ? EN_DOW_LONG[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()]
      : TH_DOW_LONG[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()];
    return lang === 'en'
      ? `${dow} ${p.d} ${monthLong(p.m)} ${yearOf(p.y)}`
      : `${dow} ${p.d} ${monthLong(p.m)} ${yearOf(p.y)}`;
  }

  // ---- เริ่มทำงาน -----------------------------------------------------------
  let observer = null;
  let timer = null;

  function start() {
    lang = readStored();
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('lang', lang === 'en' ? 'en' : 'th');
    }
    ensureButton();
    apply();

    if (typeof MutationObserver === 'undefined' || observer) return;
    observer = new MutationObserver(() => {
      if (applying) return;
      // หน่วงไว้รวมก้อนเดียว — การ์ดอุปกรณ์เรนเดอร์ทีละร้อยแถว
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; if (!applying) apply(); }, 60);
    });
    try {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch (e) { /* ถ้า observe ไม่ได้ก็ยังแปลตอนโหลดหน้าได้ */ }
  }

  // รันทันทีที่สคริปต์โหลด (ไม่ต้องรอ DOMContentLoaded เพราะสคริปต์อยู่ท้าย body)
  if (typeof document !== 'undefined' && document.body) start();
  else if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', start);
  }

  return {
    start,
    apply,
    get,
    isEn,
    set,
    toggle,
    translate,
    t,
    yearOffset,
    yearOf,
    monthLong,
    monthShort,
    dowLong,
    formatDate,
    ensureButton,
    labels: LABELS,
    // เปิดให้ชุดตรวจอ่านพจนานุกรมได้
    _dict: EXACT,
    _patterns: PATTERN_PAIRS,
    _storageKey: STORAGE_KEY,
  };
})();

if (typeof window !== 'undefined') window.I18N = I18N;
