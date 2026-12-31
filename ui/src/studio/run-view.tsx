import {useEffect,useMemo,useRef,useState} from "react"
import {Activity,BookOpen,Check,ChevronRight,ChevronsDownUp,ChevronsUpDown,ChevronLast,CircleAlert,CircleDashed,Clock3,GitFork,Layers,LoaderCircle,Network,Pause,Play,RotateCcw,Route,ScanSearch,StepBack,StepForward,TriangleAlert,Workflow,X} from "lucide-react"
import {TreeView,type TreeNode} from "@/components/arc/tree-view/tree-view"
import {t,factName,asService,modeName,sourceName,type Params,type StreamState,type Turn} from "./api"
import {elapsed,buildExecution,eventLabel,phaseLabel,phaseOf,type Branch,type ViewRun,type Phase} from "./run-model"
import type {Panel,Sync} from "./inspector"
import {TracePanel} from "./trace-view"

// Radix handles Escape on document capture. Give the nested search field
// first refusal so dismissing a query does not also close its investigation.
export function keepSearchOpen(e:KeyboardEvent){
 if(e.target instanceof HTMLInputElement&&e.target.closest(".wr-find"))e.preventDefault()
}
export type Waiting=StreamState & {params:Params,index:number,question:string,model?:boolean}
export const waitingRun=(w:Waiting):ViewRun=>({events:w.events,trace:w.trace,kind:w.params.selection.kind,mode:w.params.mode||"single",live:true})
export const showTime=(iso?:string)=>iso?.match(/T(\d\d:\d\d:\d\d(?:\.\d{1,3})?)/)?.[1]||""
export function ScopeLine({turn}:{turn:Turn}){
 const label=asService(turn.service)||t("通用会话","General")
 const src=turn.mode==="multi"?t("多 Agent","Multi-agent"):sourceName(turn.report)
 return <div className="wr-scope"><span><i/>{label}</span><span>{src}{turn.mode==="multi"&&turn.report.source==="mock"?t(" · 模拟结果"," · Mock data"):""}</span>
 <time title={turn.start}>{turn.report.selection.kind==="sample"?turn.report.window:showTime(turn.start)+" UTC"}</time></div>
}
export function PhaseIcon({state}:{state:Phase}){
 const Icon=state==="running"?LoaderCircle:state==="ok"?Check:state==="error"?CircleAlert:state==="idle"?CircleDashed:TriangleAlert
 return <span className="wr-state" data-state={state} title={phaseLabel(state)}><Icon size={14} strokeWidth={2}/></span>
}

function rowView(n:Branch):TreeNode{
 const GroupIcon=({scope:ScanSearch,context:BookOpen,run:Workflow,persist:Layers,plan:GitFork,result:Check} as Record<string,typeof Activity>)[n.id]||Layers
 return {
  id:n.id,label:n.label,hint:[n.raw,phaseLabel(n.phase),n.detail].filter(Boolean).join(" · "),
  icon:n.group?<GroupIcon size={15}/>:<PhaseIcon state={n.phase}/>,
  children:n.children.length?n.children.map(rowView):undefined,
  trailing:<span className="wr-row-tail" data-phase={n.phase}>
    {n.group?<><span>{n.children.length}{t(" 步"," steps")}</span><PhaseIcon state={n.phase}/></>:
      <>{n.refs.length>0&&<b>{n.refs.length>1?n.refs.length+t(" 证据"," refs"):n.refs[0]}</b>}
       {n.phase==="limited"&&!n.tool||n.phase==="error"||n.phase==="missing"?<span className="wr-status-txt">{phaseLabel(n.phase)}</span>:
        n.span?.status==="ok"?<time>{elapsed(n.span.durationNs)}</time>:n.children.length?<span>{n.children.length}</span>:null}</>}
   </span>
 }
}

export function RunView({run,navigate,initial,sync}:{sync?:Sync,run:ViewRun,navigate?:(p:Panel)=>void,initial?:string}){
 const ev=run.events,count=ev.length
 const [cursor,seek]=useState<number|null>(null),[playing,play]=useState(false)
 const [chosen,choose]=useState(initial||"")
 const [preview,inspect]=useState(0)
 const [expanded,fold]=useState<string[]|null>(null)
 const cur=cursor==null?count:Math.min(cursor,count)
 const graph=useMemo(()=>buildExecution(run,cur),[run,cur])
 const partial=run.live||cursor!=null
 const item=graph.ids.get(chosen)||(partial?graph.ids.get(graph.current):graph.selected)
 const groups=graph.all.filter(x=>x.children.length)
 const auto=groups.filter(g=>run.live||partial||g.id==="run"||g.id==="role-evidence"||g.id==="extra"||g.children.some(c=>c.id===item?.id)).map(x=>x.id)
 const open=expanded??auto
 const fully=groups.every(x=>open.includes(x.id))
 const rows=graph.nodes.map(rowView)
 const event=ev[cur-1]
 const root=run.trace?.spans.find(s=>s.id===run.trace?.rootId)
 const total=root?.status==="ok"||root?.status==="error"?elapsed(root.durationNs):run.final?run.final.latency===0?"<1 ms":run.final.latency+" ms":""
 const turn=run.final
 const show=(tab:string,focus?:string)=>navigate?.({index:turn?.index||1,tab,focus})
 const move=(n:number)=>{play(false);choose("");fold(null);seek(n>=count?null:Math.max(1,n))}
 const lastRow=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  if(!playing)return
  if(cur>=count){play(false);return}
  const timer=window.setTimeout(()=>{seek(cur+1===count?null:cur+1);choose("")},Math.min(700,Math.max(185,7400/count)))
  return ()=>clearTimeout(timer)
 },[playing,cur,count])
 useEffect(()=>{
  if(!partial&&!item)return
  const box=lastRow.current
  const row=box?.querySelector('[aria-selected="true"]')
  if(!row||!box)return
  const a=row.getBoundingClientRect(),b=box.getBoundingClientRect()
  if(a.bottom>b.bottom)box.scrollTop+=a.bottom-b.bottom+(partial?6:Math.round(box.clientHeight*.25))
  if(a.top<b.top)box.scrollTop-=b.top-a.top+5
 },[partial,chosen,cur,item?.id])
 const title=run.kind==="manual"?t("手动保存","Manual entry"):run.live?t("正在执行","Running"):partial?t("逐事件回看","Event replay"):turn?.report.status==="failed"?t("执行失败","Failed"):t("执行记录","Recorded run")
 const pts=item?.refs||[]
 const ref=pts.length===1?pts[0]:undefined
 useEffect(()=>{
  sync?.(!partial&&chosen&&item?{tree:item.id,trace:item.span?.id,relations:ref,facts:ref}:{})
 },[sync,chosen,item?.id,item?.span?.id,ref,partial])
 const source=turn?.report
 const labels=new Map((source?.evidence||[]).map(f=>[f.id,factName(f)]))
 const togglePlay=()=>{
  if(playing){play(false);return}
  if(cur===count)seek(1)
  choose("");fold(null);play(true)
 }
 return <section className="wr-run" data-view={partial?"progress":"archive"}>
  <header className="wr-run-head">
   <span data-live={run.live}>{run.live?<LoaderCircle size={16}/>:partial?<RotateCcw size={15}/>:<Workflow size={16}/>} {title}</span>
   <small>{run.live?count:cur+(partial?" / "+count:"")}{t(" 个事件"," events")}</small>
   {total&&<strong><Clock3 size={13}/>{total}</strong>}
  </header>
  {count>1&&!run.live&&<div className="wr-transport">
    <button className="wr-play" title={playing?t("暂停回看","Pause replay"):t("按事件顺序回看，非原速","Replay in event order, not real time")} aria-label={playing?t("暂停回看","Pause replay"):t("逐事件回看","Replay events")} onClick={togglePlay}>{playing?<Pause size={13} fill="currentColor"/>:<Play size={13} fill="currentColor"/>}<span>{playing?t("暂停","Pause"):t("回看","Replay")}</span></button>
    <button aria-label={t("上个事件","Previous event")} title={t("上个事件","Previous event")} disabled={cur<=1} onClick={()=>move(cur-1)}><StepBack size={14}/></button>
    <div className="wr-scrub">
     <input type="range" onPointerMove={e=>{
        if(e.pointerType!=="mouse"||e.buttons)return
        const b=e.currentTarget.getBoundingClientRect()
        inspect(Math.max(1,Math.min(count,1+Math.round((e.clientX-b.left)/b.width*(count-1)))))
       }} onPointerLeave={()=>inspect(0)} onPointerDown={()=>inspect(0)} min={1} max={count} value={cur} aria-label={t("查看执行事件","Event position")} aria-valuetext={cur+" / "+count+" · "+eventLabel(event)}
       onChange={e=>move(+e.target.value)}/>
     <div aria-hidden>{ev.map((e,i)=><i key={i} data-state={phaseOf(e)} data-past={i<cur} data-at={cur===i+1} data-hover={preview===i+1}/>)}</div>
    </div>
    <button aria-label={t("下个事件","Next event")} title={t("下个事件","Next event")} disabled={cur>=count} onClick={()=>move(cur+1)}><StepForward size={14}/></button>
    <button aria-label={t("回到结果","Return to result")} title={t("回到结果","Return to result")} disabled={!partial} onClick={()=>move(count)}><ChevronLast size={17}/></button>
  </div>}
  {partial&&<div className="wr-live-label" data-phase={event?phaseOf(event):""}><span>{eventLabel(event)}</span>{run.live?<em>{t("实时接收","Live stream")}</em>:<time>{showTime(event?.receivedAt)} UTC</time>}</div>}
  <div className="wr-run-tools">
   <span>{preview?"#"+preview+" · "+eventLabel(ev[preview-1]):run.mode==="multi"?t("角色与工具","Roles & tools"):run.kind==="sample"?t("样本核对","Sample checks"):run.kind==="delivery_replay"?t("归档核对","Archive checks"):t("按执行阶段分组","By workflow stage")}</span>
   {groups.length>0&&<button onClick={()=>fold(fully?[]:groups.map(g=>g.id))}>{fully?<ChevronsDownUp size={14}/>:<ChevronsUpDown size={14}/>}{fully?t("折叠","Collapse"):t("全部展开","Expand all")}</button>}
  </div>
  <div ref={lastRow} className="wr-tree">
   {rows.length?<TreeView nodes={rows} aria-label={t("Agent 执行树","Agent execution tree")} expandedIds={open} onExpandedChange={fold} selectedId={item?.id}
     onSelect={n=>{choose(n.id);play(false)}}/>:<div className="wr-idle"><Activity size={20}/>{partial?t("等待执行节点","Awaiting execution steps"):t("这轮没有保存执行节点","No recorded steps in this turn")}</div>}
  </div>
  {item&&<section className="wr-current" data-phase={item.phase}>
   <header><PhaseIcon state={item.phase}/><strong>{item.label}</strong><span>{item.phase==="limited"&&item.tool?t("后备数据","Fallback"):phaseLabel(item.phase)}</span></header>
   <div className="wr-current-meta">
    {item.raw&&<code>{item.raw}</code>}
    {item.span?.status==="ok"||item.span?.status==="error"?<time>{elapsed(item.span.durationNs)}</time>:null}
   </div>
   {item.detail&&<p>{item.detail}</p>}
   {item.phase==="error"&&/rag/.test(item.raw)&&<p>{t("背景检索未返回可用资料，单独核对工具证据。","No context returned. Check tool evidence separately.")}</p>}
   {turn&&!partial&&<div className="wr-shortcuts">
    {pts.map(id=><button className="wr-jump" key={id} onClick={()=>show("facts",id)}><b>{id}</b>{labels.get(id)}<ChevronRight size={12}/></button>)}
    {item.span&&<button onClick={()=>show("trace",item.span!.id)}><Route size={13}/>{t("定位 Span","Locate span")}</button>}
    {!!pts.length&&<button onClick={()=>show("relations",pts[0])}><Network size={14}/>{t("查看关联","Connections")}</button>}
   </div>}
   {item.last!==undefined&&turn&&<details><summary>{t("事件原文","Event data")} · {item.last+1}</summary><pre>{JSON.stringify(ev[item.last],null,2)}</pre></details>}
  </section>}
  {partial&&!run.live&&<div className="wr-note">{t("回看按事件顺序播放，耗时以记录为准。","Replay advances by event. Timings are recorded values.")}</div>}
 </section>
}
export function LiveInspection({w,close,onView,tab="tree"}:{w:Waiting,close?:()=>void,tab?:string,onView:(tab:string)=>void}){
 const set=onView
 const run=waitingRun(w)
 return <aside className="ws-inspector wr-incoming">
   <div className="ws-pane-header"><strong>{t("调查工作区","Inspector")}</strong><span>{t("第 "+w.index+" 轮","Turn "+w.index)}</span>
   {close&&<button aria-label={t("关闭工作区","Close inspector")} title={t("关闭工作区","Close inspector")} onClick={close}><X size={17}/></button>}</div>
   <div className="wr-arrive"><button onClick={()=>set("tree")} aria-pressed={tab==="tree"}><Workflow size={15}/>{t("执行树","Run tree")}</button><button onClick={()=>set("trace")} aria-pressed={tab==="trace"}><Route size={15}/>Trace</button></div>
   <div className="ws-pane-body">
    <div className="wr-scope"><span><i/>{asService(w.params.service)||t("通用","General")}</span><span>{w.params.mode==="multi"?t("多 Agent","Multi-agent"):modeName(w.params.selection.kind)}</span></div>
    {tab==="tree"?<RunView run={run}/>:<TracePanel run={run}/>}
   </div>
 </aside>
}
