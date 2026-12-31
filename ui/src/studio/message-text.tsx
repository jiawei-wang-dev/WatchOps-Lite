import {Fragment, useMemo, type ReactNode} from 'react'
import {lexer,type Token} from 'marked'

// Keep only the formats offered by the composer. Render text with React, never
// render HTML or load remote links/images from pasted logs or tool payloads.
function tokens(list:Token[],depth=0):ReactNode{
 if(depth>15)return list.map(x=>x.raw).join('')
 return list.map((item,i)=>{
  const inner=()=>tokens('tokens' in item?item.tokens||[]:[],depth+1)
  switch(item.type){
   case "paragraph":return <div key={i}>{inner()}</div>
   case "strong":return <strong key={i}>{inner()}</strong>
   case "em":return <em key={i}>{inner()}</em>
   case "code":return <pre key={i}><code>{item.text}</code></pre>
   case "codespan":return <code key={i}>{item.text}</code>
   case "blockquote":return <blockquote key={i}>{inner()}</blockquote>
   case "list":return <ul key={i}>{(item.items as Token[]).map((x,j)=><li key={j}>{tokens('tokens' in x?x.tokens||[]:[],depth+1)}</li>)}</ul>
   case "text":return <Fragment key={i}>{item.tokens?inner():item.text}</Fragment>
   case "space":return null
   default:return <Fragment key={i}>{item.raw}</Fragment>
  }
 })
}
export function MessageText({text}:{text:string}){
 const content=useMemo(()=>{
  if(text.length>3000||!/(^[>-] |\*|`)/m.test(text))return text
  try{return tokens(lexer(text,{gfm:false}))}catch{return text}
 },[text])
 return <div className="ws-user">{content}</div>
}
