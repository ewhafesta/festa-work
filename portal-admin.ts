import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const cors = {
 "Access-Control-Allow-Origin":"https://ewhafesta.github.io",
 "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
 "Access-Control-Allow-Methods":"POST, OPTIONS",
 "Content-Type":"application/json", "Cache-Control":"no-store", "Vary":"Origin",
};
const reply=(status:number,error?:string)=>new Response(JSON.stringify(error?{error}:{ok:true}),{status,headers:cors});
const validId=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const validPassword=(v:unknown):v is string=>typeof v==="string"&&v.length>=8&&new TextEncoder().encode(v).length<=72;
const permissionsFor=(job:string|null,p:Record<string,unknown>,old?:{job_title:string;can_delete_all:boolean;can_manage_calendar:boolean})=>{
 if(!job)return null;
 const leader=["chair","vice","team_lead","part_lead"].includes(job);
 const fixed=["chair","vice"].includes(job);
 const same=old?.job_title===job;
 const del=p.can_delete_all===undefined?(same?old!.can_delete_all:leader):p.can_delete_all;
 const cal=p.can_manage_calendar===undefined?(same?old!.can_manage_calendar:leader):p.can_manage_calendar;
 if(typeof del!=="boolean"||typeof cal!=="boolean"||(!leader&&(del||cal))||(fixed&&(!del||!cal)))return null;
 return {can_delete_all:del,can_manage_calendar:cal};
};
const available=(m:{active:boolean;removed_at:string|null;suspended_until:string|null})=>
 m.active&&!m.removed_at&&(!m.suspended_until||m.suspended_until!=="infinity"&&new Date(m.suspended_until).getTime()<=Date.now());

Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply(405,"허용되지 않은 요청이에요.");
 if(req.headers.get("origin")&&req.headers.get("origin")!=="https://ewhafesta.github.io")return reply(403,"허용되지 않은 주소예요.");
 try{
  const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return reply(401,"로그인이 필요해요.");
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await db.auth.getUser(token);
  if(authError||!user)return reply(401,"로그인 상태를 확인해 주세요.");
  const {data:caller,error:callerError}=await db.from("portal_members").select("id,role,job_title,active,removed_at,suspended_until").eq("id",user.id).maybeSingle();
  if(callerError||!caller||caller.role!=="admin"||!available(caller))return reply(403,"활성 관리자만 사용할 수 있어요.");
  const raw=await req.text();if(raw.length>5000)return reply(413,"요청이 너무 커요.");
  let p:Record<string,unknown>;try{p=JSON.parse(raw);}catch{return reply(400,"입력 내용을 확인해 주세요.");}
  if(!p||typeof p!=="object")return reply(400,"입력 내용을 확인해 주세요.");
  const jobFor=async(team:unknown,job:unknown):Promise<string|null>=>{
   if(typeof team!=="string")return null;
   const {data:t,error}=await db.from("portal_teams").select("id,unit_type").eq("id",team).maybeSingle();
   if(error||!t)return null;
   const allowed=t.unit_type==="part"?["part_lead","part_member"]:t.unit_type==="leadership"?(team==="chair"?["chair"]:team==="vice"?["vice"]:[]):["team_lead","deputy_lead","team_member"];
   const fallback=t.unit_type==="part"?"part_member":t.unit_type==="leadership"?team:"team_member";
   const value=typeof job==="string"?job:fallback;
   return allowed.includes(value)?value:null;
  };
  const seatAvailable=async()=>{
   const {count,error}=await db.from("portal_members").select("id",{count:"exact",head:true}).eq("active",true);
   return !error&&(count??0)<50;
  };
  if(p.action==="create"){
   if(p.job_title==="chair")return reply(403,"위원장 계정은 이 화면에서 발급할 수 없어요.");
   const job=await jobFor(p.team_id,p.job_title);
   const permissions=permissionsFor(job,p);
   if(!permissions)return reply(400,"직책에 맞는 권한을 확인해 주세요.");
   const username=typeof p.username==="string"?p.username.trim().toLowerCase():"";
   const name=typeof p.name==="string"?p.name.trim():"";
   if(!/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(username)||!name||name.length>60||!validPassword(p.password)||!job)
    return reply(400,"아이디, 이름, 소속과 8자 이상 비밀번호를 확인해 주세요.");
   if(!await seatAvailable())return reply(409,"활성 계정 50명 한도를 확인해 주세요.");
   const {data:created,error:createError}=await db.auth.admin.createUser({email:username+"@members.ewhafesta.invalid",password:p.password,email_confirm:true});
   if(createError||!created.user)return reply(400,"이미 사용 중인 아이디이거나 계정을 만들 수 없어요.");
   const {error}=await db.from("portal_members").insert({id:created.user.id,username,name,team_id:p.team_id,job_title:job,...permissions,role:"member",active:true});
   if(error){await db.auth.admin.deleteUser(created.user.id);return reply(500,"위원 정보 등록에 실패했어요.");}
   return reply(200);
  }
  if(!validId(p.id))return reply(400,"위원 정보를 확인해 주세요.");
  const {data:target,error:targetError}=await db.from("portal_members").select("id,role,active,removed_at,suspended_until,team_id,job_title,can_delete_all,can_manage_calendar,account_deleted_at").eq("id",p.id).maybeSingle();
  if(targetError||!target)return reply(404,"위원을 찾을 수 없어요.");
  if(target.account_deleted_at)return reply(403,"삭제된 계정은 변경할 수 없어요.");
  if((target.job_title==="chair"||p.job_title==="chair")&&caller.job_title!=="chair")
   return reply(403,"위원장만 위원장 계정을 관리할 수 있어요.");
  if(p.action==="update"&&target.job_title==="chair"&&p.job_title!=="chair")
   return reply(403,"위원장 직책은 이 화면에서 변경할 수 없어요.");
  const self=target.id===caller.id;
  if(target.role==="admin"&&!self)return reply(403,"다른 관리자 계정은 변경할 수 없어요.");
  if(p.action==="update"){
   const name=typeof p.name==="string"?p.name.trim():"";
   const job=await jobFor(p.team_id,p.job_title??(p.team_id===target.team_id?target.job_title:undefined));
   if(!name||name.length>60||!job)return reply(400,"이름, 소속과 직책을 확인해 주세요.");
   const permissions=permissionsFor(job,p,target);
   if(!permissions)return reply(400,"직책에 맞는 권한을 확인해 주세요.");
   const {error}=await db.from("portal_members").update({name,team_id:p.team_id,job_title:job,...permissions}).eq("id",target.id);
   return error?reply(500,"위원 정보를 저장하지 못했어요."):reply(200);
  }
  if(p.action==="password"){
   if(!validPassword(p.password))return reply(400,"비밀번호는 8자 이상, 최대 72바이트로 입력해 주세요.");
   const {error}=await db.auth.admin.updateUserById(target.id,{password:p.password});
   return error?reply(500,"비밀번호를 변경하지 못했어요."):reply(200);
  }
  if(self||target.role==="admin")return reply(400,"본인 관리자 계정은 정지하거나 강퇴할 수 없어요.");
  if(p.action==="suspend"){
   if(target.removed_at||!target.active)return reply(400,"먼저 계정을 복구해 주세요.");
   let until="infinity";
   if(p.until){if(typeof p.until!=="string"||!Number.isFinite(Date.parse(p.until))||Date.parse(p.until)<=Date.now())return reply(400,"정지 종료 시간을 확인해 주세요.");until=p.until;}
   const {error}=await db.from("portal_members").update({suspended_until:until}).eq("id",target.id);
   return error?reply(500,"활동정지에 실패했어요."):reply(200);
  }
  if(p.action==="kick"){
   const {error}=await db.from("portal_members").update({active:false,removed_at:new Date().toISOString(),suspended_until:null}).eq("id",target.id);
   return error?reply(500,"강퇴 처리에 실패했어요."):reply(200);
  }
  if(p.action==="restore"){
   if(!target.active&&!await seatAvailable())return reply(409,"활성 계정 50명 한도를 확인해 주세요.");
   const {error}=await db.from("portal_members").update({active:true,removed_at:null,suspended_until:null}).eq("id",target.id);
   return error?reply(500,"계정 복구에 실패했어요."):reply(200);
  }
  return reply(400,"지원하지 않는 요청이에요.");
 }catch{return reply(500,"계정 관리 중 오류가 발생했어요.");}
});
