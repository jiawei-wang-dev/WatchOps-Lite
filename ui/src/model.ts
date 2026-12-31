export type Measure={key:string,label:string,unit:string,limit?:number,critical?:number}
export type Project={id:string,name:string}
export type Service={id:string,name:string,project:string}
export type Point={error:number,latency:number,usage:number,rate:number,severity:number,[key:string]:number}
export type Context={
 d:{invalid?:boolean,project:Project|null,span:number,point:number,count:number}
 table:{id:string,name:string,active:boolean,project:Project,service:Service,points:Point[],open:(i:number)=>string}[]
 start:number,times:string[],zh:boolean,levels:string[],measures:Measure[],directory:string,live:string,
 verify:(s:Service,i:number)=>void
}
export type ChartScope={
 zh:boolean,zoom?:string,span:number,times:string[],metrics:Measure[],
 rows:{id:string,name:string,color:string,points:Point[]}[],emptyName:string,emptyLabel:string,single:boolean,
 value:()=>number,first?:()=>number|null,subscribe:(listener:()=>void)=>()=>void,select:(index:number,first?:number)=>void
}
declare global {
 interface Window {
  WatchSignals:{chartScope:()=>ChartScope|undefined,present:()=>Context,scopeNow:()=>Context['d']},
  WatchUI:{hydrate:()=>void,navigate:(name:string)=>void},
  activateTab:(id:string)=>void,
  WatchOpsCatalog:{deskData:(kind:string)=>import("./bench").DeskData,submitForm:(form:HTMLFormElement)=>void}
 }
}
