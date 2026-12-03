-- =============================================================================
-- migration-2026-12-03f-item-subtype.sql
-- เพิ่มคอลัมน์ sub_type ให้ view v_item_stock เพื่อแยก "ขาตั้งไฟ / อุปกรณ์กริป"
-- ออกจาก "รายการไฟ" บนหน้าจอ
--
-- ⚠️ ไฟล์นี้เป็น "บันทึกไว้ให้อ่าน" เท่านั้น — รันบนโปรเจกต์จริงไปแล้วเมื่อ
--    2026-12-03 ผ่าน Supabase connector ไม่ต้องรันซ้ำ (รันซ้ำก็ไม่พัง เพราะ
--    create or replace view เป็น idempotent แต่จะเสียเวลาเปล่า)
--
-- -----------------------------------------------------------------------------
-- ทำไมต้องทำแบบนี้ (อ่านก่อนแก้)
-- -----------------------------------------------------------------------------
-- booking_items.item_type มี CHECK constraint รับได้แค่ 'fixture' | 'accessory'
-- และความหมายของมันคือ "แถวนี้มาจากตารางไหน" ไม่ใช่ "ของชนิดไหน":
--     'fixture'   = แถวจาก public.fixtures
--     'accessory' = แถวจาก public.accessories
--
-- เพราะฉะนั้นขาตั้งไฟกับอุปกรณ์กริปจึง *ไม่ต้อง* มี item_type ใหม่
-- แค่เก็บในตาราง fixtures ตามเดิม แล้วใส่คอลัมน์ type = 'stand' หรือ 'grip'
-- (คอลัมน์ fixtures.type เป็น text เปล่า ๆ ไม่มี CHECK — เพิ่มค่าใหม่ได้เลย)
-- ตอนจองก็ส่ง item_type = 'fixture' เหมือนเดิมทุกประการ
--
-- ผลคือไม่ต้องแตะอะไรที่เกี่ยวกับการคำนวณจำนวนคงเหลือเลย:
--   booking_check_stock() · item_availability_between() · booking_day_flags_between()
--   create_booking() · settle_booking() · v_item_availability · v_booking_stale
--   และ RLS policy ทั้ง 8 ตัว — ทุกอย่างยังใช้ item_type สองค่าเดิม
--
-- คอลัมน์ sub_type ที่เพิ่มเข้ามาจึงเป็น "ข้อมูลสำหรับจัดกลุ่มบนหน้าจอ" ล้วน ๆ
-- หน้าเว็บ (js/item-groups.js) เอาไปจับกลุ่มเป็นแท็บ:
--   ไฟ · ขาตั้งไฟ · อุปกรณ์กริป · ตัวควบคุม · แบตเตอรี่ · อุปกรณ์เสริม
--
-- -----------------------------------------------------------------------------
-- กติกาของ create or replace view
-- -----------------------------------------------------------------------------
-- Postgres อนุญาตให้ "เพิ่มคอลัมน์ต่อท้าย" เท่านั้น ห้ามลบ/สลับ/เปลี่ยนชนิด
-- ของคอลัมน์เดิม จึงต่อ sub_type ไว้ท้ายสุด และคงนิยามเดิมทุกตัวอักษร
-- grant เดิม (anon, authenticated) ติดอยู่กับ view อยู่แล้ว ไม่หายไปไหน
-- =============================================================================

create or replace view public.v_item_stock as
 select 'fixture'::text                                                              as item_type,
        f.id                                                                         as item_id,
        concat_ws(' '::text, nullif(btrim(f.brand), ''::text),
                               nullif(btrim(f.model), ''::text))                      as item_name,
        f.stock_count::numeric                                                        as stock,
        f.hidden                                                                      as hidden,
        -- ใหม่: fixtures.type = fixture / controller / power / accessory / stand / grip
        nullif(btrim(lower(f.type)), ''::text)                                        as sub_type
   from public.fixtures f
union all
 select 'accessory'::text                                                             as item_type,
        a.id                                                                          as item_id,
        nullif(btrim(a.name), ''::text)                                               as item_name,
        public.parse_stock_text(a.stock)                                              as stock,
        a.hidden                                                                      as hidden,
        -- ใหม่: ตาราง accessories ไม่มีคอลัมน์ type จึงใช้ category แทน
        nullif(btrim(lower(a.category)), ''::text)                                    as sub_type
   from public.accessories a;

-- =============================================================================
-- วิธีใช้ (สำหรับคนเพิ่มของเข้าคลัง)
-- =============================================================================
-- อยากได้ "ขาตั้งไฟ" เป็นกลุ่มของตัวเองบนหน้าจอ → เพิ่มแถวใน public.fixtures
-- แล้วใส่ type เป็นคำใดคำหนึ่งที่ js/item-groups.js รู้จัก เช่น
--
--   insert into public.fixtures (brand, model, category, type, stock_count)
--   values ('Manfrotto', '5005B', 'Stand', 'stand', 6);
--
--   insert into public.fixtures (brand, model, category, type, stock_count)
--   values ('Matthews', 'Grip Kit 12 pcs', 'Grip', 'grip', 2);
--
-- คำที่ยอมรับ (ตัวพิมพ์ใหญ่เล็ก/ขีด/เว้นวรรค ไม่สำคัญ):
--   stand  → stand · light stand · lighting stand · tripod · c-stand · crank stand
--            · baby stand · combo stand · wind up · riser · ขาตั้ง · ขาตั้งไฟ
--   grip   → grip · grip gear · flag · cutter · floppy · sandbag · clamp · grip arm
--            · boom arm · magic arm · cardellini · diffusion frame · rig · rigging
--            · กริป · อุปกรณ์กริป · ของกริป
--
-- ถ้าใส่คำที่นอกเหนือจากนี้ ของชิ้นนั้นจะกลับไปอยู่ในแท็บ "ไฟ" (ค่าตั้งต้นของ
-- ตาราง fixtures) — ไม่หาย ไม่พัง แค่ไม่แยกกลุ่มให้ เพิ่มคำใหม่ได้ที่
-- ALIASES ใน js/item-groups.js ที่เดียว ทั้งเว็บจะตามกันทัน
--
-- หมายเหตุ: stock_count ต้องกรอกเป็นตัวเลขเสมอ ถ้าเว้นว่างไว้ (NULL) หน้าเว็บจะ
-- ขึ้นว่า "ยังไม่ระบุจำนวน — จองไม่ได้" ตามกติกาเดิม
-- =============================================================================

-- -----------------------------------------------------------------------------
-- ต่อ: v_item_availability ก็ต้องมี sub_type ด้วย
-- -----------------------------------------------------------------------------
-- js/booking-store.js อ่านจาก v_item_availability (ไม่ใช่ v_item_stock) เพื่อทำ
-- stock pill บนการ์ดอุปกรณ์และรายการในแผงจัดการใบจองของ admin
-- ถ้า view ตัวนี้ไม่มี sub_type แผงแก้ใบจองจะบอกได้แค่ว่า "อุปกรณ์ / อุปกรณ์เสริม"
-- แต่บอกไม่ได้ว่าเป็นขาตั้งไฟหรือกริป
--
-- เพิ่มคอลัมน์ sub_type ต่อท้ายสุด (หลัง out_count) ตามกติกาของ create or replace view
-- และคงนิยามเดิมของทุกคอลัมน์ไว้ทุกตัวอักษร
-- -----------------------------------------------------------------------------

create or replace view public.v_item_availability as
 with items as (
   select v.item_type, v.item_id, v.item_name, v.stock, v.hidden, v.sub_type
     from public.v_item_stock v
 ), booked as (
   select bi.item_type, bi.item_id,
          sum(greatest(bi.quantity - coalesce(bi.returned_quantity, 0), 0)) as qty,
          sum(greatest(bi.quantity - coalesce(bi.returned_quantity, 0), 0))
              filter (where b.status in ('checked_out','overdue')) as out_qty
     from public.booking_items bi
     join public.bookings b on b.id = bi.booking_id
    where b.status <> 'cancelled'
      and (b.booking_date = public.biz_today() or b.status = 'overdue')
    group by bi.item_type, bi.item_id
 )
 select i.item_type,
        i.item_id,
        coalesce(nullif(btrim(i.item_name), ''), (i.item_type || ' id ') || i.item_id) as item_name,
        i.stock,
        coalesce(b.qty, 0)::integer as booked,
        case when i.stock is null then null::integer
             else greatest(i.stock - coalesce(b.qty, 0)::numeric, 0::numeric)::integer end as available,
        (i.stock is null) as stock_unknown,
        i.hidden,
        coalesce(b.out_qty, 0)::integer as out_count,
        i.sub_type                                    -- ใหม่ (ต่อท้ายสุด)
   from items i
   left join booked b on b.item_type = i.item_type and b.item_id = i.item_id;

-- ตรวจหลังรัน: จำนวนแถวและยอด booked/out_count ต้องเท่าเดิม และมี sub_type ครบ
-- select item_type, sub_type, count(*) from public.v_item_stock group by 1, 2 order by 1, 3 desc;
-- select item_type, sub_type, count(*), sum(booked), sum(out_count)
--   from public.v_item_availability group by 1, 2 order by 1, 3 desc;
