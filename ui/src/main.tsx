import {initStudio} from "./studio/workspace"
import {createRoot,type Root} from 'react-dom/client'
import {flushSync} from 'react-dom'
import type {ReactNode} from 'react'
import "@/components/arc/foundation.css"
import {SidebarRail} from "@/components/arc/blocks/sidebar-rail/sidebar-rail"
import {Sparkline} from "@/components/charts/sparkline"
import {PromptInput4} from "./prompt"
import {SampleTimeline,Fleet} from "./evidence"
import {Focus} from "./focus"
import {Desk} from "./bench"
import {MonitorBoard} from "./monitor-board"
import {navigate} from "./routes"
import {Clock3} from "lucide-react"
const roots=new Map<Element,Root>()
const $=(s:string)=>document.querySelector(s)
function gc(){
 for(const [el,root] of roots) if(!el.isConnected){root.unmount();roots.delete(el)}
}
function mount(el:Element|null,node:ReactNode){
 if(!el||roots.has(el))return
 const root=createRoot(el)
 roots.set(el,root)
 root.render(node)
}
function hydrate(){
 gc()
 const c=window.WatchSignals.present()
 flushSync(()=>{
  document.querySelectorAll('[data-line-icon="clock"]').forEach(el=>mount(el,<Clock3 size={14}/>))
  document.querySelectorAll<HTMLElement>('.wo-input').forEach(el=>{
   if(!roots.has(el))mount(el,<PromptInput4 {...JSON.parse(el.dataset.opt!)} home={!!el.closest('.wo-main-pair')}/>)
  })
  for(const el of document.querySelectorAll<HTMLElement>('.tab-panel.active:not(.signals-hidden) [data-desk],#signal-workspace:not([hidden]) [data-desk]')){
    const kind=el.dataset.desk!
    const data=window.WatchOpsCatalog.deskData(kind)
    const key=[kind,location.hash,data.zh,data.agent].join(':')
    const root=roots.get(el)??createRoot(el)
    roots.set(el,root)
    root.render(<Desk key={key} kind={kind} data={data}/>)
  }
  const board=window.WatchSignals.chartScope()
  if(board)mount($('#wo-board'),<MonitorBoard scope={board}/>)
  mount($('#wo-focus'),<Focus context={c}/>)
  mount($('#wo-fleet'),<Fleet context={c}/>)
  mount($('#wo-interval'),<SampleTimeline context={c}/>)
  mount($('#wo-ask-strip'),<Focus context={c} detail/>)
  for(const el of document.querySelectorAll<HTMLElement>('[data-wo-spark]')){
    const key=el.dataset.woSpark!
    const row=c.table.find(s=>s.active),m=c.measures.find(m=>m.key===key)
    if(row&&m){
     el.style.color=m.limit&&row.points[c.d.point][key]>=m.limit?'var(--danger)':'var(--accent)'
     mount(el,<Sparkline values={row.points.map(p=>p[key])} width={88} height={22} fit="stretch" strokeClassName="wo-micro-stroke" className="wo-micro"/>)
    }
  }
 })
}
window.WatchUI={hydrate,navigate}
flushSync(()=>mount($('#watch-shell'),<SidebarRail/>))
document.addEventListener('DOMContentLoaded',()=>{
 initStudio()
 window.addEventListener('watchops:languagechange',()=>{
   navigate(document.body.dataset.route||'overview')
   queueMicrotask(hydrate)
 })
 window.addEventListener('hashchange',()=>queueMicrotask(gc))
 hydrate()
})
