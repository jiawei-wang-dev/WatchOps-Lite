import {keepSearchOpen,LiveInspection,type Waiting} from "./run-view"
import {elapsed,eventLabel,phaseOf} from "./run-model"
import {Workflow,ChartNoAxesGantt,Network} from "lucide-react"
export type {Waiting} from "./run-view"
import {MessageText} from "./message-text"
import {StudioHeader} from "./phone"
import {ToolCall} from "@/components/arc/tool-call/tool-call"
import {FeedbackActions} from "@/components/arc/response-feedback/response-feedback"
import {CopyButton} from "@/components/arc/copy-button/copy-button"
import {useState,useLayoutEffect,useRef,useEffect} from "react"
import {ChevronDown,ChevronRight,ArrowUpRight,PanelRight,CodeXml,Activity,CheckCircle2,BookOpen,ArrowRight,Undo2,Clock3,ThumbsUp,ThumbsDown,Copy,FileText,FileCheck2,GitBranch,MessageSquarePlus,LoaderCircle,SquareTerminal,ShieldCheck,PlayCircle,Check,Link2,Search,TriangleAlert} from "lucide-react"
import {Conversation,ConversationContent,ConversationScrollButton} from "@/components/ui/conversation"
import {Sources,SourcesContent,SourcesTrigger} from "@/components/ui/sources"
import {Task,TaskItem,TaskTrigger,TaskContent} from "@/components/ui/task"
import {ResizablePanelGroup,ResizablePanel,ResizableHandle} from "@/components/ui/resizable"
import {Sheet,SheetContent,SheetTitle,SheetDescription} from "@/components/ui/sheet"
import {Button} from "@/components/arc/button/button"
import {Composer} from "./composer"
import {Emblem} from "./home"
import {generalAnswer,param,t,tr,factName,asName,asService,sourceName,emit,board,url,toolName,copy,threadUrl,type Turn,type Params,type Thread,type Annotation} from "./api"
import {Inspector,defaultTab,Status,DeltaTable,Cite,reportMarkdown,reviewTurn,Handoff,type Panel,type Update} from "./inspector"

function ModelAnswer({turn,show}:{turn:Turn,show:(id:string)=>void}){
 const reply=turn.analysis
 if(!reply)return null
 if(reply.state!=="ok"||!reply.text)return <p className="ws-model-failed" role="status">
  {reply.state==="blocked"?t("本轮未发送到网关。下方为本地核对结果。","Nothing was sent to the gateway. Local findings below."):
   t("模型没有返回可用内容，已保留本地排查结果。","No model reply available. Local findings are still available.")}
 </p>
 const valid=new Set((turn.report.evidence||[]).map(f=>f.id))
 return <section className="ws-interpret">
  {!generalAnswer(turn)&&<div><span>DeepSeek Flash</span>{t("网关解读 · 以证据为准","Gateway interpretation · Verify sources")}</div>}
  <p>{reply.text.split(/(\[E\d+\])/g).map((part,i)=>{
    const id=part.slice(1,-1)
    if(!/^\[E\d+\]$/.test(part))return part
    return valid.has(id)?<Cite key={i} ids={[id]} open={show}/>:t("〔引用未匹配〕","[unmatched citation]")
  })}</p>
 </section>
}
function Exchange({turn,annotation,open,current,update,show}:{turn:Turn,annotation:Annotation,open:(p:Panel)=>void,current:boolean,update:Update,show:()=>void}){
 const n=turn.index,r=turn.report,general=generalAnswer(turn)
 const root=turn.trace?.spans.find(s=>s.id===turn.trace?.rootId)
 const total=root&&root.status!=="unfinished"?elapsed(root.durationNs):(turn.latency===0?"<1":turn.latency)+" ms"
 const cited=r.selection.kind==="sample"&&r.refs?.length&&r.refs.every(id=>r.diff?.some(d=>d.ref===id))
 const comparison=!!cited&&r.status==="observed"&&r.baseline&&["error","latency"].every(k=>r.diff.some(d=>d.key===k&&r.refs.includes(d.ref)))
 const archiveDetails=r.selection.kind!=="delivery_replay"||r.status==="verified"&&r.refs?.some(id=>r.diff?.some(d=>d.ref===id))
 const ref=(focus:string)=>open({index:n,tab:'facts',focus})
 const view=(tab:string)=>open({index:n,tab})
 const [opened,expand]=useState(-1)
 const selectStep=(i:number)=>{
  expand(i)
  if(i<0)return
  const step=r.steps[i]
  open({index:n,tab:"facts",refs:step.refs||[],step:tr(step.label),focus:step.refs?.[0]})
 }
 const steps=r.steps||[],facts=r.evidence||[],allTips=r.selection.kind==="sample"?[t("CPU 超限了吗？","Did CPU breach?"),t("窗口 P95 峰值？","Peak P95?"),t("是否已恢复？","Has it recovered?")]:
 r.selection.kind==="delivery_replay"?[t("Kafka 有几条记录？","How many Kafka records?"),t("修复如何验证？","How was the fix verified?")]:r.selection.kind==="manual"?[]:[t("那它的日志呢？","What about its logs?"),t("查看慢 Trace","Show slow traces")]
 const tips=allTips.filter(x=>x!==turn.question&&!(x.includes("CPU")&&/cpu/i.test(turn.question)))
 return <article className="ws-turn" data-turn={n}>
  <MessageText text={turn.question}/>
  <div className="ws-by"><Emblem size={16}/><b>WatchOps</b><small>{t("第 "+n+" 轮","Turn "+n)} · {general?"DeepSeek Flash":sourceName(r)}</small>{!general&&<Status state={annotation.review.resolved?"reviewed":r.status}/>}</div>
  {steps.length>0&&<Task className="ws-steps" defaultOpen={current&&param("expand")==="steps"}>
   <TaskTrigger title=""><button type="button" className="ws-open-steps"><ChevronRight size={14}/>{t("执行过程","Execution")} · {steps.length}{t(" 步"," steps")}<small title={t("本轮执行耗时","Execution time")}>{total}</small></button></TaskTrigger>
   <TaskContent>{steps.map((s,i)=>{
     const error=s.state!=="ok"&&s.state!=="success"
     const Icon=/trace|scope|time/.test(s.tool)?Clock3:/compare|diff|hypothes/.test(s.tool)?GitBranch:/knowledge|log/.test(s.tool)?BookOpen:Activity
     const summary=s.refs?.length?String(s.refs.length)+t(" 条证据"," records"):t("范围","Scope")
     return <TaskItem key={i}>
      <ToolCall id={n+"-"+i} tool={{name:s.tool,mark:<Icon size={15}/>}} title={tr(s.label)===s.tool?toolName(s.tool):tr(s.label)}
        status={error?"error":"success"} summary={summary} message={error?tr(s.label):undefined}
        open={opened===i} onOpenChange={on=>selectStep(on?i:-1)}
        renderOutput={()=><div className="ws-step-record">{[asName(turn.project),asService(turn.service),r.window||sourceName(r)].filter(Boolean).join(" / ")} <Cite ids={s.refs} open={ref}/></div>}/>
     </TaskItem>
    })}</TaskContent>
  </Task>}
  {!general&&(!!turn.events?.length||!!turn.trace?.spans?.length||facts.length>0)&&<div className="wr-inline" role="group" aria-label={t("查看本轮调查","Inspect this turn")}>
   {r.selection.kind!=="manual"&&!!turn.events?.length&&<button onClick={()=>view("tree")}><Workflow size={14}/>{t("执行树","Run tree")}</button>}
   {!!turn.trace?.spans?.length&&<button onClick={()=>view("trace")}><ChartNoAxesGantt size={15}/>Trace <small>{turn.trace.spans.length}</small></button>}
   {!!facts.length&&<button onClick={()=>view("relations")}><Network size={14}/>{t("证据关系","Evidence map")}</button>}
  </div>}
  <ModelAnswer turn={turn} show={ref}/>
  {!general&&<>
  <h2>{tr(r.title)} {comparison&&<Cite ids={r.refs} open={ref}/>}</h2>
  {comparison&&r.selection.first!=null&&<p>{t("取两个等长时段内各项指标的分钟峰值。","Comparing per-metric minute peaks over equal periods.")}</p>}
  {!comparison&&tr(r.body)&&<p>{tr(r.body)} <Cite ids={r.refs} open={ref}/></p>}
  {archiveDetails&&!!r.diff?.length&&(r.selection.kind!=="sample"||!!cited)&&<DeltaTable r={r} open={ref} compact/>}
  {archiveDetails&&r.status==="verified"&&tr(r.verification)!==tr(r.body)&&<p className="ws-confirmed"><ShieldCheck size={16}/>{tr(r.verification)}</p>}
  {tr(r.limits)&&<p className="ws-limit">{tr(r.limits)}</p>}
  {tr(r.next)&&<p className="ws-next"><b>{t("下一步","Next step")}</b>{tr(r.next)}</p>}
  </>}
  <div className="ws-choice">
   {facts.length>0&&<Sources className="ws-sources"><SourcesTrigger count={facts.length}><BookOpen size={14}/>{facts.length}{t(" 条证据"," sources")}<ChevronDown size={13}/></SourcesTrigger>
    <SourcesContent>{facts.map(e=><button key={e.id} onClick={()=>ref(e.id)}><code>{e.id}</code><span>{factName(e)} · {e.value}</span><ChevronRight size={14}/></button>)}</SourcesContent>
   </Sources>}
   <div className="ws-inline">
   {r.hypotheses?.length>0&&<button onClick={()=>view("hypotheses")}><GitBranch size={14}/>{t("核对假设","Causes")}</button>}
   <button onClick={()=>view("report")}><FileText size={14}/>{t("调查报告","Report")}</button>
   <button onClick={show} title={t("打开本轮工作区","Open this turn")}><PanelRight size={15}/></button>
   </div>
  </div>
  <FeedbackActions className="ws-feedback" messageId={turn.id+"-"+n}
    leading={<CopyButton variant="plain" iconOnly value={general?turn.analysis!.text!:reportMarkdown(turn,annotation.review)} label={general?t("复制回复","Copy reply"):t("复制报告","Copy report")}/>}
    rating={annotation.review.rating===1?"up":annotation.review.rating===-1?"down":null}
    positiveReasons={[]} negativeReasons={[t("证据不足","Insufficient evidence"),t("归因错误","Incorrect cause"),t("范围不对","Wrong scope"),t("建议不可用","Not actionable")]}
    commentMaxLength={420} commentPlaceholder={t("补充核对意见（可选）","Additional context (optional)")}
    privacyNote={t("仅保存到本机调查记录","Stored in this local investigation only")} thanksMessage={t("已保存到本机","Saved locally")}
    onFeedback={async event=>{
     const rating=event.rating==="up"?1:event.rating==="down"?-1:0
     const feedback=event.stage==="rating"?"":[...event.reasons,event.comment].filter(Boolean).join(" · ")
     if(!await reviewTurn(turn,annotation,{rating,feedback},update))throw new Error("review")
    }}/>
  {current&&!general&&tips.length>0&&<div className="ws-tips">{tips.map(x=><button key={x} onClick={()=>window.dispatchEvent(new CustomEvent("wo-fill",{detail:x}))}>{x}<ArrowUpRight size={13}/></button>)}</div>}
 </article>
}

export function Running({question,events,model,inspectLive}:Waiting&{inspectLive?:()=>void}){
 const recent=events.map((e,i)=>({e,i})).filter(({e})=>e.type.startsWith("agent_step_")||e.type.startsWith("tool_call_")||e.type==="inspection_step"||e.type.startsWith("graph_node_")).slice(-3)
 return <div className="ws-running" role="status">
  <MessageText text={question}/>
  <div className="ws-by"><LoaderCircle size={17}/>{events.at(-1)?.type==="analysis_started"||(!events.length&&model)?t("DeepSeek 正在分析…","Waiting for DeepSeek…"):t("正在核对证据…","Checking evidence…")}</div>
  {events.length>0&&<div className="wr-compact">
   <span>{t("实时接收","Live stream")} · {events.length}</span><b>{eventLabel(events.at(-1))}</b>
  </div>}
  {!!inspectLive&&events.length>0&&<div className="wr-progress-list">
   {recent.map(({e,i})=><div key={i} data-phase={phaseOf(e)}><i/>{eventLabel(e)}</div>)}
   <button type="button" onClick={inspectLive}><Workflow size={15}/>{t("查看实时执行树","Live execution tree")}<ChevronRight size={14}/></button>
  </div>}
 </div>
}
function initialPanel(thread:Thread):Panel{
 const target=thread.turns.find(item=>item.index===Number(param("turn")))||thread.turns.at(-1)!
 const view=param("view")
 const tab=view&&["tree","trace","relations","facts","hypotheses","timeline","report"].includes(view)?view:
  param("expand")==="facts"?"facts":param("expand")==="steps"?"tree":defaultTab(target)
 return {index:target.index,tab}
}
export function Chat({thread,ask,change,retry,clear,waiting,failure,refresh}:{thread:Thread,ask:(p:Params)=>void,change:Update,retry:string,clear:()=>void,waiting:Waiting|null,failure:string,refresh:()=>void}){
 const last=thread.turns.at(-1)!
 const [panel,open]=useState<Panel>(()=>initialPanel(thread))
 const [shown,toggle]=useState(!generalAnswer(last)||!!param("expand")||!!param("view"))
 const [share,hand]=useState(false)
 const [mobile,sheet]=useState(false)
 const [room,setRoom]=useState(false)
 const [streamView,viewLive]=useState("")
 const frame=useRef<HTMLDivElement>(null)
 const index=Math.min(panel.index,last.index)
 const turn=thread.turns[index-1],info=thread.annotations[index-1]
 useLayoutEffect(()=>{
  const fit=()=>setRoom((frame.current?.clientWidth||0)>=885)
  const observer=new ResizeObserver(fit)
  fit();observer.observe(frame.current!);return()=>observer.disconnect()
 },[])
 const initial=useRef(last.index)
 useEffect(()=>{if(waiting)viewLive("")},[!!waiting])
 useEffect(()=>{
  const first=initial.current===last.index
  open(first?initialPanel(thread):{index:last.index,tab:streamView||defaultTab(last)})
  if(first)sheet((!!param("view")||param("expand")==="facts")&&(frame.current?.clientWidth||0)<885)
  viewLive("")
  hand(false)
 },[last.index])
 useLayoutEffect(()=>{
  const handle=requestAnimationFrame(()=>{
   const active=frame.current?.querySelector<HTMLElement>(waiting?".ws-running":`.ws-turn[data-turn="${initial.current===last.index?initialPanel(thread).index:last.index}"]`)
   const scroll=active?.closest<HTMLElement>(".ws-log>div")
   if(scroll&&active)scroll.scrollTop+=active.getBoundingClientRect().top-scroll.getBoundingClientRect().top-18
  })
  return ()=>cancelAnimationFrame(handle)
 },[last.index,!!waiting])
 const updatePanel=(v:Panel)=>{
  open(v)
  if(v.index===panel.index)return
  const article=frame.current?.querySelector<HTMLElement>(`.ws-turn[data-turn="${v.index}"]`)
  const host=article?.closest<HTMLElement>(".ws-log>div")
  if(host&&article)host.scrollTop+=article.getBoundingClientRect().top-host.getBoundingClientRect().top-18
 }
 const inspect=(v:Panel)=>{open(v);if(room)toggle(true);else sheet(true)}
 const close=()=>{sheet(false);if(room)toggle(false)}
 useEffect(()=>{
  const attach=()=>inspect({index:last.index,tab:defaultTab(last)})
  const report=()=>inspect({index:last.index,tab:"report"})
  const send=()=>hand(true)
  window.addEventListener("wo-inspector",attach)
  window.addEventListener("wo-report",report)
  window.addEventListener("wo-handoff",send)
  return ()=>{window.removeEventListener("wo-inspector",attach);window.removeEventListener("wo-report",report);window.removeEventListener("wo-handoff",send)}
 },[last.index,room])
 const pane=waiting&&waiting.params.selection.kind!=="manual"?<LiveInspection w={waiting} close={close} tab={streamView||"tree"} onView={viewLive}/>:<Inspector key={turn.index} turn={turn} turns={thread.turns} annotation={info} panel={panel} set={updatePanel} close={close} update={change}/>
 const s=last.report.selection
 const params={project:last.project,service:last.service}
 const base={...params,selection:s,mode:last.mode,question:"",minutes:last.minutes||20,fixed:last.fixed}
 const pinned=s.kind==="sample"||s.kind==="delivery_replay"
 const title=[asName(last.project),asService(last.service)].filter(Boolean).join(" / ")||t("通用会话","General chat")
 const subtitle=pinned?last.report.window:last.report.selection.kind==="manual"?t("手动记录","Manual entry"):last.fixed?t("固定窗口","Fixed window"):t("每轮近 "+base.minutes+" 分钟","Last "+base.minutes+" min per turn")
 return <main className="ws-chat" ref={frame}>
  <StudioHeader last={last} toolbar={<div className="ws-toolbar">
   <a href={s.kind==="sample"?board(last,s):url("overview",params)} className="ws-context">
    <b>{title}</b>
    <span>{generalAnswer(last)?t("DeepSeek Flash · 本机记录","DeepSeek Flash · Saved locally"):sourceName(last.report)+" · "+subtitle} <ArrowUpRight size={12}/></span>
   </a>
   <div>
    {pinned&&<Button title={t("交接右侧选中的轮次","Share selected turn")} className="ws-handoff" size="sm" variant="secondary" onClick={()=>hand(true)}><CodeXml size={16}/><span className="ws-handoff-prefix">{t("交给 ","Send to ")}</span>Codex</Button>}
    <Button variant="ghost" size="sm" iconOnly aria-label={t("调查工作区","Inspector")} aria-pressed={room?shown:mobile}
     onClick={()=>room?toggle(!shown):sheet(true)}><PanelRight size={17}/></Button>
   </div>
  </div>}/>
  <ResizablePanelGroup orientation="horizontal" className="ws-split">
   <ResizablePanel minSize={room?415:0} id="dialogue">
    <div className="ws-dialogue">
     <Conversation className="ws-log" initial={false} resize="instant">
      <ConversationContent className="ws-transcript">
       {thread.turns.map((x,i)=><Exchange key={x.index} turn={x} annotation={thread.annotations[i]} current={i+1===last.index&&!waiting}
        open={inspect} show={()=>inspect({index:x.index,tab:defaultTab(x)})} update={change}/>)}
       {waiting&&<Running {...waiting} inspectLive={room?undefined:()=>{viewLive("tree");sheet(true)}}/>}
      </ConversationContent>
      <ConversationScrollButton aria-label={t("回到底部","Jump to latest")}/>
     </Conversation>
     <div className="ws-bottom">
      {failure&&<div role="alert">{failure}<button onClick={refresh}>{t('重新载入','Reload')}</button></div>}
      <Composer key={last.index} base={base} onAsk={ask} busy={!!waiting} retry={retry} onRetryClear={clear} turn={last}/>
      <div className="ws-boundary"><span>{pinned?t("固定调查范围","Pinned source"):t("本机 SQLite","Local SQLite")}</span>
       {pinned?<a href={url("chat",{...params,follow:"metrics"})}>{t("另查近期数据","Separate query")} ↗</a>:<button onClick={()=>emit("new")}>{t("新建调查","New investigation")}</button>}</div>
     </div>
    </div>
   </ResizablePanel>
   {room&&shown&&<><ResizableHandle withHandle id="inspector-handle"/><ResizablePanel id="evidence" minSize={357} defaultSize="44%" maxSize="56%">{pane}</ResizablePanel></>}
  </ResizablePanelGroup>
  {!room&&<Sheet open={mobile} onOpenChange={sheet}>
   <SheetContent className="wo-native ws-sheet" side="right" showCloseButton={false} onEscapeKeyDown={keepSearchOpen}>
    <SheetTitle className="sr-only">{t("调查工作区","Inspector")}</SheetTitle>
    <SheetDescription className="sr-only">{t("本轮证据与验证","Evidence and verification")}</SheetDescription>
    {pane}
   </SheetContent>
  </Sheet>}
  {share&&<Handoff turn={turn} annotation={info} update={change} close={()=>hand(false)}/>}
 </main>
}
