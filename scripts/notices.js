// Writes THIRD-PARTY-NOTICES.txt: the licence texts of every package inside sherry.exe. Run it after changing Cargo.lock.
const {execFileSync}=require('child_process'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const all=JSON.parse(execFileSync('cargo',['metadata','--offline','--locked','--format-version','1','--filter-platform','x86_64-pc-windows-msvc'],{cwd:root,maxBuffer:1<<28})),byId=new Map(all.packages.map(p=>[p.id,p]));
// Only what ends up in the program: follow normal dependencies, not build tools or tests
const nodes=new Map(all.resolve.nodes.map(n=>[n.id,n])),used=new Set(),walk=id=>{if(used.has(id))return;used.add(id);for(const d of nodes.get(id).deps)if(d.dep_kinds.some(k=>k.kind===null)&&!byId.get(d.pkg).targets.some(t=>t.kind.includes('proc-macro')))walk(d.pkg)};
walk(all.resolve.root);
const texts=new Map(),without=[],list=[...used].map(id=>byId.get(id)).filter(p=>p.source).sort((a,b)=>a.name.localeCompare(b.name));
for(const p of list){
  const dir=path.dirname(p.manifest_path),label=`${p.name} ${p.version}`,files=fs.readdirSync(dir).filter(f=>/^(licen[cs]e|copying|notice|unlicense|copyright)/i.test(f)&&fs.statSync(path.join(dir,f)).isFile());
  if(!files.length)without.push(`${label} (${p.license}) ${p.repository||''}`);
  for(const f of files){const t=fs.readFileSync(path.join(dir,f),'utf8').replace(/\r\n/g,'\n').trim();texts.set(t,[...(texts.get(t)||[]),label])}
}
const line='='.repeat(80),out=['Strawsherry contains these packages, each under its own licence. Their source code is on https://crates.io.','',...list.map(p=>`${p.name} ${p.version}: ${p.license}`),
  ...(without.length?['',line,'These packages come without a licence file of their own; the licence they name applies:','',...without]:[]),...[...texts].flatMap(([t,who])=>['',line,[...new Set(who)].join(', '),line,'',t])];
fs.writeFileSync(path.join(root,'THIRD-PARTY-NOTICES.txt'),out.join('\n')+'\n');
console.log(`${list.length} packages, ${texts.size} licence texts, ${without.length} without a file`);
