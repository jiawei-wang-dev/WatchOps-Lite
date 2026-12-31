import {useEffect,useMemo,useState} from "react"
import {ArrowRight,ChevronDown,ArrowLeft,FolderOpen,AudioLines,ArrowUpRight,Search,ScanLine,History,ChartSpline,Settings2,ChevronsUpDown,Activity,RadioTower,Clock3,Database,FileSearch2,FolderPlus,CircleDot} from "lucide-react"
import {Sheet,SheetContent,SheetTitle,SheetDescription} from "@/components/ui/sheet"
import {ChartNoAxesCombined,SquareActivity} from "lucide-react"
import {SignalTrend} from "../monitor-board"
import {Button} from "@/components/arc/button/button"
import {NativeSelect} from "@/components/ui/native-select"
import {Sparkline} from "@/components/charts/sparkline"
import {Composer} from "./composer"
import {asName,board,param,scope,projects,services,url,t,zh,signal,sampleRange,sampleQuestion,pickFromURL,modeName,type Pick,type Params,type Target} from "./api"

export function Emblem({size=23}:{size?:number}){return <span className="ws-emblem"><AudioLines size={size} strokeWidth={2.45}/></span>}
export function projectLabel(id:string){return id?asName(id):t('全部项目','All projects')}
export function Home({ask,busy,retry,clear,progress,error}:{progress?:React.ReactNode,error?:string,ask:(p:Params)=>void,busy:boolean,retry?:string,clear:()=>void}){
 const s=scope(),d=signal().scopeNow()
 const data=useMemo(()=>signal().present(),[location.hash,zh()])
 const target=d.service
 const inChart=location.hash.startsWith('#/monitoring/')||param("source")==="sample"
 const replay=param("source")==="delivery_replay"
 const baseKind=replay?"delivery_replay":inChart?"sample":target&&!target.demoTelemetry?"manual":"agent"
 const base:Params={...s,selection:inChart?pickFromURL():{kind:baseKind},question:"",minutes:20}
 const row=data.table.find(x=>x.active)
 const [time,at]=useState(inChart?d.point:data.start)
 const prev=row?.points[time-1],p=row?.points[time]
 const [k,metric]=useState("error")
 const m=data.measures.find(x=>x.key===k)!
 const current={...m,label:k==="error"?t("错误率","Errors"):t("P95 时延","P95 latency")}
 const when=data.times[time]
 const archive=services().find(v=>v.capabilities?.includes("delivery_replay")&&(!s.project||s.project===v.project)&&(!s.service||s.service===v.id))
 const runArchive=()=>archive&&ask({service:archive.id,project:archive.project,selection:{kind:"delivery_replay"},question:t("为什么出现重复投递？请对比修复前后的消息与收帧。","Why are there duplicates? Compare delivery before and after the fix."),minutes:20})
 const selected:Pick={kind:"sample",span:d.span,at:d.at,point:time}
 const question=inChart?sampleQuestion(target?.name,base.selection):replay?t("为什么消息重复投递？请对比修复前后。","Why did delivery duplicate? Compare before and after."):d.follow==="timeout"?t("有哪些请求超时的日志？","Check for timeout logs."):d.follow?t("错误率和 P95 有何变化？","How did P95 and error rate change?"):""
 const [show,expand]=useState(false)
 useEffect(()=>{
  const view=()=>expand(true)
  window.addEventListener("wo-signal",view)
  return ()=>window.removeEventListener("wo-signal",view)
 },[])
 const gap=!data.table.length||!row?.points.length
 if(inChart&&(!target||gap)||replay&&(!archive||archive.id!==target?.id))return <Empty/>
 const inspect=()=>p&&ask({project:row.project.id,service:row.id,selection:selected,minutes:20,question:sampleQuestion(row.name,selected)})
 const timeLabel=time===data.start&&p?.severity?(time===0?t("窗口起已异常","Affected at start"):t("异常起点","First breach")):t("选中","Selected")
 const signalLabel=t("运行信号","Service signals")
 const title=inChart?t("从这段信号开始调查","Investigate this interval"):replay?t("核对历史实验","Review an experiment"):t("想排查什么问题？","What should we investigate?")
 return <main className="ws-home">
  <section className="ws-start">
   {progress||<div className="ws-hero"><SquareActivity size={45} strokeWidth={1.45} aria-hidden/><h1>{title}</h1></div>}
  </section>
  <section className="ws-dock">
   {error&&<div role="alert" className="ws-error">{error}</div>}
   {!busy&&<div className="ws-launch">
    {inChart?<div className="ws-suggestions">
     <a href={board(s,base.selection)}><ArrowLeft/>{t("返回选点","Back to charts")}</a>
     <span>{t("模拟采样","Simulation")} · {sampleRange(base.selection)}</span>
    </div>:replay?<a href="#/relayim"><History size={15}/>{t("历史实验 · 查看批次","Archive · See batches")}</a>:p?<div className="ws-clue" data-hot={!!p.severity}>
     <button className="ws-inspect" type="button" title={t("使用此模拟采样调查","Investigate this sample")} onClick={inspect}>
      <span className="ws-clue-id"><Activity size={16}/><b>{row.name}</b> <time>{when}</time></span>
      <span className="ws-clue-stat"><span>{timeLabel}</span><span>{t("错误率","Errors")} {p.error.toFixed(2)}%</span><span>P95 {p.latency} ms</span></span>
      <span className="ws-clue-submit">{p.severity?t("调查异常","Investigate"):t("核对样本","Inspect")} <ArrowRight size={14}/></span>
     </button>
     <button className="ws-show-signal" aria-label={signalLabel} onClick={()=>expand(true)}><ChartNoAxesCombined size={16}/>{t("模拟趋势","Demo chart")}</button>
    </div>:<a className="ws-new-target" href={url("overview/projects",{project:s.project})}><FolderPlus size={16}/>{d.rows.length?t("尚无采样 · 查看服务","No samples · Services"):t("项目还没有服务，添加首个服务","Add your first service")}<ArrowUpRight size={14}/></a>}
   </div>}
   <Composer base={base} onAsk={ask} busy={busy} initial={question} retry={retry} onRetryClear={clear}/>
  </section>
  <Sheet open={show} onOpenChange={expand}>
   <SheetContent className="wo-native ws-signal-sheet" side="right">
    <SheetTitle>{signalLabel}</SheetTitle><SheetDescription>{t("分钟级模拟数据，仅用于本机排查。","Simulated minute readings for local investigation.")}</SheetDescription>
    {p&&(
    <div className="ws-alert" data-hot={!!p.severity}>
     <header>
      <div className="ws-service"><i/><div><strong>{row.name}</strong><span>{row.project.name} · {t("模拟采样","Simulation")}</span></div></div>
      <div className="ws-at"><Clock3 size={13}/>{timeLabel} <b>{when}</b></div>
      <Button size="sm" variant="secondary" disabled={busy} className="ws-inspect" type="button" onClick={inspect}>{p.severity?t('调查异常','Investigate'):t('核对样本','Inspect')}<ArrowRight size={15}/></Button>
     </header>
     <section className="ws-plot">
      <div className="ws-readings">
       {data.measures.filter(m=>['error','latency'].includes(m.key)).map(f=>{
        const value=(n:number)=>f.key==="error"?n.toFixed(2)+"%":n+" ms"
        const danger=p[f.key]>=f.limit!
        return <button key={f.key} aria-pressed={f.key===k} onClick={()=>metric(f.key)} data-hot={danger}>
         <span>{f.key==="error"?t("错误率","Error rate"):t("P95 时延","P95 latency")}</span>
         <strong>{value(p[f.key])}</strong>
         <small>{t("阈值 ","Limit ")}{value(f.limit!)}</small>
        </button>
       })}
      </div>
      <div className="ws-preview"><SignalTrend times={data.times} points={row.points} metric={current} point={time} choose={at} name={row.name} zh={zh()} height={105}/></div>
     </section>
     <footer>
      <span>{time!==data.start?<button onClick={()=>at(data.start)}>{t('回到 ','Back to ')+data.times[data.start]}</button>:p.severity&&prev?t("上一分钟 ","Prior minute ")+prev.error.toFixed(2)+"% · "+prev.latency+" ms":t("点击图表切换时间","Select a point to change time")}</span>
      <a href={row.open(time)}>{t('打开联动看板','Open charts')} <ArrowRight size={14}/></a>
     </footer>
    </div>

    )}
    <div className="ws-option-list">
     <a href={url("live/samples",s)}><RadioTower size={16}/>{t("查看全部服务","All services")}<ArrowUpRight size={14}/></a>
     <a href={url("monitoring/samples",s)}><ChartSpline size={16}/>{t("监控看板","Dashboards")}<ArrowUpRight size={14}/></a>
     {archive&&<button className="ws-demo-replay" type="button" onClick={runArchive}><History size={16}/>{t("历史实验 · 回放重复投递","Historical replay · Duplicate delivery")}<ArrowRight size={14}/></button>}
     <a href={url("library",{project:s.project})}><FileSearch2 size={16}/>{t("查排障手册","Runbooks")}<ArrowUpRight size={14}/></a>
    </div>
   </SheetContent>
  </Sheet>
 </main>
}
export function Empty(){return <div className="ws-empty"><FolderPlus/><div><strong>{t("范围不可用","Scope unavailable")}</strong><p>{t("请重新选择项目与服务。","Select a project and a service.")}</p></div><a href="#/overview">{t("所有项目","All projects")} ↗</a></div>}
