import {useEffect,useSyncExternalStore} from "react"
import type {Point,Project,Service,Context} from "../model"
export type Target=Service & {capabilities?:string[],catalogKey?:string, demoTelemetry?:unknown}
export type Scope={project:string,service:string}
export type Kind="sample"|"delivery_replay"|"agent"|"manual"
export type Pick={kind:Kind,span?:number,at?:number,point?:number,first?:number}
export type Line=[string,string]
export type Fact={id:string,kind:string,label:Line,source:string,when:string,value:string,raw:string,state:string}
export type Diff={key:string,label:Line,after:string,before:string,delta:string,limit?:string,state:string,ref:string}
export type Step={tool:string,label:Line,refs:string[],state:string}
export type Hypothesis={id:string,title:Line,state:string,why:Line,refs:string[],next:Line}
export type Report={selection:Pick,source:string,window:string,baseline:string,focus:string,title:Line,body:Line,
 refs:string[],limits:Line,next:Line,verification:Line,status:string,evidence:Fact[],steps:Step[],hypotheses:Hypothesis[],
 timeline:{at:string,label:Line,refs:string[]}[],diff:Diff[],series?:Point[]}
export type Review={revision:number,note:string,feedback?:string,verdicts:Record<string,string>,rating:number,resolved:boolean}
export type Annotation={ordinal:number,review:Review,reference?:string}
export type EventRecord={type:string,data:any,receivedAt:string}
export type Span={id:string,name:string,parent?:string,tool?:string,role?:string,startNs:number,durationNs:number,status:"running"|"ok"|"error"|"unfinished"}
export type Trace={traceId:string,rootId:string,started:string,spans:Span[],dropped?:number}
export type StreamState={events:EventRecord[],trace?:Trace}
export type Turn=Scope & {index:number,id:string,question:string,report:Report,start:string,end:string,latency:number,mode:string,
 analysis?:{model:string,state:"ok"|"unavailable"|"blocked",text?:string},response?:any,events:EventRecord[],trace?:Trace,minutes:number,stream:boolean,fixed?:{from:string,to:string}}
export type Thread={id:string,turns:Turn[],annotations:Annotation[]}
export type Label=Scope&{id:string,title:string,time:number,count:number}
export type SignalAPI={
 conversationServices:()=>Target[],conversationProjects:()=>Project[],present:()=>Context,
 scopeNow:()=>Context["d"] & {service:Target,at:number,rows:Target[],zoom?:string,follow?:string}
}
export const signal=()=>window.WatchSignals as unknown as SignalAPI
export const scope=():Scope=>{const d=signal().scopeNow();return {project:d.project?.id||"",service:d.service?.id||""}}
export const projects=()=>signal().conversationProjects()
export const services=()=>signal().conversationServices()
export const asName=(id:string)=>projects().find(p=>p.id===id)?.name||id
export const asService=(id:string)=>services().find(p=>p.id===id)?.name||id
export const zh=()=>document.documentElement.lang.startsWith("zh")
export const t=(a:string,b:string)=>zh()?a:b
export const tr=(s?:Line)=>s?.[zh()?0:1]||""
export const param=(k:string)=>new URLSearchParams(location.hash.split("?")[1]).get(k)||""
export const active=()=>!param('classic')&&param("run")!=="1"&&['','/','#/','#/overview','#/chat','#/monitoring/ask','#/monitoring/result'].includes(location.hash.split("?")[0])
export const url=(dest:string,options:Record<string,unknown>={})=>{
 const params=new URLSearchParams()
 Object.entries(options).forEach(([k,v])=>{if(v!=null&&v!=='')params.set(k,String(v))})
 return '#/'+dest+(params.size?'?'+params:'')
}
export const threadUrl=(meta:Label|Turn|Scope,id:string)=>url('chat',{project:meta.project,service:meta.service,investigation:id})
export const clock=(offset:number)=>[Math.floor((630+offset)/60),(630+offset)%60].map(x=>String(x).padStart(2,'0')).join(':')
export const modeName=(kind:Kind)=>({
 agent:t("Go 诊断","Go Agent"),sample:t("模拟采样","Simulation"),delivery_replay:t("历史实验","Experiment"),manual:t("手动记录","Manual")
}[kind])
export const generalAnswer=(turn:Turn)=>turn.analysis?.state==="ok"&&!turn.project&&!turn.service&&turn.report.selection.kind==="agent"&&!turn.report.evidence?.length
export const sourceName=(r:Report)=>r.source==="mock"?t("Go · 模拟结果","Go · Mock data"):r.source==="snapshot"?t("归档快照","Snapshot"):r.source==="observations"?t("有现场观测","Live evidence"):modeName(r.selection.kind)
export const titleName=(target?:Target)=>target?.name||t("通用","General")
export function emit(name:string){window.dispatchEvent(new Event("wo-"+name))}
export function notice(message:string){window.dispatchEvent(new CustomEvent("wo-notice",{detail:message}))}
export const threadPath=(id:string)=>"studio/investigations/"+encodeURIComponent(id)
export const headers=(s:Scope)=>({"X-WatchOps-Client":"workspace","X-WatchOps-Project":s.project||"general","X-WatchOps-Service":s.service||""})
export async function request(path:string,s:Scope,options:RequestInit={}){
 const res=await fetch("/api/v1/"+path,{...options,cache:"no-store",headers:{...headers(s),...(options.body?{"Content-Type":"application/json"}:{}),...options.headers}})
 if(!res.ok){
  const err=await res.json().catch(()=>({}))
  const remote=new Headers(options.headers).has("X-WatchOps-Analysis")
  if(remote&&[403,503].includes(res.status))throw Error(t("模型不可用，请刷新或改用本地排查。","Model unavailable. Reload or use local mode."))
  throw Error(res.status===409?t("此调查已更新。请重新载入后继续。","Reload the updated investigation to continue."):
  res.status===404?t("当前范围内找不到这条调查。","Not found in this scope."):
  res.status===422?t("该范围无可核验证据。请检查服务或窗口。","No verifiable evidence for this scope."):
  err?.error?.message||t("请求失败，请重试。","Request failed. Retry.")+" ("+res.status+")")
 }
 return res
}
export async function api<T>(path:string,s:Scope,body?:unknown,settings:RequestInit={}):Promise<T>{
 const res=await request(path,s,{...(body?{method:"POST",body:JSON.stringify(body)}:{}),...settings})
 return res.status===204?undefined:await res.json()
}
export async function history(p:string){
 const s={project:p,service:""}
 if(p===(scope().project||""))await (window as any).WatchHistory.migrate(p)
 const items=await api<Label[]>("conversations",s)
 return items.filter(m=>m.project===p&&(p?services().some(f=>f.project===p&&f.id===m.service):m.service===""))
}
export async function readThread(id:string,s:Scope){
 const row=await api<Thread>(threadPath(id),s)
 if(row.id!==id||!row.turns.length||row.turns.some((x,i)=>x.id!==id||x.index!==i+1||x.project!==s.project||x.service!==s.service||!x.report))throw Error(t("调查范围异常","Scope mismatch"))
 return row
}
// A capability check only reads local metadata. The composer, sidebar and
// settings must agree, including after a transient failure and a retry.
export type CheckState="checking"|"available"|"off"|"failed"
const capabilityListeners=new Set<()=>void>()
const subscribeCapability=(fn:()=>void)=>{capabilityListeners.add(fn);return ()=>{capabilityListeners.delete(fn)}}
let capability:CheckState="checking",checking=false
const modelState=()=>capability
const publishCapability=(value:CheckState)=>{
 capability=value
 capabilityListeners.forEach(fn=>fn())
}
export async function refreshModel(){
 if(checking)return
 checking=true
 publishCapability("checking")
 const ctrl=new AbortController(),timer=window.setTimeout(()=>ctrl.abort(),6000)
 try{
  const v=await api<{available:boolean,model?:string}>("studio/model",{project:"",service:""},undefined,{signal:ctrl.signal})
  publishCapability(v?.available===true&&v.model==="deepseek-flash"?"available":v?.available===false?"off":"failed")
 }catch{publishCapability("failed")}
 finally{window.clearTimeout(timer);checking=false}
}
export function useModelStatus(refresh=false){
 const status=useSyncExternalStore(subscribeCapability,modelState,()=>"checking" as const)
 useEffect(()=>{if(refresh||modelState()==="checking")void refreshModel()},[refresh])
 return status
}
export const useModelReady=()=>useModelStatus()==="available"
export type Params=Scope&{model?:boolean,selection:Pick,question:string,minutes:number,mode?:string,fixed?:Turn["fixed"]}
export async function ask(id:string,revision:number,req:Params,progress:(s:StreamState)=>void,signal:AbortSignal){
 const {selection,question,minutes,mode,fixed}=req
 const analysis:Record<string,string>=req.model?{"X-WatchOps-Analysis":"deepseek-flash"}:{}
 if(selection.kind==="manual"){
  await api(threadPath(id)+"/turn",req,{question,selection,revision},{signal,headers:analysis})
  return
 }
 const capture=selection.kind!=="agent"
 // The standard Go tool time range uses second precision. Do not push
 // first-party samples outside the requested window by a fraction of a second.
 const now=Math.floor(Date.now()/1000)*1000
 const range=fixed||{from:new Date(now-minutes*60000).toISOString(),to:new Date(now).toISOString()}
 const stream=await request(capture?threadPath(id)+"/turn":"chat/"+(mode==="multi"?"multi-agent/":"")+"stream",req,{
   signal,method:"POST",headers:{...analysis,Accept:"text/event-stream","X-WatchOps-Trace":"1","X-WatchOps-Revision":String(revision),"X-WatchOps-Minutes":String(minutes),"X-WatchOps-Fixed":fixed?"1":"0"},
   body:JSON.stringify(capture?{question,selection,revision}:{session_id:id,message:question,time_context:range,metadata:{requested_language:t("zh-CN","en-US"),language:t("zh","en")}})
 })
 // Older local servers respond with a saved turn to capture requests.
 if(capture&&stream.status===201&&stream.headers.get("content-type")?.includes("application/json")){await stream.json();return}
 if(!stream.body)throw Error(t("没有执行事件","No response stream"))
 const reader=stream.body.getReader(),dec=new TextDecoder()
 const records:EventRecord[]=[],spans=new Map<string,Span>()
 let buffer="",terminal=false,trace:Trace|undefined
 for(;;){
  const {value,done}=await reader.read()
  buffer+=dec.decode(value,{stream:!done}).replace(/\r/g,"")
  const events=buffer.split("\n\n");buffer=events.pop()||""
  if(done&&buffer.trim())events.push(buffer)
  for(const chunk of events){
    const type=chunk.match(/^event:\s*(.*)/m)?.[1]?.trim()
    if(!type)continue
    if(type==="archive_failed")throw Error(t("保存冲突，请从历史重新打开。","Storage conflict. Reopen history."))
    const json=chunk.split("\n").filter(line=>line.startsWith("data:")).map(line=>line.slice(5)).join("\n")
    if(!json)continue
    let data:any
    try{data=JSON.parse(json)}catch{throw Error(t("事件不完整，请从历史核对。","Malformed event. Check saved history."))}
    if(type==="watchops_trace"){
      if(!data?.traceId||!Array.isArray(data.spans)||trace&&data.traceId!==trace.traceId)throw Error(t("链路不匹配。","Trace mismatch."))
      for(const span of data.spans)spans.set(span.id,span)
      trace={...data,spans:[...spans.values()]}
    }else{
      if(["final_answer","workflow_failed","multi_agent_failed","inspection_completed"].includes(type))terminal=true
      records.push({type,data,receivedAt:new Date().toISOString()})
    }
  }
  if(events.length&&!signal.aborted)progress({events:records.slice(),trace})
  if(done)break
 }
 if(!terminal)throw Error(t("未收到结束事件，请从历史核对。","No terminal event. Check saved history."))
}
export const pickFromURL=():Pick=>{
 const d=signal().scopeNow()
 const candidate=Number(param('first'))
 return {kind:'sample',span:d.span,point:d.point,at:d.at,...(param('first')!==''&&Number.isInteger(candidate)&&candidate>=0&&candidate<d.point?{first:candidate}:{})}
}
export function sampleRange(p:Pick){
 const time=(n:number)=>clock(p.at!-p.span!+n)
 return p.kind==='sample'?(p.first!=null?time(p.first)+" – ":"")+time(p.point!):''
}
export function sampleQuestion(name:string,sel:Pick){
 const when=sampleRange(sel)
 return t(name+" 在 "+when+" 的错误率和 P95 有什么变化？还缺哪些证据？", "How did "+name+" error rate and P95 change at "+when+"? Which evidence is missing?")
}
export function board(s:Scope,p?:Pick){
 const back=param("back")
 const zoom=param("zoom")
 return url("monitoring/samples",{project:back==="all"?"":s.project,service:["project","all"].includes(back)?"":s.service,span:p?.span,at:p?.at,point:p?.point,first:p?.first,zoom})
}
export async function copy(txt:string){
 try{await navigator.clipboard.writeText(txt);notice(t("已复制","Copied"));return true}catch{notice(t("未获剪贴板授权，请手动复制。","Clipboard unavailable. Copy manually."));return false}
}
export const factName=(e:Fact)=>{
 const label=tr(e.label)
 if(label&&label!==e.kind)return label
 return ({metrics:t("指标","Metrics"),logs:t("日志","Logs"),traces:t("调用链","Trace"),alerts:t("告警","Alerts"),knowledge:t("知识库","Knowledge"),topology:t("依赖拓扑","Topology"),memory:t("记忆","Memory")} as Record<string,string>)[e.kind]||label||e.kind
}
export const toolName=(tool:string)=>({
 query_metrics:t("查询指标","Read metrics"),query_logs:t("检索日志","Search logs"),search_knowledge:t("查询手册","Find runbooks"),query_traces:t("核对调用链","Trace lookup"),query_alerts:t("查询告警","Read alerts"),get_service_topology:t("读取服务拓扑","Get topology")
} as Record<string,string>)[tool]||tool
