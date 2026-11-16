// Explicit local experiment. Only pauses the named isolated project's route Worker.
import fs from "node:fs";
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
const require = createRequire(import.meta.url);
const WebSocket = require(process.env.WATCHOPS_EXPERIMENT_NODE_MODULES + "/ws");
const project = "watchops-relayim";
const base = "http://127.0.0.1:18080";
const watchops = "http://127.0.0.1:8080";
const wait = ms => new Promise(r => setTimeout(r, ms));
// Snowflake IDs exceed JavaScript's safe integer range.
const parse = text => JSON.parse(text.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"'));
const container = suffix => project + "-" + suffix + "-1";
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 30000 });
const sql = query => docker("exec", container("mysql"), "sh", "-c",
  'MYSQL_PWD="$MYSQL_PASSWORD" mysql -urelayim relayim -Nse "$1"', "query", query).trim();
async function api(path, token, body) {
 const r = await fetch(base + path, { signal:AbortSignal.timeout(10000), headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
  ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
 const data = parse(await r.text());
 if (!r.ok) throw new Error(path + ": " + JSON.stringify(data));
 return data.data;
}
async function register(label) {
 const account = "watchops-" + label + "-" + Date.now() + "@example.com";
 await api("/api/user/sendCaptcha?purpose=register&account=" + account);
 const delivery = docker("exec", container("relayim-user-api"), "cat", "/runtime/verification.delivery");
 const code = delivery.trim().split("\n").map(l=>l.split("|")).filter(v=>v[0]===account && v[1]==="register").at(-1)?.[2];
 if (!code) throw new Error("no local verification code");
 return api("/api/user/register", null, { account, password:"Relay1234",confirmPassword:"Relay1234",code,nickname:"WatchOps "+label });
}
async function connect(port, token) {
 const ws = new WebSocket("ws://127.0.0.1:" + port + "/ws/chat", {
  headers: { Origin:"http://localhost:3000",Authorization:"Bearer "+token }
 });
 await new Promise((resolve,reject)=> {ws.once("open",resolve);ws.once("error",reject);});
 return ws;
}
async function send(ws, body) {
 const response = new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error("send ACK timeout")),10000);
  ws.once("message",raw=>{clearTimeout(timer);resolve(parse(String(raw)));});
 });
 ws.send(JSON.stringify(body));
 const ack=await response;
 if (!ack.success || !ack.messageId) throw new Error("send failed: "+JSON.stringify(ack));
 return String(ack.messageId);
}
async function snapshot(from, diagnosis=false) {
 const to=new Date().toISOString();
 const params=new URLSearchParams({service:"message-worker",from,to});
 const r=await fetch(watchops+"/api/v1/operations/relayim/"+(diagnosis?"diagnose":"summary")+"?"+params,{method:diagnosis?"POST":"GET",signal:AbortSignal.timeout(10000)});
 if(!r.ok) throw new Error("WatchOps failed: "+await r.text());
 return {from,to,body:await r.json()};
}
const report={started_at:new Date().toISOString(),status:"failed",accepted:0,delivered_during_fault:0,delivered_after_recovery:0,missing:0,duplicates:0};
let paused=false,a,b;
const received=[];
const receivedFrames=[];
const streamCommands=[];
const monitor=spawn("docker",["exec",container("redis"),"sh","-c",'REDISCLI_AUTH="$RELAYIM_REDIS_PASSWORD" redis-cli MONITOR'],{stdio:["ignore","pipe","ignore"]});
let monitorBuffer="";
monitor.stdout.on("data",chunk=>{
 monitorBuffer+=String(chunk);
 let index;
 while((index=monitorBuffer.indexOf("\n"))>=0){
  const line=monitorBuffer.slice(0,index);monitorBuffer=monitorBuffer.slice(index+1);
  if(/"(XADD|XACK|XDEL|XAUTOCLAIM)"/i.test(line) && line.includes("watchops-relayim:realtime:deliver:")){
   const fields=Array.from(line.matchAll(/"((?:[^"\\]|\\.)*)"/g),m=>m[1]);
   // Keep identifiers and operation only, excluding event payload and other Redis traffic.
   const messageIndex=fields.indexOf("messageId");
   streamCommands.push({at:line.split(" ")[0],command:fields[0],stream:fields[1],message_id:messageIndex>=0?fields[messageIndex+1]:undefined});
  }
 }
});
try {
 const ua=await register("sender"),ub=await register("recipient");
 await api("/api/contact/"+ua.userId+"/friend/"+ub.userId,ua.token,{msg:"recovery experiment"});
 await api("/api/contact/"+ub.userId+"/application/1",ub.token,{receiveuserIds:[String(ua.userId)]});
 const relation=await api("/api/contact/"+ua.userId+"/friend/"+ub.userId,ua.token);
 a=await connect(18083,ua.token); b=await connect(18087,ub.token);
 b.on("message",raw=>{const e=parse(String(raw));if(e.payload?.messageId){
  received.push(String(e.payload.messageId));
  receivedFrames.push({at:new Date().toISOString(),event_type:e.eventType,event_id:e.eventId,message_id:String(e.payload.messageId)});
 }});
 const message=(id)=>({clientMessageId:id,receiverId:JSON.rawJSON(String(ub.userId)),sessionId:JSON.rawJSON(String(relation.sessionId)),sessionType:0,type:1,content:id});
 const baseline=await send(a,message("baseline-"+Date.now()));
 for(let i=0;i<50&&!received.includes(baseline);i++)await wait(100);
 if(!received.includes(baseline))throw new Error("baseline delivery failed");
 report.baseline_message_id=baseline;
 await wait(12000);
 report.baseline=await snapshot(report.started_at);
 docker("pause",container("relayim-message-worker"));paused=true;
 const from=new Date().toISOString(),ids=[];
 for(let i=0;i<12;i++)ids.push(await send(a,message("fault-"+Date.now()+"-"+i)));
 report.message_ids=ids;report.accepted=ids.length;
 for(let i=0;i<100;i++){
  if(Number(sql("SELECT COUNT(*) FROM message WHERE message_id IN ("+ids.join(",")+")"))===ids.length)break;
  if(i===99)throw new Error("store did not persist accepted messages");
  await wait(200);
 }
 report.persisted=Number(sql("SELECT COUNT(*) FROM message WHERE message_id IN ("+ids.join(",")+")"));
 // Wait for both scrape and Kafka export collection.
 await wait(35000);
 report.delivered_during_fault=received.filter(id=>ids.includes(id)).length;
 report.fault_snapshot=await snapshot(from);
 report.fault_diagnosis=await snapshot(from,true);
 report.fault_window={from,to:report.fault_snapshot.to,service:"message-worker"};
 const recoveryStart=Date.now();
 docker("unpause",container("relayim-message-worker"));paused=false;
 for(let i=0;i<300 && !ids.every(id=>received.includes(id));i++)await wait(100);
 await wait(3000);
 const delivered=received.filter(id=>ids.includes(id));
 report.delivered_after_recovery=new Set(delivered).size;
 report.missing=ids.filter(id=>!received.includes(id)).length;
 report.duplicates=delivered.length-new Set(delivered).size;
 report.recovery_seconds=Number(((Date.now()-recoveryStart)/1000).toFixed(2));
 await wait(15000);
 report.recovery_snapshot=await snapshot(from);
 report.recovery_diagnosis=await snapshot(from,true);
 report.received_message_ids=delivered;
 report.checks={
  all_persisted:report.persisted===ids.length,
  no_delivery_during_fault:report.delivered_during_fault===0,
  all_delivered_after_recovery:report.missing===0,
  no_duplicate_delivery:report.duplicates===0,
  route_diagnosis:report.fault_diagnosis.body.answer.conclusion[0].text.includes("路由消费者积压")
 };
 if(report.delivered_during_fault!==0 || report.missing!==0 || report.duplicates!==0)throw new Error("recovery assertions failed");
 const text=report.fault_diagnosis.body.answer.conclusion[0].text;
 if(!text.includes("路由消费者积压"))throw new Error("fault diagnosis did not identify route backlog");
 report.status="passed";
} catch(e) { report.failure_reason=e.message;process.exitCode=1; }
finally {
 monitor.kill();
 report.received_frames=receivedFrames;
 report.stream_commands=streamCommands;
 if(paused)docker("unpause",container("relayim-message-worker"));
 a?.close();b?.close();
 report.finished_at=new Date().toISOString();
 fs.mkdirSync("data/experiments",{recursive:true});
 fs.writeFileSync("data/experiments/relayim-latest.json",JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({status:report.status,accepted:report.accepted,persisted:report.persisted,delivered_during_fault:report.delivered_during_fault,delivered_after_recovery:report.delivered_after_recovery,missing:report.missing,duplicates:report.duplicates,failure_reason:report.failure_reason}));
}
