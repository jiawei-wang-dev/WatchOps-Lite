import {StudioHeader} from "./phone"
import {useState,useEffect,useRef,useLayoutEffect} from "react"
import {createRoot} from "react-dom/client"
import {MessageSquare,SquareTerminal} from "lucide-react"
import {workspaceLink,selectRoute} from "../routes"
import {Settings,workspaceTools} from "./settings"
import {CommandDialog,CommandList,CommandEmpty,CommandInput,CommandItem,CommandGroup} from "@/components/ui/command"
import {Button} from "@/components/arc/button/button"
import {Empty,Home,projectLabel} from "./home"
import {Chat,Running,type Waiting} from "./thread"
import {keepSearchOpen,LiveInspection} from "./run-view"
import {Sheet,SheetContent,SheetDescription,SheetTitle} from "@/components/ui/sheet"
import {scope,active,param,signal,url,t,zh,history as listChats,threadUrl,emit,readThread,ask,asService,type Params,type Annotation,type Label,type Thread} from "./api"

declare global{interface Window{WatchStudio:{active:()=>boolean}}}
window.WatchStudio={active}
function Overlays({route}:{route:string}){
 const [kind,set]=useState(""),[text,note]=useState(""),[rows,data]=useState<Label[]>([])
 const p=scope().project
 useEffect(()=>{
  let timer=0
  const settings=()=>{set("");selectRoute("settings")},search=()=>set("search")
  const show=(e:Event)=>{clearTimeout(timer);note((e as CustomEvent).detail);timer=window.setTimeout(()=>note(""),2700)}
  const key=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"){e.preventDefault();search()}}
  window.addEventListener("wo-settings",settings)
  window.addEventListener("wo-search",search)
  window.addEventListener("wo-notice",show)
  window.addEventListener("keydown",key)
  return ()=>{clearTimeout(timer);window.removeEventListener("wo-settings",settings);window.removeEventListener("wo-search",search);window.removeEventListener("wo-notice",show);window.removeEventListener("keydown",key)}
 },[])
 useEffect(()=>{set("");note("");data([])},[route])
 useEffect(()=>{
  if(kind!=="search"||signal().scopeNow().invalid)return
  let keep=true
  listChats(p).then(r=>{if(keep)data(r)}).catch(()=>{if(keep)data([])})
  return ()=>{keep=false}
 },[kind,p])
 const go=(href:string)=>{set("");location.hash=href}
 const links=workspaceTools()
 return <>
  {text&&<div role="status" className="ws-notice">{text}</div>}
  <CommandDialog open={kind==="search"} title={t("搜索会话","Search conversations")} description={projectLabel(p)} onOpenChange={v=>set(v?"search":"")} className="wo-native ws-modal ws-search" showCloseButton={false}>
   <CommandInput placeholder={t("搜索会话或功能","Search chats and commands")+" · "+projectLabel(p)}/>
   <CommandList>
    <CommandEmpty>{t("未找到匹配项","No results")}</CommandEmpty>
    <CommandGroup heading={p?projectLabel(p):t("通用会话","General chats")}>
     {rows.map(m=><CommandItem key={m.id} value={m.title+" "+m.id+" "+m.service} onSelect={()=>go(threadUrl(m,m.id))}><MessageSquare/>{m.title}<small>{asService(m.service)}</small></CommandItem>)}
    </CommandGroup>
    <CommandGroup heading={t("常用功能","Commands")}>
     {links.map(({id,title,Icon})=><CommandItem key={id} value={title+(id==="codex"?" MCP":"")} onSelect={()=>go(workspaceLink(id))}><Icon/>{title}</CommandItem>)}
     <CommandItem value={t("运行详情","Runtime")} onSelect={()=>{set("");requestAnimationFrame(()=>selectRoute("runtime"))}}><SquareTerminal/>{t("运行详情","Runtime")}</CommandItem>
    </CommandGroup>
   </CommandList>
  </CommandDialog>
 </>
}
function Workspace(){
 const id=param("investigation")
 const invalid=signal().scopeNow().invalid||id&&!/^wo-[a-zA-Z0-9_-]{8,90}$/.test(id)
 const [thread,replace]=useState<Thread|null>(null),[waiting,set]=useState<Waiting|null>(null)
 const [failure,fail]=useState(""),[retry,cache]=useState("")
 const alive=useRef(true),running=useRef(false),serial=useRef(0)
 const [wide,width]=useState(false)
 const [liveView,showView]=useState("")
 const viewRef=useRef("")
 const selectView=(view:string)=>{viewRef.current=view;showView(view)}
 useLayoutEffect(()=>{
  if(id)return
  const el=document.getElementById("studio")
  if(!el)return
  const adjust=()=>width(el.clientWidth>=885)
  const observe=new ResizeObserver(adjust)
  observe.observe(el);adjust()
  return ()=>observe.disconnect()
 },[id])
 const route=location.hash
 const valid=()=>alive.current&&location.hash===route
 const load=async()=>{
  const token=++serial.current
  if(!id||invalid)return
  try{
    const row=await readThread(id,scope())
    if(valid()&&token===serial.current){replace(row);fail("")}
  }catch(e){if(valid())fail((e as Error).message)}
 }
 useEffect(()=>{
  alive.current=true
  void load()
  return ()=>{alive.current=false}
 },[])
 const submit=async(params:Params)=>{
  if(running.current)return
  running.current=true
  const start=id||"wo-"+crypto.randomUUID()
  selectView("");fail("");cache("");set({params,index:(thread?.turns.length||0)+1,question:params.question,events:[],model:params.model&&params.selection.kind!=='agent'})
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),60000)
  let canceled=false
  const stop=()=>{if(valid()){canceled=true;ctrl.abort()}}
  // Some requests stay pending while intercepted or waiting for the network.
  // A user stop must settle the composer without waiting for a TCP response.
  const interrupted=new Promise<never>((_,reject)=>ctrl.signal.addEventListener("abort",()=>{
   reject(new Error(t("请求超时。请检查历史或重试。","Timed out. Check history or retry.")))
  },{once:true}))
  window.addEventListener("wo-stop",stop)
  try{
   const task=ask(start,thread?.turns.length||0,params,x=>{
    if(valid()&&!ctrl.signal.aborted)set(v=>v&&({...v,...x}))
   },ctrl.signal)
   await Promise.race([task,interrupted])
   if(!valid())return
   if(!id){
    const dest=threadUrl(params,start)
    const back=params.selection.kind==="sample"?new URLSearchParams(location.hash.split("?")[1]):null
    const link=new URL(dest,location.href)
    if(back||viewRef.current){
     const suffix=new URLSearchParams(link.hash.split("?")[1])
     for(const key of ["back","zoom"])if(back?.get(key))suffix.set(key,back.get(key)!)
     if(viewRef.current)suffix.set("view",viewRef.current)
     link.hash="#/chat?"+suffix
    }
    location.hash=link.hash;return
   }
   const row=await Promise.race([readThread(start,params),interrupted])
   if(valid())replace(row)
  }catch(e){
   if(valid()){cache(params.question);fail(canceled?t("已停止，问题已保留。","Stopped. Your draft has been kept."):ctrl.signal.aborted?t("请求超时。请检查历史或重试。","Timed out. Check history or retry."):(e as Error).message||t("请稍后重试","Try again"))}
  }finally{
   window.removeEventListener("wo-stop",stop);clearTimeout(timeout);running.current=false
   if(valid())set(null)
   emit("list")
  }
 }
 const update=(next:Partial<Annotation>&{ordinal:number})=>replace(old=>old?{...old,annotations:old.annotations.map(a=>a.ordinal===next.ordinal?{...a,...next}:a)}:null)
 if(invalid)return <Empty/>
 if(thread)return <><Chat thread={thread} ask={submit} change={update} retry={retry} clear={()=>cache("")} waiting={waiting} failure={failure} refresh={load}/></>
 if(id)return <div className="ws-placeholder">{failure?<><p role="alert">{failure}</p><Button size="sm" variant="secondary" onClick={load}>{t("重试","Retry")}</Button><a href={url("overview",{project:scope().project})}>{t("新建调查","New investigation")} ↗</a></>:t("读取调查记录…","Reading investigation…")}</div>
 const streaming=waiting&&waiting.params.selection.kind!=="manual"
 return <><StudioHeader/><section className="ws-first" data-live={!!streaming}>
  <Home progress={waiting?<Running {...waiting} inspectLive={wide?undefined:()=>selectView("tree")}/>:null} error={failure} ask={submit} busy={!!waiting} retry={retry} clear={()=>cache("")}/>
  {streaming&&wide&&<LiveInspection w={waiting} onView={selectView} tab={liveView||"tree"}/>}
  {streaming&&!wide&&<Sheet open={!!liveView} onOpenChange={v=>selectView(v?"tree":"")}>
   <SheetContent className="wo-native ws-sheet" side="right" showCloseButton={false} onEscapeKeyDown={keepSearchOpen}>
    <SheetTitle className="sr-only">{t("实时执行","Live execution")}</SheetTitle>
    <SheetDescription className="sr-only">{t("按收到的事件更新","Updates as events arrive")}</SheetDescription>
    <LiveInspection w={waiting} onView={selectView} tab={liveView||"tree"} close={()=>selectView("")}/>
   </SheetContent>
  </Sheet>}
 </section></>
}
export function initStudio(){
 const el=document.getElementById("studio")!,root=createRoot(el)
 const settings=createRoot(document.getElementById("tab-settings")!)
 const state=()=>{
  const enabled=active(),r=location.hash+"|"+zh()
  settings.render(/^#\/settings(?:[/?]|$)/.test(location.hash)?<Settings route={r}/>:null)
  el.hidden=!enabled
  document.body.toggleAttribute("data-studio",enabled)
  root.render(<><Overlays route={r}/>{enabled&&<Workspace key={r}/>}</>)
 }
 const fresh=()=>{
  const d=signal().scopeNow()
  const href=url("overview",d.invalid?{}:{project:d.project?.id,service:d.service?.id})
  if(location.hash===href){document.querySelector<HTMLTextAreaElement>(".ws-text")?.focus();return}
  location.hash=href
 }
 window.addEventListener("hashchange",state)
 window.addEventListener("watchops:languagechange",state)
 window.addEventListener("watchops:workspace-route",state)
 window.addEventListener("wo-new",fresh)
 state()
}
