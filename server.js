'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomInt, randomUUID} = require('node:crypto');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const mark = '<meta name="ring-server" content="">';

if (process.argv[2] === '--pages') {
  const url = new URL(process.argv[3]);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw Error('Use the public HTTPS origin of the room server.');
  }
  if (!html.includes(mark)) throw Error('Start with the original index.html from the source bundle.');
  const output = path.join(__dirname, 'pages', 'index.html');
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(output, html.replace(mark, '<meta name="ring-server" content="'+url.origin+'">'));
  console.log('Ready for GitHub Pages: '+output);
  process.exit(0);
}

const engineSource = html.match(/<script id="engine">([\s\S]*?)<\/script>/)?.[1];
if (!engineSource) throw Error('index.html is missing the shared ring rules.');
const E = vm.runInNewContext(engineSource+'\nRingEngine', {}, {filename:'ring-engine.js', timeout:1000});
const rooms = new Map();
const origins = new Set((process.env.RING_WEB_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean));
const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const maxPlayerIdle = 20_000;
const maxLobby = 30 * 60_000;

const nameOf = value => typeof value === 'string' ? value.trim().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,20) : '';
function roomCode() {
  let code;
  do {
    code = String(randomInt(1000)).padStart(3,'0')+'-'+Array.from({length:3},()=>alpha[randomInt(alpha.length)]).join('');
  } while (rooms.has(code));
  return code;
}
function member(name,slot) {
  return {name, slot, token:randomUUID(), seen:Date.now(), input:E.blank(), tapped:{}, inputAt:0, ready:false, w:0, l:0, d:0};
}
function start(room) {
  room.matchId++;
  room.state=E.make(room.players.map(p=>p.name),room.rule,randomInt(2**32));
  room.recorded=false;
  for (const p of room.players) {
    p.input=E.blank();p.inputAt=0;p.tapped={};p.ready=false;
  }
}
function snapshot(room,p) {
  return {code:room.code, token:p.token, slot:p.slot, matchId:room.matchId,
    state:room.state, rematch:room.players.map(v=>v.ready),
    results:room.players.filter(v=>v.w+v.l+v.d>0).map(({name,w,l,d})=>({name,w,l,d})).sort((a,b)=>b.w-a.w),
    error:room.closed};
}
function fault(status,message) {throw Object.assign(Error(message),{status});}
function action(route,body) {
  if (route==='host') {
    const name=nameOf(body.name);
    if(!name) fault(400,'Enter a display name first.');
    if(rooms.size>=250) fault(503,'The server has reached its room limit. Try again shortly.');
    const code=roomCode(), host=member(name,0);
    const room={code,players:[host],watchers:new Map(),created:Date.now(),state:null,closed:null,
      rule:body.rule==='blitz'?'blitz':'classic',matchId:0,recorded:false};
    rooms.set(code,room);
    return snapshot(room,host);
  }
  const code=typeof body.code==='string'?body.code.toUpperCase():'';
  const room=rooms.get(code);
  if(!room) fault(404,'Room not found. Check the code with your friend.');
  if(route==='join'){
    if(room.closed) fault(404,'This room has ended.');
    const name=nameOf(body.name);
    if(!name) fault(400,'Enter a display name first.');
    const watcher=body.role==='watch';
    if(watcher&&room.watchers.size>=16) fault(409,'This room is at its spectator limit.');
    if(!watcher&&room.players.length===2) fault(409,'Both player slots are taken. You can spectate this match.');
    if(!watcher&&room.players.some(p=>p.name.toLowerCase()===name.toLowerCase())) fault(409,'Choose a different display name from the other fighter.');
    const p=member(name,watcher?-1:1);
    if(watcher) room.watchers.set(p.token,p);
    else {room.players.push(p);start(room);}
    return snapshot(room,p);
  }
  const p=room.players.find(m=>m.token===body.token)||room.watchers.get(body.token);
  if(!p) fault(404,'Your room session has expired.');
  const now=Date.now();
  p.seen=now;
  if(route==='leave'){
    if(p.slot<0) room.watchers.delete(p.token);
    else if(!room.closed){room.closed=p.name+' left the room.';room.closedAt=now;}
  }
  if(route==='sync'&&p.slot>=0&&room.state&&!room.closed){
    const v=body.input||{};
    const axis=n=>n===1?1:n===-1?-1:0;
    p.input={x:axis(v.x),z:axis(v.z),guard:v.guard===true,jab:v.jab===true,hook:v.hook===true};
    p.tapped.jab ||= p.input.jab;
    p.tapped.hook ||= p.input.hook;
    p.inputAt=now;
  }
  if(route==='rematch'){
    if(p.slot<0||room.state?.phase!=='done'||room.closed) fault(409,'This match is unavailable for a rematch.');
    p.ready=true;
    if(room.players.every(x=>x.ready)) start(room);
  }
  return snapshot(room,p);
}
function tick() {
  const now=Date.now();
  for (const room of rooms.values()) {
    if (room.closed) {
      if(now-room.closedAt>40_000)rooms.delete(room.code);
      continue;
    }
    for(const [token,p] of room.watchers)if(now-p.seen>maxPlayerIdle)room.watchers.delete(token);
    const missing=room.players.find(p=>now-p.seen>maxPlayerIdle);
    if(missing||(!room.state&&now-room.created>maxLobby)){
      room.closed=missing?missing.name+' disconnected.':'This lobby expired.';room.closedAt=now;
      continue;
    }
    if(!room.state||room.state.phase==='done') continue;
    const input=room.players.map(p=>{
      const v=now-p.inputAt<280?{...p.input,jab:p.input.jab||p.tapped.jab,hook:p.input.hook||p.tapped.hook}:E.blank();
      p.tapped={};
      return v;
    });
    E.step(room.state,input,1/60);
    if(room.state.phase==='done'&&!room.recorded){
      room.recorded=true;
      room.players.forEach((p,i)=>{
        if(room.state.winner<0)p.d++;
        else if(room.state.winner===i)p.w++;
        else p.l++;
      });
    }
  }
}
let prior=process.hrtime.bigint(), remainder=0;
setInterval(()=>{
  const now=process.hrtime.bigint();
  remainder+=Math.min(.2,Number(now-prior)/1e9);
  prior=now;
  while(remainder>=1/60){tick();remainder-=1/60;}
}, 15).unref();

async function requestBody(req) {
  let data='',bytes=0;
  for await (const chunk of req) {
    bytes+=chunk.length;
    if(bytes>3072) fault(413,'Request is too large.');
    data+=chunk.toString('utf8');
  }
  let body;
  try{body=JSON.parse(data);}catch{fault(400,'Invalid request.');}
  if(!body||typeof body!=='object'||Array.isArray(body)) fault(400,'Invalid request.');
  return body;
}
function send(res,status,value){
  const content=JSON.stringify(value);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Content-Length':Buffer.byteLength(content)});
  res.end(content);
}
const attempts=new Map();
setInterval(()=>attempts.clear(),60_000).unref();
const server=http.createServer({requestTimeout:10_000,headersTimeout:8_000},async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(req.method==='GET'&&(pathname==='/'||pathname==='/index.html')){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff'});
      res.end(html.includes(mark)?html:html.replace(/<meta name="ring-server" content="[^"]*">/,mark));return;
    }
    if(req.method==='GET'&&pathname==='/health'){
      send(res,200,{ok:true});return;
    }
    const route=pathname.match(/^\/api\/ring\/(host|join|sync|rematch|leave)$/)?.[1];
    if(!route){send(res,404,{error:'Page not found.'});return;}
    const origin=req.headers.origin;
    if(origin){
      const host=origin.startsWith('https://')?origin.slice(8):origin.startsWith('http://')?origin.slice(7):'';
      if(host!==req.headers.host&&!origins.has(origin)){send(res,403,{error:'This site is not connected to the room server.'});return;}
      res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
      res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Max-Age','600');
    }
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
    if(req.method!=='POST'){send(res,405,{error:'Method not allowed.'});return;}
    if(route==='host'||route==='join'){
      const ip=req.socket.remoteAddress,count=attempts.get(ip)||0;
      if(count>=90){send(res,429,{error:'Too many room requests. Try again in a minute.'});return;}
      attempts.set(ip,count+1);
    }
    send(res,200,action(route,await requestBody(req)));
  }catch(error){
    if(!res.headersSent)send(res,error.status||500,{error:error.status?error.message:'The room server hit an error.'});
    if(!error.status)console.error(error);
  }
});
const port=Number(process.env.PORT||8080);
server.listen(port,process.env.BIND||'0.0.0.0',()=>console.log('Ring King server listening on port '+server.address().port));
