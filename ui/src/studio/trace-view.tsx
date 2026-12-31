import {useEffect,useMemo,useRef,useState} from "react"
import {ArrowUpRight,ChevronLeft,ChevronRight,CornerLeftUp,FileSearch,Network,Route,Search,Workflow,X} from "lucide-react"
import {ObservabilityTrace,type TraceSpan} from "@/components/arc/observability-trace/observability-trace"
import {CopyButton} from "@/components/arc/copy-button/copy-button"
import {t,type Span} from "./api"
import {elapsed,traceStats,buildExecution,operationName,phaseLabel,phaseSpan,type ViewRun} from "./run-model"
import type {Panel,Sync} from "./inspector"

const services=[{id:"watchops",label:"WatchOps"}]
export function TracePanel({run,initial,navigate,sync}:{sync?:Sync,run:ViewRun,initial?:string,navigate?:(p:Panel)=>void}){
 const turn=run.final,trace=run.trace
 const business=turn?.report.evidence?.filter(e=>e.kind==="traces")||[]
 const go=(tab:string,focus?:string)=>navigate?.({index:turn?.index||1,tab,focus})
 const [chosen,pin]=useState(initial||"")
 const [filter,show]=useState<"core"|"all"|"error">(initial?"all":"core")
 const [zoom,focus]=useState(""),[term,find]=useState(""),[search,toggle]=useState(false)
 const box=useRef<HTMLDivElement>(null)
 const finder=useRef<HTMLButtonElement>(null)
 const stats=useMemo(()=>trace&&traceStats(trace),[trace])
 const graph=useMemo(()=>buildExecution(run,run.events.length),[run])
 const parts=trace?.spans||[],all=stats?.byId||new Map<string,Span>()
 const actualRoot=stats?.root
 const anchor=all.get(zoom)||actualRoot
 const chain=(s:Span)=>{
  const ids:string[]=[]
  let x:Span|undefined=s
  while(x&&!ids.includes(x.id)){ids.unshift(x.id);x=all.get(x.parent||"")}
  return ids
 }
 const top=anchor?.startNs||0
 const relevant=parts.filter(s=>!zoom||chain(s).includes(zoom))
 const errors=relevant.filter(s=>s.status==="error")
 const include=(s:Span)=>s===anchor||s.id===stats?.slow?.id||s.status==="error"||
  s.name.startsWith("sample.")||s.name.startsWith("replay.")||s.tool&&s.name==="tool."+s.tool||
  /^multiagent\.(execute|knowledge|triage|evidence|merge_findings|synthesis)$/.test(s.name)||
  ["chat.execute","workflow.chat","agent.run","graph.run_react_agent","graph.collect_tool_evidence","studio.analysis"].includes(s.name)
 const matches=(s:Span)=>search&&term.trim()?[s.name,s.tool,s.id,operationName(s)].join(" ").toLowerCase().includes(term.trim().toLowerCase()):
   filter==="error"?s.status==="error":filter==="all"||include(s)
 const matched=relevant.filter(matches)
 const visibleIds=new Set(matched.flatMap(s=>chain(s)))
 const shown=relevant.filter(s=>visibleIds.has(s.id))
 const candidate=all.get(chosen)
 const selected=candidate&&shown.includes(candidate)?candidate:
  search&&term.trim()&&matched.length?matched[0]:stats?.slow&&shown.includes(stats.slow)?stats.slow:shown[0]||anchor
 const selectedTree=selected?chain(selected):[]
 const slice=useMemo(()=>{
  const measured=shown.filter(s=>s.status!=="unfinished"&&s.status!=="running")
  const visible=new Set(measured.map(s=>s.id))
  return measured.map(s=>({
    id:s.id,name:s.name,displayName:operationName(s),
    category:s.id===trace?.rootId?"root":/^tool\.(query_|get_|search_)/.test(s.name)?"tool":
     /^(multiagent|graph|replay|sample|agent)\./.test(s.name)?"agent":"internal",service:"watchops",start:Math.max(0,s.startNs-top)/1e6,
    duration:s.durationNs/1e6,parent:visible.has(s.parent!)?s.parent:undefined,
    error:s.status==="error"?t("异常","Error"):false, slow:s.id===stats?.slow?.id&&s.status!=="error",
  } as TraceSpan))
 },[trace,filter,zoom,term,search])
 const branch=selected&&graph.all.find(b=>b.span?.id===selected.id)||
  graph.all.find(b=>b.tool&&b.span&&selectedTree.includes(b.span.id))
 const ref=branch?.refs.length===1?branch.refs[0]:undefined
 useEffect(()=>{
  sync?.(chosen&&selected&&matched.length?{tree:branch?.id,trace:selected.id,facts:ref,relations:ref}:{})
 },[sync,chosen,selected?.id,branch?.id,ref,matched.length])
 const navTo=(s:Span)=>{if(!shown.includes(s)){find("");show("all");focus("");toggle(false)}pin(s.id)}
 useEffect(()=>{
  const host=box.current
  if(!host||!selected||run.live)return
  const locate=()=>{
   const el=Array.from(host.querySelectorAll<HTMLElement>("[data-span]")).find(e=>e.dataset.span===selected.id)
   if(!el)return
   const y=el.getBoundingClientRect(),b=host.getBoundingClientRect()
   if(y.top<b.top+31||y.bottom>b.bottom||!!initial&&y.bottom>b.bottom-18)host.scrollTop+=y.top-b.top-host.clientHeight*.43
  }
  const id=requestAnimationFrame(locate)
  const observer=new ResizeObserver(locate)
  if(host.firstElementChild)observer.observe(host.firstElementChild)
  return ()=>{cancelAnimationFrame(id);observer.disconnect()}
 },[selected,zoom,filter,term,run.live])
 const external=business.length>0&&<section className="wr-external">
  <h4>{t("被查服务的 Trace 证据","Service trace evidence")}</h4>
  {business.map(e=><button key={e.id} onClick={()=>go("facts",e.id)}><b>{e.id}</b><span>{e.source} · {e.value}</span><ChevronRight size={14}/></button>)}
 </section>
 if(!trace||!actualRoot||!selected||!anchor){
  return <div className="wr-gap"><Route size={28}/>
   <h3>{run.live?t("等待 Span","Awaiting spans"):run.kind==="manual"?t("手动记录没有调用链","Manual entry"):t("该轮未保存 Span","No spans in this turn")}</h3>
   <p>{run.live?t("收到第一批调用数据后自动更新。","Updates when instrumented spans arrive."):run.kind==="manual"?t("没有调用服务。可在证据中查看原始笔记。","No service call. Open evidence for your original note."):t("仍可查看已存的执行步骤。继续提问即可采集新一轮的本机链路。","Recorded steps are still available. Ask a follow-up to capture a new local trace.")}</p>
   {turn&&<button className="wr-link" onClick={()=>go(run.kind==="manual"?"facts":"tree")}>{run.kind==="manual"?t("查看手动记录","View notes"):t("查看执行树","View run tree")}<ArrowUpRight size={14}/></button>}
   {external}
  </div>
 }
 const chosenStatus=phaseSpan(selected)
 return <div className="wr-trace">
  <div className="wr-trace-id"><span><Route size={15}/>{t("本轮 Go 调用链","Go execution trace")}</span>
   <code title={trace.traceId}>{trace.traceId.slice(0,12)}</code>
   <CopyButton label={t("复制 Trace ID","Copy trace ID")} value={trace.traceId} variant="plain" iconOnly/>
  </div>
  <div className="wr-trace-info">
   <span>{!run.live&&shown.length!==parts.length?shown.length+" / ":""}{parts.length} Span</span>
   {actualRoot.status!=="running"&&<span>{t("总耗时 ","Elapsed ")}<b>{elapsed(actualRoot.durationNs)}</b></span>}
   {trace.dropped?<span>{t("超出上限 ","Omitted ")}{trace.dropped}</span>:null}
   {run.live&&<span className="wr-on">{t("实时接收","Live stream")}</span>}
  </div>
  <div className="wr-filters">
   {search?<label className="wr-find"><Search size={14}/><input autoFocus placeholder={t("定位操作名或 Span ID","Operation or Span ID")} aria-label={t("查找 Span","Find span")} value={term} onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();toggle(false);find("");requestAnimationFrame(()=>finder.current?.focus())}}} onChange={e=>{find(e.target.value);pin("")}}/></label>:
   <div role="group" className="wr-toggle" aria-label={t("显示节点","Span filter")}>
    {(["core","all","error"] as const).map(k=><button key={k} title={k==="error"?t("只看排查时出错的调用及其父节点","Failed calls and their ancestors"):undefined} onClick={()=>{show(k);if(k==="error"&&errors.length)pin(errors[0].id);else if(k==="core")pin(zoom||"")}} aria-pressed={filter===k} disabled={k==="error"&&!errors.length}>
      {k==="core"?t("关键节点","Key spans"):k==="all"?t("全部","All"):t("异常 ","Errors ")+errors.length}</button>)}
   </div>}
   <button ref={finder} aria-label={search?t("关闭查找","Close search"):t("查找 Span","Find span")} onClick={()=>{toggle(!search);find("")}}>{search?<X size={15}/>:<Search size={15}/>}</button>
  </div>
  {zoom&&<button className="wr-link" onClick={()=>{focus("");find("");show("all")}}><ChevronLeft size={14}/>{t("返回完整调用链","Full trace")}</button>}
  {run.live&&<div className="wr-live-spans">{parts.filter(p=>p.status==="running").slice(-5).map(s=><span key={s.id}><i/>{s.name}</span>)}</div>}
  <div className="wr-waterfall" ref={box}>
   {slice.length>0?<ObservabilityTrace
      services={services} spans={slice} hideMap speed={0}
      label={t("本机执行瀑布图，按实际调用关系与耗时排列","Recorded local trace, by parent and time")}
      title={zoom?t("分支耗时","Branch timing"):t("调用耗时","Span timing")}
      labels={{slow:t("耗时","Time"),error:t("异常","Error"),spans:"Spans",services:t("服务","service")}}
      selectedSpanId={selected.id} onInspectSpan={v=>pin(v.id)}
   />:<div className="wr-idle">{run.live?t("等待调用返回","Waiting for calls"):t("没有匹配节点","No matching spans")}</div>}
  </div>
  {slice.length>0&&!run.live&&<div className="wr-trace-legend">
    <span>{t("流程","Workflow")}</span><span>{t("工具","Tool")}</span><span>{t("内部调用","Internal")}</span>
    {slice.some(s=>s.slow)&&<button onClick={()=>stats?.slow&&navTo(stats.slow)}>{t("定位自身耗时最长的节点","Longest self time")}<ArrowUpRight size={12}/></button>}
  </div>}
  {matched.length>0&&!run.live&&<section className="wr-current wr-span-info" data-phase={chosenStatus}>
   <header><b data-state={chosenStatus}>{phaseLabel(chosenStatus)}</b><code>{selected.name}</code></header>
   {selected.status==="error"&&<p className="wr-warning">{t("这次调用在 WatchOps 内部出错，需单独核实被查服务的状态。","This call failed inside WatchOps. Check the service independently.")}</p>}
   <div className="wr-timings">
     <span>{t("开始偏移","Start")}<b>+{elapsed(selected.startNs)}</b></span>
     <span>{t("总耗时","Duration")}<b>{selected.status!=="unfinished"?elapsed(selected.durationNs):"—"}</b></span>
     <span>{t("自身耗时","Self time")}<b>{elapsed(stats?.own.get(selected.id))}</b></span>
   </div>
   <div className="wr-shortcuts">
    {selected.parent&&all.has(selected.parent)&&<button onClick={()=>navTo(all.get(selected.parent!)!)}><CornerLeftUp size={13}/>{t("父调用","Parent")}</button>}
    {stats?.children.has(selected.id)&&selected!==anchor&&<button onClick={()=>{focus(selected.id);find("");toggle(false);show("all")}}><FileSearch size={13}/>{t("聚焦分支","Focus branch")}</button>}
    {branch&&<button onClick={()=>go("tree",branch.id)}><Workflow size={13}/>{t("对应步骤","Run step")}</button>}
    {ref&&<button onClick={()=>go("relations",ref)}><Network size={13}/>{t("查看关联","Connections")}</button>}
    {branch?.refs.map(id=><button className="wr-jump" key={id} onClick={()=>go("facts",id)}><b>{id}</b>{t("证据","Evidence")}</button>)}
   </div>
   <details><summary>Span ID · {selected.id}</summary><dl><dt>Trace ID</dt><dd>{trace.traceId}</dd><dt>Parent</dt><dd>{selected.parent||t("本轮根节点","Root")}</dd><dt>{t("链路开始","Trace start")}</dt><dd>{trace.started}</dd></dl></details>
  </section>}
  <div className="wr-note">{t("记录 WatchOps 自身调用。自身耗时已扣除子调用的重叠区间。","WatchOps execution only. Self time excludes the union of child intervals.")}</div>
  {external}
 </div>
}
