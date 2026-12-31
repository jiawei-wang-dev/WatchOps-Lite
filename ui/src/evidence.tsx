import {useMemo} from "react"
import {ArrowRight,Eye,Activity,Clock3,Search,Server} from "lucide-react"
import {ServiceUptime} from "@/components/premium/status-pages/service-uptime"
import {Card,CardHeader,CardTitle,CardDescription,CardContent,CardAction} from "@/components/ui/card"
import {Table,TableHeader,TableBody,TableRow,TableHead,TableCell} from "@/components/ui/table"
import ActivityLogTimeline from "@/components/timeline-block1"
import type {Context} from "./model"

export function SampleTimeline({context:c}:{context:Context}){
 const {d,times,levels,zh}=c,t=(a:string,b:string)=>zh?a:b
 const row=c.table.find(x=>x.active)
 if(!row)return null
 const {points}=row
 const i=d.point,obs=points[i]
 const next=points.findIndex((p,j)=>j>i&&Boolean(p.severity)!==Boolean(obs.severity))
 const idx=[...new Set([i-1,i,next<0?d.span:next])].filter(j=>j>=0&&points[j]).sort((a,b)=>a-b)
 const activities=idx.map(j=>{
   const p=points[j]
   return {date:times[j],href:row.open(j),icon:j<i?Clock3:j===i?Search:Activity, actor:j===i?t('选中采样','Selected'):j<i?t('前一分钟','Previous minute'):j===next?t('状态变化','Status changed'):t('窗口末次采样','Window end'),
     verb:levels[p.severity],rest:'',note:p.error.toFixed(2)+'% · P95 '+p.latency+' ms'}
 })
 return <ActivityLogTimeline title={t('采样时间线','Sample timeline')} caption={t('点击记录可定位到看板','Open a reading in Charts')} source={t('模拟','Sample')} activities={activities}/>
}

export function Fleet({context:c}:{context:Context}){
 const {d,times,levels,zh}=c,t=(a:string,b:string)=>zh?a:b
 const rows=useMemo(()=>[...c.table].sort((a,b)=>(b.points[d.point]?.severity??-1)-(a.points[d.point]?.severity??-1)),[c])
 const services=useMemo(()=>rows.filter(r=>r.points.length).map(r=>({
    id:r.id,
    name:rows.some(q=>q!==r&&q.name===r.name)?r.project.name+' / '+r.name:r.name,
    openIssue:!!r.points[d.point]?.severity,
    uptime:r.points.filter(p=>!p.severity).length/r.points.length*100,
    incidents:r.points.map((p,day)=>({
      day,status:(['up','degraded','outage'] as const)[p.severity],minutes:1,note:t('错误率 ','Errors ')+p.error.toFixed(2)+'% · P95 '+p.latency+' ms'
    }))
 })),[rows])
 const errors=services.filter(s=>s.openIssue).length
 const label=times[d.point]
 const range={days:times.length,end:times.at(-1)!,samples:times,focus:d.point}
 const hint=times.length>31?t('滑动色带 · 点选采样','Scroll · select a sample'):t('点击色带看采样','Select a sample')
 const labels={title:t('服务状态','Service health'),subtitle:times[0]+' – '+range.end+t(' · 正常采样占比',' · Samples within limits'),
   allNormal:t('正常服务 ','Normal ')+services.length,
   someIssues:t('异常 ','Affected ')+errors+t(' · 正常 ',' · Normal ')+(services.length-errors),
   up:levels[0],degraded:levels[1],outage:levels[2],noDowntime:levels[0],minutes:t('每分钟采样','1 min'),
   latest:hint,quiet:hint,track:t('{name} 分钟状态','{name} minute status')}
 return <div className="wo-fleet-grid">
  {services.length?<ServiceUptime services={services} labels={labels} range={range} className="wo-status p-0 [&>div]:max-w-none"
    onPickDay={v=>{if(v){const item=rows.find(x=>x.id===v.service);if(item)location.hash=item.open(v.day)}}}/>:
    <Card><CardHeader><CardTitle>{labels.title}</CardTitle><CardDescription>{t('该范围未接入监控，暂无可用采样。','No readings in this scope.')}</CardDescription></CardHeader>
     <CardContent><a className="wo-inline" href={c.directory}>{t('查看项目目录','Open project directory')}<ArrowRight size={14}/></a></CardContent></Card>}
  <Card className="min-w-0 gap-3">
   <CardHeader className="items-center">
    <CardTitle>{services.length?t('采样读数','Readings')+' · '+label:t('采样读数','Readings')}</CardTitle>
    <CardDescription className="text-xs">{services.length?t('模拟数据，点击服务核对','Simulated · Open a service'):t('暂无采样','No samples')}</CardDescription>
    <CardAction><a className="wo-inline" href={c.live}>{t('运行信号','Signals')}<ArrowRight size={14}/></a></CardAction>
   </CardHeader>
   <CardContent>
   {rows.length?<Table className="wo-readings">
    <TableHeader><TableRow><TableHead>{t('服务','Service')}</TableHead>
      {[t('吞吐量 /s','Rate /s'),t('错误率','Errors'),'P95','CPU'].map(k=><TableHead key={k} className="text-right">{k}</TableHead>)}
    </TableRow></TableHeader>
    <TableBody>{rows.map(row=>{
     const p=row.points[d.point]
     return <TableRow key={row.id}>
       <TableCell><a className="wo-row-title" href={row.open(d.point)} title={row.name+' / '+row.project.name}><span>{row.name}</span>
        <small>{row.project.name}{p?'':' · '+t('未采集','Offline')}</small></a></TableCell>
       {c.measures.map(m=><TableCell key={m.key} className="text-right tabular-nums" data-hit={!!p&&!!m.limit&&p[m.key]>=m.limit}>
        {!p?'—':m.key==='error'?p.error.toFixed(2)+'%':p[m.key]+(m.key==='latency'?' ms':m.key==='usage'?'%':'')}
       </TableCell>)}
     </TableRow>
    })}</TableBody>
   </Table>:<span className="flex items-center gap-2 text-sm text-muted-foreground"><Server size={18}/>{t('还没有服务','No services yet')}</span>}
   </CardContent>
  </Card>
 </div>
}
