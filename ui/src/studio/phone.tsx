import {useSyncExternalStore,useLayoutEffect,useState} from "react"
import {createPortal} from "react-dom"
import {ChevronDown, Ellipsis, SquarePen, Check, PanelRight, CodeXml, CircleHelp, Monitor, Plus, Languages, ArrowUpRight, FileText, Clock3, SlidersHorizontal, Activity, Folder, Search} from "lucide-react"
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger,DropdownMenuSeparator} from "@/components/ui/dropdown-menu"
import {generalAnswer,t,zh,scope,url,board,param,asName,asService,projects,sourceName,emit,type Turn} from "./api"

const phone=window.matchMedia("(max-width:639px)")
const subscribe=(cb:()=>void)=>{phone.addEventListener("change",cb);return()=>phone.removeEventListener("change",cb)}
export const usePhone=()=>useSyncExternalStore(subscribe,()=>phone.matches)

export function StudioHeader({last,toolbar}:{last?:Turn,toolbar?:React.ReactNode}){
 const narrow=usePhone()
 const host=document.getElementById("wo-mobile-heading")
 const s=scope(),selection=last?.report.selection
 const [more,menu]=useState(false)
 useLayoutEffect(()=>{
  if(!narrow)return
  const vv=window.visualViewport,body=document.body
  const fit=()=>{
   if(vv&&vv.scale!==1)return
   body.style.setProperty("--ws-visible",Math.round(vv?.height||window.innerHeight)+"px")
   body.style.setProperty("--ws-top",Math.round(vv?.offsetTop||0)+"px")
  }
  fit();vv?.addEventListener("resize",fit);vv?.addEventListener("scroll",fit);window.addEventListener("resize",fit)
  return ()=>{vv?.removeEventListener("resize",fit);vv?.removeEventListener("scroll",fit);window.removeEventListener("resize",fit);body.style.removeProperty("--ws-visible");body.style.removeProperty("--ws-top")}
 },[narrow])
 if(!host)return null
 const title=last?asService(s.service)||t("通用会话","General"):s.project?asName(s.project):"WatchOps"
 const sub=last?generalAnswer(last)?"DeepSeek Flash":sourceName(last.report)+(selection?.kind==="sample"?" · "+last.report.window:""):""
 const pinned=selection?.kind==="sample"||selection?.kind==="delivery_replay"
 const link=selection?.kind==="sample"?board(s,selection):url("monitoring/samples",s)
 const run=(fn:()=>void)=>{menu(false);requestAnimationFrame(fn)}
 return createPortal(<>
  {narrow?<><DropdownMenu>
   <DropdownMenuTrigger aria-label={t("切换项目","Switch project")} className="ws-ph-title">
    <span><b>{title}<ChevronDown size={14}/></b>{sub&&<small>{sub}</small>}</span>
   </DropdownMenuTrigger>
   <DropdownMenuContent align="start" className="ws-menu">
    {[{id:"",name:t("全部项目","All projects")},...projects()].map(p=>
      <DropdownMenuItem key={p.id} onSelect={()=>location.hash=url("overview",{project:p.id})}>
        <Folder/>{p.name}{s.project===p.id&&<Check/>}
      </DropdownMenuItem>)}
    <DropdownMenuSeparator/>
    <DropdownMenuItem onSelect={()=>location.hash=url("overview/projects",{project:s.project})}><Plus/>{t("管理项目","Manage projects")}</DropdownMenuItem>
   </DropdownMenuContent>
  </DropdownMenu>
  <button type="button" className="ws-ph-action" aria-label={t("新建调查","New investigation")} onClick={()=>emit("new")}><SquarePen size={21}/></button>
  {last&&<button type="button" className="ws-ph-action" aria-label={t("调查工作区","Inspector")} onClick={()=>emit("inspector")}><PanelRight size={21}/></button>}
  </>:toolbar||<button type="button" className="ws-ph-action" aria-label={t("查看运行信号","View signals")} title={t("运行信号","Service signals")} onClick={()=>emit("signal")}><PanelRight size={18}/></button>}
  <DropdownMenu open={more} onOpenChange={menu}>
   <DropdownMenuTrigger className="ws-ph-action" aria-label={t("更多操作","More actions")}><Ellipsis size={23}/></DropdownMenuTrigger>
   <DropdownMenuContent align="end" className="ws-menu">
    {last&&<DropdownMenuItem onSelect={()=>run(()=>emit('report'))}><FileText/>{t("本轮报告","Turn report")}</DropdownMenuItem>}
    {pinned&&narrow&&<DropdownMenuItem onSelect={()=>run(()=>emit("handoff"))}><CodeXml/>{t("交给 Codex","Send to Codex")}</DropdownMenuItem>}
    {pinned&&<DropdownMenuItem onSelect={()=>location.hash=url("chat",{...s,follow:"metrics"})}><Clock3/>{t("另查近期数据","Separate query")}</DropdownMenuItem>}
    <DropdownMenuItem onSelect={()=>location.hash=link}><Activity/>{selection?.kind==="sample"?t("返回联动看板","Back to charts"):t("监控看板","Dashboards")}</DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>run(()=>emit("search"))}><Search/>{t("搜索会话","Search chats")}</DropdownMenuItem>
    <DropdownMenuSeparator/>
    <DropdownMenuItem onSelect={()=>document.querySelector<HTMLButtonElement>('.mast-actions [data-lang="'+(zh()?'en':'zh')+'"]')?.click()}><Languages/>{t("English","中文")}</DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>window.open("/demo","_blank","noopener,noreferrer")}><Monitor/>{t("离线演示","Offline demo")}<ArrowUpRight/></DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>run(()=>emit("settings"))}><SlidersHorizontal/>{t("设置与接入","Settings")}</DropdownMenuItem>
   </DropdownMenuContent>
  </DropdownMenu>
 </>,host)
}
