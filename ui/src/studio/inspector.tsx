import {Workflow,ChartNoAxesGantt} from "lucide-react"
import {fromTurn,buildExecution} from "./run-model"
import {RunView,ScopeLine} from "./run-view"
import {TracePanel} from "./trace-view"
import {Relations} from "./relations"
import { JsonViewer } from "@/components/arc/json-viewer/json-viewer"
import { Timeline, TimelineItem, TimelineHeader, TimelineDate, TimelineIndicator, TimelineSeparator, TimelineTitle, TimelineContent } from "@/components/reui/timeline"
import {useEffect,useState,useMemo,useRef,useCallback} from "react"
import {Activity,ArrowUpRight,ChevronRight,Copy,Clock3,Download,FileText,Layers,Network,BookOpen,ArrowRight,ArrowLeft,FilePenLine,ChevronDown,X} from "lucide-react"
import {Button} from "@/components/arc/button/button"
import {Badge} from "@/components/ui/badge"
import {Tabs,TabsList,TabsTrigger,TabsContent} from "@/components/ui/tabs"
import {Collapsible,CollapsibleContent,CollapsibleTrigger} from "@/components/ui/collapsible"
import {Table,TableHeader,TableBody,TableRow,TableCell,TableHead} from "@/components/ui/table"
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog"
import {Textarea} from "@/components/ui/textarea"
import {SignalTrend} from "../monitor-board"
import {t,tr,factName,api,copy,threadPath,asService,asName,sourceName,zh,clock,board,signal,url,notice,services,type Report,type Turn,type Review,type Fact,type Annotation} from "./api"
import {references} from "./composer"
import {CodexGuide} from "./settings"

export type Panel={index:number,tab:string,focus?:string,refs?:string[],step?:string,from?:Panel,tools?:boolean}
export type Selection={tree?:string,trace?:string,relations?:string,facts?:string,tools?:boolean}
export type Sync=(selection:Selection)=>void
export const tabs=()=>[
 {id:"tree",name:t("执行树","Run tree"),Icon:Workflow},
 {id:"trace",name:"Trace",Icon:ChartNoAxesGantt},
 {id:"relations",name:t("关系图","Links"),Icon:Network},
 {id:"facts",name:t("证据","Evidence"),Icon:BookOpen}
]
export const defaultTab=(turn:Turn)=>turn.report.selection.kind==="manual"?"facts":
 turn.report.selection.kind==="agent"?"tree":
 turn.report.selection.kind==="sample"&&turn.index>1?"facts":"relations"
export type Update=(v:Partial<Annotation>&{ordinal:number})=>void
const facts=(r:Report,ids?:string[])=>r.evidence?.filter(e=>ids===undefined||ids.includes(e.id))||[]
const label=(type:string)=>({
 "alert":t("超限","High"),ok:t("通过","OK"),"reference":t("参考","Reference"),"open":t("待验证","Open"),"supported":t("有支持证据","Supported"),
 "missing":t("缺数据","Missing"),"unsupported":t("暂不支持","Unsupported"),"unknown":t("待核实","Unknown"),"simulation":t("模拟","Mock"),"live":t("观测","Observed"),"outside":t("范围外","Outside"),
 "limited":t("证据不足","Limited"),"verified":t("批次验证通过","Batch verified"),"observed":t("已核对","Checked"),failed:t("失败","Failed"),rejected:t("人工排除","Ruled out"),accepted:t("人工认可","Confirmed")
} as Record<string,string>)[type]||type
export function Status({state}:{state:string}){return state&&state!=='neutral'?<Badge variant="secondary" className="ws-status" data-level={state}>{label(state)}</Badge>:null}
export function Cite({ids,open}:{ids?:string[],open:(id:string)=>void}){return <span className="ws-cite">{ids?.map(id=><button key={id} type="button" data-ref={id} aria-label={t("查看证据 ","View evidence ")+id} onClick={()=>open(id)}>{id}</button>)}</span>}
export function DeltaTable({r,open,compact=false}:{r:Report,open:(id:string)=>void,compact?:boolean}){
 if(!r.diff?.length)return null
 const sample=r.selection.kind==="sample"
 const matched=sample?r.diff.filter(d=>r.refs?.includes(d.ref)):[]
 const lines=compact?(matched.length?matched:r.diff.slice(0,2)):r.diff
 return <Table className="ws-compare">
  <TableHeader><TableRow><TableHead>{t('指标','Metric')}</TableHead>
   <TableHead>{sample?r.baseline||t("基线","Baseline"):t("修复前","Before")}</TableHead>
   <TableHead>{sample?r.focus:t("修复后","After")}</TableHead>
   <TableHead>{t("变化","Change")}</TableHead>
  </TableRow></TableHeader>
  <TableBody>{lines.map(d=>
   <TableRow key={d.key} data-state={d.state} onClick={()=>open(d.ref)}>
    <TableCell><button type="button" title={d.ref}>{tr(d.label)} <ChevronRight size={11}/></button></TableCell>
    <TableCell>{d.before}</TableCell><TableCell>{d.after}</TableCell><TableCell>{d.delta}</TableCell>
   </TableRow>)}</TableBody>
 </Table>
}
export function reportMarkdown(turn:Turn,review:Review){
 const r=turn.report
 return ["# "+tr(r.title),[asName(turn.project),asService(turn.service),sourceName(r),r.window].filter(Boolean).join(' · '),
 t("调查问题","Question")+" · "+turn.question,
 turn.analysis?.state==="ok"&&"## DeepSeek Flash · "+t("模型解读，非观测","Interpretation, not an observation")+"\n\n"+turn.analysis.text,
 tr(r.body)+" "+(r.refs||[]).map(x=>"["+x+"]").join(' '),
 "## "+t("证据","Evidence"),...(r.evidence||[]).map(e=>"* ["+e.id+"] "+factName(e)+" · "+e.value+" ("+e.source+" · "+e.when+")"),
 "## "+t("假设","Hypotheses"),...(r.hypotheses||[]).map(h=>"* "+tr(h.title)+" · "+label(h.state)+" · "+tr(h.why)+" "+(h.refs||[]).join(", ")+(review.verdicts?.[h.id]?" · "+label(review.verdicts[h.id]):"")),
 "## "+t("验证与边界","Verification and scope"),tr(r.verification),tr(r.limits),
 "## "+t("下一步","Next"),tr(r.next),review.note&&"## "+t("人工笔记","Manual notes"),review.note].filter(Boolean).join("\n\n")
}
export function download(turn:Turn,review:Review){
 const a=document.createElement("a")
 const ref=URL.createObjectURL(new Blob([reportMarkdown(turn,review)],{type:"text/markdown;charset=utf-8"}))
 a.href=ref;a.download="WatchOps-"+turn.id+"-"+turn.index+".md";a.click();setTimeout(()=>URL.revokeObjectURL(ref),1500)
}
const factIcon=(kind:string)=>({metrics:Activity,knowledge:BookOpen,logs:FileText,traces:Network,manual:FilePenLine} as Record<string,typeof Activity>)[kind]||Layers

function metricFocus(r:Report, id?:string){
 const key=r.diff?.find(x=>x.ref===(id||r.refs?.[0]))?.key
 if(key)return key
 const fact=r.evidence?.find(e=>e.id===(id||r.refs?.[0]))
 if(fact?.kind==="metrics"){
  try{const k=JSON.parse(fact.raw).metric;if(r.diff?.some(x=>x.key===k))return k as string}catch{}
 }
 return "error"
}
function MiniChart({turn,focus}:{turn:Turn,focus?:string}){
 const r=turn.report
 const metric=metricFocus(r,focus)
 const [cursor,setCursor]=useState(r.selection.point!),[key,setKey]=useState(metric)
 useEffect(()=>{setKey(metric);setCursor(r.selection.point!)},[focus,metric,r.selection.point])
 const times=useMemo(()=>r.series?.map(p=>clock(p.t)),[r])
 if(!r.series||!times)return null
 const m=signal().present().measures.find(x=>x.key===key)!
 const value=r.series[cursor]?.[key]
 return <div className="ws-mini">
  <header><NativeMetric r={r} k={key} select={setKey}/><span>{times[cursor]} <strong>{key==="error"?value.toFixed(2):value}{key==="rate"?t(" 次/s"," req/s"):m.unit}</strong></span></header>
  <SignalTrend points={r.series} times={times} name={asService(turn.service)} metric={{...m,label:tr(r.diff.find(d=>d.key===key)!.label)}} point={cursor} choose={setCursor} zh={zh()} height={102}/>
  <footer>
   {cursor===r.selection.point?<span>{t("选区 ","Selected ")}{r.focus}</span>:<button onClick={()=>setCursor(r.selection.point!)}>{t("回到 ","Back to ")+r.focus}</button>}
   <a href={board(turn,{...r.selection,point:cursor,first:cursor===r.selection.point?r.selection.first:undefined})}>{t("查看四项指标","Open all metrics")}<ArrowUpRight size={13}/></a>
  </footer>
 </div>
}
function NativeMetric({r,k,select}:{r:Report,k:string,select:(key:string)=>void}){
 return <label>{tr(r.diff.find(x=>x.key===k)?.label)}<ChevronDown size={14}/><select value={k} aria-label={t("证据指标","Evidence metric")} onChange={e=>select(e.target.value)}>
 {r.diff.map(x=><option key={x.key} value={x.key}>{tr(x.label)}</option>)}</select></label>
}

export async function reviewTurn(turn:Turn,a:Annotation,patch:Partial<Review>,update:Update){
 try{
 const saved=await api<Review>(threadPath(turn.id)+"/"+turn.index+"/review",turn,{...a.review,...patch})
 update({ordinal:a.ordinal,review:saved})
 return true
 }catch(e){notice((e as Error).message);return false}
}
function RawFact({e}:{e:Fact}){
 let tree:unknown
 if(e.raw?.length<=65536&&/^\s*[\[{]/.test(e.raw)){
  try{tree=JSON.parse(e.raw)}catch{ /* plain-text observation */ }
 }
 if(tree&&typeof tree==="object"){
  return <JsonViewer data={tree} rootName={e.id} label={t("证据原始字段","Evidence fields")} defaultExpandDepth={2} maxHeight={318} searchable={e.raw.length>530} showPath copyable/>
 }
 return <pre>{e.raw}</pre>
}
function FactView({e,selected,open,r,links}:{e:Fact,selected:boolean,open:(s:string)=>void,r:Report,links?:React.ReactNode}){
 const metric=r.selection.kind==="sample"&&r.diff?.find(row=>row.ref===e.id)
 const text=e.raw===e.value
 const Icon=factIcon(e.kind)
 return <Collapsible className="ws-fact" data-short={!!metric} data-eid={e.id} open={selected} onOpenChange={on=>open(on?e.id:"")}>
  <CollapsibleTrigger>
   <div><Icon size={14}/><code>{e.id}</code><strong>{factName(e)}</strong>{metric&&<span className="ws-metric-num">{e.value}</span>}<Status state={e.state}/><ChevronRight size={15}/></div>
   {!metric&&<div className="ws-fact-text">{e.value}</div>}
  </CollapsibleTrigger>
  <CollapsibleContent>
   <div className="ws-raw-head"><span>{e.source} · {e.when}</span><button onClick={()=>copy(e.raw)} title={t("复制","Copy")}><Copy size={14}/></button></div>
   {selected&&links}
   {metric?<><dl className="ws-signal-meta">
     <div><dt>{t("采样窗口","Interval")}</dt><dd>{r.window}</dd></div>
     <div><dt>{t("阈值","Threshold")}</dt><dd>{metric.limit||t("未设置","None")}</dd></div>
     <div><dt>{t("前一时段","Baseline")}</dt><dd>{metric.before}</dd></div>
     <div><dt>{t("变化","Change")}</dt><dd>{metric.delta}</dd></div>
    </dl>
    <details className="ws-raw-fields"><summary>{t("原始采样字段","Raw sample")} · JSON</summary><RawFact e={e}/></details></>:!text&&<RawFact e={e}/>}
  </CollapsibleContent>
 </Collapsible>
}

export function Inspector({turn,turns,annotation,panel,set,close,update}:{turn:Turn,turns:Turn[],annotation:Annotation,panel:Panel,set:(p:Panel)=>void,close:()=>void,update:Update}){
 const r=turn.report
 const [note,draft]=useState(annotation.review.note)
 const [saving,save]=useState(false)
 const [saved,confirm]=useState(false)
 const open=(id:string)=>set({index:turn.index,tab:"facts",focus:id})
 const run=useMemo(()=>fromTurn(turn),[turn])
 // Only an explicitly chosen node follows a tab change. The selected turn
 // owns this cursor, never a global "latest trace" or an array index.
 const anchor=useRef<{screen:Panel,selection:Selection}|null>(null)
 const sync=useCallback<Sync>(selection=>{anchor.current={screen:panel,selection}},[panel])
 const factBranch=useMemo(()=>{
   if(panel.tab!=="facts"||!panel.focus)return
   const matches=buildExecution(run,run.events.length).all.filter(n=>n.tool&&n.refs.includes(panel.focus!))
   return matches.length===1?matches[0]:undefined
 },[panel.tab,panel.focus,run])
 const links=():Selection=>panel.tab==="facts"?{facts:panel.focus,relations:panel.focus,tree:factBranch?.id,trace:factBranch?.span?.id}:
   anchor.current?.screen===panel?anchor.current.selection:{}
 const target=(tab:string)=>({index:turn.index,tab,focus:links()[tab as "trace"|"tree"|"facts"|"relations"],tools:links().tools})
 const navigate=(p:Panel)=>set({...p,from:{...panel,focus:target(panel.tab).focus||panel.focus,tools:links().tools,from:undefined}})
 const back=panel.from
 const previous=back&&tabs().find(k=>k.id===back.tab)
 const returnLink=previous&&<button className="wr-return" onClick={()=>set(back!)}><ArrowLeft size={13}/>{t("返回","Back · ")}{previous.name}</button>
 const here=panel.focus
 const guided=references(services().find(x=>x.id===turn.service&&turn.project===x.project))
 const review=annotation.review
 useEffect(()=>{
  const timer=setTimeout(()=>{
    const node=document.querySelector<HTMLElement>('.ws-pane-body[data-state="active"]')
    if(!node)return
    const row=here&&["facts","hypotheses"].includes(panel.tab)&&[...node.querySelectorAll<HTMLElement>("[data-eid]")].find(el=>el.dataset.eid===here)
    if(!row||panel.refs!==undefined){node.scrollTop=0;return}
    const offset=row.getBoundingClientRect().top-node.getBoundingClientRect().top+node.scrollTop
    const bottom=offset+row.offsetHeight
    node.scrollTop=bottom<=node.clientHeight?0:Math.max(0,offset-12)
  },50);return ()=>clearTimeout(timer)
 },[panel.tab,here,panel.refs,turn.index])
 const patch=async(p:Partial<Review>)=>{
  save(true);const ok=await reviewTurn(turn,annotation,p,update);save(false)
  if(ok)confirm(true)
 }
 const group=facts(r,panel.refs)
 return <section className="ws-inspector">

  <span role="status" className="sr-only">{saved?t("已保存核对结果","Review saved"):""}</span>
  <Tabs value={panel.tab} onValueChange={tab=>set(target(tab))} className="ws-pane-tabs">
   <div className="wr-rail">
    <div className="ws-pane-header">
     <strong>{t("调查工作区","Inspector")}</strong>
     <label className="wr-turn-index">
      <span>{t("第 "+turn.index+" 轮","Turn "+turn.index)}</span>
      {turns.length>1&&<><ChevronDown size={13}/><select value={turn.index} aria-label={t("切换调查轮次","Select turn")} onChange={e=>{
        const target=turns[+e.target.value-1];set({index:target.index,tab:panel.tab})
       }}>{turns.map(x=><option value={x.index} key={x.index}>{t("第 "+x.index+" 轮","Turn "+x.index)+" · "+x.question.slice(0,30)}</option>)}</select></>}
     </label>
     <button title={t("关闭工作区","Close inspector")} aria-label={t("关闭工作区","Close inspector")} onClick={close}><X size={16}/></button>
    </div>
    <TabsList className="wr-aux" variant="line" aria-label={t("复核记录","Review")}>
      {[["hypotheses",t("假设","Causes")],["timeline",t("时间线","Timeline")],["report",t("报告","Report")]].map(([k,l])=>
      <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}
    </TabsList>
   </div>
   <TabsList className="wr-main" variant="line" aria-label={t("调查视图","Investigation views")}>
    {tabs().map(({id,name,Icon})=><TabsTrigger key={id} value={id}><Icon size={15}/>{name}{id==="facts"&&<small>{r.evidence?.length||0}</small>}</TabsTrigger>)}
   </TabsList>
   {returnLink&&<div className="wr-backbar">{returnLink}</div>}
   <TabsContent value="tree" className="ws-pane-body">
    <ScopeLine turn={turn}/><RunView key={here} run={run} initial={here} navigate={navigate} sync={sync}/>
   </TabsContent>
   <TabsContent value="trace" className="ws-pane-body">
    <ScopeLine turn={turn}/><TracePanel key={here} run={run} initial={here} navigate={navigate} sync={sync}/>
   </TabsContent>
   <TabsContent value="relations" className="ws-pane-body">
    <ScopeLine turn={turn}/><Relations key={here} turn={turn} review={review} initial={here} toolsAtOpen={panel.tools} navigate={navigate} sync={sync}/>
   </TabsContent>
   <TabsContent value="facts" className="ws-pane-body">
    <div className="ws-stamp">{asService(turn.service)} · {sourceName(r)}{r.window&&" · "+r.window}</div>
    {panel.refs!==undefined?<button className="ws-back" onClick={()=>open("")}><ArrowLeft size={14}/>{t('显示全部证据','All evidence')}</button>:<>
     <MiniChart turn={turn} focus={here}/>
     <DeltaTable r={r} open={open}/>
     {r.selection.kind==="delivery_replay"&&<a className="ws-back" href="#/replay"><HistoryIcon/>{t("查看逐条消息","Inspect messages")}</a>}
    </>}
    <h4>{panel.step||t("证据原文","Evidence records")}</h4>
    {group.length?group.map(e=><FactView key={e.id} r={r} e={e} selected={here===e.id} open={id=>set({...panel,focus:id})} links={<div className="wr-shortcuts wr-fact-actions">
       <button onClick={()=>navigate(target("relations"))}><Network size={14}/>{t("证据关系","Connections")}</button>
       {factBranch&&<button onClick={()=>navigate(target("tree"))}><Workflow size={14}/>{t("执行节点","Run step")}</button>}
       {factBranch?.span&&<button onClick={()=>navigate(target("trace"))}><ChartNoAxesGantt size={14}/>Trace</button>}
     </div>}/>):<p>{t("本步骤没有证据，不能据此下结论。","This step returned no evidence.")}</p>}
    {turn.response&&<details><summary>{t("Go 原始响应","Raw Go response")}</summary><pre>{JSON.stringify(turn.response,null,2)}</pre></details>}
    {!!turn.events?.length&&<details><summary>{t("执行事件","Events")} · {turn.events.length}</summary><pre>{JSON.stringify(turn.events,null,2)}</pre></details>}
   </TabsContent>
   <TabsContent value="hypotheses" className="ws-pane-body">
    {r.hypotheses?.length?<>{r.hypotheses.map(h=><article key={h.id} data-eid={h.id} data-focus={panel.focus===h.id} className="ws-hypo">
     <header><strong>{tr(h.title)}</strong><Status state={h.state}/></header>
     <p>{tr(h.why)} <Cite ids={h.refs} open={open}/></p>
     <p><span>{t("下一步","Next")} </span>{tr(h.next)}</p>
     <footer>
      {["accepted","rejected"].map(v=><button key={v} disabled={saving} aria-pressed={review.verdicts?.[h.id]===v} onClick={()=>patch({verdicts:{...review.verdicts,[h.id]:review.verdicts?.[h.id]===v?'open':v}})}>{label(v)}</button>)}
     </footer>
    </article>)}<p className="ws-sub">{t("人工标记独立保存，不会覆盖原始观测。","Manual verdicts never replace observations.")}</p></>:<p>{t("这轮没有足够的可归因证据。请补充观测或记录人工判断。","No attributable hypotheses in this turn. Add observations or a note.")}</p>}
    <button className="ws-back" onClick={()=>set({...panel,tab:"report"})}>{t("记录判断","Add a note")}<ArrowRight size={14}/></button>
   </TabsContent>
   <TabsContent value="timeline" className="ws-pane-body">
    <div className="ws-stamp">{sourceName(r)} · {r.window||turn.start.slice(0,19)}</div>
    {r.timeline?.length?<Timeline value={r.timeline.length}>{r.timeline.map((event,i)=><TimelineItem step={i+1} key={i}>
     <TimelineHeader><TimelineDate>{event.at}</TimelineDate><TimelineTitle>{tr(event.label)}</TimelineTitle></TimelineHeader>
     <TimelineIndicator/><TimelineSeparator/>
     {!!event.refs?.length&&<TimelineContent><Cite ids={event.refs} open={open}/></TimelineContent>}
    </TimelineItem>)}</Timeline>:<p>{t("没有可定位的时序记录。","No timestamped events.")}</p>}
    <h4>{t("验证结果","Verification")}</h4><p>{tr(r.verification)}</p>
   </TabsContent>
   <TabsContent value="report" className="ws-pane-body">
    <h3>{tr(r.title)}</h3><p>{tr(r.body)} <Cite ids={r.refs} open={open}/></p>
    <h4>{t("验证范围","Verification")}</h4><p>{tr(r.verification)} {tr(r.limits)}</p>
    <h4>{t("下一步","Next")}</h4><p>{tr(r.next)}</p>
    {guided.length>0&&<><h4>{t("同服务资料 · 仅供参考","Service references")}</h4>
     {guided.slice(0,4).map(x=><a className="ws-reading" key={x.id} href={url(x.kind+"/"+x.id,{project:turn.project,service:turn.service})}><BookOpen size={14}/>{x.title}<ArrowUpRight size={14}/></a>)}</>}
    <h4>{t("复盘笔记","Review notes")}</h4>
    <Textarea maxLength={3000} aria-label={t("复盘笔记","Review notes")} placeholder={t("补充人工判断、变更与验证依据…","Record your findings and verification…")} value={note} onChange={e=>{draft(e.target.value);confirm(false)}}/>
    <div className="ws-row-actions">
     <Button size="sm" variant="secondary" disabled={saving||note===review.note} onClick={()=>patch({note})}>{note===review.note&&(saved||note)?t("已保存","Saved"):t("保存笔记","Save note")}</Button>
     <Button size="sm" variant={review.resolved?'secondary':'primary'} disabled={saving} onClick={()=>patch({note,resolved:!review.resolved})}>{review.resolved?t("重新打开","Reopen"):t("完成复核","Mark reviewed")}</Button>
    </div>
    <div className="ws-row-actions">
     <button onClick={()=>download(turn,review)}><Download size={14}/>{t("导出报告","Export")}</button>
     <button onClick={()=>(window.WatchOpsCatalog as any).studioCase({projectId:turn.project||undefined,serviceId:turn.service||undefined,project:asName(turn.project)||t("通用","General"),title:turn.question.slice(0,100),body:turn.question,type:t("故障调查","Investigation"),review:reportMarkdown(turn,{...review,note}),status:"review"})}><FilePenLine size={14}/>{t("整理为案例","Save as case")}</button>
    </div>
   </TabsContent>
  </Tabs>
 </section>
}
function HistoryIcon(){return <Clock3 size={14}/>}

export function Handoff({turn,annotation,update,close}:{turn:Turn,annotation:Annotation,update:Update,close:()=>void}){
 const [busy,set]=useState(false),[error,err]=useState("")
 const ref=annotation.reference
 const eligible=["simulation","archive","snapshot"].includes(turn.report.source)
 const path=threadPath(turn.id)+"/"+turn.index+"/share"
 const change=async()=>{
  set(true);err("")
  try{
   const result=ref?await api<any>(path,turn,undefined,{method:"DELETE",headers:{"X-WatchOps-Reference":ref}}):await api<{reference:string}>(path,turn,{})
   update({ordinal:annotation.ordinal,reference:result?.reference})
  }catch(e){err((e as Error).message)}
  set(false)
 }
 const prompt=t("使用 watchops MCP 的 get_investigation 读取","Use watchops MCP get_investigation with")+" project="+turn.project+", service="+turn.service+", reference="+ref+t("。用 get_evidence 核对引用。结合当前代码定位可能原因，区分证据与假设，先给出验证方案。","; verify citations with get_evidence. Inspect the code and propose tests before changing it.")
 return <Dialog open onOpenChange={on=>{if(!on)close()}}>
  <DialogContent className="wo-native ws-modal">
   <DialogHeader><DialogTitle>{t("在 Codex 中继续调查","Continue in Codex")}</DialogTitle>
    <DialogDescription>{asName(turn.project)} / {asService(turn.service)} · {t("第 "+turn.index+" 轮","Turn "+turn.index)}</DialogDescription>
   </DialogHeader>
   {eligible?<><p>{t("只读引用包含本轮核验结果、采样与证据。不会分享你的问题、笔记或其他轮次。","Read-only handoff includes this report and its evidence, excluding chat, notes and other turns.")}</p>
    <p>{t("持有引用的本机客户端可读，撤销后无法再读取。已复制的内容不受影响。","Local clients with this reference can read the snapshot until revoked. Copies remain.")}</p>
    {ref&&<pre>{prompt}</pre>}
    <div className="ws-row-actions">{ref&&<Button type="button" size="sm" onClick={()=>copy(prompt)}><Copy size={14}/>{t("复制调查指令","Copy prompt")}</Button>}
    <Button size="sm" variant={ref?"secondary":"primary"} onClick={change} disabled={busy}>{ref?t("撤销引用","Revoke"):t("生成只读引用","Create read-only reference")}</Button></div></>:<p>{t("此轮可能含私有内容，禁止交接。请选择模拟采样或校验过的历史实验。","Handoff requires a verified sample or historical replay. Private turns are excluded.")}</p>}
   {error&&<p role="alert">{error}</p>}
   {eligible&&<CodexGuide compact/>}
  </DialogContent>
 </Dialog>
}
