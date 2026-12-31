"use strict";
window.WatchOpsCatalog = (() => {

  const $ = id=>document.getElementById(id);
  const L = (zh,en)=>currentLanguage()==="zh"?zh:en;
  const esc = v=>escapeHtml(String(v??""));
  const paths = {
    relay:"M3 6h18v10H9l-5 4v-4H3z M7 10h10 M7 13h6",
    trace:"M3 5h12M7 10h14M10 15h9M4 20h8M4 5v15",
    pool:"M4 6c0-5 16-5 16 0s-16 5-16 0v12c0 5 16 5 16 0V6M4 12c0 5 16 5 16 0",
    signals:"M2 12h5l3-8 4 16 3-8h5",
    note:"M5 3h10l4 4v13H5zM9 11h6M9 15h6",
    book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
    spark:"M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6m-3-3h6",
    arrow:"M5 12h14m-6-6 6 6-6 6",search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6"
  };
  const icon = name=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
  const btn = (act,t,primary=false)=>`<button type="button" data-hub="${act}" class="button ${primary?"primary":"secondary"}">${t}</button>`;
  const tag = (text,tone="")=>`<span class="hub-tag ${tone}">${esc(text)}</span>`;
  const link = (target,text)=>`<a class="hub-link" href="${esc(WatchSignals.scopedHref(target))}">${text}${icon("arrow")}</a>`;
  const key="watchops.workspace.1";
  const ID=/^[a-z0-9-]{1,80}$/;
  let db={cases:[],docs:[],recent:[]}, readOnly=false;
  let tab="", id="", data, failed=false, records=[], ready=false;
  const results=new Map(), running=new Set();
  const filters={cases:{},library:{}};
  const stateLabel = status=>({
    draft:L("草稿","Draft"),review:L("待复核","In review"),confirmed:L("已复核","Reviewed"),
    archived:L("已归档","Archived"),sample:L("可演练","Runnable"),verified:L("历史验证","Historical")
  })[status];
  const kindLabel = kind=>({
    guide:L("排障手册","Runbook"),lesson:L("复盘经验","Lesson"),test:L("评测样本","Evaluation"),incident:L("故障案例","Incident")
  })[kind];
  const sourceLabel = c=>c.sample?L("模拟 · 本机","Simulation · Local"):c.source==="relay"?L("历史实验","Archive"):c.source==="fixture"?L("模拟演练","Simulation"):L("本地整理","Local");
  function valid(item,doc=false){
    return item && typeof item.id==="string" && /^local-[a-z0-9-]{1,50}$/.test(item.id) &&
      ["title","project","body"].every(k=>typeof item[k]==="string"&&item[k].trim()) &&
      item.title.length<=110 && item.project.length<=40 && item.body.length<=40000 &&
      (doc?["guide","test","lesson"].includes(item.kind)&&(!item.parent||ID.test(item.parent)):
        ["draft","review","confirmed","archived"].includes(item.status)&&typeof item.type==="string"&&item.type.length<=45);
  }
  let revision=null,priorScope="";
  const promptDrafts=new Map(),promptSelections=new Map();
  const promptKey=(scope=WatchSignals.scopeNow())=>JSON.stringify([scope.project?.id,scope.service?.id,scope.span,scope.at,scope.point,scope.follow]);
  const draftKey=form=>JSON.stringify([form.dataset.scopeKey,form.elements.project.value]);
  document.addEventListener('input',e=>{
    const form=e.target.closest('#hub-prompt');
    if(!form||e.target.name==='project')return;
    const key=draftKey(form),old=promptDrafts.get(key),{minutes,question}=form.elements;
    // Generated chart wording must not carry simulation times into a wall-clock query.
    if(e.target===minutes&&old?.generated&&old.minutes==="sample"&&minutes.value!=="sample"&&old.series){
      question.value=L("错误率和 P95 处理时延是否有异常？","Do error rate and P95 latency look abnormal?");
    }
    promptDrafts.set(key,{question:question.value,minutes:minutes.value});
  });
  document.addEventListener('change',e=>{
    if(e.target.matches('#hub-prompt [name=project]'))selectService(e.target.form);
    if(e.target.matches('#hub-prompt [name=minutes]'))selectService(e.target.form,true);
  });
  function restore(){
    try{
      revision=localStorage.getItem(key);
      const saved=JSON.parse(revision);
      if(!saved){db={cases:[],docs:[],recent:[]};return;}
      if(!saved.cases.every(c=>valid(c))||!saved.docs.every(d=>valid(d,true))||
          !saved.recent.every(r=>ID.test(r.id)&&Number.isFinite(r.at)))throw Error();
      db=saved;
    }catch{readOnly=true;}
  }
  function save(next){
    try{
      if(readOnly)throw Error();
      if(localStorage.getItem(key)!==revision){
        renderToast(L("其他标签页已更新，刷新后重试","Another tab changed the library. Refresh first."),"error");
        return false;
      }
      const json=JSON.stringify(next);
      localStorage.setItem(key,json);
      revision=json;
      db=next;
      return true;
    }catch{
      renderToast(L("无法保存，请检查浏览器存储","Check browser storage"),"error");
      return false;
    }
  }
  const meta = () => ({
    "payment-dependency-latency":["trace",L("结算变慢，时间花在支付环节吗？","Is payment slowing down checkout?"),L("依赖延迟","Latency"),L("单次慢调用不能证明服务整体退化。","A single span cannot establish service-wide degradation.")],
    "database-connection-errors":["pool",L("订单服务为什么拿不到数据库连接？","Why can't orders acquire a connection?"),L("连接池","Connection pool"),L("连接获取超时不能单独证明连接泄漏。","A pool timeout alone does not prove a leak.")],
    "metrics-abnormal-logs-normal":["signals",L("错误率升高，为什么日志正常？","Why are logs normal despite elevated errors?"),L("信号冲突","Conflicting signals"),L("核对采样率、标签和时间范围。两路信号冲突，暂不归因。","Check sampling, labels and time windows before assigning cause.")]
  });
  function cases(){
    const entries=[{id:"relay",project:"RelayIM",title:L("12 条消息，为什么收到 13 帧？","12 messages, 13 frames. Why?"),type:L("重复投递","Duplicate delivery"),source:"relay",status:"verified",icon:"relay",limit:L("核对收帧、入队次数与幂等边界","Check frames, enqueue counts and receipt limits"),
      body:L("路由暂停 35 秒，恢复后核对 Kafka、Redis Stream 与 WebSocket 记录。","Inspect Kafka, Redis Stream and client receipts after a 35 s route pause.")}];
    for(const item of data?.examples||[]){
      const [symbol,title,type,limit]=meta()[item.id];
      entries.push({...item,project:item.project[0].toUpperCase()+item.project.slice(1),source:"fixture",status:"sample",icon:symbol,title,type,limit,body:item.question});
    }
    return entries.concat(db.cases.map(c=>({...c,source:"local",icon:"note"})));
  }
  function documents(){
    const docs=[];
    function add(id,project,title,path,parent){
      const body=data?.documents[path];
      if(body)docs.push({id,project,title,body,parent,kind:"guide",origin:path});
    }
    add("relay-routing","RelayIM",L("Kafka 重放与 Redis 重复入队","Kafka replay & Redis enqueue"),"docs/runbooks/relayim/routing-replay.md","relay");
    add("relay-delivery","RelayIM",L("消息投递排障","Message delivery"),"docs/runbooks/relayim/message-delivery.md","relay");
    add("checkout-errors","Checkout",L("结算服务高错误率排查","Checkout error rates"),"demo/knowledge/"+L("checkout_runbook_zh.md","checkout_runbook.md"),"payment-dependency-latency");
    docs.push({id:"common",project:"*",kind:"guide",title:L("多源证据核对清单","Evidence checklist"),origin:"WatchOps",
      body:L("固定服务、实例与时间窗口。对照指标、日志、调用链的采样范围。历史案例只能提供线索，缺失样本不能计为零。记录未验证的推测和下一步需要的证据。","Align service, instance and time window. Compare sampling across metrics, logs and traces. Prior cases only guide investigation. Missing data is not zero.")});
    for(const c of cases().filter(c=>c.source==="fixture")){
      for(const g of c.guides)docs.push({id:g.id,project:c.project,parent:c.id,title:c.type+L("排查手册"," guide"),kind:"guide",body:g.content,origin:"testdata/oncall_eval_scenarios.json · "+g.id});
    }
    return docs.concat(db.docs);
  }
  const projectName=p=>p==="*"?L("通用","General"):p;
  const projects=()=>[...new Set([...cases(),...documents()].map(c=>c.project).filter(p=>p!=="*"))];
  function matches(item,q){
    const content=[item.title,item.project,item.type,item.body].join(" ").toLowerCase();
    return (q||"").toLowerCase().trim().split(/\s+/).every(x=>content.includes(x));
  }
  const visible=item=>item.project==="*"||WatchSignals.inScope(item.project,item);
  function related(project,owner){
    return documents().filter(visible).filter(d=>d.project===project||d.project==="*")
      .sort((a,b)=>(b.parent===owner)-(a.parent===owner)||(a.project==="*")-(b.project==="*"));
  }
  function options(list,chosen){
    return list.map(([v,t])=>`<option value="${esc(v)}" ${chosen===v?"selected":""}>${esc(t)}</option>`).join("");
  }
  function picker(name,items,selected,label){
    return `<select aria-label="${esc(label)}" name="${name}">${options(items,selected)}</select>`;
  }
  function emblem(c){
    return `<i class="hub-mark ${c.icon}">${icon(c.icon)}</i>`;
  }
  function row(c){
    return `<a class="hub-row" href="${esc(WatchSignals.scopedHref('cases/'+c.id))}">${emblem(c)}
      <div><strong>${esc(c.title)}</strong><small>${esc(c.project)} <span>·</span> ${esc(c.type)}</small></div>
      ${tag(c.source==="local"?stateLabel(c.status):sourceLabel(c),c.source==="relay"?"verified":"")}
      ${icon("arrow")}</a>`;
  }
  function guideRow(d){
    return `<a class="hub-row guide-row" href="${esc(WatchSignals.scopedHref('library/'+d.id))}">${icon("book")}<div><strong>${esc(d.title)}</strong><small>${esc(projectName(d.project))} · ${kindLabel(d.kind)}</small></div>${icon("arrow")}</a>`;
  }
  const blank=text=>`<p class="hub-blank">${text}</p>`;
  const box=(title,body,extra="")=>`<section class="hub-box"><header><h2>${title}</h2>${extra}</header>${body}</section>`;
  const warn=()=>failed?`<div role="alert" class="hub-warning">${L("内置场景暂不可用","Examples unavailable")} ${btn("reload",L("重试","Retry"))}</div>`:"";
  function wave(){
    return `<svg class="hub-wave" viewBox="0 0 600 145" aria-hidden="true">
      ${Array.from({length:27},(_,i)=>`<path stroke="hsl(${213+i*1.5} 85% 63%)" opacity="${.16+i*.016}" d="M0 ${124-i*.8} C160 ${128-i*2},185 ${-46+i*7},304 ${60+i*2.4} S452 ${-35+i*4},600 ${45+i*2}"/>`).join("")}</svg>`;
  }
  function promptForm(scope){
    const key=promptKey(scope),single=scope.rows.length===1;
    const options=scope.rows.map(s=>[s.id,scope.project?s.name:WatchSignals.projectFor(s).name+' / '+s.name]);
    if(!single)options.unshift(["",L("选择服务","Service")]);
    const selected=single?scope.rows[0].id:promptSelections.get(key)||"";
    return `<section class="hub-hero wo-native wo-input" data-opt="${esc(JSON.stringify({options,selected,zh:currentLanguage()==='zh',scopeKey:key}))}"></section>`;
  }
  function selectService(form,initial=false){
    const {project,question,minutes}=form.elements;
    const scope=WatchSignals.scopeNow(),key=form.dataset.scopeKey;
    if(key!==promptKey(scope))return;
    const service=scope.rows.find(s=>s.id===project.value);
    const empty=!scope.rows.length;
    const manual=service?!service.demoTelemetry:!scope.count;
    const section=form.closest('.hub-hero');
    const target=draftKey(form),unassigned=JSON.stringify([key,""]);
    // An unassigned draft can be qualified once. Never copy between services.
    if(!initial&&service&&!form.dataset.selected&&question.value.trim()&&!promptDrafts.get(target)?.question){
      promptDrafts.set(target,{question:question.value,minutes:minutes.value});
      promptDrafts.delete(unassigned);
    }
    form.dataset.selected=project.value;
    promptSelections.set(key,project.value);
    const draft=promptDrafts.get(target);
    const independent=scope.follow&&service;
    const followup=!independent?"":scope.follow==="timeout"?L("有能确认请求超时的指标或日志吗？","Do metrics or logs confirm request timeouts?"):L("错误率和 P95 处理时延是否有异常？","Do error rate and P95 latency look abnormal?");
    question.value=draft?.question??followup;
    const option=WatchSignals.sampleOption(scope,service);
    minutes.querySelector('[value=sample]')?.remove();
    if(option&&service&&!scope.follow)minutes.prepend(new Option(L("模拟 ","Sample ")+option.time,"sample"));
    minutes.value=draft?.minutes||"20";
    if(!minutes.value)minutes.value="20";
    minutes.hidden=minutes.disabled=manual;
    project.hidden=project.disabled=empty;
    question.required=!empty;
    if(empty){
      question.readOnly=true;
      question.placeholder=L("添加首个服务后，即可记录问题。","Add a service to start an investigation.");
    }
    const pinned=!!service&&!!option&&minutes.value==='sample';
    section.querySelector('[data-prompt-mode]').textContent=manual?L("手动调查","Manual review"):pinned?L("模拟看板 · ","Chart sample · ")+option.range:L("Go Agent · 独立查询","Go Agent · Separate query");
    form.querySelector('[data-wo-submit]').textContent=empty?L("添加服务","Add service"):manual?L("记录问题","Record issue"):pinned?L("核对信号","Check signals"):L("发起诊断","Diagnose");
    const candidates=(service?[service]:scope.rows).filter(s=>s.demoTelemetry&&s.prompt).sort((a,b)=>Number(b===option?.service)-Number(a===option?.service));
    const buttons=(manual||independent)?[]:candidates.map(s=>({target:s.id,key:s.catalogKey,label:L(...s.prompt)}));
    if(!manual&&!independent&&option)buttons.unshift({key:"sample",target:option.service.id,label:option.time+" "+(option.alert?L("哪里突变？","What changed?"):L("指标正常吗？","Within limits?"))});
    const note=manual?L("仅在本机记录，不调用模型。","Browser only. No LLM."):pinned?L("仅核对此窗口，不调用模型。","Only this window. No LLM."):independent?L("按当前时间查询，不带入看板数据。工具可能返回模拟样本。","Uses the current clock, not the chart. Tools may return samples."):L("快捷提问使用看板采样","Shortcuts use chart samples");
    form.dispatchEvent(new CustomEvent("watchops:prompt-options",{detail:{buttons,note}}));
  }
  function restorePrompt(){
    window.WatchUI.hydrate();
    const form=$("hub-prompt");
    if(form)selectService(form,true);
  }
  const lookupDrafts=new Map();
  function localResults(q){
    const docs=documents().filter(visible).filter(d=>matches(d,q));
    const reviewed=cases().filter(visible).filter(c=>["confirmed","archived","verified"].includes(c.status)&&matches(c,q));
    return docs.map(guideRow).join("")+reviewed.map(row).join("")||blank(L("当前范围没有匹配条目。","No matching entries in this scope."));
  }
  function references(view,d,hasAnswer){
    const note=hasAnswer?"":`<div class="hub-prose"><p>${L("当前范围暂无可用的 Agent 回答。","No Agent answer for this scope.")}</p>${d.rows.length?link("chat",L("去提问","Ask a question")):link("overview/projects",L("添加首个服务","Add first service"))}</div>`;
    const all=`<a href="#/${view}" class="hub-link">${L("切回全部项目","All projects")} ↗</a>`;
    if(view==="knowledge"){
      const q=lookupDrafts.get(promptKey(d))||"";
      const search=`<div class="scope-search"><input type="search" id="scope-query" placeholder="${L("搜索当前范围的手册与已复核案例","Search project guides and reviewed cases")}" aria-label="${L("检索当前项目","Search project")}" value="${esc(q)}"></div><div id="scope-matches">${localResults(q)}</div>`;
      return box(L("项目内检索","Project search"),search,all)+(hasAnswer?"":box(L("会话记忆","Session memory"),note));
    }
    const tests=documents().filter(visible).filter(doc=>doc.kind==="test");
    const list=tests.map(guideRow).join("")||`<div class="hub-prose"><p>${L("可从已复核的案例整理评测样本。","Create evaluation examples from reviewed cases.")}</p>${link("cases",L("查看案例","Browse cases"))}</div>`;
    const context=hasAnswer?`<div class="hub-prose"><strong>${esc(evidenceReview(state.latestChatResponse).title)}</strong>
      <p>${esc(state.answeredMessage||"")}</p><a class="hub-link" href="${esc(WatchSignals.scopedHref('chat'))}&amp;run=1">${L("核对原回答","View answer")} →</a></div>`:note;
    return box(L("本次回答","Current response"),context,all)+box(L("本机评测样本","Local evaluations"),list)+(hasAnswer?"":`<div class="wo-native" data-desk="rules"></div>`);
  }
  function inProject(view,d){
    const entries=cases().filter(visible);
    const manual=entries.filter(c=>c.source==="local").map(row).join("");
    const native=records.filter(r=>d.rows.some(s=>s.catalogKey&&s.id===r.request.service&&s.catalogKey.toLowerCase()===r.request.system_id?.toLowerCase())).map(r=>`<a class="hub-activity" href="#/investigations/${encodeURIComponent(r.id)}"><span>${esc(r.request.symptom)}</span><small>${esc(r.request.service)}</small></a>`).join("");
    const agent=WatchSignals.agentService();
    const resume=agent&&d.rows.some(s=>s.id===agent.id&&s.project===agent.project)?
      `<a class="hub-activity" data-resume-agent href="#/chat?${esc(new URLSearchParams({project:agent.project,service:agent.id,run:'1'}))}"><span>${esc(agent.name)} · ${L("本页会话","Current tab")}</span><small>${L("继续查看","Resume")} →</small></a>`:"";
    const recordsList=box(view==="chat"?L("调查记录","Investigations"):L("已保存与进行中","Saved and active"),resume+manual+native||blank(L("当前范围没有手动复盘或现场记录。","No local reviews or field records for this scope.")),link("cases",L("浏览案例","Cases")));
    if(view==="chat")return `<div class="dx-chat-scope">${promptForm(d)}<div class="wo-native" data-desk="guides"></div>${recordsList}</div>`;
    return `<div class="dx-case-records">${recordsList}<div class="wo-native" data-desk="records"></div></div><div class="directory-bar">${d.rows.length?link("overview",L("记录新问题","New investigation")):link("overview/projects",L("添加首个服务","Add first service"))}</div>`;
  }
  function home(){
    const scope=WatchSignals.scopeNow();
    if(scope.invalid)return WatchSignals.invalidNotice();
    if(id==="projects")return WatchSignals.directory();
    const all=cases().filter(c=>WatchSignals.inScope(c.project,c));
    const opened=db.recent.map(r=>({item:all.find(c=>c.id===r.id),at:r.at})).filter(r=>r.item);
    const activity=opened.slice(0,4).map(r=>`<a class="hub-activity" href="${esc(WatchSignals.scopedHref('cases/'+r.item.id))}"><span>${esc(r.item.title)}</span><time>${new Date(r.at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</time></a>`).join("");
    const investigations=records.filter(r=>WatchSignals.inScope(r.request.service)).slice(0,3).map(r=>`<a class="hub-activity" href="#/investigations/${encodeURIComponent(r.id)}"><span>${esc(r.request.symptom)}</span><small>${esc(r.request.service)}</small></a>`).join("");
    return `${WatchSignals.home()}<div class="wo-main-pair"><div id="wo-focus" class="wo-native"></div>${promptForm(scope)}</div><div id="wo-fleet" class="wo-native"></div>${warn()}
      <div class="hub-columns wo-recent"><div>
      ${box(L("故障案例","Incident cases"),all.slice(0,4).map(row).join("")||blank(L("当前范围暂无案例。","No cases in scope.")),link("cases",L("全部案例","View all")))}
      ${investigations?box(L("最近调查","Recent investigations"),investigations,link("investigations",L("查看全部","All"))):""}
      </div><div>
      ${box(L("项目知识","Project knowledge"),documents().filter(d=>d.project!=="*"&&WatchSignals.inScope(d.project,d)).slice(0,3).map(guideRow).join("")||blank(L("当前范围暂无手册。","No guides in scope.")),link("library",L("知识库","Library")))}
      ${box(L("最近查看","Recently opened"),activity||blank(L("打开案例后，可在这里继续排查。","Open a case to resume it here.")),btn("new-case","+ "+L("新建案例","New case")))}
      </div></div>`;
  }


  function collection(library){
    const f=filters[tab],items=cases().filter(visible),scope=WatchSignals.scopeNow();
    const select=(name,values,title)=>picker(name,[["",title],...values],f[name],title);
    const types=library?["guide","lesson","test","incident"].map(k=>[k,kindLabel(k)]):[...new Set(items.map(c=>c.type))].map(t=>[t,t]);
    const groups=projects().filter(p=>[...items,...documents().filter(visible)].some(i=>i.project===p)).map(p=>[p,p]);
    if(library)groups.push(["*",projectName("*")]);
    return `<header class="hub-title"><h1>${library?L("知识中心","Knowledge center"):L("案例库","Cases")}</h1>
      ${library?btn("new-doc",L("＋ 添加知识","＋ Add knowledge"),true):btn("import",L("导入 JSON","Import JSON"))+btn("new-case",L("＋ 新建案例","＋ New case"),true)}</header>
      ${scope.project?`<div class="hub-actions"><strong>${esc(scope.project.name)}${scope.service?" / "+esc(scope.service.name):""}</strong><a class="hub-link" href="#/${tab}">${L('切回全部项目','All projects')} ↗</a></div>`:""}
      ${library?"":'<p id="hub-import-note" role="status" class="hub-limit" hidden></p>'}
      ${warn()}<section class="hub-box dx-collection">
      <form id="hub-filter"><label>${icon("search")}<input type="search" name="query" value="${esc(f.query)}" placeholder="${L("搜索标题、症状、关键词","Search title, symptom, keyword")}"></label>
      ${select("project",groups,scope.project?L("全部分类","All categories"):L("全部项目","All projects"))}
      ${select("type",types,L("全部类型","All types"))}
      ${library?"":select("source",["relay","fixture","local"].map(s=>[s,sourceLabel({source:s})]),L("全部来源","All sources"))+select("status",["verified","sample","draft","review","confirmed","archived"].map(s=>[s,stateLabel(s)]),L("全部状态","All states"))}
      </form><div id="hub-list" class="wo-native" data-desk="${library?"library":"cases"}"></div></section>
      <p class="hub-hint">${L("自建内容仅保存在当前浏览器，清除网站数据前请导出备份。","Personal entries stay in this browser. Export before clearing site data.")}</p>`;
  }
  function deskData(kind){
    const library=kind==="library"||kind==="lookup"||kind==="guides",view=kind==="library"||kind==="cases";
    const f=view?filters[kind]:{};
    const items=cases().filter(visible).filter(c=>(!library||c.source!=="local"||["confirmed","archived"].includes(c.status))&&
      (!f.project||f.project===c.project)&&(!f.source||f.source===c.source)&&(!f.status||f.status===c.status)&&
      (!f.type||f.type===(library?"incident":c.type))&&matches(c,f.query));
    const docs=library?documents().filter(visible).filter(d=>(!f.project||f.project===d.project||d.project==="*")&&(!f.type||f.type===d.kind)&&matches(d,f.query)).sort((a,b)=>(a.project==="*")-(b.project==="*")):[];
    const agent=!!WatchSignals.agentService();
    return {zh:currentLanguage()==="zh",agent,scoped:!!WatchSignals.scopeNow().project,
      chat:WatchSignals.scopedHref("chat"),home:WatchSignals.scopedHref("overview"),
      cases:WatchSignals.scopedHref("cases"),library:WatchSignals.scopedHref("library"),
      examples:agent?[]:Object.values(presets[currentLanguage()]||presets.zh),
      steps:(state.chatMode==="multi"?multiAgentStepDefinitions:streamStepDefinitions).map(step=>({title:t(step.label),detail:t(step.description)})),
      entries:[...docs.map(d=>({id:d.id,project:projectName(d.project),title:d.title,type:kindLabel(d.kind),
        body:d.body,icon:d.kind,href:WatchSignals.scopedHref("library/"+d.id),label:"",source:"doc",note:""})),
        ...items.map(c=>({id:c.id,project:c.project,title:c.title,body:c.body||"",icon:c.icon,
          type:c.type,source:c.source,note:c.limit||"",label:c.source==="local"?stateLabel(c.status):sourceLabel(c),
          href:WatchSignals.scopedHref("cases/"+c.id)}))]};
  }
  function article(d){
    const parent=cases().filter(visible).find(c=>c.id===d.parent && c.project===d.project);
    const reading=related(d.project,d.parent).filter(o=>o.id!==d.id).slice(0,3).map(guideRow).join("");
    const exercise=d.kind==="test"&&parent?.source==="fixture";
    const local=d.id.startsWith("local-");
    return `<header class="hub-title">${link("library",L("返回知识库","Library"))}${local?btn("edit-doc",L("编辑","Edit")):""}${btn("export",L("导出","Export"))}</header>
      <div class="hub-columns"><article class="hub-box hub-prose">
        ${tag(projectName(d.project))} ${tag(kindLabel(d.kind))}<h1>${esc(d.title)}</h1>
        <small>${esc(d.origin||L("本地文档","Browser document"))}</small>
        ${d.body.split("\n").map(line=>/^#+ /.test(line)?`<h3>${esc(line.replace(/^#+ /,""))}</h3>`:`<p>${esc(line)}</p>`).join("")}
        ${exercise?`<hr><h3>${L("原始样本回归","Source fixture regression")}</h3>
        <small>${L("使用来源案例的固定输入和工具约束。上方自定义文字仅供人工复核。","Uses the original fixture and tool constraints. Custom criteria above require human review.")}</small>
        ${analysis(parent,results.get(parent.id))}`:""}
      </article><div>${box(L("关联案例","Linked cases"),parent?row(parent):cases().filter(visible).filter(c=>c.project===d.project||d.project==="*").slice(0,4).map(row).join("")||blank(L("尚无案例","No cases")))}
      ${reading?box(L("延伸阅读","Related reading"),reading):""}</div></div>`;
  }

  // Extract highlights only from returned fixture evidence, never from case titles.
  function highlight(evidence){
    const value=id=>evidence.find(e=>e.id===id)?.content||"";
    const span=value("trace-payment-latency").match(/payment authorize span lasting ([\d.]+) seconds/);
    const rate=value("metric-payment-errors-high").match(/error rate is ([\d.]+%)/);
    if(span)return `<div class="hub-signal trace">
      <small>Checkout → Payment</small><b>${L("授权调用耗时","Authorization span")} <strong>${span[1]} s</strong></b>
      <small>${L("单次 Trace · 缺少整条链路的总耗时","Single trace · total request duration unavailable")}</small></div>`;
    if(rate&&value("log-payment-normal").includes("without error logs"))return `<div class="hub-signal signals">
      <small>${L("信号冲突","Signal disagreement")}</small>
      <b>${L("指标错误率","Error rate")} <strong>${rate[1]}</strong> <em>≠</em> ${L("日志未见错误","No errors in logs")}</b>
      <small>${L("同一演练的两种来源","Two sources in the same exercise")}</small></div>`;
    if(value("log-orders-db-pool").includes("connection acquisition timeout; pool exhausted"))return `<div class="hub-signal pool">
      <small>Orders · ${L("日志摘要","Log summary")}</small>
      <b>${L("获取连接超时","Acquisition timeout")} <em>·</em> ${L("连接池耗尽","Pool exhausted")}</b>
      <small>${L("未取得连接池容量与活跃连接数","Capacity and active connection counts unavailable")}</small></div>`;
    return "";
  }

  function analysis(c,result){
    if(running.has(c.id))return blank(L("正在执行本地诊断…","Running local diagnosis…"));
    if(!result)return `<div class="hub-prose"><p>${L("本地 Go Agent 将使用固定样本执行工具调用，结果只适用于这次演练。","The local Go Agent runs against fixed fixtures. Results only apply to this exercise.")}</p>
      ${btn("run",L("▷ 开始演练","▷ Run simulation"),true)}</div>`;
    if(result.error)return `<div class="hub-prose" role="alert">${L("未取得演练结果。","No result returned.")} ${btn("run",L("重试","Retry"))}</div>`;
    const evidence=result.evidence||[];
    const path=[...(result.missing||[]),...(result.unexpected||[])];
    return `<div class="hub-prose">
      ${highlight(evidence)}
      <div class="hub-tools">${result.tools.map(t=>`<div><b>${t.ok?"✓":"!"} ${esc(t.name)}</b>
        <small>${esc((t.ids||[]).join(", ")||"—")}</small></div>`).join("")}</div>
      <h3>${L("工具返回的证据","Tool evidence")}</h3>
      ${evidence.map(e=>`<div class="hub-proof ${esc(e.source_type)}">${tag(e.source_type)}<small>${esc(e.id)}</small><p>${esc(e.content)}</p></div>`).join("")}
      <h3>${L("诊断与边界","Assessment and limits")}</h3>
      ${(result.findings||[]).map(f=>`<p>${esc(f.text)} <small>${esc((f.ids||[]).join(", "))}</small></p>`).join("")}
      <p class="hub-limit">${esc([c.limit,...(result.limitations||[])].join(" "))}</p>
      <details><summary>${L("工具路径核验","Tool path check")} · ${path.length?L("有偏差","Mismatch"):L("符合预期","Matched")}</summary>
        <p>${L("必需工具","Required")} · ${esc(c.required.join(", "))}</p>
        <p>${L("缺失或额外工具","Missing or unexpected")} · ${esc(path.join(", ")||"—")}</p>
        <p>${L("同项目检索命中","Project retrieval")} · ${esc((result.guides||[]).join(", ")||"—")}</p></details>
      ${btn("run",L("重新执行","Run again"))}
      </div>`;
  }
  function detail(c){
    const local=c.source==="local",relay=c.source==="relay";
    const archive=["confirmed","archived"].includes(c.status)?btn("archive",c.status==="archived"?L("重新打开","Reopen"):L("归档","Archive")):"";
    const originalSample=WatchSignals.sampleHref(c);
    const heading=c.sample?esc(c.project):esc(c.project)+" · "+esc(c.type);
    const sampleLink=originalSample?`<a class="hub-link sample-reopen" href="${esc(originalSample)}">${L("回看模拟采样","Reopen simulated sample")} ${icon("arrow")}</a>`:"";
    const nextAction=c.sample?(originalSample?"":blank(L("没有可核对的原采样，仅保留文本。","No matching sample. Text only."))):btn("ask-case",L("带到对话诊断","Open in chat"));
    const info=local?btn("edit-case",L("编辑复盘","Edit"))+archive:"";
    const review=(!local||c.status==="confirmed"||c.status==="archived")?
      btn("lesson",L("整理为经验","Write lesson"))+btn("test",L("生成评测样本","Draft evaluation")):blank(L("先复核案例，再整理经验或评测。","Review this case before publishing a lesson."));
    const report=relay?`<div class="hub-prose"><p>${L("历史故障实验 · 2026-11-16 · 本地 Go Agent","Archived experiment · 2026-11-16 · Local Go Agent")}</p>
      <div class="hub-actions"><button class="button primary" type="button" data-case-start>${L("开始排查","Investigate")}</button>${link("relayim",L("批次总览","Overview"))}${link("replay",L("逐条证据","Evidence"))}${link("experiments",L("实验报告","Report"))}</div></div>`:
      local?`<div class="hub-prose"><p>${esc(c.review||L("尚未填写复盘","No review yet"))}</p>${nextAction}</div>`:analysis(c,results.get(id));
    return `<header class="hub-title">${link("cases",L("返回案例库","Cases"))}${info}${btn("export",L("导出 JSON","Export JSON"))}</header>
      <div class="hub-columns"><div><section class="hub-box hub-intro">${emblem(c)}<div>
      <small>${heading} · ${sourceLabel(c)} ${local?" · "+stateLabel(c.status):""}</small>
      <h1>${esc(c.title)}</h1>${sampleLink}<p>${esc(c.body)}</p></div></section>
      ${box(local?L("复盘与验证","Review"):relay?L("历史回放","Historical replay"):L("离线演练","Offline exercise"),report,local?"":tag(L("无 LLM","No LLM")))}
      </div><div>${box(L("相关知识","Related knowledge"),related(c.project,c.id).map(guideRow).join(""),link("library",L("知识库","Library")))}
      ${box(L("案例复用","Reuse case"),`<div class="hub-actions hub-prose">${review}</div>`)}</div></div>`;
  }
  const current=()=> (tab==="library"?documents():cases()).find(c=>c.id===id&&visible(c));
  function render(){
    if(!["overview","cases","library"].includes(tab))return;
    if(tab==="overview"&&window.WatchStudio?.active())return;
    let html;
    if(!ready)html=blank(L("正在读取本机案例…","Reading examples…"));
    else if(WatchSignals.scopeNow().invalid)html=WatchSignals.invalidNotice();
    else if(tab==="overview")html=home();
    else if(!id)html=collection(tab==="library");
    else if(!current())html=warn()+blank(L("该条目不存在或未在此浏览器保存。","Entry unavailable in this browser."))+link(tab,L("返回列表","Back to list"));
    else html=tab==="cases"?detail(current()):article(current());
    $("tab-"+tab).innerHTML=html;
    restorePrompt();
  }
  async function load(){
    try{
      const r=await fetch("/api/v1/catalog",{signal:AbortSignal.timeout(6000)});
      if(!r.ok)throw Error();
      const value=await r.json();
      if(!Array.isArray(value.examples)||!value.examples.every(c=>Object.hasOwn(meta(),c.id)&&Array.isArray(c.guides)))throw Error();
      data=value;failed=false;
    }catch{failed=true;}
    ready=true;
    show(tab,id);
    if(["investigations","knowledge","evidence","chat","eval"].includes(tab))window.WatchUI.hydrate();
    if(["knowledge","eval"].includes(tab)&&!$("scope-query")?.value)WatchSignals.paint();
  }
  async function run(c){
    if(c?.source!=="fixture"||running.has(c.id))return;
    running.add(c.id);render();
    try{
      const r=await fetch(`/api/v1/catalog/${c.id}/run`,{method:"POST",signal:AbortSignal.timeout(10000)});
      if(!r.ok)throw Error();
      const out=await r.json();
      if(out.id!==c.id||!Array.isArray(out.tools)||!Array.isArray(out.evidence))throw Error();
      results.set(c.id,out);
    }catch{results.set(c.id,{error:true});}
    running.delete(c.id);
    if(tab==="cases"&&id===c.id || tab==="library"&&current()?.parent===c.id)render();
  }


  function edit(doc,item={},editing=false,sourcePrompt=null){
    const dialog=$("hub-editor");
    const scope=WatchSignals.scopeNow();
    if(!editing&&scope.project&&!item.project)item={...item,project:scope.project.name,projectId:scope.project.id,serviceId:scope.service?.id};
    const original=editing?JSON.stringify(item):null;
    const field=(name,title,max,rows=0,optional=false)=>{
      const attrs=`name="${name}" maxlength="${max}" ${optional?"":"required"}`;
      return `<label>${title}${rows?`<textarea ${attrs} rows="${rows}">${esc(item[name])}</textarea>`:`<input ${attrs} value="${esc(item[name])}" ${name==="project"?'list="known-projects"':""}>`}</label>`;
    };
    const kinds=doc?["guide","lesson","test"]:["draft","review","confirmed","archived"];
    const snapshot=item.sample?.snapshot;
    const textOnly=item.sample?.unlinked;
    const sampleNote=textOnly?L("旧版仅含模拟文本，无法定位采样。","This legacy file has no sample reference."):
      snapshot?L("模拟采样","Simulation")+" · "+snapshot.service+" · "+snapshot.selected+" · "+snapshot.rows.length+L(" 个读数，正文待复核"," readings. Review the text."):"";
    dialog.innerHTML=`<form id="hub-save"><header><h2 id="editor-heading">${doc?L("知识条目","Knowledge entry"):L("故障案例","Incident case")}</h2>
      <button class="button secondary" type="button" data-hub="cancel" aria-label="${L("关闭","Close")}">×</button></header>
      ${!editing&&doc?`<label>${L("导入 Markdown 或文本","Import Markdown or text")}<input type="file" id="hub-md" accept=".md,.txt"></label>`:""}
      ${sampleNote?`<small>${esc(sampleNote)}</small>`:""}
      ${field("title",L("标题","Title"),110)}
      <datalist id="known-projects">${options(projects().map(p=>[p,p]))}</datalist>
      <div class="hub-inputs">${field("project",L("所属项目","Project"),40)}
      <label>${doc?L("类型","Type"):L("状态","State")}${picker(doc?"kind":"status",kinds.map(k=>[k,doc?kindLabel(k):stateLabel(k)]),doc?item.kind:item.status,"Kind")}</label></div>
      ${doc?"":field("type",L("故障类型","Incident type"),45)}
      ${field("body",doc?L("正文","Content"):L("故障现象与证据","Symptoms and evidence"),40000,doc?7:4)}
      ${doc?"":field("review",L("复盘、修复与验证（可选）","Review and verification (optional)"),10000,3,true)}
      <small>${L("仅存此浏览器。请去除标识和私密信息，复核后再保存。","Browser only. Remove identifiers and sensitive data before saving.")}</small>
      <div role="alert" id="hub-error"></div>
      <button type="submit" class="button primary">${L("保存","Save")}</button></form>`;
    dialog.onclose=()=>{if(tab==="cases"||tab==="library")render();};
    dialog.showModal();
    const form=$("hub-save"), controls=form.elements;
    if(!doc&&item.sample)controls.project.readOnly=true;
    if($("hub-md"))$("hub-md").onchange=async e=>{
      const f=e.target.files[0];
      if(!f)return;
      try{
        if(f.size>120000)throw Error();
        const text=await f.text();
        if(text.length>40000||!text.trim()||text.includes("\0"))throw Error();
        controls.body.value=text;controls.title.value=f.name.replace(/\.(md|txt)$/i,"").slice(0,110);
        $("hub-error").textContent="";
      }catch{$("hub-error").textContent=L("请使用 4 万字以内的文本","Use text under 40,000 characters");}
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const values={};
      for(const [k,v] of new FormData(form))if(typeof v==="string")values[k]=v.trim();
      const known=projects().find(p=>p.toLowerCase()===values.project.toLowerCase());
      if(known&&!item.projectId)values.project=known;
      const entry={...values,id:editing?item.id:"local-"+crypto.randomUUID()};
      if(item.projectId&&entry.project===item.project){entry.projectId=item.projectId;entry.serviceId=item.serviceId}
      if(!doc&&item.sample){
        if(values.project!==item.project){$("hub-error").textContent=L("采样项目不匹配","Sample project mismatch");return}
        entry.sample=item.sample;
        if(!item.sample.unlinked){
          const ref=WatchSignals.sampleRef(entry);
          if(!ref){$("hub-error").textContent=L("采样已变化，请重新核对","Sample changed. Check the original readings.");return;}
          entry.sample=ref.sample;
        }
      }
      const parent=cases().find(c=>c.id===item.parent);
      if(doc&&parent?.project===entry.project)entry.parent=item.parent;
      const name=doc?"docs":"cases";
      if(!valid(entry,doc)||entry.project==="*"||(!doc&&!entry.type)){
        $("hub-error").textContent=L("请填写有效的项目、标题和正文","Check project, title and content");return;
      }
      if(editing){
        const latest=db[name].find(x=>x.id===item.id);
        const display=latest&&!doc?{...latest,source:"local",icon:"note"}:latest;
        if(original!==JSON.stringify(display)){
          $("hub-error").textContent=L("其他标签页已修改本条，请保留草稿并重新打开。","Changed in another tab. Copy your draft and reopen.");
          return;
        }
      }
      const next=editing?db[name].map(x=>x.id===entry.id?entry:x):[entry,...db[name]];
      const updated={...db,[name]:next};
      if(!doc&&editing&&item.project!==entry.project){
        updated.docs=db.docs.map(d=>d.parent===entry.id?{...d,parent:undefined}:d);
      }
      if(!save(updated)){$("hub-error").textContent=L("浏览器存储不可写","Cannot write browser storage");return;}
      if(sourcePrompt)promptDrafts.delete(sourcePrompt);
      dialog.close();
      const view=doc?"library":"cases";
      filters[view]={};
      if(tab===view&&id===entry.id)render();
      else location.hash=visible(entry)?WatchSignals.scopedHref(view+"/"+entry.id):"#/"+view+"/"+entry.id;
    };
  }
  function reuse(c,kind){
    const output=results.get(c.id);
    const evidence=(output?.evidence||[]).map(e=>e.id+" · "+e.content).join("\n");
    const tools=(c.required||[]).join(", ");
    const body=kind==="test"?[
      L("输入","Input"),c.body,L("必需工具","Required tools"),tools||L("根据现场补充","Specify tools"),
      L("验收条件","Acceptance"),c.review||c.limit||L("逐项核实记录中的证据，列出仍需验证的问题。","Verify each recorded observation and list open questions.")
    ]:[c.body,evidence,c.review||c.limit||"",L("复核后的处理建议","Reviewed guidance")];
    edit(true,{projectId:c.projectId,serviceId:c.serviceId,title:c.title,body:body.filter(Boolean).join("\n\n"),project:c.project,parent:c.id,kind});
  }
  function exportedCase(item){
    const data={version:1,title:item.title,project:item.project,type:item.type,body:item.body,review:item.review||"",source:sourceLabel(item)};
    const observation=WatchSignals.sampleRef(item);
    return observation?{...data,version:2,observation}:data;
  }
  function download(item){
    const doc=tab==="library";
    const file=new Blob([doc?item.body:JSON.stringify(exportedCase(item),null,2)],{type:doc?"text/plain":"application/json"});
    const anchor=document.createElement("a");
    anchor.href=URL.createObjectURL(file);
    anchor.download=`watchops-${item.id}.${doc?"md":"json"}`;
    anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),5000);
  }
  function importCase(){
    const input=document.createElement("input");
    const origin=location.hash,note=$("hub-import-note");
    if(!note)return;
    note.hidden=true;note.textContent="";
    const active=()=>note.isConnected&&location.hash===origin&&tab==="cases"&&!id;
    const reject=message=>{
      if(!active())return;
      note.hidden=false;note.textContent=message;
    };
    input.type="file";input.accept=".json";
    input.onchange=async()=>{
      try{
        const f=input.files[0];if(!f||f.size>400000)throw Error();
        const item=JSON.parse(await f.text());
        if(!active())return;
        if(!item||![1,2,undefined].includes(item.version)||!valid({...item,status:"draft",id:"local-import"})||
            item.project==="*"||!item.type.trim()||typeof (item.review??"")!=="string"||(item.review||"").length>10000)throw Error();
        const {title,project,type,body,review}=item;
        const draft={title,project,type,body,review,status:"draft"};
        if(item.version===2){
          const {projectId,serviceId,sample}=item.observation||{};
          const ref=sample?.snapshot&&WatchSignals.sampleRef({project,projectId,serviceId,sample});
          if(!ref)return reject(L("采样与本机记录不一致，请核对服务、窗口和原始读数","Sample mismatch. Check service, window and readings."));
          Object.assign(draft,ref);
        }else if(item.observation!==undefined)throw Error();
        else if(["模拟 · 本机","Simulation · Local"].includes(item.source)){
          // v1 contained only text. Do not infer a service, time or live query from prose.
          draft.sample={unlinked:true};
        }
        if(!visible(draft))return reject(L("文件不属于当前范围，请切回全部项目","File outside the current scope. Import from All projects."));
        edit(false,draft);
      }catch{reject(L("请导入由案例库导出的 JSON 文件","Use a JSON file from the case library"));}
    };
    input.click();
  }
  function recommend(text){
    const query=text.toLowerCase();
    const project=projects().filter(p=>query.includes(p.toLowerCase())).sort((a,b)=>query.indexOf(a.toLowerCase())-query.indexOf(b.toLowerCase()))[0];
    const terms=query.match(/[a-z0-9]+|[一-龥]{2}/g)||[];
    const rank=d=>terms.filter(t=>(d.title+" "+d.body).toLowerCase().includes(t)).length;
    const matches=project?related(project).filter(d=>d.kind!=="test").sort((a,b)=>(a.project==="*")-(b.project==="*")||rank(b)-rank(a)):[];
    const prior=cases().filter(visible).filter(c=>c.project===project&&c.status==="confirmed"&&rank(c)>0);
    $("project-guides").innerHTML=project?box(esc(project)+L(" · 参考资料，不作为现场证据"," · Reference only"),matches.slice(0,4).map(guideRow).join("")+prior.slice(0,2).map(row).join("")):"";
  }
  function chat(text,project,minutes,send,service=null){
    if(!text.trim())return;
    if($("send-chat").disabled||$("send-stream").disabled){renderToast(L("请等待上一次诊断完成","Wait for the previous diagnosis"));return;}
    const prompt=project?`${project} · ${text}`:text;
    $("message").value=prompt;
    state.chatTimeContext=null;
    state.windowMinutes=minutes;
    $("chat-window-note").textContent=L("最近 ","Last ")+minutes+L(" 分钟"," minutes");
    recommend(prompt);
    location.hash=WatchSignals.bindAgent(service,"wo-"+crypto.randomUUID());
    if(!service)activateTab("chat");
    if(send)$("send-chat").click();else { $("tab-chat").classList.remove("submitted");$("message").focus(); }
  }
  function show(next,slug){
    if(tab!==next && ["cases","library","overview"].includes(tab))$("tab-"+tab).replaceChildren();
    if($("hub-editor").open)$("hub-editor").close();
    tab=next;id=slug||"";
    const scope=promptKey();if(scope!==priorScope){filters.cases={};filters.library={};priorScope=scope}
    if(!ready)return;
    if(tab==="chat")recommend($("message").value);
    if(tab==="cases"&&current()){
      save({...db,recent:[{id,at:Date.now()},...db.recent.filter(r=>r.id!==id)].slice(0,8)});
    }
    render();
  }
  document.addEventListener("DOMContentLoaded",()=>{
    restore();
    window.addEventListener("storage",e=>{
      if(e.key!==key&&e.key!==null)return;
      restore();
      if(!$("hub-editor").open&&tab!=="overview")render();
    });
    load();
    fetch("/api/v1/operations/investigations",{signal:AbortSignal.timeout(2500)}).then(r=>r.ok?r.json():[]).then(rows=>{
      if(Array.isArray(rows)&&rows.length){
        records=rows;
        if(tab==="investigations"&&!id)WatchSignals.paint();
        if(tab==="overview" && ready && !$("hub-prompt")?.elements.question.value) render();
      }
    }).catch(()=>{});
    window.addEventListener("watchops:languagechange",()=>{
      if(tab==="chat")recommend($("message").value);
      filters.cases.type="";
      render();
    });
    document.addEventListener("input",e=>{
      if(e.target.id==="scope-query"){
        lookupDrafts.set(promptKey(),e.target.value);
        $("scope-matches").innerHTML=localResults(e.target.value);
      }
      if(e.target.id==="message")recommend(e.target.value);
      const filter=e.target.closest("#hub-filter");
      if(filter){
        filters[tab]=Object.fromEntries(new FormData(filter));
        window.WatchUI.hydrate();
      }
    });
    document.addEventListener("submit",e=>{
      if(e.target.id==="hub-filter")e.preventDefault();
    });
    document.addEventListener("click",e=>{
      const ask=e.target.closest("[data-ask]");
      if(ask){
        const form=$("hub-prompt"),{project,question,minutes}=form.elements;
        const d=WatchSignals.scopeNow();
        const s=d.rows.find(x=>x.id===ask.dataset.target);
        const sample=s&&WatchSignals.sampleOption(d,s);
        if(!sample)return;
        const preset=ask.dataset.ask==="sample"?sample.question:ask.textContent;
        project.value=s.id;
        selectService(form);
        const old=promptDrafts.get(draftKey(form));
        if(!question.value.trim()||old?.generated)question.value=preset;
        minutes.value="sample";
        promptDrafts.set(draftKey(form),{question:question.value,minutes:minutes.value,generated:question.value===preset,series:ask.dataset.ask==="sample"});
        selectService(form,true);
        question.focus();
      }
      const b=e.target.closest("[data-hub]");
      if(!b)return;
      const c=current();
      switch(b.dataset.hub){
        case "new-case":edit(false);break;
        case "new-doc":edit(true);break;
        case "edit-doc":edit(true,c,true);break;
        case "edit-case":edit(false,c,true);break;
        case "cancel":$("hub-editor").close();break;
        case "archive":
          if(c.status!=="confirmed"&&c.status!=="archived"){
            renderToast(L("请先在编辑复盘中确认已复核","Mark as reviewed before archiving"));break;
          }
          if(save({...db,cases:db.cases.map(x=>x.id===id?{...x,status:x.status==="archived"?"review":"archived"}:x)}))render();
          break;
        case "lesson":case "test":reuse(c,b.dataset.hub);break;
        case "export":download(c);break;
        case "import":importCase();break;
        case "clear":filters[tab]={};render();break;
        case "run":run(tab==="library"?cases().find(item=>item.id===c.parent):c);break;
        case "ask-case":{
          const d=WatchSignals.scopeNow();
          const service=d.rows.find(s=>c.serviceId?s.id===c.serviceId&&s.project===c.projectId:s.catalogKey&&s.catalogKey===c.project);
          if(!service&&(d.project||c.projectId)){renderToast(L("请先选择案例对应的服务","Choose the service for this case"));break}
          chat(c.body,c.project,20,false,service);break;
        }
        case "reload":load();break;
      }
    });
  });
  function submitForm(form){
      if(!form.isConnected || form.dataset.scopeKey!==promptKey())return;
      const q=Object.fromEntries(new FormData(form));
      const d=WatchSignals.scopeNow(),s=d.rows.find(s=>s.id===q.project);
      if(d.project&&!d.rows.length){location.hash="#/overview/projects?project="+d.project.id;return}
      if(!s&&(d.project||q.project)){form.elements.project.focus();return renderToast(L("请先选择服务","Choose a service"))}
      if(s&&!s.demoTelemetry){
        const project=WatchSignals.scopeNow().project||WatchSignals.projectFor(s);
        edit(false,{projectId:s.project,serviceId:s.id,project:project.name,title:s.name+L(" · 手动排查"," · Manual review"),type:L("手动排查","Manual review"),body:q.question.trim()},false,draftKey(form));
        return;
      }
      if(q.minutes==="sample"){
        if(!s||!WatchSignals.inspectSample(s.id,q.question))renderToast(L("当前窗口不可用，请重新选择。","Select the sample window again."),"error");
        return;
      }
      if(q.question.trim()&&!$("send-chat").disabled&&!$("send-stream").disabled)promptDrafts.delete(draftKey(form));
      chat(q.question,s?.catalogKey||"",Number(q.minutes),true,s);
  }
  return {studioCase:item=>edit(false,item),studioItems:()=>[...cases().map(i=>({...i,kind:"cases"})),...documents().map(i=>({...i,kind:"library"}))],deskData,show,recommend,references,inProject,restorePrompt,submitForm,
    reviewSample:item=>{if(WatchSignals.sampleHref(item))edit(false,item)},
    fromRecord:r=>edit(false,{project:r.request.system_id,title:r.request.symptom.slice(0,110),type:L("调查记录","Investigation"),body:r.request.symptom,review:[r.conclusion,r.notes].join("\n"),status:"review"}),
    fromChat:(r,message)=>edit(false,{
      project:WatchSignals.agentService()?WatchSignals.projectFor(WatchSignals.agentService()).name:projects().find(p=>message.toLowerCase().startsWith(p.toLowerCase()))||"",
      projectId:WatchSignals.agentService()?.project,serviceId:WatchSignals.agentService()?.id,
      title:message.slice(0,110),body:message,type:L("对话诊断","Chat"),status:"review",
      review:evidenceReviewNote(r)
    })
  };

})();
