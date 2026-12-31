import {AgentComposer} from "@/components/application/agent-chat/agent-composer"
import {EmojiPicker} from "@/components/arc/emoji-picker/emoji-picker"
import {Smile, CirclePlus, Maximize2, Minimize2, Scissors, SendHorizontal, CornerDownLeft, Command as Cmd, Bold, Italic, Code2, Quote, List, ClipboardPaste, Copy, Layers} from "lucide-react"
import {useLiftMenu, type Panel, StripButton, MenuRow} from "./message-tools"
import {usePhone} from "./phone"
import {FolderOpen, Bot, Square, PencilLine} from "lucide-react"
import {emit} from "./api"
import {useEffect,useRef,useState,useLayoutEffect,useMemo} from "react"
import {ChevronDown,Paperclip,Clock3,SquareTerminal,AtSign,Server,Slash} from "lucide-react"
import {PromptInput,PromptInputBody,PromptInputTextarea,PromptInputFooter,PromptInputTools,PromptInputSubmit} from "@/components/ui/prompt-input"
import {NativeSelect} from "@/components/ui/native-select"
import {Command,CommandList,CommandItem,CommandGroup,CommandEmpty} from "@/components/ui/command"
import {useModelReady,t,scope,url,asName,asService,modeName,notice,projects,services,signal,param,sampleRange,board,type Params,type Target,type Turn,type Kind} from "./api"

// Drafts are view-local. Only a deliberate scope choice can move an unscoped draft.
const draft=new Map<string,string>()
const draftKey=(owner:string,project:string,service:string,k:Kind,range="")=>JSON.stringify([owner,project,service,k,range])
let transition:{hash:string,minutes:number,mode:string,tools:boolean}|undefined
const options=()=>[
 {token:"/compare",value:t("对比异常前后的错误率与 P95，发生了什么变化？","Compare the errors and P95 against the previous interval.")},
 {token:"/logs",value:t("有哪些日志能证明上游超时？","Do logs confirm upstream timeouts?")},
 {token:"/trace",value:t("分析慢 Trace，定位调用瓶颈。","Analyze a slow trace to locate the bottleneck.")},
 {token:"/metrics",value:t("错误率和处理时延有什么变化？","How did error rate and latency change?")},
 {token:"/verify",value:t("是否已恢复？有哪些修复验证证据？","Has it recovered? Verify the fix.")},
 {token:"/runbook",value:t("检索服务排障手册。","Find the service runbook.")},
]
// An explicit service name can bind a new question. Never guess between duplicate names.
function mentionedServices(text:string){
 const tokens=new Set(text.toLowerCase().match(/[a-z0-9_-]+/g))
 return services().filter(v=>[v.id,v.name,v.catalogKey].some(n=>!!n&&tokens.has(n.toLowerCase())))
}

export function references(target?:Target):{title:string,id:string,kind:string}[]{
 if(!target)return []
 return ((window.WatchOpsCatalog as any).studioItems?.()||[]).filter((x:any)=>x.serviceId?x.serviceId===target.id&&x.projectId===target.project:
  target.catalogKey&&x.project?.toLowerCase()===target.catalogKey?.toLowerCase())
}

export function Composer({base,onAsk,busy,turn,initial="",retry,onRetryClear}:{base:Params,onAsk:(p:Params)=>void,busy:boolean,turn?:Turn,initial?:string,retry?:string,onRetryClear?:()=>void}){
 const follow=!!turn
 const phone=usePhone()
 const nextForm=!follow&&transition?.hash===location.hash?transition:undefined
 const [panel,open]=useState<Panel>(nextForm?.tools?"add":"")
 const adding=panel==="add"
 const showTools=(on:boolean)=>open(on?"add":"")
 const [expanded,expand]=useState(false)
 const [sendRule,rule]=useState(()=>{try{return localStorage.getItem("wo-submit-v1")||"auto"}catch{return "auto"}})
 const modifier=sendRule==="shortcut"||sendRule==="auto"&&phone&&matchMedia("(pointer:coarse)").matches
 const [stopping,setStopping]=useState(false)
 useEffect(()=>{if(!busy)setStopping(false)},[busy])
 const service=base.service,[kind,setKind]=useState<Kind>(base.selection.kind)
 const [minutes,setMinutes]=useState(nextForm?.minutes??base.minutes),[mode,setMode]=useState(nextForm?.mode||base.mode||'single')
 const p=base.project
 const target=services().find(s=>s.id===service&&s.project===p)
 const project=target?.project||p
 const list=services().filter(s=>!p||s.project===p)
 const pick=kind===base.selection.kind?base.selection:{kind}
 const selected=kind==="sample"||kind==="delivery_replay"
 const ready=useModelReady()
 const [external,enable]=useState(()=>turn?.analysis?.state==="ok")
 const available=ready&&kind!=="manual"&&(!p||!!list.length)
 const using=available&&external&&mode!=="multi"
 const selectMode=(value:string)=>{
   enable(value==="model")
   setMode(value==="multi"?"multi":"single")
 }
 const draftID=draftKey(turn?.id||"new",project,service,kind,sampleRange(pick))
 const [q,setQ]=useState(()=>draft.get(draftID)??initial)
 const [menu,setMenu]=useState(false)
 const text=useRef<HTMLTextAreaElement>(null)
 const file=useRef<HTMLInputElement>(null)
 const caret=useRef<[number,number]|null>(null)
 useLayoutEffect(()=>{
   if(!caret.current||!text.current)return
   const [start,end]=caret.current
   caret.current=null
   text.current.focus({preventScroll:true})
   text.current.setSelectionRange(start,end)
 })
 useLayoutEffect(()=>{
  const input=text.current
  if(!input||!phone||CSS.supports("field-sizing","content"))return
  input.style.height="auto"
  input.style.height=input.scrollHeight+"px"
 },[q,phone])
 useLayoutEffect(()=>{
  transition=undefined
  if(nextForm&&!adding)text.current?.focus({preventScroll:true})
 },[])
 const change=(s:string)=>{setQ(s);draft.set(draftID,s);if(retry)onRetryClear?.()}
 const focus=()=>requestAnimationFrame(()=>text.current?.focus())
 useEffect(()=>{
   const on=(ev:Event)=>{change((ev as CustomEvent).detail);focus()}
   window.addEventListener("wo-fill",on)
   return ()=>window.removeEventListener("wo-fill",on)
 },[draftID,retry])
 // Restore the submitted text before the failure message paints. An in-progress
 // edit belongs to the user and takes priority over automatic restoration.
 useLayoutEffect(()=>{
  if(retry&&!draft.has(draftID)){
   setQ(retry)
   draft.set(draftID,retry)
  }
 },[retry,draftID])
 const matches=useMemo(()=>mentionedServices(q),[q])
 const identified=!follow&&!target&&!selected&&matches.length===1&&matches[0].capabilities?.includes("agent")&&(!p||p===matches[0].project)?matches[0]:undefined
 const conflict=kind!=="manual"&&matches.length>0&&(!!target&&!matches.some(x=>x.id===target.id&&x.project===target.project)||!target&&!!p&&!matches.some(x=>x.project===p))
 const missing=!target&&!!p&&!identified
 const setTarget=(id:string,mention?:string)=>{
  if(follow||selected)return
  if(id===service){if(mention!=null)change(mention);setMenu(false);focus();return}
  const next=list.find(s=>s.id===id)
  if(id&&!next)return
  const cap=!next||next.capabilities?.includes("agent")?"agent":"manual"
  const destination=draftKey("new",next?.project||p,id,cap)
  const hand=mention??(q===initial?"":q)
  // Switching away from a bound service never carries its question to a new one.
  if(!service&&hand.trim()&&!draft.has(destination)){
   draft.set(destination,hand)
   draft.delete(draftID)
  }else if(mention!=null)draft.set(draftID,mention)
  const hash=url("overview",{project:next?.project||p,service:id})
  transition={hash,minutes,mode,tools:adding}
  location.hash=hash
 }
 const selectKind=(k:Kind)=>{
   if(k===kind)return
   const key=draftKey("new",project,service,k)
   const value=draft.get(key)??(q===initial?"":q)
   if(value)draft.set(key,value)
   enable(false);setKind(k);setQ(value);setMenu(false)
   if(!adding)focus()
 }
 const submit=()=>{
   if(busy)return
   if(conflict){notice(t("问题中提到其他服务，请切换范围再查。","This question names another service. Switch scope first."));return}
   if(!follow&&!target&&matches.length>1){notice(t("请先指定要调查的服务。","Choose a service to investigate."));if(phone)showTools(true);return}
   if(!list.length&&p){location.hash=url("overview/projects",{project:p});return}
   if(missing){
    if(phone)showTools(true)
    else{notice(t("请选择要调查的服务","Choose a service to investigate"));document.querySelector<HTMLSelectElement>(".ws-location .ws-chooser select")?.focus()}
    return
   }
   if(!q.trim()){focus();return}
   if(q.length>2000){notice(t("最多 2000 个字符","Maximum 2000 characters"));return}
   if(using&&/(?:\bsk-[a-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bbearer[ \t]+[a-z0-9._~+/=-]{6,}|(?:access[-_ ]?token|password|api[-_ ]?key|authorization|secret|cookie|密码|密钥)["' ]*[:=：])/i.test(q)){
    notice(t("可能含凭据，请先脱敏。未发送。","Remove credentials first. Nothing was sent."));return
   }
   draft.delete(draftID);setQ("");setMenu(false);open("");expand(false)
   onAsk({service:identified?.id||service,project:identified?.project||project,question:q.trim(),minutes,selection:pick,model:using,mode,fixed:base.fixed})
 }
 const at=q.match(/(?:^|\s)([@/])([^\s@/]*)$/)
 const popup=!!at&&menu&&!panel
 const choices=at?.[1]==='@'?
   [...(follow||selected?[]:list.map(s=>({token:"@"+s.name,value:asName(s.project),id:s.id}))),
   ...references(target).map(c=>({token:"@"+c.title,value:c.kind==="cases"?t("案例","Case"):t("手册","Runbook"),id:""}))]:
   options().map(o=>({...o,id:""}))
 const filtered=choices.filter(x=>(x.token+x.value).toLowerCase().includes((at?.[2]||"").toLowerCase())).slice(0,7)
 const [highlight,mark]=useState(0)
 const choose=(el:typeof choices[number])=>{
   if(!el)return
   const prefix=q.slice(0,q.length-(at?.[2].length||0)-1)
   if(el.id){setTarget(el.id,prefix);return}
   else change(prefix+(at?.[1]==="@"?el.token+" ":el.value))
   setMenu(false);focus()
 }
 const selectList=(symbol:string)=>{change(q+(q&&!q.endsWith(" ")?" ":"")+symbol);setMenu(true);mark(0);focus()}
 const attach=async(f:File)=>{
  if(!f)return
  if(!/\.(log|txt|json|csv|md)$/i.test(f.name)||f.size>12000){notice(t("请选择小于 12 KB 的脱敏文本。","Select redacted text under 12 KB."));return}
  const value=(await f.text()).replace(/\0/g,"")
  if(!text.current||text.current.value!==q)return
  if(value.length+q.length>1980){notice(t("文本过长，请截取关键段落。","Paste a shorter excerpt."));return}
  enable(false)
  change(q+"\n"+value);focus()
 }
 const stop=()=>{if(!stopping){setStopping(true);emit("stop")}}
 const keys=(e:React.KeyboardEvent<HTMLTextAreaElement>)=>{
   if(e.keyCode===229||e.nativeEvent.isComposing){if(e.key==="Enter"&&!e.nativeEvent.isComposing)e.preventDefault();return}
   if(e.key==="Escape"){if(panel||popup){e.preventDefault();open("");setMenu(false)}else if(expanded)expand(false);return}
   if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&e.key.toLowerCase()==="u"){e.preventDefault();pickFile();return}
   if((e.metaKey||e.ctrlKey)&&["b","i"].includes(e.key.toLowerCase())){e.preventDefault();markText(e.key.toLowerCase()==="b"?"**":"*");return}
   if(panel&&["ArrowUp","ArrowDown","Enter","Tab"].includes(e.key)){
     const list=frame.current?.querySelector<HTMLElement>("[cmdk-root]")
     if(list){e.preventDefault();list.focus({preventScroll:true});return}
   }
   if(popup&&filtered.length){
    if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();mark((highlight+(e.key==="ArrowDown"?1:-1)+filtered.length)%filtered.length)}
    if(["Enter","Tab"].includes(e.key)){e.preventDefault();choose(filtered[highlight])}
   }
   if(e.key==="Enter"&&!e.defaultPrevented&&!e.shiftKey){
    if(e.metaKey||e.ctrlKey||!modifier){
      e.preventDefault();submit()
    }else if(!(phone&&matchMedia("(pointer:coarse)").matches)){
      e.preventDefault();insert("\n")
    }
   }
 }
 const hint=selected?modeName(kind)+(kind==="sample"?" · "+sampleRange(pick):""):follow?modeName(kind):t("Go 诊断","Go Agent")
 const controls=<>     {!follow&&!selected?<label className="ws-chooser"><Server size={15}/>
       <NativeSelect aria-label={t("选择服务","Service")} size="sm" disabled={busy||!list.length} value={service} onChange={e=>setTarget(e.target.value)}>
        <option value="">{identified?identified.name:p?t("选择服务","Service"):t("自动识别","Auto-detect")}</option>
        {list.map(x=><option value={x.id} key={x.id}>{x.name}{!p&&list.some(v=>v.id!==x.id&&v.name===x.name)?" · "+asName(x.project):""}</option>)}
       </NativeSelect></label>:<span className="ws-bound"><Server size={14}/>{asService(service)||t("通用","General")}</span>}
     {kind==="agent"&&!base.fixed?<label className="ws-chooser"><Clock3 size={15}/>
       <NativeSelect aria-label={t("查询时长","Duration")} size="sm" disabled={busy} value={minutes} onChange={e=>setMinutes(+e.target.value)}>
        {[5,15,20,30,60].map(n=><option value={n} key={n}>{t("近 "+n+" 分钟",n+" min")}</option>)}
       </NativeSelect></label>:<span className="ws-bound">{hint}</span>}
</>
 const optionsModel=[
  {value:"single",name:kind==="agent"?t("Go 诊断","Go Agent"):t("本地核对","Local")},
  ...(available?[{value:"model",name:"DeepSeek Flash"}]:[]),
  ...(kind==="agent"&&(!follow||turn?.mode==="multi")?[{value:"multi",name:t("多 Agent 协作","Multi-agent")}]:[])
 ]
 const activeModel=using?"model":mode==="multi"?"multi":"single"
 const engine=using?"DeepSeek":mode==="multi"?"Multi Agent":optionsModel[0].name
 const frame=useLiftMenu(panel||(popup?"suggest":""),()=>{open("");setMenu(false)})
 // Keep pointer use in the editor. On keyboard activation, put arrow
 // navigation in cmdk even when the tooltip trigger is replaced.
 const enterMenu=useRef(false)
 useLayoutEffect(()=>{
   if(panel&&enterMenu.current){
     frame.current?.querySelector<HTMLElement>("#ws-above-input [cmdk-root]")?.focus({preventScroll:true})
   }
   enterMenu.current=false
 },[panel])
 const toggle=(key:Panel,keyboard=false)=>{
  enterMenu.current=keyboard||(!phone&&document.activeElement!==text.current)
  setMenu(false)
  open(panel===key?"":key)
 }
 const chooseEngine=(id:string)=>{selectMode(id);open("");focus()}
 const pickFile=()=>{open("");file.current?.click()}
 const range=()=>{
  const el=text.current,a=el?.selectionStart??q.length,b=el?.selectionEnd??a
  return {a,b,selection:q.slice(a,b)}
 }
 const insert=(value:string,lo=value.length,hi=lo)=>{
  const {a,b}=range()
  const next=q.slice(0,a)+value+q.slice(b)
  if(next.length>2000){notice(t("文本过长，请截取关键片段。","Please select a shorter excerpt."));return}
  caret.current=[a+lo,a+hi]
  change(next)
  open("");setMenu(false)
 }
 const markText=(mark:string)=>{
  const {selection}=range()
  if(mark==="> "||mark==="- "){
   const prefix=range().a&&q[range().a-1]!=="\n"?"\n":""
   insert(prefix+mark+selection.replace(/\n/g,"\n"+mark))
  }else{
   const head=mark==="```"?"```\n":mark,tail=mark==="```"?"\n```":mark
   insert(head+selection+tail,head.length,head.length+selection.length)
  }
 }
 const clip=async (op:string)=>{
  const {selection}=range()
  if(op==="copyAll"&&!q){notice(t("没有可复制的文字","Nothing to copy"));return}
  if(op!=="paste"&&op!=="copyAll"&&!selection){notice(t("先在输入框中选中一段文字。","Select some text first."));return}
  try{
   if(op==="paste"){
    const str=await navigator.clipboard.readText()
    if(!text.current||text.current.value!==q)return
    if(!str){notice(t("剪贴板没有文字","No clipboard text"));return}
    enable(false);insert((q?"\n":"")+"```\n"+str.trim()+"\n```")
   }else{
    await navigator.clipboard.writeText(op==="copyAll"?q:selection)
    if(op==="cut"&&text.current?.value===q)insert("")
    else {open("");focus();notice(t("已复制","Copied"))}
   }
  }catch{notice(t("无法访问剪贴板，请使用系统快捷键。","Use your system clipboard shortcut."))}
 }
 const stretch=()=>{open("");expand(!expanded);focus()}
 const mention=()=>{open("");selectList("@")}
 const onText=(s:string)=>{change(s);setMenu(true);mark(0);open("")}
 const icon=(id:Panel,title:string,child:React.ReactNode,klass="")=><StripButton active={panel===id} className={klass} title={title} disabled={busy} onClick={key=>toggle(id,key)}>{child}</StripButton>
 const formatTool=icon("format",t("文字格式","Formatting"),<span className="ws-aa">Aa</span>,"ws-format-toggle")
 const faceTool=icon("emoji",t("表情","Emoji"),<Smile/>,"ws-emoji-toggle")
 const expandTool=<StripButton title={expanded?t("收起输入框","Collapse editor"):t("展开输入框","Expand editor")} className="ws-expand" onClick={stretch} disabled={busy}>{expanded?<Minimize2/>:<Maximize2/>}</StripButton>
 const mentionTool=<StripButton className="ws-tool-mention" title={t("引用服务或资料","Mention service or document")} onClick={mention} disabled={busy}><AtSign/></StripButton>
 const tools=<>
   {formatTool}
   {faceTool}
   {mentionTool}
   {icon("clip",t("剪贴板","Clipboard"),<><Scissors/><ChevronDown className="ws-cut-mark"/></>,"ws-clip-toggle")}
   {icon("add",t("添加上下文","Add context"),<CirclePlus/>,"ws-plus")}
   {expandTool}
 </>
 const sendOptions=icon("send",t("发送选项","Send options"),<ChevronDown/>,"ws-send-options")
 const placement=follow?t("继续追问","Ask a follow-up"):kind==="manual"?t("记录现场情况","Add an observation"):selected?t("询问这组证据","Ask about this evidence"):t("询问 WatchOps","Ask WatchOps")
 const modelList=<CommandGroup heading={t("诊断方式","Diagnosis mode")}>
  {optionsModel.map(x=><MenuRow key={x.value} checked={x.value===activeModel} onPick={()=>chooseEngine(x.value)}
    className={x.value==="model"?"ws-model-select":""}
    icon={x.value==="model"?<Bot/>:x.value==="multi"?<Layers/>:<SquareTerminal/>} label={x.name}
    hint={x.value==="model"?t("网关接收问题、证据摘要及前两轮模型问答","Question, summary & last two model exchanges go to the gateway"):x.value==="multi"?t("分工核对","Parallel review"):t("仅本机","Local only")}/>)}
 </CommandGroup>
 const shortcut=navigator.platform.toLowerCase().includes("mac")?"⌘":"Ctrl"
 const pickRule=(value:string)=>{rule(value);try{localStorage.setItem("wo-submit-v1",value)}catch{}open("");focus()}
 const sheet=panel&&<div id="ws-above-input" role="region" data-kind={panel} className="ws-up-menu" aria-label={t("输入工具","Composer tools")}>
  {panel==="emoji"?<EmojiPicker storageKey={null} label={t("表情","Emoji")} searchPlaceholder={t("搜索表情 · 英文关键词","Search emoji")}
    autoFocus={!phone} onSelect={s=>insert(s.emoji)}/>:<>
    {panel==="add"&&<div className="ws-pocket">
      {icon("format",t("文字格式","Formatting"),<><span className="ws-aa">Aa</span><span>{t("格式","Format")}</span></>,"ws-format-toggle")}
      {icon("emoji",t("表情","Emoji"),<><Smile/><span>{t("表情","Emoji")}</span></>,"ws-emoji-toggle")}
      {icon("clip",t("剪贴板","Clipboard"),<><Scissors/><span>{t("剪贴板","Clipboard")}</span></>,"ws-clip-toggle")}
      <StripButton title={expanded?t("收起输入框","Collapse editor"):t("展开输入框","Expand editor")} className="ws-expand" onClick={stretch} disabled={busy}>
       {expanded?<Minimize2/>:<Maximize2/>}<span>{expanded?t("收起","Shrink"):t("展开","Expand")}</span>
      </StripButton>
    </div>}
    {panel==="add"&&phone&&<div className="ws-tool-config">
      {!list.length&&p?<a href={url("overview/projects",{project:p})}><CirclePlus size={16}/>{t("添加服务","Add a service")}</a>:controls}
    </div>}
    <Command shouldFilter={false} loop tabIndex={0} label={t("选项","Options")}>
     <CommandList>
      {panel==="add"&&<CommandGroup heading={t("添加","Add")}>
        <MenuRow onPick={pickFile} icon={<Paperclip/>} label={t("插入脱敏文本","Insert redacted text")} keycap={phone?"":shortcut+" U"} hint={t("日志、CSV、JSON 等","Log, CSV, JSON…")}/>
        <MenuRow onPick={mention} icon={<AtSign/>} label={t("引用服务或资料","Mention service or document")} keycap="@"/>
        <MenuRow onPick={()=>{open("");selectList("/")}} icon={<Slash/>} label={t("快捷问题","Shortcuts")} keycap="/"/>
        {!follow&&!selected&&service&&target?.demoTelemetry&&<MenuRow icon={<PencilLine/>} label={kind==="manual"?t("使用本机排查","Use local agent"):t("改为手动记录","Record manually")} onPick={()=>{selectKind(kind==="manual"?"agent":"manual");open("")}}/>}
      </CommandGroup>}
      {(panel==="model"||panel==="add"&&optionsModel.length>1)&&modelList}
      {panel==="format"&&<CommandGroup heading={t("文字格式","Text format")}>
       <MenuRow icon={<Bold/>} label={t("加粗","Bold")} onPick={()=>markText("**")} keycap={shortcut+" B"}/>
       <MenuRow icon={<Italic/>} label={t("斜体","Italic")} onPick={()=>markText("*")} keycap={shortcut+" I"}/>
       <MenuRow icon={<Quote/>} label={t("引用","Quote")} onPick={()=>markText("> ")}/>
       <MenuRow icon={<List/>} label={t("项目列表","List")} onPick={()=>markText("- ")}/>
       <MenuRow icon={<Code2/>} label={t("行内代码","Inline code")} onPick={()=>markText("`")}/>
       <MenuRow icon={<SquareTerminal/>} label={t("代码块","Code block")} onPick={()=>markText("```")}/>
      </CommandGroup>}
      {panel==="clip"&&<CommandGroup heading={t("剪贴板","Clipboard")}>
       <MenuRow icon={<Scissors/>} label={t("剪切选中文字","Cut selection")} onPick={()=>void clip("cut")} keycap={shortcut+" X"}/>
       <MenuRow icon={<Copy/>} label={t("复制文字","Copy text")} onPick={()=>void clip(range().selection?"copy":"copyAll")}/>
       <MenuRow icon={<ClipboardPaste/>} label={t("粘贴为日志","Paste as log")} onPick={()=>void clip("paste")} hint={t("自动切回本地","Switches to local mode")}/>
      </CommandGroup>}
      {panel==="send"&&<CommandGroup heading={t("发送方式","Send with")}>
       <MenuRow icon={<CornerDownLeft/>} label={t("Enter 发送","Enter to send")} hint={t("Shift + Enter 换行","Shift + Enter for new line")} checked={!modifier} onPick={()=>pickRule("enter")}/>
       <MenuRow icon={<Cmd/>} label={shortcut+t(" + Enter 发送"," + Enter to send")} hint={t("Enter 换行","Enter for new line")} checked={modifier} onPick={()=>pickRule("shortcut")}/>
      </CommandGroup>}
     </CommandList>
    </Command>
  </>}
 </div>

 const modelButton=optionsModel.length>1?<button className="ws-source" type="button" onClick={e=>toggle("model",e.detail===0)} aria-expanded={panel==="model"}
  disabled={busy} aria-label={t("诊断方式","Diagnosis mode")+" · "+engine}><span>{engine}</span><ChevronDown size={13}/></button>:<span className="ws-source">{engine}</span>
 return <div className={"composer ws-compact-entry"+(follow?" is-follow":"")} data-expanded={expanded} data-open={panel||undefined}
  onBlur={e=>{if(e.relatedTarget&& !e.currentTarget.contains(e.relatedTarget)){setMenu(false);open("")}}}>
  <input hidden type="file" ref={file} accept=".log,.txt,.json,.csv,.md" onChange={e=>{void attach(e.target.files?.[0]!);e.target.value=""}}/>
  {using&&<button type="button" className="ws-remote-note" disabled={busy} onClick={e=>phone?toggle("model",e.detail===0):selectMode("single")}
    title={t("网关接收本轮提问、证据摘要和本会话最近两轮模型对话。原始日志、手动记录与复盘笔记留在本机。","The gateway receives this question, an evidence summary and up to two prior model exchanges. Raw logs and notes stay local.")}>
    <Bot size={14}/><span>{phone?"DeepSeek · ":""}{t("问题与摘要发往模型网关","Question & summary sent to the gateway")}</span>
    {phone?<ChevronDown size={13}/>:<b>{t("切回本地","Use local")}</b>}
  </button>}
  {phone?<>{!follow&&!(!list.length&&p)&&(service||identified||p||minutes!==20||mode==="multi"||selected)&&<button type="button" className="ws-scope-note" onClick={e=>toggle("add",e.detail===0)}>
      <Server size={13}/><span>{asService(service)||(identified?asName(identified.project)+" / "+identified.name:"")||asName(project)||t("自动识别","Auto")}</span>
      {kind==="agent"?t("近 "+minutes+" 分钟",minutes+" min"):hint}<ChevronDown size={13}/>
    </button>}</>:<div className="ws-location">
   {!follow&&<label className="ws-picker"><FolderOpen size={15}/><span>{project||identified?asName(project||identified!.project):t("选择项目","Choose project")}</span><ChevronDown size={13}/>
    <select aria-label={t("项目","Project")} value={project} disabled={busy} onChange={e=>{
     const id=e.target.value,href=url("overview",{project:id})
     if(!project&&!selected&&q.trim()&&q!==initial){
      const key=draftKey("new",id,"","agent")
      if(!draft.has(key)){draft.set(key,q);draft.delete(draftID)}
     }
     location.hash=href
    }}>
     <option value="">{t("全部项目","All projects")}</option>
     {projects().map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
   </label>}
   {!(missing&&list.length===0)&&controls}
   {missing&&list.length===0&&<a href={url("overview/projects",{project:p})}>{t("添加服务","Add a service")}</a>}
   {modelButton}
  </div>}
  <div className="ws-entry" ref={frame}>
   {sheet}
   {popup&&<Command className="ws-suggest" shouldFilter={false} value={String(highlight)} onValueChange={v=>mark(Number(v))}>
    <CommandList>
     <CommandEmpty>{t("没有范围内的匹配项","No matches in this scope")}</CommandEmpty>
     <CommandGroup heading={at?.[1]==="@"?t("服务与资料","Services & documents"):t("快捷问题","Shortcuts")}>
      {filtered.map((el,i)=><CommandItem key={i} value={String(i)} onMouseDown={e=>e.preventDefault()} onSelect={()=>choose(el)}>
       <strong>{el.token}</strong><span>{el.value}</span>
      </CommandItem>)}
     </CommandGroup>
    </CommandList>
   </Command>}
   {phone?<div className="ws-phone-compose">
    <AgentComposer value={q} inputRef={text} onValueChange={onText} onKey={keys}
     placeholder={placement} tools={tools} options={sendOptions} onSubmit={submit} busy={busy} onStop={stop}/>
   </div>:<PromptInput className="ws-prompt" id="studio-question" onReset={e=>e.preventDefault()} maxFiles={0} onSubmit={submit}>
    <PromptInputBody>
      <PromptInputTextarea ref={text} name="message" className="ws-text" maxLength={2000} aria-label={t("调查问题","Investigation question")}
       placeholder={placement} rows={1} value={q} onChange={e=>onText(e.target.value)} onKeyDown={keys}/>
    </PromptInputBody>
    <PromptInputFooter className="ws-message-actions">
     <PromptInputTools>{tools}</PromptInputTools>
     {busy?<button type="button" className="ws-halt" onClick={e=>{e.preventDefault();stop()}} aria-label={t("停止排查","Stop")}><Square fill="currentColor" size={15}/></button>:<PromptInputSubmit className="ws-send" status="ready" disabled={!q.trim()&&(!p||!!list.length)} title={t("发送","Send")} aria-label={t("发送","Send")}><SendHorizontal size={20} fill="currentColor" strokeWidth={1.7}/></PromptInputSubmit>}
     {sendOptions}
    </PromptInputFooter>
   </PromptInput>}
  </div>
 </div>
}
