import {useMemo,useRef,useState} from "react";
import {LineChart} from "@/components/arc/line-chart/line-chart";
import {Button} from "@/components/arc/button/button";
import {Sparkline} from "@/components/charts/sparkline";
import {Card,CardHeader,CardTitle,CardDescription,CardAction,CardContent,CardFooter} from "@/components/ui/card";
import {Badge} from "@/components/ui/badge";
import {ArrowUpRight,ArrowRight} from "lucide-react";
import type {Context} from "./model";

export function Focus({context:c,detail=false}:{context:Context,detail?:boolean}){
 const {d,table,times,start,zh,levels}=c, row=table.find(r=>r.active)??table[0]
 const t=(a:string,b:string)=>zh?a:b
 const [metric,choose]=useState('error')
 const origin=detail?d.point:start
 const [minute,setMinute]=useState(origin)
 const point=row?.points[minute],active=!!point?.severity,atOrigin=minute===origin
 const name=row?.name||d.project?.name||t('暂无服务','No service')
 const from=active&&atOrigin&&start===origin
 const limits=c.measures.filter(m=>['error','latency'].includes(m.key))
 const m=limits.find(x=>x.key===metric)!
 const label=from?(origin===0?t('窗口起已异常 ','Already affected at '):t('异常起点 ','Onset ')):t('选中 ','Selected ')
 const state=point?.severity??3
 const serviceHref=point?row.open(minute):row?row.open(d.point):c.directory
 const unit=metric==='error'?'%':' ms'
 const ticks=useMemo(()=>row?.points.map((p,i)=>({
   key:times[i], label:times[i], axisLabel:times[i],
   values:{metric:p[metric],limit:m.limit}
 }))||[],[row,times,m,metric])
 const lines=useMemo(()=>[
   {key:'metric',label:metric==='error'?t('错误率','Error rate'):'P95',color:ticks.some(p=>p.values.metric>=m.limit!)?'var(--danger)':'var(--accent)',area:true},
   {key:'limit',label:t('阈值','Limit'),dashed:true,area:false,color:'var(--text-muted)'}
 ],[ticks,m,metric,zh])
 const cursor=useRef<number|null>(null),scrubbing=useRef(false)
 const pick=(i:number|null)=>{if(!detail&&i!=null)setMinute(i)}
 const open=()=>{if(point&&!detail)c.verify(row.service,minute);else location.hash=serviceHref}
 return <Card className="home-event h-full gap-4 min-w-0">
  <CardHeader className="items-center">
    <CardTitle className="flex flex-wrap items-center gap-2 min-w-0 text-lg">
      <a className="truncate hover:underline" href={serviceHref} title={name}>{name}</a>
      <Badge variant={state===3?'secondary':'outline'} className={state===3?'':state?'text-orange-800 bg-orange-50 border-orange-200':'text-emerald-800 bg-emerald-50 border-emerald-200'}>{levels[state]}</Badge>
    </CardTitle>
    <CardDescription className="text-xs tabular-nums">
      <span className="wo-event-time">{point?label+times[minute]:t('暂无采样','No readings')}</span>
      {row&&<> · {row.project.name}</>}
    </CardDescription>
    <CardAction>
     <Button type="button" onClick={open} className="wo-verify" variant="secondary" size="sm">
       {detail?t('返回看板','Charts'):point?active?t('核对异常','Inspect'):t('核对信号','Inspect'):row?t('手动排查','Record issue'):t('添加服务','Add service')} <ArrowRight size={14}/>
     </Button>
    </CardAction>
  </CardHeader>
  <CardContent className="wo-focus-content grid gap-3">
    <div className="flex items-center gap-6" role="group" aria-label={t('趋势指标','Trend metric')}>
    {limits.map(k=><button type="button" key={k.key} disabled={!point} className="wo-measure" aria-pressed={k.key===metric} onClick={()=>choose(k.key)}>
      <span className="text-xs text-muted-foreground">{k.key==='error'?t('错误率','Error rate'):t('P95 时延','P95 latency')}</span>
      <span className="flex items-center gap-2 text-2xl font-medium tracking-tight">
      <span>{point?(k.key==='error'?point.error.toFixed(2)+'%':point.latency+' ms'):'—'}</span>
      {point&&<Sparkline values={row.points.map(p=>p[k.key])} width={48} height={21} strokeClassName="wo-micro-stroke"
        fit="stretch" className={point[k.key]>=k.limit!?'text-orange-600':'text-emerald-700'}/>}</span>
    </button>)}
    </div>
    <div className="wo-trend" onPointerDownCapture={ev=>{scrubbing.current=true;if(ev.pointerType==='mouse')pick(cursor.current)}}
      onPointerUpCapture={()=>{pick(cursor.current);scrubbing.current=false}}
      onPointerCancel={()=>{scrubbing.current=false}}
      onKeyDownCapture={ev=>{if(ev.key==='Escape')pick(origin);else if(['Home','End','PageDown','PageUp','ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(ev.key))scrubbing.current=true}}
      onKeyUpCapture={()=>{scrubbing.current=false}} onBlur={()=>{scrubbing.current=false}}>
      <LineChart data={ticks} series={lines} label={name+' · '+lines[0].label} unit={unit}
        categoryLabel={t('采样时刻','Sample')} legend={false} curve="linear" height={116}
        formatTick={n=>n+unit} formatValue={(value,line)=>metric==='error'&&line.key==='metric'?value.toFixed(2):String(value)}
        emptyLabel={row?t('尚未接入采样，可手动记录问题','No samples yet. Record a symptom manually.'):t('添加服务后可记录问题','Add a service to start an investigation.')}
        onActiveChange={i=>{cursor.current=i;if(scrubbing.current)pick(i)}}/>
    </div>
  </CardContent>
  {!detail&&<CardFooter className="mt-auto flex-wrap justify-between gap-2 text-xs">
    {!atOrigin&&point?<button type="button" className="wo-return font-medium" onClick={()=>setMinute(origin)}>{t('回到 ','Back to ')}{times[origin]}</button>:
      <span className="text-muted-foreground">{point?t('虚线为阈值 ','Limit ')+m.limit+unit+t(' · 拖动选点',' · Drag to select'):t('未采集时不判定状态','Status unavailable')}</span>}
    <a className="wo-inline" href={point?row.open(minute):c.directory}>{point?t('打开监控看板','Charts'):t('项目目录','Projects')} <ArrowUpRight size={14}/></a>
   </CardFooter>}
 </Card>
}
