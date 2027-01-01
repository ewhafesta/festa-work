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
const showMeeting = r => seesAllTeams()||(r.calendar_scope==="leaders"?canViewLeaders():hasMyMeetingTag(r));
const calendarStatus = status => calendarStatuses[status]||"확정";
const timedKind = kind => ["schedule","meeting","room"].includes(kind);
const calendarColor = id => ({all:"#174f40",leaders:"#55657d",design:"#b36580",media:"#7464ae",pr:"#a46c35",promotion:"#bc6480"}[id]||teams.find(t=>t.id===id)?.color||"#174f40");
const scopeOptions = () => [...calendarScopes,...promotionParts].filter(([id])=>canViewScope(id));
const readCalendarScope=()=>{
 const id=location.hash.match(/^#calendar\/([a-z]+)$/)?.[1];
 return id==="overview"||[...calendarScopes,...promotionParts].some(([key])=>key===id)?id:"all";
};
let calendarScope=location.hash.startsWith("#calendar/")?readCalendarScope():"overview";
let calendarTeamPickerOpen=false;
const priorities = {low:"낮음",normal:"보통",high:"높음"};
const nav = [["home","⌂","대시보드"],["notices","!","공지사항"],["festival","✦","축제 정보"],["polls","▥","투표함"],["calendar","▦","캘린더"],["task","✓","팀별 업무"],["space","▤","팀공간"],["request","⇄","협업 요청"],["meeting","◷","회의 일정"],["room","▣","위원회실 예약"],["attendance","✓","출석"],["suggestions","✎","건의함"],["organization","◎","조직도·비상연락망"],["accounts","♙","위원 관리"]];
let profilePhotos=new Map();
let me=null, teams=[], members=[], records=[], page=location.hash.startsWith("#calendar/")?"calendar":"home", month=new Date(), filterTeam="", filterStatus="", toastTimer;
let meetingWeek=null, meetingSelectedDay=null, selectedCalendarDay=null;
let notifications=[], notificationChannel=null, pendingRecordHandled=false;
const notificationLabels={comment:"내 글에 댓글이 달렸어요",reply:"내 댓글에 답글이 달렸어요",tag:"업무·회의·일정에 태그되었어요",review:"업무 검토 요청이 왔어요",approved:"업무 검토가 완료되었어요",team_request:"우리 팀에 협업 요청이 왔어요",assignment:"협업 요청 담당자로 배정되었어요",accepted:"협업 요청이 수락되었어요",room_approved:"위원회실 예약이 승인되었어요",room_rejected:"위원회실 예약이 거절되었어요",room_cancelled:"위원회실 예약이 취소되었어요",cardnews_requested:"카드뉴스 기획안이 도착했어요",cardnews_assigned:"카드뉴스 제작 담당자로 배정되었어요",cardnews_production:"카드뉴스 제작이 시작되었어요",cardnews_feedback:"카드뉴스 시안 검토를 요청했어요",cardnews_revision:"카드뉴스 수정 요청이 왔어요",cardnews_complete:"카드뉴스가 최종 승인되었어요",cardnews_upload:"카드뉴스 업로드 상태가 변경되었어요",cardnews_updated:"카드뉴스 기획안이 변경되었어요",cardnews_cancelled:"카드뉴스 제작 요청이 취소되었어요",cardnews_comment:"카드뉴스에 의견이 등록되었어요"};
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
 if(n.event_type?.startsWith("room_")){closeModal();await roomDetails(n.record_id);return;}
 if(n.event_type?.startsWith("cardnews_")){closeModal();await cnDetails(n.record_id);return;}
 const r=records.find(x=>x.id===n.record_id);
 if(r){closeModal();await details(r);}else{closeModal();await loadData();const found=records.find(x=>x.id===n.record_id);if(found)await details(found);else toast("이 업무를 볼 권한이 없거나 삭제되었어요.");}
}
function notificationInbox(){
 const body=el("div",{class:"form"},btn("이 기기에서 앱 알림 설정",pushSettings,"btn small"));
 if(!notifications.length)body.append(el("p",{class:"empty"},"아직 알림이 없어요."));
 for(const n of notifications){
  const r=records.find(x=>x.id===n.record_id);
  body.append(el("button",{type:"button",class:"record "+(!n.read_at?"unread":""),onclick:()=>run(()=>openNotification(n))},
   el("strong",{},notificationLabels[n.event_type]||"업무 알림"),el("span",{},r?.title||(n.event_type?.startsWith("room_")?"예약 상세 보기":n.event_type?.startsWith("cardnews_")?"카드뉴스 상세 보기":"업무 보기")),el("small",{},fmt(n.created_at))));
 }
 dialog("알림",body);
}
async function pushSettings(){
 const supported="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
 if(!supported){dialog("앱 알림 설정",el("p",{},"iPhone은 Safari에서 홈 화면에 추가한 EFWork 앱을 열어 알림을 켜 주세요. 지원되는 브라우저에서도 사용할 수 있어요."));return;}
 const status=el("p",{class:"meta"},"이 기기에서 업무 태그, 검토, 카드뉴스 제작, 위원회실 예약 처리 알림을 받을 수 있어요.");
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
const canManageCalendar=()=>!!me?.can_manage_calendar||me?.job_title==="deputy_lead";
function el(tag, attrs={}, ...children){
 const n=document.createElement(tag);
 for(const [k,v] of Object.entries(attrs)){if(v===null||v===undefined||v===false)continue; if(k==="class")n.className=v; else if(k==="text")n.textContent=v; else if(k.startsWith("on")&&typeof v==="function")n.addEventListener(k.slice(2),v); else if(k==="style")Object.assign(n.style,v); else if(k in n && !k.startsWith("aria"))n[k]=v; else n.setAttribute(k,v===true?"":v);}
 for(const c of children.flat(Infinity)){if(c!==null&&c!==undefined&&c!==false)n.append(c instanceof Node?c:document.createTextNode(String(c)));}
 return n;
}
const btn=(label,fn,cls="btn")=>el("button",{type:"button",class:cls,onclick:fn},label);
const field=(label,input)=>input.classList?.contains("ef-rich-input")?el("div",{class:"field"},el("span",{},label),input):el("label",{class:"field"},label,input);
const input=(type,value="",attrs={})=>el("input",{type,value,...attrs});
const select=(opts,value,attrs={})=>{let s=el("select",attrs,...opts.map(([v,l])=>el("option",{value:v},l)));s.value=value??"";return s;};

const richToolbarHTML = "<div class=\"rich-toolbar\" role=\"group\" aria-label=\"본문 서식 메뉴\">\n    <label class=\"tool\">글꼴\n      <select data-format=\"font\" aria-label=\"글꼴\"><option value=\"\" selected>선택</option><option value=\"Pretendard\">프리텐다드</option><option value=\"EHWA\">이화체</option><option value=\"Paperlogy\">페이퍼로지</option><option value=\"SBAggro\">어그로체</option><option value=\"Freesentation\">프리젠테이션</option><option value=\"NanumSquare\">나눔스퀘어</option><option value=\"Nanum Myeongjo\">나눔명조</option><option value=\"Nanum Gothic\">나눔고딕</option><option value=\"NanumSquareRound\">나눔스퀘어라운드</option><option value=\"Noto Sans KR\">NotoSansKR</option><option value=\"Source Han Sans VF Variable\">본고딕</option></select>\n    </label>\n    <label class=\"tool\">글자 크기\n      <select data-format=\"size\" aria-label=\"글자 크기\"><option value=\"\" selected>선택</option><option value=\"12px\">12px</option><option value=\"14px\">14px</option><option value=\"16px\">16px</option><option value=\"18px\">18px</option><option value=\"20px\">20px</option><option value=\"24px\">24px</option><option value=\"28px\">28px</option><option value=\"32px\">32px</option><option value=\"36px\">36px</option><option value=\"40px\">40px</option></select>\n    </label>\n    <div class=\"tool\"><span>글자색</span><div class=\"color-tool\"><input type=\"color\" id=\"textColor\" data-format=\"text-color\" value=\"#10241a\" aria-label=\"글자색\"><button type=\"button\" data-apply-color=\"textColor\" aria-label=\"글자색 적용\">적용</button></div></div>\n    <div class=\"tool\"><span>글자 배경색</span><div class=\"color-tool\"><input type=\"color\" id=\"backgroundColor\" data-format=\"background-color\" value=\"#fff2ad\" aria-label=\"글자 배경색\"><button type=\"button\" data-apply-color=\"backgroundColor\" aria-label=\"글자 배경색 적용\">적용</button><button type=\"button\" data-clear-background aria-label=\"배경색 제거\" title=\"배경색 제거\">없음</button></div></div>\n    <div class=\"tool\"><span>강조</span><div class=\"tool-group\">\n      <button type=\"button\" class=\"format-mark\" data-command=\"bold\" aria-label=\"굵게\" title=\"굵게\" aria-pressed=\"false\"><strong>B</strong></button>\n      <button type=\"button\" class=\"format-mark\" data-command=\"italic\" aria-label=\"기울임\" title=\"기울임\" aria-pressed=\"false\"><em>I</em></button>\n      <button type=\"button\" class=\"format-mark\" data-command=\"underline\" aria-label=\"밑줄\" title=\"밑줄\" aria-pressed=\"false\"><u>U</u></button>\n      <button type=\"button\" class=\"format-mark\" data-command=\"strikeThrough\" aria-label=\"취소선\" title=\"취소선\" aria-pressed=\"false\"><s>S</s></button>\n    </div></div>\n    <label class=\"tool\">자간\n      <select data-format=\"spacing\" aria-label=\"자간\"><option value=\"\" selected>선택</option><option value=\"-1px\">좁게 -1px</option><option value=\"-0.5px\">-0.5px</option><option value=\"0px\">기본 0px</option><option value=\"0.5px\">0.5px</option><option value=\"1px\">1px</option><option value=\"2px\">2px</option><option value=\"3px\">3px</option><option value=\"4px\">4px</option></select>\n    </label>\n    <label class=\"tool\">행간\n      <select data-format=\"line\" aria-label=\"행간\"><option value=\"\" selected>선택</option><option value=\"1\">1.0</option><option value=\"1.25\">1.25</option><option value=\"1.5\">1.5</option><option value=\"1.65\">기본 1.65</option><option value=\"1.8\">1.8</option><option value=\"2\">2.0</option><option value=\"2.5\">2.5</option></select>\n    </label></div>";
let richId=0;
function richInput(value="",options={}){
 const {maxLength=10000,placeholder="내용을 입력해 주세요.",disabled=false}=options;
 const toolbar=document.createElement("div");toolbar.innerHTML=richToolbarHTML;
 const tools=toolbar.firstElementChild;
 const suffix=String(++richId);
 for(const control of tools.querySelectorAll("[id]"))control.id+=suffix;
 for(const control of tools.querySelectorAll("[data-apply-color]"))control.dataset.applyColor+=suffix;
 const editable=el("div",{class:"rich-editor rich-body",contentEditable:disabled?"false":"true",role:"textbox","aria-multiline":"true","aria-label":placeholder,"data-placeholder":placeholder});
 const wrapper=el("div",{class:"ef-rich-input"},tools,editable);
 const editor=EwhaRichText.editor(editable,tools);
 editor.setValue(value);
 if(disabled)for(const control of tools.querySelectorAll("button,input,select"))control.disabled=true;
 Object.defineProperty(wrapper,"value",{get(){const v=editor.getValue();if(v.length>maxLength)throw Error("서식을 포함해 "+maxLength.toLocaleString()+"자 이내로 입력해 주세요.");return v;},set(v){editor.setValue(v);}});
 return wrapper;
}
function richRender(value,cls="detailtext",fallback=""){
 const node=el("div",{class:cls+" rich-body"});
 EwhaRichText.render(node,cleanText(value)||fallback);return node;
}

const teamOptions=()=>teams.map(t=>[t.id,team(t.id)+(t.unit_type==="parent"?" 전체":"")]);
const myTeamOptions=()=>teamOptions().filter(([id])=>requestTeamMember(me?.team_id,id));
const teamFilterMatches=(id,filter)=>!filter||requestTeamMember(id,filter);
function toast(msg){const n=document.querySelector("#toast");n.textContent=msg;n.style.display="block";clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.style.display="none",3500);}
function errorText(e){const m=e?.message||String(e);if(e?.code==="23P01")return "해당 시간에는 위원회실 예약이 이미 있어요.";if(e?.code==="42501"||/row.level security|permission denied/i.test(m))return "이 작업을 할 권한이 없어요.";return m;}
async function run(fn){try{return await fn();}catch(e){toast(errorText(e));return null;}}
function closeModal(){if(modal.open)modal.close();modal.replaceChildren();modal.removeAttribute("data-watermarked");}
modal.addEventListener("close",()=>{if(!modal.open){modal.replaceChildren();modal.removeAttribute("data-watermarked");}});
function dialog(title,body,watermark=false){
 closeModal();
 if(watermark)modal.setAttribute("data-watermarked","true");
 const submit=body.matches?.("form")?body.querySelector('button[type="submit"]'):null;
 let saveTop=null;
 if(submit&&/저장|등록|게시|전달|신청하기|발급/.test(submit.textContent)){
  saveTop=btn("저장하기",()=>body.requestSubmit(submit),"btn primary dialog-save");
  saveTop.disabled=submit.disabled;submit.style.display="none";
  new MutationObserver(()=>{saveTop.disabled=submit.disabled;}).observe(submit,{attributes:true,attributeFilter:["disabled"]});
 }
 modal.append(el("div",{class:"dialoghead"},el("h2",{},title),el("div",{class:"dialog-actions"},saveTop,el("button",{type:"button",class:"dialog-close","aria-label":"창 닫기",onclick:closeModal},"×"))),body);
 modal.showModal();modal.scrollTop=0;
}

// Files are stored in a private bucket. Access follows the parent post.
const assetBucket="efwork-post-files";
const cleanText=v=>typeof v==="string"&&v.trim().toLowerCase()!=="null"?v.trim():"";
async function getAssets(kind,id){
 if(!id)return [];
 const {data,error}=await db.from("portal_post_assets").select("*").eq("parent_kind",kind).eq("parent_id",id).order("created_at");
 if(error)throw error;return data||[];
}
function assetEditor(kind,id,legacy=[]){
 const root=el("section",{class:"form asset-editor"}), links=el("div",{class:"link-rows"}), files=el("div",{class:"asset-files"}), existingFiles=el("div",{class:"asset-files"});
 const entries=[],queued=[],removed=new Set(),uploaded=new Map();let loaded=false;
 const addLink=(title="",url="",original=null)=>{
  const name=input("text",title,{maxLength:240,placeholder:"예: 회의 기획안"}),address=input("url",url,{maxLength:2000,placeholder:"https://"});
  const entry={name,address,original,row:null};entries.push(entry);
  entry.row=el("div",{class:"asset-link-row"},field("링크 제목",name),field("주소",address),btn("삭제",()=>{if(original)removed.add(original.id);entries.splice(entries.indexOf(entry),1);entry.row.remove();},"btn small"));
  links.append(entry.row);
 };
 const picker=input("file","",{multiple:true});
 const drawFiles=()=>files.replaceChildren(...queued.map(f=>el("div",{class:"row between"},el("span",{},f.name),btn("제거",()=>{queued.splice(queued.indexOf(f),1);drawFiles();},"btn small"))));
 picker.addEventListener("change",()=>{
  for(const f of picker.files){if(f.size<1||f.size>52428800){toast("파일은 각각 50MB까지 첨부할 수 있어요.");continue;}queued.push(f);}
  picker.value="";drawFiles();
 });
 root.append(el("strong",{},"관련 자료 · 파일 첨부"),links,btn("+ 제목 있는 링크 추가",()=>addLink(),"btn small"),field("사진·영상·문서 첨부 · 파일당 50MB",picker),existingFiles,files);
 const load=async()=>{
  if(loaded)return;const assets=id?await getAssets(kind,id):[];
  const named=assets.filter(a=>a.asset_type==="link");
  named.forEach(a=>addLink(a.title,a.address,a));
  for(const url of legacy.filter(Boolean))if(!named.some(a=>a.address===url))addLink("관련 자료",url);
  if(!entries.length)addLink();
  for(const a of assets.filter(a=>a.asset_type==="file")){
   const row=el("div",{class:"row between"},el("span",{},a.title),btn("첨부 제거",()=>{removed.add(a.id);row.remove();},"btn small"));existingFiles.append(row);
  }
  loaded=true;
 };
 // Load before saving, so editing a post retains its existing attachments.
 const ready=load().catch(e=>{root.append(el("p",{class:"error"},errorText(e)));throw e;});
 ready.catch(()=>{});
 async function save(parentId,{keepDraft=false}={}){
  await ready;
  const desired=entries.filter(e=>e.name.value.trim()||e.address.value.trim());
  for(const e of desired)if(!e.name.value.trim()||!/^https?:\/\/[^\s]+$/i.test(e.address.value.trim()))throw Error("링크 제목과 올바른 주소를 입력해 주세요.");
  for(const aid of removed){
   const old=(await getAssets(kind,parentId)).find(a=>a.id===aid);
   if(old?.asset_type==="file"){const {error}=await db.storage.from(assetBucket).remove([old.address]);if(error)throw error;}
   const {error}=await db.from("portal_post_assets").delete().eq("id",aid);if(error)throw error;
   removed.delete(aid);
  }
  for(const e of desired){
   const title=e.name.value.trim(),address=e.address.value.trim();
   if(e.original?.parent_id===parentId&&e.original.title===title&&e.original.address===address)continue;
   if(e.original?.parent_id===parentId){const {error}=await db.from("portal_post_assets").delete().eq("id",e.original.id);if(error)throw error;e.original=null;}
   const {data,error}=await db.from("portal_post_assets").insert({parent_kind:kind,parent_id:parentId,asset_type:"link",title,address}).select().single();
   if(error)throw error;e.original=data;
  }
  const sent=uploaded.get(parentId)||new Set();uploaded.set(parentId,sent);
  for(const f of [...queued]){
   if(sent.has(f))continue;
   const address=kind+"/"+parentId+"/"+crypto.randomUUID();
   const {error:uploadError}=await db.storage.from(assetBucket).upload(address,f,{contentType:f.type||"application/octet-stream"});
   if(uploadError)throw uploadError;
   const {error}=await db.from("portal_post_assets").insert({parent_kind:kind,parent_id:parentId,asset_type:"file",title:f.name.slice(0,240),address,mime:f.type||"application/octet-stream",size_bytes:f.size});
   if(error){await db.storage.from(assetBucket).remove([address]);throw error;}
   sent.add(f);if(!keepDraft)queued.splice(queued.indexOf(f),1);
  }
  drawFiles();
 }
 return {node:root,save,ready,urls:()=>entries.map(e=>e.address.value.trim()).filter(Boolean)};
}
function assetPanel(kind,id,canEdit=false,legacy=[]){
 const root=el("section",{class:"form post-assets"});
 const load=async()=>{
  const assets=await getAssets(kind,id);if(!root.isConnected)return;
  const named=assets.filter(a=>a.asset_type==="link");
  root.replaceChildren();
  if(assets.length||legacy.length)root.append(el("strong",{},"관련 자료·첨부"));
  for(const a of assets){
   if(a.asset_type==="link"){const link=safeLink(a.title+" ↗",a.address);if(link)root.append(link);continue;}
   const open=btn("📎 "+a.title,()=>run(async()=>{
    const {data,error}=await db.storage.from(assetBucket).createSignedUrl(a.address,120);
    if(error)throw error;
    const preview=el("div",{class:"form"},el("strong",{},a.title));
    if(a.mime?.startsWith("image/"))preview.append(el("img",{src:data.signedUrl,alt:a.title,class:"asset-preview"}));
    else if(a.mime?.startsWith("video/"))preview.append(el("video",{src:data.signedUrl,controls:true,class:"asset-preview"}));
    preview.append(safeLink("파일 열기·다운로드 ↗",data.signedUrl));dialog("첨부 파일",preview,kind==="notice");
   }),"btn small");root.append(open);
  }
  for(const url of legacy.filter(x=>!named.some(a=>a.address===x))){const link=safeLink("관련 자료 ↗",url);if(link)root.append(link);}
  if(canEdit)root.append(btn("자료·첨부 관리",()=>run(async()=>{
   const editor=assetEditor(kind,id,legacy);await editor.ready;
   const err=el("p",{class:"error"}),save=el("button",{type:"submit",class:"btn primary"},"저장");
   dialog("관련 자료·첨부 관리",el("form",{class:"form",onsubmit:async e=>{e.preventDefault();save.disabled=true;try{await editor.save(id);closeModal();render();toast("자료를 저장했어요.");}catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}}},editor.node,err,save));
  }),"btn small"));
 };
 run(load);return root;
}
async function all(table,order){
 let rows=[];
 for(let start=0;;start+=1000){let q=db.from(table).select("*").range(start,start+999);if(order)q=q.order(order,{ascending:true});let {data,error}=await q;if(error)throw error;rows.push(...data);if(data.length<1000)break;}
 return rows;
}
async function loadData(){
 const [t,m,r]=await Promise.all([all("portal_teams","sort_order"),all("portal_members","name"),all("portal_records","created_at")]);
 teams=t;members=m;records=r;
 try{const {data,error}=await db.from("portal_profile_photos").select("member_id,avatar_data");
  if(!error)profilePhotos=new Map((data||[]).map(x=>[x.member_id,x.avatar_data]));
 }catch{}
}
// Account-specific screen identification. No screenshot capture or device monitoring.
let efWatermarkMember=null,efWatermarkCode=null;
const efWatermarkCss=`
#efwork-watermark,html.efwork-watermarked #modal[open]::after,#modal[open][data-watermarked="true"]::after{position:fixed;inset:0;z-index:2147483646;pointer-events:none!important;user-select:none;-webkit-user-select:none;background-image:var(--efwork-watermark-pattern);background-repeat:repeat;background-size:246px 142px;}
html.efwork-watermarked #modal[open]::after,#modal[open][data-watermarked="true"]::after{content:"";}
`;
function clearAccountWatermark(){
 efWatermarkMember=null;efWatermarkCode=null;
 document.getElementById("efwork-watermark")?.remove();
 document.documentElement.classList.remove("efwork-watermarked");
 document.documentElement.style.removeProperty("--efwork-watermark-pattern");
}
// Only the four requested destinations carry the account-identification overlay.
function accountWatermarkPage(p=page){return ["calendar","notices","polls"].includes(p)||(p==="organization"&&orgTab==="emergency");}
function syncAccountWatermark(){
 const enabled=!!me&&!!efWatermarkCode&&accountWatermarkPage();
 const overlay=document.getElementById("efwork-watermark");
 document.documentElement.classList.toggle("efwork-watermarked",enabled);
 if(enabled&&!overlay)document.body.append(el("div",{id:"efwork-watermark","aria-hidden":"true"}));
 else if(!enabled&&overlay)overlay.remove();
}
function watermarkPattern(code){
 const canvas=document.createElement("canvas"),scale=Math.max(2,Math.min(3,window.devicePixelRatio||1));
 canvas.width=246*scale;canvas.height=142*scale;
 const c=canvas.getContext("2d");if(!c)throw Error("식별 표시를 준비할 수 없어요.");
 c.scale(scale,scale);c.translate(123,71);c.rotate(-Math.PI/10);
 c.font="600 12px monospace";c.textAlign="center";c.textBaseline="middle";
 c.lineWidth=0.7;c.strokeStyle="rgba(255,255,255,.24)";c.strokeText(code,0,0);
 c.fillStyle="rgba(25,49,41,.18)";c.fillText(code,0,0);
 return canvas.toDataURL("image/png");
}
async function applyAccountWatermark(memberId){
 if(efWatermarkMember===memberId&&efWatermarkCode)return;
 clearAccountWatermark();
 const {data,error}=await db.rpc("portal_watermark_self");if(error)throw error;
 if(typeof data!=="string"||!/^EF-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(data))throw Error("식별코드를 발급하지 못했어요.");
 const uri=watermarkPattern(data);
 if(!document.getElementById("efwork-watermark-style"))document.head.append(el("style",{id:"efwork-watermark-style"},efWatermarkCss));
 document.documentElement.style.setProperty("--efwork-watermark-pattern",'url("'+uri+'")');
 efWatermarkMember=memberId;efWatermarkCode=data;
}
function watermarkLookupDialog(){
 if(me?.job_title!=="chair")return;
 const code=input("text","",{required:true,maxLength:64,autocomplete:"off",autocapitalize:"characters",spellcheck:false,placeholder:"EF-XXXX-XXXX-XXXX"});
 const result=el("div",{class:"form",role:"status","aria-live":"polite"}),err=el("p",{class:"error",role:"alert"});
 const submit=el("button",{type:"submit",class:"btn primary"},"조회하기");
 dialog("워터마크 코드 조회",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";result.replaceChildren();submit.disabled=true;
  try{const {data,error}=await db.rpc("portal_watermark_lookup",{p_code:code.value.trim()});if(error)throw error;
   if(!data){result.append(el("p",{class:"meta"},"일치하는 식별코드가 없어요."));return;}
   result.append(el("div",{class:"internal-visibility"},el("strong",{},data.name),el("p",{},"아이디 · "+data.username),el("p",{class:"meta"},team(data.team_id)),el("p",{class:"meta"},data.code)));
  }catch(ex){err.textContent=errorText(ex);}finally{submit.disabled=false;}
 }},el("p",{class:"meta"},"캡처에서 식별코드를 읽어 입력하세요. 대소문자와 하이픈은 생략해도 돼요. 코드에 연결된 계정만 확인할 수 있으며 실제 캡처한 사람을 단정할 수는 없어요."),field("식별코드",code),err,submit,result,btn("닫기",closeModal)));
}

async function session(){
 const {data:{session:s},error}=await db.auth.getSession();if(error)throw error;
 if(!s){me=null;login();return;}
 const {data,error:e}=await db.from("portal_members").select("*").eq("id",s.user.id).maybeSingle();
 if(e)throw e;
 if(!data?.active){await db.auth.signOut({scope:"local"});me=null;login("활성 위원 계정이 아니에요. 관리자에게 문의해 주세요.");return;}
 me=data;
 try{await applyAccountWatermark(me.id);}catch(e){me=null;closeModal();login("개인 식별 표시를 준비하지 못했어요. 다시 로그인해 주세요.");return;}
 await loadData();
 try{await loadNotifications();watchNotifications();}catch{}
 if("serviceWorker" in navigator&&"PushManager" in window){
  (async()=>{try{const reg=await navigator.serviceWorker.getRegistration();
   if(await reg?.pushManager.getSubscription())await db.functions.invoke("portal-push",{body:{mode:"retry"}});
  }catch{}})();
 }
 render();
 if(!pendingRecordHandled){
  pendingRecordHandled=true;const id=new URLSearchParams(location.search).get("record");
  if(id){const r=records.find(x=>x.id===id);if(r)run(()=>details(r));else if(notifications.some(n=>n.record_id===id&&n.event_type?.startsWith("room_")))run(()=>roomDetails(id));}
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
 clearAccountWatermark();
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
  el("div",{class:"eyebrow"},"EWHA FESTA WORKSPACE"),el("h1",{},"EFWork"),el("p",{},"축제준비위원회의 일정과 업무를 한곳에서"),el("div",{class:"login-art"},art("hero"))),el("section",{class:"loginbox"},el("div",{class:"brandmark"},el("img",{src:"icon-192.png",alt:"EFWork 로고"})),el("h1",{},"축제준비위원회 업무공간"),el("p",{class:"muted"},"이화 축제준비위원회 위원 전용입니다."),el("p",{class:"meta"},"캘린더·공지사항·투표함·비상연락망에는 계정별 식별 표시가 적용됩니다."),form,btn("EFWork 앱 설치",installApp,"btn install"),el("p",{class:"meta",style:{marginTop:"16px"}},"계정이 필요하거나 비밀번호를 잊었다면 위원회 관리자에게 문의해 주세요.")))));
}
async function signout(){await run(async()=>{
 if("serviceWorker" in navigator&&"PushManager" in window){
  try{const reg=await navigator.serviceWorker.getRegistration(),sub=await reg?.pushManager.getSubscription();
   if(sub){await db.from("portal_push_subscriptions").delete().eq("endpoint",sub.endpoint).eq("member_id",me.id);await sub.unsubscribe();}
  }catch{}
 }
 let {error}=await db.auth.signOut({scope:"local"});if(error)throw error;if(notificationChannel){await db.removeChannel(notificationChannel);notificationChannel=null;}
 notifications=[];pendingRecordHandled=false;roomDay=null;roomOverview=null;roomBoardTab="pending";roomBoardPage=1;cnProjects=[];cnAudience="all";cnStage="all";cnQuery="";cnPage=1;cnGeneralPage=1;noticeRows=[];attRows=[];attSummaryRows=[];attSummaryQuery="";attSummaryTeam="";leadAssigneeFilter="";noticeTab="all";attTab="team";noticePageNo=1;attPageNo=1;committeePollTab="open";committeePollPageNo=1;taskMode="team";me=null;records=[];members=[];teams=[];page="home";closeModal();login();});}
// Pull-to-refresh: only at the top of a signed-in screen, never inside dialogs.
let refreshInFlight=null;
function refresh(){
 if(refreshInFlight)return refreshInFlight;
 refreshInFlight=run(async()=>{await session();if(me)toast("최신 내용을 불러왔어요.");}).finally(()=>{refreshInFlight=null;});
 return refreshInFlight;
}
function installPullToRefresh(){
 const threshold=76;
 let gesture=null,busy=false,indicator=null,indicatorText=null;
 const atTop=()=>Math.max(window.scrollY||0,document.scrollingElement?.scrollTop||0)<=1;
 function allowed(e){
  if(!me||modal.open||busy||refreshInFlight||e.touches.length!==1||!atTop())return false;
  let node=e.target instanceof Element?e.target:null;
  if(node?.closest("input,textarea,select,[contenteditable=true],#modal,video,audio"))return false;
  // Do not hijack scroll gestures in nested lists, maps, or rich text editors.
  for(let p=node;p&&p!==document.body&&p!==document.documentElement;p=p.parentElement){
   const style=getComputedStyle(p);
   if((/auto|scroll/.test(style.overflowY)&&p.scrollHeight>p.clientHeight+2)||
      (/auto|scroll/.test(style.overflowX)&&p.scrollWidth>p.clientWidth+2))return false;
  }
  return true;
 }
 function show(text,loading=false){
  if(!indicator){
   indicatorText=el("span",{},"");
   indicator=el("div",{class:"efwork-pull-indicator",role:"status","aria-live":"polite"},icon("refresh"),indicatorText);
   document.body.append(indicator);
  }
  indicator.hidden=false;indicator.classList.toggle("is-refreshing",loading);
  if(indicatorText.textContent!==text)indicatorText.textContent=text;
 }
 function hide(){if(indicator){indicator.hidden=true;indicator.classList.remove("is-refreshing");}}
 function cancel(){gesture=null;if(!busy)hide();}
 document.addEventListener("touchstart",e=>{
  if(!allowed(e)){cancel();return;}
  const t=e.touches[0];gesture={x:t.clientX,y:t.clientY,distance:0,claimed:false};
 },{passive:true});
 document.addEventListener("touchmove",e=>{
  if(!gesture)return;
  if(e.touches.length!==1||!me||modal.open||!atTop()){cancel();return;}
  const t=e.touches[0],dy=t.clientY-gesture.y,dx=Math.abs(t.clientX-gesture.x);
  if(!gesture.claimed){
   if(dy< -5||(dx>12&&dx>Math.max(0,dy))){cancel();return;}
   if(dy<12||dy<dx*1.3)return;
   if(!e.cancelable){cancel();return;}
   gesture.claimed=true;
  }
  if(e.cancelable)e.preventDefault();
  gesture.distance=Math.max(0,dy);
  show(gesture.distance>=threshold?"놓아서 새로고침":"당겨서 새로고침");
 },{passive:false});
 document.addEventListener("touchend",e=>{
  if(!gesture)return;
  const claimed=gesture.claimed,trigger=claimed&&gesture.distance>=threshold&&!busy&&me&&!modal.open&&atTop();
  gesture=null;
  if(claimed&&e.cancelable)e.preventDefault();
  if(!trigger){hide();return;}
  busy=true;show("새로고침 중…",true);
  Promise.resolve(refresh()).finally(()=>{busy=false;hide();});
 },{passive:false});
 document.addEventListener("touchcancel",cancel,{passive:true});
}
function go(p){
 page=p;filterTeam="";filterStatus="";
 if(p==="calendar"){if(!canViewScope(calendarScope))calendarScope="all";history.replaceState(null,"", "#calendar/"+calendarScope);}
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
 space:"M4 5h16v14H4z M8 9h8 M8 13h8 M8 17h5",
 request:"M3 8h15l-3-3 M21 16H6l3 3 M18 8l-3 3 M6 16l3-3",
 meeting:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 3",
 room:"M4 21V4h16v17 M2 21h20 M9 21V8h6v13 M12 14h1",
 accounts:"M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-2a7 7 0 0 1 14 0v2 M17 5a4 4 0 0 1 0 8 M18 15a6 6 0 0 1 4 6",
 bell:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M9 20a3 3 0 0 0 6 0",
 notices:"M4 5h16v12H9l-5 4z M8 9h8 M8 13h6",
 attendance:"M6 3h12v18H6z M9 12l2 2 4-5",
 suggestions:"M4 4h16v13H9l-5 4z M8 8h8 M8 12h6",
 festival:"M12 2l2.7 6.3L21 11l-6.3 2.7L12 20l-2.7-6.3L3 11l6.3-2.7z",
 polls:"M4 20V5h16v15H4z M8 16v-3 M12 16V8 M16 16v-5",
 organization:"M12 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M4 21a8 8 0 0 1 16 0 M2 5h4 M18 5h4 M12 2v3",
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
 use.setAttribute("href","./artwork.svg?v=17#"+id);svg.append(use);return svg;
}
const visibleNav=()=>nav.filter(([id])=>id!=="accounts"||isAdmin()||me?.job_title==="chair");
function navButton(id,label,cls=""){
 return el("button",{type:"button",class:cls+(page===id?" active":""),"aria-current":page===id?"page":null,onclick:()=>go(id)},icon(id),el("span",{},label));
}
function moreMenu(){
 const groups=[
  ["대시보드",["home"],"home"],
  ["소식·축제",["notices","festival","polls"],"news"],
  ["일정·업무",["calendar","task","space"],"work"],
  ["협업·회의",["request","meeting","room"],"collab"],
  ["출석",["attendance"],"attendance"],
  ["건의함",["suggestions"],"suggestions"],
  ["위원회 관리",["organization","accounts"],"manage"]
 ];
 const available=new Map(visibleNav().map(([id,,label])=>[id,label]));
 const menu=el("nav",{class:"grouped-more-menu","aria-label":"업무 메뉴 그룹"});
 for(const [title,ids,color] of groups){
  const entries=ids.filter(id=>available.has(id));
  if(!entries.length)continue;
  menu.append(el("section",{class:"more-group more-group-"+color},
   el("h3",{},title),
   el("div",{class:"more-group-items"},...entries.map(id=>el("button",{
    type:"button",class:"more-group-item"+(page===id?" active":""),"aria-current":page===id?"page":null,
    onclick:()=>{closeModal();go(id);}
   },icon(id),el("span",{},available.get(id)))))));
 }
 dialog("업무 메뉴",menu);
}
function render(){
 if(!me)return;
 syncAccountWatermark();
 const brand=el("button",{type:"button",class:"brand",onclick:()=>go("home")},el("span",{class:"brandmark"},el("img",{src:"icon-192.png",alt:""})),el("span",{},"EFWork"));
 const profile=el("details",{class:"profile-menu"},el("summary",{},profileAvatar(me),el("span",{class:"profile-name"},me.name)),
  el("div",{class:"profile-pop"},el("strong",{},me.name),el("small",{},team(me.team_id)+" · "+jobLabel(me.job_title)),btn("프로필 사진 수정",profilePhotoForm,"btn small"),btn("내 상태메시지 수정",()=>run(openMyStatus),"btn small"),btn("내 글·댓글 모아보기",()=>run(myActivityDialog),"btn small"),btn("앱 설치",installApp,"btn small"),btn("앱 알림 설정",pushSettings,"btn small"),btn("비밀번호 변경",changePassword,"btn small"),me.job_title==="chair"?btn("워터마크 코드 조회",watermarkLookupDialog,"btn small"):null,btn("로그아웃",signout,"btn small")));
 const topbar=el("header",{class:"topbar"},brand,el("nav",{class:"desktop-nav","aria-label":"업무 메뉴"},...visibleNav().map(([id,,label])=>navButton(id,label,"nav-link"))),
  el("button",{type:"button",class:"notification-bell","aria-label":"알림 보기",onclick:notificationInbox},icon("bell"),el("span",{id:"notification-count",class:"notification-count",hidden:!notifications.some(n=>!n.read_at)},notifications.filter(n=>!n.read_at).length||"")),profile);
 const primary=[["home","홈"],["calendar","캘린더"],["task","업무"],["meeting","회의"]];
 const mobile=el("nav",{class:"mobile-nav","aria-label":"모바일 업무 메뉴"},...primary.map(([id,label])=>navButton(id,label,"mobile-link")),
  el("button",{type:"button",class:"mobile-link "+(["space","request","room","attendance","suggestions","notices","festival","polls","organization","accounts"].includes(page)?"active":""),onclick:moreMenu},icon("more"),el("span",{},"더보기")));
 const main=el("main",{class:"main"});
 app.replaceChildren(el("div",{class:"shell"},topbar,main,mobile));
 if(page==="home")home(main);else if(page==="calendar")calendar(main);else if(page==="meeting")meetings(main);else if(page==="room")roomPage(main);else if(page==="request")collaborationPage(main);else if(page==="task")taskPage(main);else if(page==="activity")myActivityPage(main);else if(page==="space")run(()=>teamSpacePage(main));else if(page==="attendance")attendancePage(main);else if(page==="suggestions")suggestionsPage(main);else if(page==="notices")noticePage(main);else if(page==="festival")festivalInfoPage(main);else if(page==="polls")committeePollPage(main);else if(page==="organization")organizationPage(main);else if(page==="accounts"&&(isAdmin()||me?.job_title==="chair"))accounts(main);else if(kinds[page])listPage(main,page);else{page="home";home(main);}
}
function header(main,title,desc,extra=[]){main.append(el("div",{class:"top"},el("div",{},el("div",{class:"eyebrow"},"EFWORK / WORKSPACE"),el("h1",{},title),el("p",{},desc)),el("div",{class:"actions"},btn("↻ 새로고침",refresh),...extra)));}
function card(r){
 return el("button",{type:"button",class:"record",onclick:()=>run(()=>details(r))},
 el("div",{class:"row between"},el("span",{class:"pill "+r.kind},r.is_cardnews?"카드뉴스":isLeadershipTask(r)?"팀장단 업무":kinds[r.kind]),el("span",{class:"pill "+r.status},timedKind(r.kind)?calendarStatus(r.status):statuses[r.status])),
 el("h3",{},r.title),
 el("div",{class:"meta"},r.kind==="request"?"요청 · "+team(r.team_id)+" / "+member(r.created_by):isLeadershipTask(r)?"담당 · "+member(r.assignee_id):team(r.team_id)+(r.assignee_id?" · "+member(r.assignee_id):"")),
 r.kind==="request"?el("div",{class:"meta"},"받는 팀 · "+team(r.target_team_id)+(r.assignee_id?" · 담당 "+member(r.assignee_id):"")):null,
 el("div",{class:"meta"},r.start_at?fmt(r.start_at)+(r.end_at?" ~ "+fmt(r.end_at):""):r.due_on?"마감 "+r.due_on:""));
}
const canSetDday=()=>me?.job_title==="chair";
const canSetTeamStatus=id=>me?.team_id===id&&["chair","vice","team_lead","deputy_lead","part_lead"].includes(me?.job_title);
async function loadDashboardInfo(node){
 const {data,error}=await db.from("portal_dashboard_dday").select("*").order("target_date").order("id");
 if(!node.isConnected)return;
 if(error){node.replaceChildren(el("p",{class:"error"},"D-day 설정을 불러오지 못했어요."));return;}
 const rows=data||[];
 const countdown=row=>{
  const days=Math.round((Date.parse(row.target_date+"T00:00:00Z")-Date.parse(today()+"T00:00:00Z"))/86400000);
  return days===0?"D-DAY":days>0?"D-"+days:"D+"+(-days);
 };
 const banners=rows.map(row=>el("section",{class:"dday-banner"},
  el("div",{class:"dday-label"},el("h2",{},row.title),el("p",{class:"meta"},row.target_date)),
  el("strong",{class:"dday-number"},countdown(row)),
  canSetDday()?el("div",{class:"actions"},btn("수정",()=>ddayForm(row),"btn small"),btn("삭제",()=>run(()=>deleteDday(row)),"btn small danger")):null));
 if(!rows.length)banners.push(el("section",{class:"dday-banner"},el("div",{},el("h2",{},"축제 D-day"),el("p",{class:"meta"},"아직 목표일이 설정되지 않았어요.")),el("strong",{class:"dday-number"},"D-?")));
 node.replaceChildren(...banners,...(canSetDday()?[btn("+ D-day 추가",()=>ddayForm(null,!rows.length),"btn small")]:[]));
}
function ddayForm(row=null,primary=false){
 if(!canSetDday())return;
 const title=input("text",row?.title||"",{required:true,maxLength:80,placeholder:"예: 대동제"}),date=input("date",row?.target_date||today(),{required:true}),err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn primary"},"저장");
 dialog(row?"D-day 수정":"D-day 추가",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;
  try{
   const payload={title:title.value.trim(),target_date:date.value,updated_at:new Date().toISOString()};
   const q=row?db.from("portal_dashboard_dday").update(payload).eq("id",row.id):db.from("portal_dashboard_dday").insert(primary?{...payload,id:"main"}:payload);
   const {error}=await q;if(error)throw error;closeModal();render();toast("D-day를 저장했어요.");
  }catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}
 }},field("축제 이름",title),field("목표일",date),err,save));
}
async function deleteDday(row){
 if(!canSetDday()||!window.confirm('"'+row.title+'" D-day를 삭제할까요?'))return;
 const {error}=await db.from("portal_dashboard_dday").delete().eq("id",row.id);
 if(error)throw error;render();toast("D-day를 삭제했어요.");
}
async function loadTeamStatuses(node){
 const {data,error}=await db.from("portal_dashboard_team_status").select("*");
 if(!node.isConnected)return;
 const heading=el("div",{class:"row between sectionhead"},el("h2",{},"팀 상태메시지"));
 if(error){node.replaceChildren(heading,el("p",{class:"error"},"팀 상태를 불러오지 못했어요."));return;}
 const units=teams.filter(t=>["chair","vice"].includes(t.id)||["team","parent","part"].includes(t.unit_type||"team"));
 node.replaceChildren(heading,el("div",{class:"team-status-grid"},...units.map(t=>{
  const status=(data||[]).find(r=>r.team_id===t.id);
  const message=status?.message?.trim()||"상태메시지 없음";
  return el("article",{class:"team-status-card"},
   el("div",{class:"team-status-line"},el("strong",{},team(t.id)),
    el("span",{class:"team-status-text",title:message},message)),
   canSetTeamStatus(t.id)?btn("메시지 수정",()=>teamStatusForm(t,status),"btn small"):null);
 })));
}
function teamStatusForm(t,row){
 if(!canSetTeamStatus(t.id))return;
 const message=el("textarea",{value:row?.message||"",maxLength:160,rows:3,placeholder:"예: 스태프 배치 중이에요"}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"저장");
 dialog(team(t.id)+" 상태메시지",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;
  try{const {error}=await db.from("portal_dashboard_team_status").upsert({team_id:t.id,message:message.value.trim(),updated_at:new Date().toISOString()});if(error)throw error;closeModal();render();toast("팀 상태메시지를 저장했어요.");}
  catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}
 }},field("상태메시지 · 최대 160자",message),err,save));
}
const activityPreviewSize=3,activityPageSize=10;
let activityTab="posts",activityPageNo=1;
async function myActivityPosts(){
 const notices=await internalRpc("portal_notice_list");
 return [...records.filter(r=>r.created_by===me.id).map(r=>({date:r.created_at,record:r})),
  ...(notices||[]).filter(n=>n.author_id===me.id).map(n=>({date:n.created_at,notice:n}))]
  .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}
async function myCommentPage(offset,limit){
 const {data,error}=await db.from("portal_comments").select("id,record_id,parent_id,body,created_at")
  .eq("author_id",me.id).order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+limit-1);
 if(error)throw error;return data||[];
}
function activityPostItem(item){
 const r=item.record,n=item.notice;
 return r?btn(r.title+" · "+(kinds[r.kind]||"글"),()=>run(()=>details(r)),"record"):
  btn(n.title+" · 공지",()=>noticeDetails(n),"record");
}
function activityCommentItem(c){
 const r=records.find(x=>x.id===c.record_id);
 return el("article",{class:"comment activity-comment"},el("small",{class:"meta"},(c.parent_id?"답글":"댓글")+" · "+fmt(c.created_at)),
  richRender(c.body),r?btn(r.title+" 보기",()=>run(()=>details(r)),"btn small"):null);
}
async function myActivityDialog(){
 const body=el("div",{class:"form"},el("p",{class:"meta"},"내 글과 댓글을 불러오는 중이에요."));dialog("내 글·댓글",body);
 try{
  const [posts,comments]=await Promise.all([myActivityPosts(),myCommentPage(0,activityPreviewSize)]);
  if(!body.isConnected)return;
  const more=tab=>{closeModal();activityTab=tab;activityPageNo=1;go("activity");};
  body.replaceChildren(el("h3",{},"최근 내가 쓴 글"),...(posts.length?posts.slice(0,activityPreviewSize).map(activityPostItem):[el("p",{class:"meta"},"작성한 글이 없어요.")]),
   btn("글 전체 보기 ›",()=>more("posts"),"btn small"),el("h3",{},"최근 내가 쓴 댓글·답글"),
   ...(comments.length?comments.map(activityCommentItem):[el("p",{class:"meta"},"작성한 댓글이 없어요.")]),btn("댓글 전체 보기 ›",()=>more("comments"),"btn small"));
 }catch(e){if(body.isConnected)body.replaceChildren(el("p",{class:"error"},errorText(e)));}
}
function myActivityPage(main){
 header(main,"내 글·댓글","작성한 글과 댓글을 최근 순으로 확인하세요.",[btn("‹ 대시보드",()=>go("home"),"btn small")]);
 const panel=el("section",{class:"panel form"});main.append(panel);
 const draw=async()=>{
  const tab=activityTab,number=activityPageNo;
  panel.replaceChildren(internalTabs([["posts","내가 쓴 글"],["comments","댓글·답글"]],tab,id=>{activityTab=id;activityPageNo=1;render();}),
   el("p",{class:"meta"},"불러오는 중이에요."));
  try{
   let rows,hasNext;
   if(tab==="posts"){
    const all=await myActivityPosts(),start=(number-1)*activityPageSize;
    rows=all.slice(start,start+activityPageSize);hasNext=all.length>start+activityPageSize;
   }else{
    const fetched=await myCommentPage((number-1)*activityPageSize,activityPageSize+1);
    rows=fetched.slice(0,activityPageSize);hasNext=fetched.length>activityPageSize;
   }
   if(!panel.isConnected)return;
   const pager=el("div",{class:"cn-pagination"},el("button",{type:"button",class:"btn small",disabled:number===1,onclick:()=>{activityPageNo--;render();}},"‹ 이전"),
    el("span",{class:"meta"},number+"페이지"),el("button",{type:"button",class:"btn small",disabled:!hasNext,onclick:()=>{activityPageNo++;render();}},"다음 ›"));
   panel.replaceChildren(internalTabs([["posts","내가 쓴 글"],["comments","댓글·답글"]],tab,id=>{activityTab=id;activityPageNo=1;render();}),
    ...(rows.length?rows.map(tab==="posts"?activityPostItem:activityCommentItem):[el("p",{class:"meta"},"작성한 내용이 없어요.")]),pager);
  }catch(e){if(panel.isConnected)panel.append(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>run(draw),"btn small"));}
 };
 run(draw);
}
function cards(list){return list.length?el("div",{class:"grid"},...list.map(card)):el("div",{class:"empty"},"아직 등록된 항목이 없어요.");}
function active(r){return !["done","cancelled"].includes(r.status);}
function home(main){
 main.append(committeePollBanner());
 const date=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",weekday:"long"}).format(new Date());
 main.append(el("section",{class:"welcome"},el("div",{class:"welcome-copy"},el("div",{class:"eyebrow"},"EFWORK · "+date),el("h1",{},me.name+" 위원님, 안녕하세요"),el("p",{},"오늘의 일정과 우리 팀의 업무를 확인하세요."),el("div",{class:"actions"},btn("공지사항",()=>go("notices"),"btn primary"),btn("↻ 새로고침",refresh,"btn soft"))),el("div",{class:"welcome-art"},art("hero"))));
 const dashboardInfo=el("div",{class:"dashboard-info"},el("p",{class:"meta"},"D-day를 불러오는 중이에요."));
 main.append(roomPresencePanel(true),dashboardInfo);run(()=>loadDashboardInfo(dashboardInfo));
 const stats=[["캘린더","calendar","전체 일정과 팀별 캘린더","calendar"],["팀별 업무","task","담당 업무와 진행 상황","task"],["팀공간","space","개인 체크리스트와 팀 담벼락","space"],["협업 요청","request","제작 요청과 협업 진행","request"],["회의 일정","meeting","참석 여부와 주간회의일정","meeting"],["위원회실 예약","room","신청·승인 및 시간별 사용 현황","room"],["출석","attendance","전체·팀 회의 4자리 출석 인증","attendance"],["조직도·비상연락망","organization","위원회 구성과 비상 연락처","organization"]];
 if(isAdmin())stats.push(["위원 관리","accounts","위원 계정과 권한 관리","accounts"]);
 main.append(el("section",{class:"section dashboard-shortcuts"},el("div",{class:"row between sectionhead"},el("h2",{},"업무 바로가기")),el("div",{class:"shortcut-grid"},...stats.map(([label,id,desc,target])=>
  el("button",{type:"button",class:"shortcut shortcut-"+id,onclick:()=>go(target)},el("span",{class:"shortcut-icon"},icon(id)),el("span",{class:"shortcut-copy"},el("strong",{},label),el("small",{},desc)),el("span",{class:"shortcut-art"},art(id)))))));
 const upcoming=records.filter(r=>r.start_at&&(r.kind!=="meeting"||showMeeting(r))&&r.kind!=="room"&&r.status!=="cancelled"&&new Date(r.end_at)>new Date()).sort((a,b)=>a.start_at.localeCompare(b.start_at)).slice(0,6);
 const mine=records.filter(r=>["task","request"].includes(r.kind)&&active(r)&&(requestTeamMember(me.team_id,r.team_id)||requestTeamMember(me.team_id,r.target_team_id)||r.assignee_id===me.id)).slice(-6).reverse();
 main.append(el("div",{class:"grid split"},el("section",{class:"panel"},el("div",{class:"row between sectionhead"},el("h2",{},"다가오는 일정"),btn("캘린더",()=>go("calendar"),"btn small")),cards(upcoming)),el("section",{class:"panel"},el("div",{class:"row between sectionhead"},el("h2",{},"우리 팀 진행 항목")),cards(mine))));

 const teamStatus=el("section",{class:"section team-status-section"},el("h2",{},"팀 상태메시지"));main.append(teamStatus);run(()=>loadTeamStatuses(teamStatus));
 const links=[
  ["축제홈","https://ewhafesta.github.io/ewha_festa/","공식 축준위 홈페이지"],
  ["관리자홈","https://ewhafesta.github.io/ewha_festa/admin.html","공식 홈 관리"],
  ["인스타그램","https://www.instagram.com/ewha_festa/","소식과 현장 사진"],
  ["유튜브","https://www.youtube.com/@ewhafesta","영상과 기록"],
  ["이화이언","https://ewhaian.com/","이화인 커뮤니티"],
  ["에브리타임","https://everytime.kr/","학교 커뮤니티"],
  ["링크트리","https://linktr.ee/2026ewhafesta","신청 폼 등록"],
  ["이화포탈","https://portal.ewha.ac.kr/login.do","자유게시판"],
  ["구글 드라이브","https://drive.google.com/","공유 자료와 문서"],
  ["구글 메일","https://mail.google.com/","위원회 메일함"],
 ];
 main.append(el("footer",{class:"external-links"},el("div",{class:"sectionhead"},el("div",{class:"eyebrow"},"EFWORK SHORTCUTS"),el("h2",{},"외부 바로가기"),el("p",{},"업무에 필요한 사이트를 빠르게 열어요.")),el("nav",{class:"external-link-grid","aria-label":"외부 사이트 바로가기"},...links.map(([label,url,desc])=>el("a",{href:url,target:"_blank",rel:"noopener noreferrer",class:"external-link"},el("strong",{},label),el("span",{},desc),el("span",{class:"external-arrow","aria-hidden":"true"},"↗"))))));
}
const cnStages=[["brief","기획안 전달"],["production","제작"],["feedback","피드백"],["revision","수정"],["complete","제작 완료"],["uploaded","업로드 완료"]];
const cnStageLabels={...Object.fromEntries(cnStages),cancelled:"취소"};
const cnUploadLabels={undecided:"업로드 미정",pending:"업로드 대기",scheduled:"업로드 예정",not_required:"게시 불필요",uploaded:"업로드 완료"};
const cnActionLabels={created:"기획안 전달",edited:"기획안 수정",assign:"담당자 배정",start:"제작 시작",draft:"시안 전달 · 피드백 요청",revision:"수정 요청",approve:"최종 승인 · 제작 완료",upload:"업로드 상태 변경",comment:"의견 공유",cancel:"제작 요청 취소"};
const cnStageHelp={brief:"요청 팀의 기획안을 확인하고 제작 담당자를 배정하거나 수락해 주세요.",production:"카드뉴스를 제작한 뒤 시안 링크를 첨부해 피드백을 요청하세요.",feedback:"요청 팀이 시안을 확인하는 단계예요. 수정 요청 또는 최종 승인을 할 수 있어요.",revision:"피드백을 반영한 수정본을 다시 전달해 주세요. 버전별 시안과 피드백은 이력에 남아요.",complete:"제작이 완료되었어요. 게시 일정 또는 업로드 완료 여부를 등록해 주세요.",uploaded:"게시 정보와 최종 결과물을 확인할 수 있어요.",cancelled:"취소된 요청입니다. 제작 이력은 보관돼요."};
let cnAudience="all",cnStage="all",cnQuery="",cnPage=1,cnGeneralPage=1,cnProjects=[];
const cnDone=p=>p.stage==="uploaded"||p.stage==="cancelled"||(p.stage==="complete"&&p.upload_status==="not_required");
const cnDate=d=>d||"미정";
function cnCurrentLabel(p){return p.stage==="complete"&&p.upload_status==="not_required"?"제작 완료 · 게시 불필요":cnStageLabels[p.stage]||"기획안 전달";}
function cnStagePill(p){return el("span",{class:"cn-stage-pill "+p.stage},cnCurrentLabel(p));}
function cnDeadline(p){
 if(!p.due_on)return el("span",{class:"meta"},"시안 마감 미정");
 const d=p.due_on===today()?"오늘 마감":p.due_on<today()&&!["complete","uploaded","cancelled"].includes(p.stage)?"마감 초과":"시안 마감";
 return el("span",{class:"cn-deadline"+(d==="마감 초과"?" overdue":d==="오늘 마감"?" today":"" )},d+" · "+p.due_on);
}
function cnProjectCard(p){
 return el("button",{type:"button",class:"cn-project",onclick:()=>run(()=>cnDetails(p.id))},
  el("div",{class:"cn-card-top"},cnStagePill(p),el("span",{class:"cn-upload-pill "+p.upload_status},cnUploadLabels[p.upload_status]||"업로드 미정")),
  el("h3",{},p.title),
  el("p",{class:"meta"},"요청 · "+team(p.team_id)+" / "+member(p.created_by)),
  el("p",{class:"meta"},"제작 · "+team(p.target_team_id)),
  el("div",{class:"cn-card-meta"},el("span",{},p.assignee_id?"제작 · "+member(p.assignee_id):"제작 담당 미지정"),el("span",{},p.version?"시안 v"+p.version:"시안 미등록")),
  el("div",{class:"cn-card-footer"},cnDeadline(p),p.upload_plan_at?el("span",{class:"meta"},"게시 예정 "+fmt(p.upload_plan_at)):p.uploaded_at?el("span",{class:"meta"},"게시 "+fmt(p.uploaded_at)):null),
  cnProgress(p,true));
}
function cnProgress(p,compact=false){
 const index=cnStages.findIndex(([id])=>id===p.stage);
 const closed=p.stage==="complete"&&p.upload_status==="not_required";
 return el("div",{class:compact?"cn-progress compact":"cn-progress","aria-label":cnCurrentLabel(p)},
  ...cnStages.map(([id,label],i)=>el("div",{class:"cn-step "+(i===index?"current":i<index||closed&&i===5?"passed":"")+(p.stage==="cancelled"?" inactive":"")},
   el("span",{class:"cn-step-dot"},i<index||closed&&i===5?"✓":String(i+1)),compact?null:el("span",{class:"cn-step-name"},closed&&i===5?"게시 불필요":label))));
}
function collaborationPage(main){
 header(main,"협업 요청","카드뉴스 제작 과정과 다른 팀에 요청한 업무를 구분해 관리하세요.",[btn("+ 일반 협업 요청",()=>editForm(null,"request"),"btn")]);
 const pro=el("section",{class:"cn-workspace panel section"},el("h2",{},"카드뉴스 작업공간"),
  el("p",{class:"meta"},"제작 프로젝트를 불러오는 중이에요."));
 const other=el("section",{class:"panel section cn-general"});
 const cheers=el("section",{class:"panel section cheer-space"});main.append(pro,other,cheers);drawGeneralRequests(other);run(()=>cheerSpace(cheers));
 run(async()=>{
  try{const {data,error}=await db.rpc("portal_cardnews_overview");if(error)throw error;if(!pro.isConnected)return;cnProjects=data||[];drawCardnews(pro);}
  catch(e){if(pro.isConnected)pro.replaceChildren(el("h2",{},"카드뉴스 작업공간"),el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>render(),"btn small"));}
 });
}
async function cheerSpace(section){
 const wall=el("div",{class:"cheer-wall"}),message=el("textarea",{maxLength:100,rows:2,required:true,placeholder:"익명의 응원을 남겨 주세요 ♡"});
 const count=el("small",{class:"meta"},"0/100"),err=el("p",{class:"error",role:"alert"}),send=el("button",{type:"submit",class:"btn primary"},"♡ 응원 보내기");
 message.addEventListener("input",()=>{count.textContent=message.value.length+"/100";});
 let loading=false;
 const load=async()=>{
  if(loading)return;loading=true;shuffle.disabled=true;
  try{
   const {data,error}=await db.rpc("portal_cheer_bubbles_list");if(error)throw error;if(!section.isConnected)return;
   wall.replaceChildren(...((data||[]).length?(data||[]).slice(0,4).map((b,i)=>{
    const colors=["mint","peach","lemon","lilac"],color=colors[Math.floor(Math.random()*colors.length)];
    return el("article",{class:"cheer-bubble "+color},el("span",{class:"cheer-spark","aria-hidden":"true"},["✧","♡","✦","❀"][i%4]),
     el("p",{},b.body),b.mine||me.job_title==="chair"?btn("삭제",()=>run(async()=>{
      if(!window.confirm("이 응원 말풍선을 삭제할까요?"))return;
      const {error}=await db.rpc("portal_cheer_bubble_delete",{p_id:b.id});if(error)throw error;await load();toast("응원을 삭제했어요.");
     }),"cheer-delete"):null);
   }):[el("p",{class:"empty"},"첫 번째 응원을 남겨 주세요 ♡")]));
  }catch(e){wall.replaceChildren(el("p",{class:"error"},errorText(e)));}
  finally{loading=false;shuffle.disabled=false;}
 };
 const shuffle=btn("↻ 말풍선 섞기",()=>run(load),"btn small");
 const form=el("form",{class:"cheer-form",onsubmit:async e=>{
  e.preventDefault();if(!message.value.trim())return;send.disabled=true;err.textContent="";
  try{
   const {error}=await db.rpc("portal_cheer_bubble_add",{p_body:message.value.trim()});if(error)throw error;
   message.value="";count.textContent="0/100";await load();toast("응원을 남겼어요 ♡");
  }catch(ex){err.textContent=errorText(ex);}finally{send.disabled=false;}
 }},message,el("div",{class:"row between"},count,send),err);
 section.replaceChildren(el("div",{class:"row between sectionhead"},el("div",{},el("div",{class:"eyebrow"},"CHEER BUBBLES"),el("h2",{},"몰래 전하는 응원 ♡")),shuffle),
  el("p",{class:"meta"},"이름 없이 서로를 응원해요. 말풍선은 매번 섞여요."),form,wall);
 await load();
}
function drawGeneralRequests(other){
 const available=teamOptions();
 let rs=records.filter(r=>r.kind==="request"&&!r.is_cardnews&&(!filterTeam||teamFilterMatches(r.team_id,filterTeam)||teamFilterMatches(r.target_team_id,filterTeam))&&(!filterStatus||r.status===filterStatus)).reverse();
 const pages=Math.max(1,Math.ceil(rs.length/8));cnGeneralPage=Math.min(Math.max(1,cnGeneralPage),pages);
 const teamFilter=select([["","모든 팀"],...available],filterTeam,{onchange:e=>{filterTeam=e.target.value;cnGeneralPage=1;drawGeneralRequests(other);}});
 const statusFilter=select([["","모든 상태"],...Object.entries(statuses)],filterStatus,{onchange:e=>{filterStatus=e.target.value;cnGeneralPage=1;drawGeneralRequests(other);}});
 other.replaceChildren(...[el("div",{class:"row between sectionhead"},el("h2",{},"일반 협업 요청"),el("span",{class:"meta"},rs.length+"건")),
  el("div",{class:"filters"},teamFilter,statusFilter),cards(rs.slice((cnGeneralPage-1)*8,cnGeneralPage*8)),
  pages>1?cnPager(cnGeneralPage,pages,n=>{cnGeneralPage=n;drawGeneralRequests(other);}):null].filter(Boolean));
}
function cnPager(current,total,change){return el("div",{class:"cn-pagination"},el("button",{type:"button",class:"btn small",disabled:current===1,onclick:()=>change(current-1)},"‹ 이전"),el("span",{class:"meta"},current+" / "+total),el("button",{type:"button",class:"btn small",disabled:current===total,onclick:()=>change(current+1)},"다음 ›"));}
function drawCardnews(pro){
 const pool=cnProjects.filter(p=>cnAudience==="all"||cnAudience==="requested"&&p.permissions?.requester||cnAudience==="received"&&p.permissions?.received||cnAudience==="assigned"&&p.assignee_id===me.id);
 const stages=[["all","전체"],...cnStages,["closed","완료·취소"]];
 const stageMatch=(p,id)=>id==="all"||id==="closed"&&cnDone(p)||p.stage===id;
 const search=cnQuery.trim().toLowerCase();
 const filtered=pool.filter(p=>stageMatch(p,cnStage)&&(!search||[p.title,team(p.team_id),member(p.created_by),team(p.target_team_id),member(p.assignee_id)].join(" ").toLowerCase().includes(search)));
 const pages=Math.max(1,Math.ceil(filtered.length/6));cnPage=Math.min(Math.max(1,cnPage),pages);
 const controls=el("div",{class:"cn-filter-row"},
  select([["all","전체 프로젝트"],["requested","우리 팀 요청"],["received","우리 팀 제작"],["assigned","내 담당"]],cnAudience,{onchange:e=>{cnAudience=e.target.value;cnPage=1;drawCardnews(pro);}}),
  el("form",{class:"cn-search",onsubmit:e=>{e.preventDefault();cnQuery=e.currentTarget.querySelector("input").value;cnPage=1;drawCardnews(pro);}},input("search",cnQuery,{placeholder:"제목·팀·요청자 검색","aria-label":"카드뉴스 검색"}),el("button",{type:"submit",class:"btn small"},"검색"),cnQuery?btn("초기화",()=>{cnQuery="";cnPage=1;drawCardnews(pro);},"btn small"):null));
 const overview=el("div",{class:"cn-stage-filters","aria-label":"제작 단계별 보기"},...stages.map(([id,label])=>el("button",{type:"button",class:"cn-stage-filter "+(cnStage===id?"selected":"")+(id==="closed"?" closed":""),"aria-pressed":String(cnStage===id),onclick:()=>{cnStage=id;cnPage=1;drawCardnews(pro);}},el("span",{},label),el("strong",{},pool.filter(p=>stageMatch(p,id)).length))));
 pro.replaceChildren(...[el("div",{class:"cn-heading"},el("div",{},el("h2",{},"카드뉴스 작업공간"),el("p",{class:"meta"},"기획안부터 시안 검토, 수정, 최종 승인, 게시까지 한 프로젝트에서 관리해요.")),btn("+ 카드뉴스 기획안 전달",()=>cnBriefForm(),"btn primary")),
  el("div",{class:"cn-guide"},el("strong",{},"제작 진행 순서"),cnProgress({stage:"brief",upload_status:"undecided"}),el("p",{class:"meta"},"시안을 전달하면 요청 팀이 피드백을 남기고, 수정본을 다시 전달할 수 있어요. 최종 승인 후 업로드 상태를 등록하세요.")),
  controls,overview,el("div",{class:"row between cn-list-heading"},el("strong",{},"제작 프로젝트"),el("span",{class:"meta"},filtered.length+"건")),
  el("div",{class:"cn-project-grid"},...(filtered.length?filtered.slice((cnPage-1)*6,cnPage*6).map(cnProjectCard):[el("p",{class:"empty cn-empty"},cnProjects.length?"해당 조건의 카드뉴스가 없어요.":"아직 카드뉴스 요청이 없어요. 기획안을 전달해 제작을 시작하세요.")])),
  pages>1?cnPager(cnPage,pages,n=>{cnPage=n;drawCardnews(pro);}):null].filter(Boolean));
}
function cnLinkEditor(label,values=[],hint=""){
 const rows=el("div",{class:"cn-link-rows"}),items=[];
 const add=(value="")=>{
  if(items.length>=12){toast("링크는 최대 12개까지 입력할 수 있어요.");return;}
  const link=input("url",value,{maxLength:2000,placeholder:"https://…","aria-label":label+" 주소"});
  const entry={input:link,row:null};
  entry.row=el("div",{class:"cn-link-row"},link,btn("삭제",()=>{items.splice(items.indexOf(entry),1);entry.row.remove();},"btn small"));
  items.push(entry);rows.append(entry.row);
 };
 (values.length?values:[""]).forEach(add);
 return {node:el("div",{class:"form cn-link-editor"},el("strong",{},label),hint?el("p",{class:"meta"},hint):null,rows,btn("+ 링크 추가",()=>add(),"btn small")),values:()=>items.map(x=>x.input.value.trim()).filter(Boolean)};
}
function cnField(label,node,hint=""){return el("div",{class:"cn-field"},field(label,node),hint?el("p",{class:"meta"},hint):null);}
function cnSection(title,...nodes){return el("section",{class:"cn-form-section"},el("h3",{},title),...nodes);}
function cnBriefForm(existing=null){
 const attachments=assetEditor("record",existing?.id);let savedId=existing?.id||null;
 const b=existing?.brief||{};
 const title=input("text",existing?.title||"",{required:true,maxLength:180,placeholder:"예: 대동제 부스 모집 안내 카드뉴스"});
 const productionOptions=[["pr","홍보기획파트"],["design","디자인·MD파트"],["media","미디어파트"],["promotion","홍보·디자인팀 전체"]].filter(([id])=>teams.some(t=>t.id===id));
 const target=select(productionOptions,existing?.target_team_id||"pr",{disabled:!!existing,required:true});
 const priority=select(Object.entries(priorities),existing?.priority||"normal");
 const due=input("date",existing?.due_on||"");
 const objective=richInput(b.objective||"",{maxLength:3000,placeholder:"카드뉴스를 만드는 이유와 전달하고 싶은 핵심 메시지"});
 const audience=input("text",b.audience||"",{maxLength:300,placeholder:"예: 재학생 전체 / 부스 참가 희망자"});
 const format=select([["feed","인스타그램 피드 (4:5)"],["square","정사각형 (1:1)"],["story","스토리 (9:16)"],["other","기타 · 직접 안내"]],b.format||"feed");
 const pages=input("text",b.pages||"",{maxLength:100,placeholder:"예: 표지 포함 5장 / 제작팀과 협의"});
 const copy=richInput(b.copy||"",{maxLength:14000,placeholder:"카드별 구성과 본문을 입력해 주세요."});
 const guidelines=richInput(b.guidelines||"",{maxLength:3000,placeholder:"필수 로고, 문구, 날짜, 디자인 톤 등을 입력해 주세요."});
 const resources=cnLinkEditor("기획안·참고 자료 링크",existing?.brief_links||[],"Google 드라이브·노션·피그마 등 공유 권한이 설정된 링크를 넣어 주세요.");
 const uploadState=select(Object.entries(cnUploadLabels).filter(([id])=>id!=="uploaded"),existing?.upload_status||"undecided");
 const uploadDate=input("datetime-local",existing?.upload_plan_at?localInput(existing.upload_plan_at):"");
 const uploadChannel=input("text",existing?.upload_channel||"",{maxLength:200,placeholder:"예: @ewha_festa 피드, 홈페이지"});
 const dateWrap=cnField("업로드 예정 일시 · 한국 시간",uploadDate,"게시 시간을 정하지 않았다면 나중에 설정할 수 있어요.");
 const updateUpload=()=>{dateWrap.hidden=uploadState.value==="not_required"||uploadState.value==="undecided";uploadDate.required=uploadState.value==="scheduled";};
 uploadState.addEventListener("change",updateUpload);updateUpload();
 const err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn primary"},existing?"기획안 수정 저장":"기획안 전달하기");
 const form=el("form",{class:"form cn-brief-form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   if(!title.value.trim()||!objective.value.trim()||!copy.value.trim())throw Error("제목, 제작 목적, 카드별 구성·본문은 필수예요.");
   if(uploadState.value==="scheduled"&&!uploadDate.value)throw Error("업로드 예정 날짜와 시간을 선택해 주세요.");
   await attachments.ready;
   const {data,error}=await db.rpc("portal_cardnews_save",{p_id:savedId,p_title:title.value.trim(),p_target:target.value,p_priority:priority.value,p_due:due.value||null,
    p_brief:{objective:objective.value.trim(),audience:audience.value.trim(),format:format.value,pages:pages.value.trim(),copy:copy.value.trim(),guidelines:guidelines.value.trim()},
    p_links:resources.values(),p_upload_status:uploadState.value,p_upload_at:dateWrap.hidden||!uploadDate.value?null:iso(uploadDate.value),p_channel:uploadChannel.value.trim()});
   if(error)throw error;savedId=data;await attachments.save(savedId);
   closeModal();await loadData();page="request";cnStage="all";cnAudience="requested";cnPage=1;render();toast(existing?"기획안을 수정했어요.":"제작 팀에 기획안을 전달했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},cnSection("기본 정보",cnField("카드뉴스 제목 *",title),cnField("제작 대상 팀 *",target,"기본 요청 대상은 홍보기획파트예요. 제작 담당은 이후 배정해요."),
  el("div",{class:"formrow"},cnField("우선순위",priority),cnField("희망 시안 마감일",due,"첫 시안을 받고 싶은 날짜예요."))),
  cnSection("기획안",cnField("제작 목적·핵심 메시지 *",objective),cnField("대상",audience),
   el("div",{class:"formrow"},cnField("규격",format),cnField("페이지 수",pages)),cnField("카드별 구성·본문 *",copy,"최대한 실제 게시할 문구를 작성하면 수정 과정이 줄어들어요."),cnField("필수 반영사항",guidelines),resources.node),
  cnSection("업로드 계획",cnField("업로드 여부",uploadState),dateWrap,cnField("게시 채널",uploadChannel)),attachments.node,
  err,save,btn("닫기",closeModal));
 dialog(existing?"카드뉴스 기획안 수정":"새 카드뉴스 기획안 전달",form);
}
function cnLinks(links,label){
 return links?.length?el("div",{class:"cn-file-links"},...links.map((url,i)=>safeLink(label+" "+(i+1)+" 열기 ↗",url)).filter(Boolean)):el("p",{class:"meta"},"첨부된 링크가 없어요.");
}
const cnBriefFormats={feed:"인스타그램 피드 (4:5)",square:"정사각형 (1:1)",story:"스토리 (9:16)",other:"기타"};
function cnDetailField(label,value){return el("div",{class:"cn-detail-field"},el("strong",{},label),richRender(value,"detailtext","미정"));}
async function cnDetails(id){
 const {data:p,error}=await db.rpc("portal_cardnews_get",{p_id:id});
 if(error)throw error;if(!p)throw Error("카드뉴스 요청을 찾을 수 없어요.");
 const perm=p.permissions||{},activeStage=!["uploaded","cancelled"].includes(p.stage);
 const headerInfo=el("section",{class:"cn-detail-hero"},el("div",{class:"row"},cnStagePill(p),el("span",{class:"cn-upload-pill "+p.upload_status},cnUploadLabels[p.upload_status])),
  el("h3",{},p.title),el("p",{class:"meta"},team(p.team_id)+" → "+team(p.target_team_id)+" · 요청 "+member(p.created_by)),
  el("div",{class:"cn-detail-meta"},cnDetailField("제작 담당",p.assignee_id?member(p.assignee_id):"미지정"),cnDetailField("희망 시안 마감",cnDate(p.due_on)),cnDetailField("우선순위",priorities[p.priority]),cnDetailField("버전",p.version?"v"+p.version:"아직 시안 없음")),
  cnProgress(p),el("p",{class:"cn-stage-hint"},cnStageHelp[p.stage]));
 const body=el("div",{class:"form cn-detail"},headerInfo);
 if(!perm.participant){body.append(el("p",{class:"meta"},"같은 위원회 소속이면 진행 상태를 확인할 수 있어요. 기획안 원문, 미공개 시안, 피드백 이력은 요청 팀·제작 팀·위원장단만 볼 수 있어요."));dialog("카드뉴스 진행 상황",body);return;}
 const actions=el("div",{class:"cn-detail-actions"});
 if(p.stage==="brief"){
  if(perm.review)actions.append(btn("기획안 수정",()=>cnBriefForm(p),"btn"));
  if((perm.accept&&!p.assignee_id)||(perm.produce&&p.assignee_id))actions.append(btn("제작 시작하기",()=>cnActionDialog(p,"start"),"btn primary"));
 }
 if(activeStage&&["brief","production","feedback","revision"].includes(p.stage)&&perm.assign)actions.append(btn(p.assignee_id?"담당자 변경":"제작 담당자 배정",()=>cnActionDialog(p,"assign"),"btn"));
 if(["production","revision"].includes(p.stage)&&perm.produce)actions.append(btn(p.stage==="revision"?"수정본 전달 · 재검토 요청":"시안 전달 · 피드백 요청",()=>cnActionDialog(p,"draft"),"btn primary"));
 if(p.stage==="feedback"){
  if(perm.feedback)actions.append(btn("피드백 남기고 수정 요청",()=>cnActionDialog(p,"revision"),"btn"));
  if(perm.review)actions.append(btn("최종 승인 · 제작 완료",()=>cnActionDialog(p,"approve"),"btn primary"));
 }
 if(["complete","uploaded"].includes(p.stage)&&perm.upload)actions.append(btn("업로드 상태 등록·변경",()=>cnActionDialog(p,"upload"),"btn primary"));
 if(["brief","production","feedback","revision","complete"].includes(p.stage)&&perm.review)actions.append(btn("제작 요청 취소",()=>cnActionDialog(p,"cancel"),"btn danger"));
 if(actions.children.length)body.append(el("section",{class:"cn-detail-section"},el("h3",{},"다음 진행 작업"),actions));
 const b=p.brief||{};
 body.append(el("section",{class:"cn-detail-section"},el("h3",{},"기획안"),cnDetailField("제작 목적·핵심 메시지",b.objective),cnDetailField("대상",b.audience),cnDetailField("규격·페이지 수",[cnBriefFormats[b.format],b.pages].filter(Boolean).join(" · ")),
  cnDetailField("카드별 구성·본문",b.copy),cnDetailField("필수 반영사항",b.guidelines),el("strong",{},"참고 자료"),cnLinks(p.brief_links,"기획안 자료")));
 body.append(el("section",{class:"cn-detail-section"},el("h3",{},"시안 및 최종 결과물"),
  el("strong",{},p.version?"최신 시안 v"+p.version:"최신 시안"),cnLinks(p.draft_links,"시안 링크"),
  el("strong",{},"최종 승인 결과물"),cnLinks(p.final_links,"최종본")));
 body.append(el("section",{class:"cn-detail-section"},el("h3",{},"업로드 정보"),cnDetailField("상태",cnUploadLabels[p.upload_status]),cnDetailField("게시 채널",p.upload_channel),
  cnDetailField("업로드 예정",p.upload_plan_at?fmt(p.upload_plan_at):"미정"),cnDetailField("실제 업로드",p.uploaded_at?fmt(p.uploaded_at):"미등록"),cnLinks(p.upload_links,"게시물")));
 const history=el("div",{class:"cn-history"},...(p.history||[]).slice().reverse().map(h=>el("article",{class:"cn-history-item"},el("div",{class:"cn-history-top"},el("strong",{},cnActionLabels[h.action]||h.action),h.version?el("span",{class:"cn-version"},"v"+h.version):null),
  el("p",{class:"meta"},(h.actor_name||member(h.actor_id))+" · "+fmt(h.created_at)),h.note?richRender(h.note):null,
  h.action==="draft"?cnLinks(h.links,"이 버전 시안"):h.links?.length?cnLinks(h.links,"첨부 링크"):null)));
 body.append(el("section",{class:"cn-detail-section"},el("div",{class:"row between"},el("h3",{},"제작·피드백 이력"),p.stage!=="cancelled"?btn("+ 의견 남기기",()=>cnActionDialog(p,"comment"),"btn small"):null),history.children.length?history:el("p",{class:"meta"},"아직 진행 이력이 없어요.")));
 body.append(assetPanel("record",p.id,!!(perm.requester||perm.received)));
 body.append(commentSection(p.id));
 dialog("카드뉴스 제작 상세",body);
}
function cnActionDialog(p,action){
 const label={assign:"제작 담당자 배정",start:"제작 시작",draft:"시안 전달 · 피드백 요청",revision:"피드백 · 수정 요청",approve:"최종 승인 · 제작 완료",upload:"업로드 상태 관리",cancel:"제작 요청 취소",comment:"의견 남기기"}[action];
 const hints={assign:"제작 대상 팀의 위원을 담당자로 지정하세요.",start:"기획안을 확인했다면 제작을 시작하세요. 담당자가 지정되지 않은 경우 본인이 담당자로 수락합니다.",draft:"검토 가능한 시안의 공유 링크를 첨부해 주세요. 수정본은 새 버전으로 저장되며 이전 버전은 이력에 보관됩니다.",revision:"카드 번호·문구·레이아웃 등 무엇을 수정해야 하는지 구체적으로 작성해 주세요.",approve:"현재 시안을 최종 승인합니다. 별도 최종본 링크가 없다면 최신 시안이 최종본으로 등록돼요.",upload:"실제 게시 여부와 예정 일시, 채널, 게시물 링크를 남겨 주세요.",cancel:"취소 사유를 남겨 주세요. 프로젝트와 이력은 삭제하지 않고 보관합니다.",comment:"추가 확인사항이나 공유할 내용을 남길 수 있어요. 현재 제작 단계는 바뀌지 않습니다."};
 const note=richInput("",{maxLength:8000,placeholder:action==="revision"?"예: 2장 신청 기간 수정, 4장 QR 코드 추가":"내용 또는 전달사항을 적어 주세요."});
 const links=cnLinkEditor(action==="draft"?"검토할 시안 링크 *":action==="approve"?"최종본 링크 · 선택":action==="upload"?"게시물 링크 · 선택":"참고 자료 링크",action==="upload"?p.upload_links||[]:[],action==="draft"?"시안을 볼 수 있는 공유 링크를 하나 이상 첨부해 주세요.":"여러 개의 링크를 첨부할 수 있어요.");
 const assignee=select([["","제작 담당 위원 선택"],...members.filter(m=>requestTeamMember(m.team_id,p.target_team_id)&&memberAvailable(m)).map(m=>[m.id,m.name+" · "+team(m.team_id)+" · "+jobLabel(m.job_title)])],p.assignee_id||"",{required:action==="assign"});
 const upStatus=select(Object.entries(cnUploadLabels),p.upload_status||"pending");
 const upDate=input("datetime-local",p.uploaded_at?localInput(p.uploaded_at):p.upload_plan_at?localInput(p.upload_plan_at):localInput(new Date()));
 const upChannel=input("text",p.upload_channel||"",{maxLength:200,placeholder:"예: 인스타그램 피드, 홈페이지"});
 const upDateLabel=el("span",{},"업로드 일시 · 한국 시간");
 const upDateField=el("div",{class:"cn-field"},el("label",{class:"field"},upDateLabel,upDate));
 const updateUp=()=>{upDateField.hidden=!["scheduled","uploaded"].includes(upStatus.value);upDate.required=!upDateField.hidden;upChannel.required=upStatus.value==="uploaded";upDateLabel.textContent=(upStatus.value==="uploaded"?"실제":"예정")+" 업로드 일시 · 한국 시간";links.node.hidden=upStatus.value!=="uploaded";};
 if(action==="upload"){upStatus.addEventListener("change",()=>{if(upStatus.value==="uploaded"&&!p.uploaded_at)upDate.value=localInput(new Date());if(upStatus.value==="scheduled"&&p.upload_plan_at)upDate.value=localInput(p.upload_plan_at);updateUp();});updateUp();}
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn "+(action==="cancel"?"danger":"primary")},label);
 const showLinks=["draft","revision","approve","comment","upload"].includes(action);
 const form=el("form",{class:"form cn-action-form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";save.disabled=true;
  try{
   const urls=showLinks&&!(action==="upload"&&upStatus.value!=="uploaded")?links.values():[];
   if(action==="draft"&&!urls.length)throw Error("시안 링크를 하나 이상 입력해 주세요.");
   if(["revision","cancel","comment"].includes(action)&&!note.value.trim())throw Error("내용을 입력해 주세요.");
   const {error}=await db.rpc("portal_cardnews_action",{p_id:p.id,p_action:action,p_expected_stage:p.stage,p_expected_version:p.version,p_note:note.value.trim(),p_links:urls,
    p_member:action==="assign"?assignee.value||null:null,p_upload_status:action==="upload"?upStatus.value:null,
    p_upload_at:action==="upload"&&!upDateField.hidden&&upDate.value?iso(upDate.value):null,p_channel:action==="upload"?upChannel.value.trim():""});
   if(error)throw error;
   closeModal();await loadData();render();toast("카드뉴스 진행 내용을 저장했어요.");await cnDetails(p.id);
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("div",{class:"cn-stage-hint"},el("strong",{},p.title),el("p",{},hints[action])),
  action==="assign"?field("제작 담당 위원",assignee):null,
  action==="upload"?el("div",{class:"form"},field("업로드 상태",upStatus),upDateField,field("게시 채널",upChannel)):null,
  showLinks?links.node:null,field(["revision","cancel","comment"].includes(action)?"내용 · 필수":"전달사항 · 선택",note),err,save,btn("돌아가기",()=>run(()=>cnDetails(p.id))));
 dialog(label,form);
}

// Private notices and in-person meeting attendance.
const taskTeamId=id=>["chair","vice"].includes(id)?"chair":id;
const taskTeamName=id=>taskTeamId(id)==="chair"?"위원장·부위원장":team(id);
const taskTeamMatches=(id,filter)=>!filter||requestTeamMember(taskTeamId(id),taskTeamId(filter));
const taskTeamOptions=()=>teamOptions().filter(([id])=>id!=="vice").map(([id,label])=>[id,id==="chair"?taskTeamName(id):label]);
const taskRoleRank=job=>({chair:0,vice:1,team_lead:2,part_lead:2,deputy_lead:3,team_member:4,part_member:4}[job]??5);
const leadershipTaskRole=m=>["chair","vice","team_lead"].includes(m?.job_title);
const isLeadershipTask=r=>r?.kind==="task"&&r.calendar_scope==="leaders";
const canEditLeadership=r=>leadershipTaskRole(me)&&(seesAllTeams()||r.created_by===me.id||r.assignee_id===me.id);
const leadershipPeople=()=>members.filter(m=>memberAvailable(m)&&leadershipTaskRole(m));
let leadAssigneeFilter="";
const attendanceManager=()=>["chair","vice","team_lead","deputy_lead"].includes(me?.job_title);
const noticeWriter=()=>seesAllTeams()||["team_lead","deputy_lead","part_lead"].includes(me?.job_title);
const noticeScopeLabel=n=>n.scope==="all"?"전체 공지":team(n.team_id)+" 공지";
const attScopeLabel=n=>n.scope==="all"?"전체회의":n.scope==="leaders"?"팀장단회의":team(n.team_id)+" 정기회의";
const attendanceOpen=n=>n.open&&!n.closed_at&&new Date(n.expires_at).getTime()>Date.now();
let taskPageNo=1,taskPageKey="",leaderDonePage=1,leaderDoneOpen=false;
let taskMode="team",noticeTab="all",noticePageNo=1,noticeRows=[],attTab="team",attPageNo=1,attRows=[];
async function internalRpc(name,args={}){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
const suggestionStatuses={new:"접수",reviewing:"검토 중",planned:"반영 예정",done:"반영 완료"};
let suggestionPage=1;
async function suggestionRpc(name,args={}){
 const {data,error}=await db.rpc(name,args);if(error)throw error;return data;
}
function suggestionsPage(main){
 header(main,"건의함","EFWork를 쓰면서 불편했던 점이나 바라는 기능을 남겨 주세요.",[btn("+ 건의 작성",()=>suggestionForm(),"btn primary")]);
 const panel=el("section",{class:"panel section suggestion-panel"},el("p",{class:"meta"},"건의를 불러오는 중이에요."));
 main.append(panel);
 const load=async()=>{
  try{
   const rows=await suggestionRpc("portal_suggestion_list",{p_offset:(suggestionPage-1)*10});
   if(!panel.isConnected)return;
   const list=rows||[],more=list.length>10;
   const items=list.slice(0,10).map(r=>{
    const actions=el("div",{class:"actions"});
    if(r.is_mine)actions.append(btn("수정",()=>suggestionForm(r),"btn small"));
    if(["chair","vice"].includes(me.job_title))actions.append(btn("상태 변경",()=>suggestionStatusForm(r),"btn small"));
    return el("details",{class:"suggestion-item"},
     el("summary",{},el("span",{class:"suggestion-status "+r.status},suggestionStatuses[r.status]||"접수"),
      el("strong",{},r.title),el("small",{},r.author_name+" · "+fmt(r.created_at))),
     el("div",{class:"suggestion-content"},el("p",{class:"detailtext"},r.body),actions));
   });
   panel.replaceChildren(el("h2",{},"건의 목록"),
    el("div",{class:"internal-list"},...(items.length?items:[el("p",{class:"empty"},"아직 건의가 없어요.")])));
   if(suggestionPage>1||more)panel.append(el("div",{class:"cn-pagination"},
    el("button",{type:"button",class:"btn small",disabled:suggestionPage===1,onclick:()=>{suggestionPage--;render();}},"‹ 이전"),
    el("span",{class:"meta"},suggestionPage+"페이지"),
    el("button",{type:"button",class:"btn small",disabled:!more,onclick:()=>{suggestionPage++;render();}},"다음 ›")));
  }catch(e){if(panel.isConnected)panel.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",load,"btn small"));}
 };
 run(load);
}
function suggestionForm(row=null){
 const title=input("text",row?.title||"",{required:true,maxLength:120,placeholder:"예: 캘린더 검색이 있으면 좋겠어요"});
 const body=el("textarea",{required:true,maxLength:5000,placeholder:"어떤 점이 불편한지, 어떻게 바뀌면 좋을지 적어 주세요."});body.value=row?.body||"";
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"건의 등록");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{await suggestionRpc("portal_suggestion_save",{p_id:row?.id||null,p_title:title.value.trim(),p_body:body.value.trim()});
   suggestionPage=1;closeModal();render();toast("건의를 저장했어요.");
  }catch(errObj){err.textContent=errorText(errObj);save.disabled=false;}
 }},el("p",{class:"meta"},"건의 내용과 작성자 이름은 로그인한 위원에게 보여요."),field("제목",title),field("내용",body),err,save);
 dialog(row?"건의 수정":"건의 작성",form);
}
function suggestionStatusForm(row){
 const status=select(Object.entries(suggestionStatuses),row.status),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"상태 저장");
 dialog("건의 상태 변경",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;
  try{await suggestionRpc("portal_suggestion_status",{p_id:row.id,p_status:status.value});closeModal();render();toast("상태를 변경했어요.");}
  catch(e){err.textContent=errorText(e);save.disabled=false;}
 }},el("strong",{},row.title),field("처리 상태",status),err,save));
}
// Committee-wide polls. Ballots are private to each voter; counts publish at closure.
let committeePollTab="open",committeePollPageNo=1;
const committeePollDate=d=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(d));
const committeePollIsOpen=p=>p.open===true;
const committeePollEnd=p=>p.closed_at||p.closes_at;
function committeePollBanner(){
 const strip=el("section",{class:"poll-home-strip",hidden:true,"aria-label":"진행 중인 투표"});
 async function load(){
  try{
   const rows=await internalRpc("portal_committee_poll_list",{p_open_only:true});
   if(!strip.isConnected)return;
   function draw(){
    if(!strip.isConnected)return;
    const active=(rows||[]).filter(p=>committeePollIsOpen(p)&&Date.parse(p.closes_at)>Date.now());
    strip.hidden=!active.length;strip.replaceChildren();
    if(!active.length)return;
    const first=active[0],title=first.title+(first.title.trim().endsWith("투표")?" 진행 중!":" 투표 진행 중!");
    strip.append(el("button",{type:"button",class:"poll-home-link",title,onclick:()=>{
     committeePollTab="open";committeePollPageNo=1;go("polls");
     if(active.length===1)run(()=>committeePollDetails(first.id));
    }},icon("polls"),el("span",{class:"poll-home-title"},title),active.length>1?el("span",{class:"poll-home-more"},"+"+(active.length-1)+"개"):null,el("span",{class:"poll-home-more"},"보기 ›")));
    const next=Math.min(...active.map(p=>Date.parse(p.closes_at)))-Date.now();
    if(next>0&&next<2147483000)setTimeout(draw,next+100);
   }
   draw();
  }catch(e){if(strip.isConnected)strip.hidden=true;}
 }
 // Load once per dashboard render. No background polling.
 queueMicrotask(load);return strip;
}
function committeePollCard(p){
 const open=committeePollIsOpen(p),voted=p.my_option!=null;
 return el("button",{type:"button",class:"internal-notice-item poll-card",onclick:()=>run(()=>committeePollDetails(p.id))},
  el("div",{class:"internal-title-row"},el("div",{class:"row"},el("span",{class:"pill "+(open?"doing":"cancelled")},open?"진행 중":"마감"),voted?el("span",{class:"pill done"},"참여 완료"):null),el("span",{class:"meta"},Number(p.participants||0)+"명 참여 · 의견 "+Number(p.comment_count||0))),
  el("strong",{},p.title),el("span",{class:"meta"},pollIdentity(p)+" · "+pollModeLabel(p)+" · "+(open?"마감 예정 · ":"마감 · ")+committeePollDate(committeePollEnd(p))));
}
function committeePollPage(main){
 header(main,"투표함","위원회 안건에 투표하고 마감된 결과를 확인하세요.",seesAllTeams()?[btn("+ 투표 만들기",committeePollForm,"btn primary")]:[]);
 const panel=el("section",{class:"panel section internal-panel"},el("p",{class:"meta"},"투표를 불러오는 중이에요."));main.append(panel);
 run(async()=>{
  try{
   const manager=seesAllTeams();
   if(!manager&&committeePollTab==="trash")committeePollTab="open";
   const all=await internalRpc("portal_committee_poll_list",{p_open_only:false});if(!panel.isConnected)return;
   const rows=all||[],trash=manager&&committeePollTab==="trash"?(await internalRpc("portal_committee_poll_trash")||[]):[];
   if(!panel.isConnected)return;
   function draw(){
    const active=rows.filter(committeePollIsOpen),closed=rows.filter(p=>!committeePollIsOpen(p));
    const list=committeePollTab==="trash"?trash:committeePollTab==="open"?active:closed,total=Math.max(1,Math.ceil(list.length/8));
    committeePollPageNo=Math.max(1,Math.min(committeePollPageNo,total));
    const tabs=[["open","진행 중 ("+active.length+")"],["closed","마감 ("+closed.length+")"],...(manager?[["trash","휴지통"]]:[])];
    panel.replaceChildren(internalTabs(tabs,committeePollTab,k=>{const refreshTrash=k==="trash"||committeePollTab==="trash";committeePollTab=k;committeePollPageNo=1;if(refreshTrash)render();else draw();}),
     committeePollTab==="trash"?el("p",{class:"meta"},"위원장·부위원장만 볼 수 있어요. 삭제한 투표와 투표 기록을 복구할 수 있어요."):null,
     el("div",{class:"poll-list"},...(list.length?list.slice((committeePollPageNo-1)*8,committeePollPageNo*8).map(committeePollTab==="trash"?committeePollTrashCard:committeePollCard):[el("p",{class:"empty"},committeePollTab==="trash"?"삭제된 투표가 없어요.":committeePollTab==="open"?"진행 중인 투표가 없어요.":"마감된 투표가 없어요.") ])));
    if(total>1)panel.append(cnPager(committeePollPageNo,total,n=>{committeePollPageNo=n;draw();}));
   }
   draw();
  }catch(e){if(panel.isConnected)panel.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>render(),"btn small"));}
 });
}
const pollModes={single:"단일 선택",multiple:"복수 선택",ranked:"순위 선택"};
const pollRankCount=p=>Number(p.rank_count)===3?3:2;
const pollMultiMax=p=>Number(p.multiple_max)>0?Math.trunc(Number(p.multiple_max)):0;
const pollModeLabel=p=>pollMode(p)==="ranked"?"1~"+pollRankCount(p)+"순위":pollMode(p)==="multiple"&&pollMultiMax(p)?"복수 선택 · 최대 "+pollMultiMax(p)+"개":pollModes[pollMode(p)];
const pollRankScore=(o,p)=>o.rank_score!=null?Number(o.rank_score):5*Number(o.first_votes||0)+3*Number(o.second_votes||0)+(pollRankCount(p)===3?Number(o.third_votes||0):0);
const pollMode=p=>p.vote_mode||"single";
const pollIdentity=p=>p.anonymous!==false?"익명":"실명";
const pollMyChoices=p=>Array.isArray(p.my_choices)?p.my_choices:p.my_option!=null?[p.my_option]:[];
const pollPhoto=src=>typeof src==="string"&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)&&src.length<=280000?src:null;
function pollOptionPhoto(o){const src=pollPhoto(o.image_data);return src?el("img",{class:"poll-option-photo",src,alt:o.label+" 참고 사진",loading:"lazy"}):null;}
async function pollPreparePhoto(file){
 if(!file||!["image/jpeg","image/png","image/webp","image/gif","image/heic","image/heif"].includes(file.type))throw Error("JPG, PNG, WebP 등 사진 파일을 선택해 주세요.");
 if(file.size>10*1024*1024)throw Error("원본 사진은 10MB 이하로 선택해 주세요.");
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();
  await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error("사진을 열 수 없어요. JPG 또는 PNG 파일로 다시 선택해 주세요."));img.src=url;});
  if(!img.naturalWidth||!img.naturalHeight)throw Error("사진을 열 수 없어요.");
  const canvas=document.createElement("canvas"),g=canvas.getContext("2d");
  let scale=Math.min(1,960/Math.max(img.naturalWidth,img.naturalHeight));
  for(let i=0;i<7;i++){
   canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
   g.fillStyle="#fff";g.fillRect(0,0,canvas.width,canvas.height);g.drawImage(img,0,0,canvas.width,canvas.height);
   for(const q of [.86,.74,.62,.50]){const data=canvas.toDataURL("image/jpeg",q);if(pollPhoto(data))return data;}
   scale*=.75;
  }
  throw Error("사진을 압축하지 못했어요. 더 작은 사진을 선택해 주세요.");
 }finally{URL.revokeObjectURL(url);}
}
function committeePollForm(){
 if(!seesAllTeams())return;
 const title=input("text","",{required:true,maxLength:180,placeholder:"예: 대동제 의상 색상 투표"});
 const desc=el("textarea",{maxLength:5000,rows:3,placeholder:"선택 기준이나 참고할 내용을 작성해 주세요."});
 const deadline=input("datetime-local",localInput(new Date(Date.now()+86400000)),{required:true});
 const identity=select([["anonymous","익명 · 선택과 댓글 이름 비공개"],["named","실명 · 이름과 선택 내역 공개"]],"anonymous");
 const mode=select([["single","단일 선택"],["multiple","복수 선택"],["ranked2","순위 선택 · 1~2순위"],["ranked3","순위 선택 · 1~3순위"]],"single");
 const multiLimit=select([["0","제한 없음"],...Array.from({length:9},(_,i)=>[String(i+2),"최대 "+(i+2)+"개"])],"0");
 const multiField=field("복수 선택 최대 개수",multiLimit);
 const isRanked=()=>mode.value.startsWith("ranked"),rankCount=()=>mode.value==="ranked3"?3:2,multipleMax=()=>mode.value==="multiple"?Number(multiLimit.value):0,minOptions=()=>isRanked()?rankCount():Math.max(2,multipleMax());
 const options=el("div",{class:"form"}),entries=[];
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"투표 등록");
 const add=btn("+ 선택지 추가",()=>addOption(),"btn small");
 const modeHint=el("p",{class:"meta"}),optionHeading=el("strong",{},"선택지 · 2~10개");
 const explain=()=>{multiField.hidden=mode.value!=="multiple";multiField.style.display=multiField.hidden?"none":"";modeHint.textContent=isRanked()?"서로 다른 1~"+rankCount()+"순위를 선택해요. "+(rankCount()===3?"1순위 5점 · 2순위 3점 · 3순위 1점":"1순위 5점 · 2순위 3점")+"을 합산해요.":mode.value==="multiple"?(multipleMax()?"한 가지 이상, 최대 "+multipleMax()+"개 선택할 수 있어요.":"한 가지 이상, 원하는 만큼 선택할 수 있어요."):"한 가지 선택지만 선택할 수 있어요.";optionHeading.textContent="선택지 · "+minOptions()+"~10개";while(entries.length<minOptions())addOption();update();};
 mode.addEventListener("change",explain);multiLimit.addEventListener("change",explain);
 function update(){entries.forEach((entry,i)=>{entry.label.textContent="선택지 "+(i+1);entry.remove.disabled=entries.length<=minOptions();entry.control.setAttribute("aria-label","선택지 "+(i+1));entry.file.setAttribute("aria-label","선택지 "+(i+1)+" 사진");});add.disabled=entries.length>=10;save.disabled=entries.some(x=>x.pending);}
 function addOption(){
  if(entries.length>=10)return;
  const control=input("text","",{required:true,maxLength:200,placeholder:"선택지를 입력하세요."}),label=el("span"),file=input("file","",{accept:"image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif",class:"poll-photo-input"}),preview=el("div",{class:"poll-photo-preview"}),photoError=el("p",{class:"error",role:"alert"});
  const remove=btn("선택지 삭제",()=>{if(entries.length<=minOptions())return;entries.splice(entries.indexOf(entry),1);entry.row.remove();update();},"btn small");
  const clear=btn("사진 삭제",()=>{entry.token++;entry.pending=false;entry.image=null;file.value="";preview.replaceChildren();photoError.textContent="";update();},"btn small");
  const showPhoto=()=>{preview.replaceChildren(entry.image?el("img",{src:entry.image,alt:"선택지 사진 미리보기"}):null,entry.image?clear:null);};
  const row=el("div",{class:"poll-editor-option"},el("div",{class:"poll-editor-row"},el("label",{class:"field"},label,control),remove),el("label",{class:"field poll-photo-field"},el("span",{},"사진 첨부 · 선택 사항"),file),preview,photoError);
  const entry={row,control,label,remove,file,image:null,pending:false,token:0};
  file.addEventListener("change",async()=>{
   const selected=file.files?.[0];if(!selected)return;
   const token=++entry.token;entry.pending=true;photoError.textContent="사진을 준비하고 있어요.";update();
   try{const image=await pollPreparePhoto(selected);if(entry.token!==token)return;entry.image=image;photoError.textContent="";showPhoto();}
   catch(e){if(entry.token!==token)return;file.value="";photoError.textContent=errorText(e);}
   finally{if(entry.token===token){entry.pending=false;update();}}
  });
  entries.push(entry);options.append(row);update();
 }
 explain();
 dialog("새 투표 만들기",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";if(entries.some(x=>x.pending))return;save.disabled=true;
  try{
   const labels=entries.map(x=>x.control.value.trim());
   if(labels.length<minOptions()||labels.some(x=>!x)||new Set(labels.map(x=>x.toLowerCase())).size!==labels.length)throw Error("서로 다른 선택지를 "+minOptions()+"개 이상 입력해 주세요.");
   if(!title.value.trim())throw Error("투표 제목을 입력해 주세요.");
   const end=iso(deadline.value);if(!end||Date.parse(end)<=Date.now())throw Error("마감 일시는 현재보다 이후여야 해요.");
   const id=await internalRpc("portal_committee_poll_create_v3",{p_title:title.value.trim(),p_description:desc.value.trim(),p_options:labels,p_closes_at:end,p_mode:isRanked()?"ranked":mode.value,p_rank_count:rankCount(),p_multiple_max:multipleMax(),p_anonymous:identity.value==="anonymous",p_images:entries.map(x=>x.image)});
   committeePollTab="open";committeePollPageNo=1;closeModal();render();toast("투표를 등록했어요.");await committeePollDetails(id);
  }catch(ex){err.textContent=errorText(ex);}finally{update();}
 }},el("p",{class:"meta"},"전체 활성 위원이 참여하고, 마감 전 선택을 변경할 수 있어요. 투표 방식과 익명 여부는 등록 후 변경할 수 없어요."),
 field("투표 제목",title),field("설명 · 선택 사항",desc),field("마감 일시 · 한국 시간",deadline),field("익명 / 실명",identity),
 el("p",{class:"meta"},"익명 투표는 위원에게 개별 투표와 댓글 작성자 이름을 공개하지 않아요. 실명은 댓글 이름과 마감 후 투표 내역이 공개돼요."),
 field("선택 방식",mode),multiField,modeHint,optionHeading,el("p",{class:"meta"},"선택지마다 사진 한 장을 첨부할 수 있어요. 원본 10MB 이하, 자동 압축."),options,add,err,save,btn("취소",closeModal)),true);
}
function committeePollComments(p){
 const comments=p.comments||[],mine=pollMyChoices(p),list=el("div",{class:"poll-comments-list"});
 const section=el("section",{class:"poll-comments"},el("h3",{},"의견 · "+comments.length),el("p",{class:"meta"},pollIdentity(p)+" 댓글 · 투표 참여 후 의견을 남길 수 있어요."),list);
 for(const c of comments){
  const remove=c.mine?btn("삭제",()=>dialog("내 의견 삭제",el("div",{class:"form"},el("p",{},"이 의견을 삭제할까요?"),btn("삭제",()=>run(async()=>{await internalRpc("portal_committee_poll_delete_comment",{p_id:c.id});await committeePollDetails(p.id);}),"btn danger"),btn("돌아가기",()=>run(()=>committeePollDetails(p.id)))),true),"btn small"):null;
  list.append(el("article",{class:"poll-comment"},el("div",{class:"row between"},el("strong",{},c.name+(c.mine?" · 나":"")),remove),el("p",{class:"poll-comment-body"},c.body),el("small",{class:"meta"},committeePollDate(c.created_at))));
 }
 if(!comments.length)list.append(el("p",{class:"empty"},"아직 등록된 의견이 없어요."));
 if(mine.length){
  const body=el("textarea",{rows:3,maxLength:1500,required:true,placeholder:"투표에 대한 의견을 남겨 주세요."}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"의견 등록");
  section.append(el("form",{class:"form",onsubmit:async e=>{e.preventDefault();err.textContent="";save.disabled=true;try{if(!body.value.trim())throw Error("의견을 입력해 주세요.");await internalRpc("portal_committee_poll_comment",{p_id:p.id,p_body:body.value.trim()});await committeePollDetails(p.id);toast("의견을 남겼어요.");}catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}}},field("내 의견",body),err,save));
 }
 return section;
}
async function committeePollDetails(id){
 const p=await internalRpc("portal_committee_poll_detail",{p_id:id});
 if(page!=="polls"||!me||!p)return;
 const open=committeePollIsOpen(p),total=Number(p.participants||0),mode=pollMode(p),rankCount=pollRankCount(p),multiMax=pollMultiMax(p),mine=pollMyChoices(p),opts=p.options||[];
 const intro=el("div",{class:"form"},el("div",{class:"row between"},el("span",{class:"pill "+(open?"doing":"cancelled")},open?"진행 중":"마감"),el("span",{class:"meta"},total+"명 참여")),
  el("h3",{},p.title),el("div",{class:"row"},el("span",{class:"pill"},pollIdentity(p)),el("span",{class:"pill"},pollModeLabel(p))),p.description?el("p",{class:"poll-description"},p.description):null,el("p",{class:"meta"},(open?"마감 예정 · ":"마감 · ")+committeePollDate(committeePollEnd(p))));
 if(!open){
  const pct=n=>total?100*n/total:0,bar=n=>el("div",{class:"poll-result-track","aria-hidden":"true"},el("span",{style:{width:Math.max(0,Math.min(100,pct(n)))+"%"}}));
  const ranked=mode==="ranked",sorted=ranked?[...opts].sort((a,b)=>pollRankScore(b,p)-pollRankScore(a,p)||a.option_no-b.option_no):opts;
  const options=el("div",{class:"poll-options"},...sorted.map(o=>{
   const votes=Number(o.votes||0),score=ranked?pollRankScore(o,p):0,position=ranked&&total?sorted.findIndex(x=>pollRankScore(x,p)===score)+1:0;
   const own=mine.includes(o.option_no)?ranked?" · 내 "+(mine.indexOf(o.option_no)+1)+"순위":" · 내 선택":"";
   return el("div",{class:"poll-result"},pollOptionPhoto(o),el("div",{class:"poll-result-label"},el("strong",{},position?position+"위 · ":"",o.label,own),ranked?el("strong",{class:"poll-score"},score+"점"):el("small",{class:"meta"},votes+"표 · "+pct(votes).toFixed(1).replace(/\.0$/,"")+"%")),
    bar(ranked?score/5:votes));
  }));
  const named=p.anonymous===false?el("details",{class:"poll-named-results"},el("summary",{},"실명 투표 내역 ("+total+"명)"),...(p.named_ballots||[]).map(b=>el("div",{class:"poll-named-ballot"},el("strong",{},b.name),el("span",{},(b.choices||[]).map((n,i)=>(mode==="ranked"?(i+1)+"순위: ":"")+(opts.find(o=>o.option_no===n)?.label||"선택지")).join(" · "))))):null;
  dialog("투표 결과",el("div",{class:"form"},intro,options,el("p",{class:"meta"},(mode==="multiple"?"복수 선택은 참여자 수 기준으로 집계하여 합계가 100%를 넘을 수 있어요. ":mode==="ranked"?(rankCount===3?"1순위 5점 · 2순위 3점 · 3순위 1점":"1순위 5점 · 2순위 3점")+"을 합산한 최종 결과예요. 동점은 같은 순위로 표시해요. ":"")+(p.anonymous===false?"실명 투표 내역은 위원들에게 공개돼요.":"개별 위원의 선택 내용은 공개하지 않아요.")),named,committeePollComments(p),committeePollDeleteButton(p),btn("닫기",closeModal)),true);return;
 }
 const controls=[];
 let selection;
 if(mode==="ranked"){
  const noOption=[["","선택해 주세요"],...opts.map(o=>[String(o.option_no),o.label])];
  controls.push(...Array.from({length:rankCount},(_,i)=>select(noOption,mine[i]!=null?String(mine[i]):"",{required:true})));
  const gallery=el("div",{class:"poll-rank-gallery"},...opts.map(o=>el("div",{class:"poll-rank-option"},pollOptionPhoto(o),el("strong",{},o.label))));
  selection=el("div",{class:"form"},gallery,...controls.map((control,i)=>field((i+1)+"순위",control)));
 }else{
  const choices=opts.map(o=>({o,control:input(mode==="multiple"?"checkbox":"radio",String(o.option_no),{name:"committee-poll-choice",required:mode==="single",checked:mine.includes(o.option_no)})}));
  controls.push(...choices.map(x=>x.control));
  if(mode==="multiple"&&multiMax){
   const syncLimit=()=>{const count=controls.filter(c=>c.checked).length;for(const c of controls)c.disabled=!c.checked&&count>=multiMax;};
   for(const c of controls)c.addEventListener("change",syncLimit);syncLimit();
  }
  selection=el("div",{class:"poll-options"},...choices.map(({o,control})=>el("label",{class:"poll-choice"},control,el("span",{class:"poll-choice-content"},pollOptionPhoto(o),el("strong",{},o.label)))));
 }
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},mine.length?"선택 변경":"투표하기");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";save.disabled=true;
  try{
   const selected=mode==="ranked"?controls.map(c=>Number(c.value)):controls.filter(c=>c.checked).map(c=>Number(c.value));
   if(!selected.length||selected.some(n=>!n))throw Error("선택지를 골라 주세요.");
   if(mode==="ranked"&&selected.length!==rankCount)throw Error(rankCount+"순위까지 모두 선택해 주세요.");
   if(mode==="multiple"&&multiMax&&selected.length>multiMax)throw Error("최대 "+multiMax+"개까지 선택할 수 있어요.");
   if(new Set(selected).size!==selected.length)throw Error("각 순위는 서로 다른 선택지로 골라 주세요.");
   await internalRpc("portal_committee_poll_vote_v2",{p_id:p.id,p_choices:selected});closeModal();render();await committeePollDetails(p.id);toast("투표를 저장했어요.");
  }catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}
 }},mine.length?el("p",{class:"meta"},"이미 참여했어요. 마감 전에는 선택을 바꿀 수 있어요."):el("p",{class:"meta"},mode==="ranked"?"서로 다른 선택지로 1~"+rankCount+"순위를 선택해 주세요.":mode==="multiple"?(multiMax?"최대 "+multiMax+"개까지 선택할 수 있어요.":"원하는 선택지를 하나 이상 골라 주세요."):"한 가지 선택지를 골라 주세요."),selection,err,save,el("p",{class:"meta"},"선택지별 득표 결과는 마감 후 공개돼요."));
 dialog("투표 참여",el("div",{class:"form"},intro,form,committeePollComments(p),p.can_manage&&seesAllTeams()?btn("투표 조기 마감",()=>committeePollCloseForm(p),"btn danger"):null,committeePollDeleteButton(p),btn("닫기",closeModal)),true);
}
function committeePollDeleteButton(p){
 return p.can_manage&&seesAllTeams()?btn("투표 삭제",()=>committeePollDeleteForm(p),"btn danger"):null;
}
function committeePollDeleteForm(p){
 if(!seesAllTeams()||!p.can_manage)return;
 const err=el("p",{class:"error",role:"alert"}),remove=btn("삭제하기",async()=>{
  if(remove.disabled)return;remove.disabled=true;err.textContent="";
  try{
   await internalRpc("portal_committee_poll_delete",{p_id:p.id});
   committeePollPageNo=1;closeModal();render();toast("투표를 삭제했어요. 휴지통에서 복구할 수 있어요.");
  }catch(e){err.textContent=errorText(e);remove.disabled=false;}
 },"btn danger");
 dialog("투표 삭제",el("div",{class:"form"},el("strong",{},p.title),el("p",{},"투표와 결과가 위원들의 목록에서 사라지고 더 이상 참여할 수 없어요. 투표 기록과 의견은 휴지통에 보관돼요."),err,remove,btn("취소",()=>run(()=>committeePollDetails(p.id)))),true);
}
function committeePollTrashCard(p){
 return el("article",{class:"internal-notice-item poll-card"},el("div",{class:"internal-title-row"},el("span",{class:"pill cancelled"},"삭제됨"),el("span",{class:"meta"},committeePollDate(p.deleted_at))),
  el("strong",{},p.title),el("span",{class:"meta"},pollIdentity(p)+" · "+pollModeLabel(p)+" · "+Number(p.participants||0)+"명 참여"),
  btn("복구",()=>committeePollRestoreForm(p),"btn small"));
}
function committeePollRestoreForm(p){
 if(!seesAllTeams())return;
 const err=el("p",{class:"error",role:"alert"}),restore=btn("복구하기",async()=>{
  if(restore.disabled)return;restore.disabled=true;err.textContent="";
  try{
   const reopened=await internalRpc("portal_committee_poll_restore",{p_id:p.id});
   committeePollTab=reopened===true?"open":"closed";committeePollPageNo=1;closeModal();render();toast("투표를 복구했어요.");
  }catch(e){err.textContent=errorText(e);restore.disabled=false;}
 },"btn primary");
 dialog("투표 복구",el("div",{class:"form"},el("strong",{},p.title),el("p",{},"투표, 참여 기록과 의견이 복구돼요. 종료되지 않았고 마감 시간이 남았다면 진행 중인 투표로 다시 표시돼요."),err,restore,btn("취소",closeModal)),true);
}
function committeePollCloseForm(p){
 if(!seesAllTeams()||!p.can_manage||!p.open)return;
 const err=el("p",{class:"error",role:"alert"}),close=btn("마감하기",()=>run(async()=>{
  close.disabled=true;err.textContent="";
  try{await internalRpc("portal_committee_poll_close",{p_id:p.id});committeePollTab="closed";committeePollPageNo=1;closeModal();render();await committeePollDetails(p.id);toast("투표를 마감했어요.");}
  catch(e){err.textContent=errorText(e);close.disabled=false;}
 }),"btn danger");
 dialog("투표 마감",el("div",{class:"form"},el("strong",{},p.title),el("p",{},"지금 마감하면 더 이상 투표하거나 선택을 변경할 수 없으며, 집계된 결과가 위원들에게 공개돼요."),err,close,btn("돌아가기",()=>run(()=>committeePollDetails(p.id)))),true);
}

function noticePage(main){
 header(main,"공지사항","위원회 전체와 소속 팀의 공지를 확인하세요.",noticeWriter()?[btn("+ 공지 작성",()=>noticeForm(),"btn primary")]:[]);
 const panel=el("section",{class:"panel section internal-panel"},el("p",{class:"meta"},"공지사항을 불러오는 중이에요."));main.append(panel);
 run(async()=>{try{const rows=await internalRpc("portal_notice_list");if(!panel.isConnected)return;noticeRows=rows||[];drawNotices(panel);}catch(e){if(panel.isConnected)panel.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>render()));}});
}
function internalTabs(options,current,fn){
 return el("div",{class:"internal-tabs"},...options.map(([key,label])=>el("button",{type:"button",class:"internal-tab"+(current===key?" active":""),"aria-pressed":String(current===key),onclick:()=>fn(key)},label)));
}
function noticeListItem(n){
 const pinned=n.pin_style&&n.pin_style!=="none";
 return el("button",{type:"button",class:"internal-notice-item"+(pinned?" pinned pin-"+n.pin_style:""),onclick:()=>noticeDetails(n)},el("div",{class:"internal-title-row"},el("div",{class:"row"},pinned?el("span",{class:"notice-pin-mark"},"📌 고정"):null,el("span",{class:"pill "+(n.scope==="all"?"doing":"")},noticeScopeLabel(n))),el("span",{class:"meta"},fmt(n.created_at))),el("strong",{},n.title),el("span",{class:"meta"},(n.author_name||member(n.author_id))+" · "+(n.scope==="all"?"위원장단":team(n.team_id))));
}
function drawNotices(panel){
 const rows=noticeRows.filter(n=>noticeTab==="all"||n.scope===(noticeTab==="all-scope"?"all":noticeTab));
 const pinned=rows.filter(n=>n.pin_style&&n.pin_style!=="none"),regular=rows.filter(n=>!n.pin_style||n.pin_style==="none");
 const pages=Math.max(1,Math.ceil(regular.length/10));noticePageNo=Math.min(noticePageNo,pages);
 panel.replaceChildren(internalTabs([["all","모든 공지"],["all-scope","전체 공지"],["team",seesAllTeams()?"팀별 공지":"우리 팀 공지"]],noticeTab,k=>{noticeTab=k;noticePageNo=1;drawNotices(panel);}),
 el("div",{class:"row between sectionhead"},el("h2",{},noticeTab==="all-scope"?"전체 공지":noticeTab==="team"?"팀별 공지":"공지 목록"),el("span",{class:"meta"},rows.length+"건")));
 if(pinned.length)panel.append(el("div",{class:"pinned-notice-list"},...pinned.map(noticeListItem)));
 panel.append(el("div",{class:"internal-list"},...(regular.length?regular.slice((noticePageNo-1)*10,noticePageNo*10).map(noticeListItem):!pinned.length?[el("p",{class:"empty"},"등록된 공지가 없어요.")]:[])));
 if(pages>1)panel.append(cnPager(noticePageNo,pages,p=>{noticePageNo=p;drawNotices(panel);}));
}
function noticeDetails(n){
 const body=el("div",{class:"form"},el("div",{class:"row between"},el("span",{class:"pill doing"},noticeScopeLabel(n)),el("span",{class:"meta"},fmt(n.created_at))),n.pin_style&&n.pin_style!=="none"?el("div",{class:"notice-pin-label pin-"+n.pin_style},"📌 상단 고정 공지"):null,el("h3",{class:"internal-notice-title"},n.title),el("span",{class:"meta"},"작성자 · "+(n.author_name||member(n.author_id))),
  richRender(n.body,"internal-notice-body detailtext"),assetPanel("notice",n.id,false,n.links||[]));
 if(n.can_edit)body.append(el("div",{class:"actions"},btn("공지 수정",()=>noticeForm(n)),btn("공지 삭제",()=>noticeDelete(n),"btn danger")));
 dialog("공지사항 상세",body,true);
}
function noticeDelete(n){
 dialog("공지 삭제",el("div",{class:"form"},el("strong",{},n.title),el("p",{},"삭제한 공지는 복구할 수 없어요."),btn("삭제하기",()=>run(async()=>{await internalRpc("portal_notice_delete",{p_id:n.id});closeModal();render();toast("공지를 삭제했어요.");}),"btn danger"),btn("취소",()=>noticeDetails(n))),true);
}
function noticeForm(n=null){
 if(!noticeWriter())return;
 const scope=seesAllTeams()?"all":"team",title=input("text",n?.title||"",{required:true,maxLength:180,placeholder:"공지 제목"}),
 body=richInput(n?.body||"",{maxLength:15000,placeholder:"안내할 내용, 일정, 준비사항 등을 작성해 주세요."}),
 assets=assetEditor("notice",n?.id,n?.links||[]),pinStyle=select([["none","고정 안 함"],["yellow","📌 노란색 상단 고정"],["red","📌 빨간색 상단 고정"]],n?.pin_style||"none"),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},n?"수정 저장":"공지 등록");
 let savedId=n?.id||null;
 dialog(n?"공지 수정":"새 공지 작성",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{await assets.ready;const urls=assets.urls();if(urls.length>8||urls.some(x=>!/^https?:\/\/[^\s]+$/i.test(x)))throw Error("올바른 링크를 최대 8개 입력해 주세요.");
   savedId=await internalRpc("portal_notice_save_pinned",{p_id:savedId,p_scope:n?.scope||scope,p_title:title.value.trim(),p_body:body.value.trim(),p_links:urls,p_pin_style:pinStyle.value});
   await assets.save(savedId);closeModal();noticeTab="all";noticePageNo=1;render();toast("공지를 저장했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("div",{class:"internal-visibility"},el("strong",{},scope==="all"?"전체 위원 공개":team(me.team_id)+" 전용"),el("p",{class:"meta"},scope==="all"?"모든 활성 위원이 볼 수 있어요.":"소속 팀 위원 및 위원장·부위원장만 열람할 수 있어요.")),field("제목",title),field("내용",body),field("상단 고정 · 강조 배경색",pinStyle),assets.node,err,save,btn("취소",closeModal)),true);
}
const attendanceStateLabels={present:"출석",late:"지각",excused:"사유 결석",absent:"미출석",waiting:"미인증"};
const attendanceStateClass={present:"done",late:"review",excused:"doing",absent:"cancelled",waiting:"todo"};
const attendanceCanStart=()=>attTab==="full"||attTab==="leaders"?seesAllTeams():attendanceManager();
let attSummaryRows=[],attSummaryQuery="",attSummaryTeam="";
function attendancePage(main){
 header(main,"출석","회의 출석과 출석률을 확인하고 관리하세요.",attTab!=="summary"&&attendanceCanStart()?[btn("+ 출석 시작",()=>attendanceStartForm(),"btn primary")]:[]);
 main.append(internalTabs([["team","팀회의"],["leaders","팀장단 회의"],["full","전체회의"],["summary","종합"]],attTab,id=>{attTab=id;attPageNo=1;render();}));
 const panel=el("section",{class:"panel section internal-panel"},el("p",{class:"meta"},"출석 현황을 불러오는 중이에요."));main.append(panel);
 run(async()=>{try{if(attTab==="summary"){const rows=await internalRpc("portal_attendance_summary");if(!panel.isConnected)return;attSummaryRows=rows||[];drawAttendanceSummary(panel);}else{const rows=await internalRpc("portal_attendance_list");if(!panel.isConnected)return;attRows=rows||[];drawAttendance(panel);}}catch(e){if(panel.isConnected)panel.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>render()));}});
}
function attendanceStatus(n){
 if(n.eligible)return [attendanceStateLabels[n.status]||(n.checked_at?"출석":attendanceOpen(n)?"미인증":"미출석"),attendanceStateClass[n.status]||(n.checked_at?"done":attendanceOpen(n)?"todo":"cancelled")];
 return attendanceOpen(n)?["진행 중","doing"]:["종료","cancelled"];
}
function attendanceCard(n){
 const [label,cls]=attendanceStatus(n),active=attendanceOpen(n);
 return el("article",{class:"attendance-card"+(active?" open":"")},
  el("div",{class:"row between"},el("span",{class:"pill "+(n.scope==="all"?"doing":"")},attScopeLabel(n)),el("span",{class:"pill "+cls},label)),el("h3",{},n.title),el("p",{class:"meta"},"시작 "+fmt(n.started_at)+" · "+(active?"인증 마감 "+fmt(n.expires_at):"종료 "+fmt(n.closed_at||n.expires_at))),
  n.checked_at?el("p",{class:"att-confirmed"},"최초 인증 · "+fmt(n.checked_at)):null,n.eligible&&n.reason?el("p",{class:"meta"},"사유 · "+n.reason):null,
  el("div",{class:"actions"},active&&n.eligible&&!n.checked_at&&(!n.status||n.status==="waiting")?btn("4자리 코드 입력",()=>attendanceCheckForm(n),"btn primary"):null,n.manage?btn(active?"인증 코드 · 출석 명단":"출석 명단 · 상태 변경",()=>run(()=>attendanceDetails(n.id)),"btn"):null,
   n.manage&&attendanceDeleteAllowed(n)?btn("회의 삭제",()=>attendanceDeleteConfirm(n),"btn danger"):null));
}
function drawAttendance(panel){
 const visible=attRows.filter(n=>n.scope===(attTab==="full"?"all":attTab==="leaders"?"leaders":"team"));
 const openRows=visible.filter(attendanceOpen),closedRows=visible.filter(n=>!attendanceOpen(n)),pages=Math.max(1,Math.ceil(closedRows.length/8));attPageNo=Math.min(attPageNo,pages);
 panel.replaceChildren(...[el("div",{class:"row between sectionhead"},el("h2",{},"진행 중인 "+(attTab==="full"?"전체회의":attTab==="leaders"?"팀장단회의":"팀회의")+" 출석"),el("span",{class:"meta"},openRows.length+"건")),el("div",{class:"attendance-grid"},...(openRows.length?openRows.map(attendanceCard):[el("div",{class:"empty"},"현재 열린 출석이 없어요. 회의 진행자가 출석을 시작한 뒤 새로고침해 주세요.")])),
 el("div",{class:"row between sectionhead att-history-heading"},el("h2",{},"이전 출석 기록"),el("span",{class:"meta"},closedRows.length+"건")),el("div",{class:"attendance-grid"},...(closedRows.length?closedRows.slice((attPageNo-1)*8,attPageNo*8).map(attendanceCard):[el("div",{class:"empty"},"아직 종료된 출석 기록이 없어요.")])),pages>1?cnPager(attPageNo,pages,p=>{attPageNo=p;drawAttendance(panel);}):null].filter(Boolean));
}
function attendanceStartForm(){
 if(!attendanceCanStart())return;
 const scopes=seesAllTeams()?[["all","전체회의"],["leaders","팀장단회의"],["team","팀회의"]]:[["team","팀회의"]];
 const type=select(scopes,seesAllTeams()&&attTab==="full"?"all":seesAllTeams()&&attTab==="leaders"?"leaders":"team"),options=teams.filter(t=>!["chair","vice"].includes(t.id)&&(seesAllTeams()||requestTeamMember(t.id,me.team_id))).map(t=>[t.id,team(t.id)]);
 const target=select(options,seesAllTeams()?options[0]?.[0]:me.team_id),targetField=field("참석 대상 팀",target),title=input("text","",{required:true,maxLength:180,placeholder:"예: 1월 1주차 정기회의"});
 const duration=select([["5","5분"],["10","10분"],["15","15분"]],"10"),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"출석 시작 · 코드 생성");
 const update=()=>{targetField.hidden=type.value!=="team";title.placeholder=type.value==="all"?"예: 제1차 전체회의":type.value==="leaders"?"예: 제1차 팀장단회의":"예: 1월 1주차 정기회의";};type.addEventListener("change",update);update();
 dialog("회의 출석 시작",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{const id=await internalRpc("portal_attendance_start",{p_scope:type.value,p_team:type.value==="team"?target.value:null,p_title:title.value.trim(),p_minutes:Number(duration.value)});closeModal();attTab=type.value==="all"?"full":type.value;render();await attendanceDetails(id);}
  catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("회의 구분",type),targetField,field("회의명",title),field("인증 시간",duration),el("div",{class:"internal-visibility"},el("strong",{},"실제 회의 중에만 시작해 주세요."),el("p",{class:"meta"},"전체회의·팀장단회의는 위원장·부위원장이 시작할 수 있어요. 팀장단회의 출석 대상은 위원장·부위원장·팀장이에요.")),err,save,btn("닫기",closeModal)));
}
function attendanceCheckForm(n){
 const code=input("text","",{inputMode:"numeric",required:true,pattern:"[0-9]{4}",maxLength:4,autocomplete:"off",placeholder:"0000","aria-label":"회의 출석 인증번호"}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"출석 완료하기");
 code.className="attendance-pin-input";code.addEventListener("input",()=>{code.value=code.value.replace(/\D/g,"").slice(0,4);});
 dialog("출석 인증",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{if(!/^\d{4}$/.test(code.value))throw Error("4자리 숫자를 입력해 주세요.");const r=await internalRpc("portal_attendance_check",{p_id:n.id,p_code:code.value});
   if(["ok","already"].includes(r.status)){closeModal();render();toast("✓ 출석 완료!");return;}
   err.textContent=r.status==="wrong"?"인증번호가 맞지 않아요. 남은 시도 "+r.remaining+"회":r.status==="locked"?"인증 시도 횟수를 초과했어요. 진행자에게 문의해 주세요.":r.status==="closed"?"인증 시간이 종료됐어요.": "4자리 숫자를 확인해 주세요.";code.value="";code.focus();
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("strong",{},n.title),el("p",{class:"meta"},attScopeLabel(n)+" · "+fmt(n.expires_at)+"까지"),el("p",{},"진행자가 안내한 출석 코드를 입력해 주세요."),code,err,save,btn("닫기",closeModal)));
}
async function attendanceDetails(id){
 const n=await internalRpc("portal_attendance_detail",{p_id:id}),active=attendanceOpen(n);
 const count=status=>n.roster.filter(r=>r.status===status).length;
 const roster=el("div",{class:"att-roster"},...n.roster.map(r=>el("div",{class:"att-person"},el("div",{class:"att-person-info"},el("strong",{},r.name),el("p",{class:"meta"},team(r.team_id)),r.reason?el("p",{class:"meta detailtext"},"사유 · "+r.reason):null,r.adjusted_at?el("p",{class:"meta"},"정정 "+fmt(r.adjusted_at)+" · "+member(r.adjusted_by)):null),el("div",{class:"att-person-status"},el("span",{class:"pill "+(attendanceStateClass[r.status]||"todo")},attendanceStateLabels[r.status]||"미인증"),r.checked_at?el("span",{class:"meta"},"인증 "+fmt(r.checked_at)):null,!active?btn("상태 변경",()=>attendanceAdjustForm(n,r),"btn small"):null))));
 const stats=[[n.roster.length,"대상"],[count("present"),"출석"],[count("late"),"지각"],[count("excused"),"사유 결석"],[count(active?"waiting":"absent"),active?"미인증":"미출석"]];
 const body=el("div",{class:"form attendance-detail"},el("strong",{},n.title),el("p",{class:"meta"},attScopeLabel(n)+" · "+fmt(n.started_at)),
  active?el("div",{class:"attendance-code-box"},el("p",{},"회의 참석자에게 안내할 4자리 코드"),el("div",{class:"attendance-code","aria-label":"출석 인증 코드"},n.code),el("p",{class:"meta"},fmt(n.expires_at)+"까지 · 관리자 전용")):el("div",{class:"internal-visibility"},el("strong",{},"출석 인증 종료"),el("p",{class:"meta"},fmt(n.closed_at||n.expires_at)+" · 출석 상태 정정 가능")),
  el("div",{class:"att-summary att-summary-five"},...stats.map(([num,label])=>el("div",{},el("strong",{},num),el("span",{class:"meta"},label)))),
  el("div",{class:"actions"},btn("↻ 명단 새로고침",()=>run(()=>attendanceDetails(id)),"btn"),active?btn("출석 종료",()=>attendanceCloseConfirm(n),"btn danger"):null,
   attendanceDeleteAllowed(n)?btn("회의 삭제",()=>attendanceDeleteConfirm(n),"btn danger"):null),el("h3",{},"출석 명단"),roster);
 dialog("출석 관리",body);
}
function attendanceAdjustForm(n,r){
 const status=select([["present","출석"],["late","지각"],["excused","사유 결석"],["absent","미출석"]],r.status==="waiting"?"absent":r.status||"absent");
 const reason=el("textarea",{value:r.reason||"",maxLength:1000,rows:4,placeholder:"예: 수업 일정, 질병, 공결 등"}),hint=el("p",{class:"meta"}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"출석 상태 저장");
 const update=()=>{reason.required=status.value==="excused";hint.textContent=status.value==="excused"?"사유 결석의 사유는 필수입니다.":"필요한 경우 정정 사유를 남겨 주세요.";};status.addEventListener("change",update);update();
 dialog("출석 상태 정정",el("form",{class:"form",onsubmit:async e=>{e.preventDefault();save.disabled=true;err.textContent="";try{if(status.value==="excused"&&!reason.value.trim())throw Error("사유 결석 사유를 입력해 주세요.");await internalRpc("portal_attendance_adjust",{p_id:n.id,p_member:r.member_id,p_status:status.value,p_reason:reason.value.trim()});toast("출석 상태를 수정했어요.");closeModal();render();await attendanceDetails(n.id);}catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}}},
 el("div",{class:"internal-visibility"},el("strong",{},r.name+" · "+team(r.team_id)),el("p",{class:"meta"},n.title+(r.checked_at?" · 최초 인증 "+fmt(r.checked_at):" · 최초 인증 없음"))),
 field("출석 상태",status),field("정정·결석 사유",reason),hint,err,save,btn("돌아가기",()=>run(()=>attendanceDetails(n.id)))));
}
function attendanceDeleteAllowed(n){return seesAllTeams()||(me?.job_title==="team_lead"&&n.scope==="team"&&requestTeamMember(n.team_id,me.team_id));}
function attendanceDeleteConfirm(n){
 if(!attendanceDeleteAllowed(n))return;
 const err=el("p",{class:"error",role:"alert"});
 const del=btn("회의와 출석 기록 삭제",()=>run(async()=>{
  del.disabled=true;try{await internalRpc("portal_attendance_delete",{p_id:n.id});closeModal();render();toast("회의 출석 기록을 삭제했어요.");}
  catch(e){err.textContent=errorText(e);del.disabled=false;}
 }),"btn danger");
 dialog("회의 삭제",el("div",{class:"form"},el("strong",{},n.title),el("p",{},"이 회의의 출석 명단과 정정 기록도 함께 삭제되며 복구할 수 없어요. 삭제한 회의는 출석률 집계에서 제외돼요."),err,del,btn("취소",closeModal)));
}
function attendanceCloseConfirm(n){
 dialog("출석 종료",el("div",{class:"form"},el("strong",{},n.title),el("p",{},"종료하면 이 코드로 더 이상 출석할 수 없어요. 이후 지각·사유 결석 등 출석 상태를 정정할 수 있습니다."),btn("출석 종료하기",()=>run(async()=>{await internalRpc("portal_attendance_close",{p_id:n.id});closeModal();render();await attendanceDetails(n.id);toast("출석을 종료했어요.");}),"btn danger"),btn("계속 진행",()=>run(()=>attendanceDetails(n.id)))));
}
const attendancePercent=s=>s?.rate==null?"—":Number(s.rate).toFixed(1).replace(/\.0$/,"")+"%";
function attStatsCard(title,s){
 return el("div",{class:"att-rate-card"},el("span",{class:"meta"},title),el("strong",{class:"att-rate"},attendancePercent(s)),
  el("div",{class:"att-rate-track"},el("span",{style:{width:(s?.rate??0)+"%"}})),
  el("p",{class:"meta"},s?.eligible?String((s.present||0)+(s.late||0))+" / "+s.eligible+"회": "집계할 회의 없음"),
  el("div",{class:"att-count-line"},...[[s?.present||0,"출석"],[s?.late||0,"지각"],[s?.excused||0,"사유 결석"],[s?.absent||0,"미출석"]].map(([v,k])=>el("span",{},k+" "+v))));
}
function drawAttendanceSummary(panel){
 const mine=attSummaryRows.find(r=>r.own),others=attSummaryRows.filter(r=>!r.own);
 panel.replaceChildren(el("h2",{},"내 출석률"),el("p",{class:"meta"},"종료된 회의 기준 · 지각은 출석에 포함, 사유 결석은 분모에서 제외"),
  el("div",{class:"att-rate-grid"},attStatsCard("팀회의 출석률",mine?.team),attStatsCard("전체회의 출석률",mine?.full),["chair","vice","team_lead"].includes(me.job_title)?attStatsCard("팀장단회의 출석률",mine?.leaders):null));
 if(!others.length)return;
 const visible=others.filter(r=>(!attSummaryTeam||teamFilterMatches(r.team_id,attSummaryTeam))&&(!attSummaryQuery||[r.name,team(r.team_id),jobLabel(r.job_title)].join(" ").toLowerCase().includes(attSummaryQuery.toLowerCase())));
 const search=input("search",attSummaryQuery,{placeholder:"위원 이름 또는 소속 검색","aria-label":"위원 검색"}),filters=el("form",{class:"cn-search",onsubmit:e=>{e.preventDefault();attSummaryQuery=search.value.trim();drawAttendanceSummary(panel);}},search,el("button",{type:"submit",class:"btn small"},"검색"));
 const teamChoices=teamOptions().filter(([id])=>others.some(r=>teamFilterMatches(r.team_id,id)));
 panel.append(el("div",{class:"row between sectionhead att-history-heading"},el("h2",{},seesAllTeams()?"전체 위원 출석률":"소속 팀 출석률"),el("span",{class:"meta"},visible.length+"명")),el("div",{class:"cn-filter-row"},select([["","모든 소속"],...teamChoices],attSummaryTeam,{onchange:e=>{attSummaryTeam=e.target.value;drawAttendanceSummary(panel);}}),filters),
  el("div",{class:"att-report-list"},...(visible.length?visible.map(r=>el("div",{class:"att-report-row"},el("div",{class:"att-report-name"},el("strong",{},r.name),el("span",{class:"meta"},team(r.team_id)+" · "+jobLabel(r.job_title))),el("div",{class:"att-report-rates"},attStatsCard("팀회의",r.team),r.full?attStatsCard("전체회의",r.full):null,r.leaders&&["chair","vice","team_lead"].includes(r.job_title)?attStatsCard("팀장단회의",r.leaders):null))):[el("p",{class:"empty"},"검색 결과가 없어요.")])));
}

function taskPage(main){
 if(!leadershipTaskRole(me))taskMode="team";
 const leader=taskMode==="leaders";
 if(!leader&&["done","cancelled"].includes(filterStatus))filterStatus="";
 header(main,"팀별 업무",leader?"위원장·부위원장·팀장만 볼 수 있는 비공개 업무입니다.":"우리 팀의 담당 업무와 진행 상황을 확인하세요.",[btn("팀공간",()=>go("space")),btn(leader?"+ 팀장단 업무 등록":"+ 업무 등록",()=>editForm(null,"task","",leader),"btn primary")]);
 if(leadershipTaskRole(me))main.append(internalTabs([["team","팀별 업무"],["leaders","팀장단 🔒"]],taskMode,id=>{taskMode=id;filterTeam="";filterStatus="";leadAssigneeFilter="";render();}));
 if(!leader&&ownParent())main.append(el("div",{class:"internal-visibility task-private"},el("strong",{},team(ownParent())+" 전체 소속"),el("p",{class:"meta"},"내 파트 업무와 홍보디자인팀 공통 업무를 함께 볼 수 있어요. 등록할 때 공통 또는 소속 파트를 선택해 주세요.")));
 if(leader)main.append(el("div",{class:"internal-visibility task-private"},el("strong",{},"🔒 팀장단 전용"),el("p",{class:"meta"},"위원장·부위원장·팀장만 열람하고 담당 위원을 직접 지정할 수 있어요. 팀별 업무와 별도로 관리됩니다.")));
 const available=leader?teamOptions():seesAllTeams()?taskTeamOptions():myTeamOptions();
 const ts=leader?select([["","모든 담당 위원"],...leadershipPeople().map(m=>[m.id,m.name+" · "+jobLabel(m.job_title)+" · "+team(m.team_id)])],leadAssigneeFilter,{onchange:e=>{leadAssigneeFilter=e.target.value;render();}}):select([["","모든 팀"],...available],filterTeam,{onchange:e=>{filterTeam=e.target.value;render();}}),st=select([["","모든 상태"],...Object.entries(statuses).filter(([id])=>leader||!["done","cancelled"].includes(id))],filterStatus,{onchange:e=>{filterStatus=e.target.value;render();}});
 main.append(el("div",{class:"filters"},ts,st));
 const rs=records.filter(r=>r.kind==="task"&&isLeadershipTask(r)===leader&&(leader?(!leadAssigneeFilter||r.assignee_id===leadAssigneeFilter):taskTeamMatches(r.team_id,filterTeam))&&(!filterStatus||r.status===filterStatus)).reverse();
 if(!leader){
  const board=el("div",{class:"task-assignment-board"},el("p",{class:"meta"},"업무 배정을 불러오는 중이에요."));main.append(board);
  run(()=>drawTaskAssignments(board,rs));return;
 }
 const key=JSON.stringify([taskMode,filterTeam,filterStatus,leadAssigneeFilter]);
 if(key!==taskPageKey){taskPageKey=key;taskPageNo=1;}
 const activeRows=rs.filter(r=>!["done","cancelled"].includes(r.status));
 const doneRows=rs.filter(r=>["done","cancelled"].includes(r.status));
 const pages=Math.max(1,Math.ceil(activeRows.length/10));taskPageNo=Math.min(taskPageNo,pages);
 main.append(cards(activeRows.slice((taskPageNo-1)*10,taskPageNo*10)));
 if(pages>1)main.append(cnPager(taskPageNo,pages,p=>{taskPageNo=p;render();}));
 const donePages=Math.max(1,Math.ceil(doneRows.length/10));leaderDonePage=Math.min(leaderDonePage,donePages);
 const completed=el("details",{class:"panel completed-tasks",open:leaderDoneOpen},el("summary",{},"완료·취소된 업무 ("+doneRows.length+")"));
 completed.addEventListener("toggle",()=>{leaderDoneOpen=completed.open;});
 completed.append(doneRows.length?cards(doneRows.slice((leaderDonePage-1)*10,leaderDonePage*10)):el("p",{class:"meta"},"완료·취소된 업무가 없어요."));
 if(donePages>1)completed.append(cnPager(leaderDonePage,donePages,p=>{leaderDonePage=p;leaderDoneOpen=true;render();}));
 main.append(completed);
}

let assignmentPage=1,assignmentKey="",finishedPage=1,finishedOpen=false,spaceTeam="",checklistDay="",checklistToday=today(),checklistPage=1;
async function loadTaskAssignments(){
 const rows=[];
 for(let start=0;;start+=1000){
  const {data,error}=await db.from("portal_task_assignments").select("*").order("record_id").order("member_id").range(start,start+999);
  if(error)throw error;rows.push(...(data||[]));if(!data||data.length<1000)return rows;
 }
}
async function acceptTask(id){
 const {error}=await db.rpc("portal_accept_task",{p_id:id});if(error)throw error;
 await loadData();render();toast("업무를 수락했어요. 개인 업무에 표시돼요.");
}
async function drawTaskAssignments(board,rows){
 try{
  const assignments=await loadTaskAssignments();if(!board.isConnected)return;
  const byRecord=new Map();
  for(const a of assignments){if(!byRecord.has(a.record_id))byRecord.set(a.record_id,[]);byRecord.get(a.record_id).push(a);}
  const key=JSON.stringify([filterTeam,filterStatus,rows.map(r=>r.id)]);
  if(key!==assignmentKey){assignmentKey=key;assignmentPage=1;finishedPage=1;}
  const waitingFirst=r=>(byRecord.get(r.id)||[]).some(a=>a.member_id===me.id&&!a.accepted_at)?0:1;
  const activeRows=rows.filter(r=>!["done","cancelled"].includes(r.status)).sort((a,b)=>waitingFirst(a)-waitingFirst(b));
  const pages=Math.max(1,Math.ceil(activeRows.length/10));assignmentPage=Math.min(assignmentPage,pages);
  const visible=activeRows.slice((assignmentPage-1)*10,assignmentPage*10);
  const pending=visible.filter(r=>(byRecord.get(r.id)||[]).some(a=>a.member_id===me.id&&!a.accepted_at));
  const otherPending=visible.filter(r=>(byRecord.get(r.id)||[]).some(a=>a.member_id!==me.id&&!a.accepted_at));
  const unassigned=visible.filter(r=>!(byRecord.get(r.id)||[]).length);
  const people=new Map();
  for(const r of visible)for(const a of byRecord.get(r.id)||[])if(a.accepted_at){
   if(!people.has(a.member_id))people.set(a.member_id,[]);people.get(a.member_id).push(r);
  }
  const taskRow=(r,action=null)=>el("article",{class:"assignment-row"},
   btn(r.title,()=>run(()=>details(r)),"assignment-title"),el("small",{class:"meta"},team(r.team_id)+(r.due_on?" · 마감 "+r.due_on:"")+" · "+(statuses[r.status]||"")),
   action);
  const waiting=el("section",{class:"panel assignment-section"},el("h2",{},"내 수락 대기"),el("p",{class:"meta"},"수락하면 아래 개인별 업무에 표시돼요."));
  if(!pending.length)waiting.append(el("p",{class:"empty"},"이 페이지에 수락 대기 업무가 없어요."));
  for(const r of pending){
   const waitingPeople=(byRecord.get(r.id)||[]).filter(a=>!a.accepted_at);
   waiting.append(taskRow(r,el("div",{class:"row"},el("span",{class:"meta"},"대기 · "+waitingPeople.map(a=>member(a.member_id)).join(", ")),
    waitingPeople.some(a=>a.member_id===me.id)?btn("업무 수락",()=>run(()=>acceptTask(r.id)),"btn small primary"):null)));
  }
  const personal=el("section",{class:"panel assignment-section"},el("h2",{},"개인별 업무"));
  const otherPages=new Map();
  activeRows.forEach((r,i)=>{for(const a of byRecord.get(r.id)||[])if(a.accepted_at&&Math.floor(i/10)+1!==assignmentPage){
   if(!otherPages.has(a.member_id))otherPages.set(a.member_id,new Set());
   otherPages.get(a.member_id).add(Math.floor(i/10)+1);
  }});
  const ordered=members.filter(m=>memberAvailable(m)&&
   (seesAllTeams()||taskTeamMatches(m.team_id,me.team_id)||requestTeamMember(m.team_id,me.team_id)||requestTeamMember(me.team_id,m.team_id))&&
   taskTeamMatches(m.team_id,filterTeam)).sort((a,b)=>{
    const at=taskTeamId(a.team_id),bt=taskTeamId(b.team_id);
    const order=id=>teams.find(t=>t.id===id)?.sort_order??999;
    return order(at)-order(bt)||at.localeCompare(bt)||taskRoleRank(a.job_title)-taskRoleRank(b.job_title)||a.name.localeCompare(b.name,"ko");
   });
  if(!ordered.length)personal.append(el("p",{class:"empty"},"표시할 위원이 없어요."));
  for(const m of ordered){
   const items=people.get(m.id)||[];
   personal.append(el("div",{class:"personal-task-group"},el("h3",{},m.name+" · "+jobLabel(m.job_title)+(m.id===me.id?" · 나":"")+" · "+taskTeamName(m.team_id)),
    ...(items.length?items.map(r=>taskRow(r)):otherPages.has(m.id)?[]:[el("p",{class:"meta"},"수락한 업무가 없어요.")]),
    ...(otherPages.has(m.id)?[el("div",{class:"row"},...[...otherPages.get(m.id)].map(n=>btn(n+"페이지 업무 보기",()=>{assignmentPage=n;run(()=>drawTaskAssignments(board,rows));},"btn small")))]:[])));
  }
  if(unassigned.length)personal.append(el("div",{class:"personal-task-group"},el("h3",{},"담당 미지정"),...unassigned.map(r=>taskRow(r))));
  const done=rows.filter(r=>["done","cancelled"].includes(r.status)),donePages=Math.max(1,Math.ceil(done.length/10));finishedPage=Math.min(finishedPage,donePages);
  const complete=el("details",{class:"panel completed-tasks",open:finishedOpen},el("summary",{},"완료·취소된 업무 ("+done.length+")"));
  complete.addEventListener("toggle",()=>{finishedOpen=complete.open;});
  if(done.length)complete.append(cards(done.slice((finishedPage-1)*10,finishedPage*10)));
  else complete.append(el("p",{class:"meta"},"완료·취소된 업무가 없어요."));
  if(donePages>1)complete.append(cnPager(finishedPage,donePages,n=>{finishedPage=n;finishedOpen=true;run(()=>drawTaskAssignments(board,rows));}));
  const others=el("details",{class:"panel completed-tasks"},el("summary",{},"다른 위원 수락 대기 ("+otherPending.length+")"));
  for(const r of otherPending)others.append(taskRow(r,el("p",{class:"meta"},"대기 · "+(byRecord.get(r.id)||[]).filter(a=>a.member_id!==me.id&&!a.accepted_at).map(a=>member(a.member_id)).join(", "))));
  board.replaceChildren(waiting,personal,...(otherPending.length?[others]:[]),...(pages>1?[cnPager(assignmentPage,pages,n=>{assignmentPage=n;run(()=>drawTaskAssignments(board,rows));})]:[]),complete);
 }catch(e){if(board.isConnected)board.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>run(()=>drawTaskAssignments(board,rows))));}
}
// Refresh the daily checklist at the Seoul day boundary when it is open.
function updateChecklistDay(){
 const current=today();
 if(current!==checklistToday){
  const followToday=!checklistDay||checklistDay===checklistToday;
  checklistToday=current;
  if(followToday){checklistDay=current;if(page==="space"&&!modal.open)render();}
 }
}
function scheduleChecklistDay(){
 const now=new Date(),next=new Date(today()+"T00:00:00+09:00").getTime()+86400000;
 setTimeout(()=>{updateChecklistDay();scheduleChecklistDay();},Math.max(1000,next-now.getTime()+100));
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)updateChecklistDay();});
scheduleChecklistDay();
async function teamSpacePage(main){
 const leadership=["chair","vice"].includes(me.job_title);
 const allowed=teams.filter(t=>t.unit_type!=="leadership"||t.id==="chair");
 const spaceLabel=id=>id==="chair"?"위원장·부위원장":team(id);
 if(me.job_title==="chair"){
  if(!allowed.some(t=>t.id===spaceTeam))spaceTeam="chair";
 }else spaceTeam=leadership?"chair":me.team_id;
 header(main,"팀공간","개인 할 일과 팀 담벼락을 한곳에서 확인하세요.");
 if(me.job_title==="chair")main.append(field("열람할 팀",select(allowed.map(t=>[t.id,spaceLabel(t.id)]),spaceTeam,{onchange:e=>{spaceTeam=e.target.value;render();}})));
 const layout=el("div",{class:"team-space-layout"}),checkPanel=el("section",{class:"panel space-checklist"}),wall=el("section",{class:"panel space-wall"});
 main.append(layout);layout.append(checkPanel,wall);
 const refreshSpace=()=>{if(main.isConnected)render();};
 if(!checklistDay||checklistDay===checklistToday)checklistDay=today();
 checklistToday=today();
 const {data:checks,error:ce}=await db.from("portal_team_checklist").select("*").eq("member_id",me.id).eq("checked",false).lte("due_on",checklistDay).order("due_on").order("created_at");
 if(!main.isConnected)return;
 const drawChecks=()=>{
  const date=input("date",checklistDay,{required:true,onchange:e=>{if(e.target.value){checklistDay=e.target.value;checklistPage=1;refreshSpace();}}});
  const text=input("text","",{maxLength:200,required:true,placeholder:"할 일을 적어 주세요"}),err=el("p",{class:"error",role:"alert"});
  const form=el("form",{class:"space-add",onsubmit:async e=>{
   e.preventDefault();if(!text.value.trim())return;
   const {error}=await db.from("portal_team_checklist").insert({member_id:me.id,body:text.value.trim(),due_on:checklistDay});
   if(error){err.textContent=errorText(error);return;}refreshSpace();
  }},text,el("button",{type:"submit",class:"btn small primary"},"추가"));
  checkPanel.replaceChildren(el("h2",{},"내 할 일"),el("p",{class:"meta"},"미완료 할 일은 다음 날에도 표시돼요."),
   el("div",{class:"space-date"},field("기준 날짜",date),btn("오늘",()=>{checklistDay=today();checklistPage=1;refreshSpace();},"btn small")),form,err);
  if(ce){checkPanel.append(el("p",{class:"error"},errorText(ce)));return;}
  if(!checks?.length)checkPanel.append(el("p",{class:"meta"},"남은 할 일이 없어요."));
  const checkPages=Math.max(1,Math.ceil((checks||[]).length/10));
  checklistPage=Math.min(checklistPage,checkPages);
  for(const c of (checks||[]).slice((checklistPage-1)*10,checklistPage*10)){
   const box=input("checkbox","",{onchange:async ()=>{
    box.disabled=true;const {error}=await db.from("portal_team_checklist").update({checked:true}).eq("id",c.id);
    if(error){box.checked=false;box.disabled=false;err.textContent=errorText(error);return;}refreshSpace();
   }});
   checkPanel.append(el("div",{class:"space-check-row"},el("label",{},box,el("span",{},c.body,c.due_on<checklistDay?el("small",{class:"meta"}," · "+c.due_on):null)),btn("삭제",()=>run(async()=>{
    if(!window.confirm("이 할 일을 삭제할까요?"))return;
    const {error}=await db.from("portal_team_checklist").delete().eq("id",c.id);if(error)throw error;refreshSpace();
   }),"btn small")));
  }
  if(checkPages>1)checkPanel.append(cnPager(checklistPage,checkPages,n=>{checklistPage=n;drawChecks();}));
 };
 drawChecks();
 const shared=spaceTeam==="chair";
 const loadWallPage=async (teamId,isShared,number)=>{
  const start=(number-1)*6;
  const {data,error,count}=await db.from("portal_team_wall").select("*",{count:"exact"}).eq("team_id",teamId)
   .eq("shared_leadership",isShared).order("created_at",{ascending:false}).order("id",{ascending:false}).range(start,start+5);
  if(error)throw error;return {posts:data||[],total:Math.max(1,Math.ceil((count||0)/6)),count:count||0};
 };
 let firstWall,wallError;
 try{firstWall=await loadWallPage(spaceTeam,shared,1);}catch(e){wallError=e;}
 if(!main.isConnected)return;
 wall.append(el("h2",{},spaceLabel(spaceTeam)+" 담벼락"),el("p",{class:"meta"},"말풍선을 누르면 글 전체를 볼 수 있어요."));
 if(wallError){wall.append(el("p",{class:"error"},errorText(wallError)));return;}
 const canPost=spaceTeam===me.team_id||(leadership&&spaceTeam==="chair");
 const showPost=post=>{
  const body=el("div",{class:"form"},el("p",{class:"wall-body"},post.body),
   el("p",{class:"meta"},member(post.author_id)+" · "+fmt(post.created_at)));
  if(post.author_id===me.id)body.append(btn("내 글 삭제",()=>run(async()=>{
   if(!window.confirm("이 담벼락 글을 삭제할까요?"))return;
   const {error}=await db.from("portal_team_wall").delete().eq("id",post.id);
   if(error)throw error;closeModal();refreshSpace();
  }),"btn danger"));
  dialog("담벼락 글",body);
 };
 const bubbles=el("div",{class:"team-bubble-field","aria-label":"담벼락 말풍선"}),pager=el("div");
 let bubblePage=1;
 const drawBubbles=(data=firstWall)=>{
  const total=data.total;
  bubbles.replaceChildren();pager.replaceChildren();
  const current=data.posts;
  if(!current.length)bubbles.append(el("p",{class:"bubble-empty"},"아직 말풍선이 없어요. 첫 글을 남겨 보세요."));
  for(const post of current){
   const shade=["mint","cream","sky","peach"][Array.from(post.id).reduce((n,c)=>n+c.charCodeAt(0),0)%4];
   bubbles.append(el("button",{type:"button",class:"team-bubble "+shade,onclick:()=>showPost(post)},
    el("span",{class:"team-bubble-text"},post.body),el("small",{},member(post.author_id))));
  }
  if(total>1)pager.append(cnPager(bubblePage,total,n=>run(async()=>{
   const next=await loadWallPage(spaceTeam,shared,n);if(!wall.isConnected)return;
   bubblePage=n;drawBubbles(next);
  })));
 };
 drawBubbles();wall.append(bubbles,pager);
 if(canPost){
  const text=el("textarea",{maxLength:1000,rows:2,required:true,placeholder:"팀에 공유할 내용을 적어 주세요"}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"말풍선 올리기");
  wall.append(el("form",{class:"form",onsubmit:async e=>{
   e.preventDefault();if(!text.value.trim())return;save.disabled=true;
   const {error}=await db.from("portal_team_wall").insert({team_id:spaceTeam,author_id:me.id,body:text.value.trim(),shared_leadership:shared});
   if(error){err.textContent=errorText(error);save.disabled=false;return;}refreshSpace();
  }},text,err,save));
 }
 if(shared&&leadership){
  const history=el("details",{class:"team-wall-history"},el("summary",{},"이전 개인 담벼락"));
  const field=el("div",{class:"team-bubble-field"}),pages=el("div");let n=1;
  const draw=async()=>{
   field.replaceChildren(el("p",{class:"meta"},"불러오는 중이에요."));pages.replaceChildren();
   try{
    const data=await loadWallPage(me.team_id,false,n);if(!history.isConnected)return;
    field.replaceChildren(...(data.posts.length?data.posts.map(post=>el("button",{type:"button",class:"team-bubble cream",onclick:()=>showPost(post)},el("span",{class:"team-bubble-text"},post.body),el("small",{},member(post.author_id)))):[el("p",{class:"meta"},"이전 글이 없어요.")]));
    if(data.total>1)pages.append(cnPager(n,data.total,v=>{n=v;run(draw);}));
   }catch(e){field.replaceChildren(el("p",{class:"error"},errorText(e)));}
  };
  history.addEventListener("toggle",()=>{if(history.open)run(draw);});
  history.append(field,pages);wall.append(history);
 }

}

const festivalTypes=[["gaehwa","개화제"],["daedong","대동제"],["janhyang","잔향제"],["other","기타"]];
let festivalType="gaehwa",festivalTableDay=today(),festivalAllDays=true,festivalViewScope="everything";
const festivalCategories=[["timetable","타임테이블"],["map","전체맵"],["program","진행 프로그램"],["staff","스태프 배치표"],["shifts","출퇴근 관리"],["manual","매뉴얼"],["rain","우천시대비"]];
const canManageReference=()=>isAdmin()||["chair","vice","team_lead","part_lead"].includes(me?.job_title);
const festivalCategoryName=id=>festivalCategories.find(x=>x[0]===id)?.[1]||"축제 정보";
let festivalCategory="timetable",orgTab="chart",festivalScope="all",festivalManualId=null,festivalStaffDay="",festivalStaffTeam="";
const festivalHints={
 operation:"현장 운영에 필요한 기본 정보를 확인하세요.",map:"전체 지도와 위치 자료를 확인하세요.",
 staff:"날짜와 팀별 스태프 배치 및 근무 시간을 확인하세요.",shifts:"배치된 스태프의 실제 출근·퇴근을 기록하세요.",
 timetable:"전체 일정과 팀장단·팀별 내부 일정을 골라 보세요.",program:"프로그램별 운영 시간, 담당 팀, 위치와 연결된 매뉴얼을 확인하세요.",
 manual:"현장에서 바로 찾을 수 있도록 핵심 요약과 상세 절차를 확인하세요.",rain:"비가 올 때의 판단 기준, 대응 순서와 담당자를 확인하세요."
};
const festivalScopes=[["all","축준위 전체"],["leaders","팀장단"],...calendarScopes.filter(([id])=>!["all","leaders"].includes(id)),...promotionParts];
function festivalScopeLabel(id){return festivalScopes.find(([key])=>key===id)?.[1]||"축준위 전체";}
function festivalScopeVisible(id){
 return true;
}
function festivalGo(id,manualId=null){festivalCategory=id;festivalManualId=manualId;render();}
function festivalEmpty(text){return el("p",{class:"empty"},text||"아직 등록된 정보가 없어요.");}
function festivalMeta(label,value){return value?el("span",{class:"festival-meta"},el("b",{},label),value):null;}
function festivalDate(row){return row.starts_at?fmt(row.starts_at)+(row.ends_at?" ~ "+fmt(row.ends_at):""):"";}
function festivalDetailBlock(label,value){
 if(!value)return null;
 return el("section",{class:"festival-detail-block"},el("h3",{},label),richRender(value));
}
function festivalSteps(steps){
 return Array.isArray(steps)&&steps.length?el("section",{class:"festival-detail-block"},el("h3",{},"실행 순서"),el("ol",{class:"festival-steps"},...steps.map(x=>el("li",{},x)))):null;
}
async function festivalInfoPage(main){
 const category=festivalCategory;
 const actions=[];
 if(["staff","shifts"].includes(category)&&canManageFestivalCodes())actions.push(btn("당일 코드 관리",()=>run(festivalCodeDialog)));
 if(category==="staff"&&canManageStaff())actions.push(btn("+ 프로그램 배치 시간",()=>run(()=>festivalSlotForm()),"btn primary"));
 if(category==="program"&&(canManageReference()||canManageFestivalCodes()))actions.push(btn("+ 프로그램 등록",()=>run(()=>editFestivalInfo(null,"program")),"btn primary"));
 else if(category==="timetable"&&canManageFestivalCodes())actions.push(btn("+ 빠른 일정 등록",()=>run(()=>festivalQuickTimeForm(null,category)),"btn primary"));
 else if(!["staff","shifts"].includes(category)&&canManageReference())actions.push(btn("+ 정보 등록",()=>editFestivalInfo(null,category),"btn primary"));
 header(main,"축제 정보","축제를 선택하고 해당 현장의 일정과 인력을 확인하세요.",actions);
 main.append(el("nav",{class:"festival-event-tabs","aria-label":"축제 선택"},...festivalTypes.map(([id,label])=>btn(label,()=>{festivalType=id;festivalManualId=null;render();},"scope-button "+(festivalType===id?"selected":"")))));
 main.append(el("nav",{class:"festival-tabs","aria-label":"축제 정보 분류"},...festivalCategories.map(([id,label])=>btn(label,()=>festivalGo(id),"scope-button "+(category===id?"selected":"")))));
 main.append(el("div",{class:"festival-intro"},el("h2",{},festivalCategoryName(category)),el("p",{class:"meta"},festivalHints[category])));
 const list=el("div",{class:"festival-info-list"+(category==="program"?" festival-program-grid":["manual","rain"].includes(category)?" festival-manual-grid":"")});main.append(list);
 if(category==="staff"||category==="shifts"){await festivalStaffList(list,category);return;}
 if(category==="map"){await festivalCampusMap(list);return;}
 if(category==="timetable"){
  const available=festivalScopes.filter(([id])=>festivalScopeVisible(id));
  const scopeBar=el("div",{class:"festival-scope-bar","aria-label":"타임테이블 범위"},
   btn("전체 보기",()=>{festivalViewScope="everything";render();},"scope-button "+(festivalViewScope==="everything"?"selected":"")),
   ...available.map(([id,label])=>btn(label,()=>{festivalViewScope=id;festivalScope=id;render();},"scope-button "+(festivalViewScope===id?"selected":""))));
  main.insertBefore(scopeBar,list);
  const mode=el("div",{class:"festival-scope-bar"},btn("전체 날짜",()=>{festivalAllDays=true;render();},"scope-button "+(festivalAllDays?"selected":"")),btn("날짜 선택",()=>{festivalAllDays=false;render();},"scope-button "+(!festivalAllDays?"selected":"")));
  main.insertBefore(mode,list);
  if(!festivalAllDays)festivalDatePicker(main,list,festivalTableDay,v=>{festivalTableDay=v;render();});
 }
 try{
  let q=db.from("portal_festival_info").select("*").eq("category",category).eq("festival_type",festivalType);
  q=["timetable","program"].includes(category)?q.order("starts_at",{ascending:true,nullsFirst:false}).order("sort_order"):q.order("sort_order").order("updated_at",{ascending:false});
  const {data,error}=await q;if(error)throw error;if(!list.isConnected)return;
  let rows=data||[];
  if(category==="timetable"){
   if(festivalViewScope!=="everything")rows=rows.filter(r=>(r.audience_scope||"all")===festivalViewScope);
   const dated=rows.filter(r=>r.starts_at),undated=rows.filter(r=>!r.starts_at);
   const groups=festivalDateGroups(dated,festivalAllDays?null:festivalTableDay);
   if(groups.length)drawFestivalTimetable(list,groups,r=>el("button",{type:"button",class:"festival-time-event",onclick:()=>canQuickFestivalRow(r)?run(()=>festivalQuickTimeForm(r,"timetable")):dialog("타임테이블 상세",festivalInfoCard(r,"timetable"))},
    el("strong",{},r.title),el("small",{},r.responsible_team_id?team(r.responsible_team_id):""),el("small",{},r.location||"")));
   else list.append(festivalEmpty("선택한 날짜에 등록된 일정이 없어요."));
   for(const r of undated)list.append(festivalInfoCard(r,category));
   if(canManageReference())list.append(btn("+ 운영정보 등록",()=>editFestivalInfo(null,"operation"),"btn small"));
   const {data:ops,error:opErr}=await db.from("portal_festival_info").select("*").eq("category","operation").eq("festival_type",festivalType).order("sort_order");
   if(!opErr&&ops?.length)list.append(el("details",{class:"festival-expand"},el("summary",{},"운영정보"),...ops.map(r=>festivalInfoCard(r,"operation"))));
   return;
  }
  if(!rows.length){list.append(festivalEmpty(canManageReference()?"아직 등록된 정보가 없어요. 위에서 정보를 등록해 주세요.":"아직 등록된 정보가 없어요."));return;}
  if(["manual","rain"].includes(category)&&festivalManualId){
   const selected=rows.find(r=>r.id===festivalManualId);festivalManualId=null;
   if(selected)list.append(festivalInfoCard(selected,category,true));
   rows=rows.filter(r=>r!==selected);
  }
  for(const row of rows){
   if(category==="program")list.append(el("button",{type:"button",class:"festival-program-tile",onclick:()=>festivalProgramDetails(row)},
    el("strong",{},row.title),el("span",{},row.responsible_team_id?team(row.responsible_team_id):"담당 팀 미정"),
    el("small",{},festivalDate(row)||"시간 미정"),el("small",{},row.location||"위치 미정")));
   else list.append(festivalInfoCard(row,category));
  }
 }catch(e){if(list.isConnected)list.replaceChildren(el("p",{class:"error"},errorText(e)));}
}
function festivalDatePicker(parent,before,day,change){
 const date=input("date",day,{"aria-label":"축제 일정 날짜"});
 date.addEventListener("change",()=>{if(date.value)change(date.value);});
 const bar=el("div",{class:"staff-date-nav festival-date-nav"},btn("‹",()=>change(addDays(day,-1)),"btn small"),date,btn("›",()=>change(addDays(day,1)),"btn small"),btn("오늘",()=>change(today()),"btn small"));
 parent.insertBefore(bar,before);
}
let mobileFestivalPage=0,mobileFestivalKey="";
function drawFestivalTimetable(container,groups,renderItem){
 const desktop=el("div",{class:"festival-desktop-table"});drawFestivalGrid(desktop,groups,renderItem);
 const mobile=el("div",{class:"festival-mobile-table"});
 const key=festivalType+"|"+festivalViewScope+"|"+groups.map(g=>g.day).join(",");
 if(key!==mobileFestivalKey){mobileFestivalKey=key;mobileFestivalPage=0;}
 const first=groups[0].day,last=groups.at(-1).day,days=[];
 for(let d=first;d<=last&&days.length<366;d=addDays(d,1))days.push(d);
 while(days.length%3!==0)days.push(addDays(days.at(-1),1));
 const pages=Math.max(1,Math.ceil(days.length/3));mobileFestivalPage=Math.min(mobileFestivalPage,pages-1);
 const draw=()=>{
  const dates=days.slice(mobileFestivalPage*3,mobileFestivalPage*3+3);
  const bounds=dates.flatMap(d=>{const base=dayStart(d);return (groups.find(g=>g.day===d)?.items||[]).map(r=>[
   Math.max(0,(Date.parse(r.starts_at)-base)/3600000),Math.min(24,((Date.parse(r.ends_at)||Date.parse(r.starts_at)+3600000)-base)/3600000)]);});
  const from=Math.max(0,Math.min(8,...bounds.map(([a])=>Math.floor(a)))),until=Math.min(24,Math.max(18,...bounds.map(([,b])=>Math.ceil(b)))),scale=48;
  const grid=el("div",{class:"festival-mobile-grid"});
  grid.style.setProperty("--mobile-height",((until-from)*scale)+"px");
  grid.append(el("div",{class:"mobile-time-head"},"시간"),...Array.from({length:3},(_,i)=>el("div",{class:"mobile-time-head"},dates[i]?dates[i].slice(5).replace("-","/"):"—")));
  const axis=el("div",{class:"mobile-time-axis"});
  for(let h=from;h<=until;h++)axis.append(el("span",{style:{top:((h-from)*scale)+"px"}},String(h).padStart(2,"0")));
  grid.append(axis);
  for(let i=0;i<3;i++){
   const d=dates[i],base=d?dayStart(d):0,items=d?(groups.find(g=>g.day===d)?.items||[]):[],lanes=[];
   const col=el("div",{class:"mobile-time-column"});col.style.backgroundSize="100% "+scale+"px";
   for(const r of [...items].sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at))){
    const a=Math.max(base,Date.parse(r.starts_at)),b=Math.min(base+86400000,Date.parse(r.ends_at)||Date.parse(r.starts_at)+3600000);
    if(b<=a)continue;
    let lane=lanes.find(l=>l.end<=a);if(!lane){lane={end:0,items:[]};lanes.push(lane);}lane.end=b;lane.items.push({r,a,b});
   }
   lanes.forEach((lane,j)=>lane.items.forEach(({r,a,b})=>{
    const item=renderItem(r);Object.assign(item.style,{top:((a-base)/3600000*scale)+"px",height:Math.max(22,(b-a)/3600000*scale-2)+"px",left:(j*100/lanes.length)+"%",width:(100/lanes.length)+"%"});col.append(item);
   }));grid.append(col);
  }
  mobile.replaceChildren(...(pages>1?[cnPager(mobileFestivalPage+1,pages,p=>{mobileFestivalPage=p-1;draw();})]:[]),grid);
 };
 draw();container.append(desktop,mobile);
}
// Each column represents a day or a program/team. Overlapping events get adjacent lanes.
function festivalDateGroups(rows,selected){
 const days=new Map();
 for(const r of rows){
  let d=selected||seoulDay(new Date(r.starts_at));
  const last=selected||seoulDay(new Date((Date.parse(r.ends_at)||Date.parse(r.starts_at)+3600000)-1));
  for(let i=0;d<=last&&i<31;i++,d=addDays(d,1)){
   const a=dayStart(d),b=a+86400000;
   if(Date.parse(r.starts_at)>=b||(Date.parse(r.ends_at)||Date.parse(r.starts_at)+3600000)<=a)continue;
   if(!days.has(d))days.set(d,[]);days.get(d).push(r);
  }
 }
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,items])=>({day,label:day.slice(5).replace("-","/"),items}));
}
function drawFestivalGrid(container,groups,renderItem){
 const scale=64,packed=[],bounds=[];
 for(const group of groups){
  const start=dayStart(group.day),stop=start+86400000,lanes=[];
  for(const r of [...group.items].sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at))){
   const a=Math.max(start,Date.parse(r.starts_at)),b=Math.min(stop,Date.parse(r.ends_at)||Date.parse(r.starts_at)+3600000);
   if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)continue;
   const x=(a-start)/3600000,y=(b-start)/3600000;
   let lane=lanes.find(l=>l.end<=x);
   if(!lane){lane={end:0,items:[]};lanes.push(lane);}
   lane.end=y;lane.items.push({r,x,y});bounds.push([x,y]);
  }
  if(lanes.length)packed.push({...group,lanes});
 }
 if(!packed.length)return;
 const from=Math.max(0,Math.min(8,...bounds.map(([a])=>Math.floor(a))));
 const until=Math.min(24,Math.max(18,...bounds.map(([,b])=>Math.ceil(b))));
 const count=packed.reduce((n,g)=>n+g.lanes.length,0);
 const grid=el("div",{class:"festival-vertical-grid festival-group-grid"});
 grid.style.setProperty("--columns",String(count));grid.style.setProperty("--grid-height",((until-from)*scale)+"px");
 grid.append(el("div",{class:"festival-time-corner"},"시간"));
 for(const g of packed){const head=el("div",{class:"festival-time-column-title"},g.label);head.style.gridColumn="span "+g.lanes.length;grid.append(head);}
 const axis=el("div",{class:"festival-time-axis"});
 for(let i=from;i<=until;i++)axis.append(el("span",{style:{top:((i-from)*scale)+"px"}},String(i).padStart(2,"0")+":00"));
 grid.append(axis);
 for(const g of packed)for(const lane of g.lanes){
  const track=el("div",{class:"festival-time-column"});track.style.backgroundSize="100% "+scale+"px";
  for(const {r,x,y} of lane.items){
   const item=renderItem(r);
   Object.assign(item.style,{top:((x-from)*scale)+"px",height:Math.max(28,(y-x)*scale-3)+"px"});track.append(item);
  }
  grid.append(track);
 }
 container.append(el("div",{class:"festival-vertical-scroll",tabIndex:0,"aria-label":"세로 시간축 시간표"},grid));
}
let campusDataPromise=null,campusSvgPromise=null,campusSelected=null;
function campusData(){
 if(!campusDataPromise)campusDataPromise=fetch("./campus-buildings.json?v=2").then(r=>{if(!r.ok)throw Error("건물 목록을 불러오지 못했어요.");return r.json();}).catch(e=>{campusDataPromise=null;throw e;});
 return campusDataPromise;
}
function campusSvg(){
 if(!campusSvgPromise)campusSvgPromise=fetch("./campus-map.svg?v=2").then(r=>{if(!r.ok)throw Error("지도를 불러오지 못했어요.");return r.text();}).catch(e=>{campusSvgPromise=null;throw e;});
 return campusSvgPromise;
}
async function campusBuildingSelect(value){
 const data=await campusData();
 const old=data.archived?.find(b=>b.code===value);
 return select([["","장소 미지정"],...data.buildings.map(b=>[b.code,b.name]),...(old?[[old.code,old.name+" · 지도 제외"]]:[])],value||"");
}
async function festivalCampusMap(container){
 container.append(el("p",{class:"meta"},"지도를 불러오는 중이에요."));
 try{
  const [data,svgText,{data:programs,error}]=await Promise.all([campusData(),campusSvg(),
   db.from("portal_festival_info").select("*").eq("category","program").eq("festival_type",festivalType).order("starts_at",{ascending:true,nullsFirst:false}).order("title")]);
  if(error)throw error;if(!container.isConnected)return;
  const rows=programs||[],parsed=new DOMParser().parseFromString(svgText,"image/svg+xml");
  if(parsed.querySelector("parsererror"))throw Error("지도 형식을 확인해 주세요.");
  const svg=document.importNode(parsed.documentElement,true);
  svg.classList.add("campus-svg");
  const mapViewport=el("div",{class:"campus-viewport",tabIndex:0,"aria-label":"확대 가능한 이화여대 캠퍼스 지도"},svg);
  const detail=el("section",{class:"campus-detail","aria-live":"polite"});
  const directory=el("div",{class:"campus-directory"});
  const search=input("search","",{placeholder:"건물 이름 검색","aria-label":"건물 이름 검색"});
  let zoom=1,namesVisible=false;
  const namesButton=btn("건물 이름 표시",()=>{namesVisible=!namesVisible;svg.classList.toggle("show-building-names",namesVisible);namesButton.textContent=namesVisible?"건물 이름 숨기기":"건물 이름 표시";namesButton.setAttribute("aria-pressed",String(namesVisible));},"btn small");
  namesButton.setAttribute("aria-pressed","false");
  const zoomLabel=el("span",{class:"meta"},"100%");
  const zoomTo=n=>{zoom=Math.max(1,Math.min(3,n));svg.style.width=(zoom*100)+"%";zoomLabel.textContent=Math.round(zoom*100)+"%";};
  const pick=code=>{
   campusSelected=code;
   for(const g of svg.querySelectorAll("[data-building]"))g.classList.toggle("campus-active",g.dataset.building===code);
   for(const b of directory.querySelectorAll("[data-code]"))b.classList.toggle("selected",b.dataset.code===code);
   const building=data.buildings.find(b=>b.code===code);
   detail.replaceChildren();
   if(!building){detail.append(el("p",{class:"meta"},"지도에서 건물을 선택하세요."));return;}
   const linked=rows.filter(p=>p.building_code===code);
   detail.append(el("p",{class:"campus-eyebrow"},building.kind==="landmark"?"야외 장소":"건물 "+Number(code)),el("h2",{},building.name),el("h3",{},"진행 프로그램"));
   if(linked.length)for(const p of linked)detail.append(btn(p.title+" →",()=>festivalProgramDetails(p),"campus-program-button"));
   else detail.append(el("p",{class:"meta"},"이 장소에 연결된 프로그램이 없어요."));
   if(canManageReference()||canManageFestivalCodes()){
    detail.append(btn("+ 이 건물에 프로그램 등록",()=>run(()=>editFestivalInfo(null,"program",code)),"btn primary"));
    const available=rows.filter(p=>p.building_code!==code&&(canManageReference()||canQuickFestivalRow(p)));
    if(available.length){
     const choices=select([["","프로그램 선택"],...available.map(p=>[p.id,p.title+(p.building_code?" · "+(data.buildings.find(b=>b.code===p.building_code)?.name||"기존 건물"):"")])],"");
     const save=btn("건물에 연결",()=>run(async()=>{
      if(!choices.value){toast("프로그램을 선택해 주세요.");return;}
      save.disabled=true;
      try{
       const {error}=await db.from("portal_festival_info").update({building_code:code,updated_by:me.id,updated_at:new Date().toISOString()}).eq("id",choices.value).select("id").single();
       if(error)throw error;toast("건물에 프로그램을 연결했어요.");render();
      }finally{save.disabled=false;}
     }),"btn");
     detail.append(field("기존 프로그램 연결",choices),save);
    }
    for(const p of linked.filter(p=>canManageReference()||canQuickFestivalRow(p)))detail.append(btn(p.title+" 연결 해제",()=>run(async()=>{
     if(!window.confirm("이 프로그램의 건물 연결을 해제할까요?"))return;
     const {error}=await db.from("portal_festival_info").update({building_code:null,updated_by:me.id,updated_at:new Date().toISOString()}).eq("id",p.id);
     if(error)throw error;toast("건물 연결을 해제했어요.");render();
    }),"btn small"));
   }
  };
  const centerOn=code=>{
   const b=data.buildings.find(x=>x.code===code);if(!b)return;
   const w=svg.getBoundingClientRect().width,h=svg.getBoundingClientRect().height;
   mapViewport.scrollTo({left:b.point[0]/data.viewBox[0]*w-mapViewport.clientWidth/2,top:b.point[1]/data.viewBox[1]*h-mapViewport.clientHeight/2,behavior:"smooth"});
  };
  const drawDirectory=()=>{
   const term=search.value.trim().toLowerCase();directory.replaceChildren();
   for(const b of [...data.buildings].sort((a,b)=>a.name.localeCompare(b.name,"ko"))){
    const aliases={"089":"ecc 이화캠퍼스복합단지","036":"포스코 posco","031":"중앙도서관 도서관","143":"학관 학생관"};
    if(term&&!(b.name+" "+(aliases[b.code]||"")+" "+b.code).toLowerCase().includes(term))continue;
    const item=btn(b.name,()=>{pick(b.code);centerOn(b.code);},"campus-directory-item "+(campusSelected===b.code?"selected":""));
    item.dataset.code=b.code;directory.append(item);
   }
   if(!directory.children.length)directory.append(el("p",{class:"meta"},"검색 결과가 없어요."));
  };
  for(const g of svg.querySelectorAll("[data-building]")){
   const open=()=>{pick(g.dataset.building);if(matchMedia("(max-width: 760px)").matches)detail.scrollIntoView({behavior:"smooth",block:"start"});};
   g.addEventListener("click",open);
   g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}});
  }
  search.addEventListener("input",drawDirectory);
  container.replaceChildren(
   el("div",{class:"campus-layout"},
    el("div",{class:"campus-map-panel"},
     el("div",{class:"campus-map-toolbar"},btn("−",()=>zoomTo(zoom-.5),"btn small"),zoomLabel,btn("+",()=>zoomTo(zoom+.5),"btn small"),btn("처음 크기",()=>{zoomTo(1);mapViewport.scrollTo(0,0);},"btn small"),namesButton),
     el("p",{class:"campus-map-help"},"건물이나 번호를 누르면 연결된 프로그램이 열려요."),mapViewport,el("p",{class:"campus-attribution"},"건물 정보 ",el("a",{href:"https://www.ewha.ac.kr/ewha/intro/campus-map.do",target:"_blank",rel:"noopener"},"이화여대 캠퍼스맵")," · © ",el("a",{href:"https://www.openstreetmap.org/copyright",target:"_blank",rel:"noopener"},"OpenStreetMap contributors")," (ODbL)")),
    el("aside",{class:"campus-side"},detail,el("h3",{},"건물 찾기"),search,directory)));
  drawDirectory();pick(campusSelected);
 }catch(e){if(container.isConnected)container.replaceChildren(el("p",{class:"error"},errorText(e)));}
}
function festivalInfoCard(row,category,expanded=false){
 const details=row.details||{},date=festivalDate(row);
 const actions=el("div",{class:"actions"},
  category==="timetable"&&canQuickFestivalRow(row)?btn("빠른 수정",()=>run(()=>festivalQuickTimeForm(row,category)),"btn small"):null,
  canManageReference()?btn("상세 수정",()=>editFestivalInfo(row,category),"btn small"):null,
  canManageReference()?btn("삭제",()=>removeFestivalInfo(row),"btn small danger"):null);
 const card=el("article",{class:"panel festival-info-card"},
  el("div",{class:"row between"},el("div",{class:"row"},row.responsible_team_id?el("span",{class:"pill"},team(row.responsible_team_id)):null,category==="timetable"?el("span",{class:"pill"},festivalScopeLabel(row.audience_scope||"all")):null),actions),
  el("h2",{},category==="program"?btn(row.title,()=>festivalProgramDetails(row),"festival-title-link"):row.title),
  el("div",{class:"festival-meta-row"},festivalMeta("운영 시간",date),festivalMeta("위치",row.location),festivalMeta("담당 팀",row.responsible_team_id?team(row.responsible_team_id):"")));
 if(category==="program"){
  if(row.summary)card.append(richRender(row.summary));
  card.append(btn("프로그램 상세 · 매뉴얼·우천 대응 →",()=>festivalProgramDetails(row),"btn primary"));
  return card;
 }
 if(category==="manual"||category==="rain"){
  const summary=category==="rain"?"상황별 핵심 대응":"현장 요약";
  if(row.summary)card.append(festivalDetailBlock(summary,row.summary));
  const detail=el("details",{class:"festival-expand",open:expanded},el("summary",{},category==="rain"?"우천 대응 상세 보기":"상세 절차 보기"),
   festivalDetailBlock(category==="rain"?"판단 기준":"준비물·사전 준비",details.preparation),
   festivalSteps(details.steps),
   festivalDetailBlock(category==="rain"?"연락·보고":"주의사항·연락처",details.contacts),
   festivalDetailBlock("상세 안내",row.content));
  card.append(detail);
 }else if(row.content)card.append(richRender(row.content,"detailtext festival-info-body"));
 card.append(assetPanel("festival",row.id,canManageReference(),cleanText(row.url)?[row.url]:[]));
 return card;
}
function canQuickFestivalRow(row){
 return canManageFestivalCodes()&&canManageStaff(row?.responsible_team_id||null);
}
async function festivalQuickTimeForm(row=null,category="timetable"){
 const allowed=teams.filter(t=>t.unit_type!=="leadership"&&canManageStaff(t.id));
 const title=input("text",row?.title||"",{required:true,maxLength:200,placeholder:"예: 부스 운영"});
 const teamSel=select([...(seesAllTeams()?[["","축준위 전체"]]:[]),...allowed.map(t=>[t.id,team(t.id)])],row?.responsible_team_id||me.team_id||"");
 const day=input("date",row?.starts_at?seoulDay(new Date(row.starts_at)):festivalTableDay,{required:true});
 const endDay=input("date",row?.ends_at?seoulDay(new Date(row.ends_at)):day.value,{required:true});
 const start=input("time",row?.starts_at?timeLabel(row.starts_at):"09:00",{required:true});
 const end=input("time",row?.ends_at?timeLabel(row.ends_at):"10:00",{required:true});
 const location=input("text",row?.location||"",{maxLength:200,placeholder:"장소 · 선택"});
 const scope=select(festivalScopes.filter(([id])=>festivalScopeVisible(id)),row?.audience_scope||festivalScope);
 const repeat=input("checkbox","",{checked:!row});
 day.addEventListener("change",()=>{endDay.value=day.value;});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"저장");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;try{
   const a=iso(day.value+"T"+start.value),b=iso(endDay.value+"T"+end.value);
   if(Date.parse(b)<=Date.parse(a))throw Error("종료 시간을 확인해 주세요.");
   const payload={title:title.value.trim(),responsible_team_id:teamSel.value||null,starts_at:a,ends_at:b,location:location.value.trim(),updated_by:me.id,updated_at:new Date().toISOString()};
   if(category==="timetable")payload.audience_scope=scope.value||"all";
   const res=row?await db.from("portal_festival_info").update(payload).eq("id",row.id).select("id").single():
    await db.from("portal_festival_info").insert({...payload,category,festival_type:festivalType}).select("id").single();
   if(res.error)throw res.error;
   festivalTableDay=day.value;
   if(!row&&repeat.checked){title.value="";location.value="";err.textContent="";title.focus();toast("저장했어요. 다음 일정을 입력하세요.");render();}
   else{closeModal();render();toast("일정을 저장했어요.");}
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("일정 이름",title),field("담당 팀",teamSel),field("날짜",day),
  el("div",{class:"formrow"},field("시작",start),field("종료",end)),
  el("details",{},el("summary",{},"장소·다음 날 종료 설정"),field("장소",location),field("종료 날짜",endDay)),
  category==="timetable"?field("일정 범위",scope):null,!row?el("label",{class:"staff-choice"},repeat,"저장 후 계속 등록"):null,err,save);
 dialog(row?"일정 빠른 수정":"일정 빠른 등록",form);
}
async function editFestivalInfo(row,category,buildingCode=null){
 const assets=assetEditor("festival",row?.id,cleanText(row?.url)?[row.url]:[]);let savedId=row?.id||null;
 const title=input("text",row?.title||"",{required:true,maxLength:160,placeholder:"제목"});
 const type=select(festivalTypes,row?.festival_type||festivalType);
 const content=richInput(row?.content||"",{maxLength:12000,placeholder:"상세 내용을 입력해 주세요."});
 const summary=richInput(row?.summary||"",{maxLength:4000,placeholder:"현장에서 먼저 확인할 핵심 내용을 적어 주세요."});
 const teamOptions=category==="program"&&me?.job_title==="deputy_lead"?teams.filter(t=>canManageStaff(t.id)):teams;
 const teamSelect=select([["","담당팀 없음"],...teamOptions.map(t=>[t.id,team(t.id)])],row?.responsible_team_id||(me?.job_title==="deputy_lead"&&category==="program"?me.team_id:""));
 const start=input("datetime-local",row?.starts_at?localInput(row.starts_at):"");
 const end=input("datetime-local",row?.ends_at?localInput(row.ends_at):"");
 const location=input("text",row?.location||"",{maxLength:200,placeholder:"예: 대강당 1층 로비"});
 const building=category==="program"?await campusBuildingSelect(row?.building_code||buildingCode):null;
 const scope=select(festivalScopes,row?.audience_scope||(category==="timetable"?festivalScope:"all"));
 const manual=select([["","연결할 매뉴얼 선택"]],row?.manual_id||"");
 const rain=select([["","연결할 우천 대응 선택"]],row?.rain_id||"");
 if(category==="program"){
  const loadLinks=async()=>{
   const {data,error}=await db.from("portal_festival_info").select("id,title,category").in("category",["manual","rain"]).eq("festival_type",type.value).order("title");
   if(error){toast(errorText(error));return;}
   manual.replaceChildren(el("option",{value:""},"연결할 매뉴얼 선택"));rain.replaceChildren(el("option",{value:""},"연결할 우천 대응 선택"));
   for(const m of data||[])(m.category==="rain"?rain:manual).append(el("option",{value:m.id},m.title));
   if(type.value===(row?.festival_type||festivalType)){manual.value=row?.manual_id||"";rain.value=row?.rain_id||"";}
  };
  await loadLinks();type.addEventListener("change",()=>run(loadLinks));
 }
 const prep=richInput(row?.details?.preparation||"",{maxLength:4000,placeholder:category==="rain"?"예: 강수량 기준, 판단 시각, 결정 담당":"필요한 준비물과 사전 점검"});
 const steps=el("textarea",{value:(row?.details?.steps||[]).join("\n"),rows:5,maxLength:6000,placeholder:"한 줄에 한 단계씩 입력해 주세요."});
 const contacts=richInput(row?.details?.contacts||"",{maxLength:4000,placeholder:"담당팀, 보고 순서, 연락 방법"});
 const order=input("number",row?.sort_order??0,{min:0,step:1});
 const structured=["manual","rain"].includes(category);
 const f=el("form",{class:"form reference-form",onsubmit:async e=>{
  e.preventDefault();const save=f.querySelector('[type="submit"]');save.disabled=true;
  try{
   if(start.value&&end.value&&end.value<start.value)throw Error("종료 시간이 시작 시간보다 빠를 수 없어요.");
   await assets.ready;
   const payload={category,festival_type:type.value,title:title.value.trim(),content:content.value.trim(),responsible_team_id:teamSelect.value||null,starts_at:start.value?iso(start.value):null,ends_at:end.value?iso(end.value):null,url:assets.urls()[0]||null,sort_order:Number(order.value)||0,updated_by:me.id,updated_at:new Date().toISOString(),
    summary:structured||category==="program"?summary.value.trim():"",location:["program","timetable"].includes(category)?location.value.trim():"",audience_scope:category==="timetable"?scope.value:"all",manual_id:category==="program"?manual.value||null:null,rain_id:category==="program"?rain.value||null:null,
    details:structured?{preparation:prep.value.trim(),steps:steps.value.split("\n").map(x=>x.trim()).filter(Boolean),contacts:contacts.value.trim()}:{}};
   if(category==="program")payload.building_code=building.value||null;
   const result=savedId?await db.from("portal_festival_info").update(payload).eq("id",savedId).select("id").single():await db.from("portal_festival_info").insert(payload).select("id").single();
   if(result.error)throw result.error;savedId=result.data.id;await assets.save(savedId);closeModal();render();toast("축제 정보를 저장했어요.");
  }catch(err){toast(errorText(err));}finally{save.disabled=false;}
 }},field("축제",type),field("제목",title),
  structured||category==="program"?field(category==="rain"?"상황별 핵심 대응":"현장 요약",summary):null,
  ["program","timetable"].includes(category)?el("div",{class:"form"},field("운영 시작 · 한국 시간",start),field("운영 종료 · 한국 시간",end),field("위치",location),field("담당 팀",teamSelect)):field("담당 팀",teamSelect),
  category==="program"?field("지도에 표시할 건물",building):null,
  category==="timetable"?field("일정 범위",scope):null,category==="program"?field("연결할 매뉴얼",manual):null,category==="program"?field("연결할 우천 대응",rain):null,
  structured?field(category==="rain"?"판단 기준":"준비물·사전 점검",prep):null,structured?field("실행 순서 · 한 줄에 하나",steps):null,
  structured?field(category==="rain"?"연락·보고":"주의사항·연락처",contacts):null,
  field(structured?"상세 안내":"내용",content),assets.node,field("표시 순서",order),el("button",{type:"submit",class:"btn primary"},row?"수정 저장":"등록"));
 dialog(row?"축제 정보 수정":festivalCategoryName(category)+" 등록",f);
}
async function removeFestivalInfo(row){if(!window.confirm("이 축제 정보를 삭제할까요?"))return;await run(async()=>{const {error}=await db.from("portal_festival_info").delete().eq("id",row.id);if(error)throw error;render();toast("축제 정보를 삭제했어요.");});}
let staffDate=today(),staffTeam="",staffView=null;
const canManageFestivalCodes=()=>["chair","vice","team_lead","deputy_lead"].includes(me?.job_title);
const arrivalLabels={pending:"미출근",on_time:"정상 출근",late:"지각",excused_absent:"사유결근",unexcused_absent:"무단결근"};
const departureLabels={pending:"퇴근 전",on_time:"정상 퇴근",early_leave:"조퇴",early_finish:"조기종료"};
function canManageStaff(id=null){
 if(["chair","vice"].includes(me?.job_title))return true;
 if(!["team_lead","deputy_lead","part_lead"].includes(me?.job_title))return false;
 return !id||id===me.team_id||id===ownParent();
}
function festivalDayRows(rows,day){
 const a=dayStart(day),b=a+86400000;
 return rows.filter(r=>{const s=Date.parse(r.starts_at),e=Date.parse(r.ends_at)||s+3600000;return s<b&&e>a;});
}
function workMinutes(rows,day){
 const a=dayStart(day),b=a+86400000;
 const ranges=festivalDayRows(rows,day).map(r=>[Math.max(a,Date.parse(r.starts_at)),Math.min(b,Date.parse(r.ends_at))]).sort((x,y)=>x[0]-y[0]);
 let total=0,until=a;
 for(const [s,e] of ranges){total+=Math.max(0,e-Math.max(s,until));until=Math.max(until,e);}
 return Math.round(total/60000);
}
function minutesLabel(n){return [Math.floor(n/60)?Math.floor(n/60)+"시간":"",n%60?n%60+"분":""].filter(Boolean).join(" ")||"0분";}
async function loadDayShifts(day){
 const a=new Date(dayStart(day)).toISOString(),b=new Date(dayStart(day)+86400000).toISOString();
 const {data,error}=await db.from("portal_festival_shifts").select("*").lt("starts_at",b).gt("ends_at",a).order("starts_at");
 if(error)throw error;return data||[];
}
function festivalStaffToolbar(list,category){
 festivalDatePicker(list,list.firstChild,staffDate,v=>{staffDate=v;render();});
 const filter=select([["","전체 팀"],...teams.map(t=>[t.id,team(t.id)])],staffTeam);
 filter.addEventListener("change",()=>{staffTeam=filter.value;render();});
 const view=select([["all","전체 인력"],["mine","내 배치"]],staffView||"all");
 view.addEventListener("change",()=>{staffView=view.value;render();});
 list.append(el("div",{class:"staff-toolbar"},field("팀",filter),field("보기",view)));
}
async function festivalStaffList(list,category){
 festivalStaffToolbar(list,category);
 const body=el("div",{class:"staff-content"},el("p",{class:"meta"},"배치 정보를 불러오는 중이에요."));list.append(body);
 try{
  const [{data:slots,error:se},{data:programs,error:pe},allShifts]=await Promise.all([
   db.from("portal_festival_staff_slots").select("*").order("starts_at"),
   db.from("portal_festival_info").select("id,title").eq("category","program").eq("festival_type",festivalType),
   loadDayShifts(staffDate)
  ]);
  if(se||pe)throw se||pe;if(!body.isConnected)return;
  const programMap=new Map((programs||[]).map(p=>[p.id,p.title]));
  const slotRows=festivalDayRows(slots||[],staffDate).filter(s=>programMap.has(s.program_id)&&(!staffTeam||requestTeamMember(s.team_id,staffTeam)));
  const slotIds=new Set(slotRows.map(s=>s.id));
  const shifts=allShifts.filter(s=>slotIds.has(s.slot_id));
  const legacy=festivalType==="other"?allShifts.filter(s=>!s.slot_id):[];
  const mine=staffView==="mine";
  const visible=mine?slotRows.filter(s=>shifts.some(r=>r.slot_id===s.id&&r.member_id===me.id)):slotRows;
  body.replaceChildren();
  if(category==="shifts"){
   body.append(el("p",{class:"onsite-guide"},"배정된 프로그램의 당일 4자리 코드로 출퇴근을 기록하세요. 위원장·부위원장은 전체, 팀장·부팀장은 소속 팀 기록을 수정할 수 있어요."));
   if(!visible.length&&!legacy.length){body.append(festivalEmpty("선택한 날짜에 출퇴근 배치가 없어요."));return;}
   const visibleIds=new Set(visible.map(s=>s.id));
   for(const r of shifts.filter(s=>visibleIds.has(s.slot_id)&&(!mine||s.member_id===me.id)))body.append(festivalAttendanceRow(r,programMap.get(visible.find(s=>s.id===r.slot_id)?.program_id)));
   for(const r of legacy.filter(r=>!mine||r.member_id===me.id))body.append(festivalAttendanceRow(r,"기존 배치"));
   return;
  }
  const need=visible.reduce((n,s)=>n+s.needed,0),filled=shifts.filter(r=>visible.some(s=>s.id===r.slot_id)).length;
  body.append(el("div",{class:"staff-overview"},festivalMeta("필요 인원",need+"명·회차"),festivalMeta("배정",filled+"명·회차"),festivalMeta("부족",visible.reduce((n,s)=>n+Math.max(0,s.needed-shifts.filter(r=>r.slot_id===s.id).length),0)+"명·회차")));
  if(!visible.length){body.append(festivalEmpty(mine?"이 날짜에 내 배치가 없어요.":"이 날짜에 프로그램 배치 시간이 없어요."));}
  if(legacy.length)body.append(el("section",{class:"staff-fairness"},el("h3",{},"기존 배치"),...legacy.filter(r=>!mine||r.member_id===me.id).map(r=>el("p",{class:"meta"},r.staff_name+" · "+festivalDate(r)))));
  const items=visible.map(s=>({...s,program_title:programMap.get(s.program_id)}));
  if(items.length){
   const grouped=new Map();
   for(const s of items){const key=s.program_id+"|"+s.team_id;if(!grouped.has(key))grouped.set(key,{day:staffDate,label:s.program_title+" · "+team(s.team_id),items:[]});grouped.get(key).items.push(s);}
   drawFestivalGrid(body,[...grouped.values()],s=>{
    const assigned=shifts.filter(r=>r.slot_id===s.id);
    return el("button",{type:"button",class:"festival-time-event staff-event",onclick:()=>run(()=>canManageStaff(s.team_id)?festivalSlotForm(s):festivalSlotDetails(s,assigned,allShifts))},
     el("strong",{},s.role_name||assigned.map(r=>r.staff_name).join(", ")||"미배정"),
     s.role_name?el("small",{},assigned.map(r=>r.staff_name).join(", ")||"미배정"):null,
     el("small",{},assigned.length+"/"+s.needed+"명"));
   });
  }
  const people=[...new Set(shifts.map(r=>r.member_id).filter(Boolean))];
  body.append(el("section",{class:"staff-fairness"},el("h3",{},"일일 근무시간"),el("p",{class:"meta"},"선택한 날짜의 전체 축제 배치를 합산해요. 위원을 누르면 상세 시간을 볼 수 있어요."),
   el("div",{class:"staff-person-list"},...people.filter(id=>!mine||id===me.id).map(id=>el("button",{type:"button",class:"staff-person",onclick:()=>run(()=>festivalPersonDetails(id,staffDate))},
    el("strong",{},member(id)),el("span",{},minutesLabel(workMinutes(allShifts.filter(r=>r.member_id===id),staffDate))))))));
 }catch(e){if(body.isConnected)body.replaceChildren(el("p",{class:"error"},errorText(e)));}
}
async function festivalPersonDetails(id,day){
 const {data,error}=await db.from("portal_festival_shifts").select("*").eq("member_id",id).order("starts_at");
 if(error)throw error;
 const rows=data||[],days=new Set();
 for(const r of rows){let d=seoulDay(new Date(r.starts_at));const last=seoulDay(new Date(Date.parse(r.ends_at)-1));for(let i=0;d<=last&&i<2;i++,d=addDays(d,1))days.add(d);}
 const body=el("div",{class:"form"},el("h3",{},member(id)),el("p",{class:"onsite-guide"},day+" · 예정 "+minutesLabel(workMinutes(rows,day))));
 for(const d of [...days].sort())body.append(el("div",{class:"staff-person"},el("strong",{},d),el("span",{},minutesLabel(workMinutes(rows,d)))));
 dialog("위원별 근무시간",body);
}
function festivalSlotDetails(slot,assigned,allShifts){
 const body=el("div",{class:"form"},el("h3",{},slot.program_title),el("p",{class:"meta"},festivalDate(slot)+" · "+team(slot.team_id)),
  el("p",{},"배정 "+assigned.length+" / 필요 "+slot.needed+"명"));
 for(const r of assigned)body.append(el("button",{type:"button",class:"staff-person",onclick:()=>r.member_id&&run(()=>festivalPersonDetails(r.member_id,staffDate))},
  el("strong",{},r.staff_name),el("span",{},minutesLabel(workMinutes(allShifts.filter(x=>x.member_id===r.member_id),staffDate)))));
 if(canManageStaff(slot.team_id))body.append(btn("위원 배정 변경",()=>run(()=>festivalAssignForm(slot,assigned)),"btn primary"),
  btn("배치 시간 수정",()=>run(()=>festivalSlotForm(slot)),"btn"));
 dialog("프로그램 인력 배치",body);
}
async function festivalAssignForm(slot,assigned){
 const all=await loadDayShifts(staffDate);
 const selected=new Set(assigned.map(r=>r.member_id).filter(Boolean));
 const choices=members.filter(m=>memberAvailable(m)&&requestTeamMember(m.team_id,slot.team_id));
 const checks=choices.map(m=>{
  const conflict=all.some(r=>r.member_id===m.id&&r.slot_id!==slot.id&&Date.parse(r.starts_at)<Date.parse(slot.ends_at)&&Date.parse(r.ends_at)>Date.parse(slot.starts_at));
  const locked=assigned.some(r=>r.member_id===m.id&&(r.checked_in_at||r.arrival_status!=="pending"));
  const check=input("checkbox","",{checked:selected.has(m.id),disabled:locked||(!selected.has(m.id)&&conflict)});
  return {m,check,node:el("label",{class:"staff-choice"},check,el("span",{},m.name,el("small",{},minutesLabel(workMinutes(all.filter(r=>r.member_id===m.id),staffDate))+(conflict?" · 시간 중복":"")+(locked?" · 출근 완료":""))))};
 });
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"배정 저장");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;try{
   const ids=[...new Set([...checks.filter(c=>c.check.checked).map(c=>c.m.id),...assigned.map(r=>r.member_id).filter(id=>id&&!choices.some(m=>m.id===id))])];
   const {error}=await db.rpc("portal_festival_assign_slot",{p_slot:slot.id,p_members:ids});if(error)throw error;
   closeModal();render();toast("위원 배정을 저장했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("p",{class:"meta"},team(slot.team_id)+" · 필요 "+slot.needed+"명 · 위원별 오늘 예정 시간"),el("div",{class:"staff-choice-list"},...checks.map(c=>c.node)),err,save);
 dialog("위원 배정",form);
}
async function festivalSlotForm(row=null,seed=null){
 const {data:programs,error}=await db.from("portal_festival_info").select("id,title,starts_at,ends_at,responsible_team_id").eq("category","program").eq("festival_type",festivalType).order("starts_at");
 if(error)throw error;
 if(!programs?.length){toast("먼저 이 축제의 진행 프로그램을 등록해 주세요.");return;}
 const allowed=teams.filter(t=>canManageStaff(t.id)&&t.unit_type!=="leadership");
 const program=select(programs.map(p=>[p.id,p.title]),row?.program_id||seed?.program_id||programs[0].id);
 const teamSel=select(allowed.map(t=>[t.id,team(t.id)]),row?.team_id||seed?.team_id||allowed.find(t=>t.id===me.team_id)?.id||allowed[0]?.id||"");
 const day=input("date",row?seoulDay(new Date(row.starts_at)):seed?.day||staffDate,{required:true});
 const start=input("time",row?timeLabel(row.starts_at):seed?.start||"09:00",{required:true}),end=input("time",row?timeLabel(row.ends_at):seed?.end||"10:00",{required:true});
 const endDay=input("date",row?seoulDay(new Date(row.ends_at)):seed?.endDay||seed?.day||staffDate,{required:true});
 const needed=input("number",row?.needed||seed?.needed||3,{min:1,max:100,required:true,step:1});
 const role=input("text",row?.role_name||"",{maxLength:100,placeholder:"선택 입력"});
 const selected=new Set(),locked=new Set();
 if(row){const {data,error}=await db.from("portal_festival_shifts").select("*").eq("slot_id",row.id);if(error)throw error;
  for(const r of data||[]){if(r.member_id)selected.add(r.member_id);if(r.member_id&&(r.checked_in_at||r.arrival_status!=="pending"))locked.add(r.member_id);}
 }
 const choices=el("div",{class:"staff-choice-list"}),count=el("p",{class:"meta"}),err=el("p",{class:"error",role:"alert"});
 let generation=0;
 const refresh=async()=>{
  const gen=++generation;choices.replaceChildren(el("p",{class:"meta"},"위원 목록을 불러오는 중이에요."));
  const a=day.value&&start.value?Date.parse(iso(day.value+"T"+start.value)):NaN;
  let b= endDay.value&&end.value?Date.parse(iso(endDay.value+"T"+end.value)):NaN;
  const choicesMembers=members.filter(m=>memberAvailable(m)&&requestTeamMember(m.team_id,teamSel.value));
  let shifts=[];
  if(Number.isFinite(a)&&Number.isFinite(b)&&b>a){
   const result=await db.from("portal_festival_shifts").select("id,slot_id,member_id,starts_at,ends_at").lt("starts_at",new Date(b).toISOString()).gt("ends_at",new Date(a).toISOString());
   if(result.error){if(gen===generation)err.textContent=errorText(result.error);return;}shifts=result.data||[];
  }
  if(gen!==generation)return;
  choices.replaceChildren();
  const updateCount=()=>{count.textContent="선택 "+selected.size+" / 필요 "+needed.value+"명";};updateCount();
  for(const m of choicesMembers){
   const conflict=shifts.some(r=>r.member_id===m.id&&r.slot_id!==row?.id);
   const check=input("checkbox","",{checked:selected.has(m.id),disabled:locked.has(m.id)||(!selected.has(m.id)&&conflict)});
   check.addEventListener("change",()=>{if(check.checked)selected.add(m.id);else selected.delete(m.id);updateCount();});
   choices.append(el("label",{class:"staff-choice"},check,el("span",{},m.name,el("small",{},conflict?"시간 중복":locked.has(m.id)?"출퇴근 기록 있음":"선택 가능"))));
  }
  if(!choicesMembers.length)choices.append(el("p",{class:"meta"},"이 팀에 배정할 위원이 없어요."));
 };
 const programTime=el("p",{class:"meta staff-program-time"});
 let previousDay=day.value;
 const showProgramTime=()=>{
  const p=programs.find(x=>x.id===program.value);
  const format=v=>seoulDay(new Date(v))+" "+timeLabel(v);
  programTime.textContent=p?.starts_at&&p?.ends_at?"프로그램 시간 · "+format(p.starts_at)+" ~ "+format(p.ends_at):"프로그램 시간이 아직 정해지지 않았어요.";
 };
 const fill=(before=0,after=0,applyTeam=false)=>{
  const p=programs.find(x=>x.id===program.value);if(!p)return;
  if(p.starts_at){
   const a=new Date(Date.parse(p.starts_at)-before*60000);
   day.value=seoulDay(a);start.value=timeLabel(a);previousDay=day.value;
   if(!p.ends_at)endDay.value=day.value;
  }
  if(p.ends_at){
   const b=new Date(Date.parse(p.ends_at)+after*60000);
   endDay.value=seoulDay(b);end.value=timeLabel(b);
  }
  if(applyTeam&&allowed.some(t=>t.id===p.responsible_team_id)&&teamSel.value!==p.responsible_team_id){
   teamSel.value=p.responsible_team_id;
   for(const id of [...selected])if(!locked.has(id))selected.delete(id);
  }
 };
 const timeTools=el("div",{class:"staff-time-tools"},
  btn("프로그램 시간으로 맞추기",()=>{fill();run(refresh);},"btn"),
  btn("준비·정리 각 30분",()=>{fill(30,30);run(refresh);},"btn"));
 program.addEventListener("change",()=>{showProgramTime();if(!row)fill(0,0,true);run(refresh);});
 teamSel.addEventListener("change",()=>{for(const id of [...selected])if(!locked.has(id))selected.delete(id);run(refresh);});
 day.addEventListener("change",()=>{
  const offset=previousDay&&endDay.value?Math.round((Date.parse(endDay.value)-Date.parse(previousDay))/86400000):0;
  if(day.value)endDay.value=addDays(day.value,Number.isFinite(offset)?Math.max(0,offset):0);
  previousDay=day.value;run(refresh);
 });
 for(const x of [start,end,endDay])x.addEventListener("change",()=>run(refresh));
 needed.addEventListener("input",()=>{count.textContent="선택 "+selected.size+" / 필요 "+needed.value+"명";});
 let continueEntry=false;
 const save=el("button",{type:"submit",class:"btn primary",onclick:()=>{continueEntry=false;}},"배치 저장");
 const next=!row?btn("저장 후 다음 배치",()=>{continueEntry=true;form.requestSubmit();},"btn"):null;
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;try{
   const a=iso(day.value+"T"+start.value),b=iso(endDay.value+"T"+end.value);
   if(!teamSel.value)throw Error("배치 팀을 선택해 주세요.");
   if(!a||!b||!Number.isFinite(Date.parse(a))||!Number.isFinite(Date.parse(b))||Date.parse(b)<=Date.parse(a))throw Error("종료 시간은 시작 시간보다 늦어야 해요.");
   if(Date.parse(b)-Date.parse(a)>86400000)throw Error("한 배치의 근무 시간은 최대 24시간이에요.");
   const valid=new Set(members.filter(m=>requestTeamMember(m.team_id,teamSel.value)).map(m=>m.id));
   if([...selected].some(id=>!valid.has(id)))throw Error("기존 배정 위원의 팀을 확인해 주세요.");
   const {error}=await db.rpc("portal_festival_save_slot",{p_slot:row?.id||null,p_program:program.value,p_team:teamSel.value,p_start:a,p_end:b,p_needed:Number(needed.value),p_role:role.value.trim(),p_members:[...selected]});
   if(error)throw error;staffDate=day.value;staffView="all";
   const nextSeed={program_id:program.value,team_id:teamSel.value,day:day.value,endDay:endDay.value,start:start.value,end:end.value,needed:Number(needed.value)};
   closeModal();render();toast("배치를 저장했어요.");
   if(continueEntry)await festivalSlotForm(null,nextSeed);
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},field("프로그램",program),programTime,field("배치 팀",teamSel),
  el("section",{class:"staff-time-section"},el("strong",{},"스태프 근무 시간"),
   el("p",{class:"meta"},"프로그램 시작 전이나 종료 후에도 자유롭게 설정할 수 있어요."),
   timeTools,field("시작 날짜",day),el("div",{class:"formrow"},field("시작 시간",start),field("종료 시간",end)),field("종료 날짜",endDay)),
  field("역할 · 선택",role),field("필요 인원",needed),count,choices,err,el("div",{class:"actions"},save,next));
 if(row)form.append(btn("배치 삭제",()=>{if(window.confirm("위원 배정을 먼저 해제한 뒤 삭제할까요?"))run(async()=>{
  const {error}=await db.from("portal_festival_staff_slots").delete().eq("id",row.id);if(error)throw error;closeModal();render();
 });},"btn danger"));
 dialog(row?"배치 바로 수정":"프로그램 배치 등록",form);
 if(!row&&!seed)fill(0,0,true);showProgramTime();await refresh();
}
function festivalAttendanceRow(r,programTitle){
 const status=arrivalLabels[r.arrival_status]||"미출근",departure=departureLabels[r.departure_status]||"퇴근 전";
 const canRecord=r.member_id===me.id&&!!r.slot_id;
 return el("article",{class:"panel festival-attendance-card"},el("div",{class:"row between"},el("strong",{},r.staff_name),el("span",{class:"pill "+(["late","excused_absent","unexcused_absent"].includes(r.arrival_status)?"review":"")},status+" · "+departure)),
  el("div",{class:"festival-meta-row"},festivalMeta("프로그램",programTitle),festivalMeta("팀",team(r.team_id)),festivalMeta("예정",festivalDate(r)),festivalMeta("장소",r.location)),
  el("p",{class:"meta"},"출근 "+(r.checked_in_at?fmt(r.checked_in_at):"미기록")+" · 퇴근 "+(r.checked_out_at?fmt(r.checked_out_at):"미기록")),
  r.attendance_reason?el("p",{class:"meta"},"사유 · "+r.attendance_reason):null,
  el("div",{class:"actions"},canRecord&&!r.checked_out_at&&!["excused_absent","unexcused_absent"].includes(r.arrival_status)?btn(r.checked_in_at?"현장 퇴근":"현장 출근",()=>festivalCheckDialog(r,r.checked_in_at?"out":"in"),"btn small primary"):null,
   canManageStaff(r.team_id)?btn("상태 수정·이력",()=>run(()=>festivalAttendanceEdit(r)),"btn small"):null));
}
async function festivalAttendanceEdit(r){
 const arrival=select(Object.entries(arrivalLabels),r.arrival_status),departure=select(Object.entries(departureLabels),r.departure_status);
 const checkIn=input("datetime-local",localInput(r.checked_in_at)),checkOut=input("datetime-local",localInput(r.checked_out_at));
 const reason=el("textarea",{required:true,maxLength:1000,placeholder:"수정 사유를 입력해 주세요."},r.attendance_reason||"");
 const history=el("div",{class:"staff-history"}),err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"수정 저장");
 const sync=()=>{const absent=["pending","excused_absent","unexcused_absent"].includes(arrival.value);checkIn.disabled=absent;checkOut.disabled=absent;departure.disabled=absent;if(absent){checkIn.value="";checkOut.value="";departure.value="pending";}};
 arrival.addEventListener("change",sync);sync();
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;try{
   const {error}=await db.rpc("portal_festival_edit_attendance",{p_shift:r.id,p_arrival:arrival.value,p_departure:departure.value,p_in:checkIn.value?iso(checkIn.value):null,p_out:checkOut.value?iso(checkOut.value):null,p_reason:reason.value.trim()});
   if(error)throw error;closeModal();render();toast("출퇴근 상태와 수정 이력을 저장했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("strong",{},r.staff_name),field("출근 상태",arrival),field("실제 출근 · 한국 시간",checkIn),field("퇴근 상태",departure),field("실제 퇴근 · 한국 시간",checkOut),field("수정 사유",reason),err,save,el("h3",{},"수정 이력"),history);
 dialog("출퇴근 상태 수정",form);
 const {data,error}=await db.rpc("portal_festival_attendance_history",{p_shift:r.id});
 if(error){history.append(el("p",{class:"error"},errorText(error)));return;}
 history.append(...((data||[]).length?(data||[]).map(h=>el("p",{class:"meta"},fmt(h.created_at)+" · "+member(h.actor_id)+" · "+h.reason)):[el("p",{class:"meta"},"수정 이력이 없어요.")]));
}
async function festivalCheckDialog(r,action){
 const code=input("text","",{required:true,minLength:4,maxLength:4,placeholder:"영문·숫자 4자리",autocomplete:"off",autocapitalize:"characters"});
 code.addEventListener("input",()=>{code.value=code.value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,4);});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"기록하기");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;try{
   const {data,error}=await db.rpc("portal_festival_check_code",{p_shift:r.id,p_action:action,p_code:code.value});
   if(error)throw error;if(!data?.ok)throw Error(data?.error||"코드를 확인해 주세요.");
   closeModal();render();toast(action==="in"?"출근을 기록했어요.":"퇴근을 기록했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("p",{class:"meta"},"현장 담당자에게 받은 오늘의 프로그램 코드를 입력하세요."),field("당일 프로그램 코드",code),err,save);
 dialog(action==="in"?"출근 기록":"퇴근 기록",form);
}
async function festivalCodeDialog(){
 const {data,error}=await db.from("portal_festival_staff_slots").select("program_id,team_id,starts_at,ends_at").lt("starts_at",new Date(dayStart(staffDate)+86400000).toISOString()).gt("ends_at",new Date(dayStart(staffDate)).toISOString());
 if(error)throw error;
 const ids=[...new Set((data||[]).filter(s=>canManageStaff(s.team_id)).map(s=>s.program_id))];
 const {data:programs,error:pe}=await db.from("portal_festival_info").select("id,title").eq("festival_type",festivalType).eq("category","program");
 if(pe)throw pe;
 const options=(programs||[]).filter(p=>ids.includes(p.id));
 if(!options.length){toast("선택한 날짜에 관리할 수 있는 프로그램 배치가 없어요.");return;}
 const program=select(options.map(p=>[p.id,p.title]),options[0].id);
 const result=el("div",{class:"onsite-code-result",role:"status"}),err=el("p",{class:"error",role:"alert"});
 const load=async rotate=>{
  if(rotate&&!window.confirm("코드를 바꾸면 이전 코드는 사용할 수 없어요. 바꿀까요?"))return;
  result.replaceChildren();err.textContent="";
  try{
   const {data,error}=await db.rpc("portal_festival_day_code",{p_program:program.value,p_day:staffDate,p_rotate:rotate});
   if(error)throw error;result.append(el("strong",{},data.code),el("small",{},"해당 프로그램 담당자에게만 공유하세요."));
  }catch(e){err.textContent=errorText(e);}
 };
 program.addEventListener("change",()=>run(()=>load(false)));
 dialog("당일 프로그램 코드",el("div",{class:"form"},el("p",{class:"meta"},staffDate+" · 프로그램별 코드"),field("프로그램",program),result,err,btn("새 랜덤 코드로 변경",()=>run(()=>load(true)),"btn")));
 await load(false);
}
function festivalProgramDetails(row){
 const body=el("div",{class:"form"},el("h3",{},row.title),
  el("div",{class:"festival-meta-row"},festivalMeta("운영",festivalDate(row)),festivalMeta("위치",row.location),festivalMeta("담당",row.responsible_team_id?team(row.responsible_team_id):"")),
  row.building_code?btn("전체맵에서 장소 보기",()=>run(async()=>{
   const data=await campusData();if(!data.buildings.some(b=>b.code===row.building_code)){toast("현재 지도에서 제외된 장소예요.");return;}
   campusSelected=row.building_code;closeModal();festivalGo("map");
  }),"btn"):null,
  row.summary?richRender(row.summary):null,row.content?richRender(row.content):null,
  el("div",{class:"program-related"},el("h3",{},"현장 운영 자료"),
   row.manual_id?btn("매뉴얼 보기 →",()=>{closeModal();festivalGo("manual",row.manual_id);},"btn primary"):el("p",{class:"meta"},"연결된 매뉴얼이 없어요."),
   row.rain_id?btn("우천시대비 보기 →",()=>{closeModal();festivalGo("rain",row.rain_id);},"btn"):el("p",{class:"meta"},"연결된 우천 대응이 없어요.")),
  assetPanel("festival",row.id,false,cleanText(row.url)?[row.url]:[]));
 if(canManageReference()||canQuickFestivalRow(row))body.append(btn("프로그램 수정",()=>run(()=>editFestivalInfo(row,"program")),"btn small"));
 dialog("프로그램 상세",body);
}
function profileAvatar(m){
 const src=profilePhotos.get(m?.id);
 return el("span",{class:"avatar profile-avatar"},src?el("img",{src,alt:""}):(m?.name||"?").slice(0,1));
}
function profilePhotoForm(){
 const file=el("input",{type:"file",accept:"image/jpeg,image/png,image/webp","aria-label":"프로필 사진 선택"});
 const preview=el("div",{class:"profile-photo-preview"},profileAvatar(me));
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"사진 저장");
 let next=profilePhotos.get(me.id)||null,sequence=0;
 const show=()=>preview.replaceChildren(el("span",{class:"avatar profile-avatar"},next?el("img",{src:next,alt:"사진 미리보기"}):(me.name||"?").slice(0,1)));
 file.addEventListener("change",async()=>{
  const f=file.files?.[0],seq=++sequence;if(!f)return;
  err.textContent="";save.disabled=true;
  try{
   if(!["image/jpeg","image/png","image/webp"].includes(f.type)||f.size>10*1024*1024)throw Error("10MB 이하 JPG, PNG, WebP 사진을 선택해 주세요.");
   const bitmap=await createImageBitmap(f);if(seq!==sequence){bitmap.close();return;}
   const canvas=document.createElement("canvas");canvas.width=canvas.height=160;
   const side=Math.min(bitmap.width,bitmap.height),ctx=canvas.getContext("2d");
   ctx.fillStyle="#fff";ctx.fillRect(0,0,160,160);
   ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,160,160);bitmap.close();
   next=canvas.toDataURL("image/jpeg",0.8);show();
  }catch(e){err.textContent=errorText(e);}finally{if(seq===sequence)save.disabled=false;}
 });
 dialog("프로필 사진 수정",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{const {error}=await db.from("portal_profile_photos").upsert({member_id:me.id,avatar_data:next,updated_at:new Date().toISOString()});
   if(error)throw error;if(next)profilePhotos.set(me.id,next);else profilePhotos.delete(me.id);
   closeModal();render();toast("프로필 사진을 저장했어요.");
  }catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}
 }},preview,field("사진 선택",file),el("p",{class:"meta"},"사진은 정사각형으로 잘려 위원에게 표시돼요."),btn("기본 사진으로 변경",()=>{sequence++;next=null;file.value="";save.disabled=false;show();},"btn small"),err,save));
}
async function openMyStatus(){
 const {data,error}=await db.from("portal_member_status_messages").select("*").eq("member_id",me.id).maybeSingle();
 if(error)throw error;memberStatusForm(data);
}
function memberStatusForm(row){
 const message=input("text",row?.message||"",{maxLength:12,placeholder:"예: 회의 준비 중",autocomplete:"off"});
 const count=el("small",{class:"meta"},message.value.length+"/12");
 message.addEventListener("input",()=>{count.textContent=message.value.length+"/12";});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"저장");
 dialog("내 상태메시지",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;
  try{const {error}=await db.from("portal_member_status_messages").upsert({member_id:me.id,message:message.value.trim(),updated_at:new Date().toISOString()});
   if(error)throw error;closeModal();render();toast("상태메시지를 저장했어요.");
  }catch(ex){err.textContent=errorText(ex);}finally{save.disabled=false;}
 }},field("상태메시지 · 최대 12자",message),count,el("p",{class:"meta"},"비워 저장하면 개인 상태메시지가 지워져요."),err,save));
}
async function organizationPage(main){
 header(main,"위원회 조직도","팀별 구성과 역할을 확인하고, 운영 연락처와 비상 연락망을 함께 관리하세요.",canManageReference()?[btn("+ 비상 연락처",()=>editEmergencyContact(null),"btn primary")]:[]);
 main.append(el("div",{class:"festival-tabs"},btn("조직도",()=>{orgTab="chart";render();},"scope-button "+(orgTab==="chart"?"selected":"")),btn("비상 연락망",()=>{orgTab="emergency";render();},"scope-button "+(orgTab==="emergency"?"selected":""))));
 if(orgTab==="emergency"){
  const list=el("div",{class:"emergency-list"});main.append(list);
  try{const {data,error}=await db.from("portal_emergency_contacts").select("*").order("sort_order").order("name");if(error)throw error;if(!data?.length){list.append(el("div",{class:"empty"},canManageReference()?"연락처가 아직 없어요. 비상 시 연락할 담당자와 번호를 등록해 주세요.":"등록된 비상 연락처가 아직 없어요."));return;}
   for(const c of data){const phone=String(c.phone||"");list.append(el("article",{class:"panel emergency-card"},el("div",{class:"emergency-main"},el("div",{class:"eyebrow"},c.team_id?team(c.team_id):"위원회 공통"),el("h3",{},c.name),el("p",{class:"meta"},c.role||"비상 연락처")),el("a",{class:"emergency-phone",href:"tel:"+phone.replace(/[^+0-9]/g,"")},phone),canManageReference()?el("div",{class:"actions"},btn("수정",()=>editEmergencyContact(c),"btn small"),btn("삭제",()=>removeEmergencyContact(c),"btn small danger")):null));}
  }catch(e){list.append(el("div",{class:"empty"},"비상 연락망 저장소를 준비 중이에요. 관리자에게 문의해 주세요."));}return;
 }
 const [{data:personal,error:pe},{data:teamStatuses,error:te},{data:publicInfo,error:ie}]=await Promise.all([
  db.from("portal_member_status_messages").select("*"),db.from("portal_dashboard_team_status").select("*"),db.rpc("portal_org_member_summary")
 ]);
 if(!main.isConnected)return;
 if(pe)main.append(el("p",{class:"error"},"개인 상태메시지를 불러오지 못했어요."));
 if(ie)main.append(el("p",{class:"error"},"조직도 학과 정보를 불러오지 못했어요."));
 const infoMap=new Map((publicInfo||[]).map(r=>[r.member_id,r]));
 const personalMap=new Map((personal||[]).map(r=>[r.member_id,r.message]));
 const teamMap=new Map((te?[]:teamStatuses||[]).map(r=>[r.team_id,r.message]));
 const personRow=m=>{
  const status=personalMap.get(m.id)||(["chair","vice","team_lead","deputy_lead","part_lead"].includes(m.job_title)?teamMap.get(m.team_id):"")||"";
  const info=infoMap.get(m.id);
  const short=Array.from(status).length>12?Array.from(status).slice(0,12).join("")+"…":status;
  return el("div",{class:"org-person"},profileAvatar(m),
   el("span",{class:"org-person-info"},el("span",{class:"org-name-line"},el("strong",{},m.name),
    short?el("span",{class:"org-status",title:status},short):null),el("small",{},jobLabel(m.job_title)),
    info&&(info.department||info.student_prefix)?el("small",{class:"meta"},[info.department,info.student_prefix?info.student_prefix+"학번":""].filter(Boolean).join(" · ")):null),
   m.id===me.id?btn("수정",()=>run(openMyStatus),"btn small org-status-edit"):null);
 };
 const byTeam=new Map(teams.map(t=>[t.id,members.filter(m=>m.team_id===t.id&&m.active!==false&&!m.removed_at)]));
 const ordered=[...teams.filter(t=>!t.parent_id),...teams.filter(t=>t.parent_id)];const root=el("div",{class:"org-chart"});main.append(root);
 for(const t of ordered){const people=byTeam.get(t.id)||[];if(t.unit_type==="parent"&&!people.length&&!teams.some(c=>c.parent_id===t.id))continue;root.append(el("section",{class:"panel org-team"},el("h2",{},team(t.id)),el("div",{class:"org-people"},...(people.length?people.map(personRow):[el("p",{class:"meta"},"등록된 위원이 없어요.")]))));}
}
function editEmergencyContact(row){
 const name=input("text",row?.name||"",{required:true,maxLength:100,placeholder:"이름 또는 기관"});const role=input("text",row?.role||"",{required:true,maxLength:120,placeholder:"예: 안전 담당, 시설 당직실"});const teamSelect=select([["","위원회 공통"],...teams.map(t=>[t.id,team(t.id)])],row?.team_id||"");const phone=input("tel",row?.phone||"",{required:true,maxLength:50,placeholder:"전화번호"});const order=input("number",row?.sort_order??0,{min:0,step:1});
 const f=el("form",{class:"form",onsubmit:async e=>{e.preventDefault();const save=f.querySelector('[type="submit"]');save.disabled=true;try{const payload={name:name.value.trim(),role:role.value.trim(),team_id:teamSelect.value||null,phone:phone.value.trim(),sort_order:Number(order.value)||0,updated_by:me.id,updated_at:new Date().toISOString()};const result=row?await db.from("portal_emergency_contacts").update(payload).eq("id",row.id):await db.from("portal_emergency_contacts").insert(payload);if(result.error)throw result.error;closeModal();render();toast("비상 연락처를 저장했어요.");}catch(err){toast(errorText(err));save.disabled=false;}}},field("이름 또는 기관",name),field("담당",role),field("소속 팀",teamSelect),field("전화번호",phone),field("표시 순서",order),el("button",{type:"submit",class:"btn primary"},row?"수정 저장":"등록"));dialog(row?"비상 연락처 수정":"비상 연락처 등록",f,true);
}
async function removeEmergencyContact(row){if(!window.confirm("이 연락처를 삭제할까요?"))return;await run(async()=>{const {error}=await db.from("portal_emergency_contacts").delete().eq("id",row.id);if(error)throw error;render();toast("비상 연락처를 삭제했어요.");});}

let genericListPage=1,genericListKey="";
function listPage(main,kind){
 const desc={task:"팀별 업무와 담당자, 진행률을 공유하세요.",request:"다른 팀에 제작과 협업을 요청하고 진행 상황을 확인하세요.",meeting:"회의 시간을 공유하고 참석 가능 여부를 모아 보세요.",room:"위원회실 사용 시간을 확인하고 예약하세요."};
 header(main,kinds[kind],desc[kind],[btn("+ "+kinds[kind]+" 등록",()=>editForm(null,kind),"btn primary")]);
 const availableTeams=kind==="task"&&!seesAllTeams()?teamOptions().filter(([id])=>id===me.team_id):teamOptions();
 const ts=select([["","모든 팀"],...availableTeams],filterTeam,{onchange:e=>{filterTeam=e.target.value;genericListPage=1;render();}});
 const st=select([["","모든 상태"],...Object.entries(statuses)],filterStatus,{onchange:e=>{filterStatus=e.target.value;genericListPage=1;render();}});
 main.append(el("div",{class:"filters"},ts,st));
 let rs=records.filter(r=>r.kind===kind&&(!filterTeam||r.team_id===filterTeam||r.target_team_id===filterTeam)&&(!filterStatus||r.status===filterStatus)).reverse();
 if(["meeting","room"].includes(kind))rs.sort((a,b)=>(a.start_at||"").localeCompare(b.start_at||""));
 const key=[kind,filterTeam,filterStatus].join(":");if(key!==genericListKey){genericListKey=key;genericListPage=1;}
 const pages=Math.max(1,Math.ceil(rs.length/10));genericListPage=Math.min(genericListPage,pages);
 main.append(cards(rs.slice((genericListPage-1)*10,genericListPage*10)));
 if(pages>1)main.append(cnPager(genericListPage,pages,n=>{genericListPage=n;render();}));
}
const addDays=(key,n)=>new Date(Date.parse(key+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
const sundayOf=key=>addDays(key,-new Date(key+"T00:00:00Z").getUTCDay());
const dayStart=key=>Date.parse(key+"T00:00:00+09:00");
const dayLabel=key=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",weekday:"short"}).format(new Date(dayStart(key)+43200000));
const timeLabel=d=>new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(d));
const canOrganizeMeeting=r=>seesAllTeams()||r.created_by===me.id||(r.calendar_scope!=="leaders"&&requestTeamMember(me.team_id,r.team_id));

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
 if(!meetingWeek)meetingWeek=sundayOf(today());
 header(main,"회의 일정","참석 가능 시간을 모으고 확정된 회의를 주간회의일정에서 확인하세요.",
  [btn("빠른 등록",()=>editForm(null,"meeting","",false,true),"btn"),btn("+ 회의 등록",()=>editForm(null,"meeting"),"btn primary")]);
 const pending=records.filter(r=>r.kind==="meeting"&&r.status==="todo"&&showMeeting(r)).sort((a,b)=>a.start_at.localeCompare(b.start_at));
 const board=el("div",{class:"pending-board"});
 main.append(el("section",{class:"panel section"},el("div",{class:"row between sectionhead"},
  el("h2",{},"미확정 회의"),el("span",{class:"pill"},pending.length+"건")),board));
 let pendingPage=1;
 const loadBoard=async()=>{
  const pages=Math.max(1,Math.ceil(pending.length/5));pendingPage=Math.min(pendingPage,pages);
  const visible=pending.slice((pendingPage-1)*5,pendingPage*5);
  if(!pending.length){board.replaceChildren(el("p",{class:"empty"},"미확정 회의가 없어요."));return;}
  board.replaceChildren(el("p",{class:"meta"},"참석 응답을 불러오는 중이에요."));
  try{
   const ids=visible.map(r=>r.id);
   const [slots,rs]=await Promise.all([relatedRows("portal_meeting_slots","record_id",ids,"start_at"),relatedRows("portal_rsvps","record_id",ids,"record_id")]);
   const votes=await relatedRows("portal_slot_votes","slot_id",slots.map(s=>s.id),"slot_id");
   if(!board.isConnected)return;
   board.replaceChildren(...visible.map(r=>{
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
   if(pages>1)board.append(cnPager(pendingPage,pages,n=>{pendingPage=n;run(loadBoard);}));
  }catch(e){board.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>run(loadBoard),"btn small"));}
 };
 run(loadBoard);
 const planner=el("section",{class:"panel section"});
 main.append(planner);weeklyPlanner(planner);
 const cancelled=records.filter(r=>r.kind==="meeting"&&r.status==="cancelled"&&showMeeting(r));
 if(cancelled.length){
  const history=el("details",{class:"panel section"},el("summary",{},"취소된 회의 · "+cancelled.length+"건")),list=el("div",{class:"form"});let n=1;
  const draw=()=>{list.replaceChildren(cards(cancelled.slice((n-1)*8,n*8)));const pages=Math.ceil(cancelled.length/8);if(pages>1)list.append(cnPager(n,pages,v=>{n=v;draw();}));};
  draw();history.append(list);main.append(history);
 }
}
function confirmMeeting(r,slot){
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"회의 확정");
 dialog("회의 시간 확정",el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   const {data,error}=await db.from("portal_records").update({status:"doing",start_at:slot.start_at,end_at:slot.end_at,confirmed_slot_id:slot.id})
    .eq("id",r.id).eq("status","todo").select("id").maybeSingle();
   if(error)throw error;if(!data)throw Error("이미 확정되었거나 수정 권한이 없어요.");
   meetingWeek=sundayOf(seoulDay(new Date(slot.start_at)));closeModal();await loadData();render();toast("회의를 확정하고 주간회의일정에 옮겼어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("strong",{},r.title),el("p",{},fmt(slot.start_at)+" ~ "+fmt(slot.end_at)),err,save,btn("취소",closeModal)));
}
function weeklyPlanner(container){
 const days=Array.from({length:7},(_,i)=>addDays(meetingWeek,i));
 const weekdays=["일","월","화","수","목","금","토"];
 const confirmed=records.filter(r=>r.kind==="meeting"&&["doing","done"].includes(r.status)&&showMeeting(r));
 const shift=n=>{meetingWeek=addDays(meetingWeek,n);meetingSelectedDay=null;render();};
 const jump=input("date",meetingSelectedDay||meetingWeek,{ "aria-label":"주간회의 날짜 선택"});
 jump.addEventListener("change",()=>{if(!jump.value)return;meetingSelectedDay=jump.value;meetingWeek=sundayOf(jump.value);render();});
 container.classList.add("weekly-meetings");
 container.append(el("div",{class:"row between sectionhead"},el("h2",{},"주간회의일정"),
  el("div",{class:"actions"},btn("‹ 이전 주",()=>shift(-7),"btn small"),btn("이번 주",()=>{meetingSelectedDay=today();meetingWeek=sundayOf(today());render();},"btn small"),btn("다음 주 ›",()=>shift(7),"btn small"))),
  el("div",{class:"planner-jump"},field("날짜로 이동",jump)),
  el("p",{class:"meta planner-range"},dayLabel(days[0])+" ~ "+dayLabel(days[6])+" · 한국 시간"));
 const head=el("div",{class:"week-head"},...days.map((key,i)=>el("div",{class:(i===0?"sunday ":i===6?"saturday ":"")+(key===meetingSelectedDay?"selected-day ":"")+(key===today()?"current-day":""),"aria-label":dayLabel(key)+(key===today()?" 오늘":"")},
  el("span",{class:"week-weekday"},weekdays[i]),el("span",{class:"week-date"},Number(key.slice(5,7))+"/"+Number(key.slice(8,10))))));
 let count=0;
 const cols=days.map(key=>{
  const start=dayStart(key),end=start+86400000;
  const list=confirmed.filter(r=>Date.parse(r.start_at)<end&&Date.parse(r.end_at)>start).sort((a,b)=>Date.parse(a.start_at)-Date.parse(b.start_at)||Date.parse(a.end_at)-Date.parse(b.end_at));
  count+=list.length;
  const col=el("div",{class:"week-day"+(key===today()?" current-day":"")+(key===meetingSelectedDay?" selected-day":""),"aria-label":dayLabel(key)});
  for(const r of list){
   const color=r.calendar_color||calendarColor(recordScope(r));
   const from=Date.parse(r.start_at)<start?"00:00":timeLabel(r.start_at);
   const to=Date.parse(r.end_at)>=end?"24:00":timeLabel(r.end_at);
   const label=r.title+" · "+fmt(r.start_at)+" ~ "+fmt(r.end_at)+(r.location?" · "+r.location:"");
   col.append(el("button",{type:"button",class:"week-event"+(r.status==="done"?" finished":""),style:{backgroundColor:color+"25",borderTopColor:color},title:label,"aria-label":label,onclick:()=>run(()=>details(r))},
    el("strong",{class:"week-title"},r.title),
    el("span",{class:"week-time"},el("span",{},from),el("span",{class:"week-until"},to)),
    el("small",{class:"week-status"},r.status==="done"?"완료":"확정")));
  }
  if(!list.length)col.append(el("span",{class:"week-empty","aria-hidden":"true"},"·"));
  return col;
 });
 container.append(el("div",{class:"week-scroll"},el("div",{class:"week-grid"},head,el("div",{class:"week-body"},...cols))));
 if(!count)container.append(el("p",{class:"meta week-empty-message"},"이 주에 확정된 회의가 없어요."));
}
const roomPurposes={team_meeting:"팀 회의",meeting:"미팅",team_work:"팀 업무",personal:"개인 사용",other:"기타"};
const roomDecisions={pending:"승인 대기",approved:"예약 확정",rejected:"거절",withdrawn:"신청·예약 취소",revoked:"예약 취소"};
const roomManager=()=>["chair","vice"].includes(me?.job_title);
let roomDay=null,roomBoardTab="pending",roomBoardPage=1,roomOverview=null;
const roomRange=r=>seoulDay(new Date(r.start_at))===seoulDay(new Date(r.end_at))?dayLabel(seoulDay(new Date(r.start_at)))+" "+timeLabel(r.start_at)+" ~ "+timeLabel(r.end_at):fmt(r.start_at)+" ~ "+fmt(r.end_at);
const roomOwner=r=>[r.applicant,r.team_id?team(r.team_id):null].filter(Boolean).join(" · ")||"위원회실 사용";
const roomTime=(ms,day)=>ms===dayStart(day)+86400000?"24:00":timeLabel(ms);
const roomDuration=ms=>{const n=Math.round(ms/60000);return [Math.floor(n/60)?Math.floor(n/60)+"시간":"",n%60?n%60+"분":""].filter(Boolean).join(" ")||"0분";};
function roomSegments(day,schedule){
 const from=dayStart(day),to=from+86400000;
 const occupied=(schedule||[]).filter(r=>r.decision==="approved"&&Date.parse(r.start_at)<to&&Date.parse(r.end_at)>from)
  .map(r=>({start:Math.max(from,Date.parse(r.start_at)),end:Math.min(to,Date.parse(r.end_at)),reservation:r}))
  .sort((a,b)=>a.start-b.start||a.end-b.end);
 const spans=[];let cursor=from;
 for(const slot of occupied){
  if(slot.start>cursor)spans.push({start:cursor,end:slot.start,reservation:null});
  spans.push(slot);cursor=Math.max(cursor,slot.end);
 }
 if(cursor<to)spans.push({start:cursor,end:to,reservation:null});
 return spans;
}
const nextRoomStart=span=>Math.max(span.start,Math.ceil(Date.now()/60000)*60000);
const roomOverlap=(start,end,schedule)=>!!schedule?.some(r=>r.decision==="approved"&&Date.parse(r.start_at)<end&&Date.parse(r.end_at)>start);
function roomChooseSlot(span){
 const start=nextRoomStart(span);
 if(start>=span.end){toast("이미 지난 시간이에요.");return;}
 roomForm({start,end:Math.min(start+3600000,span.end)});
}
function roomOpenForm(){
 let day=roomDay&&roomDay>=today()?roomDay:today();
 const schedule=roomOverview?.schedule||[];
 const inWeek=roomOverview?.week===sundayOf(day);
 if(inWeek){
  const available=roomSegments(day,schedule).filter(s=>!s.reservation&&nextRoomStart(s)<s.end);
  const prefer=day===today()?Date.now():dayStart(day)+9*3600000;
  const free=available.find(s=>s.end>prefer)||available[0];
  if(free){roomChooseSlot({...free,start:Math.max(free.start,free.end>prefer?prefer:free.start)});return;}
 }
 const defaultStart=day===today()?Math.ceil(Date.now()/1800000)*1800000:dayStart(day)+9*3600000;
 roomForm({start:defaultStart,end:defaultStart+3600000});
}
function roomPresencePanel(compact=false){
 const panel=el("section",{class:"room-presence"+(compact?" dashboard-room-presence":""),"aria-label":"위원회실 현재 이용자"});
 let people=null,busy=false,failed=false;
 const draw=()=>{
  const mine=people?.some(p=>p.is_mine)||false;
  const status=el("div",{class:"room-presence-status","aria-live":"polite"},
   el("strong",{},compact?"위원회실":"지금 사용 중"),
   el("span",{class:"room-presence-names"},failed?"현황 확인 실패":people===null?"확인 중…":compact?people.length+"명 사용 중":people.length?people.map(p=>p.name+(p.is_mine?"(나)":"")).join(" · "):"현재 체크인한 위원이 없어요."));
  const toggle=btn(failed&&compact?"다시 시도":mine?"사용 종료":"사용중",()=>failed&&compact?load():change(!mine),"btn small "+(mine?"":"primary"));
  toggle.disabled=busy||(!failed&&people===null)||(failed&&!compact);
  const refresh=btn("↻",()=>load(),"btn small room-presence-refresh");
  refresh.setAttribute("aria-label","현재 이용자 새로고침");refresh.disabled=busy;
  panel.replaceChildren(status,el("div",{class:"room-presence-actions"},toggle,compact?null:refresh));
 };
 const load=async()=>{
  if(busy)return;busy=true;draw();
  try{const {data,error}=await db.rpc("portal_room_presence_list");if(error)throw error;people=Array.isArray(data)?data:[];failed=false;}
  catch{failed=true;}finally{busy=false;if(panel.isConnected)draw();}
 };
 const change=async present=>{
  if(busy)return;busy=true;draw();
  try{const {data,error}=await db.rpc("portal_room_presence_set",{p_present:present});if(error)throw error;
   people=Array.isArray(data)?data:[];failed=false;toast(present?"사용중으로 표시했어요. 4시간 후 자동 종료돼요.":"사용을 종료했어요.");
  }catch(e){toast(errorText(e));}finally{busy=false;if(panel.isConnected)draw();}
 };
 const onVisible=()=>{if(!panel.isConnected){document.removeEventListener("visibilitychange",onVisible);return;}if(!document.hidden)load();};
 document.addEventListener("visibilitychange",onVisible);
 draw();queueMicrotask(load);return panel;
}
function roomPage(main){
 if(!roomDay)roomDay=today();
 header(main,"위원회실 예약","사용 목적에 맞춰 예약을 신청하고 확정된 사용 시간을 확인하세요.",
  [btn(roomManager()?"+ 빠른 등록":"+ 위원회실 사용 신청",roomOpenForm,"btn primary")]);
 const board=el("section",{class:"panel section room-panel"},el("h2",{},"예약 신청 게시판"),el("p",{class:"meta"},"신청 현황을 불러오는 중이에요."));
 const schedule=el("section",{class:"panel section room-panel"},el("h2",{},"시간별 사용 현황"),el("p",{class:"meta"},"확정된 예약을 불러오는 중이에요."));
 main.append(roomPresencePanel(),schedule,board);
 const requestedDay=roomDay;
 run(async()=>{
  try{
   const {data,error}=await db.rpc("portal_room_overview",{p_day:requestedDay});
   if(error)throw error;
   if(!board.isConnected||roomDay!==requestedDay)return;
   roomOverview={...data,week:sundayOf(requestedDay)};
   drawRoomBoard(board,data);drawRoomSchedule(schedule,data);
  }catch(e){
   if(!board.isConnected)return;
   const message=errorText(e);
   board.replaceChildren(el("h2",{},"예약 신청 게시판"),el("p",{class:"error"},message),btn("다시 불러오기",()=>render(),"btn small"));
   schedule.replaceChildren(el("h2",{},"시간별 사용 현황"),el("p",{class:"meta"},"예약 데이터를 불러오지 못했어요. 다시 시도해 주세요."));
  }
 });
}
function roomStatePill(r){return el("span",{class:"room-state "+r.decision},roomDecisions[r.decision]||"확인 필요");}
function roomBoardCard(r){
 const main=el("button",{type:"button",class:"room-request-main",onclick:()=>run(()=>roomDetails(r.id))},
  el("div",{class:"room-card-top"},el("span",{class:"room-purpose"},roomPurposes[r.purpose]||"기타"),roomStatePill(r),r.exclusive_use?el("span",{class:"exclusive-badge"},"독점 사용"):null),
  el("h3",{},r.title),el("p",{class:"room-request-time"},roomRange(r)),el("p",{class:"meta"},roomOwner(r)),
  r.reason?el("p",{class:"room-reason"}, "사유 · "+r.reason):null);
 const actions=el("div",{class:"room-request-actions"});
 if(roomManager()&&r.decision==="pending"){
  actions.append(btn("승인",()=>roomDecisionDialog(r,"approve"),"btn small primary"),btn("거절",()=>roomDecisionDialog(r,"reject"),"btn small danger"));
 }else if(r.is_mine&&r.decision==="pending"){
  actions.append(btn("신청 취소",()=>roomDecisionDialog(r,"cancel"),"btn small"));
 }
 return el("article",{class:"room-request-card"+(r.exclusive_use?" exclusive":"")},main,actions.children.length?actions:null);
}
function drawRoomBoard(board,data){
 const tabs=[["pending","승인 대기",data.pending||[]],["recent","처리 완료",data.recent||[]],["mine","내 신청",data.mine||[]]];
 const list=tabs.find(([key])=>key===roomBoardTab)?.[2]||[];
 const pages=Math.max(1,Math.ceil(list.length/5));roomBoardPage=Math.max(1,Math.min(roomBoardPage,pages));
 const tabbar=el("div",{class:"room-tabs","aria-label":"예약 신청 게시판 필터"},...tabs.map(([key,label,rows])=>
  el("button",{type:"button",class:"room-tab "+(key===roomBoardTab?"selected":""),"aria-pressed":String(key===roomBoardTab),onclick:()=>{roomBoardTab=key;roomBoardPage=1;drawRoomBoard(board,data);}},label,el("span",{},rows.length))));
 board.replaceChildren(...[el("div",{class:"row between sectionhead"},el("h2",{},"예약 신청 게시판"),el("span",{class:"room-state pending"},(data.pending||[]).length+"건 대기")),
  el("p",{class:"meta room-board-note"},(roomManager()?"승인하면 예약이 확정되고, 거절할 때는 사유를 작성해 주세요.":"승인 대기 중에는 시간이 확정되지 않아요. 처리 결과는 알림에서 확인해 주세요.")+(roomBoardTab!=="pending"&&list.length===100?" · 최근 100건 표시":"")),
  tabbar,
  el("div",{class:"room-requests"},...(list.length?list.slice((roomBoardPage-1)*5,roomBoardPage*5).map(roomBoardCard):[el("p",{class:"empty"},"표시할 신청이 없어요.")])),
  pages>1?el("div",{class:"room-pagination"},el("button",{type:"button",class:"btn small",disabled:roomBoardPage===1,onclick:()=>{roomBoardPage--;drawRoomBoard(board,data);}},"‹ 이전"),el("span",{class:"meta"},roomBoardPage+" / "+pages),el("button",{type:"button",class:"btn small",disabled:roomBoardPage===pages,onclick:()=>{roomBoardPage++;drawRoomBoard(board,data);}},"다음 ›")):null].filter(Boolean));
}
function drawRoomSchedule(schedule,data){
 const week=sundayOf(roomDay),days=Array.from({length:7},(_,i)=>addDays(week,i));
 const selectedDay=roomDay,rows=roomSegments(selectedDay,data.schedule),booked=rows.filter(s=>s.reservation);
 const duration=booked.reduce((sum,s)=>sum+(s.end-s.start),0);
 const pending=(data.pending||[]).filter(r=>Date.parse(r.start_at)<dayStart(selectedDay)+86400000&&Date.parse(r.end_at)>dayStart(selectedDay));
 const setDay=key=>{if(!key)return;roomDay=key;if(sundayOf(key)===week)drawRoomSchedule(schedule,data);else render();};
 const jump=input("date",selectedDay,{class:"room-date-picker","aria-label":"예약 현황 날짜 선택",onchange:e=>setDay(e.target.value)});
 const weekStrip=el("div",{class:"room-week","aria-label":"주간 날짜 선택"},
  ...days.map((key,i)=>{
   const slots=roomSegments(key,data.schedule).filter(s=>s.reservation);
   const minutes=slots.reduce((sum,s)=>sum+(s.end-s.start)/60000,0);
   const dayClass=i===0?" sun":i===6?" sat":"";
   return el("button",{type:"button",class:"room-weekday"+dayClass+(key===selectedDay?" selected":"")+(key===today()?" today":""),"aria-pressed":String(key===selectedDay),"aria-label":dayLabel(key)+" · 확정 "+slots.length+"건",onclick:()=>setDay(key)},
    el("span",{class:"room-weeklabel"},["일","월","화","수","목","금","토"][i]),el("strong",{},Number(key.slice(5,7))+"/"+Number(key.slice(8,10))),
    el("span",{class:"room-weekcount"},slots.length+"건"),
    el("span",{class:"room-mini-meter"},el("i",{style:{width:Math.min(100,minutes/1440*100)+"%"}})));
  }));
 const intervalBar=el("div",{class:"room-day-bar","aria-label":"24시간 사용 현황"},...rows.map(s=>
  el("span",{class:s.reservation?"occupied":"free",style:{flex:String(s.end-s.start)},title:roomTime(s.start,selectedDay)+"~"+roomTime(s.end,selectedDay)+" "+(s.reservation?s.reservation.title:"예약 가능")})));
 const slots=el("div",{class:"room-slots"},...rows.map(s=>{
  const times=el("div",{class:"room-slot-time"},el("strong",{},roomTime(s.start,selectedDay)),el("span",{},"~ "+roomTime(s.end,selectedDay)),el("small",{},roomDuration(s.end-s.start)));
  if(s.reservation){
   const r=s.reservation;
   return el("button",{type:"button",class:"room-slot occupied"+(r.exclusive_use?" exclusive":""),onclick:()=>run(()=>roomDetails(r.id))},times,
    el("div",{class:"room-slot-info"},el("span",{class:r.exclusive_use?"exclusive-badge":"room-state approved"},r.exclusive_use?"독점 사용 · 출입 금지":"예약 확정"),el("strong",{},r.title),el("small",{},roomPurposes[r.purpose]||"기타"," · ",roomOwner(r))),el("span",{class:"room-slot-arrow","aria-hidden":"true"},"›"));
  }
  const available=nextRoomStart(s)<s.end;
  return el("div",{class:"room-slot free"+(available?"":" elapsed")},times,el("div",{class:"room-slot-info"},el("strong",{},available?"예약 가능":"예약 없음 · 지난 시간"),
   el("small",{},available?"아직 확정된 예약이 없어요.":"")),available?btn(roomManager()?"등록":"신청",()=>roomChooseSlot(s),"btn small primary"):null);
 }));
 schedule.replaceChildren(...[el("div",{class:"row between sectionhead"},el("h2",{},"시간별 사용 현황"),btn("오늘",()=>setDay(today()),"btn small")),
  el("div",{class:"room-date-nav"},el("button",{type:"button",class:"btn small","aria-label":"이전 주",title:"이전 주",onclick:()=>setDay(addDays(selectedDay,-7))},"‹"),jump,el("button",{type:"button",class:"btn small","aria-label":"다음 주",title:"다음 주",onclick:()=>setDay(addDays(selectedDay,7))},"›")),
  weekStrip,el("div",{class:"room-day-summary"},el("h3",{},dayLabel(selectedDay)),el("div",{class:"room-summary-legend"},el("span",{},el("i",{class:"room-dot booked"}),"확정 "+roomDuration(duration)),el("span",{},el("i",{class:"room-dot available"}),"비어있음 "+roomDuration(86400000-duration)))),
  intervalBar,el("div",{class:"room-clock"},el("span",{},"00:00"),el("span",{},"06:00"),el("span",{},"12:00"),el("span",{},"18:00"),el("span",{},"24:00")),
  pending.length?el("p",{class:"room-pending-hint"},"이 날짜에 승인 대기 신청 "+pending.length+"건이 있어요. 확정 전에는 예약을 막지 않아요."):null,
  slots,el("p",{class:"meta room-board-note"},"한국 시간 기준 · 승인된 예약만 사용 중으로 표시합니다.")].filter(Boolean));
}
function roomCalendarSource(r){
 if(!r||!["schedule","meeting"].includes(r.kind)||["cancelled","done"].includes(r.status))return false;
 if(!r.start_at||!r.end_at||!Number.isFinite(Date.parse(r.start_at))||Date.parse(r.end_at)<=Date.now()||Date.parse(r.end_at)<=Date.parse(r.start_at))return false;
 if(r.kind==="meeting")return showMeeting(r);
 return canViewScope(recordScope(r))||(r.calendar_participant_ids||[]).includes(me.id);
}
function roomForm(options={}){
 const attachments=assetEditor("record",null);let savedId=null;
 const source=roomCalendarSource(options.source)?options.source:null;
 const fallback=Math.ceil(Date.now()/1800000)*1800000;
 const startMs=source?Date.parse(source.start_at):options.start||fallback,endMs=source?Date.parse(source.end_at):options.end||startMs+3600000;
 const initialStart=localInput(startMs),initialEnd=localInput(endMs);
 const title=input("text",source?.title||"",{required:true,maxLength:180,placeholder:"예: 무대팀 정기회의"});
 const purpose=select(Object.entries(roomPurposes),source?.kind==="meeting"?"meeting":"team_meeting");
 let formSchedule=roomOverview?.schedule||[],scheduleRequest=0;
 const note=richInput("",{maxLength:1000,placeholder:"추가 안내사항 (선택)"});
 const exclusive=input("checkbox","",{class:"exclusive-checkbox"});
 const exclusiveField=el("label",{class:"exclusive-option"},exclusive,el("span",{},el("strong",{},"독점 사용 신청"),el("small",{},"승인된 시간에는 다른 위원의 출입을 삼가도록 빨간색으로 표시해요.")));
 const startDate=input("date",initialStart.slice(0,10),{required:true});
 const startTime=input("time",initialStart.slice(11,16),{required:true,step:60});
 const endDate=input("date",initialEnd.slice(0,10),{required:true});
 const endTime=input("time",initialEnd.slice(11,16),{required:true,step:60});
 const custom=el("div",{class:"room-form-time"},field("종료 날짜",endDate),field("종료 시간",endTime));
 const preview=el("div",{class:"room-time-preview"}),err=el("p",{class:"error",role:"alert"});
 const durationChoices=el("div",{class:"room-duration-choices","aria-label":"사용 시간 선택"});
 const repeat=input("checkbox",""),repeatEnd=input("date",addDays(initialStart.slice(0,10),28));
 const weekdayNames=["일","월","화","수","목","금","토"];
 const weekdayOf=d=>new Date(d+"T00:00:00Z").getUTCDay();
 const weekChecks=weekdayNames.map((_,i)=>input("checkbox","",{checked:i===weekdayOf(initialStart.slice(0,10))}));
 const repeatInfo=el("p",{class:"meta",role:"status"});
 const repeatOptions=el("div",{class:"room-repeat-options"},
  el("div",{class:"room-weekdays"},...weekChecks.map((c,i)=>el("label",{class:"room-repeat-day"},c,weekdayNames[i]))),
  field("반복 종료 날짜 · 해당 날짜 포함",repeatEnd),repeatInfo);
 const repeatField=roomManager()?el("section",{class:"room-repeat"},el("label",{class:"checkfield"},repeat,"매주 반복 등록"),repeatOptions):null;
 let customWeekdays=false;
 const repeatDays=()=>{
  const first=startDate.value,last=repeatEnd.value;
  if(!first||!last||last<first)return [];
  const span=(Date.parse(last)-Date.parse(first))/86400000;
  if(!Number.isFinite(span)||span>366)return [];
  const selected=new Set(weekChecks.flatMap((c,i)=>c.checked?[i]:[])),days=[];
  if(!selected.size)return days;
  for(let d=first;d<=last;d=addDays(d,1))if(selected.has(weekdayOf(d)))days.push(d);
  return days;
 };
 const updateRepeat=()=>{
  repeatOptions.hidden=!repeat.checked;repeatEnd.required=repeat.checked;repeatEnd.disabled=!repeat.checked;
  const span=startDate.value&&repeatEnd.value?(Date.parse(repeatEnd.value)-Date.parse(startDate.value))/86400000:NaN;
  const days=repeatDays();
  repeatInfo.textContent=!Number.isFinite(span)||span<0?"시작일 이후의 종료 날짜를 선택해 주세요.":
   span>366?"반복 기간은 최대 1년까지 선택해 주세요.":!days.length?"반복할 요일을 선택해 주세요.":
   days.length+"회 예약 · "+dayLabel(days[0])+" ~ "+dayLabel(days.at(-1));
 };
 repeat.addEventListener("change",updateRepeat);repeatEnd.addEventListener("change",updateRepeat);
 for(const c of weekChecks)c.addEventListener("change",()=>{customWeekdays=true;updateRepeat();});
 startDate.addEventListener("change",()=>{
  if(!customWeekdays&&startDate.value)weekChecks.forEach((c,i)=>c.checked=i===weekdayOf(startDate.value));
  updateRepeat();
 });
 updateRepeat();
 const created=new Map(),attached=new Set();
 let duration=(endMs-startMs===3600000)?1:(endMs-startMs===7200000)?2:(endMs-startMs===10800000)?3:"custom";
 const timestamps=()=>[Date.parse(startDate.value+"T"+startTime.value+"+09:00"),Date.parse(endDate.value+"T"+endTime.value+"+09:00")];
 const update=()=>{
  let [start,end]=timestamps();
  if(duration!=="custom"&&Number.isFinite(start)){
   end=start+duration*3600000;const value=localInput(end);endDate.value=value.slice(0,10);endTime.value=value.slice(11,16);
  }
  custom.hidden=duration!=="custom";
  const valid=Number.isFinite(start)&&Number.isFinite(end)&&end>start&&end-start<=86400000;
  preview.replaceChildren(...[el("strong",{},valid?"사용 시간 · "+roomDuration(end-start):"사용 시간을 확인해 주세요."),
   valid?el("span",{},fmt(start)+" ~ "+fmt(end)):null,
   valid&&roomOverlap(start,end,formSchedule)?el("span",{class:"error"},"확정된 예약과 시간이 겹쳐요. 다른 시간을 선택해 주세요."):null].filter(Boolean));
  for(const b of durationChoices.querySelectorAll("button")){const selected=b.dataset.duration===String(duration);b.classList.toggle("selected",selected);b.setAttribute("aria-pressed",String(selected));}
 };
 for(const [value,label] of [[1,"1시간 사용"],[2,"2시간 사용"],[3,"3시간 사용"],["custom","직접 입력"]]){
  const b=btn(label,()=>{duration=value;update();if(value==="custom")endDate.focus();},"room-duration");b.dataset.duration=String(value);durationChoices.append(b);
 }
 for(const node of [startDate,startTime,endDate,endTime])node.addEventListener("change",update);
 const checkSchedule=async()=>{
  const day=startDate.value;if(!day)return;const request=++scheduleRequest;
  try{
   const {data,error}=await db.rpc("portal_room_overview",{p_day:day});
   if(error)throw error;if(request!==scheduleRequest)return;
   formSchedule=data?.schedule||[];update();
  }catch{if(request===scheduleRequest)formSchedule=[];}
 };
 startDate.addEventListener("change",checkSchedule);
 const sourceSearch=input("search","",{placeholder:"일정 제목 검색","aria-label":"캘린더 일정 검색"});
 const sourceList=el("div",{class:"room-calendar-sources"}),sourceNote=el("p",{class:"meta",role:"status"});
 const sourcePicker=el("details",{class:"room-extra"},el("summary",{},"캘린더에서 일정 불러오기"),sourceSearch,sourceList,sourceNote);
 let sourceLimit=10;
 const applySource=r=>{
  title.value=r.title;purpose.value=r.kind==="meeting"?"meeting":"team_work";
  const a=localInput(r.start_at),b=localInput(r.end_at);
  startDate.value=a.slice(0,10);startTime.value=a.slice(11,16);endDate.value=b.slice(0,10);endTime.value=b.slice(11,16);
  const hours=(Date.parse(r.end_at)-Date.parse(r.start_at))/3600000;
  duration=[1,2,3].includes(hours)?hours:"custom";
  startDate.dispatchEvent(new Event("change"));updateRepeat();update();sourcePicker.open=false;
  sourceNote.textContent="일정의 제목과 시간을 가져왔어요. 예약 내용을 확인해 주세요.";
  toast("캘린더 일정을 불러왔어요.");
 };
 const drawSources=()=>{
  const q=sourceSearch.value.trim().toLowerCase();
  const rows=records.filter(roomCalendarSource).filter(r=>cleanText(r.title).toLowerCase().includes(q)).sort((a,b)=>a.start_at.localeCompare(b.start_at));
  sourceList.replaceChildren(...rows.slice(0,sourceLimit).map(r=>btn(fmt(r.start_at)+" · "+r.title,()=>applySource(r),"room-source-item")));
  if(!rows.length)sourceList.append(el("p",{class:"meta"},"불러올 수 있는 예정 일정이 없어요."));
  if(rows.length>sourceLimit)sourceList.append(btn("더 보기",()=>{sourceLimit+=10;drawSources();},"btn small"));
 };
 sourceSearch.addEventListener("input",()=>{sourceLimit=10;drawSources();});drawSources();
 if(source)sourceNote.textContent="캘린더에서 제목과 시간을 가져왔어요.";
 const save=el("button",{type:"submit",class:"btn primary"},roomManager()?"빠른 등록":"사용 신청하기");
 const form=el("form",{class:"form room-form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   if(!title.value.trim())throw Error("사용 제목을 입력해 주세요.");
   update();const [start,end]=timestamps();
   if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>86400000)throw Error("사용 시간은 최대 24시간이며, 종료가 시작보다 늦어야 해요.");
   if(end<=Date.now()||(!roomManager()&&start<Date.now()-300000))throw Error("지난 시간에는 신청할 수 없어요.");
   await attachments.ready;
   if(roomManager()&&repeat.checked){
    const span=(Date.parse(repeatEnd.value)-Date.parse(startDate.value))/86400000,days=repeatDays();
    if(!Number.isFinite(span)||span<0||span>366||!days.length)throw Error("반복 요일과 종료 날짜를 확인해 주세요. 최대 1년까지 등록할 수 있어요.");
    const occurrences=days.map(day=>{const a=Date.parse(day+"T"+startTime.value+"+09:00");return {day,start:a,end:a+(end-start)};});
    if(occurrences.some(o=>o.end<=Date.now()))throw Error("이미 지난 시간은 반복 등록할 수 없어요.");
    // Check each week before creating anything. The server also checks each reservation.
    const weeks=[...new Set(occurrences.filter(o=>!created.has(o.day)).map(o=>sundayOf(o.day)))];
    const schedule=[];
    for(let i=0;i<weeks.length;i+=6){
     const results=await Promise.all(weeks.slice(i,i+6).map(day=>db.rpc("portal_room_overview",{p_day:day})));
     for(const r of results){if(r.error)throw r.error;schedule.push(...(r.data?.schedule||[]));}
    }
    const conflicts=occurrences.filter(o=>!created.has(o.day)&&roomOverlap(o.start,o.end,schedule));
    if(conflicts.length)throw Error("이미 확정된 예약과 겹쳐요 · "+conflicts.map(o=>o.day).join(", "));
    for(const o of occurrences){
     if(!created.has(o.day)){
      const {data,error}=await db.rpc("portal_room_create_exclusive",{p_title:title.value.trim(),p_purpose:purpose.value,p_note:note.value.trim(),p_start:new Date(o.start).toISOString(),p_end:new Date(o.end).toISOString(),p_exclusive:exclusive.checked});
      if(error)throw error;created.set(o.day,data);
     }
     if(!attached.has(o.day)){await attachments.save(created.get(o.day),{keepDraft:true});attached.add(o.day);}
    }
    roomDay=occurrences[0].day;roomBoardTab="recent";roomBoardPage=1;
    closeModal();await loadData();page="room";render();toast(occurrences.length+"회 반복 예약을 등록했어요.");
   }else{
    if(!savedId){const {data,error}=await db.rpc("portal_room_create_exclusive",{p_title:title.value.trim(),p_purpose:purpose.value,p_note:note.value.trim(),p_start:new Date(start).toISOString(),p_end:new Date(end).toISOString(),p_exclusive:exclusive.checked});
    if(error)throw error;savedId=data;}
    await attachments.save(savedId);
    roomDay=seoulDay(new Date(start));roomBoardTab=roomManager()?"recent":"mine";roomBoardPage=1;
    closeModal();await loadData();page="room";render();toast(roomManager()?"예약을 등록했어요.":"신청했어요. 처리 결과는 알림으로 알려드려요.");
   }
  }catch(e){
   err.textContent=(created.size?created.size+"회는 이미 등록됐어요. 같은 내용으로 다시 저장하면 남은 회차를 이어서 등록해요. ":"")+errorText(e);
   if(created.size){for(const control of form.querySelectorAll("input,select,textarea,button,[contenteditable=true]")){
    if(control===save||control.textContent==="닫기"||control.matches("[type=file]"))continue;
    control.disabled=true;if(control.isContentEditable)control.contentEditable="false";
   }}
  }finally{save.disabled=false;}
 }},el("p",{class:"meta"},roomManager()?"위원장·부위원장 등록은 별도 승인 없이 확정됩니다.":"위원장 또는 부위원장이 승인하면 예약이 확정됩니다."),
  sourcePicker,field("사용 목적",purpose),field("사용 제목",title),el("div",{class:"room-form-time"},field("사용 날짜",startDate),field("시작 시간",startTime)),
  el("div",{class:"form"},el("strong",{},"사용 시간"),durationChoices,custom,preview),repeatField,
  exclusiveField,el("details",{class:"room-extra"},el("summary",{},"추가 안내·첨부 · 선택"),field("상세 내용 · 선택 사항",note),attachments.node),err,save,btn("닫기",closeModal));
 update();checkSchedule();dialog(roomManager()?"위원회실 빠른 등록":"위원회실 사용 신청",form);
}
async function roomDetails(id){
 const {data:r,error}=await db.rpc("portal_room_entry",{p_id:id});
 if(error)throw error;if(!r)throw Error("예약을 찾을 수 없어요.");
 const body=el("div",{class:"form"},el("div",{class:"row"},roomStatePill(r),el("span",{class:"room-purpose"},roomPurposes[r.purpose]||"기타"),r.exclusive_use?el("span",{class:"exclusive-badge"},r.decision==="approved"?"독점 사용 · 출입 금지":"독점 사용 신청"):null),
  el("h3",{},r.title),el("p",{class:"room-request-time"},roomRange(r)),el("p",{class:"meta"},roomOwner(r)),
  r.note?richRender(r.note):null,r.reason?el("p",{class:"room-reason"},"처리 사유 · "+r.reason):null,
  r.reviewed_at?el("p",{class:"meta"},"처리 일시 · "+fmt(r.reviewed_at)):null);
 if(roomManager()&&r.decision==="pending"){
  body.append(btn("승인하기",()=>roomDecisionDialog(r,"approve"),"btn primary"),btn("거절하기",()=>roomDecisionDialog(r,"reject"),"btn danger"));
 }else if(r.is_mine&&r.decision==="pending"){
  body.append(btn("신청 취소",()=>roomDecisionDialog(r,"cancel"),"btn danger"));
 }
 if(r.decision==="approved"&&(r.is_mine||roomManager())&&Date.parse(r.end_at)>Date.now())body.append(btn("예약 취소",()=>roomDecisionDialog(r,"cancel"),"btn danger"));
 body.append(assetPanel("record",id,!!r.is_mine||roomManager()));
 dialog("위원회실 예약 상세",body);
}
function roomDecisionDialog(r,action){
 const isCancel=action==="cancel",needsReason=action==="reject"||(isCancel&&!r.is_mine);
 const heading=action==="approve"?"예약 승인":action==="reject"?"예약 거절":r.decision==="pending"?"신청 취소":"예약 취소";
 const reason=el("textarea",{required:needsReason,maxLength:1000,placeholder:"신청자에게 전달할 사유를 작성해 주세요."});
 const err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn "+(action==="approve"?"primary":"danger")},heading);
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();save.disabled=true;err.textContent="";
  try{
   if(needsReason&&!reason.value.trim())throw Error("사유를 입력해 주세요.");
   const args={p_id:r.id,p_reason:needsReason?reason.value.trim():""};
   if(!isCancel)args.p_action=action;
   const {error}=await db.rpc(isCancel?"portal_room_cancel":"portal_room_decide",args);
   if(error)throw error;
   closeModal();await loadData();roomBoardPage=1;render();
   toast(action==="approve"?"예약을 승인했어요. 신청자에게 알림을 보냈어요.":action==="reject"?"거절 사유와 함께 신청자에게 알림을 보냈어요.":"취소했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("strong",{},r.title),el("p",{},roomRange(r)),
  el("p",{class:"meta"},action==="approve"?"승인하면 해당 시간이 확정되며, 신청자에게 알림이 전송됩니다.":action==="reject"?"거절 사유와 함께 신청자에게 알림이 전송됩니다.":"취소하면 확정 예약 시간이 다시 비어 있게 됩니다."),
  needsReason?field(action==="reject"?"거절 사유 (필수)":"취소 사유 (필수)",reason):null,err,save,btn("돌아가기",()=>run(()=>roomDetails(r.id))));
 dialog(heading,form);
}

function recordScope(r){return timedKind(r.kind)?(r.calendar_scope||"all"):(r.team_id||"all");}
function matchesCalendar(r,scope){
 if(r.kind==="room")return false;
 if(scope==="overview")return true;
 const rs=recordScope(r);
 if(r.kind==="meeting"&&scope!=="all"&&scope!=="leaders"&&(r.meeting_team_ids||[]).some(id=>id===scope||teams.find(t=>t.id===scope)?.parent_id===id||(scope==="promotion"&&promotionParts.some(([part])=>part===id))))return true;
 return rs===scope||(scope==="promotion"&&promotionParts.some(([id])=>id===rs));
}
// All dates are Seoul civil days. An end exactly at 00:00 is exclusive.
function calendarRecordRange(r){
 const start=Date.parse(r.start_at||"");
 if(Number.isFinite(start)){
  const end=Date.parse(r.end_at||"");
  return {first:seoulDay(new Date(start)),last:seoulDay(new Date(Number.isFinite(end)&&end>start?end-1:start))};
 }
 if(typeof r.due_on==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r.due_on))return {first:r.due_on,last:r.due_on};
 return null;
}
function calendarRecordOnDay(r,key){
 const range=calendarRecordRange(r);return !!range&&range.first<=key&&range.last>=key;
}
function calendarWeekSegments(ranges,weekStart,monthFirst,monthLast){
 const weekEnd=addDays(weekStart,6),visibleFirst=weekStart>monthFirst?weekStart:monthFirst,visibleLast=weekEnd<monthLast?weekEnd:monthLast;
 if(visibleFirst>visibleLast)return [];
 const offset=key=>Math.round((dayStart(key)-dayStart(weekStart))/86400000);
 const spans=ranges.filter(x=>x.first<=visibleLast&&x.last>=visibleFirst).map(x=>{
  const segmentFirst=x.first>visibleFirst?x.first:visibleFirst,segmentLast=x.last<visibleLast?x.last:visibleLast;
  return {...x,startCol:offset(segmentFirst),endCol:offset(segmentLast),before:x.first<segmentFirst,after:x.last>segmentLast};
 }).sort((a,b)=>a.startCol-b.startCol||a.first.localeCompare(b.first)||b.endCol-a.endCol||String(a.r.start_at||"").localeCompare(String(b.r.start_at||""))||String(a.r.id).localeCompare(String(b.r.id)));
 const laneEnds=[];
 for(const span of spans){
  let lane=laneEnds.findIndex(end=>end<span.startCol);
  if(lane<0)lane=laneEnds.length;
  laneEnds[lane]=span.endCol;span.lane=lane;
 }
 return spans;
}
function calendarAgendaTime(r,key){
 const range=calendarRecordRange(r),start=Date.parse(r.start_at||""),end=Date.parse(r.end_at||"");
 if(!Number.isFinite(start)||!range)return r.due_on?"마감":"종일";
 if(!Number.isFinite(end)||end<=start)return timeLabel(r.start_at);
 const endDay=seoulDay(new Date(end)),endLabel=endDay>range.last?"24:00":timeLabel(r.end_at);
 if(range.first===range.last)return timeLabel(r.start_at)+"–"+endLabel;
 if(key===range.first)return "시작 "+timeLabel(r.start_at);
 if(key===range.last)return "종료 "+endLabel;
 return "종일";
}
function calendarRangeMonth(ranges,monthFirst,monthLast,firstWeekday,weekCount,mobile=false){
 const monthGrid=el("div",{class:"range-month "+(mobile?"range-month-mobile":"range-month-desktop"),"aria-label":mobile?"모바일 월간 캘린더":"월간 캘린더"},
  el("div",{class:"range-weekdays"},...["일","월","화","수","목","금","토"].map(d=>el("span",{},d))));
 const now=today(),canCreate=canManageCalendar();
 for(let row=0;row<weekCount;row++){
  const weekStart=addDays(monthFirst,row*7-firstWeekday);
  const spans=calendarWeekSegments(ranges,weekStart,monthFirst,monthLast);
  const lanes=spans.reduce((n,x)=>Math.max(n,x.lane+1),0);
  const week=el("div",{class:"range-week",style:{gridTemplateRows:(mobile?"29px":"32px")+(lanes?" repeat("+lanes+","+(mobile?"19px":"24px")+")":"")+" minmax(4px,1fr)"}});
  for(let i=0;i<7;i++){
   const key=addDays(weekStart,i),off=key<monthFirst||key>monthLast,selected=mobile&&key===selectedCalendarDay;
   week.append(el("div",{class:"range-cell"+(off?" off":"")+(key===now&&!off?" today-cell":"")+(selected&&!off?" selected-cell":"")+(i===6?" last-col":""),style:{gridColumn:String(i+1),gridRow:"1 / -1"},"aria-hidden":"true"}));
   if(off)continue;
   const count=ranges.filter(x=>x.first<=key&&x.last>=key).length;
   const date=el("button",{type:"button",class:"range-date"+(key===now?" date-today":"")+(selected?" date-chosen":""),style:{gridColumn:String(i+1),gridRow:"1"},
    "aria-label":dayLabel(key)+" 일정 "+count+"개"+(!mobile&&canCreate?" · 일정 등록":""),"aria-pressed":mobile?String(selected):null,
    title:!mobile&&canCreate?"이 날짜에 일정 등록":dayLabel(key),onclick:()=>{if(mobile){selectedCalendarDay=key;render();}else if(canCreate)editForm(null,"schedule",key);}},
    Number(key.slice(-2)),mobile&&count?el("i",{class:"range-dot","aria-hidden":"true"}):null);
   week.append(date);
  }
  for(const x of spans){
   const r=x.r,rawColor=r.calendar_color||calendarColor(recordScope(r)),color=/^#[0-9a-fA-F]{6}$/.test(rawColor)?rawColor:"#347454";
   const fullLabel=r.title+" · "+calendarStatus(r.status)+" · "+(x.first===x.last?dayLabel(x.first):dayLabel(x.first)+" ~ "+dayLabel(x.last));
   const event=el("button",{type:"button",class:"range-event"+(x.before?" continues-before":"")+(x.after?" continues-after":"")+(r.status==="cancelled"?" is-cancelled":""),
    style:{gridColumn:(x.startCol+1)+" / "+(x.endCol+2),gridRow:String(x.lane+2),backgroundColor:color+"30"},title:fullLabel,"aria-label":fullLabel,onclick:()=>run(()=>details(r))},
    el("span",{class:"range-event-title"},r.title),el("span",{class:"range-event-status"},"· "+calendarStatus(r.status)));
   event.style.setProperty("--range-color",color);week.append(event);
  }
  monthGrid.append(week);
 }
 return monthGrid;
}
function calendar(main){
 const y=month.getFullYear(),m=month.getMonth();
 header(main,"캘린더","전체 일정과 회의를 확인하세요.",canManageCalendar()?[btn("+ 일정 등록",()=>editForm(null,"schedule"),"btn primary")]:[]);
 const scopeButtons=items=>items.map(([id,label])=>el("button",{type:"button",class:"scope-button "+(calendarScope===id||(id==="promotion"&&promotionParts.some(([key])=>key===calendarScope))?"selected":""),"aria-pressed":String(calendarScope===id),onclick:()=>openCalendarScope(id)},
  el("span",{class:"scope-dot",style:{background:calendarColor(id)}}),label));
 if(!canViewScope(calendarScope)){calendarScope="all";history.replaceState(null,"","#calendar/all");}
 const primaryScopes=seesAllTeams()?[["overview","모아보기"],["all","축준위 전체"],["leaders","팀장단"]]:calendarScopes.filter(([id])=>canViewScope(id));
 main.append(el("div",{class:"scope-buttons","aria-label":"캘린더 선택"},...scopeButtons(primaryScopes)));
 if(!seesAllTeams()&&(calendarScope==="promotion"||promotionParts.some(([id])=>id===calendarScope))){
  main.append(el("div",{class:"scope-buttons parts","aria-label":"홍보디자인팀 파트 선택"},...scopeButtons([["promotion","전체 파트"],...promotionParts.filter(([id])=>canViewScope(id))])));
 }
 main.append(el("p",{class:"meta calendar-caption"},calendarScope==="overview"?"모든 팀의 일정을 표시해요.":scopeLabel(calendarScope)+" 캘린더 · 이 캘린더에 등록된 일정만 표시해요."));
 const shift=n=>{month=new Date(y,m+n,1);selectedCalendarDay=null;render();};
 main.append(el("div",{class:"row between sectionhead"},el("h2",{},y+"년 "+(m+1)+"월"),el("div",{class:"actions"},btn("‹",()=>shift(-1)),btn("오늘",()=>{month=new Date();selectedCalendarDay=today();render();}),btn("›",()=>shift(1)))));
 const prefix=y+"-"+String(m+1).padStart(2,"0")+"-",firstDay=prefix+"01";
 const first=new Date(Date.UTC(y,m,1)).getUTCDay(),count=new Date(Date.UTC(y,m+1,0)).getUTCDate(),weekCount=Math.ceil((first+count)/7),lastDay=prefix+String(count).padStart(2,"0");
 if(!selectedCalendarDay||!selectedCalendarDay.startsWith(prefix))selectedCalendarDay=today().startsWith(prefix)?today():firstDay;
 const scopeRecords=records.filter(r=>matchesCalendar(r,calendarScope));
 const ranges=scopeRecords.map(r=>{const range=calendarRecordRange(r);return range?{r,...range}:null;}).filter(Boolean);
 main.append(calendarRangeMonth(ranges,firstDay,lastDay,first,weekCount,false));
 const compact=calendarRangeMonth(ranges,firstDay,lastDay,first,weekCount,true);
 const selected=scopeRecords.filter(r=>calendarRecordOnDay(r,selectedCalendarDay)).sort((a,b)=>(a.start_at||"").localeCompare(b.start_at||""));
 const agenda=el("section",{class:"mobile-calendar-agenda"},el("div",{class:"row between"},el("h3",{},dayLabel(selectedCalendarDay)),
  canManageCalendar()?btn("+ 일정",()=>editForm(null,"schedule",selectedCalendarDay),"btn small"):null),
  ...(selected.length?selected.map(r=>el("button",{type:"button",class:"agenda-entry",onclick:()=>run(()=>details(r))},
   el("span",{class:"agenda-time"},calendarAgendaTime(r,selectedCalendarDay)),el("strong",{},r.title),el("small",{},calendarStatus(r.status)))):[el("p",{class:"empty"},"이 날짜에 등록된 일정이 없어요.")]));
 main.append(el("div",{class:"mobile-calendar"},compact,agenda),el("p",{class:"meta calendar-help"},canManageCalendar()?"날짜를 선택해 일정을 확인하거나 등록하세요.":"일정 등록과 수정은 캘린더 관리 권한이 필요해요."));
 if(seesAllTeams()){
  const teamScopes=[...calendarScopes.filter(([id])=>!["all","leaders"].includes(id)),...promotionParts];
  const picker=el("details",{class:"calendar-team-picker",open:calendarTeamPickerOpen||teamScopes.some(([id])=>id===calendarScope)},
   el("summary",{},"다른 팀 캘린더 선택"),el("div",{class:"scope-buttons"},...scopeButtons(teamScopes)));
  picker.addEventListener("toggle",()=>{calendarTeamPickerOpen=picker.open;});main.append(picker);
 }
}
function editForm(r=null,kind="task",day="",leadership=false,quick=false){
 if(quick)day=today();
 const leadTask=kind==="task"&&(r?isLeadershipTask(r):leadership);if(leadTask&&!leadershipTaskRole(me)){toast("팀장단 전용 업무예요.");return;}
 if(r?.is_cardnews){run(()=>cnDetails(r.id));return;}
 if(kind==="room"){if(r)run(()=>roomDetails(r.id));else roomOpenForm();return;}
 const timed=["schedule","meeting","room"].includes(kind), workflow=["task","request"].includes(kind);
 const targetOnly=!!r&&kind==="request"&&!isAdmin()&&r.team_id!==me.team_id&&requestTeamMember(me.team_id,r.target_team_id);
 const title=input("text",r?.title||"",{required:true,maxLength:180,disabled:targetOnly,placeholder:kinds[kind]+" 제목"});
 const desc=richInput(r?.description||"",{maxLength:10000,disabled:targetOnly,placeholder:"내용과 필요한 정보를 적어 주세요."});
 const createTeamOptions=kind==="task"?(seesAllTeams()&&isAdmin()?taskTeamOptions():
  ["chair","vice"].includes(me.team_id)?[["chair",taskTeamName("chair")]]:myTeamOptions()):teamOptions();
 const chosenTaskTeam=!leadTask&&kind==="task"&&filterTeam&&createTeamOptions.some(([id])=>id===filterTeam)?filterTeam:me.team_id;
 const teamSel=select(createTeamOptions,kind==="task"?taskTeamId(r?.team_id||chosenTaskTeam):(r?.team_id||chosenTaskTeam),{disabled:!!r||(!isAdmin()&&(kind!=="task"||createTeamOptions.length<=1))});
 const target=select([["","요청받을 팀 선택"],...teams.filter(t=>t.unit_type!=="leadership").map(t=>[t.id,team(t.id)])],r?.target_team_id||"",{required:kind==="request",disabled:!!r});
 const assignee=select([["","미지정"],...members.filter(m=>memberAvailable(m)).map(m=>[m.id,m.name+" · "+team(m.team_id)+" · "+jobLabel(m.job_title)])],r?.assignee_id||"");
 const leadAssignee=select([["","담당 위원을 선택해 주세요"],...leadershipPeople().map(m=>[m.id,m.name+" · "+jobLabel(m.job_title)+" · "+team(m.team_id)])],r?.assignee_id||me.id,{required:leadTask,disabled:!!r&&!seesAllTeams()&&r.created_by!==me.id});
 const statusOptions=kind==="task"?Object.entries(statuses).filter(([id])=>["todo","doing","cancelled",r?.status].includes(id)):Object.entries(timed?calendarStatuses:statuses);
 const status=select(statusOptions,timed&&r?.status==="review"?"doing":r?.status||(kind==="schedule"?"doing":"todo"),{disabled:kind==="task"&&["review","done"].includes(r?.status)});
 const defaultScope=page==="calendar"?(calendarScope==="overview"?"all":calendarScope):(["chair","vice"].includes(me.team_id)?"all":me.team_id);
 const options=scopeOptions();
 if(r?.calendar_scope&&!options.some(([id])=>id===r.calendar_scope))options.push([r.calendar_scope,scopeLabel(r.calendar_scope)]);
 const scope=select(options,r?.calendar_scope||defaultScope);
 const meetingTypes=[["team","팀회의"],["collaboration","협업회의"],...(seesAllTeams()?[["leadership","팀장단회의"],["committee","전체회의"]]:[])];
 if(r?.meeting_type&&!meetingTypes.some(([id])=>id===r.meeting_type))meetingTypes.push([r.meeting_type,{leadership:"팀장단회의",committee:"전체회의"}[r.meeting_type]]);
 const meetingType=select(meetingTypes,r?.meeting_type||(r?.calendar_scope==="leaders"?"leadership":"team"));
 const meetingMembers=el("fieldset",{class:"meeting-tags"},el("legend",{},"회의 태그 · 알림 받을 위원"));
 const meetingMemberChecks=new Map();
 const drawMeetingMembers=()=>{
  const selected=new Set([...meetingMemberChecks].filter(([,c])=>c.checked).map(([id])=>id));
  if(!meetingMemberChecks.size)for(const id of r?.tagged_member_ids||[])selected.add(id);
  meetingMemberChecks.clear();meetingMembers.replaceChildren(el("legend",{},"회의 태그 · 알림 받을 위원"));
  const leadership=meetingType.value==="leadership", ids=[...tagChecks].filter(([,c])=>c.checked).map(([id])=>id);
  for(const m of members.filter(m=>memberAvailable(m)&&m.id!==me.id&&(leadership?leadershipTaskRole(m):meetingType.value==="committee"||ids.some(id=>requestTeamMember(m.team_id,id))))){
   const check=input("checkbox","",{checked:selected.has(m.id)});meetingMemberChecks.set(m.id,check);
   meetingMembers.append(el("label",{class:"checkfield"},check,m.name+" · "+jobLabel(m.job_title)));
  }
  if(!meetingMemberChecks.size)meetingMembers.append(el("p",{class:"meta"},"대상 팀을 먼저 선택해 주세요."));
 };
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
 if(kind==="meeting"){
  const changeType=()=>{
   const type=meetingType.value;
   const teamScope=r?.calendar_scope&&!["leaders","all"].includes(r.calendar_scope)?r.calendar_scope:
    scopeOptions().some(([id])=>id===me.team_id)?me.team_id:scopeOptions().find(([id])=>!["all","leaders"].includes(id))?.[0];
   const desired=type==="leadership"?"leaders":type==="committee"?"all":teamScope;
   if([...scope.options].some(o=>o.value===desired))scope.value=desired;
   scope.disabled=!seesAllTeams()||["leadership","committee"].includes(type);
   for(const opt of scope.options)opt.hidden=["team","collaboration"].includes(type)&&["all","leaders"].includes(opt.value);
   tagField.hidden=type==="leadership"||type==="committee";
   const ids=type==="committee"?tagDefaults("all"):type==="leadership"?[]:[scope.value];
   if(!r||tagsChanged||type!==r.meeting_type)for(const [id,c] of tagChecks)c.checked=ids.includes(id);
   drawMeetingMembers();
  };
  for(const c of tagChecks.values())c.addEventListener("change",drawMeetingMembers);
  scope.addEventListener("change",()=>{
   if(!["team","collaboration"].includes(meetingType.value))return;
   for(const [id,c] of tagChecks)c.checked=id===scope.value;
   tagsChanged=true;drawMeetingMembers();
  });
  meetingType.addEventListener("change",changeType);changeType();
 }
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
 const memberTags=el("fieldset",{class:"meeting-tags"},el("legend",{},"담당 위원 · 여러 명 선택"));
 const selectedMembers=new Set([...(r?.tagged_member_ids||[]),...(r?.assignee_id?[r.assignee_id]:[])]);
 const updateMemberTags=()=>{
  for(const [id,check] of tagChecksMembers)if(check.checked)selectedMembers.add(id);else selectedMembers.delete(id);
  tagChecksMembers.clear();memberTags.replaceChildren(el("legend",{},"담당 위원 · 여러 명 선택"));
  for(const m of members.filter(m=>memberAvailable(m)&&(leadTask?leadershipTaskRole(m):taskTeamMatches(m.team_id,teamSel.value)))){
   const check=input("checkbox","",{checked:selectedMembers.has(m.id)});tagChecksMembers.set(m.id,check);
   memberTags.append(el("label",{class:"checkfield"},check,m.name+" · "+(teamSel.value==="promotion"?team(m.team_id)+" · ":"")+jobLabel(m.job_title)));
  }
 };
 if(kind==="task"){updateMemberTags();teamSel.addEventListener("change",updateMemberTags);}
 const selectedMemberTags=()=>[...tagChecksMembers].filter(([,check])=>check.checked).map(([id])=>id);
 const scheduleMembers=el("fieldset",{class:"meeting-tags"},el("legend",{},"참여자 · 알림 받을 위원"));
 const scheduleChecks=new Map(),scheduleSelected=new Set(r?.calendar_participant_ids||[]);
 const participantSearch=input("search","",{placeholder:"이름·팀 검색","aria-label":"참여자 검색"});
 const participantList=el("div",{class:"participant-list"});
 const participantCount=el("p",{class:"meta"});
 const updateParticipantCount=()=>{participantCount.textContent=scheduleSelected.size+"명 선택 · 선택한 위원에게 알림이 가요.";};
 const drawScheduleMembers=()=>{
  for(const [id,c] of scheduleChecks)if(c.checked)scheduleSelected.add(id);else scheduleSelected.delete(id);
  const eligible=members.filter(m=>memberAvailable(m)&&(scope.value==="all"||
   (scope.value==="leaders"?["chair","vice","team_lead","part_lead"].includes(m.job_title):requestTeamMember(m.team_id,scope.value))));
  const allowed=new Set(eligible.map(m=>m.id));for(const id of [...scheduleSelected])if(!allowed.has(id))scheduleSelected.delete(id);
  scheduleChecks.clear();participantList.replaceChildren();
  const q=participantSearch.value.trim().toLowerCase();
  for(const m of eligible.filter(m=>(m.name+" "+team(m.team_id)).toLowerCase().includes(q))){
   const check=input("checkbox","",{checked:scheduleSelected.has(m.id)});
   check.addEventListener("change",()=>{if(check.checked)scheduleSelected.add(m.id);else scheduleSelected.delete(m.id);updateParticipantCount();});
   scheduleChecks.set(m.id,check);
   participantList.append(el("label",{class:"checkfield"},check,m.name+" · "+team(m.team_id)));
  }
  if(!participantList.children.length)participantList.append(el("p",{class:"meta"},"선택할 위원이 없어요."));
  updateParticipantCount();
 };
 if(kind==="schedule"){
  scheduleMembers.append(participantSearch,participantCount,participantList);
  participantSearch.addEventListener("input",drawScheduleMembers);
  scope.addEventListener("change",drawScheduleMembers);drawScheduleMembers();
 }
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
 const existingLinks=(plural,single)=>{
  const values=Array.isArray(r?.[plural])&&r[plural].length?r[plural]:[r?.[single]];
  return values.filter(v=>typeof v==="string"&&v.trim()&&v.trim().toLowerCase()!=="null").map(v=>v.trim());
 };
 const assets=targetOnly||quick?null:assetEditor("record",r?.id,existingLinks("resource_links","resource_url"));
 const results=linkEditor("결과물 링크 · 선택",existingLinks("result_links","result_url"));
 // Weekly meetings are created as individual records through the normal meeting permissions.
 const repeatEnd=input("date",addDays(today(),28),{required:quick});
 const repeatPreview=el("p",{class:"meta",role:"status"});
 const repeatDates=()=>{
  const first=start.value.slice(0,10),last=repeatEnd.value;
  if(!first||!last||last<first)return [];
  const dates=[];
  for(let d=first;d<=last&&dates.length<=104;d=addDays(d,7))dates.push(d);
  return dates;
 };
 const updateRepeat=()=>{
  const dates=repeatDates();
  repeatPreview.textContent=!dates.length?"첫 회의 날짜 이후로 종료 날짜를 선택해 주세요.":dates.length>104?"한 번에 최대 104주까지 등록할 수 있어요.":dates.length+"회 · "+dayLabel(dates[0])+" ~ "+dayLabel(dates.at(-1));
 };
 const repeatFields=el("div",{class:"form"},el("p",{class:"meta"},"첫 회의의 요일과 시간을 기준으로 매주 같은 시간에 확정 회의를 등록해요."),
  field("마지막 반복 날짜 · 해당 날짜 포함",repeatEnd),repeatPreview);
 if(quick){
  status.value="doing";
  start.addEventListener("change",()=>{
   if(start.value&&(!end.value||end.value<=start.value||end.value.slice(0,10)!==start.value.slice(0,10))){
    const next=new Date(Date.parse(start.value+"+09:00")+3600000);
    if(Number.isFinite(next.getTime()))end.value=localInput(next);
   }
   updateRepeat();
  });
  repeatEnd.addEventListener("change",updateRepeat);
  updateRepeat();
 }
 const err=el("p",{class:"error",role:"alert"});
 const save=el("button",{type:"submit",class:"btn primary"},"저장");
 let savedId=r?.id||null;
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";save.disabled=true;
  try{
   if(leadTask&&!leadAssignee.value)throw Error("담당 위원을 선택해 주세요.");
   if(kind==="request"&&!r&&requestTeamMember(teamSel.value,target.value))throw Error("요청받을 팀은 소속 팀과 달라야 해요.");
   if(timed&&(!start.value||!end.value||end.value<=start.value))throw Error("종료 시간을 시작 시간보다 늦게 지정해 주세요.");
   if(kind==="room"&&new Date(end.value)-new Date(start.value)>86400000)throw Error("위원회실은 한 번에 24시간까지 예약할 수 있어요.");
   const cleanUrl=v=>{if(v&&!/^https?:\/\//i.test(v))throw Error("링크는 http 또는 https로 시작해야 해요.");return v.trim();};
   if(assets)await assets.ready;
   const resourceLinks=(assets?assets.urls():existingLinks("resource_links","resource_url")).map(cleanUrl),resultLinks=results.values().map(cleanUrl);
   let data=targetOnly?{status:status.value,result_url:resultLinks[0]||"",result_links:resultLinks}:{
    title:title.value.trim(),description:desc.value.trim(),status:status.value,priority:priority.value,
    progress:status.value==="done"?100:(r?.progress||0),assignee_id:kind==="task"?(leadTask?leadAssignee.value:(selectedMemberTags()[0]||null)):kind==="request"?(r?.assignee_id||null):(assignee.value||null),due_on:workflow?(due.value||null):null,
    start_at:timed?iso(start.value):null,end_at:timed?iso(end.value):null,
    location:timed?(loc.value.trim()||(kind==="room"?"위원회실":"")):"",
    resource_url:resourceLinks[0]||"",result_url:resultLinks[0]||"",resource_links:resourceLinks,result_links:resultLinks
   };
   if(kind==="task"){data.tagged_member_ids=selectedMemberTags();if(!r&&leadTask)data.calendar_scope="leaders";}
   if(!r)Object.assign(data,{kind,team_id:leadTask?me.team_id:kind==="task"&&teamSel.value==="chair"&&me.team_id==="vice"?"vice":teamSel.value,target_team_id:kind==="request"?target.value:null});
   if(timed)data.calendar_scope=scope.value;
   if(kind==="schedule")data.calendar_participant_ids=[...scheduleSelected];
   if(kind==="meeting"){
    data.meeting_type=meetingType.value;
    data.meeting_team_ids=[...tagChecks].filter(([,check])=>check.checked).map(([id])=>id);
    data.tagged_member_ids=[...meetingMemberChecks].filter(([,check])=>check.checked).map(([id])=>id);
   }
   if(kind==="meeting"&&!seesAllTeams()&&scope.value!=="leaders"&&!hasMyMeetingTag(data))throw Error("본인 팀이나 소속 홍보·디자인팀을 대상 팀에 포함해 주세요.");
   if(timed)data.calendar_color=customColor.checked?color.value:null;
   if(kind==="meeting"&&r?.confirmed_slot_id&&(status.value==="todo"||iso(start.value)!==new Date(r.start_at).toISOString()||iso(end.value)!==new Date(r.end_at).toISOString()))data.confirmed_slot_id=null;
   if(!data.title&&!targetOnly)throw Error("제목을 입력해 주세요.");
   if(quick){
    const dates=repeatDates();
    if(!dates.length||dates.length>104)throw Error("반복 종료 날짜를 확인해 주세요.");
    const first=start.value.slice(0,10),base=Date.parse(data.start_at),finish=Date.parse(data.end_at);
    const rows=dates.map(d=>{
     const offset=(Date.parse(d+"T00:00:00Z")-Date.parse(first+"T00:00:00Z"));
     return {...data,start_at:new Date(base+offset).toISOString(),end_at:new Date(finish+offset).toISOString(),status:"doing"};
    });
    const result=await db.from("portal_records").insert(rows).select("id");
    if(result.error)throw result.error;
    meetingWeek=sundayOf(first);meetingSelectedDay=first;
    closeModal();await loadData();render();toast(rows.length+"회 회의를 등록했어요.");
   }else{
    const result=savedId?await db.from("portal_records").update(data).eq("id",savedId).select("id").single():await db.from("portal_records").insert(data).select("id").single();
    if(result.error)throw result.error;savedId=result.data.id;
    if(assets)await assets.save(savedId);
    closeModal();await loadData();render();toast("저장했어요.");
   }
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},quick?repeatFields:null,field("제목",title),field("내용",desc),leadTask?field("담당 위원 · 위원장/부위원장/팀장",leadAssignee):field("담당 팀",teamSel),
 kind==="meeting"?field("회의 구분",meetingType):null,
 timed?field("표시할 캘린더",scope):null,kind==="meeting"?tagField:null,kind==="meeting"?meetingMembers:null,kind==="schedule"?scheduleMembers:null,timed?colorField:null,
 kind==="request"?field("요청받을 팀",target):null,
 timed?el("div",{class:"formrow"},field(quick?"첫 회의 시작 · 한국 시간":"시작 · 한국 시간",start),field(quick?"첫 회의 종료 · 한국 시간":"종료 · 한국 시간",end)):null,
 timed?field("장소",loc):null,
 kind==="task"?memberTags:null,
 kind==="request"?el("p",{class:"meta"},"요청받을 팀 전체에 알림이 가고, 위원이 수락하거나 팀장·부팀장이 담당자를 배정해요."):null,
 workflow?dueControl:null,workflow?field("우선순위",priority):null,
 quick?null:field("상태",status),assets?.node||null,workflow?results.node:null,err,save);
 dialog(quick?"정기회의 빠른 등록":(r?"수정 · ":"등록 · ")+(leadTask?"팀장단 업무":kinds[kind]),form);
}
function requestTeamMember(memberTeam,target){
 return !!target&&(memberTeam===target||teams.some(t=>t.id===memberTeam&&t.parent_id===target));
}
function recordLinks(r,plural,single){
 const values=Array.isArray(r[plural])&&r[plural].length?r[plural]:[r[single]];
 return values.filter(v=>typeof v==="string"&&v.trim()&&v.trim().toLowerCase()!=="null").map(v=>v.trim());
}
async function assignRequest(r,id,action){
 if(action==="assign"&&!id&&!r.assignee_id)throw Error("담당 위원을 선택해 주세요.");
 const {error}=await db.rpc("portal_assign_request",{p_id:r.id,p_member:id,p_action:action});
 if(error)throw error;
 closeModal();await loadData();render();toast(action==="accept"?"담당을 수락했어요.":"담당자를 배정했어요.");
}
function safeLink(label,url){return /^https?:\/\//i.test(url||"")?el("a",{href:url,target:"_blank",rel:"noopener noreferrer"},label):null;}
function commentSection(recordId){
 const list=el("div",{class:"comment-list"}),section=el("section",{class:"form comment-section"},el("h3",{},"댓글 · 답글"),list);
 const makeForm=(parent=null,onDone=null)=>{
  const text=el("textarea",{maxLength:4000,rows:3,required:true,placeholder:parent?"답글을 입력해 주세요.":"댓글을 입력해 주세요."});
  const err=el("p",{class:"error",role:"alert"}),send=el("button",{type:"submit",class:"btn primary"},parent?"답글 등록":"댓글 등록");
  return el("form",{class:"form comment-form",onsubmit:async e=>{
   e.preventDefault();if(!text.value.trim())return;send.disabled=true;err.textContent="";
   try{
    const {error}=await db.from("portal_comments").insert({record_id:recordId,parent_id:parent?.id||null,body:text.value.trim()});
    if(error)throw error;text.value="";if(onDone)onDone();await reload();toast(parent?"답글을 등록했어요.":"댓글을 등록했어요.");
   }catch(ex){err.textContent=errorText(ex);}finally{send.disabled=false;}
  }},field(parent?member(parent.author_id)+"님에게 답글":"새 댓글",text),err,
   el("div",{class:"actions"},send,parent?btn("취소",()=>onDone?.(),"btn"):null));
 };
 const reload=async()=>{
  const {data,error}=await db.from("portal_comments").select("*").eq("record_id",recordId).order("created_at");
  if(error)throw error;
  const rows=data||[],byParent=new Map();
  for(const c of rows){const key=c.parent_id||null;if(!byParent.has(key))byParent.set(key,[]);byParent.get(key).push(c);}
  const draw=(c,depth=0)=>{
   const replyBox=el("div",{class:"reply-box"});
   const reply=btn("답글 달기",()=>{
    if(replyBox.children.length){replyBox.replaceChildren();return;}
    replyBox.append(makeForm(c,()=>replyBox.replaceChildren()));replyBox.querySelector("textarea")?.focus();
   },"btn small");
   return el("article",{class:"comment-thread-item"},el("div",{class:"comment"},
    el("div",{class:"meta"},member(c.author_id)+" · "+fmt(c.created_at)),richRender(c.body),reply,replyBox),
    ...(byParent.get(c.id)||[]).map(child=>el("div",{class:depth<3?"comment-replies":"comment-replies deep"},draw(child,depth+1))));
  };
  list.replaceChildren(...(rows.length?(byParent.get(null)||[]).map(c=>draw(c)):[el("p",{class:"meta"},"아직 댓글이 없어요.")]));
 };
 section.append(makeForm());run(async()=>{try{await reload();}catch(e){list.replaceChildren(el("p",{class:"error"},errorText(e)),btn("다시 불러오기",()=>run(reload)));}});
 return section;
}
async function details(r){
 if(r.is_cardnews)return cnDetails(r.id);
 if(r.kind==="room")return roomDetails(r.id);
 const body=el("div",{class:"form"});
 body.append(...[
  el("div",{class:"row"},el("span",{class:"pill "+r.kind},isLeadershipTask(r)?"팀장단 업무":kinds[r.kind]),el("span",{class:"pill "+r.status},timedKind(r.kind)?calendarStatus(r.status):statuses[r.status])),
  el("p",{class:"meta"},timedKind(r.kind)?scopeLabel(recordScope(r)):isLeadershipTask(r)?"등록 · "+member(r.created_by)+" / 담당 · "+member(r.assignee_id):team(r.team_id)+(r.target_team_id?" → "+team(r.target_team_id):"")),
  r.kind==="request"?el("p",{class:"internal-visibility"},"요청 팀 · "+team(r.team_id)+" / 요청자 · "+member(r.created_by)):null,
  el("h3",{},cleanText(r.title)||"제목 없음"),richRender(r.description,"detailtext","설명이 없어요."),
  r.start_at?el("p",{class:"meta"},fmt(r.start_at)+" ~ "+fmt(r.end_at)):r.due_on?el("p",{class:"meta"},"마감 "+r.due_on):null,
  cleanText(r.location)||r.assignee_id?el("p",{class:"meta"},cleanText(r.location),r.assignee_id?" · 담당 "+member(r.assignee_id):""):null,
  assetPanel("record",r.id,r.kind==="request"&&requestTeamMember(me.team_id,r.target_team_id),recordLinks(r,"resource_links","resource_url")),
  ...recordLinks(r,"result_links","result_url").map((url,i)=>safeLink("결과물 "+(i+1)+" 열기",url)).filter(Boolean)
 ].filter(Boolean));
 const canEdit=isLeadershipTask(r)?canEditLeadership(r):r.kind==="schedule"?canManageCalendar():(isAdmin()||r.team_id===me.team_id||(r.kind==="task"&&requestTeamMember(me.team_id,r.team_id))||(r.kind==="request"&&requestTeamMember(me.team_id,r.target_team_id)));
 if(canEdit)body.append(btn("항목 수정",()=>editForm(r,r.kind)));
 if(roomCalendarSource(r))body.append(btn("이 일정으로 위원회실 예약",()=>roomForm({source:r}),"btn primary"));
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
 if(r.kind==="schedule"&&r.calendar_participant_ids?.length)body.append(el("p",{class:"meta"},"참여자 · "+r.calendar_participant_ids.map(member).join(", ")));
 if(r.kind==="task"){
  const ids=[...new Set([...(r.tagged_member_ids||[]),...(r.assignee_id?[r.assignee_id]:[])])];
  if(ids.length)body.append(el("p",{class:"meta"},"태그된 위원 · "+ids.map(member).join(", ")));
  if(["todo","doing"].includes(r.status)&&(isLeadershipTask(r)?canEditLeadership(r):requestTeamMember(me.team_id,r.team_id)||isAdmin()))
   body.append(btn("팀장에게 검토 요청",()=>run(()=>changeTaskReview(r,"review")),"btn primary"));
  if(r.status==="review"&&(isLeadershipTask(r)?seesAllTeams()||r.created_by===me.id:isTeamReviewer(r))){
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
 body.append(commentSection(r.id));dialog("상세 보기",body);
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
async function editMemberInfo(m){
 if(me.job_title!=="chair"){toast("위원장만 회원정보를 수정할 수 있어요.");return;}
 const {data,error}=await db.from("portal_member_private").select("department,student_number,phone").eq("member_id",m.id).maybeSingle();
 if(error)throw error;
 const department=input("text",data?.department||"",{maxLength:100,placeholder:"예: 디자인학과",autocomplete:"organization-title"});
 const student=input("text",data?.student_number||"",{maxLength:20,placeholder:"학번",autocomplete:"off"});
 const phone=input("tel",data?.phone||"",{maxLength:25,placeholder:"예: 010-1234-5678",autocomplete:"tel"});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn primary"},"회원정보 저장");
 const form=el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();err.textContent="";
  const number=student.value.trim(),tel=phone.value.trim();
  if(number&&!/^[0-9A-Za-z-]{4,20}$/.test(number)){err.textContent="학번은 영문·숫자·하이픈으로 입력해 주세요.";return;}
  if(tel&&(!/^[+0-9() .-]+$/.test(tel)||tel.replace(/\D/g,"").length<9||tel.replace(/\D/g,"").length>15)){err.textContent="전화번호를 확인해 주세요.";return;}
  save.disabled=true;
  try{
   const {error}=await db.from("portal_member_private").upsert({member_id:m.id,department:department.value.trim()||null,student_number:number||null,phone:tel||null,updated_at:new Date().toISOString()},{onConflict:"member_id"});
   if(error)throw error;closeModal();toast("회원정보를 저장했어요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("p",{class:"meta"},"전체 학번과 전화번호는 위원장만 조회하고 수정할 수 있어요."),
 field("학과",department),field("학번",student),field("전화번호",phone),err,save);
 dialog("회원정보 수정 · "+m.name,form);
}
function accounts(main){
 header(main,"위원 관리","소속별 직책과 개인 계정을 관리하세요.",[btn("+ 위원 계정 발급",()=>accountForm(),"btn primary")]);
 main.append(el("div",{class:"notice"},"홍보디자인팀은 세 파트를 모두 포함하는 상위 팀이에요. 팀장·부팀장 등은 팀에 직접 소속하고, 파트원은 기존처럼 각 파트에 배정하세요."));
 const rank={chair:0,vice:0,team_lead:0,part_lead:0,deputy_lead:1,team_member:2,part_member:2};
 const groupFor=id=>members.filter(m=>m.team_id===id&&!m.account_deleted_at).sort((a,b)=>(rank[a.job_title]??3)-(rank[b.job_title]??3)||a.name.localeCompare(b.name,"ko"));
 const groupBody=id=>{
  const group=groupFor(id);
  return group.length?el("div",{class:"grid"},...group.map(m=>el("div",{class:"account-card"},el("button",{type:"button",class:"record",onclick:()=>{
   if(m.role==="admin"&&m.id!==me.id){toast("다른 관리자 계정은 변경할 수 없어요.");return;}if(!isAdmin()){toast("계정 수정 권한이 없어요.");return;}accountForm(m);
  }},el("div",{class:"row between"},el("strong",{},m.name+(m.id===me.id?" · 본인":"")),el("span",{class:"pill "+(memberAvailable(m)?"":"cancelled")},memberState(m))),
   el("div",{class:"meta"},m.username+" · "+jobLabel(m.job_title))),
   me.job_title==="chair"?btn("회원정보 수정",()=>run(()=>editMemberInfo(m)),"btn small"):null,
   me.job_title==="chair"&&m.id!==me.id&&m.job_title!=="chair"?btn("계정 삭제",()=>deleteAccountDialog(m),"btn small danger"):null))):el("p",{class:"meta"},"등록된 위원이 없어요.");
 };
 for(const t of teams.filter(t=>!t.parent_id)){
  if(t.unit_type==="parent"){
   const included=members.filter(m=>!m.account_deleted_at&&requestTeamMember(m.team_id,t.id)),parts=teams.filter(p=>p.parent_id===t.id),activeCount=included.filter(memberAvailable).length;
   const section=el("section",{class:"panel section promotion-group"},el("div",{class:"row between sectionhead"},el("div",{},el("h2",{},t.name+" 전체"),el("p",{class:"meta"},"직접 소속 및 "+parts.length+"개 파트 · 활동 중 "+activeCount+"명 / 전체 "+included.length+"명")),btn("+ 계정",()=>accountForm(null,t.id),"btn small")));
   section.append(el("section",{class:"promotion-subgroup"},el("div",{class:"row between sectionhead"},el("h3",{},"홍보디자인팀 직접 소속"),el("span",{class:"meta"},groupFor(t.id).length+"명")),groupBody(t.id)));
   for(const part of parts)section.append(el("section",{class:"promotion-subgroup"},el("div",{class:"row between sectionhead"},el("h3",{},part.name+" · "+groupFor(part.id).length+"명"),btn("+ 파트 계정",()=>accountForm(null,part.id),"btn small")),groupBody(part.id)));
   main.append(section);
  }else{
   const group=groupFor(t.id);
   main.append(el("section",{class:"panel section"},el("div",{class:"row between sectionhead"},el("h2",{},team(t.id)),btn("+ 계정",()=>accountForm(null,t.id),"btn small")),groupBody(t.id)));
  }
 }
}
function accountForm(m=null,initialTeam=""){
 const self=m?.id===me.id, protectedAccount=m?.role==="admin";
 const username=input("text",m?.username||"",{required:true,pattern:"[a-z0-9][a-z0-9_.\\-]{2,29}",disabled:!!m,placeholder:"예: booth01",autocomplete:"off"});
 const name=input("text",m?.name||"",{required:true,maxLength:60});
 const initial=teams.find(t=>t.id===(m?.team_id||initialTeam));
 const topId=initial?.parent_id||initial?.id||teams.find(t=>t.unit_type==="team")?.id||"chair";
 const topSel=select(teams.filter(t=>t.unit_type!=="part").map(t=>[t.id,t.name]),topId);
 const partSel=select([],""),partField=field("세부 소속 (파트 또는 팀 직접 소속)",partSel);
 const jobSel=select([],""),jobField=field("직책",jobSel);
 const del=input("checkbox",""),cal=input("checkbox","");
 const permNote=el("p",{class:"meta"});
 const permissionBox=el("section",{class:"form"},el("h3",{},"권한 설정"),
  el("label",{class:"checkfield"},del,"모든 글 삭제"),el("label",{class:"checkfield"},cal,"캘린더 관리"),permNote);
 const effectiveTeam=()=>topSel.value==="promotion"?partSel.value:topSel.value;
 const updatePermissions=(preserve=false)=>{
  const j=jobSel.value,leader=["chair","vice","team_lead","part_lead"].includes(j),fixed=["chair","vice"].includes(j);
  del.checked=preserve&&m?!!m.can_delete_all:leader;
  cal.checked=j==="deputy_lead"||(preserve&&m?!!m.can_manage_calendar:leader);
  del.disabled=!leader||fixed;cal.disabled=!leader||fixed||j==="deputy_lead";
  permNote.textContent=j==="deputy_lead"?"부팀장은 소속 캘린더를 관리할 수 있어요.":fixed?"위원장·부위원장은 두 권한이 기본 부여돼요.":leader?"팀장급 권한을 개별 설정할 수 있어요.":"일반 위원은 본인 글만 삭제할 수 있어요.";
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
  partSel.replaceChildren(...(parts.length?[el("option",{value:topSel.value},"홍보디자인팀 직접 소속")]:[]),...parts.map(t=>el("option",{value:t.id},t.name)));
  if(parts.length)partSel.value=preserve&&initial?.parent_id===topSel.value?initial.id:topSel.value;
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
    await adminCall({action:"update",id:m.id,name:name.value.trim(),team_id:effectiveTeam(),job_title:jobSel.value,can_delete_all:del.checked,can_manage_calendar:jobSel.value==="deputy_lead"?false:cal.checked});
    if(pw.value){try{await adminCall({action:"password",id:m.id,password:pw.value});}catch(e){throw Error("위원 정보는 저장했지만 비밀번호 변경에 실패했어요. "+errorText(e));}}
   }else await adminCall({action:"create",username:username.value.trim().toLowerCase(),name:name.value.trim(),team_id:effectiveTeam(),job_title:jobSel.value,can_delete_all:del.checked,can_manage_calendar:jobSel.value==="deputy_lead"?false:cal.checked,password:pw.value});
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
function deleteAccountDialog(m){
 const confirm=input("text","",{required:true,placeholder:m.username,autocomplete:"off"});
 const err=el("p",{class:"error",role:"alert"}),save=el("button",{type:"submit",class:"btn danger"},"계정 영구 삭제");
 dialog("계정 삭제 · "+m.name,el("form",{class:"form",onsubmit:async e=>{
  e.preventDefault();if(confirm.value.trim()!==m.username){err.textContent="아이디를 정확히 입력해 주세요.";return;}
  save.disabled=true;err.textContent="";
  try{
   const {data,error}=await db.functions.invoke("portal-delete-account",{body:{id:m.id}});
   if(error){let msg=error.message;try{msg=(await error.context.json()).error||msg;}catch{}throw Error(msg);}
   if(data?.error)throw Error(data.error);
   closeModal();await session();toast("계정을 삭제했어요. 기존 업무 기록은 보존돼요.");
  }catch(e){err.textContent=errorText(e);}finally{save.disabled=false;}
 }},el("p",{},"로그인 계정은 영구 삭제돼요. 기존 업무와 작성 기록은 보존돼요."),
 field("확인을 위해 아이디 입력",confirm),err,save));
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
installPullToRefresh();
session().catch(e=>{login("연결을 확인해 주세요. "+errorText(e));});
