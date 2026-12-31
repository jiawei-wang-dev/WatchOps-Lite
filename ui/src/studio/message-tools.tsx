import {useEffect,useLayoutEffect,useRef,type ReactNode} from "react"
import {CommandItem} from "@/components/ui/command"
import {Check} from "lucide-react"
import {usePhone} from "./phone"
import {Tooltip} from "@/components/arc/tooltip/tooltip"

export type Panel=""|"add"|"format"|"emoji"|"clip"|"model"|"send"

export function StripButton({children,title,active,disabled,className="",onClick}:{children:ReactNode,title:string,active?:boolean,disabled?:boolean,className?:string,onClick:(keyboard:boolean)=>void}){
 const phone=usePhone()
 const child=<button type="button" aria-label={title} className={"ws-strip-btn "+className}
   onMouseDown={e=>e.preventDefault()} onClick={e=>onClick(e.detail===0)} aria-expanded={active} disabled={disabled}
   aria-controls={active?"ws-above-input":undefined}>{children}</button>
 return phone||active?child:<Tooltip content={title}>{child}</Tooltip>
}

export function MenuRow({icon,label,hint,keycap,checked,onPick,className=""}:{icon:ReactNode,label:string,hint?:string,keycap?:string,checked?:boolean,onPick:()=>void,className?:string}){
 return <CommandItem className={"ws-pick "+className} onSelect={onPick} value={label} onMouseDown={e=>e.preventDefault()}>
  {icon}<span className="ws-pick-copy"><b>{label}</b>{hint&&<small>{hint}</small>}</span>
  {checked&&<Check className="ws-chosen"/>}{keycap&&<kbd>{keycap}</kbd>}
 </CommandItem>
}

// The menu belongs to the text field. It opens into available space, with no
// portal, focus trap, body scroll lock or changes to the input's coordinates.
export function useLiftMenu(active:Panel|"suggest",close:()=>void){
 const frame=useRef<HTMLDivElement>(null),latest=useRef(close)
 latest.current=close
 useLayoutEffect(()=>{
  const root=frame.current
  if(!active||!root)return
  const panel=root.querySelector<HTMLElement>(".ws-up-menu,.ws-suggest")
  const home=root.closest<HTMLElement>(".ws-home")
  const heading=home?.querySelector<HTMLElement>(".ws-hero")
  const dock=root.closest<HTMLElement>(".ws-dock")
  const fit=()=>{
   const top=document.querySelector("#wo-topbar")?.getBoundingClientRect().bottom||0
   const viewport=window.visualViewport?.offsetTop||0
   const gap=root.getBoundingClientRect().top-Math.max(top,viewport)-14
   root.style.setProperty("--menu-room",Math.max(65,Math.floor(gap))+"px")
   // Never slice through the welcome question in a short window. Reserve
   // only the space left above the list, without moving the composer.
   if(home&&dock&&heading&&panel){
    const origin=home.getBoundingClientRect().top
    const space=root.getBoundingClientRect().top-origin-5-panel.offsetHeight
    const full=dock.getBoundingClientRect().top-origin
    const cramped=space<(full+heading.offsetHeight)/2+12
    if(cramped)home.style.setProperty("--ws-intro-space",Math.max(0,space)+"px")
    else home.style.removeProperty("--ws-intro-space")
    home.toggleAttribute("data-hide-question",space<heading.offsetHeight+12)
   }
  }
  const ro=new ResizeObserver(fit)
  ro.observe(root)
  if(panel)ro.observe(panel)
  if(heading)ro.observe(heading)
  if(root.parentElement)ro.observe(root.parentElement)
  fit()
  window.addEventListener("resize",fit)
  window.visualViewport?.addEventListener("resize",fit)
  window.visualViewport?.addEventListener("scroll",fit)
  return ()=>{
   ro.disconnect()
   home?.style.removeProperty("--ws-intro-space")
   home?.removeAttribute("data-hide-question")
   window.removeEventListener("resize",fit)
   window.visualViewport?.removeEventListener("resize",fit)
   window.visualViewport?.removeEventListener("scroll",fit)
  }
 },[active])
 useEffect(()=>{
  if(!active)return
  const out=(e:Event)=>{
   const t=e.target
   if(t instanceof Element&&frame.current?.parentElement?.contains(t)){
    if(t.matches("textarea.ws-text"))latest.current()
    return
   }
   latest.current()
  }
  const keyboard=(e:KeyboardEvent)=>{
   if(e.isComposing||e.key!=="Escape"||e.defaultPrevented)return
   e.preventDefault()
   latest.current()
   frame.current?.querySelector<HTMLTextAreaElement>("textarea.ws-text")?.focus({preventScroll:true})
  }
  document.addEventListener("pointerdown",out,true)
  document.addEventListener("keydown",keyboard)
  return ()=>{document.removeEventListener("pointerdown",out,true);document.removeEventListener("keydown",keyboard)}
 },[active])
 return frame
}
