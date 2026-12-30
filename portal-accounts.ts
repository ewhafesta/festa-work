import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const allowedOrigin = "https://ewhafesta.github.io";
const headers = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const reply = (status: number, error?: string) =>
  new Response(JSON.stringify(error ? { error } : { ok: true }), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, "허용되지 않은 요청이에요.");
  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return reply(403, "허용되지 않은 주소예요.");
  try {
    const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply(401, "로그인이 필요해요.");
    const service = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: auth, error: authError } = await service.auth.getUser(token);
    if (authError || !auth.user) return reply(401, "로그인 상태를 확인해 주세요.");
    const { data: caller, error: callerError } = await service.from("portal_members")
      .select("id,role,active").eq("id", auth.user.id).maybeSingle();
    if (callerError || !caller?.active || caller.role !== "admin")
      return reply(403, "관리자만 계정을 관리할 수 있어요.");

    const raw = await req.text();
    if (raw.length > 5000) return reply(413, "요청이 너무 커요.");
    let p: Record<string, unknown>;
    try { p = JSON.parse(raw); } catch { return reply(400, "입력 내용을 확인해 주세요."); }
    if (!p || typeof p !== "object") return reply(400, "입력 내용을 확인해 주세요.");
    const name = typeof p.name === "string" ? p.name.trim() : "";
    const team = typeof p.team_id === "string" ? p.team_id : "";
    const role = p.role;
    const active = p.active;
    const password = typeof p.password === "string" ? p.password : "";
    if (!name || name.length > 60 || !["admin", "member"].includes(String(role)) || typeof active !== "boolean")
      return reply(400, "이름, 권한, 상태를 확인해 주세요.");
    if (password && (password.length < 10 || password.length > 128))
      return reply(400, "비밀번호는 10~128자로 입력해 주세요.");
    const { data: teamRow, error: teamError } = await service.from("portal_teams").select("id").eq("id", team).maybeSingle();
    if (teamError || !teamRow) return reply(400, "소속 팀을 확인해 주세요.");

    if (p.action === "create") {
      const username = typeof p.username === "string" ? p.username.trim().toLowerCase() : "";
      if (!/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(username) || !password)
        return reply(400, "아이디 형식과 초기 비밀번호를 확인해 주세요.");
      const { data: existing, error: lookupError } = await service.from("portal_members").select("id").eq("username", username).maybeSingle();
      if (lookupError) return reply(500, "계정을 확인하지 못했어요.");
      if (existing) return reply(409, "이미 사용 중인 아이디예요.");
      const { data: created, error: createError } = await service.auth.admin.createUser({
        email: username + "@festa-work.invalid", password, email_confirm: true,
      });
      if (createError || !created.user) return reply(400, "계정을 발급하지 못했어요. 아이디와 비밀번호를 확인해 주세요.");
      const { error: insertError } = await service.from("portal_members").insert({
        id: created.user.id, username, name, team_id: team, role, active,
      });
      if (insertError) {
        await service.auth.admin.deleteUser(created.user.id);
        return reply(500, "위원 정보를 저장하지 못했어요.");
      }
      return reply(200);
    }
    if (p.action === "update") {
      const id = typeof p.id === "string" ? p.id : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
        return reply(400, "위원 정보를 확인해 주세요.");
      if (id === caller.id && (role !== "admin" || !active))
        return reply(400, "본인 관리자 권한은 해제할 수 없어요.");
      const { data: target, error: targetError } = await service.from("portal_members").select("id").eq("id", id).maybeSingle();
      if (targetError || !target) return reply(404, "위원을 찾을 수 없어요.");
      if (password) {
        const { error } = await service.auth.admin.updateUserById(id, { password });
        if (error) return reply(400, "비밀번호를 변경하지 못했어요.");
      }
      const { error } = await service.from("portal_members").update({ name, team_id: team, role, active }).eq("id", id);
      if (error) return reply(500, "위원 정보를 변경하지 못했어요.");
      return reply(200);
    }
    return reply(400, "지원하지 않는 요청이에요.");
  } catch {
    return reply(500, "계정 처리 중 오류가 발생했어요.");
  }
});
