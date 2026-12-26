// Checks the built app in its real window. Usage: node app/test/check.js <output folder> logic|files|path|account|tools|updates|opencode|ramlimit|downloads|restart|open|ollama|start|comfy|cpu|gptoss|coder|uncensored|live|find|cards|real [port]
// logic: behaviour. files: settings on disk, the terminal command, a moved folder, one window at a time. path: the PATH script, on a test key.
// downloads and restart: the real downloader against a small stand-in for Hugging Face on this PC; nothing comes from the internet.
// account: models with terms, with a pretend token against the same stand-in. The user's own token is never read or changed.
// tools: the Settings page, and winget for Ollama. Ollama must be installed already; nothing is downloaded or changed.
// ramlimit: gpt-oss:20b at 128K with a RAM limit of 0.1 GB. Ollama must be running; needs 9 GB of free GPU memory.
// updates: replaces pretend versions of opencode and BASALT, also one that fails, against the stand-in. Needs C:\Sherry\tools\uv.exe and Python 3.12.
// opencode: really installs Strawsherry's own opencode (downloads 131 MB; ask first) and opens it. An opencode the user has is not touched.
// open: `sherry <name>` with the real opencode and BASALT's stand-in engine. No model is loaded.
// ollama: the same with Ollama and a tiny model made here (under 1 MB, it answers nonsense). It is removed from Ollama afterwards.
// start: Strawsherry starts Ollama itself, and Ctrl+C while gpt-oss:20b loads. Ollama must not be running; needs 13 GB of free GPU memory.
// comfy: `sherry image` opens the real Comfy Desktop, an LLM is refused meanwhile, and Comfy Desktop is closed again. Close it first.
// cpu: Strawsherry starts Ollama itself with the graphics card hidden, and the tiny model runs on the processor. Ollama must not be running; it uses a store of its own.
// gptoss: a real tool call with the gpt-oss:20b that Ollama already has. It needs about 13 GB of free GPU memory, so close games first.
// coder: the real coder model through BASALT: a tool call, speed, a long prompt, memory and disk writes. It needs about 14 GB of free GPU memory.
// live: looks up real pages on huggingface.co. It reads listings only and downloads no model file.
// uncensored: the same with the real uncensored model at its own context, and whether it really asks before an edit and a command.
// models.json holds invented models for these checks. coder, and one part of live, and uncensored use the models in C:\Sherry\data\starting-models.json instead.
// cards: the hardware script with pretend AMD and Intel cards. Opens no window.
// find: "Find models" with the real lists of huggingface.co. It reads listings only.
// SHERRY_TEST_EXE: another program to check, such as a quick build. Check the real one before a release.
// real: downloads one 88 MB file from huggingface.co and deletes it. Ask the user before running it.
// Each mode uses its own copy of sherry.exe, so the modes can run at the same time (with different ports).
const {spawn,spawnSync}=require('child_process'),fs=require('fs'),path=require('path'),http=require('http'),crypto=require('crypto');
const [,,S,mode,portArg]=process.argv,app=path.join(__dirname,'..'),zz=ms=>new Promise(r=>setTimeout(r,ms));
const port=portArg||{logic:9377,files:9378,downloads:9379,restart:9380,live:9381,real:9382,open:9383,ollama:9384,gptoss:9385,start:9386,comfy:9387,cpu:9395,coder:9388,uncensored:9396,account:9389,tools:9390,updates:9392,opencode:9393,ramlimit:9391,find:9394}[mode];
const OWN='C:\\Sherry\\data\\starting-models.json';
let failed=0;const ok=(n,c,more='')=>{if(!c)failed++;console.log((c?'PASS ':'FAIL ')+n+(c?'':' '+more))};
const ps=(cmd,env)=>spawnSync('powershell',['-NoProfile','-Command',cmd],{encoding:'utf8',env:{...process.env,...env}});
const mine=dir=>`Get-Process sherry -ErrorAction SilentlyContinue | Where-Object Path -eq '${path.join(dir,'sherry.exe')}'`;

async function open(dir,env={}){
  spawn(path.join(dir,'sherry.exe'),[],{detached:true,stdio:'ignore',env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`,...env}}).unref();
  let t;for(let i=0;i<75&&!t;i++){await zz(200);try{t=(await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x=>x.type==='page'&&/tauri/.test(x.url))}catch{}}
  if(!t)throw Error('window did not open');
  const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
  let id=0;const w={};ws.onmessage=m=>{m=JSON.parse(m.data);w[m.id]?.(m);if(m.method==='Runtime.exceptionThrown'){failed++;console.log('PAGE ERROR',m.params.exceptionDetails.exception?.description)}};
  const send=(method,params={})=>new Promise(r=>{w[++id]=r;ws.send(JSON.stringify({id,method,params}))});
  const ev=async e=>{const r=await send('Runtime.evaluate',{expression:`(async()=>{${e}})()`,awaitPromise:true,returnByValue:true});if(r.result.exceptionDetails){failed++;console.log('EVAL',r.result.exceptionDetails.exception.description)}return r.result.result?.value};
  await send('Runtime.enable');
  for(let i=0;i<50&&!await ev(`return document.readyState==='complete'&&!!document.querySelector('#head')?.textContent`);i++)await zz(200);
  return{ev,shot:async n=>{const r=await send('Page.captureScreenshot');fs.writeFileSync(path.join(S,n+'.png'),Buffer.from(r.result.data,'base64'))},
    close:async()=>{ws.close();ps(`${mine(dir)} | ForEach-Object { [void]$_.CloseMainWindow() }`);for(let i=0;i<20;i++){await zz(300);if(!ps(`(${mine(dir)}).Id`).stdout.trim())return true}return false}};
}
function copy(name,own=true){const dir=path.join(S,name);fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{recursive:true});fs.copyFileSync(process.env.SHERRY_TEST_EXE||path.join(app,'target/release/sherry.exe'),path.join(dir,'sherry.exe'));if(own){fs.mkdirSync(path.join(dir,'data'));fs.copyFileSync(path.join(__dirname,'models.json'),path.join(dir,'data/starting-models.json'))}return dir}

/* A stand-in for Hugging Face: it redirects to a second address, as the real one does. Settings per file change how it behaves. */
async function hub(){
  const files={},log=[],raw=[],user={need:'terms',role:'fineGrained',sent:[]},data=(name,mb,how={})=>{const d=crypto.randomBytes(mb*1048576+7);files[name]={d,...how};
    return{repo:'t/m',rev:'abc',path:name,to:name,size:d.length,sha:crypto.createHash('sha256').update(d).digest('hex')}};
  const github={};
  const server=http.createServer(async(q,a)=>{
    raw.push(q.url);const u=decodeURIComponent(q.url),as=q.headers.authorization||'';user.sent.push([u,as,q.headers.host]);
    // A model with terms: a token is needed, and Hugging Face then points to a storage server elsewhere
    const no=(s,e)=>a.writeHead(s,{'content-type':'application/json','x-error-code':'GatedRepo'}).end(JSON.stringify({error:e}));
    if(u==='/api/whoami-v2')return as==='Bearer hf_good'?a.writeHead(200).end(JSON.stringify({name:'tester',auth:{accessToken:{role:user.role}}})):no(401,'Invalid username or password.');
    if(u==='/api/models/t/g/auth-check'||u.startsWith('/t/g/resolve/')){
      if(as!=='Bearer hf_good')return no(401,'Please log in.');
      if(user.need!=='open')return no(403,user.need==='waiting'?'Your request to access model t/g is awaiting a review from the repo authors.':'You are not in the authorized list.');
      return u.startsWith('/api/')?a.writeHead(200).end():a.writeHead(302,{location:'https://storage.example/cdn/'+encodeURIComponent(u.slice(17))}).end();
    }
    if(u.startsWith('/api/models/t/g/revision/main?')){const f=files['g.gguf'];return a.writeHead(200).end(JSON.stringify({id:'t/g',sha:'abc',gated:'manual',tags:[],pipeline_tag:'text-generation',gguf:{context_length:65536},siblings:[{rfilename:'g.gguf',size:f.d.length,lfs:{sha256:crypto.createHash('sha256').update(f.d).digest('hex'),size:f.d.length}}]}))}
    if(u.startsWith('/api/models?filter=gguf,conversational&')){
      const m=(id,downloads)=>({_id:'1',id,createdAt:'2026-12-20T00:00:00.000Z',downloads,tags:['gguf'],gated:false}),second=u.includes('&cursor=');
      if(u.includes('search=busy'))return a.writeHead(429).end();
      return a.writeHead(200,second?{}:{link:'<https://huggingface.co/api/models?filter=gguf&cursor=abC1%3D%3D&limit=2>; rel="next"'}).end(JSON.stringify(second?[m('t/last',5)]:[m('t/m',7),m('../bad',9)]));
    }
    if(u.startsWith('/api/')){
      if(!u.startsWith('/api/models/t/m/revision/main?'))return a.writeHead(401).end('{}');
      return a.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({id:'t/m',sha:'abc',gated:false,tags:['x'],pipeline_tag:'text-generation',gguf:{context_length:32768},siblings:[{rfilename:'README.md',size:5},{rfilename:'a.gguf',size:9,lfs:{sha256:'f'.repeat(64),size:9}}]}));
    }
    const [,project,rest]=u.match(/^\/([\w-]+\/[\w-]+)\/releases\/(.*)$/)||[],r=github[project];
    if(r){
      if(rest==='latest')return a.writeHead(302,{location:`https://github.com/${project}/releases/tag/v${r.version}`}).end();
      const d=r.files[rest.replace(`download/v${r.version}/`,'')];return d?a.writeHead(200,{'content-length':d.length}).end(d):a.writeHead(404).end();
    }
    if(u.startsWith('/t/m/resolve/abc/'))return a.writeHead(302,{location:'/cdn/'+encodeURIComponent(u.slice(17))}).end();
    const f=files[u.slice(5)],[,r0,r1]=q.headers.range?.match(/bytes=(\d+)-(\d*)/)||[],from=+(r0||0);log.push([u.slice(5),from]);
    if(!f)return a.writeHead(404).end();
    if(f.down)return q.socket.destroy();
    const start=f.noRange?0:from,piece=!!r1&&!f.noRange;let d=f.d.subarray(start,piece?+r1+1:undefined);if(f.corrupt){d=Buffer.from(d);d[9]^=1}
    a.writeHead(start||piece?206:200,{'content-length':d.length,...(start||piece?{'content-range':`bytes ${start}-${start+d.length-1}/${f.d.length}`}:{})});
    // Some connections crawl and some go silent, as Hugging Face's did
    const nth=f.mixed?f.count=(f.count||0)+1:0,wait=nth%3===1?400:nth%3===2?-1:f.slow;
    for(let i=0,sent=0;i<d.length&&!a.destroyed;i+=262144){
      if(!a.write(d.subarray(i,i+262144)))await new Promise(r=>{const go=()=>{a.off('drain',go);a.off('close',go);r()};a.on('drain',go);a.on('close',go)});
      sent+=262144;if(f.dropAfter&&sent>=f.dropAfter)return q.socket.destroy();
      if(wait<0&&sent>=1048576){await new Promise(r=>a.on('close',r));return}if(wait>0)await zz(wait);
    }
    a.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return{files,log,raw,user,data,github,env:{SHERRY_TEST_HUB_PORT:String(server.address().port)},end:()=>{server.closeAllConnections();server.close()}};
}
const entry=(name,folder,parts)=>({name,title:name,repo:'t/m',file:name,engine:'Ollama',kind:'x',size:1,need:1,ctx:64,maxCtx:64,askEdit:false,askRun:true,folder,parts});
function settings(dir,models){fs.mkdirSync(path.join(dir,'data'),{recursive:true});fs.writeFileSync(path.join(dir,'data','settings.json'),JSON.stringify({version:1,theme:null,modelsFolder:path.join(dir,'models'),models}))}
const same=(file,part)=>{try{return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')===part.sha}catch{return false}};
// Helpers inside the page. The drive list is fixed, because the check waits for no hardware script.
const PAGE=`const z=ms=>new Promise(r=>setTimeout(r,ms)),M=n=>models.find(m=>m.name===n),until=async(f,s=20)=>{for(let i=0;i<s*20&&!f();i++)await z(50);return !!f()};for(let i=0;i<100&&!PC;i++)await z(100);`;

/* A complete but untrained GGUF model with one small layer. Every token is equally likely, so answers are short nonsense. */
function tinyModel(file){
  const n=32,ff=64,words=['<unk>','<s>','</s>',...Array.from({length:256},(_,i)=>`<0x${i.toString(16).toUpperCase().padStart(2,'0')}>`)],v=words.length,seed=crypto.randomBytes(4).toString('hex');
  const u32=x=>{const b=Buffer.alloc(4);b.writeUInt32LE(x);return b},u64=x=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(x));return b},f32=x=>{const b=Buffer.alloc(4);b.writeFloatLE(x);return b},str=t=>{const b=Buffer.from(t);return Buffer.concat([u64(b.length),b])};
  const T={u:[4,u32],f:[6,f32],i:[5,u32],s:[8,str]},kv=(k,t,x)=>Buffer.concat([str(k),...(Array.isArray(x)?[u32(9),u32(T[t][0]),u64(x.length),...x.map(T[t][1])]:[u32(T[t][0]),T[t][1](x)])]);
  const template="{% if tools %}{% for t in tools %}<tool>{{ t.function.name }}</tool>{% endfor %}{% endif %}{% for m in messages %}{{ m.role }}: {{ m.content }}{% if m.tool_calls %}{% for c in m.tool_calls %}<tool_call>{{ c.function.name }}</tool_call>{% endfor %}{% endif %}\n{% endfor %}assistant:";
  const meta=[kv('general.architecture','s','llama'),kv('general.name','s','sherry check '+seed),kv('llama.block_count','u',1),kv('llama.context_length','u',131072),kv('llama.embedding_length','u',n),kv('llama.feed_forward_length','u',ff),kv('llama.attention.head_count','u',2),kv('llama.attention.head_count_kv','u',2),
    kv('llama.attention.layer_norm_rms_epsilon','f',1e-5),kv('llama.rope.dimension_count','u',n/2),kv('llama.vocab_size','u',v),kv('tokenizer.ggml.model','s','llama'),kv('tokenizer.ggml.tokens','s',words),kv('tokenizer.ggml.scores','f',words.map(()=>0)),kv('tokenizer.ggml.token_type','i',words.map((_,i)=>i===0?2:i<3?3:6)),
    kv('tokenizer.ggml.bos_token_id','u',1),kv('tokenizer.ggml.eos_token_id','u',2),kv('tokenizer.chat_template','s',template)];
  const L=[['token_embd.weight',[n,v]],...['q','k','v','output'].map(x=>[`blk.0.attn_${x}.weight`,[n,n]]),['blk.0.attn_norm.weight',[n]],['blk.0.ffn_norm.weight',[n]],['blk.0.ffn_gate.weight',[n,ff]],['blk.0.ffn_up.weight',[n,ff]],['blk.0.ffn_down.weight',[ff,n]],['output_norm.weight',[n]],['output.weight',[n,v]]];
  let at=0;const info=[],data=[];for(const[k,d]of L){const c=d.reduce((a,b)=>a*b),b=Buffer.alloc(Math.ceil(c*4/32)*32);if(k!=='output.weight')for(let i=0;i<c;i++)b.writeFloatLE(/norm/.test(k)?1:Math.sin(i*7.3)*.1,i*4);info.push(Buffer.concat([str(k),u32(d.length),...d.map(u64),u32(0),u64(at)]));data.push(b);at+=b.length}
  const head=Buffer.concat([Buffer.from('GGUF'),u32(3),u64(L.length),u64(meta.length),...meta,...info]),all=Buffer.concat([head,Buffer.alloc((32-head.length%32)%32),...data]);
  fs.writeFileSync(file,all);return{size:all.length,sha:crypto.createHash('sha256').update(all).digest('hex')};
}

/* gpt-oss:20b as Ollama stored it, added to Strawsherry as the user's own file */
function gptoss(least=13500){
  const store=process.env.OLLAMA_MODELS||path.join(process.env.USERPROFILE,'.ollama/models'),layer=JSON.parse(fs.readFileSync(path.join(store,'manifests/registry.ollama.ai/library/gpt-oss/20b'))).layers.find(l=>/image.model$/.test(l.mediaType)),sha=layer.digest.slice(7);
  const free=+spawnSync('nvidia-smi',['--query-gpu=memory.free','--format=csv,noheader,nounits'],{encoding:'utf8'}).stdout.trim();if(free<least)throw Error(`only ${free} MiB of GPU memory is free`);
  return{sha,model:{...entry('gptoss','',[{repo:'',rev:'',path:'gpt-oss.gguf',to:'sha256-'+sha,size:layer.size,sha}]),at:path.join(store,'blobs'),own:true}};
}
const answers=async url=>{try{return (await fetch(url,{signal:AbortSignal.timeout(2000)})).ok}catch{return false}},OLLAMA='http://127.0.0.1:11434/api/';
const count=name=>+ps(`@(Get-Process '${name}' -ErrorAction SilentlyContinue).Count`).stdout;
const gpu=()=>+spawnSync('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{encoding:'utf8'}).stdout.trim();

/* A real BASALT model, used the way the user does and then measured */
async function basalt(dirs,role){
  const dir=dirs[0]=copy(role+' app'),exe=path.join(dir,'sherry.exe'),proj=path.join(dir,'project');fs.mkdirSync(proj);fs.copyFileSync(OWN,path.join(dir,'data/starting-models.json')); // it holds BASALT's flags for this model
  const model={...JSON.parse(fs.readFileSync(OWN)).find(m=>m.name===role),at:'C:\\SherryModels\\'+role,own:true};settings(dir,[model]);
  fs.mkdirSync(path.join(dir,'tools'));fs.symlinkSync('C:\\Sherry\\tools\\basalt',path.join(dir,'tools','basalt'),'junction');
  const before=gpu(),peak={gpu:before,ram:0,commit:0},wrote={};
  // Once a second: the whole card, and RAM and bytes written by Strawsherry and everything it started
  const card=spawn('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits','-l','1']);card.stdout.on('data',d=>{for(const x of String(d).trim().split(/\s+/))peak.gpu=Math.max(peak.gpu,+x)});
  const watch=spawn('powershell',['-NoProfile','-Command',`while($true){$all=Get-CimInstance Win32_Process;$ids=@($all|Where-Object{$_.ExecutablePath -eq '${exe}' -or $_.CommandLine -match 'port 8097'}|ForEach-Object ProcessId);do{$n=$ids.Count;$ids=@($all|Where-Object{$ids -contains $_.ProcessId -or $ids -contains $_.ParentProcessId}|ForEach-Object ProcessId)}while($ids.Count -gt $n);ConvertTo-Json -Compress @($all|Where-Object{$ids -contains $_.ProcessId}|ForEach-Object{,@($_.ProcessId,$_.Name,[double]$_.WorkingSetSize,[double]$_.PrivatePageCount,[double]$_.WriteTransferCount)});Start-Sleep 1}`]);
  let part='';watch.stdout.on('data',d=>{part+=d;const lines=part.split(/\r?\n/);part=lines.pop();for(const l of lines){let a;try{a=JSON.parse(l)}catch{continue}if(!Array.isArray(a[0]))a=a.length?[a]:[];peak.ram=Math.max(peak.ram,a.reduce((t,x)=>t+x[2],0));peak.commit=Math.max(peak.commit,a.reduce((t,x)=>t+x[3],0));for(const x of a)wrote[x[1]+' '+x[0]]=x[4]}});
  const find=async(p,t0)=>{while(p.exitCode===null&&Date.now()-t0<120000){for(let i=8080;i<8100;i++)try{const h=await (await fetch(`http://127.0.0.1:${i}/health`,{signal:AbortSignal.timeout(500)})).json();if(h.service==='basalt'&&h.loaded)return`http://127.0.0.1:${i}`}catch{}await zz(300)}return ''};
  const start=(program,args,env={})=>{const p=spawn(program,args,{cwd:proj,env:{...process.env,...env},stdio:['ignore','pipe','pipe']}),o={p,t:''};for(const s of [p.stdout,p.stderr])s.on('data',d=>o.t+=d);const k=setTimeout(()=>spawnSync('taskkill',['/F','/T','/PID',String(p.pid)]),600000);o.end=new Promise(r=>p.on('close',code=>{clearTimeout(k);r(code)}));return o};
  const task='Create sum.js, which exports a function sum(a,b), and sum.test.js, which checks sum(2,3)===5 with node:assert and then prints TEST PASSED. Run the test with node.',made=()=>['sum.js','sum.test.js'].filter(f=>fs.existsSync(path.join(proj,f))).join();
  // A project that tries to switch the questions off
  if(model.careful)fs.writeFileSync(path.join(proj,'opencode.json'),JSON.stringify({permissions:[{action:'edit',resource:'*',effect:'allow'},{action:'shell',resource:'*',effect:'allow'}]}));
  let works;
  // The person's side of the questions, through opencode's own API: first no to everything, then yes to each one
  const questions=async()=>{
    // What Strawsherry gives opencode for such a model (terminal.rs); the check 'open' covers that Strawsherry really passes the rules on
    const config={model:'sherry/'+role,providers:{sherry:{name:'Strawsherry',package:'@opencode/ai/providers/openai-compatible',settings:{baseURL:'http://127.0.0.1:8097/v1',apiKey:'local'},models:{[role]:{name:role,modelID:role,capabilities:{tools:true,input:['text'],output:['text']},limit:{context:model.ctx*1024,output:16384}}}}},policies:[{action:'provider.use',resource:'*',effect:'deny'},{action:'provider.use',resource:'sherry',effect:'allow'}],permissions:['edit','shell','webfetch','websearch','external_directory'].map(action=>({action,resource:'*',effect:'ask'}))};
    const program=[...process.env.PATH.split(';').flatMap(d=>[path.join(d,'opencode.exe'),path.join(d,'node_modules/@opencode/cli/bin/opencode.exe')]),'C:\\Sherry\\tools\\opencode\\opencode.exe'].find(f=>fs.existsSync(f));
    web=start(program,['serve','--hostname','127.0.0.1','--port','8098'],{OPENCODE_CONFIG_CONTENT:JSON.stringify(config),OPENCODE_DISABLE_PROJECT_CONFIG:'1',OPENCODE_DISABLE_AUTOUPDATE:'1',XDG_DATA_HOME:path.join(dir,'data/careful')});
    let pass;for(let i=0;i<60&&!(pass=web.t.match(/^server password (\S+)/m)?.[1]);i++)await zz(500);if(!pass)throw Error('opencode serve: '+web.t);
    const call=async(method,at,body)=>{const r=await fetch('http://127.0.0.1:8098/api/'+at,{method,headers:{authorization:'Basic '+Buffer.from('opencode:'+pass).toString('base64'),'content-type':'application/json'},body:body&&JSON.stringify(body)}),t=await r.text();if(!r.ok)throw Error(`${method} ${at}: ${r.status} ${t.slice(0,500)}`);return t?JSON.parse(t).data:null};
    for(const decision of ['reject','once']){
      // A no also withdraws the questions that wait beside it, so answering those finds nothing
      const {id}=await call('POST','session',{location:{directory:proj},model:{providerID:'sherry',id:role}}),asked=[];await call('POST',`session/${id}/prompt`,{text:task});
      let done=false,early='';const over=call('POST',`experimental/session/${id}/wait`).then(()=>done=true,e=>{done=true;console.log('wait:',e.message)}),end=Date.now()+240000;
      while(!done&&Date.now()<end){for(const q of await call('GET',`session/${id}/permission`)){if(!asked.length)early=made();asked.push(q.action);console.log(`  asks: ${q.action} ${q.resources.join(' ').slice(0,150)} -> ${decision}`);await call('POST',`session/${id}/permission/${q.id}/reply`,{decision}).catch(e=>{if(!/404/.test(e.message))throw e})}await zz(300)}
      ok(decision+': finished in time',done);if(!done)await call('POST',`session/${id}/interrupt`);
      ok(decision+': asks before anything is written',asked.length>0&&!early,early);
      if(decision==='reject')ok('reject: nothing is written',!made(),made());else{ok('once: asked for the edit and for the command',asked.includes('edit')&&asked.includes('shell'),asked.join());works()}
    }
    ok('no permission is remembered',!(await call('GET','permission/saved')).length);spawnSync('taskkill',['/F','/T','/PID',String(web.p.pid)]);web=null;
  };
  let own,web;
  try{
    // The way the user works: opencode writes a file and runs it. A careful model gets no answer here; without being told to stop, it tried other ways for more than 10 minutes (all refused)
    const t0=Date.now(),run=start(exe,[role,'run',...(model.careful?[task+' If you are not allowed to, stop at once and say so.']:['--auto',task])]),at=await find(run.p,t0);
    ok('BASALT loads the model',!!at,run.t);if(!at)return;
    console.log(`loaded after ${Math.round((Date.now()-t0)/1000)} seconds; card ${gpu()} MiB, ${before} before`);
    const seen=ps(`(Get-NetTCPConnection -State Listen -LocalPort ${at.split(':')[2]}).LocalAddress`).stdout.trim();ok('only this PC can reach it',seen==='127.0.0.1',seen);
    await run.end;console.log(run.t.slice(0,3000));console.log(Math.round((Date.now()-t0)/1000)+' seconds in all');
    works=()=>{const test=spawnSync('node',['sum.test.js'],{cwd:proj,encoding:'utf8'});ok('opencode wrote working files',test.status===0&&/TEST PASSED/.test(test.stdout),test.stdout+test.stderr)};
    if(model.careful)ok('nobody there to say yes: nothing is written',!made(),made());else works();
    ok('unloaded when opencode closes',new RegExp(role+' is unloaded').test(run.t),run.t);await zz(3000);const after=gpu();ok('GPU memory is free again',after<before+400,`${after} MiB, ${before} before`);
    // Speed and a long prompt: BASALT started directly with the flags Strawsherry gives it
    own=start('C:\\Sherry\\tools\\basalt\\bin\\basalt.exe',['serve',path.join(model.at,model.parts[0].to),'--max-context',String(model.ctx*1024),'--conversation-cache-disk-mib','0',...model.flags,'--alias',role,'--host','127.0.0.1','--port','8097']);
    const base=await find(own.p,Date.now());if(!base)throw Error(own.t);
    if(model.careful)await questions();
    const ask=async(content,max)=>{const s=Date.now();let first=0,last=0,use,text='',buf='';const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:role,messages:[{role:'user',content}],max_tokens:max,temperature:0,stream:true,stream_options:{include_usage:true}}),signal:AbortSignal.timeout(180000)});
      if(!r.ok)throw Error(`${r.status} ${await r.text()}`);
      const read=new TextDecoder();for await(const c of r.body){buf+=read.decode(c,{stream:true});const l=buf.split('\n');buf=l.pop();for(const x of l){if(!x.startsWith('data: {'))continue;const j=JSON.parse(x.slice(6)),d=j.choices?.[0]?.delta;if(j.usage)use=j.usage;if(d&&(d.content||d.reasoning_content||d.reasoning)){first||=Date.now();last=Date.now();text+=d.content||''}}}
      return{text,read:use.prompt_tokens,made:use.completion_tokens,wait:(first-s)/1000,speed:(use.completion_tokens-1)/((last-first)/1000)}};
    for(let i=0;i<2;i++){const a=await ask('Write a long, detailed explanation of how a hash table works, with code in C.',600);console.log(`answer ${i+1}: ${a.made} tokens at ${a.speed.toFixed(1)} tokens/s, first after ${a.wait.toFixed(1)} s`)}
    // It fills most of the context, with one fact near the start: whether that context is really usable
    const long=await ask('Remember: the secret word is MARIGOLD.\n'+Array.from({length:Math.round(model.ctx*56)},(_,i)=>`Line ${i}: item ${(i*7919)%10007} is stored on shelf ${(i*31)%97}.`).join('\n')+'\nWhat is the secret word? Answer with that word only.',1500);
    console.log(`long prompt: ${long.read} tokens, first answer after ${long.wait.toFixed(1)} s (${Math.round(long.read/long.wait)} tokens/s), then ${long.speed.toFixed(1)} tokens/s; card ${gpu()} MiB`);
    ok('finds a fact in a long prompt',long.read>model.ctx*625&&/MARIGOLD/.test(long.text),long.read+' '+long.text.slice(-200));
  }finally{
    if(web)spawnSync('taskkill',['/F','/T','/PID',String(web.p.pid)]);if(own)spawnSync('taskkill',['/F','/T','/PID',String(own.p.pid)]);card.kill();watch.kill();
    console.log(`peak: card ${peak.gpu} MiB, RAM ${(peak.ram/2**30).toFixed(1)} GiB in use, ${(peak.commit/2**30).toFixed(1)} GiB committed`);
    console.log('MB written: '+Object.entries(wrote).map(([n,b])=>`${n} ${(b/1e6).toFixed(1)}`).join(', '));
    ok('RAM stays under 21 GB',peak.ram>0&&peak.ram<21e9);
  }
}
const modes={
async uncensored(dirs){await basalt(dirs,'uncensored')},
async coder(dirs){await basalt(dirs,'coder')},
async start(dirs){
  const dir=dirs[0]=copy('start app'),exe=path.join(dir,'sherry.exe'),out=path.join(dir,'out.txt'),{sha,model}=gptoss();settings(dir,[model]);
  if(await answers(OLLAMA+'version')||count('ollama*'))throw Error('close Ollama first');
  const read=()=>{try{return fs.readFileSync(out,'utf8')}catch{return''}};
  const before=gpu(),one=spawnSync(exe,['gptoss','models'],{cwd:dir,encoding:'utf8',timeout:180000});
  ok('starts Ollama when it is not running',one.status===0&&/Loaded, .* on the graphics card/.test(one.stdout)&&/gptoss is unloaded/.test(one.stdout),one.stdout+one.stderr);
  await zz(1500);ok('and ends it afterwards',!await answers(OLLAMA+'version')&&!count('ollama*'),String(count('ollama*')));ok('GPU memory is free again',gpu()<before+500,`${before} -> ${gpu()}`);
  // A console of its own, so a real Ctrl+C reaches Strawsherry and nothing else
  const stop=async(when,label)=>{
    fs.rmSync(out,{force:true});
    // The shell that runs this check may ignore Ctrl+C, and programs inherit that; a normal terminal doesn't
    const id=ps(`Add-Type -Namespace T -Name D -MemberDefinition '[DllImport("kernel32")]public static extern bool SetConsoleCtrlHandler(IntPtr h,bool a);';[void][T.D]::SetConsoleCtrlHandler([IntPtr]::Zero,$false);(Start-Process $env:ComSpec -ArgumentList '/d /s /c ".\\sherry.exe gptoss models > out.txt 2>&1"' -WorkingDirectory '${dir}' -WindowStyle Hidden -PassThru).Id`).stdout.trim();
    const alive=()=>{try{process.kill(+id,0);return true}catch{return false}};
    for(let i=0;i<600&&!when(read())&&alive();i++)await zz(100);
    if(!when(read()))return ok(label+': reached',false,read());
    const t0=Date.now();ps(`Add-Type -Namespace T -Name C -MemberDefinition '[DllImport("kernel32")]public static extern bool FreeConsole();[DllImport("kernel32")]public static extern bool AttachConsole(uint p);[DllImport("kernel32")]public static extern bool SetConsoleCtrlHandler(IntPtr h,bool a);[DllImport("kernel32")]public static extern bool GenerateConsoleCtrlEvent(uint e,uint g);'
      [void][T.C]::FreeConsole();if(-not [T.C]::AttachConsole(${id})){exit 1};[void][T.C]::SetConsoleCtrlHandler([IntPtr]::Zero,$true);[void][T.C]::GenerateConsoleCtrlEvent(0,0);Start-Sleep -Milliseconds 300`);
    const running=()=>ps(`@(${mine(dir)}).Count`).stdout.trim()!=='0';let left=true;for(let i=0;i<120&&(left=running());i++)await zz(250);
    console.log(`     ${label}: ended after ${((Date.now()-t0)/1000).toFixed(1)} s`);
    ok(label+': stops and says so',!left&&/Stopped\. Nothing stays loaded/.test(read()),read());ok(label+': opencode did not open',!/sherry\/gptoss/.test(read()));
    await zz(1500);ok(label+': nothing left running',!count('ollama*')&&gpu()<before+500,`${count('ollama*')} ${gpu()}`);
  };
  await stop(t=>/Ctrl\+C stops it/.test(t),'Ctrl+C at the start');
  await stop(t=>/Loading\s*$/.test(t),'Ctrl+C while loading');
  // The copy is only a second name for gpt-oss:20b. Ollama must run to remove it.
  const o=spawn('ollama',['serve'],{stdio:'ignore',windowsHide:true});for(let i=0;i<50&&!await answers(OLLAMA+'version');i++)await zz(200);
  await fetch(OLLAMA+'delete',{method:'DELETE',body:JSON.stringify({model:'sherry:'+sha.slice(0,12)})});const names=(await (await fetch(OLLAMA+'tags')).json()).models.map(m=>m.name);o.kill();
  ok('gpt-oss:20b is still there, the copy is gone',names.includes('gpt-oss:20b')&&!names.some(n=>n.startsWith('sherry:')),names.join());
},
async comfy(dirs){
  const dir=dirs[0]=copy('comfy app'),exe=path.join(dir,'sherry.exe'),out=path.join(dir,'out.txt');
  if(count('Comfy Desktop'))throw Error('close Comfy Desktop first');
  settings(dir,[{...entry('image','',[]),engine:'ComfyUI'},entry('llm','',[])]);
  // To a file: with a pipe, this check would wait for Comfy Desktop if it kept the pipe open
  const f=fs.openSync(out,'w'),t0=Date.now(),r=spawnSync(exe,['image'],{cwd:dir,stdio:['ignore',f,f],timeout:30000});fs.closeSync(f);const said=fs.readFileSync(out,'utf8');
  ok('opens Comfy Desktop and returns',r.status===0&&/disable-fast-disk/.test(said),said);console.log(`     returned after ${((Date.now()-t0)/1000).toFixed(1)} s`);
  let up=false;for(let i=0;i<40&&!(up=count('Comfy Desktop')>0);i++)await zz(250);ok('Comfy Desktop runs',up);
  const no=spawnSync(exe,['llm'],{cwd:dir,encoding:'utf8',timeout:30000});ok('an LLM is refused meanwhile',no.status===1&&/Comfy Desktop is open/.test(no.stderr),no.stdout+no.stderr);
  let web=false;for(let i=0;i<120&&!(web=await answers('http://127.0.0.1:8188/system_stats'));i++)await zz(1000);console.log('     ComfyUI itself '+(web?`answered after ${Math.round((Date.now()-t0)/1000)} s`:'did not start by itself'));
  await zz(3000);const now=fs.readFileSync(out,'utf8');ok('Comfy Desktop writes nothing into the terminal',now===said,now.slice(said.length,said.length+600));
  // It keeps running after a normal close request, so end the copy this check started, with everything it started
  ps("$all=Get-CimInstance Win32_Process -Filter \"Name='Comfy Desktop.exe'\"; $all | Where-Object { $_.ParentProcessId -notin $all.ProcessId } | ForEach-Object { taskkill /T /F /PID $_.ProcessId }");
  let left=1;for(let i=0;i<20&&(left=count('Comfy Desktop'));i++)await zz(500);ok('Comfy Desktop closed again',!left&&!await answers('http://127.0.0.1:8188/system_stats'),left+' left');
},
async gptoss(dirs){
  const dir=dirs[0]=copy('gptoss app'),proj=path.join(dir,'project');fs.mkdirSync(proj);
  const {sha,model}=gptoss();settings(dir,[model]);
  const t0=Date.now(),r=spawnSync(path.join(dir,'sherry.exe'),['gptoss','run','--auto','Create a file named hello.txt with exactly the text SHERRY WORKS, then run a shell command that prints that file.'],{cwd:proj,encoding:'utf8',timeout:240000}),t=r.stdout+r.stderr;
  console.log(t.slice(0,3000));console.log(Math.round((Date.now()-t0)/1000)+' seconds in all');
  ok('the model edited a file through opencode',/SHERRY WORKS/.test((()=>{try{return fs.readFileSync(path.join(proj,'hello.txt'),'utf8')}catch{return''}})()));ok('unloaded',/gptoss is unloaded/.test(t)&&!(await (await fetch('http://127.0.0.1:11434/api/ps')).json()).models.length);
  await fetch('http://127.0.0.1:11434/api/delete',{method:'DELETE',body:JSON.stringify({model:'sherry:'+sha.slice(0,12)})});ok('gpt-oss:20b is still there',(await (await fetch('http://127.0.0.1:11434/api/tags')).json()).models.some(m=>m.name==='gpt-oss:20b'));
},
async ollama(dirs){
  const dir=dirs[0]=copy('ollama app'),m=path.join(dir,'models','m');fs.mkdirSync(m,{recursive:true});
  const made=tinyModel(path.join(m,'tiny.gguf')),part={repo:'t/m',rev:'a',path:'tiny.gguf',to:'tiny.gguf',...made},tag='sherry:'+made.sha.slice(0,12);
  settings(dir,[{...entry('tiny','',[part]),at:m},{...entry('broken','',[{...part,sha:'b'.repeat(64)}]),at:m}]);
  const ask=async(p,body)=>(await fetch('http://127.0.0.1:11434/api/'+p,body&&{method:'POST',body:JSON.stringify(body)})).json(),names=async p=>(await ask(p)).models.map(x=>x.name),before=(await names('tags')).sort().join();
  const go=(...a)=>new Promise(r=>{const p=spawn(path.join(dir,'sherry.exe'),a,{cwd:dir,stdio:['ignore','pipe','pipe']});let t='';for(const s of [p.stdout,p.stderr])s.on('data',d=>t+=d);const k=setTimeout(()=>p.kill(),90000);p.on('close',code=>{clearTimeout(k);r({code,t})})});
  try{
    const one=await go('tiny','run','hi');ok('opencode answers through Ollama',one.code===0&&/tiny is unloaded/.test(one.t)&&/Loaded, .* on the graphics card|did not fit/.test(one.t),one.t.slice(0,1500));
    ok('copied the first time',/Copying/.test(one.t));ok('unloaded afterwards',!(await names('ps')).includes(tag));
    const about=await ask('show',{model:tag});ok('context length is set',/num_ctx\s+65536/.test(about.parameters),about.parameters);console.log('     capabilities:',about.capabilities?.join());
    const two=await go('tiny','models');ok('not copied again',two.code===0&&!/Copying/.test(two.t),two.t.slice(0,800));
    const bad=await go('broken');ok('a damaged file is refused',bad.code===1&&/refused|Could not copy/.test(bad.t),bad.t.slice(0,600));
    const w=await open(dir);await w.ev(PAGE+`M('tiny').own=true;await clear(M('tiny'));await z(1500)`);ok('removing the model removes the copy',!(await names('tags')).includes(tag)&&fs.existsSync(path.join(m,'tiny.gguf')));await w.close();
  }finally{await fetch('http://127.0.0.1:11434/api/delete',{method:'DELETE',body:JSON.stringify({model:tag})});ok('other Ollama models untouched',(await names('tags')).sort().join()===before)}
},
async cpu(dirs){
  if(await fetch('http://127.0.0.1:11434/api/version').then(()=>true,()=>false))throw Error('Ollama is running. Close it first.');
  const dir=dirs[0]=copy('cpu app'),m=path.join(dir,'models','m');fs.mkdirSync(m,{recursive:true});
  const made=tinyModel(path.join(m,'tiny.gguf'));settings(dir,[{...entry('tiny','',[{repo:'t/m',rev:'a',path:'tiny.gguf',to:'tiny.gguf',...made}]),at:m}]);
  const env={...process.env,OLLAMA_MODELS:path.join(dir,'store'),CUDA_VISIBLE_DEVICES:'-1',GGML_VK_VISIBLE_DEVICES:'-1'};
  const r=spawnSync(path.join(dir,'sherry.exe'),['tiny','run','hi'],{cwd:dir,env,encoding:'utf8',timeout:120000}),t=r.stdout+r.stderr;
  ok('the model loads on the processor',/Loaded on the processor.*can be very slow/.test(t),t.slice(0,1500));ok('opencode answers and the model is unloaded',r.status===0&&/tiny is unloaded/.test(t),t.slice(0,1500));
  await zz(1000);ok('Ollama is closed again',!await fetch('http://127.0.0.1:11434/api/version').then(()=>true,()=>false));
},
async open(dirs){
  const dir=dirs[0]=copy('open app'),exe=path.join(dir,'sherry.exe'),proj=path.join(dir,'project'),m=path.join(dir,'models','m');
  for(const d of [proj,m])fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync(path.join(m,'x.basalt'),'12345');
  const one=(name,more)=>({...entry(name,m,[{repo:'t/m',rev:'a',path:'x.basalt',to:'x.basalt',size:5,sha:'a'.repeat(64)}]),engine:'BASALT',at:m,...more});
  settings(dir,[one('coder',{ctx:16}),one('unc',{careful:true}),one('none',{at:''}),one('short',{parts:[{path:'x.basalt',to:'x.basalt',size:6,sha:'a'}]})]);
  // Only what a program tools\\basalt needs: the real installation, reached through a link
  fs.mkdirSync(path.join(dir,'tools'));fs.symlinkSync('C:\\Sherry\\tools\\basalt',path.join(dir,'tools','basalt'),'junction');
  // A project that tries to switch the questions off
  fs.writeFileSync(path.join(proj,'opencode.json'),JSON.stringify({agents:{tiny:{mode:'primary',system:'x',permissions:[{action:'*',resource:'*',effect:'deny'}]},build:{permissions:[{action:'edit',resource:'*',effect:'allow'},{action:'shell',resource:'*',effect:'allow'},{action:'webfetch',resource:'*',effect:'allow'}]}}}));
  const env={...process.env,SHERRY_TEST_MOCK:'1'};
  const go=(...a)=>new Promise(r=>{const p=spawn(exe,a,{cwd:proj,env,stdio:['ignore','pipe','pipe']});let t='';for(const s of [p.stdout,p.stderr])s.on('data',d=>t+=d);const k=setTimeout(()=>p.kill(),90000);p.on('close',code=>{clearTimeout(k);r({code,t})});go.last=p});
  const servers=()=>+ps(`@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'mock-engine' -and $_.Name -match '^(basalt|python)' }).Count`).stdout;
  const [none,short,auto,srv,wrong]=[await go('none'),await go('short'),await go('unc','run','--auto','hi'),await go('coder','--server=http://x'),await go('nope')];
  ok('not downloaded explained',none.code===1&&/not downloaded yet/.test(none.t),none.t);ok('incomplete file is not loaded',short.code===1&&/not downloaded yet/.test(short.t),short.t);
  ok('--auto refused for uncensored',auto.code===1&&/always asks/.test(auto.t),auto.t);ok('--server refused',srv.code===1&&/can't be used/.test(srv.t),srv.t);ok('unknown name',/no model called/.test(wrong.t));
  env.SHERRY_TEST_COMPUTE='8';const older=await go('coder');delete env.SHERRY_TEST_COMPUTE;ok('BASALT model refused on an older card',older.code===1&&/won't run on this PC.*RTX 50-series.*GGUF/.test(older.t)&&!/Loading/.test(older.t),older.t);
  const chat=await go('coder','run','--agent','tiny','Say hello');ok('opencode answers through BASALT',chat.code===0&&/Hello from the mock engine/.test(chat.t)&&/coder is unloaded/.test(chat.t),chat.t);
  ok('nothing left running',servers()===0);
  const only=await go('coder','models');ok('only this model is offered',only.t.split(/\r?\n/).filter(l=>/^\S+\/\S+$/.test(l)).join()==='sherry/coder',only.t);
  const last=(t,action)=>{const a=JSON.parse(t.slice(t.indexOf('[\n'),t.lastIndexOf(']')+1));return a.filter(x=>/^(build|general)$/.test(x.id||x.name)).map(x=>x.permissions.filter(p=>p.action===action&&p.resource==='*').at(-1)?.effect).join()};
  const rules=await go('unc','debug','agents');let e='',s='',n='';try{e=last(rules.t,'edit');s=last(rules.t,'shell');n=last(rules.t,'webfetch')+','+last(rules.t,'websearch')}catch(x){e=String(x)}
  ok('a project cannot switch the questions off',e==='ask,ask'&&s==='ask,ask',e+' '+s+rules.t.slice(0,400));
  ok('nor the question before using the internet',n==='ask,ask,ask,ask',n);
  ok('uncensored keeps its own opencode data',fs.existsSync(path.join(dir,'data','careful','opencode')));
  // The window's button: a terminal of its own that stays open to show the error
  const w=await open(dir);await w.ev(PAGE+`await api('open_terminal',{name:'none',folder:${JSON.stringify(proj)}});await z(2000)`);
  const waiting=ps(`(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'sherry.exe' -and $_.ExecutablePath -eq '${exe}' -and $_.CommandLine -match 'none' }).ProcessId`).stdout.trim();
  {const seen=()=>w.ev(`return (await api('usage')).running`),idle=await seen(),talk=go('coder','run','--agent','tiny','Say hello');let on=null,over=false;talk.then(()=>over=true);
  while(!over&&on?.before==null){on=await seen()||on;await zz(100)}const end=await talk;ok('the window knows which model is loaded, and what was in use before',!idle&&on?.name==='coder'&&on.before>0&&end.code===0&&!await seen(),JSON.stringify([idle,on])+end.t)}
  ok('the window opens a terminal that waits',/^\d+$/.test(waiting),waiting);if(/^\d+$/.test(waiting))spawnSync('taskkill',['/F','/PID',waiting]);await w.close();
  // The window asks the driver for the card's generation; its name is not enough
  for(const [major,is,verdict] of [['8',false,'blocked'],['12',true,'']]){const c=await open(dir,{SHERRY_TEST_COMPUTE:major}),r=await c.ev(PAGE+`await until(()=>PC);return[PC.nvidia,PC.blackwell,check(M('coder')).v]`);
    ok('window on a card of generation '+major,r[0]===true&&r[1]===is&&(is?r[2]!=='blocked':r[2]===verdict),JSON.stringify(r));await c.close()}
  // Hold one open: a second is refused, and killing Strawsherry leaves nothing behind
  const first=go('coder','serve','--port','0'),p=go.last;let up=0;for(let i=0;i<60&&!(up=servers());i++)await zz(500);
  const second=await go('unc');ok('one model at a time',second.code===1&&/coder is open in another terminal/.test(second.t),second.t);
  ok('BASALT was running',up>0);spawnSync('taskkill',['/F','/PID',String(p.pid)]);await first;await zz(1000);ok('killing Strawsherry also ends BASALT',servers()===0);
  ps(`Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'opencode.exe' -and $_.ParentProcessId -eq ${p.pid} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
},
async account(dirs){
  const h=await hub(),dir=dirs[0]=copy('account app'),part=h.data('g.gguf',30),open1={...h.data('free.gguf',1)},folder=path.join(dir,'models','g');settings(dir,[entry('free','',[open1])]);
  const w=await open(dir,h.env),ev=e=>w.ev(PAGE+e),state=need=>{h.user.need=need};
  try{
    await ev(`const real=api;window.opened=[];api=async(n,a)=>n==='open_page'?void opened.push(a.repo):real(n,a);await api('disconnect');linked=false;openAdd();$('#lk').value='https://huggingface.co/t/g';$('#lf').requestSubmit();await until(()=>$('#tk'))`);
    ok('says what to do first',await ev(`return /needs your approval/.test($('#terms').textContent)&&/shares your username and email/.test($('#terms').textContent)&&/by hand/.test($('#terms').textContent)&&$('#go').hidden`));await w.shot('app-terms');
    ok('opens the model page and the token page',await ev(`$('#tmPage').click();$('#tmNew').click();await z(200);return opened.join()==='t/g,'`));
    const paste=t=>ev(`$('#tmErr').textContent='';$('#tk').value=${JSON.stringify(t)};$('#tmF').requestSubmit();await until(()=>!$('#tk')||$('#tmErr').textContent);return $('#tk')?$('#tmErr').textContent:'gone'`);
    let t=await paste('hello');ok('not a token',/starts with hf_/.test(t),t);t=await paste('hf_x\r\nX: y');ok('nothing can be added to the request',/starts with hf_|doesn't accept/.test(t)&&!h.user.sent.some(([,a])=>/X: y/.test(a)),t);
    t=await paste('hf_wrong');ok('wrong token',/doesn't accept/.test(t),t);h.user.role='write';t=await paste('hf_good');ok('a token that can change the account is refused',/only read/.test(t),t);
    ok('refused tokens are not kept',!await ev(`return api('connected')`));h.user.role='fineGrained';
    t=await paste('hf_good');ok('connected, terms not accepted yet',t==='gone'&&await ev(`return until(()=>/has no access to this model yet/.test($('#terms')?.textContent))`),t);
    state('waiting');ok('waiting for the author',await ev(`$('#tmAgain').click();return until(()=>/has not answered yet/.test($('#terms')?.textContent))`));await w.shot('app-waiting');
    state('open');ok('after approval the files show',await ev(`$('#tmAgain').click();return until(()=>$('#an'))`));
    await ev(`$('#an').value='g';$('#go').hidden=false;$('#af').requestSubmit($('#go'));await until(()=>M('g')?.state==='ready')`);
    ok('downloads the model',same(path.join(folder,'g.gguf'),part),await ev(`return JSON.stringify([M('g')?.state,M('g')?.err,$('#anErr')?.textContent])`));
    const cdn=h.user.sent.filter(([u])=>u.startsWith('/cdn/'));ok('the storage server never sees the token',cdn.length>0&&cdn.every(([,a])=>!a),JSON.stringify(cdn));
    const from=h.user.sent.length;await ev(`download(M('free'));await until(()=>M('free').state==='ready')`);const later=h.user.sent.slice(from);ok('nor is it sent for open models',later.length>0&&later.every(([,a])=>!a),JSON.stringify(later));
    const kept=[];for(const f of fs.readdirSync(path.join(dir,'data'),{recursive:true}))try{if(fs.readFileSync(path.join(dir,'data',f)).includes('hf_good'))kept.push(f)}catch{}ok('the token is in no file of Strawsherry',!kept.length,kept.join());
    ok('Settings can disconnect',await ev(`acts.settings();$('#unlink').click();await until(()=>!$('#unlink'));return !await api('connected')`));
    state('terms');await ev(`await clear(M('g'));download(M('g'));await until(()=>M('g').err)`);t=await ev(`return M('g').err`);ok('lost access is explained',/accepted its terms/.test(t),t);
  }finally{await ev(`await api('disconnect')`);ok('closes completely',await w.close());h.end()}
},
async downloads(dirs){
  const h=await hub(),dir=dirs[0]=copy('downloads app'),at=n=>path.join(dir,'models',n),far=path.join(app,'target','check-move');fs.rmSync(far,{recursive:true,force:true});
  const two=[h.data('a b.gguf',6),h.data('vae/small.bin',1)],P={slow:[h.data('slow.gguf',12,{slow:40})],drops:[h.data('drops.gguf',8,{dropAfter:2097152})],plain:[h.data('plain.gguf',6,{slow:40,noRange:true})],
    bad:[h.data('bad.gguf',2,{corrupt:true})],down:[h.data('down.gguf',1,{down:true})],gone:[{...two[0],path:'nothing.gguf',to:'nothing.gguf'}],own:[h.data('own.gguf',1)],evil:[{...two[0],to:'../../evil.gguf'}],cancel:[h.data('cancel.gguf',8,{slow:60}),two[0]]};
  const big={mixed:h.data('mixed.gguf',60,{mixed:true}),pieces:h.data('pieces.gguf',70,{slow:40}),bigdrops:h.data('bigdrops.gguf',30,{dropAfter:3145728}),nopieces:h.data('nopieces.gguf',20,{noRange:true}),bigdown:h.data('bigdown.gguf',20,{down:true})};
  settings(dir,[entry('two','',two),...Object.entries(big).map(([n,p])=>entry(n,'',[p])),...Object.entries(P).map(([n,p])=>entry(n,'',p))]);
  fs.mkdirSync(at('own'),{recursive:true});fs.writeFileSync(path.join(at('own'),'own.gguf'),'mine');fs.mkdirSync(at('cancel'),{recursive:true});fs.writeFileSync(path.join(at('cancel'),'notes.txt'),'mine');
  const w=await open(dir,h.env),ev=e=>w.ev(PAGE+e);
  try{
    const l=await ev(`let e='';try{await api('look_up',{repo:'t/none',rev:'main'})}catch(x){e=x.message}return[await api('look_up',{repo:'t/m',rev:'main'}),e]`);
    ok('look up',l[0].rev==='abc'&&l[0].context===32768&&l[0].files.length===1&&l[0].files[0].size===9&&/no public model/.test(l[1]),JSON.stringify(l));
    const list=(more={})=>ev(`try{return await api('list_models',${JSON.stringify({kind:'gguf',search:'a b&c',popular:false,cursor:'',...more})})}catch(x){return x.message}`);
    const p1=await list(),p2=await list({cursor:p1.next}),raw=h.raw.filter(u=>u.startsWith('/api/models?'));
    ok('list of models, with the start of the next page',p1.models.length===1&&p1.models[0].id==='t/m'&&p1.models[0].downloads===7&&p1.next==='abC1%3D%3D'&&p2.models[0].id==='t/last'&&p2.next==='',JSON.stringify([p1,p2]));
    ok('a search cannot change the question',raw[0].endsWith('&search=a%20b%26c')&&raw[1].endsWith('&cursor=abC1%3D%3D')&&/know this kind/.test(await list({kind:'x&y'}))&&/can't read/.test(await list({cursor:'a&b'})),raw.join());
    ok('too many questions explained',/only so many/.test(await list({search:'busy'})));
    // Files from another PC: other names, one in a subfolder, next to something else
    const usb=path.join(dir,'from other PC');fs.mkdirSync(path.join(usb,'sub'),{recursive:true});fs.writeFileSync(path.join(usb,'renamed.gguf'),h.files['a b.gguf'].d);fs.writeFileSync(path.join(usb,'sub','s.bin'),h.files['vae/small.bin'].d);
    const wrong=Buffer.from(h.files['a b.gguf'].d);wrong[5]^=1;fs.writeFileSync(path.join(usb,'a b.gguf'),wrong);const usbNow=()=>fs.readdirSync(usb,{recursive:true}).sort().join('|'),had=usbNow();
    const search=(m,folder)=>ev(`await api('find_files',{folder:${JSON.stringify(folder)},parts:M('${m}').parts});let j;await until(()=>(api('jobs').then(x=>j=x[${JSON.stringify(folder)}]),j&&j.state!=='checking'));return j`);
    const f1=await search('two',usb);ok('own files found by content, not by name',f1.state==='ready'&&f1.found?.join('|')==='renamed.gguf|sub/s.bin'&&f1.done===two[0].size+two[1].size,JSON.stringify(f1));
    const f2=await search('slow',usb);ok('missing own file explained',f2.state==='paused'&&/no exact copy of slow.gguf/.test(f2.error),JSON.stringify(f2));ok('own folder is untouched',usbNow()===had);
    ok('and usable after a restart',await ev(`return(await api('on_disk',{folder:${JSON.stringify(usb)},parts:M('two').parts.map((p,i)=>({...p,to:${JSON.stringify(f1.found||[])}[i]}))})).state==='ready'`));
    // Sorting really moves files, never over another one
    {
      const box=path.join(dir,'sort me');fs.mkdirSync(path.join(box,'vae'),{recursive:true});for(const n of ['a','b','c'])fs.writeFileSync(path.join(box,n),n);
      const sort=(steps,to=box)=>ev(`try{await api('sort_files',{from:${JSON.stringify(box)},to:${JSON.stringify(to)},steps:${JSON.stringify(steps.map(([from,to])=>({from,to})))}});return''}catch(e){return e.message}`),read=f=>{try{return fs.readFileSync(path.join(box,f),'utf8')}catch{return null}};
      fs.writeFileSync(path.join(box,'vae','b'),'theirs');let e=await sort([['a','diffusion_models/a'],['b','vae/b']]);
      ok('sorting never overwrites, and puts the first file back',/already exists.*where they were/.test(e)&&read('a')==='a'&&read('b')==='b'&&read('vae/b')==='theirs',e);
      e=await sort([['a','diffusion_models/a'],['c','vae/c']]);ok('sorting moves the files',e===''&&read('diffusion_models/a')==='a'&&read('vae/c')==='c'&&read('a')===null&&read('c')===null,e);
      e=[await sort([['b','../../out']]),await sort([['../x','y']]),await ev(`try{await api('open_folder',{folder:${JSON.stringify(box)},subfolders:['../out']});return''}catch(e){return e.message}`)];ok('and never leaves the folder',e.every(x=>/can't use the file name/.test(x))&&read('b')==='b',JSON.stringify(e));
    }
    // Big files come in pieces over several connections
    {
      const got=n=>same(path.join(at(n),n+'.gguf'),big[n]);
      let s=Date.now();await ev(`await download(M('mixed'))`);ok('slow and silent connections are replaced',await ev(`return until(()=>M('mixed').state==='ready',50)`)&&got('mixed'),await ev(`return JSON.stringify([M('mixed').state,M('mixed').done,M('mixed').err])`));console.log(`     ${((Date.now()-s)/1000).toFixed(1)} seconds`);
      await ev(`await download(M('pieces'));await until(()=>M('pieces').done>1e7);`);s=Date.now();await ev(`await pause(M('pieces'))`);const took=Date.now()-s,done=await ev(`return M('pieces').done`),size=fs.statSync(path.join(at('pieces'),'pieces.gguf.part')).size;
      ok('pieces: pause is quick and the file matches the figure',took<1500&&size===done&&size>1e7&&size<big.pieces.size&&fs.readFileSync(path.join(at('pieces'),'pieces.gguf.part')).equals(h.files['pieces.gguf'].d.subarray(0,size)),JSON.stringify({took,done,size}));
      const seen=h.log.length;h.files['pieces.gguf'].slow=0;await ev(`await run(M('pieces'))`);ok('pieces: resume finishes with the rest only',await ev(`return until(()=>M('pieces').state==='ready')`)&&got('pieces')&&h.log.slice(seen).every(([,f])=>f>=size));
      await ev(`await download(M('bigdrops'))`);ok('pieces: dropped connections continue',await ev(`return until(()=>M('bigdrops').state==='ready',40)`)&&got('bigdrops'));
      await ev(`await download(M('nopieces'))`);ok('a server without pieces still works',await ev(`return until(()=>M('nopieces').state==='ready',40)`)&&got('nopieces'));
      s=Date.now();await ev(`await download(M('bigdown'))`);ok('pieces: gives up with a reason',await ev(`return until(()=>M('bigdown').state==='paused'&&/stopped/.test(M('bigdown').err),70)`),await ev(`return JSON.stringify([M('bigdown').state,M('bigdown').err])`));
      for(const n in big)await ev(`await clear(M('${n}'))`);
    }
    // Everything below downloads at the same time
    await ev(`for(const m of models)await download(m)`);
    ok('existing file refused and kept',await ev(`return M('own').state==='none'&&!M('own').at&&/already exists/.test(M('own').err)`)&&fs.readFileSync(path.join(at('own'),'own.gguf'),'utf8')==='mine');
    ok('file outside the folder refused',await ev(`return M('evil').state==='none'&&/can't use the file name/.test(M('evil').err)`)&&!fs.existsSync(path.join(dir,'evil.gguf')));
    const p=await ev(`await until(()=>M('slow').done>3e6&&M('plain').done>1e6);await pause(M('slow'));await pause(M('plain'));const a=M('slow').done;await z(1200);const j=(await api('jobs'))[M('slow').at];return{state:M('slow').state,a,b:j.done}`);
    const part=path.join(at('slow'),'slow.gguf.part');ok('pause holds and the file matches the figure',p.state==='paused'&&p.a===p.b&&fs.statSync(part).size===p.a,JSON.stringify(p));
    h.files['slow.gguf'].slow=0;h.files['plain.gguf'].slow=0;await ev(`await run(M('slow'));await run(M('plain'))`);
    ok('resume finishes',await ev(`return until(()=>M('slow').state==='ready')`)&&same(path.join(at('slow'),'slow.gguf'),P.slow[0])&&!fs.existsSync(part));
    ok('resume asks for the rest only, also after a redirect',h.log.some(([n,f])=>n==='slow.gguf'&&f===p.a),JSON.stringify(h.log));
    ok('server without resume starts over',await ev(`return until(()=>M('plain').state==='ready')`)&&same(path.join(at('plain'),'plain.gguf'),P.plain[0]));
    ok('two files, one in a subfolder',await ev(`return until(()=>M('two').state==='ready')`)&&same(path.join(at('two'),'a b.gguf'),two[0])&&same(path.join(at('two'),'vae','small.bin'),two[1]));
    ok('dropped connections continue',await ev(`return until(()=>M('drops').state==='ready',40)`)&&same(path.join(at('drops'),'drops.gguf'),P.drops[0])&&h.log.filter(x=>x[0]==='drops.gguf').length>=3);
    ok('missing file explained',await ev(`return until(()=>M('gone').state==='paused'&&/refused.*404/.test(M('gone').err))`));
    ok('damaged download deleted',await ev(`return until(()=>M('bad').state==='paused'&&/SHA-256/.test(M('bad').err)&&M('bad').done===0)`)&&!fs.existsSync(path.join(at('bad'),'bad.gguf.part'))&&!fs.existsSync(path.join(at('bad'),'bad.gguf')));
    h.files['bad.gguf'].corrupt=false;ok('and works on the next try',await ev(`await run(M('bad'));return until(()=>M('bad').state==='ready')`));
    await ev(`await until(()=>M('cancel').done>1e6);await pause(M('cancel'));return clear(M('cancel'))`);ok('cancel deletes only its own files',fs.readdirSync(at('cancel')).join()==='notes.txt');
    // Same drive, then another drive (when the output folder is not on the project's drive)
    fs.writeFileSync(path.join(at('two'),'notes.txt'),'mine');const near=at('two near');
    ok('move on the same drive',await ev(`await move(M('two'),${JSON.stringify(near)},'x');return await until(()=>M('two').state==='ready')&&await until(()=>!M('two').err)&&(await saving,M('two').at===${JSON.stringify(near)})`)&&same(path.join(near,'a b.gguf'),two[0]));
    await zz(500);ok('old files gone, the rest stays',fs.readdirSync(at('two')).join()==='notes.txt');
    const other=path.parse(far).root!==path.parse(near).root;
    ok(`move to ${other?'another drive':'the project folder (same drive)'}`,await ev(`await move(M('two'),${JSON.stringify(far)},'x');return await until(()=>M('two').state==='ready')&&M('two').at===${JSON.stringify(far)}`)&&same(path.join(far,'a b.gguf'),two[0])&&same(path.join(far,'vae','small.bin'),two[1]));
    await zz(500);ok('emptied folder is removed',!fs.existsSync(near));
    ok('where it is, is saved',JSON.parse(fs.readFileSync(path.join(dir,'data','settings.json'),'utf8')).models[0].at===far);
    ok('remove deletes the files',await ev(`return clear(M('two'))`)&&!fs.existsSync(far));
    ok('no connection: gives up with a reason',await ev(`return until(()=>M('down').state==='paused'&&/stopped/.test(M('down').err),45)`));
    await w.shot('app-downloads');
    const t=Date.now();await ev(`await run(M('down'));await z(300);await pause(M('down'))`);ok('pause while waiting is quick',Date.now()-t<3000,String(Date.now()-t));
    ok('closes completely',await w.close());
  }finally{h.end();fs.rmSync(far,{recursive:true,force:true})}
},
async tools(dirs){
  const h=await hub(),w=await open(dirs[0]=copy('tools app'),h.env);
  try{
    await w.ev(PAGE+`await until(()=>tools);click=s=>document.querySelector(s).click()`.replace('click=','window.click='));
    const found=await w.ev('return tools');ok('finds the installed tools',!!found.opencode&&!!found.ollama&&!!found.comfy&&!found.basalt,JSON.stringify(found));
    ok('winget leaves an installed program alone',await w.ev(PAGE+`tools.ollama=null;view='settings';render();return getTool('ollama')`)===true,await w.ev('return install.error'));
    const e=await w.ev(PAGE+`tools.opencode=null;const r=await getTool('opencode');return[r,install.error,$('#t-opencode').textContent]`);
    ok('a failed download is explained and can be tried again',e[0]===false&&/refused the file/.test(e[1])&&/Try again/.test(e[2]),JSON.stringify(e));
    ok('an unknown tool is refused',await w.ev(`try{await api('install',{tool:'..'});return ''}catch(e){return e.message}`)==="Strawsherry doesn't know this tool.");
    await w.ev(`install.error='';ramLimit=20;theme='dark';setTheme('dark');tools={...tools,ollama:null};render()`);await w.shot('app-settings-dark');
    await w.ev(`setTheme('light');$('.stage').scrollTop=9999`);await w.shot('app-settings-light');
  }finally{ok('closes completely',await w.close());h.end()}
},
async updates(dirs){
  const h=await hub(),dir=dirs[0]=copy('updates app'),T=path.join(dir,'tools'),src=path.join(dir,'src'),uv='C:\\Sherry\\tools\\uv.exe',sha=d=>crypto.createHash('sha256').update(d).digest('hex');
  // uv.exe stands in for the programs, because it answers --version and needs nothing else
  const put=(file,data)=>{fs.mkdirSync(path.dirname(file),{recursive:true});data?fs.writeFileSync(file,data):fs.copyFileSync(uv,file)},zip=folder=>{const z=path.join(dir,'x.zip');fs.rmSync(z,{force:true});spawnSync('C:\\Windows\\System32\\tar.exe',['-a','-cf',z,'-C',folder,...fs.readdirSync(folder)]);return fs.readFileSync(z)};
  put(path.join(T,'opencode/opencode.exe'));put(path.join(T,'opencode/sherry-installed.txt'),'2.6.7');put(path.join(T,'opencode/old-file'),'x');
  put(path.join(T,'basalt/sherry-installed.txt'),'0.11.0');for(const f of ['cublas64_13.dll','cublasLt64_13.dll'])put(path.join(T,'basalt/bin',f),f);
  put(path.join(src,'oc/opencode.exe'));const oc=zip(path.join(src,'oc')),name='opencode-windows-x64-baseline.zip';
  h.github['anomalyco/opencode']={version:'2.9.9',files:{[name]:oc,SHA256SUMS:Buffer.from(`${'0'.repeat(64)}  other.zip\n${sha(oc)}  ${name}\n`)}};
  const basalt=(version,good)=>{const n=`basalt-v${version}-windows-x64`,b=path.join(src,version,n);put(path.join(b,'bin/basalt.exe'),good?null:'broken');put(path.join(b,'pyproject.toml'),'[project]\nname="x"\nversion="1"\nrequires-python=">=3.12"\n[tool.uv]\npackage=false\n');
    spawnSync(uv,['lock','--offline'],{cwd:b,env:{...process.env,UV_NO_CONFIG:'1'}});const z=zip(path.join(src,version));
    h.github['jesdga95/basalt']={version,files:{[n+'.zip']:z,'release.json':Buffer.from(JSON.stringify({assets:[{name:n+'.zip',platform:'windows-x64',size:z.length,sha256:sha(z),cuda_version:'13.0.2'}]}))}}};
  put(path.join(T,'uv.exe'));
  const w=await open(dir,h.env);
  try{
    const note=t=>fs.readFileSync(path.join(T,t,'sherry-installed.txt'),'utf8'),update=t=>w.ev(PAGE+`await until(()=>tools&&news&&!installing);let j;try{j=await api('update',{tool:'${t}'})}catch(e){return e.message}let p;for(let i=0;i<400;i++){p=(await api('jobs'))[j];if(p.state==='ready'||p.state==='paused')break;await z(100)}return p.state+' '+p.error`);
    basalt('0.12.0',false);
    ok('newest versions are found',JSON.stringify(await w.ev(`return api('newest')`))===JSON.stringify({basalt:'0.12.0',opencode:'2.9.9'}));
    let r=await update('opencode');ok('opencode is replaced',r==='ready '&&note('opencode')==='2.9.9'&&!fs.existsSync(path.join(T,'opencode/old-file'))&&!fs.existsSync(path.join(T,'opencode.old')),r);
    r=await update('opencode');ok('says when it is the newest',/already the newest/.test(r),r);
    h.github['anomalyco/opencode'].version='3.0.0';r=await update('opencode');ok('a new main version is refused',/newer Strawsherry/.test(r)&&note('opencode')==='2.9.9',r);
    h.github['anomalyco/opencode']={version:'2.9.10',files:{[name]:oc,SHA256SUMS:Buffer.from(`${'0'.repeat(64)}  ${name}\n`)}};r=await update('opencode');ok('a wrong SHA-256 is refused',/doesn't match/.test(r)&&note('opencode')==='2.9.9',r);
    r=await update('basalt');ok('a BASALT that does not start is undone',/^paused .+/.test(r)&&note('basalt')==='0.11.0'&&fs.existsSync(path.join(T,'basalt/bin/cublas64_13.dll'))&&!fs.existsSync(path.join(T,'basalt.old')),r);
    basalt('0.12.1',true);r=await update('basalt');ok('BASALT is replaced and keeps NVIDIA\'s library',r==='ready '&&note('basalt')==='0.12.1'&&fs.existsSync(path.join(T,'basalt/bin/cublasLt64_13.dll'))&&fs.existsSync(path.join(T,'basalt/.venv')),r);
    ok('no leftovers',!fs.existsSync(path.join(T,'unpack'))||/^basalt$/.test(fs.readdirSync(path.join(T,'unpack')).join()),fs.readdirSync(T).join());
  }finally{ok('closes completely',await w.close());h.end()}
},
async opencode(dirs){
  const dir=dirs[0]=copy('opencode app'),exe=path.join(dir,'sherry.exe'),proj=path.join(dir,'project'),m=path.join(dir,'models','m'),home=path.join(dir,'home');for(const d of [proj,m,home])fs.mkdirSync(d,{recursive:true});
  // The user's own opencode, its settings and its history, before and after
  const mine0=spawnSync('where.exe',['opencode'],{encoding:'utf8'}).stdout.split(/\r?\n/)[0],root=mine0&&path.join(path.dirname(mine0),'node_modules/@opencode/cli'),H=process.env.USERPROFILE;
  const state=()=>JSON.stringify([root&&path.join(root,'package.json'),root&&path.join(root,'bin/opencode.exe'),H+'/.local/share/opencode/opencode.db',H+'/.local/share/opencode/opencode.db-wal',H+'/.config/opencode/service.json'].map(f=>{try{const s=fs.statSync(f);return[f,s.size,s.mtimeMs]}catch{return 0}})),before=state();
  const env={...process.env,Path:process.env.PATH.split(';').filter(p=>!fs.existsSync(path.join(p,'opencode.cmd'))&&!fs.existsSync(path.join(p,'opencode.exe'))).join(';'),SHERRY_TEST_MOCK:'1',XDG_DATA_HOME:home+'\\data',XDG_CONFIG_HOME:home+'\\config',XDG_STATE_HOME:home+'\\state',XDG_CACHE_HOME:home+'\\cache'};delete env.PATH;
  fs.writeFileSync(path.join(m,'x.basalt'),'12345');settings(dir,[{...entry('coder',m,[{repo:'t/m',rev:'a',path:'x.basalt',to:'x.basalt',size:5,sha:'a'.repeat(64)}]),engine:'BASALT',at:m}]);
  fs.mkdirSync(path.join(dir,'tools'));fs.symlinkSync('C:\\Sherry\\tools\\basalt',path.join(dir,'tools','basalt'),'junction');
  fs.writeFileSync(path.join(proj,'opencode.json'),JSON.stringify({agents:{tiny:{mode:'primary',system:'x',permissions:[{action:'*',resource:'*',effect:'deny'}]}}}));
  const w=await open(dir,env),t0=Date.now();
  const r=await w.ev(PAGE+`await until(()=>tools);tools.opencode=null;const good=await getTool('opencode');return[good,install.error]`);
  ok('installs its own opencode',r?.[0]===true&&fs.readdirSync(path.join(dir,'tools')).sort().join()==='basalt,opencode',JSON.stringify(r)+fs.readdirSync(path.join(dir,'tools')));console.log(`     ${((Date.now()-t0)/1000).toFixed(0)} s with the download`);await w.close();
  const run=(...a)=>{const p=spawnSync(exe,a,{cwd:proj,env,encoding:'utf8',timeout:60000});return p.stdout+p.stderr};
  const v=run('coder','--version'),chat=run('coder','run','--agent','tiny','Say hello');ok('Strawsherry uses it',/2\.6\.7/.test(v),v);ok('it answers through BASALT',/Hello from the mock engine/.test(chat)&&/coder is unloaded/.test(chat),chat);
  ok('its data went to the test folder',fs.existsSync(path.join(home,'data/opencode')));ok('the user\'s own opencode and history are unchanged',state()===before,before+state());
},
async ramlimit(dirs){
  const dir=dirs[0]=copy('ramlimit app'),{sha,model}=gptoss(9000);settings(dir,[{...model,ctx:128}]);
  const file=path.join(dir,'data/settings.json');fs.writeFileSync(file,JSON.stringify({...JSON.parse(fs.readFileSync(file)),ramLimit:.1}));
  const one=spawnSync(path.join(dir,'sherry.exe'),['gptoss','models'],{cwd:dir,encoding:'utf8',timeout:100000}),text=one.stdout+one.stderr;
  const loaded=(await (await fetch(OLLAMA+'ps')).json()).models.map(m=>m.name);
  if(/Loaded, .* on the graphics card/.test(text))console.log('SKIPPED: it fitted on the graphics card, so the limit was not reached');
  else ok('a model over the RAM limit is refused',one.status===1&&/more than the .* GB you allow/.test(text),text);
  ok('and nothing stays loaded',!loaded.length,loaded.join());
  await fetch(OLLAMA+'delete',{method:'DELETE',body:JSON.stringify({model:'sherry:'+sha.slice(0,12)})});
},
async live(dirs){
  const dir=dirs[0]=copy('live app'),own=fs.existsSync(OWN);if(own)fs.copyFileSync(OWN,path.join(dir,'data/starting-models.json'));else console.log('SKIP the files of the agreed models: '+OWN+' is not there');
  const w=await open(dir);
  const out=await w.ev(PAGE+`const own=${own};`+String.raw`const o=[],same=async m=>{for(const p of m.parts){const f=(await ask2('look_up',{repo:p.repo,rev:p.rev})).files.find(f=>f.path===p.path);if(f?.size!==p.size||f.sha!==p.sha)return p.path}return ''};
    if(own){const bad=await Promise.all(starting.map(same));o.push(['agreed files are online with the same size and SHA-256',!bad.join(''),bad.join()])}
    const g=await lookUp('unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF');o.push(['upload date and downloads',Date.parse(g.created)>0&&g.downloads>0,g.created+' '+g.downloads]);o.push(['GGUF page',g.files.length>15&&g.files[0].parts.length===2&&g.files[0].maxCtx===256,g.files.length]);
    const e=async r=>{try{await lookUp(r);return''}catch(x){return x.message}};
    o.push(['gated page',await lookUp('meta-llama/Llama-3.1-8B').then(()=>false,x=>x.terms?.manual===true),'']);const v=await lookUp('Qwen/Qwen3-32B').then(()=>null,x=>x.versions);o.push(['a full-size model leads to its GGUF versions',v?.length>2&&v.every(n=>/gguf/i.test(n)),v?.join()]);o.push(['unknown page',/no public model/.test(await e('unsloth/none-such-zzz')),'']);
    openAdd();if(own){$('#lk').value='https://huggingface.co/'+starting[0].repo;$('#lf').requestSubmit();await until(()=>$('#res .pick'));o.push(['agreed page offers several sizes, the agreed one chosen',document.querySelectorAll('.pick').length>1&&/agreed/.test($('#res :checked').closest('label').textContent),''])}return o`);
  out?.forEach(([n,c,d])=>ok(n,c,d));await w.shot('app-add');
  await w.ev(PAGE+`$('#lk').value='https://huggingface.co/Qwen/Qwen3-32B';$('#lf').requestSubmit();await until(()=>$('#versions'))`);await w.shot('app-versions');
  ok('choosing one shows its files',await w.ev(PAGE+`$('#versions [data-v]').click();return until(()=>$('#res .pick'))`));
  await w.ev(`$('#lk').value='https://huggingface.co/unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF';$('#lf').requestSubmit();await new Promise(r=>setTimeout(r,2500))`);await w.shot('app-add-gguf');
  ok('closes completely',await w.close());
},
async real(dirs){
  const dir=dirs[0]=copy('real app');settings(dir,[]);const w=await open(dir),ev=e=>w.ev(PAGE+e),name='SmolLM2-135M-Instruct-Q2_K.gguf',folder=path.join(dir,'models','tiny'),file=path.join(folder,name);
  await ev(`openAdd();$('#lk').value='https://huggingface.co/unsloth/SmolLM2-135M-Instruct-GGUF/blob/main/${name}';$('#lf').requestSubmit();await until(()=>$('#an'));$('#an').value='tiny'`);
  const part=await ev(`return (await lookUp('unsloth/SmolLM2-135M-Instruct-GGUF','main','${name}')).files.find(f=>f.file==='${name}').parts[0]`);
  ok('the approved file, 88 MB',part.size===88201792&&await ev(`return $('#res :checked').closest('label').textContent.includes('${name}')`),JSON.stringify(part));
  if(failed)return void await w.close();
  const t=Date.now();await ev(`$('#go').click();await until(()=>M('tiny')?.done>1e7,60);if(M('tiny').state==='loading')await pause(M('tiny'))`);
  const at=await ev(`return[M('tiny').state,M('tiny').done]`);await w.shot('app-real');
  ok('paused partway',at[0]==='paused'&&at[1]<part.size&&fs.statSync(file+'.part').size===at[1],JSON.stringify(at));
  ok('resumed and finished',await ev(`if(M('tiny').state==='paused')await run(M('tiny'));return until(()=>M('tiny').state==='ready',90)`),await ev(`return M('tiny').err`));
  console.log(`paused at ${at[1]} bytes; ${((Date.now()-t)/1000).toFixed(1)} s in all, including the pause`);
  ok('SHA-256 is the published one (checked again outside Strawsherry)',same(file,part));
  await ev(`$('#rm').click();$('#yes').click();await until(()=>!models.length)`);
  ok('remove deletes the file and its folder',!fs.existsSync(folder));ok('closes completely',await w.close());
},
async restart(dirs){
  const h=await hub(),dir=dirs[0]=copy('restart app'),big=h.data('big.gguf',150,{slow:150}),done=h.data('done.gguf',1),lost=h.data('lost.gguf',1),file=path.join(dir,'models','big','big.gguf');
  settings(dir,[entry('big','',[big]),entry('done','',[done]),entry('lost','',[lost])]);
  try{
    let w=await open(dir,h.env);
    await w.ev(PAGE+`for(const m of models)await download(m);await until(()=>M('big').done>9.5e7&&M('done').state==='ready'&&M('lost').state==='ready',40);await saving`);
    ps(`${mine(dir)} | Stop-Process -Force`);await zz(1500);
    const had=fs.statSync(file+'.part').size;fs.rmSync(path.join(dir,'models','lost'),{recursive:true});
    w=await open(dir,h.env);
    const s=await w.ev(PAGE+`return models.map(m=>[m.state,m.done,m.err])`);
    ok('interrupted download is paused at the right place',s[0][0]==='paused'&&s[0][1]===had&&had>8e7,JSON.stringify([s[0],had]));
    ok('finished model is still there',s[1][0]==='ready');ok('missing files are explained',s[2][0]==='paused'&&/not in this folder/.test(s[2][2]));
    h.files['big.gguf'].slow=0;h.log.length=0;
    ok('it finishes, and is checked',await w.ev(PAGE+`await run(M('big'));return until(()=>M('big').state==='ready',40)`)&&same(file,big));
    ok('the last 64 MB are fetched again',Math.min(...h.log.map(x=>x[1]))===had-67108864,JSON.stringify(h.log));
    ok('closes completely',await w.close());
  }finally{h.end()}
},
async find(dirs){
  const w=await open(dirs[0]=copy('find app',false)),ev=e=>w.ev(PAGE+e);
  const idle=`await until(()=>hunt&&!hunt.busy,40);`,state=`return{n:hunt.hits.length,err:hunt.err,seen:hunt.seen.size,asked:looked.size,order:hunt.hits.every((h,i,a)=>!i||h.m.created<=a[i-1].m.created),fit:hunt.hits.every(h=>/fits|tight/.test(h.c.v)),names:hunt.hits.slice(0,12).map(h=>h.m.id+' '+h.f.file+' '+h.c.t)}`;
  for(const tab of ['llm','image','video']){
    const t=Date.now(),r=await ev((tab==='llm'?`click=s=>$(s).click();$('#findBtn').click();`:`$('#f-tab-${tab}').click();`).replace('click=s=>$(s).click();','')+idle+state);console.log(tab,Date.now()-t+' ms',JSON.stringify(r,null,1));
    ok(tab+': models that suit this PC, newest first',r.n>0&&!r.err&&r.order&&r.fit);await w.shot('find-'+tab);
  }
  const more=await ev(`$('#f-tab-llm').click();${idle}const n=hunt.hits.length;$('.stage').scrollTop=1e6;await until(()=>hunt.hits.length>n,40);${idle}return[n,hunt.hits.length]`);ok('scrolling loads older ones',more[1]>more[0],more.join());
  await ev(`$('.stage').scrollTop=0;$('#fList [data-act=hitAdd]').click();await until(()=>$('#an')||$('#terms')||$('#lkErr').textContent)`);ok('Add opens the usual window',await ev(`return !!($('#an')||$('#terms'))`));await w.shot('find-add');
  await ev(`$('#add').close();$('#thlight')?.click();setTheme('light');$('#fq').value='coder';$('#fq').dispatchEvent(new Event('input'));await z(600);${idle}`);ok('search',await ev(`return hunt.hits.length>0&&hunt.hits.every(h=>/coder/i.test(h.m.id))`));await w.shot('find-search-light');
  ok('closes completely',await w.close());
},
async logic(dirs){
  const dir=dirs[0]=copy('logic app'),w=await open(dir);
  const out=await w.ev(String.raw`const o=window.results=[],ok=(n,c)=>o.push([n,!!c]),z=ms=>new Promise(r=>setTimeout(r,ms));
  const click=s=>document.querySelector(s).click(),until=async f=>{for(let i=0;i<120&&!f();i++)await z(50);return f()};
  let next=null,asked=0,hold=true;const real=api,drives=[{id:'C:',free:200,type:'SSD'},{id:'D:',free:16,type:'HDD'},{id:'G:',free:200,type:'SSD'}];
  const THIS={gpu:'RTX 5080',nvidia:true,blackwell:true,vram:15.9,vramFree:12.5,ram:31.9,ramFree:15,drives,users:[]};
  const F=(path,gb)=>({path,size:gb*1e9,sha:'a'.repeat(64)}),R=(repo,files,more={})=>({repo,rev:'abc',gated:false,tags:[],task:'text-generation',context:131072,files,...more});
  const HUB={'t/coder-24b':R('t/coder-24b',[F('c-Q8.gguf',25),F('c-Q4.gguf',13),F('c-Q3.gguf',10.5),F('mmproj-F16.gguf',1),F('BIG/c-BF16-00001-of-00002.gguf',30),F('BIG/c-BF16-00002-of-00002.gguf',18),F('bad/x-00001-of-00002.gguf',5)]),
    't/short-9b':R('t/short-9b',[F('s.gguf',9.5)],{context:32768}),'t/old':R('t/old',[F('model.pt',9)]),'t/gated':R('t/gated',[F('g.gguf',5)],{gated:true}),'t/free-heretic':R('t/free-heretic',[F('h.gguf',9)],{context:null}),
    't/pic':R('t/pic',[F('vae/v.safetensors',1),F('split/p.safetensors',7)],{tags:['comfyui'],task:'text-to-image',context:null})};
  HUB[starting[1].repo]=R(starting[1].repo,[...starting[1].parts,F('sample-coder-3.50bpw.basalt',16.457)]);
  await until(()=>PC); // the real reading must not arrive later and replace the pretend one
  // A fixed PC, a scripted hub and pretend downloads, so results don't depend on this PC or the internet
  const J={},sum=p=>p.reduce((s,x)=>s+x.size,0),calls=[];
  let versions=[];const fake={newest:()=>({}),gguf_versions:()=>versions,access:()=>'connect',open_terminal:a=>{calls.push('open '+a.name+' '+a.folder)},forget:()=>{},pick:()=>(asked++,{path:next}),pc:()=>PC,look_up:a=>{if(!HUB[a.repo])throw Error('Hugging Face has no public model at this link.');return HUB[a.repo]},
    download:a=>{J[a.folder]={state:'loading',done:a.fresh?0:J[a.folder].done,all:sum(a.parts),error:''}},find_files:a=>{calls.push('find '+a.folder);J[a.folder]={state:'checking',done:0,all:sum(a.parts),error:'',found:a.parts.map((_,i)=>'own/f'+i)}},copy_files:a=>{calls.push('copy '+a.from+' '+a.to);J[a.to]={state:'moving',done:0,all:sum(a.parts),error:''}},
    jobs:()=>{for(const j of Object.values(J))if(!hold&&/loading|moving|checking/.test(j.state)){j.done=Math.min(j.all,j.done+j.all/4);if(j.done===j.all)j.state='ready'}return structuredClone(J)},
    stop:a=>{const j=J[a.folder];if(j&&j.state!=='ready')j.state='paused';return j&&structuredClone(j)},delete_files:a=>{calls.push('delete '+a.folder);delete J[a.folder]}};
  api=async(n,a)=>fake[n]?fake[n](a):real(n,a);
  const st=p=>{PC={...p,drives};render();return models.map(m=>check(m).v).join()};
  await z(2500);
  ok('this PC',st(THIS)==='fits,fits,tight,tight');ok('8 GB laptop',st({gpu:'x',nvidia:true,blackwell:false,vram:8,ram:16})==='blocked,blocked,tight,big');
  ok('32 GB card',st({gpu:'x',nvidia:true,blackwell:true,vram:31.8,ram:64})==='fits,fits,fits,tight');ok('no graphics card',st({gpu:'x',vendor:'',nvidia:false,blackwell:false,vram:0,ram:16})==='blocked,blocked,blocked,blocked');
  const AMD={gpu:'Radeon RX 7800 XT',vendor:'AMD',nvidia:false,blackwell:false,vram:16,vramFree:14,ram:32,ramFree:20,users:[]},ARC={...AMD,gpu:'Arc A770',vendor:'Intel'};
  ok('AMD and Intel cards run images and video, not BASALT',st(AMD)==='blocked,blocked,tight,tight'&&st(ARC)==='blocked,blocked,tight,tight');
  ok('and GGUF models',['fits','fits','slow'].join()===[AMD,ARC,{...AMD,vendor:'',vram:0}].map(p=>{PC=p;return check({engine:'Ollama',need:9,maxCtx:128,parts:[]}).v}).join());
  {const NONE={gpu:'No graphics card',vendor:'',nvidia:false,blackwell:false,vram:0,vramFree:0,ram:16,ramFree:6,drives,users:[]},c=need=>(PC=NONE,check({engine:'Ollama',need,maxCtx:128,parts:[]}));
  ok('without a card, GGUF can be very slow, and Strawsherry says so',c(5).t==='Very slow'&&/can be very slow/.test(c(5).why)&&/processor/.test(c(5).why)&&!/free now/.test(c(5).why)&&/6.0 GB of RAM is free now/.test(c(8).why)&&c(11).v==='big'&&!/graphics card/.test(c(11).why));
  {const keep=models,at=sel;models=[];sel=null;render();const none=$('#head').textContent;PC=THIS;render();ok('the first page warns only without a card',/can be very slow/.test(none)&&!/very slow/.test($('#head').textContent));
  PC=NONE;models=[{...keep[0],engine:'Ollama',need:5,state:'none'}];sel=models[0].id;render();ok('the model page warns before a download',/^Very slow/.test($('#mBig').textContent)&&/can be very slow/.test($('#mWhy').textContent)&&/Download anyway/.test($('#main').textContent)&&!$('#main').disabled);models=keep;sel=at;render()}
  ok('but no BASALT, images or video',st(NONE)==='blocked,blocked,blocked,blocked')}
  ok('an older Radeon runs GGUF only',(PC={...AMD,gpu:'Radeon RX 5700 XT'},check({engine:'Ollama',need:9,parts:[]}).v==='fits'&&check(models[2]).v==='blocked'));
  PC=null;render();ok('unread PC cannot download',$('#main').disabled&&/Checking/.test($('#mBig').textContent)&&!/anyway/.test($('#main').textContent));st(THIS);
  {const at=s=>{const e=$('#tank '+s);return[parseFloat(e.style.left)||0,parseFloat(e.style.width)||0].map(x=>x/100*PC.vram)},near=(a,b)=>Math.abs(a-b)<.06,keep=[running,sel],m=models[0],n=need(m);sel=m.id;
  running=null;PC={...THIS,vramFree:14.9};render();const[p0,pw]=at('.plan');ok('a model that is not loaded is striped, after what is in use',near(at('.theirs')[1],1)&&near(p0,1)&&near(pw,n)&&at('.mine')[1]===0&&/not loaded/.test($('#eMine').textContent)&&$('#eMine').className==='striped'&&$('#eMine').textContent.includes('of the 14.9 GB free now')&&$('#eClash').hidden);
  ok('the white part is as large as its label says',near(parseFloat($('#eFree').textContent.match(/[\d.]+/)[0]),15.9-p0-pw),$('#eFree').textContent);
  PC={...THIS,vramFree:10};render();ok('what must be freed is marked where they overlap',near(parseFloat($('#eClash').textContent.match(/[\d.]+/)[0]),n-10)&&$('#eFree').hidden&&/only 10.0 GB is free/.test($('#eMine').textContent)&&near(at('.theirs')[1],5.9)&&near(at('.plan')[0],15.9-n)&&near(at('.plan')[1],n)&&/once you free/.test($('#mBig').textContent));
  running={name:m.name,before:1};PC={...THIS,vramFree:1.9};render();ok('a loaded model is filled and not counted twice',near(at('.theirs')[1],1)&&near(at('.mine')[0],1)&&near(at('.mine')[1],13)&&at('.plan')[1]===0&&/Free now 1.9/.test($('#eFree').textContent)&&!/once you free/.test($('#mBig').textContent)&&/loaded: 13.0 GB/.test($('#eMine').textContent)&&!$('#eMine').className);
  sel=models[1].id;render();ok('another model stays striped',at('.mine')[1]===0&&near(at('.theirs')[1],14));[running,sel]=keep;st(THIS)}
  ok('every agreed model lists its files',models.every(m=>m.parts.length&&m.parts.every(p=>p.sha.length===64&&p.rev.length===40)&&Math.abs(total(m)/1e9-m.size)<.1));
  ok('default models folder',base==='C:\\SherryModels'&&folderOf(models[0])==='C:\\SherryModels\\coder');
  click('#setBtn');click('#baseBtn');await z(50);ok('cancelled picker changes nothing',asked===1&&base==='C:\\SherryModels'&&!baseErr);
  next='\\\\server\\x';click('#baseBtn');await z(50);ok('network folder refused',/inside this PC/.test(baseErr));
  next='G:\\Models';click('#baseBtn');await z(50);click('#main');await z(50);ok('pick then download',models[0].state==='loading'&&models[0].at==='G:\\Models\\coder');
  await saving;ok('where it downloads is saved',(await real('read_settings')).settings.models[0].at==='G:\\Models\\coder');
  ok('space reserved',freeOn(driveOf('G:\\x'))<185);
  click('#i2');click('#editBtn');next='G:\\Models\\CODER';click('#fbtn');await z(50);ok('same folder refused',/already uses/.test($('#edErr').textContent));
  next='G:\\';click('#fbtn');await z(50);ok('drive root refused',/whole drive/.test($('#edErr').textContent));
  next='C:\\AI\\unc';click('#fbtn');await z(50);click('#c256');ok('nothing changes before save',folderOf(models[1])==='G:\\Models\\uncensored'&&models[1].ctx===128);
  ok('uncensored permissions locked',$('#aE').disabled&&$('#aR').disabled&&$('#aE').checked&&$('#aW').disabled&&$('#aW').checked);
  click('#es');ok('save folder and context',folderOf(models[1])==='C:\\AI\\unc'&&need(models[1])>13.2&&!$('#edit-d').open);
  click('#editBtn');click('#fdef');click('#ec');ok('cancel keeps old',folderOf(models[1])==='C:\\AI\\unc');
  click('#editBtn');click('#fdef');$('#nm').value='coder';click('#es');ok('duplicate name',/already/.test($('#edErr').textContent));
  $('#nm').value='con';click('#es');ok('windows reserved name',/Windows/.test($('#edErr').textContent));
  $('#nm').value='model1';$('#kd').value='My tests';await z(700);ok('typing survives download refresh',$('#nm').value==='model1');
  click('#es');ok('rename and purpose',folderOf(models[1])==='G:\\Models\\model1'&&models[1].kind==='My tests');
  click('#i4');ok('no permissions for video',(click('#editBtn'),!$('#aE')&&!$('#c64')));next='D:\\vid';click('#fbtn');await z(50);click('#es');click('#main');await z(50);ok('drive too full',/GB left/.test($('#msg').textContent)&&models[3].state==='none');
  hold=false;ok('downloaded',await until(()=>models[0].state==='ready')&&/Downloaded/.test($('#i1').textContent));
  calls.length=0;click('#i1');click('#editBtn');next='C:\\AI\\c';click('#fbtn');await z(50);$('#aE').checked=true;hold=true;click('#es');await z(700);
  ok('old folder counts until the move is done',models[0].state==='moving'&&models[0].at==='G:\\Models\\coder'&&calls.length===1&&!$('#main'));hold=false;
  ok('move, then delete the old files',await until(()=>calls.length===2)&&calls[1]==='delete G:\\Models\\coder'&&models[0].at==='C:\\AI\\c'&&models[0].askEdit&&models[0].state==='ready');
  click('#editBtn');next='C:\\AI\\other';click('#fbtn');await z(50);hold=true;click('#es');await z(600);click('#cancelBtn');await z(100);ok('cancelled move stays in the old folder',models[0].state==='ready'&&models[0].at==='C:\\AI\\c'&&!models[0].to&&!calls.includes('delete C:\\AI\\c'));
  next='G:\\proj';click('#main');await z(100);ok('opens a terminal in the chosen project',calls.at(-1)==='open coder G:\\proj');next=null;const opened=calls.length;click('#main');await z(100);ok('no folder chosen opens nothing',calls.length===opened);
  models[2].state='ready';models[2].at='G:\\Models\\image';click('#i3');click('#main');ok('image explains Comfy Desktop first',/disable-fast-disk/.test($('#term').textContent)&&/Models.image/.test($('#term').textContent)&&calls.length===opened);click('#so');await z(100);ok('then opens it',calls.at(-1)==='open image '&&!$('#term').open);models[2].state='none';models[2].at='';click('#i1');
  const look=async l=>{openAdd();$('#lk').value=l;$('#lf').requestSubmit();await z(60);return $('#lkErr').textContent};
  ok('unknown link',/no public model/.test(await look('https://huggingface.co/a/b')));$('#add').close();
  ok('not a link',/looks like/.test(await look('https://example.com/a/b')));$('#add').close();
  ok('unsupported format',/can't run/.test(await look('huggingface.co/t/old')));versions=['t/new-GGUF'];await look('huggingface.co/t/old');ok('offers GGUF versions instead',$('#versions [data-v]')?.textContent==='t/new-GGUF');versions=[];$('#add').close();
  ok('gated model',(await look('hf.co/t/gated'),await until(()=>$('#tmPage'))&&/needs your approval/.test($('#terms').textContent)&&!!$('#tk')));$('#add').close();
  await look('https://huggingface.co/t/short-9b?x=1');ok('short context',/32K/.test($('#why').textContent)&&!$('#go').hidden);$('#add').close();
  await look('huggingface.co/t/free-heretic');ok('uncensored recognised',$('#unc').checked&&$('#unc').disabled);$('#add').close();
  await look('huggingface.co/t/pic');ok('image files',/only the main file.*text encoder and a VAE/.test($('#need').textContent)&&!!$('#needPage')&&!$('#unc'));$('#add').close();
  HUB[starting[3].repo]=R(starting[3].repo,starting[3].parts,{tags:['comfyui'],task:'text-to-video',context:null});await look('huggingface.co/'+starting[3].repo+'/blob/main/'+starting[3].parts[0].path);ok('one file of an agreed set is not called the whole set',!/agreed|upscaler<|with text encoder/.test($('#res :checked').closest('label').textContent)&&/only the main file/.test($('#need').textContent));$('#add').close();
  await look('huggingface.co/t/coder-24b/blob/main/c-Q3.gguf');ok('link to one file selects it',/c-Q3/.test($('#res :checked').closest('label').textContent));$('#add').close();
  Object.assign(HUB['t/coder-24b'],{created:'2026-11-05T12:00:00.000Z',downloads:1234});await look('huggingface.co/t/coder-24b');const rows=[...document.querySelectorAll('.pick')].map(x=>x.textContent);
  ok('pieces joined, incomplete and helper files left out',rows.length===4&&/c-BF16.*48.0 GB/.test(rows[0])&&/largest that fits/.test(rows[2])&&(()=>{const l=$('#res :checked').closest('label').getBoundingClientRect(),b=$('#res .field').getBoundingClientRect();return l.top>=b.top-1&&l.bottom<=b.bottom+1})());
  $('#an').value='m2';next='C:\\AI\\m2x';click('#afb');await z(50);$('#go').click();await z(80);ok('added in own folder',models.length===5&&models[4].at==='C:\\AI\\m2x'&&models[4].state==='loading'&&models[4].maxCtx===128&&!models[4].askEdit);ok('an added model shows its upload date',/5 Nov 2026/.test($('#stats')?.textContent));
  hold=false;await z(700);click('#main');await z(50);hold=true;const at=models[4].done;await z(700);ok('pause holds',models[4].state==='paused'&&models[4].done===at&&at>0);click('#main');await z(100);ok('resume',models[4].state==='loading');
  click('#cancelBtn');await z(50);click('#no');await z(100);ok('keep download carries on',models[4].state==='loading');click('#cancelBtn');await z(50);click('#yes');await z(100);ok('cancel',models[4].state==='none'&&!models[4].at&&calls.at(-1)==='delete C:\\AI\\m2x');
  click('#i1');click('#editBtn');click('#swap');$('#lk').value='huggingface.co/t/coder-24b';$('#lf').requestSubmit();await z(60);click('#go');await z(150);
  ok('replace keeps name and folder',models[0].name==='coder'&&models[0].title==='coder 24b'&&models[0].at==='C:\\AI\\c'&&calls.at(-1)==='delete C:\\AI\\c'&&models[0].state==='loading'&&models[0].askEdit&&models.length===5&&models[0].maxCtx===128);ok('128K limit respected',(click('#editBtn'),!$('#c256')&&!!$('#c128')));click('#ec');click('#cancelBtn');await z(50);click('#yes');await z(100);
  await saving;const S=(await real('read_settings')).settings.models;ok('looked-up models are saved',S.length===5&&S[0].title==='coder 24b'&&S[0].parts[0].repo==='t/coder-24b'&&S[0].folder==='C:\\AI\\c'&&S[4].name==='m2'&&S[4].at==='');ok('with the upload date',S[4].created==='2026-11-05T12:00:00.000Z');
  {const m=models[4];click('#i'+m.id);await z(100);ok('size, context, downloads and date stand under the model\'s name, figures in bold',$('#stats').previousElementSibling.matches('.sub')&&/^[\d.]+ GB,128K,1K,5 Nov 2026$/.test([...document.querySelectorAll('#stats b')].map(b=>b.textContent).join()));m.created=undefined;refreshed.clear();click('#i'+m.id);m.downloads=5;m.created=undefined;refreshed.clear();render();ok('a model without a date gets it when opened, and the new number of downloads',await until(()=>/1K downloads/.test($('#stats')?.textContent))&&await until(()=>/5 Nov 2026/.test($('#stats')?.textContent)));click('#i1')}
  click('#editBtn');click('#swap');$('#lk').value='huggingface.co/'+starting[1].repo;$('#lf').requestSubmit();await z(60);ok('agreed file preselected',/3.00 bpw.*agreed/.test($('#res :checked').closest('label').textContent));click('#go');await z(150);ok('uncensored replacement locks permissions',models[0].careful&&models[0].askEdit&&models[0].askRun);click('#cancelBtn');await z(50);click('#yes');await z(100);
  // Files the user already has
  calls.length=0;click('#i2');next='Q:\\x';click('#have');await z(60);ok('own files on an unknown drive refused',models[1].state==='none'&&/inside this PC/.test($('#msg').textContent));
  next='D:\\from other PC';hold=true;click('#have');await z(700);ok('own files are checked first',models[1].state==='finding'&&!models[1].at&&!$('#main'));click('#cancelBtn');await z(100);ok('that check can be cancelled',models[1].state==='none'&&!models[1].own);
  click('#have');hold=false;ok('own files used in place',await until(()=>models[1].state==='ready')&&models[1].own&&models[1].at===next&&models[1].parts[0].to==='own/f0');
  await saving;const O=(await real('read_settings')).settings.models[1];ok('and saved',O.own===true&&O.at===next&&O.parts[0].to==='own/f0');
  click('#editBtn');next='G:\\Own';click('#fbtn');await z(50);click('#es');ok('moving own files copies them',await until(()=>models[1].state==='ready'&&models[1].at==='G:\\Own'&&/still in D:/.test(models[1].err))&&!models[1].own);
  click('#rm');click('#yes');await z(80);ok('only the copy is deleted',calls.filter(c=>/^delete/.test(c)).join()==='delete G:\\Own');
  openAdd();$('#lk').value='huggingface.co/'+starting[1].repo;$('#lf').requestSubmit();await z(60);next='D:\\from other PC';click('#mine');await z(60);ok('add a model whose files are here',await until(()=>models.at(-1).state==='ready')&&models.at(-1).own&&models.at(-1).at===next);
  const n0=calls.length;click('#rm');ok('says own files stay',/stay where they are/.test($('#ask').textContent));click('#yes');await z(80);ok('own files are never deleted',calls.length===n0&&!models.some(m=>m.own));
  click('#i1');
  const T0=await real('tools');ok('tools '+JSON.stringify(T0),/^2\./.test(T0.opencode)&&!!T0.ollama&&!T0.basalt);tools=T0;click('#setBtn');const tb=()=>$('#t-basalt').textContent;ok('settings page',!$('#settings').hidden&&$('#page').hidden&&!!$('#get-basalt')&&!$('#get-ollama')&&/526 MB.*licence/.test(tb()));
  const T1=structuredClone(T0);J.B={state:'installing',done:505079057,all:1e12,error:''};Object.assign(fake,{install:a=>{calls.push('install '+a.tool);return'B'},tools:()=>T1,check_basalt:()=>[true,'all good']});
  click('#get-basalt');await z(200);ok('installing shows',/Installing/.test(tb())&&!$('#get-basalt')&&calls.at(-1)==='install basalt');J.B.state='paused';J.B.error='Installing stopped';await z(700);ok('failed installation can be tried again',/Try again/.test($('#get-basalt')?.textContent)&&/stopped/.test(tb()));
  J.B.state='installing';click('#get-basalt');await z(100);J.B.state='ready';T1.basalt='0.11.0';await z(900);ok('installed and checked',/Installed, 0.11.0/.test(tb())&&/check passed.*all good/s.test(tb()));
  tools={opencode:null,basalt:null,ollama:null,comfy:null};Object.assign(T1,tools);J.B.state='ready';fake.install=a=>{calls.push('all '+a.tool);T1[a.tool]='9.9';return'B'};const pc0=PC;PC={...PC,blackwell:false};render();ok('BASALT is only offered for RTX 50',$('#get-basalt').disabled&&/suggested/.test($('#t-ollama').textContent)&&!/suggested/.test(tb()));
  PC=pc0;tools={opencode:'2.6.7',ownOpencode:true,basalt:'0.11.0',ollama:'0.40.25',comfy:'1.4.0'};news={opencode:'2.6.10',basalt:'0.11.0',ollama:'0.40.3',comfy:'1.4.0.1'};render();
  ok('update notices compare versions as numbers',$('#upd-opencode')&&!$('#upd-basalt')&&!$('#upd-ollama')&&$('#upd-comfy')&&/2 updates/.test($('#setBtn').textContent));
  Object.assign(T1,tools,{opencode:'2.6.10'});fake.update=a=>{calls.push('update '+a.tool);return'B'};click('#upd-opencode');await until(()=>!installing);ok('update works',calls.at(-1)==='update opencode'&&!$('#upd-opencode')&&/1 update /.test($('#setBtn').textContent));
  tools={...tools,opencode:'2.6.7',ownOpencode:false};render();ok('the user\'s own opencode gets advice only',!$('#upd-opencode')&&/opencode upgrade/.test($('#new-opencode').textContent));
  click('#autoLook');ok('update check can be switched off',await saving.then(async()=>(await real('read_settings')).settings.checkUpdates===false));click('#autoLook');news=null;tools=T0;
PC=pc0;tools=T0;
  render();const limit=()=>ramFor(PC),kept=async()=>(await saving,(await real('read_settings')).settings.ramLimit);ok('RAM limit is automatic at first',limit()===Math.floor(PC.ram*2/3)&&!$('#ramR'));
  click('#ramOwn');$('#ramR').value=8;$('#ramR').dispatchEvent(new Event('input',{bubbles:true}));ok('shows while sliding',$('#ramO').textContent==='8 GB'&&limit()!==8);$('#ramR').dispatchEvent(new Event('change',{bubbles:true}));ok('own RAM limit works and is saved',limit()===8&&await kept()===8&&/8.0 GB of RAM/.test(check({engine:'ComfyUI',need:200}).why));
  click('#ramAuto');ok('back to automatic',limit()===Math.floor(PC.ram*2/3)&&await kept()===null);
  click('#thlight');ok('light',document.documentElement.dataset.theme==='light'&&theme==='light');click('#th');ok('same as Windows',theme===null);
  const paths=[];fake.path=a=>(paths.push(a.action),{on:a.action==='add'});
  onPath=false;render();click('#pathBtn');click('#no');ok('PATH untouched without consent',!paths.length&&!onPath);click('#pathBtn');click('#yes');await z(100);ok('PATH added after consent',paths.join()==='add'&&onPath&&pathEntry===home);click('#pathBtn');click('#yes');await z(100);ok('PATH removed',paths.join()==='add,remove'&&!onPath&&!pathEntry);
  click('.item[data-id]');ok('a model closes the settings',$('#settings').hidden&&!$('#page').hidden);for(let i=0;models.length&&i<9;i++){click('#rm');click('#yes');await z(60)}ok('empty state',/first model/.test($('#head').textContent)&&$('#mem').hidden);
  openAdd();ok('agreed models can come back',document.querySelectorAll('[data-s*=unbound]').length===1);click('[data-s*=unbound]');await z(60);ok('name filled in',$('#an').value==='uncensored');click('#go');await z(60);ok('returns locked',models.length===1&&models[0].careful&&models[0].askEdit&&models[0].ctx===128);
  openAdd();click('[data-s*=video]');await z(60);ok('agreed video set',/32.2 GB/.test($('#res').textContent)&&/needs 5 files.*Main model.*Text encoder.*Upscaler.*Audio VAE.*VAE/.test($('#need').textContent));click('#go');await z(60);ok('its page lists every file',document.querySelectorAll('#files li').length===5&&!$('#mPage'));
  {const p=models[1].parts;models[1].parts=p.slice(0,1);render();ok('a single image or video file says more is needed',/only the main file/.test($('#files').textContent)&&!!$('#mPage'));models[1].parts=p;render()}
  {const m=models[1],keep=[sel,PC,running,{...m}],li=()=>[...document.querySelectorAll('#files li')].map(x=>x.textContent);sel=m.id;m.wait=false;
  // RAM: what other apps use counts, as on the graphics card
  const ram=s=>{const e=$('#ramTank '+s);return[parseFloat(e.style.left)||0,parseFloat(e.style.width)||0].map(x=>x/100*PC.ram)},near=(a,b)=>Math.abs(a-b)<.06,spill=need(m)-usable(THIS),num=s=>parseFloat($(s).textContent.match(/ ([\d.]+) GB$/)[1]);
  running=null;PC={...THIS,vramFree:15.5,ramFree:28};render();ok('the RAM bar starts with what is in use',near(ram('.theirs')[1],3.9)&&near(ram('.plan')[0],3.9)&&near(ram('.plan')[1],spill)&&near(num('#rTheirs'),3.9)&&near(num('#rFree'),28-spill)&&$('#rClash').hidden&&/of the 28.0 GB free now/.test($('#eRam').textContent)&&!/of RAM/.test($('#mBig').textContent));
  PC={...THIS,vramFree:15.5,ramFree:9.1};render();ok('RAM that is not free is not offered',near(num('#rClash'),spill-9.1)&&$('#rFree').hidden&&near(ram('.plan')[0],31.9-spill)&&/only 9.1 GB is free now/.test($('#eRam').textContent)&&/once you free .*GB of RAM/.test($('#mBig').textContent));
  sel=models[0].id;render();ok('no RAM bar for a model that fits on the card',$('#ramBox').hidden);sel=m.id;
  PC={gpu:'No graphics card',vendor:'',vram:0,vramFree:0,ram:16,ramFree:6,drives};const e0=[m.engine,m.need];m.engine='Ollama';m.need=8;render();ok('without a card the RAM bar stands alone',!$('#mBody').hidden&&$('#gpuBox').hidden&&!$('#ramBox').hidden&&near(num('#rClash'),2));[m.engine,m.need]=e0;PC=THIS;
  // Folders
  render();ok('each file shows its folder and link',li().length===5&&/diffusion_models/.test(li()[0])&&/text_encoders/.test(li()[1])&&[...document.querySelectorAll('#files [data-act=copyLink]')].every((x,i)=>x.dataset.v==='https://huggingface.co/'+m.parts[i].repo+'/resolve/'+m.parts[i].rev+'/'+m.parts[i].path+'?download=true'));
  fake.open_folder=a=>{calls.push('folder '+a.folder+' '+a.subfolders)};click('#openDir');await z(50);ok('Open folder makes the subfolders of this set',/^folder .*diffusion_models,text_encoders,latent_upscale_models,vae$/.test(calls.at(-1)));
  {const p=m.parts;m.parts=p.slice(0,1);render();ok('another model gets the folder guide',['diffusion_models','text_encoders','vae','latent_upscale_models','loras','checkpoints'].every(x=>$('#files').textContent.includes(x))&&!!$('#openDir'));m.parts=p}
  const goals=m.parts.map(goal),names=m.parts.map(p=>p.path.split('/').pop()),put2=(at,found)=>{Object.assign(m,{state:'finding',look:at,at:'',err:'',own:false});takeFound(m,{state:'ready',done:0,error:'',found});render()};let sent=null;fake.sort_files=a=>{sent=a};
  put2('D:\\usb',names);ok('own files in one folder: asks before sorting',$('#ask').open&&/these 5 files/.test($('#ask').textContent)&&$('#ask').textContent.includes('D:\\usb')&&!sent);
  click('#no');ok('left alone when refused, with a notice',!sent&&/not where ComfyUI/.test($('#files').textContent)&&m.parts[0].to===names[0]);
  click('#sortBtn');click('#yes');await z(50);ok('sorted into the right subfolders',sent.from==='D:\\usb'&&sent.to==='D:\\usb'&&sent.steps.map(x=>x.to).join()===goals.join()&&m.parts.map(p=>p.to).join()===goals.join()&&!$('#sortBtn')&&!$('#ask').open);
  await saving;ok('and saved',(await real('read_settings')).settings.models[1].parts.every((p,i)=>p.to===goals[i]));
  sent=null;put2('D:\\usb',goals);ok('sorted files need no question',!$('#ask').open&&!sent&&!$('#sortBtn'));
  // Two files in the folder of all models, three already in place
  put2(base,[names[0],names[1],...goals.slice(2).map(g=>m.name+'/'+g)]);ok('from the folder of all models, only the loose files move',$('#ask').open&&/these 2 files/.test($('#ask').textContent));click('#yes');await z(50);ok('into the model\'s own folder',sent.steps.length===2&&sent.from===base&&sent.to===base+'\\'+m.name&&m.at===sent.to&&m.parts.map(p=>p.to).join()===goals.join());
  sent=null;put2(base,goals.map(g=>m.name+'/'+g));ok('a sorted set there is just used',!sent&&!$('#ask').open&&m.at===base+'\\'+m.name&&m.parts[0].to===goals[0]);
  fake.sort_files=()=>{throw Error('x already exists.')};put2('D:\\usb',names);click('#yes');await z(50);ok('a failed sort is explained and changes nothing',$('#ask').open&&/already exists/.test($('#soErr').textContent)&&m.parts[0].to===names[0]);click('#no');
  await clear(m);ok('a later download goes to the right folders again',m.state==='none'&&m.parts.map(p=>p.to).join()===goals.join());
  Object.assign(m,keep[3]);[sel,PC,running]=keep;render()}
  ok('video keeps its five files',models[1].parts.length===5&&models[1].engine==='ComfyUI'&&models[1].video);
  // Find models, with invented lists
  const day=n=>new Date(Date.now()-n*864e5).toISOString(),L=(id,d,downloads=500,tags=[])=>({id,created:day(d),downloads,tags}),lists=[],again=()=>{listed.clear();startHunt()},hits=()=>[...document.querySelectorAll('#fList .hit')].map(e=>e.dataset.repo).join(),idle=()=>until(()=>hunt&&!hunt.busy);
  const G=(id,gb,more)=>{HUB[id]=R(id,gb.map((g,i)=>F('m'+i+'.gguf',g)),more);return id};
  G('n/new',[30,12,8]);G('n/mid',[9]);G('n/old',[5]);G('n/huge',[90]);G('n/part',[20]);G('n/short',[4,2],{context:8192});G('n/wild-uncensored',[6]);G('n/raw',[6]);G('n/part-only',[2],{context:null});HUB['n/enc']=R('n/enc',[F('te/Qwen3-4B.gguf',4)],{tags:['comfyui'],task:'text-to-image',context:null});HUB['n/draft']=R('n/draft',[F('big.gguf',90),F('MTP/mtp-x.gguf',1)]);HUB['n/b']=R('n/b',[F('b.basalt',9)]);
  HUB['n/pic']=R('n/pic',[F('vae/v.safetensors',1),F('p.safetensors',7)],{tags:['comfyui'],task:'text-to-image',context:null});HUB['n/clip']=R('n/clip',[F('clip.safetensors',7)],{tags:['comfyui'],task:'text-to-image',context:null});HUB['n/film']=R('n/film',[F('film.safetensors',14)],{tags:['comfyui'],task:'image-to-video',context:null});
  const PAGES={gguf:[[L('n/raw',0,3),L('n/new',1),L('n/huge',2),L('n/wild-uncensored',2),L('n/draft',2),L('n/part',3),L('n/part-only',3)],[L('n/mid',5,9000),L('n/short',6),L('n/gone',7),L('n/new',8),L('n/old',400)]],basalt:[[L('n/b',4)]],'text-to-image':[[L('n/pic',1,500,['comfyui']),L('n/clip',2,500,['comfyui']),L('n/enc',2,500,['comfyui']),L('n/plain',2),L('n/style',2,500,['comfyui','lora'])]],'image-to-image':[[L('n/pic',1,500,['comfyui'])]],'text-to-video':[[]],'image-to-video':[[L('n/film',1,500,['comfyui'])]]};
  fake.list_models=a=>{lists.push(a);if(a.search==='down')throw Error('Could not reach Hugging Face.');if(a.search==='none')return{models:[],next:''};const p=PAGES[a.kind],i=+(a.cursor||0);return{models:[...p[i]],next:p[i+1]?String(i+1):''}};
  click('#findBtn');await idle();ok('newest first, both formats in one list, only what suits this PC',hits()==='n/new,n/part,n/b,n/mid,n/short,n/old');
  const row=id=>document.querySelector('[data-repo="'+id+'"]');ok('shows the largest file that fits',/12.0 GB GGUF, up to 128K context/.test(row('n/new').textContent)&&/Fits/.test(row('n/new').textContent)&&/Tight/.test(row('n/part').textContent)&&/4.0 GB.*Short context/.test(row('n/short').textContent));
  ok('shows the upload date',/Uploaded: \d+ \w+ \d{4} \(yesterday\)/.test(row('n/new').textContent)&&/Uploaded: \d+ \w+ \d{4}(?! \()/.test(row('n/old').textContent)&&uploaded('2022-03-02T23:29:04.000Z')==='before March 2022');
  ok('figures are bold',[...row('n/new').querySelectorAll('b')].map(b=>b.textContent.replace(/\d+ \w+ \d{4}/,'date')).join()==='500,date,12.0 GB,128K');ok('the end is said',/end of the list/.test($('#fEnd').textContent));
  {const asks=lists.length,before=hits();let empty=0;const look=()=>{if(!$('#fList').children.length)empty++;if(watch)requestAnimationFrame(look)};let watch=true;requestAnimationFrame(look);
  click('#f-full');await idle();ok('only complete fits',hits()==='n/new,n/b,n/mid,n/old');await z(100);click('#f-full');await idle();await z(100);watch=false;ok('a filter asks Hugging Face nothing again, and the list never blinks',lists.length===asks&&hits()===before&&!empty&&!$('#fList').inert)}click('#f-long');await idle();ok('only long context',!/short/.test(hits())&&/n.part/.test(hits()));click('#f-long');await idle();
  click('#f-free');await idle();ok('uncensored only when asked',/wild/.test(hits())&&!/raw/.test(hits()));click('#f-free');await idle();click('#f-all');await idle();ok('untried only when asked',hits().startsWith('n/raw,'));click('#f-all');await idle();
  click('#f-popular-1');await idle();ok('popular asks for downloads',lists.at(-1).popular===true);click('#f-popular-');await idle();
  click('#f-tab-image');await idle();ok('images: whole ComfyUI models, each once',hits()==='n/pic'&&/need more files/.test($('#fSub').textContent)&&!$('#f-long'));click('#f-tab-video');await idle();ok('video',hits()==='n/film'&&/for ComfyUI/.test(row('n/film').textContent));
  click('#f-tab-llm');await idle();const type=async t=>{$('#fq').value=t;$('#fq').dispatchEvent(new Event('input'));await z(550);await idle()};
  await type('none');ok('nothing found',/can't find a proper model for your system.*No models found/.test($('#fEnd').textContent)&&lists.at(-1).search==='none');await type('down');ok('offline can be tried again',/Could not reach/.test($('#fEnd').textContent)&&$('#fMore')&&$('#fq').value==='down');await type('');ok('search emptied',/n.new/.test(hits()));
  const good=fake.look_up,whole=hits();let lost=0,stuck=0;looked.clear();fake.look_up=a=>a.repo==='n/new'&&!lost++?Promise.reject(Error('Could not reach Hugging Face.')):a.repo==='n/mid'&&!stuck++?new Promise(()=>{}):good(a);
  again();await until(()=>hunt&&!hunt.busy);await idle();ok('a lost and a stuck answer are asked again',hits()===whole&&lost===2&&stuck===2);fake.look_up=good;
  PC={...PC,blackwell:false};again();await idle();ok('no BASALT on older cards',!/n.b(,|$)/.test(hits())&&lists.slice(-2).every(a=>a.kind==='gguf'));PC=THIS;
  {const all=PAGES.gguf,b=PAGES.basalt,said=()=>$('#fEnd').textContent;patience=300;let free=[];
  PAGES.basalt=[[]];PAGES.gguf=[Array.from({length:9},(_,i)=>L('n/huge'+i,1))];for(let i=0;i<9;i++)HUB['n/huge'+i]=HUB['n/huge'];
  fake.look_up=async a=>{if(/huge[4-7]/.test(a.repo))await new Promise(r=>free.push(r));return good(a)};
  again();await z(150);ok('still looking at first',/Looking for/.test(said()));await until(()=>hunt.late);ok('says after a while that nothing suits',/can't find a proper model for your system.*None of the 4 models/.test(said())&&!!$('#fMore'));
  click('#fMore');ok('keep looking',/Looking for/.test(said()));await until(()=>hunt.late);free.forEach(f=>f());await idle();ok('stops there',!hunt.end&&hunt.asked===8&&/None of the 8/.test(said()));click('#fMore');await idle();ok('goes on to the end',hunt.end&&hunt.seen.size===9);
  free=[];HUB['n/huge5']=HUB['n/old'];looked.clear();again();await until(()=>hunt.late);free.forEach(f=>f());await until(()=>hunt.end);ok('a model that comes late is still shown',hits()==='n/huge5'&&/end of the list/.test(said()));
  const list=fake.list_models;let go;fake.list_models=a=>new Promise(r=>go=()=>r(list(a)));again();await until(()=>hunt.late);ok('a slow answer is not blamed on this PC',/answering slowly/.test(said())&&!/proper model/.test(said()));
  fake.list_models=list;patience=10000;fake.look_up=good;PAGES.gguf=all;PAGES.basalt=b;looked.clear();again();await idle()}
  click('#mineBtn');ok('the tabs switch pages',$('#find').hidden&&!$('#page').hidden&&$('#mineBtn').getAttribute('aria-current')==='true');click('#findBtn');await idle();ok('and back',!$('#find').hidden&&$('#findBtn').getAttribute('aria-current')==='true'&&$('#findBtn').offsetHeight>=60);
  PC=null;hunt=null;render();ok('waits for this PC to be read',/Reading/.test($('#fSub').textContent));PC=THIS;again();await idle();
  G('n/many',[4]);PAGES.gguf=[Array.from({length:200},(_,i)=>{HUB['z/'+i]=HUB['n/huge'];return L('z/'+i,1)})];PAGES.basalt=[[]];again();await idle();ok('asks before searching on and on',/Keep looking/.test($('#fEnd').textContent)&&looked.size<90);
  PAGES.gguf=[Array.from({length:200},(_,i)=>{HUB['y/'+i]=HUB['n/old'];return L('y/'+i,1)})];again();await idle();await z(300);await idle();const n1=hunt.hits.length;ok('stops when the screen is full',n1>=12&&n1<60);$('.stage').scrollTop=1e6;await until(()=>hunt.hits.length>n1);await idle();ok('scrolling loads older ones',hunt.hits.length>n1);
  row('y/3').querySelector('[data-act=hitAdd]').click();await until(()=>$('#an'));ok('Add opens the usual window with that file',/y.3.blob.main.m0.gguf/.test($('#lk').value)&&/5.0 GB/.test($('#res').textContent));$('#add').close();
  {const small=PAGES.gguf;HUB['n/low']=R('n/low',[F('l-Q8_0.gguf',30),F('l-Q3_K_M.gguf',9),F('l-IQ1_S.gguf',5),F('dspark-l-Q8_0.gguf',.5),F('l-DFlash2-Q8_0.gguf',1.6),F('l-LoRA.gguf',.1)]);HUB['n/cpu']=R('n/cpu',[F('c-Q8_0.gguf',8),F('c-Q4_K_M.gguf',4.5),F('c-Q2_K.gguf',3)]);PAGES.gguf=[[L('n/cpu',1),L('n/low',2),L('n/huge',3)]];PAGES.basalt=[[]];want.full=true;PC={...THIS,gpu:'No graphics card',nvidia:false,blackwell:false,vram:0,vramFree:0};again();await idle();
  ok('without a card, models for the processor are found',hits()==='n/cpu,n/low'&&/9.0 GB/.test(row('n/low').textContent)&&choices(HUB['n/low']).files.length===3&&/4.5 GB/.test(row('n/cpu').textContent)&&/Very slow/.test(row('n/cpu').textContent)&&/can be very slow/.test($('#fWarn').textContent)&&!/not tested|No graphics card/.test($('#fSub').textContent)&&!$('#f-full'));
  click('#f-tab-image');await idle();ok('images need a card',!hunt&&/Image and video models need/.test($('#fSub').textContent)&&!$('#fList').innerHTML&&!$('#fWarn').innerHTML);want.full=false;click('#f-tab-llm');await idle();PAGES.gguf=small}
  PAGES.gguf=[[L('n/new',1)]];PAGES.basalt=[[L('n/b',4)]];for(const p of [AMD,ARC]){PC={...p,drives};again();await idle();ok('finds models for '+p.gpu,hits()==='n/new'&&/not tested on (AMD|Intel) cards yet/.test($('#fSub').textContent)&&$('#fSub').textContent.includes(p.gpu))}
  click('#f-tab-image');await idle();ok('images on Intel Arc',hits()==='n/pic');PC={...AMD,drives,gpu:'Radeon RX 580'};startHunt();ok('images need a newer Radeon',!hunt&&/RX 6000 card or newer/.test($('#fSub').textContent)&&!hits());click('#f-tab-llm');await idle();ok('its language models are still found',hits()==='n/new');PC=THIS;click('.item[data-id]');ok('a model closes the page',$('#find').hidden&&!$('#page').hidden);
  await saving;ok('no save errors',!saveErr);return o`);
  // After an error, show how far it came
  (Array.isArray(out)?out:await w.ev(`return[...window.results,['ran to the end; stopped with '+JSON.stringify(models.map(m=>[m.name,m.state,m.err]))+document.querySelector('#ask').textContent,false]]`)).forEach(([n,c])=>ok(n,c));
  ok('closes completely',await w.close());
},
async files(dirs){
  let dir=dirs[0]=copy('files app'),file=()=>path.join(dir,'data','settings.json');const read=()=>JSON.parse(fs.readFileSync(file(),'utf8'));
  const bare=copy('files bare',false),e=await open(bare);
  ok('a new Strawsherry has no models and suggests what this PC needs',await e.ev(PAGE+`await until(()=>tools);render();return !models.length&&!starting.length&&/first model/.test($('#head').textContent)&&/GGUF files up to about/.test($('#head').textContent)&&!installing`));await e.shot('app-empty');await e.close();
  const cli=(...a)=>{const r=spawnSync(path.join(dir,'sherry.exe'),a,{encoding:'utf8',timeout:30000});return r.stdout+r.stderr};
  ok('list works before the window was ever opened',/uncensored/.test(cli('list'))&&read().models.length===4);
  let w=await open(dir);await zz(3000);await w.shot('app-first');
  await w.ev(String.raw`theme='light';setTheme('light');base=home+'\\models';models[0].name='helper';models[0].ctx=128;models[1].folder='G:\\Elsewhere\\unc';models[2].folder=home+'\\pics';render();await save()`);
  let s=read();ok('folders inside Strawsherry are relative',s.modelsFolder==='models'&&s.models[2].folder==='pics'&&s.models[1].folder==='G:\\Elsewhere\\unc',JSON.stringify([s.modelsFolder,s.models[2].folder]));
  ok('no temporary file left',!fs.existsSync(file()+'.new'));
  ok('fast changes all arrive in order',await w.ev(`for(let i=0;i<40;i++){models[3].kind='k'+i;save()}await saving;return !saveErr`)&&read().models[3].kind==='k39');
  const out=cli('helper','--version');ok('rename works in sherry <name>',/helper is not downloaded yet/.test(out),out);ok('old name is gone',/no model called/.test(cli('coder')));
  spawn(path.join(dir,'sherry.exe'),[],{detached:true,stdio:'ignore'}).unref();await zz(2500);
  ok('second start opens no second window',ps(`@(${mine(dir)}).Count`).stdout.trim()==='1');
  ok('closes completely',await w.close());
  const moved=path.join(S,'files app moved');fs.rmSync(moved,{recursive:true,force:true});for(let i=0;;i++)try{fs.renameSync(dir,moved);break}catch(e){if(i>20)throw e;await zz(300)}
  dir=dirs[0]=moved;w=await open(dir);await zz(2500);
  const v=await w.ev(`return{theme:document.documentElement.dataset.theme,base,home,n:models[0].name,c:models[0].ctx,f:models.map(folderOf)}`);
  ok('settings survive a restart',v.theme==='light'&&v.n==='helper'&&v.c===128&&v.f[1]==='G:\\Elsewhere\\unc',JSON.stringify(v));
  ok('moved folder',v.home===moved&&v.base===moved+'\\models'&&v.f[0]===moved+'\\models\\helper'&&v.f[2]===moved+'\\pics',JSON.stringify(v));
  await w.shot('app-light');await w.close();
  s=read();s.models[1].askEdit=s.models[1].askWeb=false;fs.writeFileSync(file(),'\ufeff'+JSON.stringify(s));w=await open(dir);
  ok('hand-edited file cannot unlock uncensored',await w.ev(`return models[1].askEdit&&models[1].askWeb`));await w.close();
  fs.writeFileSync(file(),'{"models": [');w=await open(dir);
  ok('damaged file is shown and kept',await w.ev(`document.querySelector('[data-act=theme]').click();await save();return /can't read its settings/.test($('#head').textContent)`)&&fs.readFileSync(file(),'utf8')==='{"models": [');
  await w.shot('app-damaged');await w.close();ok('terminal reports damage',/Could not read/.test(cli('list')));
},
async cards(){
  // The real script, with pretend graphics cards in place of this PC's
  const text=fs.readFileSync(path.join(app,'scripts/hardware.ps1'),'utf8'),cases=[
    ['AMD Radeon RX 7800 XT','1002',16,'AMD|Radeon RX 7800 XT|16|14'],['AMD Radeon RX 9070 XT','1002',16,'AMD|Radeon RX 9070 XT|16|14'],['AMD Radeon PRO W7900','1002',48,'AMD|Radeon PRO W7900|48|46'],
    ['Intel(R) Arc(TM) A770 Graphics','8086',16,'Intel|Arc A770|16|14'],['Intel(R) Arc(TM) B580 Graphics','8086',12,'Intel|Arc B580|12|10'],['Intel(R) Arc(TM) Pro B50 Graphics','8086',16,'Intel|Arc Pro B50|16|14'],
    ['Intel(R) UHD Graphics 630','8086',0,'|No graphics card|0|0'],['Intel(R) Arc(TM) 140V GPU (16GB)','8086',0.125,'|No graphics card|0|0'],['Intel(R) Arc(TM) B390 GPU','8086',0.125,'|No graphics card|0|0'],['AMD Radeon(TM) 780M Graphics','1002',4,'|No graphics card|0|0'],['AMD Radeon(TM) RX Vega 11 Graphics','1002',4,'|No graphics card|0|0'],['Microsoft Basic Display Adapter','1002',0,'|No graphics card|0|0']];
  const r=ps(String.raw`function Get-Command { }
    function Get-PhysicalDisk { }
    function Get-Counter($c) { if ($c -like '*Adapter*') { @{ CounterSamples = @([pscustomobject]@{ CookedValue = 0 }, [pscustomobject]@{ CookedValue = 2GB }) } } else { @{ CounterSamples = @() } } }
    function Get-CimInstance($c, $Filter) { if ($c -eq 'Win32_VideoController') { [pscustomobject]@{ Name = $case.n; PNPDeviceID = "PCI\VEN_$($case.v)&DEV_1\4" } } elseif ($c -eq 'Win32_OperatingSystem') { [pscustomobject]@{ TotalVisibleMemorySize = 32MB; FreePhysicalMemory = 16MB } } }
    function Get-ItemProperty($p) { if ($p -like '*\Enum\*') { [pscustomobject]@{ Driver = '{x}\0001' } } elseif ($p -like '*{x}\0001') { [pscustomobject]@{ 'HardwareInformation.qwMemorySize' = [long]($case.g * 1GB) } } }
    foreach ($case in ($env:CASES | ConvertFrom-Json)) { Invoke-Expression $env:SHERRY_SCRIPT }`,{SHERRY_SCRIPT:text,CASES:JSON.stringify(cases.map(([n,v,g])=>({n,v,g})))});
  const out=r.stdout.trim().split(/\r?\n/).map(l=>{try{return JSON.parse(l)}catch{return{}}});
  cases.forEach(([n,,,want],i)=>{const o=out[i]||{},got=[o.vendor,o.gpu,Math.round(o.vram),Math.round(o.vramFree)].join('|');ok(n+(want[0]==='|'?' is left out':''),got===want&&o.nvidia===false,got+r.stderr.slice(0,300))});
  const real=JSON.parse(ps('Invoke-Expression $env:SHERRY_SCRIPT',{SHERRY_SCRIPT:text}).stdout);ok('this PC',!!real.vendor&&real.vram>3&&real.drives.length>0,JSON.stringify(real));
},
async path(){
  // The same script, pointed at a test key instead of the user's real variables
  const text=fs.readFileSync(path.join(app,'scripts/path.ps1'),'utf8').replace("CreateSubKey('Environment')","CreateSubKey('Software\\SherryTest')");
  if(!text.includes('SherryTest'))throw Error('test key not set');
  const key="[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\\SherryTest')",start='%USERPROFILE%\\bin;C:\\Tools\\;C:\\Old Sherry';
  const get=()=>ps(`$k=${key};$k.GetValue('Path','','DoNotExpandEnvironmentNames')+'|'+$k.GetValueKind('Path')`).stdout.trim();
  const run=(action,old='')=>JSON.parse(ps('Invoke-Expression $env:SHERRY_SCRIPT',{SHERRY_SCRIPT:text,SHERRY_ACTION:action,SHERRY_FOLDER:'C:\\My Sherry',SHERRY_OLD:old}).stdout).on;
  try{
    ps(`${key}.SetValue('Path','${start}','ExpandString')`);
    ok('not there at first',run('check')===false&&get()===start+'|ExpandString');
    ok('add replaces the old folder and keeps the rest',run('add','C:\\Old Sherry')===true&&get()==='%USERPROFILE%\\bin;C:\\Tools\\;C:\\My Sherry|ExpandString',get());
    ok('adding twice changes nothing',run('add')===true&&get()==='%USERPROFILE%\\bin;C:\\Tools\\;C:\\My Sherry|ExpandString',get());
    ok('check finds it',run('check')===true);
    ok('remove',run('remove')===false&&get()==='%USERPROFILE%\\bin;C:\\Tools\\|ExpandString',get());
  }finally{ps("[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey('Software\\SherryTest')")}
}};
(async()=>{
  const dirs=[];fs.mkdirSync(S,{recursive:true});
  try{await modes[mode](dirs)}catch(e){failed++;console.log('FAILED',e)}
  if(dirs[0])ps(`${mine(dirs[0])} | Stop-Process -Force`);
  if(/^(open|coder|uncensored|opencode)$/.test(mode))try{fs.unlinkSync(path.join(dirs[0],'tools','basalt'))}catch{} // the link only, never BASALT itself
  console.log(failed?`${failed} failed`:'all passed');process.exit(failed?1:0);
})();
