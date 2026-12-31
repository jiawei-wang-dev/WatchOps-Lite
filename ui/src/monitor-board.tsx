import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { PointerEvent, RefObject } from "react"
import { Slider } from "@/components/arc/slider/slider"
import { Maximize2, Minimize2, ScanLine, GalleryVerticalEnd, ChartNoAxesColumnIncreasing, MoveHorizontal } from "lucide-react"
import { LineChart, type LineChartSeries } from "@/components/arc/line-chart/line-chart"
import { Button } from "@/components/arc/button/button"
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from "@/components/ui/card"
import type { ChartScope, Measure } from "./model"

type ChartProps = { scope: ChartScope; metric: Measure }
const noStart=():number|null=>null
const useFirst=(s:ChartScope)=>useSyncExternalStore(s.subscribe,s.first||noStart)
const number = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2})
const valueOf = (metric: Measure, n: number) => metric.key === "error" ? n.toFixed(2) : number.format(n)
const unitOf = (metric: Measure) => (metric.unit === "%" ? "" : " ") + metric.unit

// Use the same linear samples, active colours and dashed limit as the overview.
// An empty series in Arc would imply zero, so only give it complete sample lines.
function bindMetric(scope: ChartScope, metric: Measure, divisions: number) {
  const { times, rows, zh } = scope
  const measured = rows.length && rows.every(row =>
    row.points.length === times.length && row.points.every(p => Number.isFinite(p[metric.key])))
  const hasLimit = Number.isFinite(metric.limit)
  const exceeds = (v: number) => hasLimit && v >= metric.limit!
  const services = measured ? rows : []
  const series: LineChartSeries[] = services.map((r, i) => ({
    key: r.id, label: r.name,
    color: services.length > 1 ? r.color : r.points.some(p => exceeds(p[metric.key])) ? "var(--danger)" : "var(--accent)",
    area: services.length === 1 && i === 0,
  }))
  if (measured && hasLimit) series.push({
    key: "__limit", label: zh ? "阈值" : "Limit", color: "var(--text-muted)", area: false, dashed: true,
  })
  const data = !measured ? [] : times.map((time, index) => {
    const values = Object.fromEntries(services.map(r => [r.id, r.points[index][metric.key]]))
    if (hasLimit) values.__limit = metric.limit!
    return {key: time, label: time, axisLabel: index % (scope.span/divisions) === 0 ? time : undefined, values}
  })
  // A time span is shaded if any visible service crosses this metric's limit.
  const alerts: {from:number;to:number}[] = []
  if (measured && hasLimit) times.forEach((_, i) => {
    if (!services.some(row => exceeds(row.points[i][metric.key]))) return
    const previous = alerts.at(-1)
    if (previous?.to === i) previous.to++
    else alerts.push({from:i, to:i + 1})
  })
  return {services, series, data, alerts, exceeds, hasLimit}
}
type Source = ReturnType<typeof bindMetric>

// Arc owns the scales, interpolation, paths and hover crosshair. Measure its
// actual line for the pinned dots so no second scale or renderer can drift.
function lineY(line: SVGPathElement, x: number) {
  let left = 0, right = line.getTotalLength()
  for (let i=0; i<20 && right-left>0.025; i++) {
    const middle = (left + right) / 2
    if (line.getPointAtLength(middle).x < x) left = middle
    else right = middle
  }
  return line.getPointAtLength((left + right) / 2).y
}

function Pinned({ scope, source, chart }:{scope:ChartScope, source:Source, chart:RefObject<HTMLElement|null>}) {
  const start=useFirst(scope)
  const track = useRef<HTMLDivElement>(null)
  const point = useSyncExternalStore(scope.subscribe,scope.value)
  const current = useRef(point)
  const paint = useRef<()=>void>(()=>{})
  useLayoutEffect(()=>{
    const plot = chart.current?.querySelector<HTMLElement>('[role="slider"]')
    const layer = track.current
    if (!plot || !layer) return
    let frame = 0
    const sync = () => {
      const width=plot.clientWidth
      if (!width) return
      layer.style.width = width+"px"
      layer.style.height = plot.clientHeight+"px"
      const x = Math.round(width * current.current / scope.span * 10) / 10
      const lines = plot.querySelectorAll<SVGPathElement>('svg g > g > path:last-of-type:not([data-dashed])')
      layer.querySelectorAll<HTMLElement>('[data-dot]').forEach((dot,j)=>{
        const path=lines[j]
        if (!path?.getAttribute("d")) { dot.hidden=true; return }
        dot.style.top = lineY(path,x)+"px"
        dot.hidden=false
      })
    }
    paint.current=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(sync)}
    const observer = new ResizeObserver(paint.current)
    observer.observe(plot)
    paint.current()
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);paint.current=()=>{}}
  },[scope,chart])
  useLayoutEffect(()=>{current.current=point;paint.current()},[point])
  return <div className="wo-chart-locator" ref={track} aria-hidden="true" data-point={point}>
    {source.alerts.map(({from,to})=><span key={from} className="wo-chart-alert" style={{
      left:(from/scope.span*100)+"%",right:(Math.max(0,scope.span-to)/scope.span*100)+"%"
    }}/>)}
    {start!=null&&<span className="wo-chart-band" data-first={start} style={{left:start/scope.span*100+"%",width:(point-start)/scope.span*100+"%"}}/>}
    <span className="wo-chart-hair" style={{left:point/scope.span*100+"%"}}>
      {source.services.map((s,j)=><i key={s.id} data-dot={j} style={{background:source.series[j].color}}/>)}
    </span>
  </div>
}

// Observing a chart does not change the question. Commit a chosen sample on
// tap/release, during horizontal mouse drags or with the native Arc keyboard.
const Trend = memo(function Trend({scope,metric,source,height}: ChartProps & {source:Source,height:number}){
  const chart=useRef<HTMLElement>(null)
  const cursor=useRef<number|null>(null)
  const drag=useRef<number|null>(null)
  const keyboard=useRef(false)
  const mouseDrag=useRef(false)
  const anchor=useRef(0)
  const clamp=(n:number)=>Math.max(0,Math.min(scope.span,n))
  const position=(e:PointerEvent<HTMLDivElement>,el:Element)=>{
   const box=el.getBoundingClientRect()
   return clamp(Math.round((e.clientX-box.left)/box.width*scope.span))
  }
  const commit=(n:number)=>scope.select(clamp(n),scope.first&&clamp(n)!==anchor.current?anchor.current:undefined)
  const { zh }=scope
  const hit=(e:PointerEvent<HTMLDivElement>)=>(e.target as Element).closest<HTMLElement>('[role=slider]')
  const reset=()=>{drag.current=null;keyboard.current=false;mouseDrag.current=false}
  return <div aria-hidden={source.data.length?undefined:true} inert={!source.data.length} className={"wo-chart-stage"+(source.data.length?"":" emptyPlot")}
    onPointerDownCapture={e=>{
      const plot=hit(e)
      if(!plot || !source.data.length || !e.isPrimary || e.button!==0)return
      anchor.current=position(e,plot)
      drag.current=e.pointerId
      mouseDrag.current=e.pointerType==="mouse"
      if(mouseDrag.current)plot.setPointerCapture(e.pointerId)
    }}
    onPointerUpCapture={e=>{
      if (drag.current!==e.pointerId)return
      reset()
      const box=chart.current?.querySelector('[role=slider]')?.getBoundingClientRect()
      if (box?.width) commit(Math.round((e.clientX-box.left)/box.width*scope.span))
    }}
    onLostPointerCapture={reset} onPointerCancelCapture={reset}
    onKeyDownCapture={e=>{
      if(e.key==="Enter" && cursor.current!==null){e.preventDefault();scope.select(cursor.current)}
      if(e.shiftKey&&scope.first&&["ArrowLeft","ArrowRight"].includes(e.key)){
       e.preventDefault();e.stopPropagation()
       const left=scope.first()??scope.value()
       const next=clamp(scope.value()+(e.key==="ArrowRight"?1:-1))
       scope.select(next,left)
       return
      }
      if(e.key==="Escape"&&scope.first?.()!=null)scope.select(scope.value())
      keyboard.current=["ArrowRight","ArrowDown","ArrowUp","ArrowLeft","PageUp","PageDown","Home","End"].includes(e.key)
    }}
    onKeyUpCapture={e=>{
      // Arc's active index does not change when End is already focused at the last sample.
      if (keyboard.current && source.data.length) {
        const position = (e.target as Element).getAttribute("aria-valuenow")
        if (position) scope.select(Number(position)-1)
      }
      reset()
    }} onBlur={reset}>
    <LineChart ref={chart} label={metric.label} height={height} className="wo-arc-plot" curve="linear"
      data={source.data} series={source.series} legend={false}
      categoryLabel={zh?"采样时刻":"Sample"} emptyLabel={scope.emptyLabel}
      formatTick={n=>source.data.length ? number.format(n)+(metric.key==="rate"?"":unitOf(metric)) : ""}
      formatValue={(n,line)=>(line.dashed?number.format(n):valueOf(metric,n))+unitOf(metric)}
      onActiveChange={i=>{
        cursor.current=i
        if(i!==null&&keyboard.current)scope.select(i)
        else if(i!==null&&mouseDrag.current)commit(i)
      }}/>
    {source.data.length>0&&<Pinned scope={scope} source={source} chart={chart}/>}
  </div>
})

function Readings({scope,metric,source}:ChartProps & {source:Source}) {
  const selected=useSyncExternalStore(scope.subscribe,scope.value)
  const first=useFirst(scope)
  const time=first!=null?scope.times[first]+"–"+scope.times[selected]:scope.times[selected]
  const {zh}=scope
  return <CardFooter className="chartLegend">
    {source.services.length ? source.services.map((r,i)=>{
      const n=first!=null?Math.max(...r.points.slice(first,selected+1).map(p=>p[metric.key])):r.points[selected][metric.key]
      const reading=valueOf(metric,n)
      const hint=scope.single ? (zh?"查看项目全部服务":"View all project services") : (zh?"仅查看此服务":"Focus this service")
      return <button key={r.id} type="button" className="seriesEntry" data-signal={"obs:drill:"+r.id}
        title={r.name+" · "+hint} aria-label={r.name+" · "+time+" · "+reading+unitOf(metric)+" · "+hint}>
        <i style={{background:source.series[i].color}} aria-hidden="true"/>
        <span>{r.name}{source.services.length===1 && <small className="wo-chip-time">{time}</small>}</span>
        <strong data-series={i} data-over={source.exceeds(n)}>{reading}</strong>
      </button>
    }) : <span className="seriesEntry wo-no-samples">
      <i aria-hidden="true"/><span>{scope.emptyName||scope.emptyLabel}</span><strong>—</strong>
    </span>}
  </CardFooter>
}

function SelectedTime({scope}:{scope:ChartScope}) {
  const selected = useSyncExternalStore(scope.subscribe,scope.value)
  const first=useFirst(scope)
  return <time className="wo-chart-time">{first!=null?scope.times[first]+"–":""}{scope.times[selected]}</time>
}

function Panel({scope,metric,height,divisions}: ChartProps & {height:number;divisions:number}){
  const source=useMemo(()=>bindMetric(scope,metric,divisions),[scope,metric,divisions])
  const {zoom,zh}=scope
  const expand=(zoom?(zh?"收起图表":"Collapse "):(zh?"放大":"Expand "))+metric.label
  return <Card className="chartPanel" data-key={metric.key}>
    <CardHeader className="wo-chart-heading">
      <CardTitle className="min-w-0"><h2>{metric.label}<small>{metric.unit}</small></h2></CardTitle>
      {source.hasLimit&&<span className="wo-chart-limit"><span>{zh?"阈值":"Limit"}</span>{metric.limit}{unitOf(metric)}</span>}
      {source.services.length>1 && <SelectedTime scope={scope}/>}
      <Button type="button" iconOnly size="sm" variant="ghost" aria-label={expand} title={expand} aria-expanded={!!zoom}
        disabled={!source.services.length&&!zoom} data-signal={"obs:expand:"+metric.key}>
        {zoom?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
      </Button>
    </CardHeader>
    <CardContent className="wo-chart-body"><Trend scope={scope} metric={metric} source={source} height={height}/></CardContent>
    <Readings metric={metric} scope={scope} source={source}/>
  </Card>
}

function SampleControls({scope}:{scope:ChartScope}){
 const {zh,span}=scope
 const end=useSyncExternalStore(scope.subscribe,scope.value)
 const first=useFirst(scope)
 if(!scope.rows.length)return <p className="ws-no-range">{zh?"未接入采集，暂无可供对照的样本。":"No telemetry is connected for this scope."}</p>
 const ranged=first!==null
 const label=ranged?(zh?"选区 · 图例显示峰值":"Selection · peak values"):(zh?"采样时刻":"Sample")
 const fmt=(i:number)=>scope.times[i]||"—"
 const toggle=()=>{
  if(ranged)scope.select(end)
  else if(end===0)scope.select(1,0)
  else scope.select(end,Math.max(0,end-2))
 }
 return <div className="ws-scrub">
   <Slider<number|[number,number]> key={ranged?"interval":"point"} min={0} max={span} step={1} minStepsBetweenThumbs={1}
    className="ws-scrubber" label={label} value={ranged?[first!,end]:end}
    thumbLabels={zh?["起点","终点"]:["Start","End"]} format={fmt}
    onValueChange={v=>Array.isArray(v)?scope.select(v[1],v[0]):scope.select(v)}/>
   <div>
    <Button variant="secondary" className="ws-select-range" size="sm" aria-pressed={ranged} onClick={toggle}
      title={zh?"也可在图中拖动选区，或按 Shift + 左右方向键。":"Or drag within a plot or use Shift and arrow keys."}>
     {ranged?<ScanLine size={15}/>:<MoveHorizontal size={15}/>}{ranged?(zh?"单点":"Point"):(zh?"框选对比":"Interval")}</Button>
    <Button variant="ghost" size="sm" data-signal="peak">{zh?"P95 峰值":"Peak P95"}</Button>
    <Button variant="ghost" size="sm" data-signal="latest">{zh?"最新":"Latest"}</Button>
   </div>
 </div>
}

export function MonitorBoard({scope}:{scope: ChartScope}){
  const grid=useRef<HTMLDivElement>(null)
  const [height,setHeight]=useState(162)
  const [divisions,setDivisions]=useState(1)
  useLayoutEffect(()=>{
    const node=grid.current!
    const plot=node.querySelector<HTMLElement>('[role=slider]')
    const fit=()=>{
      // Fit complete intervals and retain both ends of the time window in Arc's label budget.
      const room=Math.max(2,Math.floor((plot?.clientWidth??0)/76))
      setDivisions([12,6,4,3,2].find(n=>n<room && scope.span%n===0)??1)
      const narrow=node.clientWidth<680
      const multi=scope.rows.length>1
      const target=scope.zoom?Math.max(250,Math.min(580,window.innerHeight-465)):
        narrow?(multi?182:150):Math.max(multi?166:118,Math.min(232,Math.floor((window.innerHeight-593)/2)-(multi?36:0)))
      setHeight(target)
    }
    fit()
    const watcher=new ResizeObserver(fit)
    watcher.observe(node)
    if (plot) watcher.observe(plot)
    window.addEventListener("resize",fit)
    return ()=>{watcher.disconnect();window.removeEventListener("resize",fit)}
  },[scope])
  return <><SampleControls scope={scope}/><div ref={grid} className={"chartGrid"+(scope.zoom?" fullChart":"")}>
    {scope.metrics.map(metric=><Panel key={metric.key} scope={scope} metric={metric} height={height} divisions={divisions}/>)}
  </div></>
}

/** Present the very same Arc instrument on the home screen and in evidence. */
export function SignalTrend({points,times,metric,point,choose,height=120,name,zh}:{
  points:import("./model").Point[],times:string[],metric:Measure,point:number,choose:(i:number)=>void,height?:number,name:string,zh:boolean
}){
 const actions=useRef(choose)
 actions.current=choose
 const coord=useMemo(()=>{
  const watchers=new Set<()=>void>()
  let i=point
  const scope:ChartScope={zh,metrics:[metric],rows:[{id:"service",name,points,color:""}],times,span:times.length-1,
   single:true,emptyName:"",emptyLabel:"—",value:()=>i,subscribe:fn=>{watchers.add(fn);return()=>watchers.delete(fn)},
   select:index=>actions.current(Math.max(0,Math.min(times.length-1,index)))}
  return {scope,source:bindMetric(scope,metric,times.length>16?3:1),update:(next:number)=>{i=next;watchers.forEach(f=>f())}}
 },[metric.key,points,times,name,zh])
 useLayoutEffect(()=>coord.update(point),[point,coord])
 return <Trend scope={coord.scope} metric={metric} height={height} source={coord.source}/>
}
