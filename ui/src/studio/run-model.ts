import {t,tr,toolName,type Trace,type Span,type Turn,type Step,type EventRecord,type Kind, type Line} from './api'

export type Phase='running'|'ok'|'error'|'limited'|'missing'|'idle'
export type Branch={
 id:string,label:string,raw:string,phase:Phase,children:Branch[],refs:string[],detail?:string,
 span?:Span,first?:number,last?:number,tool?:string,role?:string,group?:boolean
}

const names:Record<string,Line>={
 normalize_chat_input:["规范化问题","Normalize question"],load_session_focus:["恢复会话焦点","Load focus"],
 recognize_intent:["识别意图","Recognize intent"],validate_slots:["校验调查范围","Check scope"],
 proceed_after_slot_validation:["选择执行路径","Select path"],load_long_term_memory:["读取长期记忆","Recall memory"],
 load_session_context:["读取会话上下文","Load conversation"],load_user_profile:["加载偏好","Load preferences"],
 prepare_diagnostic_skills:["选择排查技能","Select skills"],merge_context:["合并上下文","Merge context"],
 render_prompt_template:["准备工具输入","Prepare inputs"],run_react_agent:["执行排查计划","Run plan"],
 collect_tool_evidence:["合并工具证据","Merge evidence"],persist_session_memory:["保存本轮记录","Save turn"],
 persist_session_focus:["更新会话焦点","Update focus"],build_chat_response:["生成回答","Build answer"],
 build_clarification:["补充调查范围","Request scope"],persist_clarification:["保存补充问题","Save clarification"],
 triage:["初步研判","Triage"],evidence:["观测取证","Investigation"],knowledge:["知识检索","Knowledge"],
 merge:["合并发现","Merge findings"],synthesis:["综合判断","Synthesis"],
 pre_rag:["检索背景资料","Retrieve context"],role_rag:["按角色检索资料","Role retrieval"],
 intent_recognized:["识别意图","Recognize intent"],slot_validation_completed:["校验参数","Validate inputs"],
 multiagent_plan_created:["分配角色与任务","Assign roles"],evidence_collected:["汇总证据","Collect evidence"],
 final_answer:["形成回答","Answer ready"],workflow_started:["启动工作流","Start workflow"],
 multi_agent_started:["启动多 Agent","Start agents"],multi_agent_completed:["协作完成","Agents finished"],
 workflow_completed:["工作流结束","Workflow ended"],workflow_failed:["执行失败","Run failed"],
 multi_agent_failed:["协作失败","Agents failed"],analysis_started:["网关解读","Gateway analysis"],
 model_analysis:["模型解读","Model analysis"],memory_loaded:["读取记忆","Memory loaded"],
 inspection_completed:["保存调查","Investigation saved"],synthesis_started:["开始综合判断","Synthesis started"],
 tool_call_started:["调用工具","Start tool"], tool_call_completed:["工具返回","Tool returned"],
 graph_node_started:["开始","Started"],graph_node_completed:["结束","Finished"],
 agent_step_started:["开始","Started"],agent_step_completed:["结束","Finished"],
}
export const readable=(n:string)=>tr(names[n])||toolName(n.replace(/^tool\./,''))
const operations:Record<string,Line>={
 "watchops.single":["单 Agent 调查","Single agent"],"watchops.multi":["多 Agent 调查","Multi-agent"],
 "watchops.delivery_replay":["实验回放","Replay"],"watchops.sample":["样本排查","Sample run"],
 "chat.execute":["执行问答","Chat"],"workflow.chat":["诊断流程","Workflow"],
 "multiagent.execute":["协作流程","Agent workflow"],"multiagent.intent.plan":["制定计划","Plan tasks"],
 "multiagent.normalize_input":["规范化输入","Normalize input"],"multiagent.merge_findings":["合并发现","Merge findings"],
 "multiagent.build_response":["构建回答","Build answer"],"agent.run":["执行工具","Run tools"],
 "turn_governance.resolve":["解析本轮","Resolve turn"],"slot.validate":["校验参数","Check inputs"],
 "focus.load":["读取焦点","Read focus"],"focus.persist":["保存焦点","Save focus"],
 "intent.recognize":["识别意图","Intent"],"intent.hybrid":["混合识别","Hybrid intent"],"intent.rule":["匹配规则","Match rules"],
 "intent.rag.apply":["检索意图","Intent search"],"intent.skills.select":["选择技能","Select skills"],
 "session.load_context":["读取上下文","Read context"],"session.persist_context":["保存上下文","Save context"],
 "knowledge.hybrid_retrieve":["混合检索","Hybrid search"],"knowledge.search.bm25":["BM25 检索","BM25 search"],
 "tool.guard.validate":["检查工具参数","Tool guard"],"tool.runtime.execute":["执行调用","Execute call"],
 "diagnosis.hypothesis.generate":["提出假设","Build hypotheses"],"diagnosis.hypothesis.evaluate":["核对假设","Test hypotheses"],
 "evidence.process":["整理证据","Process evidence"],"evidence.dedupe":["证据去重","Deduplicate"],
 "evidence.score":["评估证据","Score evidence"],"evidence.citation":["匹配引用","Map citations"],
 "replay.verify_archive":["校验批次","Verify batches"],"replay.before":["修复前","Before fix"],"replay.after":["修复后","After fix"],
 "replay.link_references":["关联原文","Link references"],"sample.resolve_scope":["解析范围","Resolve scope"],
 "sample.compare_windows":["对比时间窗","Compare windows"],"sample.check_limits":["核对阈值","Check limits"],
 "sample.answer":["汇总判断","Summarize"],"sample.verify_references":["校验引用","Check references"],
 "metric.error":["错误率","Error rate"],"metric.latency":["P95 时延","P95 latency"],"metric.rate":["吞吐量","Throughput"],
 "metric.usage":["CPU 使用率","CPU usage"],"studio.analysis":["模型解读","Gateway analysis"]
}
export function operationName(span:Span){
 return tr(operations[span.name])||readable(span.name.replace(/^(multiagent|graph|chat|sample)\./,""))
}
export const eventLabel=(e?:EventRecord)=>{
 if(!e)return t("等待服务返回","Waiting for server")
 const d=e.data||{}
 if(e.type==="inspection_step")return tr(d.label)||readable(d.tool||"")
 const what=d.node||d.tool||(/agent_step/.test(e.type)&&d.agent_role)
 if(what)return readable(String(what))+" · "+readable(e.type)
 return readable(e.type.replace(/^(pre_rag|role_rag)_.+/,"$1"))
}
export function elapsed(ns?:number){
 if(ns==null||!Number.isFinite(ns)||ns<0)return "—"
 if(ns===0)return "0 ms"
 if(ns<1000)return ns+" ns"
 if(ns<1000000)return +(ns/1000).toFixed(ns<10000?2:1)+" µs"
 if(ns<1e9)return +(ns/1e6).toFixed(ns<1e7?2:1)+" ms"
 return +(ns/1e9).toFixed(2)+" s"
}
export const phaseLabel=(s:Phase)=>({
 ok:t("已完成","Done"),running:t("执行中","Running"),error:t("异常","Failed"),
 limited:t("降级","Degraded"),missing:t("缺数据","Missing"),idle:t("未结束","Unfinished")
})[s]
export const phaseOf=(e:EventRecord):Phase=>{
 const v=e.data||{}
 if(e.type.endsWith("_failed")||[v.status,v.execution_status,v.state].some(x=>["failed","error","unavailable","blocked"].includes(x)))return 'error'
 if(v.state==="missing")return 'missing'
 if(v.status==="degraded"||v.fallback_used||v.data_status==="fallback")return 'limited'
 if(e.type.endsWith("_started"))return 'running'
 return 'ok'
}
export const phaseSpan=(s:Span):Phase=>s.status==='unfinished'?'idle':s.status
export type ViewRun={kind:Kind,mode:string,trace?:Trace,events:EventRecord[],final?:Turn,live:boolean}
export const fromTurn=(turn:Turn):ViewRun=>({kind:turn.report.selection.kind,mode:turn.mode,trace:turn.trace,events:turn.events||[],final:turn,live:false})

// An execution tree groups emitted workflow records by purpose. Only the
// Trace view is allowed to claim parent/child instrumentation relationships.
export function buildExecution(run:ViewRun,until:number){
 const end=until===run.events.length&&!run.live,seen=run.events.slice(0,until)
 const steps:Step[]=end?run.final?.report.steps||[]:[]
 const spans=run.trace?.spans||[]
 const nodes:Branch[]=[],ids=new Map<string,Branch>(),open=new Map<string,Branch[]>()
 const spanUse=new Set<string>(),usedSteps=new Set<Step>()
 const observed:string[]=[]
 const acceptedRefs=new Set(run.final?.report.evidence?.map(f=>f.id)||[])
 let serial=0,current=""
 const make=(id:string,label:string,raw:string,host?:Branch):Branch=>{
  const node:Branch={id,label,raw,phase:'ok',children:[],refs:[]}
  ;(host?host.children:nodes).push(node)
  ids.set(id,node)
  return node
 }
 const group=(id:string,zh:string,en:string)=>{
  let g=ids.get(id)
  if(!g){g=make(id,t(zh,en),"");g.group=true}
  return g
 }
 const setSpan=(n:Branch,find:(s:Span)=>boolean)=>{
  const span=spans.find(s=>!spanUse.has(s.id)&&find(s))
  if(!span)return
  spanUse.add(span.id)
  if(end||run.live)n.span=span
  if(end&&span.status==="error")n.phase="error"
 }
 const addRefs=(b:Branch,list?:string[])=>{
  if(end)b.refs=[...new Set(list||[])].filter(id=>acceptedRefs.has(id))
 }
 const attach=(b:Branch,tool:string,role?:string)=>{
  b.tool=tool;b.role=role
  const found=steps.find(s=>s.tool===tool&&!usedSteps.has(s))
  if(found){
   usedSteps.add(found)
   addRefs(b,found.refs)
   if(found.state==="failed")b.phase="error"
   else if(found.state==="missing")b.phase="missing"
   if(tr(found.label)!==tool)b.label=tr(found.label)
  }
  setSpan(b,s=>s.name==="tool."+tool||s.name==="sample."+tool)
 }
 const graphParent=(node:string)=>{
  if(/^(normalize_|load_session_focus|recognize_|validate_|proceed_|build_clarification)/.test(node))return group("scope","问题与范围","Question & scope")
  if(/^(persist_|build_chat|collect_)/.test(node))return group("persist","整理结果","Results")
  if(node==="run_react_agent")return group("run","工具执行","Tools")
  return group("context","检索与上下文","Context")
 }
 const getRole=(role:string)=>ids.get("role-"+role)
 const multi=run.mode==="multi"
 const plan=()=>group("plan",multi?"协作计划":"执行准备",multi?"Planning":"Preparation")
 const result=()=>group("result","生成与返回","Response")
 for (let index=0;index<seen.length;index++){
  const e=seen[index],type=e.type,d=e.data||{}
  const role=String(d.agent_role||""),tool=String(d.tool||""),node=String(d.node||"")
  const family=type.replace(/_(started|completed|failed)$/,"")
  const key=[family,node,role,tool].join("|")
  let item:Branch|undefined
  if((type.endsWith("_completed")||type.endsWith("_failed"))&&open.get(key)?.length){
   item=open.get(key)!.shift()
  }
  if(!item){
   if(family==="graph_node"&&node){
    item=make("node-"+index,readable(node),"graph."+node,graphParent(node))
    setSpan(item,s=>s.name===item!.raw)
   }else if(family==="agent_step"&&role){
    item=make("role-"+role+(getRole(role)?"-"+index:""),readable(role),role)
    item.role=role
    setSpan(item,s=>s.name==="multiagent."+(role==="merge"?"merge_findings":role))
   }else if(family==="tool_call"&&tool){
    const host=getRole(role)||ids.get("run")||group("run","工具执行","Tools")
    item=make("tool-"+index,toolName(tool),tool,host)
    attach(item,tool,role)
   }else if(family==="pre_rag"||family==="role_rag"){
    item=make("rag-"+index,readable(family),family,multi?plan():graphParent("retrieval"))
    setSpan(item,s=>s.name.endsWith("."+family))
   }else if(type==="inspection_step"){
    item=make("step-"+index,tr(d.label)||toolName(tool),tool)
    attach(item,tool)
    if(!end)item.detail=t("已核对，等待保存引用","Checked, waiting for saved citations")
   }else if(multi&&["intent_recognized","slot_validation_completed","multiagent_plan_created"].includes(type)){
    item=make("plan-"+index,readable(type),type,plan())
    setSpan(item,s=>s.name===({intent_recognized:"intent.recognize",slot_validation_completed:"slot.validate",multiagent_plan_created:"multiagent.intent.plan"} as Record<string,string>)[type])
   }else if(["final_answer","model_analysis","analysis_started","workflow_failed","multi_agent_failed"].includes(type)){
    item=make("end-"+index,readable(type),type,result())
    if(type==="final_answer")addRefs(item,run.final?.report.refs)
    if(type==="model_analysis")setSpan(item,s=>s.name==="studio.analysis")
   }
   if(item&&type.endsWith("_started")){const q=open.get(key)||[];q.push(item);open.set(key,q)}
  }
  if(item){
   item.first??=index;item.last=index
   item.phase=phaseOf(e)
   if(end&&item.span?.status==="error")item.phase="error"
   if(d.error_code)item.detail=String(d.error_code)
   else if(d.data_status==='fallback'||d.fallback_used)item.detail=t("工具返回了后备数据，不能确认现场状态。","Fallback data cannot establish live status.")
   if(end&&item.tool&&steps.find(x=>x.tool===item!.tool)?.state==="missing"&&!item.refs.length)item.phase="missing"
   current=item.id
  }
  observed.push(type)
 }
 if(end){
   for(const step of steps)if(!usedSteps.has(step)){
    const b=make("saved-"+serial++,tr(step.label)||toolName(step.tool),step.tool,group("extra","归档步骤","Saved checks"))
    attach(b,step.tool)
   }
 }
 const roll=(row:Branch)=>{
  for(const c of row.children)roll(c)
  if(row.group){
   row.refs=[...new Set(row.children.flatMap(c=>c.refs))]
   row.phase=(["running","error","limited","missing","idle"] as Phase[]).find(p=>row.children.some(c=>c.phase===p))||'ok'
  }else if(row.phase==="running"&&end)row.phase="idle"
 }
 for(const row of nodes)roll(row)
 const all=[...ids.values()]
 const cited=run.final?.report.refs
 const selected=all.find(row=>row.tool&&row.refs.some(id=>cited?.includes(id))&&row.phase!=="error")||
  all.find(row=>row.tool&&row.refs.length&&row.phase!=="error")||all.find(row=>row.phase==="error"&&!row.group)||all.find(row=>!row.group)
 return {nodes,all,ids,current,selected,observed}
}

// Exclusive execution time subtracts the UNION of direct child intervals,
// clipped to the parent. Parallel children must not be counted twice.
export function traceStats(trace:Trace){
 const rows=trace.spans
 const byId=new Map(rows.map(s=>[s.id,s]))
 const children=new Map<string,Span[]>()
 for(const s of rows){
  if(!s.parent)continue
  const list=children.get(s.parent)||[]
  list.push(s);children.set(s.parent,list)
 }
 for(const list of children.values())list.sort((a,b)=>a.startNs-b.startNs)
 const own=new Map<string,number>()
 for(const s of rows){
  if(s.status==="running"||s.status==="unfinished")continue
  let cursor=s.startNs,covered=0
  for(const child of children.get(s.id)||[]){
   const start=Math.max(child.startNs,cursor),end=Math.min(s.startNs+s.durationNs,child.startNs+child.durationNs)
   if(end>start){covered+=end-start;cursor=end}
  }
  own.set(s.id,Math.max(0,s.durationNs-covered))
 }
 const root=byId.get(trace.rootId)
 const slow=rows.filter(s=>s!==root&&s.status==="ok"&&own.has(s.id)).sort((a,b)=>own.get(b.id)!-own.get(a.id)!)[0]||root
 return {root,byId,children,own,slow}
}
