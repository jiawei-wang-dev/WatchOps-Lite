
import {useSyncExternalStore} from "react"
import {Activity01Icon,Settings01Icon,Database01Icon,DashboardSquare01Icon,ServerStack01Icon,Search01Icon,Clock01Icon,Notebook01Icon,LibraryIcon,ChartLineData01Icon,Route01Icon,SourceCodeIcon,BookOpen01Icon,ComputerTerminal01Icon,AiChat02Icon,TestTube01Icon,Invoice01Icon,Task01Icon,Folder01Icon} from "@hugeicons/core-free-icons"
import type {IconSvgElement} from "@hugeicons/react"

type Route={id:string,zh:string,en:string,icon:IconSvgElement,area:string}
const rows:[string,string,string,IconSvgElement,string][]=[
 ["overview","新建调查","New investigation",AiChat02Icon,"overview"],
 ["search","搜索会话","Search chats",Search01Icon,"chat"],
 ["projects","项目与服务","Projects",ServerStack01Icon,"overview"],
 ["sources","现场数据源","Data sources",Database01Icon,"settings"],
 ["settings","设置与接入","Settings",Settings01Icon,"settings"],
 ["live","运行信号","Signals",Activity01Icon,"overview"],
 ["monitoring","监控看板","Monitors",ChartLineData01Icon,"overview"],
 ["chat","调查会话","Investigation",AiChat02Icon,"chat"],
 ["stream","执行轨迹","Activity",Route01Icon,"chat"],
 ["evidence","诊断证据","Evidence",Search01Icon,"chat"],
 ["cases","案例库","Cases",Folder01Icon,"cases"],
 ["investigations","复盘记录","Reviews",Clock01Icon,"cases"],
 ["relayim","归档批次","Batches",Invoice01Icon,"cases"],
 ["replay","逐条证据","Messages",SourceCodeIcon,"cases"],
 ["experiments","实验报告","Reports",TestTube01Icon,"cases"],
 ["library","知识中心","Library",BookOpen01Icon,"library"],
 ["knowledge","检索与记忆","Memory",LibraryIcon,"library"],
 ["eval","评测与反馈","Evaluation",Task01Icon,"library"],
 ["runtime","运行详情","Runtime",ComputerTerminal01Icon,"runtime"]
]
const info:Record<string,Route>=Object.fromEntries(rows.map(([id,zh,en,icon,area])=>[id,{id,zh,en,icon,area}]))
export const translate=(zh:string,en:string)=>lang==='zh'?zh:en
const watchers = new Set<()=>void>()
let lang:'zh'|'en'='zh',current='overview',stamp=''
const subscribe=(fn:()=>void)=>{watchers.add(fn);return ()=>{watchers.delete(fn)}}
export function useRoute(){
 useSyncExternalStore(subscribe,()=>stamp,()=>stamp)
 return current
}
export function listFor(active:string){
 const item=(id:string)=>({id,label:info[id][lang],icon:info[id].icon})
 const pages:Record<string,{title:string,parent?:string}>=Object.fromEntries(rows.map(([id])=>[id,{title:info[id][lang]}]))
 const sections=[
   {id:'start',items:['overview','search'].map(item)},
   {id:'work',items:['projects','monitoring','cases','library','eval','settings'].map(item)}
 ]
 const peers:Record<string,string>={projects:'sources',monitoring:'live',cases:'investigations',library:'knowledge',settings:'runtime'}
 return {sections,pages,peerFor:(id:string)=>peers[id]?item(peers[id]):undefined}
}
export const parentLabels=['排查','复盘','知识与评测','Troubleshooting','Incidents','Knowledge']
export function navigate(name:string){
 const path=location.hash.split('?')[0]
 const dest=name==='overview'&&path==='#/overview/projects'?'projects':
     (name==='live'&&path==='#/live/connected'||name==='settings'&&path==='#/settings/sources')?'sources':name
 if(!info[dest])return
 lang=document.documentElement.lang.startsWith('zh')?'zh':'en'
 current=dest
 document.body.dataset.route=name
 document.body.dataset.stage=location.hash.split('?')[0].split('/')[2]||''
 document.body.dataset.area=info[dest].area
 stamp=dest+'|'+lang+'|'+location.hash
 watchers.forEach(fn=>fn())
}
// The sidebar, the command palette and the settings page must open the same
// scope. Copy only navigation context, never an investigation ID or question.
const paths:Record<string,string>={
 projects:"overview/projects",sources:"settings/sources",settings:"settings",codex:"settings/codex",
 monitoring:"monitoring/samples",live:"live/samples",library:"library",knowledge:"knowledge",
 eval:"eval",investigations:"investigations",cases:"cases"
}
export function workspaceLink(id:string){
 const dest=paths[id]||"overview"
 const from=new URLSearchParams(location.hash.split("?")[1])
 const to=new URLSearchParams()
 if(!location.hash.startsWith("#/live/connected")&&!location.hash.startsWith("#/monitoring/connected")){
  for(const key of ["project","service","span","at","point","first","zoom"]){
   if(id==="projects"&&key!=="project")continue
   for(const value of from.getAll(key))if(value)to.append(key,value)
  }
 }
 return "#/"+dest+(to.size?"?"+to:"")
}
export function selectRoute(id:string){
 if(id==='overview'){window.dispatchEvent(new Event('wo-new'));return}
 if(id==='search'){window.dispatchEvent(new Event('wo-search'));return}
 if(id==='runtime'){document.getElementById('show-context')?.click();return}
 if(paths[id]){location.hash=workspaceLink(id);return}
 if(info[id])window.activateTab(id)
}
export function navData(id:string){
 return {"data-tab":id,...(info[id]?.area===id?{"data-area":id}:{})}
}
// Move the original, live Go controls into Arc's content slots without remounting them.
export const attachActions=(el:HTMLDivElement|null)=>{
 if(!el)return
 const actions=document.querySelector('.mast-actions')
 if(actions&&!el.contains(actions))el.append(actions)
}
export const attachConsole=(el:HTMLDivElement|null)=>{
 if(!el)return
 const app=document.querySelector('.app-shell')
 if(app&&!el.contains(app))el.append(app)
}
