import {useState,useRef,useLayoutEffect} from "react"
import {Activity, ArrowRight, ArrowUpRight, BookOpen, ChartNoAxesCombined, ChevronRight, Clock3, Database, FileSearch, FileText, FolderOpen, GitFork, Layers, ListChecks, MessageSquareText, Network, Play, Radio, Search, SquareTerminal, Waypoints} from "lucide-react"
import {EmptyState} from "@/components/arc/empty-state/empty-state"
import {Button} from "@/components/arc/button/button"
import {Tabs,TabsContent,TabsList,TabsTrigger} from "@/components/arc/tabs/tabs"
import {Accordion} from "@/components/arc/accordion/accordion"
import {Card} from "@/components/ui/card"

export type Entry={id:string;title:string;project:string;type:string;body:string;icon:string;href:string;label:string;note:string;source:string}
export type DeskData={zh:boolean;scoped:boolean;agent:boolean;chat:string;home:string;library:string;cases:string;entries:Entry[];examples:string[];steps:{title:string;detail:string}[]}
const icons:Record<string,typeof Activity>={relay:MessageSquareText,trace:Waypoints,pool:Database,signals:Activity,guide:BookOpen,lesson:Layers,test:ListChecks}
const glyphs=[ChartNoAxesCombined,Clock3,GitFork,BookOpen,Radio,Network]
const field=(id:string)=>document.getElementById(id) as HTMLTextAreaElement
function lead(value:string){
 return value.replace(/^[#>* -]+/gm,'').replace(/[*`]/g,'').trim()
}
function Listing({data:d,docs}:{data:DeskData;docs:boolean}){
 const [id,select]=useState('')
 const pick=d.entries.find(e=>e.href===id)??d.entries[0]
 const t=(a:string,b:string)=>d.zh?a:b
 if(!pick)return <EmptyState title={t('没有符合条件的条目','Nothing matches')} description={t('试试其他关键词，或清除筛选条件。','Try another term or clear the filters.')} action={<Button className="dx-main" data-hub="clear" variant="secondary">{t('重置筛选','Clear filters')}</Button>}/>
 if (!docs) return <div className="dx-shelf">{d.entries.map(e=>{
   const Icon=icons[e.icon]??FileText
   return <a key={e.href} href={e.href} className="dx-case">
    <div className="dx-line"><i className="dx-icon"><Icon size={20}/></i><span>{e.project}</span><small>{e.label}</small></div>
    <h2>{e.title}</h2><p>{e.note||lead(e.body)}</p>
    <footer>{e.type}<span>{e.source==='fixture'?t('查看演练','Explore'):e.source==='relay'?t('查看回放','Replay'):t('查看记录','Details')} <ArrowUpRight size={15}/></span></footer>
   </a>
 })}</div>
 const Icon=icons[pick.icon]??FileText
 return <div className="dx-reader">
   <div className="dx-index">
    <div className="dx-line"><FolderOpen size={16}/>{t('目录','Contents')}<small>{d.entries.length}</small></div>
    <div className="dx-index-items">{d.entries.map(e=>{
     const Item=icons[e.icon]??FileText
     return <button key={e.href} type="button" onClick={()=>select(e.href)} aria-pressed={e===pick}><Item size={16}/><span>{e.title}<small>{e.project} · {e.type}</small></span></button>
    })}</div>
   </div>
   <article className="dx-reader-page">
    <div className="dx-line"><Icon size={17}/>{pick.project} / {pick.type}<a href={pick.href}>{t('打开详情','Details')} <ArrowUpRight size={15}/></a></div>
    <h2>{pick.title}</h2>
    <div className="dx-body">{pick.body.split('\n').filter(line=>line.trim()).map((line,i)=>{
      if(/^# /.test(line)&&i===0)return null
      return /^#+ /.test(line)?<h3 key={i}>{lead(line)}</h3>:<p key={i}>{line.replace(/\*\*/g,'').replace(/^[-*] /,'• ')}</p>
    })}</div>
    <a className="dx-go" href={pick.href}>{t('查看完整条目与关联资料','Open entry and related material')}<ArrowRight size={15}/></a>
   </article>
 </div>
}
function Steps({data:d}:{data:DeskData}){
 return <section className="dx-steps">
  <div className="dx-line"><Waypoints size={17}/>{d.zh?'执行阶段':'Stages'}<small>{d.zh?'流程预览':'Preview'}</small></div>
  <ol>{d.steps.map((s,i)=><li key={i}><span>{String(i+1).padStart(2,'0')}</span><div>{s.title}<p>{s.detail}</p></div></li>)}</ol>
 </section>
}
function Presets({data:d,stream=false}:{data:DeskData;stream?:boolean}){
 const t=(a:string,b:string)=>d.zh?a:b
 const items=[t('错误率升高','Error spike'),t('支付超时','Payment timeout'),t('慢调用排查','Trace latency'),t('查找手册','Find a runbook'),t('活跃告警','Active alerts'),t('服务依赖','Dependencies')]
 return <div className="dx-presets">
  {d.examples.map((prompt,i)=>{
    const Icon=glyphs[i]??Search
    return <button key={prompt} type="button" onClick={()=>{
      const button=document.querySelectorAll<HTMLButtonElement>('#preset-queries button')[i]
      button?.click()
      if(stream){field('dx-question').setCustomValidity('');field('dx-question').value=field('message').value;field('dx-question').focus()}
    }}><Icon size={17}/><span>{items[i]}<small>{prompt}</small></span><ArrowUpRight size={15}/></button>
  })}
 </div>
}
function Assistant({data:d,stream}:{data:DeskData;stream:boolean}){
 const t=(a:string,b:string)=>d.zh?a:b
 const area=useRef<HTMLTextAreaElement>(null)
 useLayoutEffect(()=>{
   if(stream&&area.current&&document.activeElement!==area.current)area.current.value=field('message').value
 })
 const start=()=>{
   if(!area.current?.value.trim()){
     area.current?.setCustomValidity(t('请先输入排查问题','Please enter a question'))
     area.current?.reportValidity()
     return
   }
   field('message').value=area.current.value
   field('start-stream').click()
 }
 if(!stream)return d.agent?null:<div className="dx-suggest">
  <div className="dx-line"><SquareTerminal size={17}/>{t('从常见问题开始','Start with a question')}<small>{t('选择后可编辑','Editable examples')}</small></div><Presets data={d}/>
 </div>
 return <div className="dx-pair">
  <div>
   <Card className="dx-compose">
    <label htmlFor="dx-question" className="dx-line"><Radio size={17}/>{t('本次排查','Question')}<small>{t('尚未开始','Not started')}</small></label>
    <textarea id="dx-question" ref={area} placeholder={t('输入服务名、异常现象和时间范围…','Describe the service, symptom and time range…')}
      defaultValue={field('message').value} onChange={e=>{e.currentTarget.setCustomValidity('');field('message').value=e.currentTarget.value}}
      onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();start()}}}/>
    <div className="dx-end"><small>{t('本机 Go · SSE 事件流','Local Go · SSE')}</small><Button variant="secondary" onClick={()=>window.activateTab('chat')}>{t('会话设置','Settings')}</Button><Button className="dx-main" onClick={start}><Play size={14}/>{t('开始排查','Run')}</Button></div>
   </Card>
   {!d.agent&&<><div className="dx-caption">{t('填入示例问题','Try a question')}</div><Presets data={d} stream/></>}
   <p className="dx-caption">{t('仅展示服务返回的事件。数据源不可用时可能使用模拟证据。','Only returned events are shown. Fallback evidence may be simulated.')}</p>
  </div>
  <Steps data={d}/>
 </div>
}
function Inspect({data:d,stream=false}:{data:DeskData;stream?:boolean}){
 const t=(a:string,b:string)=>d.zh?a:b
 const categories=[
 [t('指标','Metrics'),t('错误率与请求量','Error rate and volume'),t('检查查询时间、请求总量和失败次数。没有采样时无法判断错误率。','Check the window, request count and failures. Missing samples do not establish an error rate.'),0],
 [t('链路','Traces'),t('调用耗时','Span latency'),t('核对慢调用的服务、父子跨度与耗时，确认延迟是否集中在下游。','Check service names, parent spans and latency before attributing a slowdown.'),2],
 [t('手册','Guides'),t('处置步骤与适用条件','Runbook guidance'),t('核对手册版本、适用服务和前置条件。参考资料无法证明当前现场状态。','Check version, scope and prerequisites. Documentation cannot establish current service status.'),3]
 ] as const
 return <div className="dx-pair">
  <Card className="dx-empty"><EmptyState icon={stream?<Waypoints/>:<FileSearch/>} title={stream?t('当前范围没有执行轨迹','No run in this scope'):t('当前范围没有诊断证据','No evidence in this scope')}
   description={t('从 Agent 诊断发起排查。结果保留在当前标签页，切换范围后分别查看。','Start a diagnosis. Results are scoped to this browser tab and the selected service.')}
   action={<Button className="dx-main" onClick={()=>{location.hash=d.chat}}>{t('去提问','Ask a question')}<ArrowRight size={15}/></Button>}/></Card>
  {stream?<Steps data={d}/>:<div className="dx-side">
   <div className="dx-line"><ListChecks size={17}/>{t('如何核对证据','Review guide')}</div>
   <Tabs defaultValue="0">
    <TabsList aria-label={t('证据类型','Source type')}>{categories.map(([label],i)=><TabsTrigger key={i} value={String(i)}>{label}</TabsTrigger>)}</TabsList>
    {categories.map(([,title,tip,index],i)=><TabsContent key={i} value={String(i)}><div className="dx-note"><h3>{title}</h3><p>{tip}</p>
    {!d.scoped&&!d.agent&&<button type="button" className="dx-go" onClick={()=>{window.activateTab('chat');document.querySelectorAll<HTMLButtonElement>('#preset-queries button')[index].click()}}>{t('带入示例问题','Use example')}<ArrowUpRight size={15}/></button>}</div></TabsContent>)}
   </Tabs>
  </div>}
 </div>
}
function Records({data:d}:{data:DeskData}){
 const t=(a:string,b:string)=>d.zh?a:b
 const local=d.entries.filter(e=>e.source==='local')
 const shelf=<div className="dx-links dx-side">
 <div className="dx-line"><BookOpen size={17}/>{t('从案例继续','Explore cases')}<a href={d.cases}>{t('全部','All')}<ArrowUpRight size={14}/></a></div>
 {d.entries.filter(e=>e.source!=='local').slice(0,4).map(e=><a href={e.href} key={e.href}><span>{e.title}<small>{e.project} · {e.label}</small></span><ChevronRight size={15}/></a>)}
 </div>
 if(d.scoped)return d.entries.some(e=>e.source!=='local')?shelf:null
 return <div className="dx-pair dx-history"><Card className="dx-empty">
  {local.length?<div className="dx-links"><div className="dx-line"><Clock3 size={17}/>{t('本机复盘','Browser reviews')}<small>{local.length}</small><Button variant="secondary" size="sm" data-hub="new-case">{t('记录问题','Record issue')}</Button></div>
  {local.map(e=><a href={e.href} key={e.href}><FileText size={17}/><span>{e.title}<small>{e.project} · {e.label}</small></span><ChevronRight size={16}/></a>)}</div>:
  <EmptyState title={t('还没有保存的复盘','No reviews saved')} description={t('诊断后选择「整理为案例」，或手动记录问题。复盘保存在当前浏览器。','Save a diagnosis as a case or record a symptom. Reviews stay in this browser.')} action={<Button className="dx-main" data-hub="new-case">{t('记录问题','Record issue')}</Button>}/>}
 </Card>{shelf}</div>
}
function SearchDesk({data:d}:{data:DeskData}){
 const t=(a:string,b:string)=>d.zh?a:b
 const input=field("knowledge-query")
 const [q,set]=useState(input.value)
 useLayoutEffect(()=>{
   const sync=()=>{
     set(input.value)
     field("knowledge-results").replaceChildren()
   }
   input.addEventListener("input",sync)
   return ()=>input.removeEventListener("input",sync)
 },[input])
 const tokens=q.trim().toLowerCase().split(/\s+/)
 const matches=d.entries.filter(e=>e.source==="doc" && tokens.every(v=>[e.title,e.project,e.body].join(" ").toLowerCase().includes(v)))
 return <>
 <div className="dx-hints">
  {Array.from(new Set(d.entries.filter(e=>e.source==='doc'&&e.icon==='guide').map(e=>e.project))).slice(0,3).map(s=><Button key={s} variant="secondary" size="sm" onClick={()=>{input.value=s;input.dispatchEvent(new Event("input"));input.focus()}}><Search size={13}/>{s}</Button>)}
 </div>
 <div className="dx-links dx-local"><div className="dx-line">{t('本地资料','Local materials')}<small>{matches.length}</small></div>
 {matches.map(e=><a key={e.href} href={e.href}><BookOpen size={16}/><span>{e.title}<small>{e.project} · {e.type}</small></span><ChevronRight size={14}/></a>)}
 {!matches.length&&<p>{t('本地无匹配条目。可以调整关键词或查询 API。','No local matches. Edit your search or try the API.')}</p>}
 </div></>
}
export function Desk({kind,data:d}:{kind:string;data:DeskData}){
 const t=(a:string,b:string)=>d.zh?a:b
 if(kind==='cases'||kind==='library')return <Listing data={d} docs={kind==='library'}/>
 if(kind==='stream'||kind==='chat')return <Assistant data={d} stream={kind==='stream'}/>
 if(kind==='evidence'||kind==='scope-stream')return <Inspect data={d} stream={kind==='scope-stream'}/>
 if(kind==='records')return <Records data={d}/>
 if(kind==='lookup')return <SearchDesk data={d}/>
 if(kind==='guides')return <div className="dx-side dx-links">
  <div className="dx-line"><BookOpen size={17}/>{t("相关手册","Runbooks")}<a href={d.library}>{t("知识中心","Library")}<ArrowUpRight size={14}/></a></div>
  {d.entries.filter(e=>e.source==="doc").slice(0,4).map(e=><a key={e.href} href={e.href}><span>{e.title}<small>{e.project}</small></span><ChevronRight size={14}/></a>)}
 </div>
 if(kind==='rules')return <div className="dx-evaluation">
  <div className="dx-rules">
  <div className="dx-line"><ListChecks size={17}/>{t('评测规则','Evaluation rubric')}<small>{t('检查项说明','Criteria')}</small></div>
  <Accordion items={[
   {title:t('结论与观测依据','Conclusion and evidence'),content:t('回答应给出判断，并列出支撑它的观测。人工复核时确认两者针对同一服务和时间。','Check for a conclusion and observations for the same service and time.')},
   {title:t('处理建议与局限性','Actions and limitations'),content:t('检查回答是否给出下一步，并说明哪些信息仍然缺失。','Check for a next action and a description of what remains unknown.')},
   {title:t('证据引用','Evidence references'),content:t('检查回答中的 evidence_id。引用存在不代表证据内容足以证明结论。','Check evidence_id references. A reference alone cannot prove a conclusion.')}
  ]}/>
  </div>
  {d.entries.some(e=>e.source==='fixture')&&<div className="dx-side dx-links">
   <div className="dx-line"><Play size={16}/>{t('离线案例演练','Offline practice')}<small>{t('模拟样本','Fixtures')}</small></div>
   {d.entries.filter(e=>e.source==='fixture').map(e=><a href={e.href} key={e.href}><span>{e.title}<small>{e.project} · {e.type}</small></span><ChevronRight size={15}/></a>)}
  </div>}
 </div>
 return null
}
