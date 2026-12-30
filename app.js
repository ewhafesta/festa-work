"use strict";
const PROJECT = "https://vcamweoyzvbggwldwfjl.supabase.co";
const PUBLIC_KEY = "sb_publishable_fZvS8EbTO7xpRUyFV9TXPA_j8s4JP5r";
// Remembered sessions stay on this device. Other sessions use tab storage.
const AUTH_KEY = "sb-vcamweoyzvbggwldwfjl-auth-token";
const PREF_KEY = "efwork-remember", TAB_KEY = "efwork-tab-remember";
const memory = new Map();
function read(store,key){try{return window[store].getItem(key);}catch{return memory.get(store+":"+key)??null;}}
function write(store,key,value){try{window[store].setItem(key,value);}catch{memory.set(store+":"+key,value);}}
function remove(store,key){try{window[store].removeItem(key);}catch{}memory.delete(store+":"+key);}
let remember = (read("sessionStorage",TAB_KEY) || read("localStorage",PREF_KEY) || "yes")==="yes";
function setRemember(value){
 remember=value;
 write("localStorage",PREF_KEY,value?"yes":"no");
 write("sessionStorage",TAB_KEY,value?"yes":"no");
 remove("localStorage",AUTH_KEY);remove("sessionStorage",AUTH_KEY);
}
const authStorage = {
 getItem:key=>read(remember?"localStorage":"sessionStorage",key),
 setItem:(key,value)=>write(remember?"localStorage":"sessionStorage",key,value),
 removeItem:key=>{remove("localStorage",key);remove("sessionStorage",key);}
};
const db = supabase.createClient(PROJECT, PUBLIC_KEY, {auth:{storageKey:AUTH_KEY,storage:authStorage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
let installPrompt=null;
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;});
window.addEventListener("appinstalled",()=>{installPrompt=null;});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
const app = document.querySelector("#app"), modal = document.querySelector("#modal");
const kinds = {schedule:"일정",task:"업무",request:"협업 요청",meeting:"회의",room:"위원회실 예약"};
const statuses = {todo:"대기",doing:"진행 중",review:"검토 중",done:"완료",cancelled:"취소"};
const calendarStatuses = {todo:"미확정",doing:"확정",cancelled:"취소",done:"완료"};
const calendarScopes = [["all","축준위 전체"],["leaders","팀장단"],["booth","부스팀"],["operations","운영기획팀"],["safety","안전·접근성팀"],["program","프로그램팀"],["partnership","대외협력팀"],["stage","무대팀"],["promotion","홍보·디자인팀"]];
const promotionParts = [["design","디자인MD파트"],["media","미디어파트"],["pr","홍보기획파트"]];
const scopeLabel = id => [...calendarScopes,...promotionParts].find(([key])=>key===id)?.[1]||"축준위 전체";
const canViewLeaders = () => ["chair","vice","team_lead","part_lead"].includes(me?.job_title);
const seesAllTeams = () => ["chair","vice"].includes(me?.job_title);
const ownParent = () => teams.find(t=>t.id===me?.team_id)?.parent_id;
const canViewScope = id => (id==="overview"?seesAllTeams():seesAllTeams()||id==="all"||(id==="leaders"&&canViewLeaders())||id===me?.team_id||id===ownParent());
const meetingTagOptions = [...calendarScopes.filter(([id])=>!["all","leaders"].includes(id)),...promotionParts];
const hasMyMeetingTag = r => (r.meeting_team_ids||[]).some(id=>id===me?.team_id||id===ownParent());
const showMeeting = r => seesAllTeams()||hasMyMeetingTag(r);
const calendarStatus = status => calendarStatuses[status]||"확정";
const timedKind = kind => ["schedule","meeting","room"].includes(kind);
const calendarColor = id => ({all:"#174f40",leaders:"#55657d",design:"#b36580",media:"#7464ae",pr:"#a46c35",promotion:"#bc6480"}[id]||teams.find(t=>t.id===id)?.color||"#174f40");
const scopeOptions = () => [...calendarScopes,...promotionParts].filter(([id])=>canViewScope(id));
const readCalendarScope=()=>{
 const id=location.hash.match(/^#calendar\/([a-z]+)$/)?.[1];
 return id==="overview"||[...calendarScopes,...promotionParts].some(([key])=>key===id)?id:"all";
};
let calendarScope=readCalendarScope();
const priorities = {low:"낮음",normal:"보통",high:"높음"};
const nav = [["home","⌂","대시보드"],["calendar","▦","캘린더"],["task","✓","팀별 업무"],["request","⇄","협업 요청"],["meeting","◷","회의 일정"],["room","▣","위원회실 예약"],["accounts","♙","위원 관리"]];
let me=null, teams=[], members=[], records=[], page=location.hash.startsWith("#calendar/")?"calendar":"home", month=new Date(), filterTeam="", filterStatus="", toastTimer;
let meetingWeek=null, selectedCalendarDay=null, mobileWeekGrid=false;
let notifications=[], notificationChannel=null, pendingRecordHandled=false;
const notificationLabels={tag:"업무에 태그되었어요",review:"업무 검토 요청이 왔어요",approved:"업무 검토가 완료되었어요",team_request:"우리 팀에 협업 요청이 왔어요",assignment:"협업 요청 담당자로 배정되었어요",accepted:"협업 요청이 수락되었어요"};
const isTeamReviewer=(r,m=me)=>!!m&&(["chair","vice"].includes(m.job_title)||(m.team_id===r.team_id&&["team_lead","part_lead"].includes(m.job_title)));
const localDateOffset=n=>addDays(today(),n);
async function loadNotifications(){
 const {data,error}=await db.from("portal_notifications").select("*").order("created_at",{ascending:false}).limit(100);
 if(error)throw error;notifications=data||[];
}
function watchNotifications(){
 if(notificationChannel||!me)return;
 notificationChannel=db.channel("efwork-notifications-"+me.id).on("postgres_changes",{event:"INSERT",schema:"public",table:"portal_notifications",filter:"recipient_id=eq."+me.id},payload=>{
  if(!notifications.some(n=>n.id===payload.new.id))notifications.unshift(payload.new);
  updateNotificationBadge();toast(notificationLabels[payload.new.event_type]||"새 알림이 왔어요.");
 }).subscribe();
}
function updateNotificationBadge(){
 const badge=document.querySelector("#notification-count");if(!badge)return;
 const n=notifications.filter(x=>!x.read_at).length;badge.textContent=n?String(n):"";badge.hidden=!n;
}
async function openNotification(n){
 if(!n.read_at){
  const {error}=await db.from("portal_notifications").update({read_at:new Date().toISOString()}).eq("id",n.id);
  if(error)throw error;n.read_at=new Date().toISOString();updateNotificationBadge();
 }
 const r=records.find(x=>x.id===n.record_id);
 if(r){closeModal();await details(r);}else{closeModal();await loadData();const found=records.find(x=>x.id===n.record_id);if(found)await details(found);else toast("이 업무를 볼 권한이 없거나 삭제되었어요.");}
}
function notificationInbox(){
 const body=el("div",{class:"form"},btn("이 기기에서 앱 알림 설정",pushSettings,"btn small"));
 if(!notifications.length)body.append(el("p",{class:"empty"},"아직 알림이 없어요."));
 for(const n of notifications){
  const r=records.find(x=>x.id===n.record_id);
  body.append(el("button",{type:"button",class:"record "+(!n.read_at?"unread":""),onclick:()=>run(()=>openNotification(n))},
   el("strong",{},notificationLabels[n.event_type]||"업무 알림"),el("span",{},r?.title||"업무 보기"),el("small",{},fmt(n.created_at))));
 }
 dialog("알림",body);
}
async function pushSettings(){
 const supported="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
 if(!supported){dialog("앱 알림 설정",el("p",{},"iPhone은 Safari에서 홈 화면에 추가한 EFWork 앱을 열어 알림을 켜 주세요. 지원되는 브라우저에서도 사용할 수 있어요."));return;}
 const status=el("p",{class:"meta"},"이 기기에서 업무 태그와 검토 알림을 받을 수 있어요.");
 const enable=btn("앱 알림 켜기",()=>run(async()=>{
  const permission=await Notification.requestPermission();if(permission!=="granted")throw Error("브라우저 설정에서 알림 권한을 허용해 주세요.");
  const reg=await navigator.serviceWorker.ready;
  const {data,error}=await db.functions.invoke("portal-push",{body:{mode:"key"}});if(error||!data?.publicKey)throw Error("알림 서버에 연결할 수 없어요.");
  const bytes=Uint8Array.from(atob(data.publicKey.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
  const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
  const result=await db.from("portal_push_subscriptions").upsert({member_id:me.id,endpoint:sub.endpoint,subscription:sub.toJSON(),updated_at:new Date().toISOString()},{onConflict:"endpoint"});
  if(result.error)throw result.error;status.textContent="이 기기의 앱 알림이 켜졌어요.";toast("앱 알림을 켰어요.");
  await db.functions.invoke("portal-push",{body:{mode:"retry"}});
 }),"btn primary");
 const disable=btn("이 기기 알림 끄기",()=>run(async()=>{
  const reg=await navigator.serviceWorker.ready,sub=await reg.pushManager.getSubscription();
  if(sub){const result=await db.from("portal_push_subscriptions").delete().eq("endpoint",sub.endpoint).eq("member_id",me.id);if(result.error)throw result.error;await sub.unsubscribe();}
  status.textContent="이 기기의 앱 알림을 껐어요.";toast("앱 알림을 껐어요.");
 }));
 dialog("앱 알림 설정",el("div",{class:"form"},status,el("p",{class:"meta"},"iPhone은 홈 화면에 추가한 EFWork에서 알림을 켜 주세요."),enable,disable));
}
async function changeTaskReview(r,status){
 const {data,error}=await db.rpc("portal_review_task",{p_id:r.id,p_status:status});
 if(error)throw error;if(!data)throw Error("업무 상태가 바뀌었거나 권한이 없어요. 새로고침해 주세요.");
 closeModal();await loadData();render();toast(status==="review"?"팀장에게 검토를 요청했어요.":"검토를 완료했어요.");
}

const seoulDay = d => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
const today = () => seoulDay(new Date());
const fmt = d => d ? new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"short",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(d)) : "";
const localInput = d => d ? new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(d)).replace(" ","T") : "";
const iso = v => v ? new Date(v+":00+09:00").toISOString() : null;
const team = id => {
 const t=teams.find(x=>x.id===id);if(!t)return "미지정";
 const parent=t.parent_id?teams.find(x=>x.id===t.parent_id):null;
 return parent?parent.name+"·"+t.name:t.name;
};
const jobLabels={chair:"위원장",vice:"부위원장",team_lead:"팀장",deputy_lead:"부팀장",team_member:"팀원",part_lead:"파트장",part_member:"파트원"};
const jobLabel=id=>jobLabels[id]||"미지정";
function jobOptions(id){
 const t=teams.find(x=>x.id===id);
 const ids=t?.unit_type==="part"?["part_lead","part_member"]:t?.unit_type==="leadership"?[id]:["team_lead","deputy_lead","team_member"];
 return ids.map(v=>[v,jobLabel(v)]);
}
const member = id => members.find(m=>m.id===id)?.name || "미지정";
const isAdmin = () => me?.role==="admin";
const canDeleteAll=()=>!!me?.can_delete_all;
const canManageCalendar=()=>!!me?.can_manage_calendar;
function el(tag, attrs={}, ...children){
 const n=document.createElement(tag);
 for(const [k,v] of Object.entries(attrs)){if(v===null||v===undefined||v===false)continue; if(k==="class")n.className=v; else if(k==="text")n.textContent=v; else if(k.startsWith("on")&&typeof v==="function")n.addEventListener(k.slice(2),v); else if(k==="style")Object.assign(n.style,v); else if(k in n && !k.startsWith("aria"))n[k]=v; else n.setAttribute(k,v===true?"":v);}
 for(const c of children.flat(Infinity)){if(c!==null&&c!==undefined&&c!==false)n.append(c instanceof Node?c:document.createTextNode(String(c)));}
 return n;
}
const btn=(label,fn,cls="btn")=>el("button",{type:"button",class:cls,onclick:fn},label);
const field=(label,input)=>el("label",{class:"field"},label,input);
const input=(type,value="",attrs={})=>el("input",{type,value,...attrs});
const select=(opts,value,attrs={})=>{let s=el("select",attrs,...opts.map(([v,l])=>el("option",{value:v},l)));s.value=value??"";return s;};
const teamOptions=()=>teams.filter(t=>t.unit_type!=="parent").map(t=>[t.id,team(t.id)]);
function toast(msg){const n=document.querySelector("#toast");n.textContent=msg;n.style.display="block";clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.style.display="none",3500);}
function errorText(e){const m=e?.message||String(e);if(e?.code==="23P01")return "해당 시간에는 위원회실 예약이 이미 있어요.";if(e?.code==="42501"||/row.level security|permission denied/i.test(m))return "이 작업을 할 권한이 없어요.";return m;}
async function run(fn){try{return await fn();}catch(e){toast(errorText(e));return null;}}
function closeModal(){if(modal.open)modal.close();modal.replaceChildren();}
modal.addEventListener("close",()=>{if(!modal.open)modal.replaceChildren();});
function dialog(title,body){closeModal();modal.append(el("div",{class:"dialoghead"},el("h2",{},title),el("button",{type:"button",class:"dialog-close","aria-label":"창 닫기",onclick:closeModal},"×")),body);modal.showModal();modal.scrollTop=0;}
async function all(table,order){
 let rows=[];
 for(let start=0;;start+=1000){let q=db.from(table).select("*").range(start,start+999);if(order)q=q.order(order,{ascending:true});let {data,error}=await q;if(error)throw error;rows.push(...data);if(data.length<1000)break;}
 return rows;
}
async function loadData(){
 const [t,m,r]=await Promise.all([all("portal_teams","sort_order"),all("portal_members","name"),all("portal_records","created_at")]);
 teams=t;members=m;records=r;
}
async function session(){
 const {data:{session:s},error}=await db.auth.getSession();if(error)throw error;
 if(!s){me=null;login();return;}
 const {data,error:e}=await db.from("portal_members").select("*").eq("id",s.user.id).maybeSingle();
 if(e)throw e;
 if(!data?.active){await db.auth.signOut({scope:"local"});me=null;login("활성 위원 계정이 아니에요. 관리자에게 문의해 주세요.");return;}
 me=data;await loadData();
 try{await loadNotifications();watchNotifications();}catch{}
 if("serviceWorker" in navigator&&"PushManager" in window){
  (async()=>{try{const reg=await navigator.serviceWorker.getRegistration();
   if(await reg?.pushManager.getSubscription())await db.functions.invoke("portal-push",{body:{mode:"retry"}});
  }catch{}})();
 }
 render();
 if(!pendingRecordHandled){
  pendingRecordHandled=true;const id=new URLSearchParams(location.search).get("record");
  if(id){const r=records.find(x=>x.id===id);if(r)run(()=>details(r));}
 }
}
async function installApp(){
 if(installPrompt){const prompt=installPrompt;installPrompt=null;await prompt.prompt();return;}
 const installed=window.matchMedia("(display-mode: standalone)").matches||navigator.standalone;
 dialog("EFWork 앱 설치",el("div",{class:"form"},
  el("p",{},installed?"이미 앱으로 열려 있어요.":"브라우저 메뉴에서 앱을 설치하거나 홈 화면에 추가할 수 있어요."),
  installed?null:el("p",{class:"muted"},"iPhone·iPad는 Safari의 공유 버튼 → 홈 화면에 추가를 선택하세요. Android·컴퓨터는 Chrome 메뉴 → 앱 설치를 선택하세요."),
  btn("확인",closeModal,"btn primary")));
}
function login(message=""){
 const id=input("text","",{required:true,autocomplete:"username",placeholder:"개인 아이디 또는 이메일"});
 const pw=input("password","",{required:true,autocomplete:"current-password",placeholder:"비밀번호"});
 const keep=input("checkbox","",{checked:remember});
 const err=el("p",{class:"error",role:"alert"},message);
 const submit=el("button",{class:"btn primary",type:"submit"},"로그인");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();submit.disabled=true;err.textContent="";
  try{setRemember(keep.checked);const u=id.value.trim().toLowerCase();const {error}=await db.auth.signInWithPassword({email:u.includes("@")?u:u+"@members.ewhafesta.invalid",password:pw.value});if(error)throw error;await session();}
  catch(e){err.textContent=/invalid login credentials/i.test(e.message)?"아이디 또는 비밀번호를 확인해 주세요.":errorText(e);}
  finally{submit.disabled=false;}
 }},field("아이디",id),field("비밀번호",pw),el("label",{class:"checkfield"},keep,"로그인 유지"),err,submit);
 app.replaceChildren(el("main",{class:"login"},el("div",{class:"login-layout"},el("section",{class:"login-visual"},
  el("div",{class:"eyebrow"},"EWHA FESTA WORKSPACE"),el("h1",{},"EFWork"),el("p",{},"축제준비위원회의 일정과 업무를 한곳에서"),el("div",{class:"login-art"},art("hero"))),el("section",{class:"loginbox"},el("div",{class:"brandmark"},el("img",{src:"icon-192.png",alt:"EFWork 로고"})),el("h1",{},"축제준비위원회 업무공간"),el("p",{class:"muted"},"이화 축제준비위원회 위원 전용입니다."),form,btn("EFWork 앱 설치",installApp,"btn install"),el("p",{class:"meta",style:{marginTop:"16px"}},"계정이 필요하거나 비밀번호를 잊었다면 위원회 관리자에게 문의해 주세요.")))));
}
async function signout(){await run(async()=>{
 if("serviceWorker" in navigator&&"PushManager" in window){
  try{const reg=await navigator.serviceWorker.getRegistration(),sub=await reg?.pushManager.getSubscription();
   if(sub){await db.from("portal_push_subscriptions").delete().eq("endpoint",sub.endpoint).eq("member_id",me.id);await sub.unsubscribe();}
  }catch{}
 }
 let {error}=await db.auth.signOut({scope:"local"});if(error)throw error;if(notificationChannel){await db.removeChannel(notificationChannel);notificationChannel=null;}
 notifications=[];pendingRecordHandled=false;me=null;records=[];members=[];teams=[];page="home";closeModal();login();});}
async function refresh(){await run(async()=>{await session();toast("최신 내용을 불러왔어요.");});}
function go(p){
 page=p;filterTeam="";filterStatus="";
 if(p==="calendar")history.replaceState(null,"", "#calendar/"+calendarScope);
 else if(location.hash.startsWith("#calendar/"))history.replaceState(null,"",location.pathname+location.search);
 render();window.scrollTo({top:0,behavior:"instant"});
}
function openCalendarScope(id){
 calendarScope=id;location.hash="calendar/"+id;render();
}
window.addEventListener("hashchange",()=>{
 if(!me)return;
 if(location.hash.startsWith("#calendar/")){page="calendar";calendarScope=readCalendarScope();}
 else if(page==="calendar")page="home";
 render();
});
const iconPaths={
 home:"M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z",
 calendar:"M4 6h16v15H4z M4 10h16 M8 3v5 M16 3v5",
 task:"M5 4h14v17H5z M8 10l2 2 5-5 M8 16h8",
 request:"M3 8h15l-3-3 M21 16H6l3 3 M18 8l-3 3 M6 16l3-3",
 meeting:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 3",
 room:"M4 21V4h16v17 M2 21h20 M9 21V8h6v13 M12 14h1",
 accounts:"M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-2a7 7 0 0 1 14 0v2 M17 5a4 4 0 0 1 0 8 M18 15a6 6 0 0 1 4 6",
 bell:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M9 20a3 3 0 0 0 6 0",
 more:"M5 12h.1 M12 12h.1 M19 12h.1",
 refresh:"M20 8a8 8 0 1 0 1 7 M20 3v5h-5"
};
function icon(id){
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),path=document.createElementNS(ns,"path");
 svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("class","ui-icon");svg.setAttribute("aria-hidden","true");
 path.setAttribute("d",iconPaths[id]||iconPaths.more);path.setAttribute("fill","none");path.setAttribute("stroke","currentColor");path.setAttribute("stroke-width",id==="more"?"3.5":"1.7");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");svg.append(path);return svg;
}
function art(id){
 const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),use=document.createElementNS(ns,"use");
 svg.setAttribute("viewBox",id==="hero"?"0 0 400 240":"0 0 160 110");svg.setAttribute("class","artwork");svg.setAttribute("aria-hidden","true");
 use.setAttribute("href","./artwork.svg?v=13#"+id);svg.append(use);return svg;
}
const visibleNav=()=>nav.filter(([id])=>id!=="accounts"||isAdmin());
function navButton(id,label,cls=""){
 return el("button",{type:"button",class:cls+(page===id?" active":""),"aria-current":page===id?"page":null,onclick:()=>go(id)},icon(id),el("span",{},label));
}
function moreMenu(){
 dialog("업무 메뉴",el("div",{class:"more-menu"},...visibleNav().map(([id,,label])=>el("button",{type:"button",class:"more-item",onclick:()=>{closeModal();go(id);}},icon(id),label))));
}
function render(){
 if(!me)return;
 const brand=el("button",{type:"button",class:"brand",onclick:()=>go("home")},el("span",{class:"brandmark"},el("img",{src:"icon-192.png",alt:""})),el("span",{},"EFWork"));
 const profile=el("details",{class:"profile-menu"},el("summary",{},el("span",{class:"avatar"},(me.name||"E").slice(0,1)),el("span",{class:"profile-name"},me.name)),
  el("div",{class:"profile-pop"},el("strong",{},me.name),el("small",{},team(me.team_id)+" · "+jobLabel(me.job_title)),btn("앱 설치",installApp,"btn small"),btn("앱 알림 설정",pushSettings,"btn small"),btn("비밀번호 변경",changePassword,"btn small"),btn("로그아웃",signout,"btn small")));
 const topbar=el("header",{class:"topbar"},brand,el("nav",{class:"desktop-nav","aria-label":"업무 메뉴"},...visibleNav().map(([id,,label])=>navButton(id,label,"nav-link"))),
  el("button",{type:"button",class:"notification-bell","aria-label":"알림 보기",onclick:notificationInbox},icon("bell"),el("span",{id:"notification-count",class:"notification-count",hidden:!notifications.some(n=>!n.read_at)},notifications.filter(n=>!n.read_at).length||"")),profile);
 const primary=[["home","홈"],["calendar","캘린더"],["task","업무"],["meeting","회의"]];
 const mobile=el("nav",{class:"mobile-nav","aria-label":"모바일 업무 메뉴"},...primary.map(([id,label])=>navButton(id,label,"mobile-link")),
  el("button",{type:"button",class:"mobile-link "+(["request","room","accounts"].includes(page)?"active":""),onclick:moreMenu},icon("more"),el("span",{},"더보기")));
 const main=el("main",{class:"main"});
 app.replaceChildren(el("div",{class:"shell"},topbar,main,mobile));
 if(page==="home")home(main);else if(page==="calendar")calendar(main);else if(page==="meeting")meetings(main);else if(page==="accounts"&&isAdmin())accounts(main);else if(kinds[page])listPage(main,page);else{page="home";home(main);}
}
function header(main,title,desc,extra=[]){main.append(el("div",{class:"top"},el("div",{},el("div",{class:"eyebrow"},"EFWORK / WORKSPACE"),el("h1",{},title),el("p",{},desc)),el("div",{class:"actions"},btn("↻ 새로고침",refresh),...extra)));}
function card(r){
 return el("button",{type:"button",class:"record",onclick:()=>run(()=>details(r))},
 el("div",{class:"row between"},el("span",{class:"pill "+r.kind},kinds[r.kind]),el("span",{class:"pill "+r.status},timedKind(r.kind)?calendarStatus(r.status):statuses[r.status])),
 el("h3",{},r.title),
 el("div",{class:"meta"},team(r.team_id)+(r.target_team_id?" → "+team(r.target_team_id):"")+(r.assignee_id?" · "+member(r.assignee_id):"")),
 el("div",{class:"meta"},r.start_at?fmt(r.start_at)+(r.end_at?" ~ "+fmt(r.end_at):""):r.due_on?"마감 "+r.due_on:""));
}
function cards(list){return list.length?el("div",{class:"grid"},...list.map(card)):el("div",{class:"empty"},"아직 등록된 항목이 없어요.");}
function active(r){return !["done","cancelled"].includes(r.status);}
function home(main){
 const date=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",weekday:"long"}).format(new Date());
 main.append(el("section",{class:"welcome"},el("div",{class:"welcome-copy"},el("div",{class:"eyebrow"},"EFWORK · "+date),el("h1",{},me.name+" 위원님, 안녕하세요"),el("p",{},"오늘의 일정과 우리 팀의 업무를 확인하세요."),el("div",{class:"actions"},btn("캘린더 보기",()=>go("calendar"),"btn primary"),btn("↻ 새로고침",refresh,"btn soft"))),el("div",{class:"welcome-art"},art("hero"))));
 const stats=[["캘린더","calendar","전체 일정과 팀별 캘린더","calendar"],["팀별 업무","task","담당 업무와 진행 상황","task"],["회의 일정","meeting","참석 여부와 주간 시간표","meeting"],["협업 요청","request","제작 요청과 협업 진행","request"],["위원회실 예약","room","사용 시간 확인과 예약","room"]];
 if(isAdmin())stats.push(["위원 관리","accounts","위원 계정과 권한 관리","accounts"]);
 main.append(el("section",{class:"section"},el("div",{class:"row between sectionhead"},el("h2",{},"업무 바로가기")),el("div",{class:"shortcut-grid"},...stats.map(([label,id,desc,target])=>
  el("button",{type:"button",class:"shortcut",onclick:()=>go(target)},el("span",{class:"shortcut-icon"},icon(id)),el("span",{class:"shortcut-copy"},el("strong",{},label),el("small",{},desc)),el("span",{class:"shortcut-art"},art(id)))))));
 const upcoming=records.filter(r=>r.start_at&&(r.kind!=="meeting"||showMeeting(r))&&r.status!=="cancelled"&&new Date(r.end_at)>new Date()).sort((a,b)=>a.start_at.localeCompare(b.start_at)).slice(0,6);
 const mine=records.filter(r=>["task","request"].includes(r.kind)&&active(r)&&(r.team_id===me.team_id||r.target_team_id===me.team_id||r.assignee_id===me.id)).slice(-6).reverse();
 main.append(el("div",{class:"grid split"},el("section",{class:"panel"},el("div",{class:"row between sectionhead"},el("h2",{},"다가오는 일정"),btn("캘린더",()=>go("calendar"),"btn small")),cards(upcoming)),el("section",{class:"panel"},el("div",{class:"row between sectionhead"},el("h2",{},"우리 팀 진행 항목")),cards(mine))));

}
function listPage(main,kind){
 const desc={task:"팀별 업무와 담당자, 진행률을 공유하세요.",request:"다른 팀에 제작과 협업을 요청하고 진행 상황을 확인하세요.",meeting:"회의 시간을 공유하고 참석 가능 여부를 모아 보세요.",room:"위원회실 사용 시간을 확인하고 예약하세요."};
 header(main,kinds[kind],desc[kind],[btn("+ "+kinds[kind]+" 등록",()=>editForm(null,kind),"btn primary")]);
 const availableTeams=kind==="task"&&!seesAllTeams()?teamOptions().filter(([id])=>id===me.team_id):teamOptions();
 const ts=select([["","모든 팀"],...availableTeams],filterTeam,{onchange:e=>{filterTeam=e.target.value;render();}});
 const st=select([["","모든 상태"],...Object.entries(statuses)],filterStatus,{onchange:e=>{filterStatus=e.target.value;render();}});
 main.append(el("div",{class:"filters"},ts,st));
 let rs=records.filter(r=>r.kind===kind&&(!filterTeam||r.team_id===filterTeam||r.target_team_id===filterTeam)&&(!filterStatus||r.status===filterStatus)).reverse();
 if(["meeting","room"].includes(kind))rs.sort((a,b)=>a.start_at.localeCompare(b.start_at));
 main.append(cards(rs));
}
const addDays=(key,n)=>new Date(Date.parse(key+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
const mondayOf=key=>addDays(key,-((new Date(key+"T00:00:00Z").getUTCDay()+6)%7));
const dayStart=key=>Date.parse(key+"T00:00:00+09:00");
const dayLabel=key=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",weekday:"short"}).format(new Date(dayStart(key)+43200000));
const timeLabel=d=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(d));
const canOrganizeMeeting=r=>isAdmin()||r.team_id===me.team_id;

async function relatedRows(table,column,ids,order){
 const rows=[];
 for(let i=0;i<ids.length;i+=50){
  for(let offset=0;;offset+=1000){
   let q=db.from(table).select("*").in(column,ids.slice(i,i+50)).order(order);
   q=q.order(table==="portal_meeting_slots"?"id":"member_id").range(offset,offset+999);
   const {data,error}=await q;if(error)throw error;rows.push(...data);if(data.length<1000)break;
  }
 }
 return rows;
}
function meetings(main){
 if(!meetingWeek)meetingWeek=mondayOf(today());
 header(main,"회의 일정","참석 가능 시간을 모으고 확정된 회의를 주간 시간표에서 확인하세요.",
  [btn("+ 회의 등록",()=>editForm(null,"meeting"),"btn primary")]);
 const pending=records.filter(r=>r.kind==="meeting"&&r.status==="todo"&&showMeeting(r)).sort((a,b)=>a.start_at.localeCompare(b.start_at));
 const board=el("div",{class:"pending-board"});
 main.append(el("section",{class:"panel section"},el("div",{class:"row between sectionhead"},
  el("h2",{},"미확정 회의"),el("span",{class:"pill"},pending.length+"건")),board));
 const loadBoard=async()=>{
  if(!pending.length){board.replaceChildren(el("p",{class:"empty"},"미확정 회의가 없어요."));return;}
  board.replaceChildren(el("p",{class:"meta"},"참석 응답을 불러오는 중이에요."));
  try{
   const ids=pending.map(r=>r.id);
   const [slots,rs]=await Promise.all([relatedRows("portal_meeting_slots","record_id",ids,"start_at"),relatedRows("portal_rsvps","record_id",ids,"record_id")]);
   const votes=await relatedRows("portal_slot_votes","slot_id",slots.map(s=>s.id),"slot_id");
   if(!board.isConnected)return;
   board.replaceChildren(...pending.map(r=>{
    const candidates=[{id:null,start_at:r.start_at,end_at:r.end_at},...slots.filter(s=>s.record_id===r.id)];
    const options=candidates.map(s=>{
     const responses=s.id?votes.filter(v=>v.slot_id===s.id):rs.filter(v=>v.record_id===r.id);
     const own=responses.find(v=>v.member_id===me.id)?.response;
     const choices=el("div",{class:"row"});
     for(const [value,label] of Object.entries({yes:"참석 가능",maybe:"미정",no:"참석 어려움"})){
      choices.append(btn((own===value?"✓ ":"")+label+" "+responses.filter(v=>v.response===value).length,()=>run(async()=>{
       const table=s.id?"portal_slot_votes":"portal_rsvps",key=s.id?"slot_id":"record_id";
       const {error}=await db.from(table).upsert({[key]:s.id||r.id,member_id:me.id,response:value},{onConflict:key+",member_id"});
       if(error)throw error;await loadBoard();toast("참석 응답을 저장했어요.");
      }),"btn small "+(own===value?"primary":"")));
     }
     if(canOrganizeMeeting(r))choices.append(btn("이 시간 확정",()=>confirmMeeting(r,s),"btn small"));
     return el("div",{class:"candidate"},el("strong",{},fmt(s.start_at)+" ~ "+fmt(s.end_at)),choices);
    });
    const actions=el("div",{class:"row"},btn("상세 보기",()=>run(()=>details(r)),"btn small"));
    if(canOrganizeMeeting(r))actions.append(btn("+ 시간 후보",()=>slotForm(r,()=>render()),"btn small"));
    return el("article",{class:"meeting-card"},el("div",{class:"row between"},el("h3",{},r.title),el("span",{class:"pill"},"미확정")),
     el("p",{class:"meta"},scopeLabel(recordScope(r))+(r.location?" · "+r.location:"")),...options,actions);
   }));
  }catch(e){board.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>run(loadBoard),"btn small"));}
 };
 run(loadBoard);
 const planner=el("section",{class:"panel section"});
 main.append(planner);weeklyPlanner(planner);
 const cancelled=records.filter(r=>r.kind==="meeting"&&r.status==="cancelled"&&showMeeting(r));
 if(cancelled.length)main.append(el("details",{class:"panel section"},el("summary",{},"취소된 회의 · "+cancelled.length+"건"),cards(cancelled)));
}
function confirmMeeting(r,slot){
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"회의 확정");
 dialog("회의 시간 확정",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   const {data,error}=await db.from("portal_records").update({status:"doing",start_at:slot.start_at,end_at:slot.end_at,confirmed_slot_id:slot.id})
    .eq("id",r.id).eq("status","todo").select("id").maybeSingle();
   if(error)throw error;if(!data)throw Error("이미 확정되었거나 수정 권한이 없어요.");
   meetingWeek=mondayOf(seoulDay(new Date(slot.start_at)));closeModal();await loadData();render();toast("회의를 확정하고 주간 시간표에 옮겼어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("strong",{},r.title),el("p",{},fmt(slot.start_at)+" ~ "+fmt(slot.end_at)),err,save,btn("취소",closeModal)));
}
function weeklyPlanner(container){
 const days=Array.from({length:7},(_,i)=>addDays(meetingWeek,i));
 const confirmed=records.filter(r=>r.kind==="meeting"&&["doing","done"].includes(r.status)&&showMeeting(r));
 const segments=days.map(key=>{
  const start=dayStart(key),end=start+86400000;
  return confirmed.filter(r=>Date.parse(r.start_at)<end&&Date.parse(r.end_at)>start).map(r=>({r,
   start:Math.max(0,(Date.parse(r.start_at)-start)/60000),end:Math.min(1440,(Date.parse(r.end_at)-start)/60000)}));
 });
 const items=segments.flat(),firstHour=Math.min(8,...items.map(x=>Math.floor(x.start/60))),lastHour=Math.max(22,...items.map(x=>Math.ceil(x.end/60)));
 const hourHeight=64,height=(lastHour-firstHour)*hourHeight;
 const shift=n=>{meetingWeek=addDays(meetingWeek,n);render();};
 container.append(el("div",{class:"row between sectionhead"},el("h2",{},"위클리 플래너"),
  el("div",{class:"actions"},btn("‹ 이전 주",()=>shift(-7),"btn small"),btn("이번 주",()=>{meetingWeek=mondayOf(today());render();},"btn small"),btn("다음 주 ›",()=>shift(7),"btn small"))),
  el("p",{class:"meta planner-range"},dayLabel(days[0])+" ~ "+dayLabel(days[6])+" · 한국 시간"));
 const head=el("div",{class:"week-head"},el("div",{},"시간"),...days.map(d=>el("div",{class:d===today()?"current-day":""},dayLabel(d))));
 const rail=el("div",{class:"time-rail",style:{height:height+"px"}},...Array.from({length:lastHour-firstHour},(_,i)=>el("span",{style:{top:i*hourHeight+"px"}},String(firstHour+i).padStart(2,"0")+":00")));
 const cols=segments.map(list=>{
  const col=el("div",{class:"week-day",style:{height:height+"px",backgroundSize:"100% "+hourHeight+"px"}});
  const sorted=list.sort((a,b)=>a.start-b.start||a.end-b.end);let group=[],groupEnd=-1;
  const draw=()=>{
   if(!group.length)return;const ends=[];
   for(const x of group){let lane=ends.findIndex(end=>end<=x.start);if(lane<0)lane=ends.length;ends[lane]=x.end;x.lane=lane;}
   const lanes=ends.length;
   for(const x of group){
    const top=(x.start-firstHour*60)/60*hourHeight,h=Math.max(25,(x.end-x.start)/60*hourHeight-2);
    const color=x.r.calendar_color||calendarColor(recordScope(x.r));
    const block=el("button",{type:"button",class:"week-event "+(x.r.status==="done"?"finished":""),style:{top:top+"px",height:h+"px",left:(x.lane*100/lanes)+"%",width:(100/lanes)+"%",backgroundColor:color+"25",borderLeftColor:color},onclick:()=>run(()=>details(x.r))},
     el("strong",{},x.r.title),el("small",{},timeLabel(x.r.start_at)+"–"+timeLabel(x.r.end_at)),el("small",{},x.r.status==="done"?"완료":"확정됨"));
    block.title=x.r.title+" · "+fmt(x.r.start_at)+" ~ "+fmt(x.r.end_at);col.append(block);
   }
  };
  for(const x of sorted){if(group.length&&x.start>=groupEnd){draw();group=[];groupEnd=-1;}group.push(x);groupEnd=Math.max(groupEnd,x.end);}draw();return col;
 });
 const agenda=el("div",{class:"week-agenda"});
 for(let i=0;i<days.length;i++){
  const list=segments[i].slice().sort((a,b)=>a.start-b.start);
  if(!list.length)continue;
  agenda.append(el("section",{class:"agenda-day"},el("h3",{},dayLabel(days[i])+(days[i]===today()?" · 오늘":"")),
   ...list.map(({r})=>el("button",{type:"button",class:"agenda-entry",onclick:()=>run(()=>details(r))},
    el("span",{class:"agenda-time"},timeLabel(r.start_at)+"–"+timeLabel(r.end_at)),el("strong",{},r.title),el("small",{},r.status==="done"?"완료":"확정")))));
 }
 if(!items.length)agenda.append(el("p",{class:"empty"},"이 주에 확정된 회의가 없어요."));
 const view=el("div",{class:"planner-view "+(mobileWeekGrid?"show-grid":"")},
  el("div",{class:"mobile-view-switch"},btn(mobileWeekGrid?"목록으로 보기":"시간표로 보기",()=>{mobileWeekGrid=!mobileWeekGrid;render();},"btn small")),agenda);
 container.append(view);
 const body=el("div",{class:"week-body"},rail,...cols);
 if(!items.length)container.append(el("p",{class:"meta planner-range"},"이 주에 확정된 회의가 없어요."));
 view.append(el("div",{class:"week-scroll"},el("div",{class:"week-grid"},head,body)));
}
function recordScope(r){return timedKind(r.kind)?(r.calendar_scope||"all"):(r.team_id||"all");}
function matchesCalendar(r,scope){
 if(scope==="overview")return true;
 const rs=recordScope(r);
 if(r.kind==="meeting"&&scope!=="all"&&scope!=="leaders"&&(r.meeting_team_ids||[]).some(id=>id===scope||teams.find(t=>t.id===scope)?.parent_id===id||(scope==="promotion"&&promotionParts.some(([part])=>part===id))))return true;
 return rs===scope||(scope==="promotion"&&promotionParts.some(([id])=>id===rs));
}
function calendar(main){
 const y=month.getFullYear(),m=month.getMonth();
 header(main,"캘린더","전체 일정과 회의, 위원회실 예약을 확인하세요.",canManageCalendar()?[btn("+ 일정 등록",()=>editForm(null,"schedule"),"btn primary")]:[]);
 const scopeButtons=items=>items.map(([id,label])=>el("button",{type:"button",class:"scope-button "+(calendarScope===id||(id==="promotion"&&promotionParts.some(([key])=>key===calendarScope))?"selected":""),"aria-pressed":String(calendarScope===id),onclick:()=>openCalendarScope(id)},
  el("span",{class:"scope-dot",style:{background:calendarColor(id)}}),label));
 if(!canViewScope(calendarScope)){calendarScope="all";history.replaceState(null,"","#calendar/all");}
 main.append(el("div",{class:"scope-buttons","aria-label":"캘린더 선택"},...scopeButtons([...(seesAllTeams()?[["overview","전체 모아보기"]]:[]),...calendarScopes.filter(([id])=>canViewScope(id))])));
 if(calendarScope==="promotion"||promotionParts.some(([id])=>id===calendarScope)){
  main.append(el("div",{class:"scope-buttons parts","aria-label":"홍보디자인팀 파트 선택"},...scopeButtons([["promotion","전체 파트"],...promotionParts.filter(([id])=>canViewScope(id))])));
 }
 main.append(el("p",{class:"meta calendar-caption"},calendarScope==="overview"?"모든 팀의 일정을 표시해요.":scopeLabel(calendarScope)+" 캘린더 · 이 캘린더에 등록된 일정만 표시해요."));
 const shift=n=>{month=new Date(y,m+n,1);selectedCalendarDay=null;render();};
 main.append(el("div",{class:"row between sectionhead"},el("h2",{},y+"년 "+(m+1)+"월"),el("div",{class:"actions"},btn("‹",()=>shift(-1)),btn("오늘",()=>{month=new Date();selectedCalendarDay=today();render();}),btn("›",()=>shift(1)))));
 const grid=el("div",{class:"calendar calendar-desktop"},...["일","월","화","수","목","금","토"].map(d=>el("div",{class:"weekday"},d)));
 const first=new Date(y,m,1).getDay(),count=new Date(y,m+1,0).getDate(),cells=Math.ceil((first+count)/7)*7;
 for(let i=0;i<cells;i++){
  let d=i-first+1;if(d<1||d>count){grid.append(el("div",{class:"day off"}));continue;}
  const key=y+"-"+String(m+1).padStart(2,"0")+"-"+String(d).padStart(2,"0");
  const day=el("div",{class:"day"},el("button",{type:"button",class:"daynum "+(key===today()?"today":""),title:canManageCalendar()?"이 날짜에 일정 등록":key,onclick:()=>{if(canManageCalendar())editForm(null,"schedule",key);}},d));
  for(const r of records.filter(r=>matchesCalendar(r,calendarScope)&&((r.start_at&&seoulDay(new Date(r.start_at))===key)||(!r.start_at&&r.due_on===key))).sort((a,b)=>(a.start_at||"").localeCompare(b.start_at||""))){
   const color=r.calendar_color||calendarColor(recordScope(r));
   const event=btn(r.title+" · "+calendarStatus(r.status),()=>run(()=>details(r)),"event "+r.kind+(r.status==="cancelled"?" event-cancelled":""));
   Object.assign(event.style,{backgroundColor:color+"22",borderLeft:"3px solid "+color,color:"#25362f"});
   event.title=r.title+" · "+calendarStatus(r);day.append(event);
  }grid.append(day);
 }
 main.append(grid);
 const prefix=y+"-"+String(m+1).padStart(2,"0")+"-";
 if(!selectedCalendarDay||!selectedCalendarDay.startsWith(prefix))selectedCalendarDay=today().startsWith(prefix)?today():prefix+"01";
 const dayRecords=key=>records.filter(r=>matchesCalendar(r,calendarScope)&&((r.start_at&&seoulDay(new Date(r.start_at))===key)||(!r.start_at&&r.due_on===key))).sort((a,b)=>(a.start_at||"").localeCompare(b.start_at||""));
 const compact=el("div",{class:"mobile-month"},...["일","월","화","수","목","금","토"].map(d=>el("span",{class:"mobile-weekday"},d)));
 for(let i=0;i<cells;i++){
  const d=i-first+1;
  if(d<1||d>count){compact.append(el("span"));continue;}
  const key=prefix+String(d).padStart(2,"0"),events=dayRecords(key);
  compact.append(el("button",{type:"button",class:"mobile-day "+(key===selectedCalendarDay?"chosen ":"")+(key===today()?"is-today":""),"aria-label":dayLabel(key)+" 일정 "+events.length+"개","aria-pressed":String(key===selectedCalendarDay),onclick:()=>{selectedCalendarDay=key;render();}},
   el("span",{},d),el("i",{class:events.length?"has-events":""})));
 }
 const selected=dayRecords(selectedCalendarDay);
 const agenda=el("section",{class:"mobile-calendar-agenda"},el("div",{class:"row between"},el("h3",{},dayLabel(selectedCalendarDay)),
  canManageCalendar()?btn("+ 일정",()=>editForm(null,"schedule",selectedCalendarDay),"btn small"):null),
  ...(selected.length?selected.map(r=>el("button",{type:"button",class:"agenda-entry",onclick:()=>run(()=>details(r))},
   el("span",{class:"agenda-time"},r.start_at?timeLabel(r.start_at):"종일"),el("strong",{},r.title),el("small",{},calendarStatus(r.status)))):[el("p",{class:"empty"},"이 날짜에 등록된 일정이 없어요.")]));
 main.append(el("div",{class:"mobile-calendar"},compact,agenda),el("p",{class:"meta calendar-help"},canManageCalendar()?"날짜를 선택해 일정을 확인하거나 등록하세요.":"일정 등록과 수정은 캘린더 관리 권한이 필요해요."));
}
function editForm(r=null,kind="task",day=""){
 const timed=["schedule","meeting","room"].includes(kind), workflow=["task","request"].includes(kind);
 const targetOnly=!!r&&kind==="request"&&!isAdmin()&&r.team_id!==me.team_id&&requestTeamMember(me.team_id,r.target_team_id);
 const title=input("text",r?.title||"",{required:true,maxLength:180,disabled:targetOnly,placeholder:kinds[kind]+" 제목"});
 const desc=el("textarea",{value:r?.description||"",maxLength:10000,disabled:targetOnly,placeholder:"내용과 필요한 정보를 적어 주세요."});
 const teamSel=select(teamOptions(),r?.team_id||me.team_id,{disabled:!!r||!isAdmin()});
 const target=select([["","요청받을 팀 선택"],...teams.filter(t=>t.unit_type!=="leadership").map(t=>[t.id,team(t.id)])],r?.target_team_id||"",{required:kind==="request",disabled:!!r});
 const assignee=select([["","미지정"],...members.filter(m=>memberAvailable(m)).map(m=>[m.id,m.name+" · "+team(m.team_id)+" · "+jobLabel(m.job_title)])],r?.assignee_id||"");
 const statusOptions=kind==="task"?Object.entries(statuses).filter(([id])=>["todo","doing","cancelled",r?.status].includes(id)):Object.entries(timed?calendarStatuses:statuses);
 const status=select(statusOptions,timed&&r?.status==="review"?"doing":r?.status||"todo",{disabled:kind==="task"&&["review","done"].includes(r?.status)});
 const defaultScope=page==="calendar"?(calendarScope==="overview"?"all":calendarScope):(["chair","vice"].includes(me.team_id)?"all":me.team_id);
 const options=scopeOptions();
 if(r?.calendar_scope&&!options.some(([id])=>id===r.calendar_scope))options.push([r.calendar_scope,scopeLabel(r.calendar_scope)]);
 const scope=select(options,r?.calendar_scope||defaultScope);
 const tagChecks=new Map();let tagsChanged=false;
 const tagField=el("fieldset",{class:"meeting-tags"},el("legend",{},"회의 대상 팀 태그"),
  el("p",{class:"meta"},"선택한 팀의 회의 일정에 표시돼요. 여러 팀을 선택할 수 있어요."));
 const tagDefaults=id=>id==="all"?calendarScopes.filter(([key])=>!["all","leaders"].includes(key)).map(([key])=>key):id==="leaders"?(seesAllTeams()?[]:[me.team_id]):[id];
 const selectedTags=r?.meeting_team_ids||tagDefaults(scope.value);
 for(const [id,label] of meetingTagOptions){
  const check=input("checkbox","",{checked:selectedTags.includes(id)});tagChecks.set(id,check);
  check.addEventListener("change",()=>{tagsChanged=true;});
  tagField.append(el("label",{class:"checkfield"},check,label));
 }
 scope.addEventListener("change",()=>{if(!tagsChanged&&!r){const ids=tagDefaults(scope.value);for(const [id,check] of tagChecks)check.checked=ids.includes(id);}});
 const customColor=input("checkbox","",{checked:!!r?.calendar_color});
 const defaultColor=()=>calendarColor(scope.value);
 const color=input("color",r?.calendar_color||defaultColor(),{disabled:!customColor.checked});
 customColor.addEventListener("change",()=>{color.disabled=!customColor.checked;if(!customColor.checked)color.value=defaultColor();});
 scope.addEventListener("change",()=>{if(!customColor.checked)color.value=defaultColor();});
 teamSel.addEventListener("change",()=>{if(!customColor.checked)color.value=defaultColor();});
 const colorField=el("div",{class:"form"},el("label",{class:"checkfield"},customColor,"이 일정에 색 직접 지정"),field("일정 색상",color));
 const priority=select(Object.entries(priorities),r?.priority||"normal",{disabled:targetOnly});
 const due=input("date",r?.due_on||"",{disabled:targetOnly});
 const dueLabel=el("span",{class:"meta"},due.value?"선택한 마감일 · "+due.value:"마감일 없음");
 const dateField=field("날짜 직접 선택",due);dateField.hidden=true;
 const dueChoices=el("div",{class:"date-choices"});
 const setDue=value=>{due.value=value;dueLabel.textContent=value?"선택한 마감일 · "+value:"마감일 없음";};
 for(const [label,offset] of [["오늘",0],["내일",1],["3일 후",3],["일주일 후",7]])
  dueChoices.append(btn(label,()=>{setDue(localDateOffset(offset));dateField.hidden=true;},"btn small"));
 dueChoices.append(btn("직접 선택",()=>{dateField.hidden=!dateField.hidden;if(!dateField.hidden)due.focus();},"btn small"),
  btn("없음",()=>{setDue("");dateField.hidden=true;},"btn small"));
 due.addEventListener("change",()=>setDue(due.value));
 const dueControl=el("div",{class:"form date-control"},el("strong",{},"마감일"),dueChoices,dueLabel,dateField);
 const tagChecksMembers=new Map();
 const memberTags=el("fieldset",{class:"meeting-tags"},el("legend",{},"업무 태그 · 알림 받을 위원"));
 const selectedMembers=new Set([...(r?.tagged_member_ids||[]),...(r?.assignee_id?[r.assignee_id]:[])]);
 const updateMemberTags=()=>{
  for(const [id,check] of tagChecksMembers)if(check.checked)selectedMembers.add(id);else selectedMembers.delete(id);
  tagChecksMembers.clear();memberTags.replaceChildren(el("legend",{},"업무 태그 · 알림 받을 위원"));
  for(const m of members.filter(m=>m.team_id===teamSel.value&&memberAvailable(m))){
   const check=input("checkbox","",{checked:selectedMembers.has(m.id)});tagChecksMembers.set(m.id,check);
   memberTags.append(el("label",{class:"checkfield"},check,m.name+" · "+jobLabel(m.job_title)));
  }
 };
 if(kind==="task"){updateMemberTags();teamSel.addEventListener("change",updateMemberTags);}
 const selectedMemberTags=()=>[...tagChecksMembers].filter(([,check])=>check.checked).map(([id])=>id);
 const start=input("datetime-local",r?localInput(r.start_at):(day?day+"T09:00":""),{required:timed});
 const end=input("datetime-local",r?localInput(r.end_at):(day?day+"T10:00":""),{required:timed});
 const loc=input("text",r?.location||"",{maxLength:150,placeholder:kind==="room"?"위원회실":"장소 또는 온라인 회의 링크 안내"});
 const linkEditor=(label,values,disabled=false)=>{
  const rows=el("div",{class:"link-rows"}), entries=[];
  const add=(value="")=>{
   const url=input("url",value,{maxLength:2000,placeholder:"https://",disabled});
   const row=el("div",{class:"link-row"},url);
   const entry={url,row};entries.push(entry);
   if(!disabled)row.append(btn("삭제",()=>{entries.splice(entries.indexOf(entry),1);row.remove();},"btn small"));
   rows.append(row);
  };
  (values.length?values:[""]).forEach(add);
  const node=el("div",{class:"form link-editor"},el("strong",{},label),rows,disabled?null:btn("+ 링크 추가",()=>add(),"btn small"));
  return {node,values:()=>entries.map(x=>x.url.value.trim()).filter(Boolean)};
 };
 const existingLinks=(plural,single)=>r?.[plural]?.length?r[plural]:(r?.[single]?[r[single]]:[]);
 const resources=linkEditor("관련 자료 링크",existingLinks("resource_links","resource_url"),targetOnly);
 const results=linkEditor("결과물 링크 · 선택",existingLinks("result_links","result_url"));
 const err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn primary"},"저장");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";save.disabled=true;
  try{
   if(kind==="request"&&!r&&requestTeamMember(teamSel.value,target.value))throw Error("요청받을 팀은 소속 팀과 달라야 해요.");
   if(timed&&(!start.value||!end.value||end.value<=start.value))throw Error("종료 시간을 시작 시간보다 늦게 지정해 주세요.");
   if(kind==="room"&&new Date(end.value)-new Date(start.value)>86400000)throw Error("위원회실은 한 번에 24시간까지 예약할 수 있어요.");
   const cleanUrl=v=>{if(v&&!/^https?:\/\//i.test(v))throw Error("링크는 http 또는 https로 시작해야 해요.");return v.trim();};
   const resourceLinks=resources.values().map(cleanUrl),resultLinks=results.values().map(cleanUrl);
   let data=targetOnly?{status:status.value,result_url:resultLinks[0]||null,result_links:resultLinks}:{
    title:title.value.trim(),description:desc.value.trim(),status:status.value,priority:priority.value,
    progress:status.value==="done"?100:(r?.progress||0),assignee_id:kind==="task"?(selectedMemberTags()[0]||null):kind==="request"?(r?.assignee_id||null):(assignee.value||null),due_on:workflow?(due.value||null):null,
    start_at:timed?iso(start.value):null,end_at:timed?iso(end.value):null,
    location:timed?(loc.value.trim()||(kind==="room"?"위원회실":"")):"",
    resource_url:resourceLinks[0]||null,result_url:resultLinks[0]||null,resource_links:resourceLinks,result_links:resultLinks
   };
   if(kind==="task")data.tagged_member_ids=selectedMemberTags();
   if(!r)Object.assign(data,{kind,team_id:teamSel.value,target_team_id:kind==="request"?target.value:null});
   if(timed)data.calendar_scope=scope.value;
   if(kind==="meeting")data.meeting_team_ids=[...tagChecks].filter(([,check])=>check.checked).map(([id])=>id);
   if(kind==="meeting"&&!seesAllTeams()&&scope.value!=="leaders"&&!hasMyMeetingTag(data))throw Error("본인 팀이나 소속 홍보·디자인팀을 대상 팀에 포함해 주세요.");
   if(timed)data.calendar_color=customColor.checked?color.value:null;
   if(kind==="meeting"&&r?.confirmed_slot_id&&(status.value==="todo"||iso(start.value)!==new Date(r.start_at).toISOString()||iso(end.value)!==new Date(r.end_at).toISOString()))data.confirmed_slot_id=null;
   if(!data.title&&!targetOnly)throw Error("제목을 입력해 주세요.");
   const {error}=r?await db.from("portal_records").update(data).eq("id",r.id):await db.from("portal_records").insert(data);
   if(error)throw error;closeModal();await loadData();render();toast("저장했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("제목",title),field("내용",desc),field("담당 팀",teamSel),
 timed?field("표시할 캘린더",scope):null,kind==="meeting"?tagField:null,timed?colorField:null,
 kind==="request"?field("요청받을 팀",target):null,
 timed?el("div",{class:"formrow"},field("시작 · 한국 시간",start),field("종료 · 한국 시간",end)):null,
 timed?field("장소",loc):null,
 kind==="task"?memberTags:null,
 kind==="request"?el("p",{class:"meta"},"요청받을 팀 전체에 알림이 가고, 위원이 수락하거나 팀장·부팀장이 담당자를 배정해요."):null,
 workflow?dueControl:null,workflow?field("우선순위",priority):null,
 field("상태",status),resources.node,workflow?results.node:null,err,save);
 dialog((r?"수정 · ":"등록 · ")+kinds[kind],form);
}
function requestTeamMember(memberTeam,target){
 return !!target&&(memberTeam===target||teams.some(t=>t.id===memberTeam&&t.parent_id===target));
}
function recordLinks(r,plural,single){return r[plural]?.length?r[plural]:(r[single]?[r[single]]:[]);}
async function assignRequest(r,id,action){
 if(action==="assign"&&!id&&!r.assignee_id)throw Error("담당 위원을 선택해 주세요.");
 const {error}=await db.rpc("portal_assign_request",{p_id:r.id,p_member:id,p_action:action});
 if(error)throw error;
 closeModal();await loadData();render();toast(action==="accept"?"담당을 수락했어요.":"담당자를 배정했어요.");
}
function safeLink(label,url){return /^https?:\/\//i.test(url||"")?el("a",{href:url,target:"_blank",rel:"noopener noreferrer"},label):null;}
async function details(r){
 const body=el("div",{class:"form"});
 body.append(el("div",{class:"row"},el("span",{class:"pill "+r.kind},kinds[r.kind]),el("span",{class:"pill "+r.status},timedKind(r.kind)?calendarStatus(r.status):statuses[r.status])),
  el("p",{class:"meta"},timedKind(r.kind)?scopeLabel(recordScope(r)):team(r.team_id)+(r.target_team_id?" → "+team(r.target_team_id):"")),
  el("h3",{},r.title),el("p",{class:"detailtext"},r.description||"설명이 없어요."),
  el("p",{class:"meta"},r.start_at?fmt(r.start_at)+" ~ "+fmt(r.end_at):r.due_on?"마감 "+r.due_on:""),
  el("p",{class:"meta"},r.location||"",r.assignee_id?" · 담당 "+member(r.assignee_id):""),
  ...recordLinks(r,"resource_links","resource_url").map((url,i)=>safeLink("관련 자료 "+(i+1)+" 열기",url)).filter(Boolean),
  ...recordLinks(r,"result_links","result_url").map((url,i)=>safeLink("결과물 "+(i+1)+" 열기",url)).filter(Boolean));
 const canEdit=r.kind==="schedule"?canManageCalendar():(isAdmin()||r.team_id===me.team_id||(r.kind==="request"&&requestTeamMember(me.team_id,r.target_team_id)));
 if(canEdit)body.append(btn("항목 수정",()=>editForm(r,r.kind)));
 if(r.kind==="request"&&r.target_team_id&&!["done","cancelled"].includes(r.status)){
  const onTeam=requestTeamMember(me.team_id,r.target_team_id);
  const leader=seesAllTeams()||(onTeam&&["team_lead","deputy_lead","part_lead"].includes(me.job_title));
  if(onTeam&&!r.assignee_id)body.append(btn("담당 수락",()=>run(()=>assignRequest(r,null,"accept")),"btn primary"));
  if(leader){
   const choices=members.filter(m=>requestTeamMember(m.team_id,r.target_team_id)&&memberAvailable(m));
   const choice=select([["","담당 위원 선택"],...choices.map(m=>[m.id,m.name+" · "+jobLabel(m.job_title)])],r.assignee_id||"");
   body.append(field("담당자 배정",choice),btn("담당자 배정하기",()=>run(()=>assignRequest(r,choice.value||null,"assign")),"btn"));
  }
 }
 if(r.kind==="task"){
  const ids=[...new Set([...(r.tagged_member_ids||[]),...(r.assignee_id?[r.assignee_id]:[])])];
  if(ids.length)body.append(el("p",{class:"meta"},"태그된 위원 · "+ids.map(member).join(", ")));
  if(["todo","doing"].includes(r.status)&&(r.team_id===me.team_id||isAdmin()))
   body.append(btn("팀장에게 검토 요청",()=>run(()=>changeTaskReview(r,"review")),"btn primary"));
  if(r.status==="review"&&isTeamReviewer(r)){
   body.append(btn("검토 완료",()=>run(()=>changeTaskReview(r,"done")),"btn primary"),
    btn("수정 요청",()=>run(()=>changeTaskReview(r,"doing")),"btn"));
  }
 }
 if(r.created_by===me.id||canDeleteAll())body.append(btn(r.created_by===me.id?"내 글 삭제":"글 삭제",()=>deleteRecord(r),"btn danger"));
 if(r.kind==="meeting"){
  const vote=el("div",{class:"row"});
  const summary=el("p",{class:"meta"},"참석 응답을 불러오는 중이에요.");
  body.append(el("h3",{},"회의 참석 여부"),vote,summary);
  const labels={yes:"참석 가능",maybe:"미정",no:"참석 어려움"};
  const voteTable=r.confirmed_slot_id?"portal_slot_votes":"portal_rsvps",voteKey=r.confirmed_slot_id?"slot_id":"record_id",voteId=r.confirmed_slot_id||r.id;
  const updateVotes=async()=>{const {data,error}=await db.from(voteTable).select("*").eq(voteKey,voteId);if(error)throw error;summary.textContent=Object.entries(labels).map(([v,l])=>l+" "+data.filter(x=>x.response===v).length+"명").join(" · ");};
  for(const [v,l] of Object.entries(labels))vote.append(btn(l,()=>run(async()=>{
   const {error}=await db.from(voteTable).upsert({[voteKey]:voteId,member_id:me.id,response:v},{onConflict:voteKey+",member_id"});
   if(error)throw error;await updateVotes();toast("참석 응답을 저장했어요.");
  }),"btn small"));
  run(updateVotes);
  if(r.status==="todo")meetingPoll(r,body);
 }
 const comments=el("div"), text=input("text","",{required:true,maxLength:4000,placeholder:"댓글을 입력해 주세요."});
 const send=el("button",{type:"submit",class:"btn primary"},"댓글 등록");
 const reload=async()=>{let {data,error}=await db.from("portal_comments").select("*").eq("record_id",r.id).order("created_at");if(error)throw error;comments.replaceChildren(...(data.length?data.map(c=>el("div",{class:"comment"},el("div",{class:"meta"},member(c.author_id)+" · "+fmt(c.created_at)),el("p",{class:"detailtext"},c.body))):[el("p",{class:"meta"},"아직 댓글이 없어요.")]));};
 const cf=el("form",{class:"form",onsubmit:async e=>{e.preventDefault();if(!text.value.trim())return;send.disabled=true;try{let {error}=await db.from("portal_comments").insert({record_id:r.id,body:text.value.trim()});if(error)throw error;text.value="";await reload();toast("댓글을 등록했어요.");}catch(e){toast(errorText(e));}finally{send.disabled=false;}}},field("댓글",text),send);
 body.append(el("h3",{},"댓글 · 업무 공유"),comments,cf);dialog("상세 보기",body);run(reload);
}
function deleteRecord(r){
 const err=el("p",{class:"error",role:"alert"});
 const confirm=el("button",{type:"submit",class:"btn danger"},"삭제하기");
 dialog("게시글 삭제",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();confirm.disabled=true;err.textContent="";
  try{
   let query=db.from("portal_records").delete().eq("id",r.id);
   if(!canDeleteAll())query=query.eq("created_by",me.id);
   const {data,error}=await query.select("id").maybeSingle();
   if(error)throw error;if(!data)throw Error("삭제 권한을 확인해 주세요.");
   closeModal();await loadData();render();toast("게시글을 삭제했어요.");
  }catch(e){err.textContent=errorText(e);}finally{confirm.disabled=false;}
 }},el("strong",{},r.title),el("p",{},"게시글과 연결된 댓글·참석 응답·회의 시간 투표도 함께 삭제돼요. 삭제 후에는 복구할 수 없어요."),err,confirm,btn("취소",closeModal)));
}
function changePassword(){
 const pw=input("password","",{required:true,minLength:8,maxLength:72,autocomplete:"new-password"});
 const confirm=input("password","",{required:true,minLength:8,maxLength:72,autocomplete:"new-password"});
 const err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn primary"},"비밀번호 변경");
 dialog("내 비밀번호 변경",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();if(pw.value!==confirm.value){err.textContent="비밀번호가 서로 달라요.";return;}save.disabled=true;
  try{const {error}=await db.auth.updateUser({password:pw.value});if(error)throw error;pw.value="";confirm.value="";closeModal();toast("비밀번호를 변경했어요.");}
  catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("새 비밀번호 · 8자 이상",pw),field("새 비밀번호 확인",confirm),err,save));
}
function meetingPoll(r,body){
 const list=el("div",{class:"grid"}), title=el("div",{class:"row between"},el("h3",{},"회의 시간 후보"));
 const labels={yes:"가능",maybe:"미정",no:"어려움"};
 const reload=async()=>{
  const {data:slots,error}=await db.from("portal_meeting_slots").select("*").eq("record_id",r.id).order("start_at");
  if(error)throw error;
  let votes=[];
  if(slots.length){const res=await db.from("portal_slot_votes").select("*").in("slot_id",slots.map(s=>s.id));if(res.error)throw res.error;votes=res.data;}
  list.replaceChildren(...(slots.length?slots.map(s=>{
   const own=votes.find(v=>v.slot_id===s.id&&v.member_id===me.id)?.response;
   const choices=el("div",{class:"row"});
   for(const [v,l] of Object.entries(labels))choices.append(btn((own===v?"✓ ":"")+l,()=>run(async()=>{
    const {error}=await db.from("portal_slot_votes").upsert({slot_id:s.id,member_id:me.id,response:v,updated_at:new Date().toISOString()},{onConflict:"slot_id,member_id"});
    if(error)throw error;await reload();toast("시간 후보 응답을 저장했어요.");
   }),"btn small "+(own===v?"primary":"")));
   return el("div",{class:"card"},el("strong",{},fmt(s.start_at)+" ~ "+fmt(s.end_at)),el("p",{class:"meta"},Object.entries(labels).map(([v,l])=>l+" "+votes.filter(x=>x.slot_id===s.id&&x.response===v).length+"명").join(" · ")),choices);
  }):[el("p",{class:"meta"},"등록된 시간 후보가 없어요.")]));
 };
 if(r.status!=="cancelled"&&(isAdmin()||r.team_id===me.team_id))title.append(btn("+ 후보 추가",()=>slotForm(r),"btn small"));
 body.append(title,list);run(reload);
}
function slotForm(r,onSaved=null){
 const start=input("datetime-local",localInput(r.start_at),{required:true});
 const end=input("datetime-local",localInput(r.end_at),{required:true});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"후보 등록");
 dialog("회의 시간 후보 추가",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   if(end.value<=start.value)throw Error("종료 시간을 확인해 주세요.");
   if(start.value===localInput(r.start_at)&&end.value===localInput(r.end_at))throw Error("기본 제안 시간과 다른 후보를 입력해 주세요.");
   const {error}=await db.from("portal_meeting_slots").insert({record_id:r.id,start_at:iso(start.value),end_at:iso(end.value)});
   if(error?.code==="23505")throw Error("이미 등록된 시간 후보예요.");
   if(error)throw error;closeModal();if(onSaved)onSaved();else await details(r);toast("시간 후보를 추가했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("시작 · 한국 시간",start),field("종료 · 한국 시간",end),err,save));
}
function memberAvailable(m){
 return !!m.active&&!m.removed_at&&(!m.suspended_until||(m.suspended_until!=="infinity"&&new Date(m.suspended_until).getTime()<=Date.now()));
}
function memberState(m){
 if(m.removed_at)return "강퇴";
 if(!m.active)return "비활성";
 if(!memberAvailable(m))return "활동정지";
 return m.role==="admin"?"관리자":"활동 중";
}
async function adminCall(payload){
 const {data,error}=await db.functions.invoke("portal-admin",{body:payload});
 if(error){let msg=error.message;try{const res=await error.context.json();msg=res.error||msg;}catch{}throw Error(msg);}
 if(data?.error)throw Error(data.error);
}
function accounts(main){
 header(main,"위원 관리","소속별 직책과 개인 계정을 관리하세요.",[btn("+ 위원 계정 발급",()=>accountForm(),"btn primary")]);
 main.append(el("div",{class:"notice"},"일반 팀은 팀장·부팀장·팀원, 홍보디자인팀의 각 파트는 파트장·파트원으로 지정해요."));
 const rank={chair:0,vice:0,team_lead:0,part_lead:0,deputy_lead:1,team_member:2,part_member:2};
 for(const t of teams.filter(t=>t.unit_type!=="parent")){
  const group=members.filter(m=>m.team_id===t.id).sort((a,b)=>(rank[a.job_title]??3)-(rank[b.job_title]??3)||a.name.localeCompare(b.name,"ko"));
  const section=el("section",{class:"panel section"},
   el("div",{class:"row between sectionhead"},el("h2",{},team(t.id)),btn("+ 계정",()=>accountForm(null,t.id),"btn small")));
  if(!group.length)section.append(el("p",{class:"meta"},"등록된 위원이 없어요."));
  else section.append(el("div",{class:"grid"},...group.map(m=>el("button",{type:"button",class:"record",onclick:()=>{
   if(m.role==="admin"&&m.id!==me.id){toast("다른 관리자 계정은 변경할 수 없어요.");return;}accountForm(m);
  }},el("div",{class:"row between"},el("strong",{},m.name+(m.id===me.id?" · 본인":"")),el("span",{class:"pill "+(memberAvailable(m)?"":"cancelled")},memberState(m))),
   el("div",{class:"meta"},m.username+" · "+jobLabel(m.job_title))))));
  main.append(section);
 }
}
function accountForm(m=null,initialTeam=""){
 const self=m?.id===me.id, protectedAccount=m?.role==="admin";
 const username=input("text",m?.username||"",{required:true,pattern:"[a-z0-9][a-z0-9_.\\-]{2,29}",disabled:!!m,placeholder:"예: booth01",autocomplete:"off"});
 const name=input("text",m?.name||"",{required:true,maxLength:60});
 const initial=teams.find(t=>t.id===(m?.team_id||initialTeam));
 const topId=initial?.parent_id||initial?.id||teams.find(t=>t.unit_type==="team")?.id||"chair";
 const topSel=select(teams.filter(t=>t.unit_type!=="part").map(t=>[t.id,t.name]),topId);
 const partSel=select([],""),partField=field("홍보디자인팀 파트",partSel);
 const jobSel=select([],""),jobField=field("직책",jobSel);
 const del=input("checkbox",""),cal=input("checkbox","");
 const permNote=el("p",{class:"meta"});
 const permissionBox=el("section",{class:"form"},el("h3",{},"권한 설정"),
  el("label",{class:"checkfield"},del,"모든 글 삭제"),el("label",{class:"checkfield"},cal,"캘린더 관리"),permNote);
 const effectiveTeam=()=>topSel.value==="promotion"?partSel.value:topSel.value;
 const updatePermissions=(preserve=false)=>{
  const j=jobSel.value,leader=["chair","vice","team_lead","part_lead"].includes(j),fixed=["chair","vice"].includes(j);
  del.checked=preserve&&m?!!m.can_delete_all:leader;
  cal.checked=preserve&&m?!!m.can_manage_calendar:leader;
  del.disabled=cal.disabled=!leader||fixed;
  permNote.textContent=fixed?"위원장·부위원장은 두 권한이 기본 부여돼요.":leader?"팀장급 권한을 개별 설정할 수 있어요.":"일반 위원은 본인 글만 삭제할 수 있어요.";
 };
 const updateJobs=(preserve=false)=>{
  const id=effectiveTeam(),opts=jobOptions(id),unit=teams.find(t=>t.id===id);
  jobSel.replaceChildren(...opts.map(([v,l])=>el("option",{value:v},l)));
  jobSel.value=preserve&&m?.job_title?m.job_title:(opts.at(-1)?.[0]||"");
  jobField.hidden=unit?.unit_type==="leadership";
  updatePermissions(preserve);
 };
 const updateParts=(preserve=false)=>{
  const parts=teams.filter(t=>t.parent_id===topSel.value);
  partField.hidden=!parts.length;partSel.required=!!parts.length;
  partSel.replaceChildren(...parts.map(t=>el("option",{value:t.id},t.name)));
  if(preserve&&initial?.parent_id===topSel.value)partSel.value=initial.id;
  updateJobs(preserve);
 };
 updateParts(true);
 topSel.addEventListener("change",()=>updateParts(false));
 partSel.addEventListener("change",()=>updateJobs(false));
 jobSel.addEventListener("change",()=>updatePermissions(false));
 const pw=input("password","",{required:!m,minLength:8,maxLength:72,autocomplete:"new-password",placeholder:m?"변경할 때만 입력":"8자 이상"});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},m?"변경 저장":"계정 발급");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   if(pw.value&&new TextEncoder().encode(pw.value).length>72)throw Error("비밀번호는 최대 72바이트까지 사용할 수 있어요.");
   if(m){
    await adminCall({action:"update",id:m.id,name:name.value.trim(),team_id:effectiveTeam(),job_title:jobSel.value,can_delete_all:del.checked,can_manage_calendar:cal.checked});
    if(pw.value){try{await adminCall({action:"password",id:m.id,password:pw.value});}catch(e){throw Error("위원 정보는 저장했지만 비밀번호 변경에 실패했어요. "+errorText(e));}}
   }else await adminCall({action:"create",username:username.value.trim().toLowerCase(),name:name.value.trim(),team_id:effectiveTeam(),job_title:jobSel.value,can_delete_all:del.checked,can_manage_calendar:cal.checked,password:pw.value});
   pw.value="";closeModal();await session();toast(m?"계정을 변경했어요.":"위원 계정을 발급했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("개인 아이디 · 영문 소문자, 숫자, . _ -",username),field("이름",name),field("소속팀",topSel),partField,jobField,permissionBox,field(m?"새 비밀번호 · 변경할 때만 입력":"초기 비밀번호 · 8자 이상",pw),err,save);
 if(m&&!self&&!protectedAccount){
  const actions=el("div",{class:"row"});
  if(memberAvailable(m))actions.append(btn("활동정지",()=>moderate(m,"suspend"),"btn small"));
  if(!memberAvailable(m))actions.append(btn("활동 복구",()=>moderate(m,"restore"),"btn small"));
  if(!m.removed_at)actions.append(btn("강퇴",()=>moderate(m,"kick"),"btn small danger"));
  form.append(el("hr"),el("h3",{},"활동 관리"),el("p",{class:"meta"},"현재 상태 · "+memberState(m)+(m.suspended_until&&m.suspended_until!=="infinity"&&!memberAvailable(m)?" · "+fmt(m.suspended_until)+"까지":"")),actions);
 }
 dialog(m?(self?"내 관리자 계정 수정":"위원 계정 수정"):"위원 계정 발급",form);
}
function moderate(m,action){
 const duration=select([["indefinite","해제할 때까지"],["1","1일"],["7","7일"],["30","30일"],["custom","직접 지정"]],"indefinite");
 const date=input("datetime-local","",{});
 const custom=field("정지 종료 · 한국 시간",date);custom.hidden=true;
 duration.addEventListener("change",()=>{custom.hidden=duration.value!=="custom";date.required=!custom.hidden;});
 const labels={suspend:"활동정지",kick:"강퇴",restore:"활동 복구"};
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn "+(action==="kick"?"danger":"primary")},labels[action]+" 확인");
 dialog(labels[action]+" · "+m.name,el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   let until=null;
   if(action==="suspend"&&duration.value!=="indefinite")until=duration.value==="custom"?iso(date.value):new Date(Date.now()+Number(duration.value)*86400000).toISOString();
   if(until&&new Date(until).getTime()<=Date.now())throw Error("미래 시간을 선택해 주세요.");
   await adminCall({action,id:m.id,...(until?{until}:{})});closeModal();await session();toast(labels[action]+" 처리했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("p",{},action==="kick"?"업무 접근을 차단할게요. 기존 기록은 보존되며 관리자가 복구할 수 있어요.":action==="restore"?"이 위원의 업무 접근을 다시 허용할게요.":"정지 기간에는 업무 데이터에 접근할 수 없어요."),
 action==="suspend"?field("정지 기간",duration):null,action==="suspend"?custom:null,err,save,btn("계정 수정으로 돌아가기",()=>accountForm(m))));
}
session().catch(e=>{login("연결을 확인해 주세요. "+errorText(e));});
