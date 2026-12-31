import {useEffect,useRef,useState} from "react"
import {Activity,ArrowUpRight,BookOpen,BookOpenCheck,Bot,ChartNoAxesCombined,ChevronDown,ChevronRight,CodeXml,
 Database,Folder,FolderCog,History,Library,Settings2,SquareTerminal,TriangleAlert,X} from "lucide-react"
import {CopyButton} from "@/components/arc/copy-button/copy-button"
import {Button} from "@/components/arc/button/button"
import {Collapsible,CollapsibleContent,CollapsibleTrigger} from "@/components/ui/collapsible"
import {NativeSelect} from "@/components/ui/native-select"
import {selectRoute,workspaceLink} from "../routes"
import {api,projects,scope,services,signal,t,url,asService,useModelStatus,refreshModel,type CheckState} from "./api"

// Keep the page, search results and shortcuts in the same project. Source
// checks only read the local registry, never probe a connected service.
export function workspaceTools(){
 return [
  {id:"projects",title:t("项目与服务","Projects & services"),Icon:FolderCog},
  {id:"monitoring",title:t("监控看板","Monitors"),Icon:ChartNoAxesCombined},
  {id:"live",title:t("运行信号","Service signals"),Icon:Activity},
  {id:"sources",title:t("现场数据源","Data sources"),Icon:Database},
  {id:"cases",title:t("案例库","Cases"),Icon:Folder},
  {id:"library",title:t("知识中心","Library"),Icon:Library},
  {id:"investigations",title:t("复盘记录","Reviews"),Icon:History},
  {id:"knowledge",title:t("检索与记忆","Retrieval & memory"),Icon:BookOpen},
  {id:"eval",title:t("评测与反馈","Evaluation & feedback"),Icon:BookOpenCheck},
  {id:"settings",title:t("设置与接入","Settings"),Icon:Settings2},
  {id:"codex",title:t("在 Codex 中查看证据","Use evidence in Codex"),Icon:CodeXml},
 ]
}

const command='codex mcp add watchops -- "$PWD/临时/watchops-mcp"'
export function CodexGuide({compact=false,defaultOpen=false}:{compact?:boolean,defaultOpen?:boolean}){
 const [open,set]=useState(defaultOpen)
 return <Collapsible open={open} onOpenChange={set} className={"wo-codex-guide"+(compact?" compact":"")}>
  <CollapsibleTrigger className="wo-guide-toggle">
   {compact?t("第一次在 Codex 里查证？","New to using Codex?"):open?t("收起配置步骤","Hide setup"):t("查看配置步骤","Show setup")}
   <ChevronDown size={15} aria-hidden/>
  </CollapsibleTrigger>
  <CollapsibleContent className="wo-guide-body">
   <p>{t("MCP 让 Codex 调用 WatchOps 的只读工具，查询内置项目、模拟指标和手册。","MCP lets Codex call tools. The local integration offers read-only access to built-in projects, sample metrics and guides.")}</p>
   <ol>
    <li>{t("在本机终端进入含启动器的「新版」目录。执行以下命令，将 WatchOps 添加到 Codex 配置。","Open a terminal in the 新版 folder containing the launcher. Run once to add WatchOps to your Codex configuration.")}</li>
   </ol>
   <div className="wo-command"><code dir="ltr">{command}</code>
     <CopyButton value={command} label={t("复制命令","Copy command")}/>
   </div>
   <ol start={2}><li>{t("在模拟采样或历史实验中打开「交给 Codex」，生成本轮只读引用，再把调查指令粘贴到 Codex。","On a sample or archived turn, choose “Send to Codex”. Create a read-only reference and paste the prompt in Codex.")}</li></ol>
   <small>{t("只有持有引用的客户端能查看该轮核验结果。问题、笔记和其他轮次不包含在内。可在原会话撤销，已复制的内容不受影响。","The reference grants access to that report, excluding questions, notes and other turns. Revoke it in the original chat. Copies are unaffected.")}</small>
  </CollapsibleContent>
 </Collapsible>
}

function useRegistry(invalid:boolean){
 const {project,service}=scope()
 const key=invalid?"":JSON.stringify([project,service])
 const model=useModelStatus(true)
 const [attempt,retry]=useState(0)
 const [result,update]=useState<{key:string,source:CheckState}>({key:"",source:"checking"})
 useEffect(()=>{
  if(!key)return
  const ctrl=new AbortController()
  const timer=window.setTimeout(()=>ctrl.abort(),6000)
  let alive=true
  const record=(source:CheckState)=>{if(alive)update({key,source})}
  record("checking")
  const candidates=services().filter(s=>(!project||s.project===project)&&(!service||s.id===service))
  api<Record<string,{service?:string}>>("operations/targets",{project:"",service:""},undefined,{signal:ctrl.signal})
   .then(v=>{
    if(!v||typeof v!=="object"||Array.isArray(v))return record("failed")
    const targets=Object.entries(v)
    if(targets.some(([,item])=>typeof item?.service!=="string"||!item.service))return record("failed")
    const ok=candidates.some(s=>s.catalogKey&&targets.some(([name,item])=>name===s.catalogKey?.toLowerCase()&&item.service===s.id))
    record(ok?"available":"off")
   }).catch(()=>record("failed")).finally(()=>clearTimeout(timer))
  return ()=>{alive=false;clearTimeout(timer);ctrl.abort()}
 },[key,project,service,attempt])
 const source=result.key===key?result.source:"checking"
 const again=()=>{
  if(model==="failed")void refreshModel()
  if(source==="failed")retry(i=>i+1)
 }
 return {data:{model,source},again}
}
function registration(status:CheckState){
 return status==="available"?t("已配置","Configured"):status==="off"?t("未配置","Not configured"):status==="checking"?t("读取中","Checking"):t("读取失败","Check failed")
}

export function Settings({route}:{route:string}){
 const d=signal().scopeNow(),{project,service}=scope()
 const params=new URLSearchParams(location.hash.split("?")[1])
 const invalid=!!d.invalid||["project","service","point","span","at","first","zoom"].some(k=>params.getAll(k).length>1)
 const {data,again}=useRegistry(invalid)
 const path=location.hash.split("?")[0]
 const sources=path==="#/settings/sources"
 const codex=path==="#/settings/codex"
 const lead=useRef<HTMLElement>(null)
 const rows=services().filter(s=>!project||s.project===project)
 const canUseModel=!project||rows.some(s=>(!service||s.id===service)&&s.capabilities?.includes("agent"))
 const tools=workspaceTools()
 const failed=data.source==="failed"||data.model==="failed"
 const retrySource=sources&&data.source==="failed"
 const retryButton=<Button size="sm" variant="secondary" onClick={again}>{t("重新读取","Retry")}</Button>
 useEffect(()=>{
  const host=lead.current
  const target=host?.querySelector<HTMLElement>(sources?".wo-setting-source":codex?".wo-codex-area":"h1")
  if(!target)return
  const id=requestAnimationFrame(()=>{
   const b=target.getBoundingClientRect()
   if(b.bottom>innerHeight||b.y<52)target.scrollIntoView({block:codex||!sources?"start":"nearest"})
  })
  return ()=>cancelAnimationFrame(id)
 },[route])
 const here=sources?"settings/sources":codex?"settings/codex":"settings"
 const pick=(id:string)=>{location.hash=url(here,{project:id})}
 const open=(id:string)=>id==="sources"&&sources?workspaceLink("settings"):workspaceLink(id)
 const entry=(id:string,hint:string,state?:string)=>{
  const {Icon,title}=tools.find(v=>v.id===id)!
  return <a key={id} className="wo-setting-row" href={open(id)} data-tool={id} aria-expanded={id==="sources"?sources:undefined} aria-controls={id==="sources"&&sources?"wo-source-state":undefined}>
    <Icon size={19} strokeWidth={1.7} aria-hidden/>
    <span className="wo-setting-label"><strong>{title}</strong><small>{hint}</small></span>
    {state&&<span className="wo-setting-value" role={id==="sources"?"status":undefined}>{state}</span>}
    {id==="sources"&&sources?<ChevronDown size={16}/>:<ChevronRight size={16}/>}
  </a>
 }
 if(invalid)return <section className="wo-settings"><h1 id="ws-settings-title">{t("项目、服务或时间范围无效","Invalid project, service or time range")}</h1><a href="#/settings">{t("返回全部项目","Show all projects")}</a></section>
 return <section ref={lead} className="wo-settings">
  <header className="wo-settings-head">
   <h1 id="ws-settings-title">{t("设置与接入","Settings")}</h1>
   <div className="wo-settings-context">
    {service&&<a href={url(here,{project})} aria-label={t("清除服务筛选","Clear service filter")+" · "+asService(service)} title={t("清除服务筛选","Clear service filter")+" · "+asService(service)}><span>{asService(service)}</span><X size={14} aria-hidden/></a>}
    <NativeSelect size="sm" value={project} title={d.project?.name} onChange={e=>pick(e.target.value)} aria-label={t("设置范围","Settings scope")}>
     <option value="">{t("全部项目","All projects")}</option>
     {projects().map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </NativeSelect>
   </div>
  </header>
  <div className="wo-settings-body">
   <div className="wo-settings-main">
    <section>
     <h2>{t("项目与观测","Projects & monitoring")}</h2>
     <div className="wo-settings-list">
      {entry("projects",t("管理项目、添加服务","Manage projects and add services"),t(project?rows.length+" 个服务":"项目 "+projects().length+" · 服务 "+rows.length,(project?"":projects().length+(projects().length===1?" project · ":" projects · "))+rows.length+(rows.length===1?" service":" services")))}
      {entry("live",d.count?t("按分钟核对服务异常","Inspect anomalies minute by minute"):t("查看范围内的服务与采样状态","See services and sampling in scope"),d.count?t("模拟采样","Simulation"):t("暂无采样","No samples"))}
      {entry("sources",t("查看现场采集配置","Review live collection settings"),registration(data.source))}
      {sources&&<div className="wo-setting-source" tabIndex={-1} id="wo-source-state">
       <p>{data.source==="available"?t("已登记现场目标。采集是否成功，以实际查询结果为准。","A target is configured. Check the actual query to confirm coverage."):
        data.source==="off"?t("此范围未配置现场采集。添加项目和服务只会更新当前浏览器的目录，不会自动接入真实数据。","No live source in scope. Adding a project or service only updates the directory in this browser."):
        data.source==="failed"?t("暂时无法确认配置。请检查本机服务后重试。","Unable to read configuration. Check the server and retry."):t("正在读取本机配置…","Checking local settings…")}</p>
       {retrySource&&<div className="wo-settings-retry">{retryButton}</div>}
       {data.source==="available"&&<a href="#/live/connected">{t("查看现场采集","Open live inspection")} <ArrowUpRight size={14}/></a>}
       {data.source==="off"&&<a href={workspaceLink(d.count?"monitoring":"projects")}>{d.count?t("查看模拟看板","View simulated dashboard"):t("管理项目与服务","Manage projects")} <ChevronRight size={14}/></a>}
      </div>}
     </div>
    </section>
    <section>
     <h2>{t("复盘与知识","Reviews & knowledge")}</h2>
     <div className="wo-settings-list">
      {entry("investigations",t("查阅调查记录与处理进展","Read investigations and follow-up actions"))}
      {entry("knowledge",t("检索排障手册和历史经验","Find runbooks and past findings"))}
      {entry("eval",t("核对回答质量和反馈记录","Review answer quality and feedback"))}
     </div>
    </section>
   </div>
   <aside className="wo-settings-aside">
    <section>
     <div className="wo-settings-cap"><h2>{t("本机工作区","Local workspace")}</h2>
      <button type="button" onClick={()=>selectRoute("runtime")} className="wo-quiet-link">{t("运行详情","Runtime")} <ChevronRight size={14}/></button>
     </div>
     <div className="wo-env">
      <div><SquareTerminal size={18}/><strong>{t("Go 诊断","Go diagnostics")}</strong><span className="is-default">{t("默认","Default")}</span></div>
      <p>{t("在本机执行排查并保存会话。","Run tools and save chats locally.")}</p>
      <div><Bot size={18}/><strong>DeepSeek Flash</strong><span role="status">{registration(data.model)}</span></div>
      <p>{data.model==="available"&&!canUseModel?t("此范围没有可用的诊断工具。可回到全部项目提问，手动记录不会发往网关。","No diagnostic tools in scope. Ask from All projects. Manual notes stay local."):data.model==="available"?t("可在输入栏的 ＋ 菜单选择。启用后，提问、证据摘要和最近两轮模型问答会发往网关。","Select it in the + menu. The gateway receives your question, a summary and up to two prior model exchanges."):data.model==="off"?t("未绑定模型，仍可使用本机排查。","Local diagnostics work without a model."):data.model==="failed"?t("暂时无法确认网关配置。","Could not check gateway settings."):t("正在读取网关配置…","Checking gateway settings…")}</p>
     </div>
     {failed&&!retrySource&&<div className="wo-settings-retry" role="status"><TriangleAlert size={16}/>{t("部分配置无法读取","Some checks failed")}{retryButton}</div>}
    </section>
    <section className="wo-codex-area">
     <div className="wo-settings-cap"><h2>{t("与 Codex 协作","Work with Codex")}</h2><span>{t("可选","Optional")}</span></div>
     <p>{t("把一轮调查的证据交给 Codex，结合代码继续排查。只用 WatchOps 网页时，可以跳过。","Check a turn’s evidence against code in Codex. Skip this if you only use WatchOps.")}</p>
     <CodexGuide defaultOpen={codex} key={String(codex)}/>
    </section>
   </aside>
  </div>
 </section>
}
