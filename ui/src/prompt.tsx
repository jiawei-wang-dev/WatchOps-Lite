import {useLayoutEffect, useState} from "react"
import {Button} from "@/components/ui/button"
import {NativeSelect} from "@/components/ui/native-select"
import {ArrowUp,ArrowUpRight} from "lucide-react"
import {Card,CardHeader,CardTitle,CardDescription,CardContent,CardFooter} from "@/components/ui/card"
import {PromptInput,PromptInputBody,PromptInputTextarea,PromptInputFooter,PromptInputTools,PromptInputSubmit} from "@/components/ui/prompt-input"
type PromptProps={options:[string,string][],selected:string,scopeKey:string,zh:boolean,home:boolean}
// Shadcn UI Kit prompt-input4 uses two choices. Keep native Go service/window fields and draft keys.
export function PromptInput4({options,selected,zh,scopeKey,home}:PromptProps){
 const t=(cn:string,en:string)=>zh?cn:en
 const Heading=home?'h2':'h1'
 return <Card className="gap-4 h-full min-w-0">
  <CardHeader>
    <CardTitle><Heading className="font-medium text-lg">{t('想排查什么？','What should we check?')}</Heading></CardTitle>
    <CardDescription className="text-xs" data-prompt-mode/>
  </CardHeader>
  <CardContent className="flex-1 flex">
   <PromptInput id="hub-prompt" data-scope-key={scopeKey} className="*:data-[slot=input-group]:rounded-xl *:data-[slot=input-group]:h-full"
     maxFiles={0} maxFileSize={0} onReset={ev=>ev.preventDefault()}
     onSubmit={(_,ev)=>window.WatchOpsCatalog.submitForm(ev.target as HTMLFormElement)}>
    <PromptInputBody>
     <PromptInputTextarea className="px-3 pt-3" name="question" aria-label={t('故障描述','Symptoms')} rows={4} maxLength={1200}
       placeholder={t('描述异常现象，或选择下方问题…','Describe a symptom or choose a question…')}/>
    </PromptInputBody>
    <PromptInputFooter>
     <PromptInputTools className="flex-1 min-w-0" onClick={event=>event.stopPropagation()}>
       <NativeSelect size="sm" name="project" aria-label={t('服务','Service')} defaultValue={selected} className="min-w-0 truncate text-xs">
        {options.map(([key,label])=><option key={key} value={key}>{label}</option>)}
       </NativeSelect>
       <NativeSelect size="sm" name="minutes" aria-label={t('时间范围','Window')} defaultValue="20" className="min-w-0 text-xs">
         {[5,15,20,30,60].map(n=><option key={n} value={n}>{t('近 '+n+' 分钟','Last '+n+' min')}</option>)}
       </NativeSelect>
     </PromptInputTools>
     <PromptInputSubmit size="sm" aria-label={undefined}><span data-wo-submit/><ArrowUp/></PromptInputSubmit>
    </PromptInputFooter>
   </PromptInput>
  </CardContent>
  <QuickQuestions/>
 </Card>
}


type QuickChoice={key:string,target:string,label:string}
function QuickQuestions(){
 const [view,update]=useState<{buttons:QuickChoice[];note:string}>({buttons:[],note:''})
 useLayoutEffect(()=>{
   const form=document.getElementById("hub-prompt")
   const receive=(e:Event)=>update((e as CustomEvent).detail)
   form?.addEventListener("watchops:prompt-options",receive)
   return ()=>form?.removeEventListener("watchops:prompt-options",receive)
 },[])
 return <CardFooter className="hub-shortcuts" aria-live="polite">
  {view.buttons.map(b=><Button key={b.key+'-'+b.target} data-target={b.target} data-ask={b.key} type="button" variant="outline" size="sm" className="justify-between text-left h-auto min-h-8 whitespace-normal font-normal">
    {b.label}<ArrowUpRight className="text-muted-foreground"/>
   </Button>)}
  <small className="col-span-full text-muted-foreground text-xs">{view.note}</small>
 </CardFooter>
}
