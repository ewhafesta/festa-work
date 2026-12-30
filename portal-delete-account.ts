import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const headers = {
  "Access-Control-Allow-Origin": "https://ewhafesta.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const reply = (status: number, error?: string) =>
  new Response(JSON.stringify(error ? { error } : { ok: true }), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST" || (req.headers.get("origin") && req.headers.get("origin") !== "https://ewhafesta.github.io"))
    return reply(403, "허용되지 않은 요청이에요.");
  try {
    const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply(401, "로그인이 필요해요.");
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return reply(401, "로그인이 필요해요.");
    const { data: caller, error: callerError } = await db.from("portal_members")
      .select("id,job_title,active,removed_at,suspended_until,account_deleted_at").eq("id", user.id).maybeSingle();
    if (callerError || !caller || caller.job_title !== "chair" || !caller.active || caller.removed_at ||
        caller.account_deleted_at || caller.suspended_until === "infinity" ||
        (caller.suspended_until && Date.parse(caller.suspended_until) > Date.now()))
      return reply(403, "위원장만 계정을 삭제할 수 있어요.");
    const { id } = await req.json();
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      return reply(400, "계정 정보가 올바르지 않아요.");
    const { data: target, error: targetError } = await db.from("portal_members")
      .select("id,job_title,active,removed_at,suspended_until,account_deleted_at").eq("id", id).maybeSingle();
    if (targetError || !target || target.account_deleted_at) return reply(404, "계정을 찾을 수 없어요.");
    if (id === user.id || target.job_title === "chair") return reply(403, "위원장 계정은 삭제할 수 없어요.");
    const stamp = new Date().toISOString();
    const { error: markError } = await db.from("portal_members")
      .update({ active: false, removed_at: stamp, suspended_until: null, account_deleted_at: stamp }).eq("id", id);
    if (markError) return reply(500, "계정을 차단하지 못했어요.");
    // Soft deletion removes login access while retaining the referenced member row and historical records.
    const { error: deleteError } = await db.auth.admin.deleteUser(id, true);
    if (deleteError) {
      await db.from("portal_members").update({
        active: target.active, removed_at: target.removed_at,
        suspended_until: target.suspended_until, account_deleted_at: null,
      }).eq("id", id);
      return reply(500, "로그인 계정을 삭제하지 못했어요. 다시 시도해 주세요.");
    }
    return reply(200);
  } catch {
    return reply(500, "계정 삭제 중 오류가 발생했어요.");
  }
});
