import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond(405, { error: 'ใช้คำสั่ง POST เท่านั้น' });

  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.toLowerCase().startsWith('bearer ')
    ? authorization.slice(7).trim()
    : '';
  if (!token) return respond(401, { error: 'กรุณาเข้าสู่ระบบใหม่' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond(500, { error: 'ระบบตั้งค่าไม่ครบ กรุณาติดต่อผู้ดูแลระบบ' });
  }

  try {
    // Verify the caller's bearer token with Supabase Auth; never trust a role sent by the browser.
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return respond(401, { error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: operator, error: operatorError } = await adminClient
      .from('members').select('role,active').eq('auth_uid', authData.user.id).maybeSingle();
    if (operatorError) return respond(500, { error: 'ตรวจสิทธิ์ผู้ดำเนินการไม่สำเร็จ' });
    if (!operator || operator.role !== 'admin' || operator.active !== true) {
      return respond(403, { error: 'เฉพาะ admin ที่เปิดใช้งานเท่านั้นจึงตั้งรหัสผ่านได้' });
    }

    const body = await request.json().catch(() => null);
    const memberId = String(body?.member_id || '').trim();
    const password = typeof body?.new_password === 'string' ? body.new_password : '';
    if (!memberId) return respond(400, { error: 'ไม่พบสมาชิกที่ต้องการตั้งรหัสผ่าน' });
    if (password.length < 12 || password.length > 128) {
      return respond(400, { error: 'รหัสผ่านใหม่ต้องยาว 12–128 ตัวอักษร' });
    }

    const { data: target, error: targetError } = await adminClient
      .from('members').select('auth_uid').eq('id', memberId).maybeSingle();
    if (targetError) return respond(500, { error: 'อ่านบัญชีสมาชิกไม่สำเร็จ' });
    if (!target?.auth_uid) return respond(404, { error: 'สมาชิกนี้ยังไม่มีบัญชีเข้าสู่ระบบที่เชื่อมอยู่' });

    const { error: updateError } = await adminClient.auth.admin.updateUserById(
      String(target.auth_uid), { password },
    );
    if (updateError) return respond(400, { error: 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ กรุณาตรวจรหัสแล้วลองอีกครั้ง' });

    // Never return or log the password. The same Auth user ID (and its linked records) is retained.
    return respond(200, { ok: true });
  } catch (_error) {
    return respond(500, { error: 'เกิดข้อผิดพลาดขณะตั้งรหัสผ่านใหม่' });
  }
});
