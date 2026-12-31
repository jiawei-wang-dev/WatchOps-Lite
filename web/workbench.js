"use strict";

// The two case views share the existing shell, language preference and hash router.
(() => {
  const $ = id => document.getElementById(id);
  const L = (zh, en) => currentLanguage() === "zh" ? zh : en;
  const paths = {
    overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    replay: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M6 10h2l2-3 2 6 2-3",
    live: "M2 12h5l3-9 5 18 3-9h4",
    monitoring: "M3 20h18M5 16v-5M12 16V4M19 16V8",
    investigations: "M3 5h7l2 3h9v12H3zM8 13h8M8 16h5",
    experiments: "M4 3h16v18H4zM8 8h8M8 12h8M8 16h4",
    stream: "M4 4v16M10 7h11M10 12h7M10 17h9",
    evidence: "M4 3h11l5 5v13H4zM14 3v6h6M8 14l3 3 5-5",
    knowledge: "M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14",
    eval: "M4 5h16v16H4zM9 3h6v4H9zM8 14l3 3 5-6",
    chat: "M3 4h18v13H9l-5 4v-4H3zM8 9h8M8 12h5",
    back: "M21 12H3m7-7-7 7 7 7", arrow: "M3 12h18m-7-7 7 7-7 7",
    reset: "M3 10a9 9 0 1 1 2 8M3 4v6h6", clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2",
    box:"M3 4h18v4H3zM5 8v12h14V8m-9 4h4", flag:"M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0",
    check:"M4 12l5 5L20 6",go:"M9 5l7 7-7 7", layers:"M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
    kafka:"M12 5v4m0 6v4m3-8 4-3m-4 5 4 3M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M14 3a2 2 0 1 1-4 0 2 2 0 1 1 4 0M14 21a2 2 0 1 1-4 0 2 2 0 1 1 4 0M22 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M22 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    client:"M2 4h20v14H2zM12 18v3m-5 0h10M6 11h3l2-4 2 8 2-4h3",
    calendar:"M3 5h18v16H3zM3 10h18M8 3v4m8-4v4",
    pause:"M8 5v14M16 5v14",play:"M6 4v16l14-8z"
  };
  const icon = name => `<svg class="wi" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
  const num = n => String(n).padStart(2,"0");
  const roles = ["early1","early2","before","after"];
  const titles = () => [L("初测一","Trial 1"),L("初测二","Trial 2"),L("修复前","Before fix"),L("修复后","After fix")];
  const name = i => titles()[i];
  const stamp = d => d.at.slice(11,19);
  const amount = value => Number.isFinite(value) ? value : L("无样本","No sample");
  const unavailable = state => ({
    missing:L("未找到报告","Report missing"),changed:L("报告已变更","Report changed"),
    invalid:L("未通过校验","Invalid report")
  })[state];
  let startWhenReady=false;
  let runs, view, offline=false, loading=false, target, index=2, selected=0, timer=null, phase=-1, focusNode=-1;
  const root = () => $("tab-"+view);
  const details = () => runs?.[index]?.data;
  const fmt = ms => (ms/1000).toFixed(3)+" s";

  // This case deliberately does not infer new results from an arbitrary latest report.
  function validate(list) {
    if (!Array.isArray(list) || list.length!==4) return false;
    const times=["09:31:58.793","09:33:33.014","09:52:04.471","09:56:08.381"];
    return list.every((r,i)=>{
      if (!r || r.role!==roles[i]) return false;
      if (r.state!=="ok") return ["missing","changed","invalid"].includes(r.state) && !r.data;
      const d=r.data;
      if (!d || d.at!=="2026-11-16T"+times[i]+"Z" || d.stored!==12 || d.unique!==12 ||
          d.paused!==0 || d.missing!==0 || d.extra!==Number(i!==3) || d.seconds!==(i===1?8.13:8.89) ||
          ![d.route,d.store,d.worker].every(n=>n===null || Number.isFinite(n))) return false;
      if(i<2) return d.messages===null;
      return Array.isArray(d.messages) && d.messages.length===12 && d.messages.every((m,j)=>{
        const dup=i===2 && j===0;
        return m && m.adds===1+Number(dup) && Array.isArray(m.frames) && m.frames.length===m.adds &&
          m.frames.every(v=>Number.isInteger(v)&&v>=0&&v<d.seconds*1000) &&
          (!dup || (m.sameEvent===true && m.addGap===5768 && m.frames[0]===0 && m.frames[1]===5763));
      });
    });
  }
  async function read(path) {
    const response=await fetch(path,{cache:"no-store", signal:AbortSignal.timeout(4500)});
    if(!response.ok) throw Error();
    const list=await response.json();
    if(!validate(list)) throw Error();
    return list;
  }

  // Links only select historical evidence. A diagnosis is always user initiated.
  let pendingLink=null,invalidLink=false;
  function prepareLink(tab){
    const [path,query]=location.hash.split(/\?(.*)/s);
    pendingLink=null;
    invalidLink=false;
    if(!['replay','relayim'].includes(tab))return;
    if(path!=='#/'+tab){invalidLink=true;return}
    if(!query)return;
    const q=new URLSearchParams(query);
    const batch=roles.indexOf(q.get('batch'));
    const message=q.get('message');
    const source=q.get('source');
    const allowed=['batch','message','source'];
    invalidLink=Array.from(q.keys()).some(k=>!allowed.includes(k)||q.getAll(k).length!==1)||
      batch<0||!['archive','snapshot'].includes(source)||
      (batch<2?message!==null:!/^(?:0[1-9]|1[0-2])$/.test(message));
    if(invalidLink)return;
    pendingLink={batch,message:message?Number(message)-1:0,source};
  }
  function syncEvidence(){
    if(!view||loading||invalidLink||pendingLink||!details()||location.hash.split('?')[0]!=='#/'+view)return;
    const params=new URLSearchParams({source:offline?'snapshot':'archive',batch:roles[index]});
    if(details().messages?.length)params.set('message',num(selected+1));
    window.history.replaceState(window.history.state,'','#/'+view+'?'+params);
  }
  function restoreLink(){
    if(loading||!pendingLink||!runs)return;
    const {batch,message,source}=pendingLink;
    pendingLink=null;
    const d=runs[batch]?.data;
    if(!d||source!==(offline?'snapshot':'archive')||(batch>=2&&!d.messages?.[message])){
      invalidLink=true;return;
    }
    if(index!==batch||selected!==message)clearAnalysis();
    choose(batch);selected=message;
  }
  function linkWarning(){
    return `<section class="w-box w-empty" role="alert"><h2>${L('无法定位这条历史证据','Cannot open this historical record')}</h2><p>${L('链接参数、归档来源或消息序号与可用记录不匹配。未切换到其他批次。','Invalid link or unavailable source. No other run was substituted.')}</p><a class="w-link" href="#/cases">${L('返回案例库','Browse cases')}</a>　<a class="w-link" href="#/relayim">${L('重新选择归档','Choose an archive')}</a></section>`;
  }


  async function load() {
    if(loading||pending) return;
    clearAnalysis();
    stop();
    loading=true;
    render();
    let result;
    offline=false;
    try {
      if(pendingLink?.source==='snapshot'){
        offline=true;result=await read('/web/replay.json');
      }else result=await read("/api/v1/operations/replay");
      if(result.every(r=>r.state==="missing")) throw Error();
    } catch {
      offline=true;
      try {result=await read("/web/replay.json");} catch {result=null;}
    }
    runs=result;
    loading=false;
    if(startWhenReady){
      startWhenReady=false;
      if(view==="relayim" && runs)return analyze();
    }
    if(runs && !details()) index=[2,3,1,0].find(i=>runs[i].data)??2;
    render();
  }

  function refreshTarget() {
    $("source-status").innerHTML=icon("live")+L("实时监控","Live metrics")+" · "+
      (target===true?L("已配置","Configured"):target===false?L("未配置","Not configured"):L("状态未知","Unknown"));
  }
  function stop() {
    clearInterval(timer);
    timer=null;
    phase=-1;
  }
  function choose(i) {
    stop();
    index=i;
    selected=0;
    focusNode=-1;
  }
  const control = (act,label,cls="",attrs="")=>`<button type="button" class="${cls}" data-wb="${act}" ${attrs}>${label}</button>`;
  function switcher(){
    return '<div class="w-switch" role="group" aria-label="'+L("选择追踪批次","Select traced run")+'">'+
      [2,3].map(i=>control("run"+i,name(i),"",`aria-pressed="${index===i}" ${runs[i].data?"":"disabled"}`)).join("")+"</div>";
  }

  let report=null, step=0, pending=false, failure=false, generation=0;
  const safe=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const labelFor=code=>({
    route_backlog:L("积压集中在路由侧","Backlog on the routing side"),
    insufficient_signals:L("指标不足，无法定位积压","Insufficient routing signals"),
    duplicate_enqueue:L("同一事件重复入队","The same event was enqueued twice"),
    single_delivery:L("每条消息只入队和送达一次","One enqueue and delivery per message"),
    documented_replay:L("实验文档支持消费重放假设","Experiment notes support consumer replay"),
    note_unavailable:L("实验文档缺失或已变更","Reviewed notes unavailable"),
    inconclusive:L("记录不足，无法下结论","Inconclusive evidence")
  })[code];
  function acceptReport(r){
    if(!r||r.mode!=="deterministic"||!["archive","snapshot"].includes(r.source)||
      !validate(r.runs)||!r.runs[2].data||!Number.isFinite(r.elapsedUs)||!Number.isFinite(Date.parse(r.started)))return false;
    const tools=["query_metrics","query_logs","search_knowledge","query_logs"];
    if(!Array.isArray(r.steps)||r.steps.length!==(r.runs[3].data?4:3)||!r.evidence)return false;
    if(!r.steps.every((s,i)=>s.tool===tools[i]&&typeof labelFor(s.assessment)==="string"&&
      Array.isArray(s.evidence)&&s.evidence.length&&s.evidence.every(k=>typeof r.evidence[k]==="string")))return false;
    return r.verification==="unavailable"||r.verification==="inconclusive"||
      (r.verification==="passed"&&r.steps[1].assessment==="duplicate_enqueue"&&r.steps[3]?.assessment==="single_delivery");
  }
  function clearAnalysis(){
    generation++; report=null; failure=false; pending=false; step=0;
  }
  function showStep(n){
    if(!report?.steps[n])return;
    step=n;
    choose(n===3?3:2);
    render();
    root().querySelector(".case-explanation")?.focus({preventScroll:true});
    root().querySelector(".case-result")?.scrollIntoView({block:"nearest",behavior:"instant"});
  }
  async function analyze(bundled=false){
    if(pending)return;
    clearAnalysis();
    const request=generation;
    pending=true;
    stop();
    render();
    try{
      const res=await fetch("/api/v1/operations/replay/analyze"+(bundled?"?source=snapshot":""),{
        method:"POST",cache:"no-store",signal:AbortSignal.timeout(5500)
      });
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!acceptReport(data))throw Error();
      if(request!==generation)return;
      report=data;
      runs=data.runs;
      offline=data.source==="snapshot";
      choose(2);
    }catch{
      if(request===generation)failure=true;
    }finally{
      if(request===generation){
        pending=false;
        render();
        if(view==="relayim")root().querySelector(failure?".case-failure":".case-explanation")?.focus({preventScroll:true});
      }
    }
  }
  function stepCopy(){
    const a=report.runs[2].data,b=report.runs[3].data;
    const s=report.steps[step];
    const verified=step===3&&report.verification==="passed";
    const rows=(items)=>`<div class="case-values">${items.map(([key,value])=>`<div><small>${key}</small><b>${value}</b></div>`).join("")}</div>`;
    const ordinal=a.messages.findIndex(m=>m.sameEvent&&m.adds>1);
    const msg=a.messages[ordinal];
    let text="",values="";
    if(step===0){
      values=rows([["Route lag",amount(a.route)],["Store lag",amount(a.store)],["Worker up",amount(a.worker)]]);
      text=s.assessment==="route_backlog"?L("暂停期间存储未积压，路由 Worker 抓取失败。仅凭抓取结果无法判断进程是否退出。","Storage kept up while the routing worker scrape failed. A failed scrape cannot prove a crash."):L("缺失的采样不能按零处理。","Missing samples are unknown, not zero.");
    }
    if(step===1&&msg&&s.assessment==="duplicate_enqueue"){
      values=rows([[L("批内序号","Message"),num(ordinal+1)],["Redis XADD",msg.adds+" ×"],["WebSocket",msg.frames.length+" ×"]]);
      text=L(`同一条 Redis 流的两次写入相隔 ${fmt(msg.addGap)}，客户端两帧相隔 ${fmt(msg.frames[1]-msg.frames[0])}，事件标识相同。重复在入队时已出现。`,`The same stream received two writes ${fmt(msg.addGap)} apart. Two frames ${fmt(msg.frames[1]-msg.frames[0])} apart share the event ID. Duplication was already present at enqueue.`);
    }
    if(step===2)text=s.assessment==="documented_replay"
      ?L("文档记载 01 号消息在 Kafka 只有一条记录，暂停期间有心跳过期和重新入组。结合两次 XADD，消费重放是合理解释。本次未查询 Kafka。","The notes record one Kafka record for MSG 01, heartbeat expiry and rejoin. Alongside two XADDs this supports replay. Kafka was not queried.")
      :L("未采用 Kafka 记录数或心跳信息。仅核对归档内的命令和帧。","Kafka and heartbeat details were excluded. Only commands and frames are available.");
    if(step===3){
      values=rows([[L("唯一送达","Unique"),`${a.unique} → ${b.unique}`],[L("批内收帧","Frames"),`${a.unique+a.extra} → ${b.unique+b.extra}`],[L("额外投递","Extra"),`${a.extra} → ${b.extra}`]]);
      text=L(`两批均暂停路由 35 秒。修复后观测 ${b.seconds} 秒，遗漏 ${b.missing} 条。验证仅限该批次与窗口。`,`Both runs paused routing for 35 s. ${b.missing} missing in the ${b.seconds} s post-fix observation. This only covers the recorded batch and window.`);
      if(report.steps[2].assessment==="documented_replay")text+=L(" Redis Lua 的幂等凭据保留 7 天，过期、连接或事件变更后仍可再次入队。"," Redis Lua receipts last 7 days. Expiry, new connections or changed events can allow re-entry.");
    }
    const title=step===3?(verified?L("修复后批次通过无重复检查","Post-fix batch passed the duplicate check"):L("无法验证修复","Cannot verify fix")):labelFor(s.assessment);
    const next=[L("查看重复证据","Inspect duplicate"),L("核对实验文档","Check notes"),L("验证修复","Verify fix")];
    const refs=step===3?[...report.steps[1].evidence,...s.evidence]:s.evidence;
    return `<div class="case-explanation" tabindex="-1">
      <h3>${title}</h3>${values}<p>${text}</p>
      <details class="case-refs"><summary>${L("工具返回证据","Tool evidence")} · ${refs.length}</summary>${refs.map(id=>`<code><b>${safe(id)}</b> ${safe(report.evidence[id])}</code>`).join("")}</details>
      <div class="case-choices">
        ${step<3&&report.steps[step+1]?control("agentStep"+(step+1),next[step]+icon("arrow"),"w-primary"):""}
        ${step===1&&report.steps[3]?control("agentStep3",L("验证修复","Verify fix"),"w-link"):""}
        ${step===3||step===1?control("inspect",L("逐条核查","All messages"),"w-link"):""}
        ${!report.steps[3]?control("snapshot",L("缺少修复后报告，改用内置双批快照","Missing post-fix run. Use bundled pair"),"w-link"):""}
      </div></div>`;
  }
  function casePanel(){
    const d=runs?.[2].data;
    const prompt=d?L(`${d.unique} 条消息，为什么收到了 ${d.unique+d.extra} 帧？`,`Why did ${d.unique} messages produce ${d.unique+d.extra} frames?`):L("修复前追踪报告不可用","Pre-fix trace unavailable");
    const captions=[L("检查暂停期指标","Pause metrics"),L("核对入队与收帧","Commands & frames"),L("查验实验文档","Experiment notes"),L("验证修复","Verify fix")];
    const runLabel=pending?L("正在核验…","Checking…"):failure?L("重试排查","Retry"):report?L("重新执行","Run again"):d?L("开始排查","Start investigation"):L("用内置快照排查","Run bundled case");
    const run=control(!d||offline?"snapshot":"analyze",icon(report||failure?"reset":"play")+runLabel,report?"w-reset":"w-primary",pending?"disabled":"");
    return `<section class="case-agent" aria-busy="${pending}">
      <div class="case-lead"><div>
        <div class="case-kicker">${icon("replay")} RelayIM · ${L("历史实验","Archive")} · 2026.11.16 ${offline?L("· 内置快照","· Bundled"):""}</div>
        <h1>${prompt}</h1>
        <p>${L("本地 Go Agent · 确定性排查 · 无 LLM","Local Go Agent · Deterministic · No LLM")}${report?` · ${report.steps.length} ${L("次工具调用","tool calls")} · ${(report.elapsedUs/1000).toFixed(2)} ms`:""}</p>
      </div>${run}</div>
      ${failure?`<div role="alert" tabindex="-1" class="case-failure">${L("排查未完成，未生成结论。可重试或直接查看下方历史证据。","Run incomplete. No conclusion was issued. Retry or inspect historical evidence below.")} ${control("snapshot",L("使用内置快照","Use snapshot"),"w-link")}</div>`:""}
      ${!report?"":`<div class="case-result"><div class="case-steps" role="group" aria-label="${L("执行记录","Execution record")}">
        ${report.steps.map((s,i)=>control("agentStep"+i,`<span>${num(i+1)}</span><div>${captions[i]}<small>${s.tool}</small></div>${icon("go")}`,"",`aria-pressed="${step===i}"`)).join("")}
        <small>${new Date(report.started).toISOString().slice(11,23)} UTC · ${L("执行时间","Run time")}</small>
      </div>${stepCopy()}</div>`}
    </section>`;
  }


  function top(){
    const home=view==="relayim";
    return `<div class="w-heading"><div>
      <div class="w-overline">${icon("clock")}${L("历史回放","ARCHIVE")}<span> / </span>RelayIM <span> / </span>2026.11.16 <span> / </span> UTC</div>
      ${home?'<h2>'+L("批次明细","Batch details")+' · '+name(index)+'</h2>':'<h1>'+L("投递故障调查","Delivery investigation")+'</h1>'}
      </div><div class="w-actions">${switcher()}${control("restart",icon("reset")+L("重置","Reset"),"w-reset")}</div></div>
      ${!home?`<div class="case-return">${report?control("return",icon("back")+L("返回 Agent 排查结果","Back to Agent results"),"w-link"):'<button type="button" data-case-start>'+icon("play")+L("用本地 Agent 排查此案例","Investigate with local Agent")+'</button>'}</div>`:""}
      ${offline?`<div class="w-banner">${L("当前使用内置脱敏快照，未读取实时指标。","Showing a bundled redacted snapshot without live metrics.")} ${control("retry",L("重试","Retry"))}</div>`:""}
      ${runs.some(r=>!r.data)?`<div class="w-banner">${L("归档不完整。缺失或有变更的批次不参与比较。","Partial archive. Missing or changed runs are excluded.")} ${control("retry",L("重新读取","Retry"))}</div>`:""}`;
  }

  function stats(d){
    const labels=[L("MySQL 入库","MySQL writes"),L("暂停期送达","During pause"),L("恢复后唯一送达","Unique delivered"),L("批内收帧","Batch frames")];
    const captions=[L("接收 12 条","12 accepted"),L("路由暂停 35 秒","35 s route pause"),L("遗漏 0 条","0 missing"),d.messages?(d.extra?L("额外 1 帧","1 extra"):L("无重复","No duplicates")):L("仅保留汇总","Summary only")];
    return '<div class="w-stats">'+[d.stored,d.paused,d.unique,d.messages?d.unique+d.extra:null].map((n,j)=>
      `<div class="${j===3&&d.extra?"w-hot":""}"><span>${labels[j]}</span><div><b>${n??"—"}</b><small>${captions[j]}</small></div>
      </div>`).join("")+'</div>';
  }

  // One column per archived message. A hatched segment is a second client frame.
  function distribution(messages){
    const column=(m,i)=>{
      const count=m.frames.length;
      const title=L("消息 ","Message ")+num(i+1)+" · "+m.frames.map(t=>"+"+fmt(t)).join(" / ");
      return control("bar"+i,
        '<span class="trace-stack">'+(count>1?'<i></i>':'')+'<i></i></span>'+num(i+1),
        "trace-column",`title="${title}" aria-label="${title}" aria-pressed="${selected===i}"`);
    };
    return `<div class="trace-plot">
      <div class="trace-key"><span>${L("首次接收","First frame")}</span><span>${L("重复接收","Duplicate")}</span></div>
      <div class="trace-columns">${messages.map(column).join("")}</div></div>`;
  }

  const noteMissing=()=>report?.steps[2].assessment==="note_unavailable";
  const kafkaCount=dup=>!dup?L("未单列","Not recorded"):noteMissing()?L("文档不可用","Note unavailable"):L("文档 · 1 条","Notes · 1");
  function mapPanel(m){
    const dup=m.adds===2;
    const nodes=["Kafka","Redis Stream","WebSocket"];
    const values=[kafkaCount(dup),m.adds+" × XADD",m.frames.length+L(" 帧",m.frames.length===1?" frame":" frames")];
    const notes=[
      dup&&noteMissing()?L("未核验文档，无法确认 Kafka 数量。","Kafka count unavailable."):dup?L("实验文档确认此消息只有 1 条 Kafka 记录。重新入组支持重放假设，无法单凭监控证明。","The experiment notes confirm one Kafka record. Rejoining supports the replay hypothesis. Metrics alone cannot prove it."):L("实验文档没有单列这条消息的 Kafka 记录数。","Kafka count was not recorded for this message."),
      dup?L("同一条流出现两次 XADD，间隔约 ","Two XADDs in one stream, about ")+fmt(m.addGap)+L("。"," apart."):L("归档只有一次入队。","One archived enqueue."),
      dup?L("两帧的事件标识相同，收帧间隔 ","Both frames share an event ID. Gap ")+fmt(m.frames[1]-m.frames[0])+L("。","."):L("客户端仅收到一帧。","One client frame.")
    ];
    return `<section class="w-box w-topology"><div class="w-bar"><h2>${icon("layers")}${L("每条消息的收帧数","Frames by message")}</h2>
      <span class="w-code">MSG · ${num(selected+1)}</span></div>
      <div class="w-figure">${distribution(details().messages)}<div class="w-nodes">${nodes.map((n,i)=>control("node"+i,`<b>${n}</b><span>${values[i]}</span>`,dup&&i?"w-hot":"",`data-chip="${i}" aria-pressed="${focusNode===i}"`)).join("")}</div></div>
      <div class="w-foot" aria-live="polite">${icon("replay")}<span>${focusNode>=0?notes[focusNode]:L("选取柱形查看消息，点下方节点核对记录。","Select a column, then a node to inspect its record.")}</span></div></section>`;
  }
  function finding(d,m){
    const dup=m.frames.length===2;
    return `<section class="w-box w-finding ${dup?"w-alert":""}"><div class="w-bar"><h2>${icon("flag")}${L("调查摘要","Investigation")}</h2><small class="w-pill">${dup?L("重复投递","Duplicate"):L("单次投递","Single")}</small></div>
      <div class="w-copy" aria-live="polite"><div class="trace-id">MSG / ${num(selected+1)}</div><h3>${dup?L("同一条消息，入队两次","One message, two enqueues"):L("本条入队一次","Enqueued once")}</h3>
      <p>${dup?L("恢复后 12 条消息收到 13 帧。01 号消息在 Redis 重复写入，客户端两次收到同一事件。","12 messages produced 13 frames. Message 01 was written twice in Redis and delivered twice with the same event ID."):L("这条消息对应一次 Redis XADD 和一帧客户端记录。","One Redis XADD and one client frame were recorded for this message.")}</p></div>
      <div class="w-facts">${pair(L("批次开始","Run start"),stamp(d)+" UTC")}${pair(L("恢复观测","Observation"),d.seconds+" s")}</div>
      ${control("inspect",L("查看逐条证据","Inspect evidence")+icon("arrow"),"w-primary")}</section>`;
  }
  const pair=(label,value)=>`<div class="w-pair"><span>${label}</span><b>${value}</b></div>`;
  function history(){
    return `<section class="w-box w-history"><div class="w-bar"><h2>${icon("box")}${L("实验归档","Archive")}</h2>${control("retry",icon("reset")+L("重新读取","Reload"),"w-link")}</div>
      <div class="w-table"><div class="w-tr w-th"><span>${L("批次","Run")}</span><span>UTC</span><span>${L("唯一送达","Delivered")}</span><span>${L("额外投递","Extra")}</span><span>${L("逐条证据","Evidence")}</span></div>
      ${[3,2,1,0].map(i=>{
        const d=runs[i].data;
        return control("run"+i,`<strong>${name(i)}</strong><span>${d?stamp(d):"—"}</span><span>${d?d.unique:"—"}</span><span class="${d?.extra?"w-hot":""}">${d?d.extra:"—"}</span><span>${!d?unavailable(runs[i].state):d.messages?L("可核对","Available"):L("缺失","Missing")}</span>${icon("go")}`,"w-tr",`aria-pressed="${index===i}" ${d?"":"disabled"}`);
      }).join("")}</div></section>`;
  }
  function snapshot(d){
    return `<section class="w-box w-snapshot"><div class="w-bar"><h2>${icon("live")}${L("暂停期快照","Pause snapshot")}</h2><span class="w-code">${name(index)}</span></div>
      <div class="w-facts">${pair(L("路由积压","Route lag"),amount(d.route))}${pair(L("存储积压","Store lag"),amount(d.store))}${pair(L("Worker 抓取","Worker up"),amount(d.worker))}</div>
      <p>${d.store<0?L("负值为早期采样原值，不能解释为负消息数。","A negative sample does not imply negative message counts."):L("抓取为 0 不能证明进程退出。积压是采样值，精确计数以批内消息为准。","A failed scrape does not prove a crash. Lag is sampled. Counts come from batch records.")}</p></section>`;
  }
  function frameAxis(message){
    // Relative to the first client frame in this batch, not the unpause timestamp.
    const end=Math.max(6000,...details().messages.flatMap(m=>m.frames));
    const marks=message.frames.map((ms,j)=>
      `<i class="${j?"repeat":""}" style="left:${100*ms/end}%"></i>`).join("");
    return `<div class="w-axis" aria-hidden="true"><div>${marks}</div><span>0 s</span><span>${end/2000} s</span><span>${end/1000} s</span></div>`;
  }
  function evidence(m,d){
    const dup=m.adds===2;
    return `<section class="w-box w-proof"><div class="w-bar"><h2>${icon("replay")}${L("逐条证据","Message evidence")}</h2><span class="w-code">${L("批内序号","Batch order")} · ${num(selected+1)} / 12</span></div>
    <div class="w-picker">${d.messages.map((r,i)=>control("msg"+i,num(i+1)+(r.adds>1?" ×2":""),r.adds>1?"w-dup":"",`aria-pressed="${i===selected}" aria-label="${L("消息","Message")} ${num(i+1)}, ${r.frames.length} ${L("帧",r.frames.length===1?"frame":"frames")}"`)).join("")}</div>
    <div class="w-evidence">${pair(L("Kafka · 实验文档","Kafka · notes"),kafkaCount(dup))}
    ${pair(L("Redis · 入队命令","Redis · commands"),m.adds+" × XADD"+(dup?" · Δ "+fmt(m.addGap):""))}
    ${pair(L("客户端 · 相对首帧","Client · from first frame"),m.frames.map(t=>"+"+fmt(t)).join(" / "))}${frameAxis(m)}</div>
    <p>${dup&&noteMissing()?L("两帧事件标识相同。实验文档不可用，无法核对消费组事件。","Same event ID. Consumer group notes unavailable."):dup?L("两帧事件标识相同。文档记录心跳过期和重新入组，支持消费者重放的解释。","Matching event IDs. Documented heartbeat expiry and rejoin support consumer replay."):L("此消息仅有一次入队和一帧接收记录。跨批次序号不代表同一条消息。","One enqueue and one frame. Ordinals are local to each batch.")}</p>
    <p>${L("原始","Raw")} ${d.unique+d.extra+1} − ${L("基线","baseline")} 1 − ${L("唯一送达","unique")} 12 = <b>${d.extra} ${L("次额外投递","extra")}</b> · ${d.seconds} s ${L("含额外 3 秒","incl. 3 s extra")}</p></section>`;
  }
  function compare(){
    const a=runs[2].data,b=runs[3].data;
    const ready=a&&b;
    return `<section class="w-box w-compare"><div class="w-bar"><h2>${icon("monitoring")}${L("修复验证","Fix validation")}</h2></div>
      ${ready?`<div class="w-facts">${pair(L("独立批次","Separate runs"),name(2)+" → "+name(3))}${pair(L("批内收帧","Frames"),(a.unique+a.extra)+" → "+(b.unique+b.extra))}${pair(L("额外投递","Extra deliveries"),a.extra+" → "+b.extra)}</div>`:`<p>${L("缺少独立追踪批次，无法对比。","Two independent traces are required.")}</p>`}
      <div class="w-fix"><b>${L("7 天幂等凭据","7-day receipt")}</b><p>${L("Redis 用 Lua 原子检查凭据、入队并留存凭据。原条目删除后仍能拦截重放。凭据过期、连接或事件变更后可再次入队。结果仅限实验窗口。","Redis checks, enqueues and records a receipt atomically via Lua. It survives stream deletion. Expiry, a new connection or changed event can allow another enqueue. Results apply only to this window.")}</p></div>
      ${ready?control("run"+(index===2?3:2),L("切换到","View ")+name(index===2?3:2)+icon("arrow"),"w-primary"):""}</section>`;
  }
  function phaseMeter(d) {
    if(phase<0) return "";
    const total=phase===0?1:d.unique;
    const hits=phase===1?d.paused:total;
    const details=phase===2 && d.extra?L("＋1 次额外投递","+1 extra delivery"):"";
    return `<div class="w-stage-meter"><b>${L("唯一送达","Unique deliveries")} ${hits} / ${total}</b>
      <div class="w-meter" aria-hidden="true">${Array.from({length:total},(_,i)=>`<i class="${i<hits?"lit":""}"></i>`).join("")}</div>
      <strong>${details}</strong></div>`;
  }
  function stages(d){
    const steps=[[L("基线","Baseline"),L("独立送达 1 条","1 probe only")],[L("暂停 35 秒","Paused 35 s"),L("入库 12，送达 0","12 stored, 0 delivered")],[L("恢复","Recovery"),L("送达 12，额外 ","12 unique, extra ")+d.extra]];
    return `<section class="w-box w-stages">${control("play",icon(timer!==null?"pause":"play")+(timer!==null?L("停止","Stop"):L("回放过程","Replay")),"w-play")}
      ${steps.map(([title,text],i)=>control("step"+i,`<small>0${i+1}</small><span><b>${title}</b><em>${text}</em></span>`,"w-step",`aria-pressed="${phase===i}"`)).join("")}
      <div class="w-phase" aria-live="polite">${[L("发送基线确认通路，后续统计剔除此帧。","The initial probe is excluded from all batch counts."),L("路由暂停，存储仍可写入。此阶段未向客户端投递。","Routing paused. Storage continued, but nothing reached the client."),L("恢复后按消息核对客户端帧数，额外观察 3 秒。","Frames counted by message after recovery, including a 3 s observation tail.")][phase]||L("分步回放历史阶段，时间已压缩。","Historical stages shown in compressed time.")}${phaseMeter(d)}</div></section>`;
  }
  function render(){
    refreshTarget();
    if(!view) return;
    const el=root();
    restoreLink();
    if(invalidLink){
      document.querySelector(".case-source").textContent=L("历史链接不可用","Archive link unavailable");
      el.innerHTML=linkWarning();return;
    }
    syncEvidence();
    document.querySelector(".case-source").innerHTML=icon("box")+(loading?L("读取归档","Reading archive"):!runs?L("归档不可用","No archive"):offline?L("内置脱敏快照","Built-in snapshot"):L("本机实验归档","Local archive"));
    if(loading){el.innerHTML='<div class="w-box w-empty" role="status">'+L("正在核验历史报告…","Checking archive…")+'</div>';return;}
    if(!runs){el.innerHTML=`<div class="w-box w-empty" role="alert">${L("归档和内置快照均不可用，未推断实验结果。","Archive and fallback unavailable. No results inferred.")} ${control("retry",L("重试","Retry"),"w-link")}</div>`;return;}
    const d=details(),m=d?.messages?.[selected];
    const home=view==="relayim";
    const source=offline?L("内置快照","Snapshot"):L("本机归档","Local archive");
    const locationNote=`<div class="archive-location"><span>${source} · ${name(index)}${m?' / MSG '+num(selected+1):''}</span>${control('copyLink',L("复制证据链接","Copy link"),"w-link")}<output role="status"></output></div>`;
    const empty=`<section class="w-box w-empty"><h2>${L("缺少逐条证据","No message trace")}</h2><p>${L("此批未保留可核对的逐条入队与收帧数据，不能将缺失当成 0。请选择可用的追踪批次。","No per-message data. Missing values are unknown. Choose a traced run.")}</p>${switcher()}</section>`;
    el.innerHTML=(home?casePanel():"")+top()+locationNote+(!d?history():`
      ${home?stats(d):stages(d)}
      <div class="w-grid">
      ${m?(home?mapPanel(m):evidence(m,d)):empty}
      ${home&&m?finding(d,m):home?snapshot(d):compare()}
      ${home?history():m?mapPanel(m):history()}
      ${home&&!m?compare():snapshot(d)}
      </div>
      <div class="case-kb"><a href="#/library/relay-routing">${L("查阅 RelayIM 重放手册","Read replay guide")} ↗</a><a href="#/cases/relay">${L("案例与复盘","Case review")} →</a></div>
      <div class="w-bottom">${L("RelayIM 本地真实实验 · 路径为历史数据示意 · 不调用模型","RelayIM local experiment · Historical illustration · No model calls")}
      ${control(home?"inspect":"return",home?L("进入调查","Investigate"):L("回到总览","Overview"),"w-link")}</div>`);
  }
  function playStep(n){
    phase=n;
    if(phase>=2){clearInterval(timer);timer=null;}
    const strip=root().querySelector(".w-stages");
    if(!strip) return stop();
    const focus=strip.contains(document.activeElement) && document.activeElement.dataset.wb;
    strip.outerHTML=stages(details());
    if(focus) root().querySelector(`[data-wb="${focus}"]`).focus({preventScroll:true});
  }
  function action(button){
    const act=button.dataset.wb;
    if(act==='copyLink'){
      syncEvidence();
      const output=button.nextElementSibling;
      const address=location.href;
      const fallback=()=>{
        const field=document.createElement("input");field.readOnly=true;
        field.value=address;field.setAttribute('aria-label',L('证据链接','Evidence link'));
        output.replaceChildren(field);field.select();
      };
      if(!navigator.clipboard)return fallback();
      navigator.clipboard.writeText(address).then(()=>{
        output.textContent=L("已复制 · 打开后按需重跑核验","Copied · rerun verification on demand");
      },fallback);
      return;
    }
    if(pending && act!=="restart")return;
    const n=Number(act.match(/\d+$/)?.[0]);
    const goTop=()=>(document.getElementById("wo-scroll") || window).scrollTo({top:0,behavior:"instant"});
    if(act==="analyze" || act==="snapshot"){goTop();return analyze(act==="snapshot");}
    if(act.startsWith("agentStep"))return showStep(n);
    if(act==="inspect" && button.closest(".case-choices") && step===1){
      selected=details().messages.findIndex(m=>m.sameEvent&&m.adds>1);
      if(selected<0)selected=0;
    }
    if(act==="inspect" || act==="return"){
      activateTab(act==="inspect"?"replay":"relayim");
      return;
    }
    if(act==="retry") return load();
    if(act==="restart"){clearAnalysis();choose([2,3,1,0].find(i=>runs[i].data)??2); goTop();}
    if(act.startsWith("run")){
      choose(n);
      if(n<2)clearAnalysis();
      else if(report)step=n===3?3:1;
      goTop();
    }
    if(act.startsWith("msg")||act.startsWith("bar")){selected=n;focusNode=-1;}
    if(act.startsWith("node"))focusNode=focusNode===n?-1:n;
    if(act.startsWith("step")){stop();playStep(n);return;}
    if(act==="play"){
      if(timer!==null){stop();playStep(-1);}
      else {stop();timer=setInterval(()=>playStep(phase+1),2200);playStep(0);}
      return;
    }
    render();
    root().querySelector(`[data-wb="${act}"]`)?.focus({preventScroll:true});
  }

  window.WatchOpsWorkbench={
    prepareLink,
    target(value){target=value;refreshTarget();},
    show(tab){
      if(pending && tab!=="relayim")clearAnalysis();
      if(view!==tab){
        if(view) root().replaceChildren();

        stop();
        focusNode=-1;
      }
      view=tab;
      if(invalidLink){clearAnalysis();render();return}
      if(!loading&&(!runs||pendingLink&&offline!==(pendingLink.source==='snapshot'))) load();
      else render();
    },
    leave(){invalidLink=false;pendingLink=null;startWhenReady=false;if(pending)clearAnalysis();if(view) root().replaceChildren();stop();view=null;}
  };
  document.addEventListener("DOMContentLoaded",()=>{
    document.addEventListener("click",e=>{
      if(e.target.closest("[data-case-start]")){
        activateTab("relayim");
        if(!loading)analyze();
        else startWhenReady=true;
        return;
      }
      const chip=e.target.closest("[data-chip]");
      const b=chip?root().querySelector(`[data-wb="node${chip.dataset.chip}"]`):e.target.closest("button[data-wb]");
      if(b && !b.disabled)action(b);
    });
    window.addEventListener("watchops:languagechange",render);
  });
})();
