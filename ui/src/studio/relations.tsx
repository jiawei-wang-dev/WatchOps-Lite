import "@xyflow/react/dist/style.css"
import {memo,useLayoutEffect,useMemo,useRef,useState} from "react"
import {Background,Handle,Position,ReactFlow,type Edge,type Node,type NodeProps} from "@xyflow/react"
import {Activity,ArrowUpRight,BookOpen,Braces,ChevronRight,FileSearch,FileText,GitBranch,Layers3,Network,Route,ShieldQuestion,Workflow} from "lucide-react"
import {factName,t,tr,toolName,type Turn,type Review} from "./api"
import type {Panel,Sync} from "./inspector"
import {buildExecution,fromTurn} from "./run-model"

type Mark={id:string,title:string,sub:string,kind:string,state:string,refs:string[],body:string,next?:string,step?:number,manual?:string}
type PositionNode=Node<{mark:Mark;right:boolean;active:boolean;related:boolean;pick:(id:string)=>void},"record">
const kinds:Record<string,typeof Activity>={metrics:Activity,traces:Route,logs:FileText,knowledge:BookOpen,topology:Network,manual:Braces,answer:Layers3,hypothesis:GitBranch,step:Workflow}
const status=(state:string)=>({
 supported:t("有支持证据","Supported"),unsupported:t("暂不支持","Unsupported"),missing:t("缺数据","Missing"),
 open:t("待验证","Unverified"),ok:t("已核对","Checked"),failed:t("执行失败","Failed"),reference:t("参考","Reference"),
 limited:t("证据不足","Limited"),simulation:t("模拟","Mock"),outside:t("范围外","Out of scope"),
 live:t("现场观测","Observed"),verified:t("批次验证","Verified batch"),observed:t("已核对","Checked"),
 rejected:t("人工排除","Ruled out"),accepted:t("人工认可","Accepted"),alert:t("超限","Breach"),
} as Record<string,string>)[state]||t("待核实","Unknown")

// Only backend references produce edges. Measurements with no citation and
// hypotheses with no evidence are retained without a speculative connection.
export function relationData(turn:Turn,review:Review,byTool:boolean){
 const r=turn.report
 const facts:Mark[]=(r.evidence||[]).map(e=>{
  const d=r.diff?.find(d=>d.ref===e.id)
  const value=r.selection.kind==="sample"&&d?d.after:e.source
  return {id:e.id,title:factName(e),sub:value,kind:e.kind,state:e.state,refs:[],body:e.value,next:e.when}
 })
 const ids=new Set(facts.map(x=>x.id))
 const valid=(refs?:string[])=>[...new Set(refs||[])].filter(id=>ids.has(id))
 const steps:Mark[]=(r.steps||[]).map((s,i)=>({
  id:"tool-"+i,kind:"step",state:s.state,title:tr(s.label)===s.tool?toolName(s.tool):tr(s.label),
  sub:status(s.state),body:s.tool,refs:valid(s.refs),step:i
 }))
 const claims:Mark[]=[{id:"answer",title:t("本轮结论","Finding"),kind:"answer",sub:status(r.status),
    state:r.status,body:tr(r.title),next:tr(r.next),refs:valid(r.refs)},
    ...(r.hypotheses||[]).map(h=>({id:"h-"+h.id,title:tr(h.title),kind:"hypothesis",
      state:h.state,sub:status(h.state),body:tr(h.why),next:tr(h.next),refs:valid(h.refs),manual:review.verdicts?.[h.id]}))]
 return {facts,right:byTool?steps:claims,steps,claims}
}

const EvidenceNode=memo(function EvidenceNode({data}:NodeProps<PositionNode>){
 const {mark:m,right,active,related,pick}=data
 const Icon=kinds[m.kind]||FileSearch
 return <>
  <button type="button" className="wr-node" data-kind={m.kind} data-id={m.id} data-tone={m.state}
     aria-pressed={active} data-related={related} title={m.title+" · "+m.sub} onClick={()=>pick(m.id)}>
    <span className="wr-node-title">{right?<Icon size={13}/>:<b>{m.id}</b>}<strong>{m.title}</strong></span>
    <span className="wr-node-caption">{!right&&<Icon size={11}/>}{right&&<i/>}<span>{m.sub}</span></span>
  </button>
  <Handle type={right?"target":"source"} isConnectable={false} position={right?Position.Left:Position.Right}/>
 </>
})
const nodeTypes={record:EvidenceNode}
const rules={x:0,y:0,zoom:1}
const shape={curvature:0.43}
function positionGraph(items:Mark[],right:boolean,depth:number,width:number,selected:string,neighbors:Set<string>,pick:(id:string)=>void,step:number):PositionNode[]{
 const gap=Math.min(92,Math.max(36,Math.round(width*.19)))
 const col1=Math.floor((width-12-gap)*.45)
 const nodeWidth=right?width-col1-gap-12:col1
 const rowStep=items.length>1?Math.min(step*1.6,(depth-1)*step/(items.length-1)):0
 const shift=(step*(depth-1)-rowStep*(items.length-1))/2
 return items.map((mark,i)=>({
  id:mark.id,type:'record',position:{x:right?width-nodeWidth-6:6,y:Math.round(9+shift+rowStep*i)},
  data:{mark,right,active:mark.id===selected,related:neighbors.has(mark.id),pick},style:{width:nodeWidth,height:step-8},
  width:nodeWidth,height:step-8,draggable:false,connectable:false,selectable:false,focusable:false,
 }))
}
export function Relations({turn,review,initial,toolsAtOpen,navigate,sync}:{sync?:Sync,toolsAtOpen?:boolean,turn:Turn,review:Review,initial?:string,navigate:(p:Panel)=>void}){
 const [tools,change]=useState(toolsAtOpen??(!turn.report.hypotheses?.length&&!!turn.report.steps?.length))
 const [pinned,select]=useState(initial||"")
 const data=useMemo(()=>relationData(turn,review,tools),[turn,review,tools])
 const {facts:all,right}=data
 const [showAll,reveal]=useState(false)
 const cited=new Set(right.flatMap(r=>r.refs))
 const hasSpare=all.length>6&&cited.size>0&&cited.size<all.length
 const canFold=hasSpare&&!showAll&&(!pinned||!all.some(x=>x.id===pinned&&!cited.has(pinned)))
 const facts=canFold?all.filter(m=>cited.has(m.id)):all
 const box=useRef<HTMLDivElement>(null)
 const [width,measure]=useState(0),[step,pitch]=useState(62)
 useLayoutEffect(()=>{
  const host=box.current
  if(!host)return
  const shell=host.closest(".ws-inspector")
  const set=()=>{
   measure(Math.floor(host.clientWidth))
   pitch((shell?.clientHeight||0)<785?53:62)
  }
  const observer=new ResizeObserver(set);observer.observe(host);if(shell)observer.observe(shell);set()
  return ()=>observer.disconnect()
 },[facts.length])
 const go=(tab:string,focus?:string)=>navigate({index:turn.index,tab,focus})
 const primary=right.find(m=>m.refs.length)||right[0]
 const selected=[...facts,...right].find(x=>x.id===pinned)||primary
 const hits=useMemo(()=>right.flatMap(r=>r.refs.map(ref=>({r,ref}))),[right])
 const depth=Math.max(facts.length,right.length)
 const height=depth*step+18
 const focus=selected?.id
 const related=new Set<string>()
 const edges:Edge[]=hits.map(({r,ref})=>{
   const on=ref===focus||r.id===focus
   if(on)related.add(ref===focus?r.id:ref)
   const negative=r.state==="unsupported",pending=r.state==="open"||r.state==="missing"
   const color=negative?"var(--wr-rust)":pending?"var(--wr-gold)":r.kind==="answer"?"var(--wr-blue)":"var(--ws-green)"
   return {id:ref+"-"+r.id,type:"default",source:ref,target:r.id,selectable:false,focusable:false,zIndex:on?4:1,
    pathOptions:shape,style:{stroke:on?color:"var(--wr-line)",strokeWidth:on?2.1:1.3,strokeDasharray:negative||pending?"4 3":undefined,opacity:on?1:.78}}
 })
 const nodes=[...positionGraph(facts,false,depth,width,focus,related,select,step),...positionGraph(right,true,depth,width,focus,related,select,step)]
 const source=facts.find(x=>x.id===focus)
 const tool=source?data.steps.find(x=>x.refs.includes(source.id)):tools?selected:null
 const tree=tool&&buildExecution(fromTurn(turn),turn.events?.length||0)
 const candidates=tool&&tree?.all.filter(b=>b.tool===tool.body&&b.refs.length===tool.refs.length&&b.refs.every(r=>tool.refs.includes(r)))
 const jumping=candidates?.length===1?candidates[0]:undefined
 const showHypothesis=selected?.kind==="hypothesis"
 useLayoutEffect(()=>{
   sync?.({tools,...pinned?{relations:focus,facts:source?.id,tree:jumping?.id,trace:jumping?.span?.id}:{}})
   const host=box.current,position=nodes.find(n=>n.id===focus)?.position.y
   if(!host||position==null)return
   if(!pinned){host.scrollTop=0;return}
   if(position<host.scrollTop||position+step>host.scrollTop+host.clientHeight)
      host.scrollTop=Math.max(0,position-host.clientHeight*.38)
 },[sync,pinned,tools,focus,source?.id,jumping?.id,width,step])
 if(!facts.length)return <div className="wr-gap"><Network size={26}/><h3>{t("这轮没有可关联的证据","No evidence to connect")}</h3>
  <p>{t("仅显示工具和判断明确引用的记录。","Only explicit references appear in this view.")}</p>
  <button className="wr-link" onClick={()=>go("tree")}>{t("核对执行过程","Check execution")}<ArrowUpRight size={13}/></button></div>
 return <div className="wr-relations">
  <header className="wr-filters">
   <div role="group" className="wr-toggle" aria-label={t("查看关联","Connections")}>
    <button aria-pressed={!tools} onClick={()=>{change(false);if(!source)select("")}}>{t("判断依据","Findings")}</button>
    <button aria-pressed={tools} disabled={!data.steps.length} onClick={()=>{change(true);if(!source)select("")}}>{t("取证步骤","Tools")}</button>
   </div>
   {hasSpare?<button className="wr-more" onClick={()=>{reveal(canFold);if(!canFold&&!cited.has(pinned))select("")}}>
     {canFold?t("全部 "+all.length+" 条","All "+all.length):t("仅看有引用的 "+cited.size+" 条","Cited only · "+cited.size)}
     <ChevronRight size={13}/>
    </button>:<small>{facts.length}{t(" 条证据"," records")} · {hits.length}{t(" 个引用"," links")}</small>}
  </header>
  <div className="wr-matrix" data-compact={step<60} ref={box}>
   <div className="wr-net" style={{height}}>
    {width>100&&<ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodesDraggable={false} nodesConnectable={false}
      viewport={rules} minZoom={1} maxZoom={1} panOnDrag={false} panOnScroll={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false}
      preventScrolling={false} elementsSelectable={false} deleteKeyCode={null} selectionKeyCode={null} nodesFocusable={false} edgesFocusable={false}
      onPaneClick={()=>select("")} aria-label={t("证据引用关系图","Evidence references")}>
        <Background gap={14} size={1.2} color="var(--wr-border)"/>
      </ReactFlow>}
   </div>
  </div>
  <div className="wr-legend">{canFold&&<span>{t("已引用 "+facts.length+" / "+all.length,facts.length+" of "+all.length+" cited")}</span>}<span><i/>{t("引用","Cited")}</span><span><i/>{t("待验或反证","Uncertain or counterevidence")}</span><span>{t("连线不代表因果","Links do not imply causes")}</span></div>
  {selected&&<div className="wr-current wr-focus" data-tone={selected.state}>
    <header>{source?<b>{source.id}</b>:<GitBranch size={14}/>}<strong>{selected.title}</strong>
      <span>{source?selected.sub:selected.sub+(selected.manual&&selected.manual!=="open"?" · "+status(selected.manual):"")}</span></header>
    <p>{selected.body}</p>
    {selected.next&&<p className="wr-next">{!source&&<b>{t("下一步","Next")}</b>}{selected.next}</p>}
    <div className="wr-shortcuts">
     {source&&<button onClick={()=>go("facts",source.id)}><Braces size={13}/>{t("证据原文","Source record")}</button>}
     {selected.refs.map(ref=><button key={ref} className="wr-jump" onClick={()=>go("facts",ref)}><b>{ref}</b>{facts.find(f=>f.id===ref)?.title}<ChevronRight size={12}/></button>)}
     {showHypothesis&&<button onClick={()=>go("hypotheses",selected.id.slice(2))}><ShieldQuestion size={13}/>{t("复核假设","Review hypothesis")}</button>}
     {jumping&&<button onClick={()=>go("tree",jumping.id)}><Workflow size={13}/>{t("执行节点","Run step")}</button>}
     {jumping?.span&&<button onClick={()=>go("trace",jumping.span!.id)}><Route size={13}/>Trace</button>}
    </div>
    {source&&<div className="wr-connections">
     {right.filter(m=>m.refs.includes(source.id)).map(m=><button key={m.id} onClick={()=>select(m.id)}>{m.title}<ChevronRight size={12}/></button>)}
     {!related.size&&<span>{t("这条记录未被当前视图中的节点引用。","No direct reference in this view.")}</span>}
    </div>}
   </div>}
 </div>
}
