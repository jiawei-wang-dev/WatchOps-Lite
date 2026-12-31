import {useEffect,useState} from "react"
import {ChevronRight,Folder,FolderOpen,Trash2,MessagesSquare,Plus,ArrowUpRight} from "lucide-react"
import {api,history,scope,param,url,threadUrl,asService,projects,emit,t,notice,signal,type Label} from "./studio/api"
import {Collapsible,CollapsibleTrigger,CollapsibleContent} from "@/components/ui/collapsible"
import {useRoute} from "./routes"

export function ConversationList({close}:{close:()=>void}){
 useRoute()
 const p=scope().project
 const [list,set]=useState<{id:string,items:Label[],error?:boolean}>()
 const [more,expand]=useState(false)
 const [closed,toggle]=useState(false)
 const [stamp,refresh]=useState(0)
 useEffect(()=>{
  const changed=()=>refresh(n=>n+1)
  window.addEventListener("hashchange",changed)
  window.addEventListener("wo-list",changed)
  window.addEventListener("wo-conversations",changed)
  return ()=>{
   window.removeEventListener("hashchange",changed)
   window.removeEventListener("wo-list",changed)
   window.removeEventListener("wo-conversations",changed)
  }
 },[])
 useEffect(()=>{
  let alive=true
  if(!signal().scopeNow().invalid)history(p).then(items=>{if(alive)set({items,id:p})}).catch(()=>{if(alive)set({items:[],id:p,error:true})})
  return ()=>{alive=false}
 },[p,stamp])
 const selected=param("investigation")
 useEffect(()=>{expand(false);toggle(false)},[p,selected])
 const current=list?.id===p&&!signal().scopeNow().invalid?list:null
 const available=current?.items||[]
 const items=more?available:available.filter((m,i)=>i<5||m.id===selected)
 const remove=async(m:Label)=>{
  if(!confirm(t("永久删除这次调查、所有轮次、证据和交接引用？","Delete all turns, evidence and handoffs?")))return
  try{
   await api("conversations/"+encodeURIComponent(m.id),m,undefined,{method:"DELETE"})
   if(param("investigation")===m.id)location.hash=url("overview",{project:p})
   emit("list")
  }catch{notice(t("删除失败，请重试","Could not delete. Retry."))}
 }
 return <div className="folio">
   <div className="fo-head"><span>{t("项目会话","Project chats")}</span>
    <a href="#/overview/projects?add=1" aria-label={t("新建项目","New project")} onClick={close}><Plus size={16}/></a>
   </div>
   {[{id:"",name:t("全部项目","All projects")},...projects()].map(x=>{
    const active=p===x.id, Icon=!x.id?MessagesSquare:active?FolderOpen:Folder
    return <Collapsible key={x.id} open={active&&!closed} onOpenChange={on=>{
     if(!active||signal().scopeNow().invalid){location.hash=url("overview",{project:x.id});close()}
     else toggle(!on)
    }}>
     <div className="fo-line" data-current={active}>
      <CollapsibleTrigger className="fo-folder" title={x.name}><ChevronRight size={12}/><Icon size={16}/><span>{x.name}</span></CollapsibleTrigger>
      <a className="fo-create" title={t("在这里新建调查","New investigation")} href={url('overview',{project:x.id})} onClick={close}><Plus size={14}/></a>
     </div>
     <CollapsibleContent className="fo-branch">
      {x.id&&<a className="fo-board" href={url('monitoring/samples',{project:x.id})} onClick={close}>{t("项目看板","Project dashboard")}<ArrowUpRight size={12}/></a>}
      {!x.id&&<span className="fo-general">{t("通用会话","General chats")}</span>}
      {current?.error?<button className="fo-board" onClick={()=>refresh(s=>s+1)}>{t("重试载入","Retry")}</button>:items.map(m=>
       <div className="fo-row" key={m.id} data-current={m.id===selected}>
        <a className="wh-open" aria-current={m.id===selected?"page":undefined} href={threadUrl(m,m.id)} title={m.title} onClick={close}>
         <span>{m.title}</span>
         <small>{m.service&&asService(m.service)+" · "}{m.count}{t(" 轮",m.count===1?" turn":" turns")}</small>
        </a>
        <button className="fo-delete" onClick={()=>void remove(m)} title={t("删除调查","Delete")}><Trash2 size={13}/></button>
       </div>)}
      {current&&!current.error&&!items.length&&<small className="fo-empty">{t("暂无会话","No chats yet")}</small>}
      {available.length>5&&<button className="fo-board" onClick={()=>expand(!more)}>{more?t("收起","Less"):t("全部会话","All chats")+" ("+available.length+")"}</button>}
     </CollapsibleContent>
    </Collapsible>
   })}
 </div>
}
