// Deploy as portal-push with JWT verification disabled. The database webhook
// authenticates with a server-only credential. Member requests verify their JWT.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const enc = new TextEncoder();
const cors = {
  "Access-Control-Allow-Origin": "https://ewhafesta.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });
function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function un64(s: string): Uint8Array {
  const x = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(x, c => c.charCodeAt(0));
}
function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}
async function config() {
  const { data, error } = await db.from("portal_push_config").select("*").eq("singleton", true).single();
  if (error || !data) throw Error("Push configuration unavailable");
  if (data.vapid_private) return data;
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKey = await crypto.subtle.exportKey("jwk", keys.privateKey);
  const publicKey = b64(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  await db.from("portal_push_config").update({ vapid_private: { privateKey, publicKey } })
    .eq("singleton", true).is("vapid_private", null);
  const result = await db.from("portal_push_config").select("*").eq("singleton", true).single();
  if (result.error || !result.data?.vapid_private) throw Error("Push key creation failed");
  return result.data;
}
async function hkdf(key: Uint8Array, salt: Uint8Array, info: Uint8Array, size: number) {
  const material = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, material, size * 8));
}
async function encrypted(subscription: any, payload: string) {
  const ua = un64(subscription.keys.p256dh), auth = un64(subscription.keys.auth);
  if (ua.length !== 65 || auth.length !== 16) throw Error("Invalid subscription");
  const remote = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const sender = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: remote }, ephemeral.privateKey, 256));
  const ikm = await hkdf(shared, auth, join(enc.encode("WebPush: info\0"), ua, sender), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(payload), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, sender.length]), sender, ciphertext);
}
async function vapid(origin: string, config: any) {
  const header = b64(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64(enc.encode(JSON.stringify({ aud: origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: "https://ewhafesta.github.io/festa-work/" })));
  const key = await crypto.subtle.importKey("jwk", config.privateKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(header + "." + claims)));
  return "vapid t=" + header + "." + claims + "." + b64(signature) + ", k=" + config.publicKey;
}
function allowedEndpoint(value: string) {
  const u = new URL(value), h = u.hostname.toLowerCase();
  return u.protocol === "https:" && (!u.port || u.port === "443") && !u.username && !u.password &&
    (h === "fcm.googleapis.com" || h.endsWith(".push.services.mozilla.com") ||
     h === "push.services.mozilla.com" || h.endsWith(".push.apple.com") || h.endsWith(".notify.windows.com"));
}
async function deliver(id: string, cfg: any) {
  const { data: n, error } = await db.from("portal_notifications").select("id,recipient_id,record_id,event_type,delivered_at").eq("id", id).maybeSingle();
  if (error || !n || n.delivered_at) return;
  const { data: member } = await db.from("portal_members").select("active,removed_at,suspended_until").eq("id", n.recipient_id).maybeSingle();
  if (!member?.active || member.removed_at || (member.suspended_until && (member.suspended_until === "infinity" || new Date(member.suspended_until) > new Date()))) return;
  const { data: subs } = await db.from("portal_push_subscriptions").select("id,subscription").eq("member_id", n.recipient_id);
  if (!subs?.length) return;
  const labels: Record<string, string> = {comment:"내 글에 댓글이 달렸어요",reply:"내 댓글에 답글이 달렸어요",tag:"업무·회의에 태그되었어요",review:"업무 검토 요청이 왔어요",approved:"업무 검토가 완료되었어요",team_request:"우리 팀에 협업 요청이 왔어요",assignment:"협업 요청 담당자로 배정되었어요",accepted:"협업 요청이 수락되었어요",room_approved:"위원회실 예약이 승인되었어요",room_rejected:"위원회실 예약이 거절되었어요",room_cancelled:"위원회실 예약이 취소되었어요",cardnews_requested:"카드뉴스 기획안이 도착했어요",cardnews_assigned:"카드뉴스 제작 담당자로 배정되었어요",cardnews_production:"카드뉴스 제작이 시작되었어요",cardnews_feedback:"카드뉴스 시안 검토를 요청했어요",cardnews_revision:"카드뉴스 수정 요청이 왔어요",cardnews_complete:"카드뉴스가 최종 승인되었어요",cardnews_upload:"카드뉴스 업로드 상태가 변경되었어요",cardnews_updated:"카드뉴스 기획안이 변경되었어요",cardnews_cancelled:"카드뉴스 제작 요청이 취소되었어요",cardnews_comment:"카드뉴스에 의견이 등록되었어요"};
  const payload = JSON.stringify({ title: "EFWork · " + (labels[n.event_type] || "새 업무 알림"), record_id: n.record_id, notification_id: n.id });
  let sent = false;
  for (const sub of subs) {
    try {
      const subscription = sub.subscription, endpoint = subscription.endpoint;
      if (!allowedEndpoint(endpoint)) continue;
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error",
        headers: { Authorization: await vapid(new URL(endpoint).origin, cfg.vapid_private),
          "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600" },
        body: await encrypted(subscription, payload)
      });
      if (response.ok) sent = true;
      if (response.status === 404 || response.status === 410) await db.from("portal_push_subscriptions").delete().eq("id", sub.id);
    } catch { /* A failed device can retry when the member next opens EFWork. */ }
  }
  if (sent) await db.from("portal_notifications").update({ delivered_at: new Date().toISOString() }).eq("id", id);
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const body = await req.json(), cfg = await config();
    const hook = req.headers.get("x-efwork-hook");
    if (hook && hook === cfg.hook_secret && typeof body.notification_id === "string") {
      await deliver(body.notification_id, cfg);
      return reply({ ok: true });
    }
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return reply({ error: "Unauthorized" }, 401);
    const { data: member } = await db.from("portal_members").select("active,removed_at,suspended_until").eq("id", user.id).maybeSingle();
    if (!member?.active || member.removed_at || (member.suspended_until && (member.suspended_until === "infinity" || new Date(member.suspended_until) > new Date())))
      return reply({ error: "Inactive member" }, 403);
    if (body.mode === "key") return reply({ publicKey: cfg.vapid_private.publicKey });
    if (body.mode === "retry") {
      const since = new Date(Date.now() - 86400000).toISOString();
      const { data: pending } = await db.from("portal_notifications").select("id").eq("recipient_id", user.id)
        .is("delivered_at", null).gte("created_at", since).limit(30);
      for (const n of pending || []) await deliver(n.id, cfg);
      return reply({ ok: true });
    }
    return reply({ error: "Unknown action" }, 400);
  } catch { return reply({ error: "Push service unavailable" }, 500); }
});
