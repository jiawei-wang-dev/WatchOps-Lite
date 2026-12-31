import {build} from 'esbuild'
import {existsSync} from 'node:fs'
import {readFile,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
const target='../web/observatory'
if (!existsSync('src/components/arc/blocks/sidebar-rail/sidebar-rail.tsx') || !existsSync('src/lib/utils.ts')) {
  throw new Error('Missing local UI dependencies. See ui/README.md. The Go console already includes the production assets.')
}
const kit=execFileSync('node_modules/.bin/tailwindcss',['-i','src/kit-theme.css','--minify'],{encoding:'utf8'})
const result=await build({
  entryPoints:['src/main.tsx'],bundle:true,minify:true,legalComments:'inline',write:false,
  define:{'process.env.NODE_ENV':'"production"'},format:'iife',target:'es2022',
  outfile:target+'.js',jsx:'automatic',logLevel:'info',metafile:true
})
const js=result.outputFiles.find(f=>f.path.endsWith('.js')),arc=result.outputFiles.find(f=>f.path.endsWith('.css'))
const fonts=await Promise.all(['inter','geist'].map(async face=>{
 const source=await readFile(`node_modules/@fontsource-variable/${face}/files/${face}-latin-wght-normal.woff2`)
 return `@font-face{font-family:${face};font-weight:100 900;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${source.toString('base64')}) format('woff2')}`
}))
const style=(await Promise.all(['observatory','desks','workspace','message','settings','investigation'].map(f=>readFile('src/'+f+'.css','utf8')))).join('\n')
const scoped='@scope (.wo-native) { *, ::before, ::after {box-sizing: border-box; border-width:0; border-style: solid; border-color:var(--border)} h1,h2,h3,ol,ul,li,dl,dt,dd,p{margin:0;padding:0} button{cursor:pointer;color:inherit;background-color:transparent} button:disabled{cursor:default} ol,ul{list-style:none} table{border-collapse:collapse} }'
const reset=scoped.replace('@scope (.wo-native) {','@scope (.wo-native) to (figure, [data-arc-button]) {')
const notice='/*! WatchOps-Lite application bundle. Includes Arc Pro and other third-party UI components under separate terms. See THIRD_PARTY_NOTICES.md. */\n'
await writeFile(target+'.js',notice+js.text.replace(/[ \t]+(?=\n)/g,''))
await writeFile(target+'.css',notice+[...fonts,reset,kit,arc.text,style].join('\n').trimEnd()+'\n')
const inputs=Object.entries(result.metafile.outputs).flatMap(([key,o])=>Object.entries(o.inputs).filter(([f,d])=>f.startsWith('src/')&&d.bytesInOutput).map(([file,d])=>[file,d.bytesInOutput]))
await writeFile('component-build.json',JSON.stringify(Object.fromEntries(inputs),null,2)+'\n')
console.log('UI JS',js.contents.length,'UI components',inputs.length)
