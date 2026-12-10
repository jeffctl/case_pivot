'use strict';
// Focused state/event regression using the shipped HTML and a minimal DOM shim.
// This is not a browser layout or browser-permission test.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {spawnSync}=require('node:child_process');
const args=process.argv.slice(2);
const htmlPath=args.find(arg=>!arg.startsWith('--'))||path.join(__dirname,'..','dist','index.html');
const checkDisplay=args.includes('--display');
const checkSearch=args.includes('--search');
const checkDiscovery=args.includes('--fields');
const samplesDir=path.join(__dirname,'..','.local_samples');
const csvPath=path.join(samplesDir,'sample_1.json');
const html=fs.readFileSync(htmlPath,'utf8');
const sample=fs.readFileSync(path.join(samplesDir,'sample_2.json'),'utf8');
const expected=JSON.parse(sample).data.length;
const parseHTML=String.raw`
import sys,json
from html.parser import HTMLParser
class Parser(HTMLParser):
 def __init__(self):
  super().__init__(convert_charrefs=True); self.root={'tag':'document','attrs':{},'children':[]}; self.stack=[self.root]
 def handle_starttag(self,tag,attrs):
  n={'tag':tag,'attrs':dict(attrs),'children':[]}; self.stack[-1]['children'].append(n)
  if tag not in {'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}: self.stack.append(n)
 def handle_startendtag(self,tag,attrs):
  self.handle_starttag(tag,attrs)
  if self.stack[-1]['tag']==tag:self.stack.pop()
 def handle_endtag(self,tag):
  for i in range(len(self.stack)-1,0,-1):
   if self.stack[i]['tag']==tag: self.stack=self.stack[:i];break
 def handle_data(self,data): self.stack[-1]['children'].append(data)
p=Parser();p.feed(sys.stdin.read());print(json.dumps(p.root))
`;
const parsed=spawnSync('python3',['-c',parseHTML],{input:html,encoding:'utf8',maxBuffer:5*1024*1024});
if(parsed.status!==0)throw Error(parsed.stderr);
const tree=JSON.parse(parsed.stdout);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
async function flush(){for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));}
class SimEvent{
 constructor(type,options={}){this.type=type;this.bubbles=!!options.bubbles;this.cancelable=options.cancelable!==false;this.defaultPrevented=false;Object.assign(this,options);}
 preventDefault(){if(this.cancelable)this.defaultPrevented=true;}stopPropagation(){this.stopped=true;}stopImmediatePropagation(){this.stopped=true;this.immediate=true;}
}
function listen(target,name,fn,options){(target.listeners[name]||=[]).push({fn,capture:options===true||!!options?.capture,once:!!options?.once});}
function unlisten(target,name,fn){target.listeners[name]=(target.listeners[name]||[]).filter(e=>e.fn!==fn);}
function dispatch(target,event){
 event.target||=target;const path=[target];for(let p=target.parentElement;p;p=p.parentElement)path.push(p);if(target.doc&&!path.includes(target.doc))path.push(target.doc);const pending=[];
 const invoke=(t,capture)=>{event.currentTarget=t;for(const entry of [...(t.listeners?.[event.type]||[])]){if(entry.capture!==capture)continue;const result=entry.fn.call(t,event);if(result?.then)pending.push(result);if(entry.once)unlisten(t,event.type,entry.fn);if(event.immediate)break;}};
 for(const t of path.slice().reverse()){invoke(t,true);if(event.stopped)break;}
 if(!event.stopped){invoke(target,false);if(event.bubbles&&!event.stopped)for(const t of path.slice(1)){invoke(t,false);if(event.stopped)break;}}
 return pending;
}
class Element{
 constructor(tag,doc){this.tagName=tag.toUpperCase();this.nodeType=tag==='#text'?3:tag==='document'?9:tag==='#fragment'?11:1;this.doc=doc;this._nodes=[];this.parentElement=null;this.attributes={};this.style={setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}};this.listeners={};this.dataset={};this.hidden=false;this.disabled=false;this.checked=false;this.open=false;this._value=undefined;this.className='';this._text='';this.scrollTop=0;this.classList={toggle:(n,force)=>{const s=new Set(this.className.split(/\s+/).filter(Boolean));const on=force===undefined?!s.has(n):force;if(on)s.add(n);else s.delete(n);this.className=[...s].join(' ');return on;},contains:n=>this.className.split(/\s+/).includes(n),add:(...ns)=>ns.forEach(n=>this.classList.toggle(n,true)),remove:(...ns)=>ns.forEach(n=>this.classList.toggle(n,false))};}
 get ownerDocument(){return this.doc;}get parentNode(){return this.parentElement;}get children(){return this._nodes.filter(n=>n.nodeType===1);}get childNodes(){return this._nodes;}get firstChild(){return this._nodes[0]||null;}get firstElementChild(){return this.children[0]||null;}get nextSibling(){const a=this.parentElement?._nodes||[];return a[a.indexOf(this)+1]||null;}get nextElementSibling(){const a=this.parentElement?.children||[];return a[a.indexOf(this)+1]||null;}get isConnected(){let n=this;while(n.parentElement)n=n.parentElement;return n===this.doc.root;}
 get tabIndex(){if(this._tabIndex!==undefined)return this._tabIndex;if(this.attributes.tabindex!==undefined)return Number(this.attributes.tabindex);return ['BUTTON','INPUT','SELECT','TEXTAREA'].includes(this.tagName)||this.tagName==='A'&&this.href?0:-1;}set tabIndex(v){this._tabIndex=Number(v);}
 set id(v){this.attributes.id=v;this.doc.ids.set(v,this);}get id(){return this.attributes.id||'';}
 get nodeValue(){return this.nodeType===3?this._text:null;}set nodeValue(v){if(this.nodeType===3)this._text=String(v);}
 set textContent(v){const text=String(v);for(const c of this._nodes)c.parentElement=null;this._nodes=[];if(this.nodeType===3)this._text=text;else{this._text='';if(text){const n=new Element('#text',this.doc);n._text=text;n.parentElement=this;this._nodes.push(n);}}}get textContent(){return this._text+this._nodes.map(c=>c.textContent).join('');}
 set value(v){this._value=String(v);}get value(){if(this._value!==undefined)return this._value;if(this.tagName==='OPTION')return this.attributes.value??this.textContent;if(this.tagName==='SELECT'){const selected=this.options.find(o=>Object.hasOwn(o.attributes,'selected'));return(selected||this.options[0])?.value||'';}return '';}
 get options(){return this.querySelectorAll('option');}get selectedIndex(){return this.options.findIndex(o=>o.value===this.value);}set selectedIndex(i){this._value=this.options[i]?.value||'';}get selectedOptions(){return this.options.filter(o=>o.value===this.value);}get text(){return this.textContent;}get label(){return this.attributes.label||this.textContent;}
 get labels(){const all=this.doc.querySelectorAll('label');return all.filter(l=>l.getAttribute('for')===this.id||l.contains(this));}
 setAttribute(k,v){this.attributes[k]=String(v??'');if(k==='id')this.id=v;if(k==='class')this.className=v;if(k==='hidden')this.hidden=true;if(k==='checked')this.checked=true;if(k==='disabled')this.disabled=true;if(k==='open')this.open=true;if(k==='value')this._value=v;if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(v);}
 getAttribute(k){if(k==='class')return this.className||null;if(k.startsWith('data-'))return this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]??null;return this.attributes[k]??null;}hasAttribute(k){return this.getAttribute(k)!==null;}
 removeAttribute(k){delete this.attributes[k];if(k==='href')delete this.href;if(k==='hidden')this.hidden=false;if(k==='disabled')this.disabled=false;if(k.startsWith('data-'))delete this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())];}
 append(...items){for(let item of items){if(typeof item==='string')item=this.doc.createTextNode(item);if(item.nodeType===11){this.append(...item.childNodes.slice());continue;}item.remove();item.parentElement=this;this._nodes.push(item);}}
 appendChild(item){this.append(item);return item;}insertBefore(item,reference){if(!reference){this.append(item);return item;}item.remove();const index=this._nodes.indexOf(reference);if(index<0)throw Error('Unknown insertion reference');item.parentElement=this;this._nodes.splice(index,0,item);return item;}after(...items){const p=this.parentElement;if(!p)return;const next=this.nextSibling;for(const item of items)p.insertBefore(item,next);}insertAdjacentElement(where,item){if(where==='afterend')this.after(item);else if(where==='beforebegin')this.parentElement.insertBefore(item,this);else if(where==='afterbegin')this.insertBefore(item,this.firstChild);else this.append(item);return item;}
 replaceChildren(...items){for(const c of this._nodes)c.parentElement=null;this._nodes=[];this._text='';this.append(...items);if(this.tagName==='SELECT')this._value=undefined;}
 addEventListener(name,fn,options){listen(this,name,fn,options);}removeEventListener(name,fn){unlisten(this,name,fn);}
 dispatchEvent(event){dispatch(this,event);return !event.defaultPrevented;}async fire(name,event={}){const e=new SimEvent(name,{bubbles:true,cancelable:true,...event});await Promise.all(dispatch(this,e));return e;}
 click(){if(this.disabled)return Promise.resolve();return this.fire('click');}focus(){this.doc.activeElement=this;}blur(){if(this.doc.activeElement===this)this.doc.activeElement=this.doc.body;}select(){}scrollIntoView(){}
 getBoundingClientRect(){return{x:150,y:150,left:150,top:150,right:450,bottom:185,width:300,height:35};}get clientWidth(){return this.tagName==='HTML'?1440:300;}get clientHeight(){return this.tagName==='HTML'?900:240;}get offsetWidth(){return 300;}get offsetHeight(){return 240;}get scrollHeight(){return 240;}
 showModal(){this.open=true;this.attributes.open='';}close(){this.open=false;delete this.attributes.open;}
 contains(item){for(let n=item;n;n=n.parentElement)if(n===this)return true;return false;}remove(){if(this.parentElement)this.parentElement._nodes=this.parentElement._nodes.filter(x=>x!==this);this.parentElement=null;}
 getClientRects(){for(let e=this;e;e=e.parentElement)if(e.hidden||e.tagName==='DIALOG'&&!e.open||e.classList.contains('psc-native'))return [];return[this.getBoundingClientRect()];}
 cloneNode(deep=false){const e=new Element(this.nodeType===3?'#text':this.tagName.toLowerCase(),this.doc);e.attributes={...this.attributes};e.dataset={...this.dataset};e.className=this.className;e._text=this._text;e._value=this._value;e.hidden=this.hidden;e.disabled=this.disabled;e.checked=this.checked;e.open=this.open;if(deep)for(const c of this.childNodes)e.append(c.cloneNode(true));return e;}
 matches(sel){if(sel==='*')return this.nodeType===1;let s=sel;const not=[...s.matchAll(/:not\(([^)]+)\)/g)];if(not.some(m=>this.matches(m[1])))return false;s=s.replace(/:not\([^)]+\)/g,'');if(s.includes(':disabled')){if(!this.disabled)return false;s=s.replace(':disabled','');}if(s.includes(':checked')){if(!this.checked)return false;s=s.replace(':checked','');}const tag=/^[a-z-]+/i.exec(s);if(tag&&this.tagName!==tag[0].toUpperCase())return false;for(const m of s.matchAll(/#([\w-]+)/g))if(this.id!==m[1])return false;for(const m of s.replace(/\[[^\]]+\]/g,'').matchAll(/\.([\w-]+)/g))if(!this.classList.contains(m[1]))return false;for(const m of s.matchAll(/\[([^=\]\s]+)(?:\s*=\s*["']?([^\]"']*)["']?)?\]/g)){if(m[1]==='open'){if(!this.open)return false;continue;}const v=this.getAttribute(m[1]);if(v===null||m[2]!==undefined&&v!==m[2])return false;}return true;}
 querySelectorAll(sel){const parts=sel.split(',');const out=[];function walk(e){for(const c of e.children){if(parts.some(p=>c.matches(p.trim())))out.push(c);walk(c);}}walk(this);return out;}
 querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
 closest(sel){for(let e=this;e;e=e.parentElement)if(sel.split(',').some(p=>e.matches(p.trim())))return e;return null;}
}
function environment(){
 const ids=new Map(),doc={ids,activeElement:null,nodeType:9};doc.createElement=tag=>new Element(tag,doc);doc.createTextNode=text=>{const n=new Element('#text',doc);n.textContent=text;return n;};doc.createDocumentFragment=()=>new Element('#fragment',doc);
 function materialize(n){if(typeof n==='string')return doc.createTextNode(n);const e=doc.createElement(n.tag);for(const[k,v]of Object.entries(n.attrs))e.setAttribute(k,v);for(const c of n.children)e.append(materialize(c));return e;}
 const root=materialize(tree);doc.root=root;doc.body=root.querySelector('body');doc.documentElement=root.querySelector('html');doc.getElementById=id=>ids.get(id)?.isConnected?ids.get(id):null;doc.querySelectorAll=s=>root.querySelectorAll(s);doc.querySelector=s=>root.querySelector(s);doc.listeners={};doc.addEventListener=(n,fn,opts)=>listen(doc,n,fn,opts);doc.removeEventListener=(n,fn)=>unlisten(doc,n,fn);doc.dispatchEvent=e=>(dispatch(doc,e),!e.defaultPrevented);doc.execCommand=()=>false;doc.contains=e=>root.contains(e);
 const saved=new Map(),timers=new Map(),windowListeners={};let timer=0;const sandbox={document:doc,console,TextDecoder,TextEncoder,Blob,DecompressionStream,AbortController,Uint8Array,ArrayBuffer,URL,atob,btoa,Event:SimEvent,KeyboardEvent:SimEvent,MouseEvent:SimEvent,innerWidth:1440,innerHeight:900,scrollX:0,scrollY:0,getComputedStyle:e=>({display:e.hidden?'none':'block',visibility:'visible',direction:'ltr'}),navigator:{clipboard:{}},localStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},setTimeout:(fn)=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),addEventListener:(n,fn,opts)=>listen({listeners:windowListeners},n,fn,opts),removeEventListener:(n,fn)=>unlisten({listeners:windowListeners},n,fn)};sandbox.window=sandbox;
 const ctx=vm.createContext(sandbox);
 for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){if(/application\/json/.test(match[1]))continue;let source=match[2];if(source.includes('function clearCases'))source=source.replace(/\}\)\(\);\s*$/, '\nwindow.__clearTest={state:S, importInput, clearCases};\n})();');vm.runInContext(source,ctx);}
 return{ctx,doc,get:id=>doc.getElementById(id),probe:sandbox.__clearTest,timers,saved};
}
async function loadText(env,text,count){const input=env.get('pasteInput');input.value=text;const btn=env.get('loadTextBtn')||env.get('loadBtn');assert.ok(btn,'Load control exists');await btn.click();await flush();assert.equal(env.probe.state.cases.length,count,'real sample case count imported');assert.equal(env.get('workspace').hidden,false,'workspace shown');}
async function load(env){return loadText(env,sample,expected);}
function assertCleared(env){const s=env.probe.state;assert.equal(s.cases.length,0);assert.equal(s.rows.length,0);assert.equal(s.imported,null);assert.equal(s.pending,null);assert.equal(s.record,null);assert.equal(s.selected,null);assert.equal(env.get('workspace').hidden,true);assert.equal(env.get('caseRows').children.length,0);assert.equal(env.get('groupList').children.length,0);assert.equal(env.get('pasteInput').value,'');}
(async()=>{
 const env=environment();await load(env);await env.get('settingsBtn').click();await env.get('clearBtn').click();assertCleared(env);assert.equal(env.get('settingsDialog').open,false);console.log('PASS real sample import, delivered Clear click, state removal, hidden workspace');
 await load(env);env.get('search').value='a';await env.get('search').fire('input');await env.get('clearBtn').click();for(const fn of [...env.timers.values()])fn();assertCleared(env);console.log('PASS delayed search callback cannot restore data after Clear');
 await load(env);const decode=deferred(),original=env.ctx.PivotCore.decodeInput;env.ctx.PivotCore.decodeInput=()=>decode.promise;const pending=env.probe.importInput(sample);await env.get('clearBtn').click();decode.resolve({text:sample,encoding:'plain'});await pending;await flush();assertCleared(env);env.ctx.PivotCore.decodeInput=original;console.log('PASS delayed decode cannot restore data after Clear');
 await load(env);
 const started=deferred(),parse=deferred(),core=env.ctx.PivotCore,originalParse=core.parseDecodedInput;
 core.parseDecodedInput=(_decoded,{signal})=>{started.resolve(signal);return parse.promise;};
 const pendingParse=env.probe.importInput(sample),signal=await started.promise;
 await env.get('clearBtn').click();assert.equal(signal.aborted,true);
 parse.resolve(core.parseInput(sample));await pendingParse;assertCleared(env);
 core.parseDecodedInput=originalParse;console.log('PASS Clear cancels pending envelope work and ignores any late result');
 if(env.get('pasteBtn')?.listeners.click?.length){const clip=deferred();env.ctx.navigator.clipboard.readText=()=>clip.promise;const pendingPaste=env.get('pasteBtn').click();await env.get('clearBtn').click();clip.resolve(sample);await pendingPaste;await flush();assertCleared(env);console.log('PASS delayed clipboard read cannot restore data after Clear');}
 await load(env);const fileRead=deferred();const bytes=new TextEncoder().encode(sample);env.get('fileInput').files=[{size:bytes.length,name:'sample.json',arrayBuffer:()=>fileRead.promise}];const pendingFile=env.get('fileInput').fire('change');await env.get('clearBtn').click();fileRead.resolve(bytes.buffer);await pendingFile;await flush();assertCleared(env);console.log('PASS delayed file read cannot restore data after Clear');
 if(!env.get('pasteBtn')){
  await load(env);await env.get('allBtn').click();assert.equal(env.probe.state.selected.cases.length,50);assert.equal(env.get('caseRows').querySelector('tbody').children.filter(e=>e.tagName==='TR').length,50);console.log('PASS All cases renders all 50 imported JSON records');
  await load(env);await load(env);assert.equal(env.probe.state.cases.length,50);assert.equal(new Set(env.probe.state.cases.map(c=>c.id)).size,50);assert.equal(env.probe.state.build.duplicateIds,0);console.log('PASS repeated Load replaces the snapshot and stays at 50 distinct cases');
  await loadText(env,fs.readFileSync(csvPath,'utf8'),12);assert.equal(env.probe.state.cases.length,12);await env.get('allBtn').click();assert.equal(env.get('caseRows').querySelector('tbody').children.filter(e=>e.tagName==='TR').length,12);console.log('PASS CSV input replaces JSON data with 12 cases');
  let clipRead=0;env.ctx.navigator.clipboard.readText=()=>{clipRead++;throw Error('Clipboard read must not be used');};
  for(const [filename,count]of [['Pasted text.txt',12],['Pasted text (2).txt',50]]){
   const capturePath=path.join(samplesDir,'raw',filename);
   const originalText=fs.readFileSync(capturePath,'utf8');await loadText(env,originalText,count);
   assert.equal(env.probe.state.encoding,'gzip+base64');
   const buffer=fs.readFileSync(capturePath);env.get('fileInput').files=[{size:buffer.byteLength,name:filename,arrayBuffer:async()=>buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength)}];await env.get('fileInput').fire('change');await flush();assert.equal(env.probe.state.cases.length,count);assert.equal(env.probe.state.encoding,'gzip+base64');
  }
  assert.equal(clipRead,0);assert.equal((env.doc.listeners.paste||[]).length,0);assert.ok(!/clipboard\s*\?*\.\s*readText|clipboard\.read\s*\(/.test(html));console.log('PASS both original gzip/base64 uploads as pasted strings and byte files; no clipboard read or paste interception');
  const row=env.get('caseRows').querySelectorAll('tr').find(e=>e.listeners.click?.length);assert.ok(row);await row.click();assert.ok(env.get('recordTitle').textContent.startsWith('Case '));env.get('recordDialog').close();await env.get('clearBtn').click();assertCleared(env);
  for(const id of ['coverageBtn','selectionTitle','selectionMeta','snapshotStatus','filterStatus'])assert.equal(env.get(id).textContent,'');
  assert.equal(env.get('recordTitle').textContent,'Case');assert.equal(env.get('recordOpenLink').hidden,true);assert.equal(env.get('recordOpenLink').href,undefined);assert.equal(env.get('ownerFilter').options.length,1);assert.equal(env.get('statusFilter').options.length,1);assert.equal(env.get('candidateSelect').children.length,0);assert.equal(env.get('copyText').value,'');assert.equal(env.get('loadTextBtn').disabled,false);assert.equal(env.doc.activeElement,env.get('pasteInput'));console.log('PASS Clear wipes hidden labels, filters, record evidence, pending choices, and restores Load/input focus');
  await load(env);const clipboardWrite=deferred();env.ctx.navigator.clipboard.writeText=()=>clipboardWrite.promise;const pendingCopy=env.get('copyIdsBtn').click();await env.get('clearBtn').click();clipboardWrite.reject(Error('Deferred clipboard denial'));await pendingCopy;await flush();assertCleared(env);assert.equal(env.get('copyDialog').open,false);assert.equal(env.get('copyText').value,'');assert.equal(env.get('toast').textContent,'');console.log('PASS late clipboard rejection after Clear cannot reveal prior case IDs in fallback dialog');
 }
 if(checkDisplay){
  await load(env);const actualTotal=JSON.parse(sample).total;assert.equal(env.get('coverageBtn').textContent,`50 loaded | ${actualTotal} reported`);
  const filesButton=env.get('presetButtons').children.find(b=>b.dataset.preset==='files');assert.ok(filesButton,'Files preset exists for actual sample');await filesButton.click();
  const bundles=env.probe.state.groups.filter(g=>g.sharedFileNames?.length>1);assert.equal(bundles.length,html.includes('PivotEvidence')?2:1);const bundle=bundles.find(g=>g.count===15);assert.ok(bundle);assert.equal(bundle.count,15);assert.equal(bundle.sharedFileNames.length,4);
  const item=env.get('groupList').children.find(b=>b.dataset.key===bundle.key);assert.ok(item);await item.click();for(const name of bundle.sharedFileNames){assert.ok(item.textContent.includes(name),'every co-shared filename is visible in group list');assert.ok(env.get('selectionTitle').textContent.includes(name),'every co-shared filename is visible in selection heading');}
  assert.match(item.textContent,/15\s*cases/);assert.ok(!item.textContent.includes('+3 shared file names'));
  const membership=new Map();for(const c of env.probe.state.cases)for(const file of env.ctx.PivotCore.splitEvidenceList(c.fields[env.probe.state.mapping.filename])){if(!membership.has(file))membership.set(file,new Set());membership.get(file).add(c.id);}for(const file of bundle.sharedFileNames)assert.equal(JSON.stringify([...membership.get(file)].sort()),JSON.stringify([...bundle.caseIds].sort()),'bundled file has exactly the group case-ID set');
  await env.get('coverageBtn').click();assert.ok(env.get('importDetails').textContent.includes('Imported rows'));const details=env.get('importDetails').children;const rowEntry=details.find(e=>e.children[0]?.textContent==='Imported rows');assert.equal(rowEntry?.children[1]?.textContent,'50');env.get('settingsDialog').close();
  const duplicate=JSON.parse(sample);duplicate.data.push(duplicate.data[0]);await loadText(env,JSON.stringify(duplicate),50);assert.equal(env.get('coverageBtn').textContent,`50 loaded | ${actualTotal} reported`);await env.get('coverageBtn').click();const duplicateEntry=env.get('importDetails').children.find(e=>e.children[0]?.textContent==='Imported rows');assert.equal(duplicateEntry?.children[1]?.textContent,'51');assert.equal(env.probe.state.build.duplicateIds,1);console.log('PASS all 4 co-shared filenames visible, 15-case label, exact-set bundle membership, explicit metadata total, and imported rows distinct from loaded IDs');
  if(env.get('groupAccounting')){
   await load(env);await env.get('presetButtons').children.find(b=>b.dataset.preset==='rule').click();assert.equal(env.get('groupAccounting').textContent,'36 grouped | 14 other = 50 cases');assert.equal(env.probe.state.other.length,14);
   const groupedIDs=new Set(env.probe.state.groups.flatMap(g=>g.caseIds));const complement=env.probe.state.filtered.filter(c=>!groupedIDs.has(c.id)).map(c=>c.id).sort();const otherButton=env.get('groupList').children.find(b=>b.dataset.key==='other');assert.ok(otherButton);await otherButton.click();assert.equal(JSON.stringify(env.probe.state.selected.caseIds.slice().sort()),JSON.stringify(complement));assert.equal(env.get('caseRows').querySelector('tbody').children.filter(e=>e.tagName==='TR').length,14);console.log('PASS actual risk-rule accounting: 36 unique grouped plus 14 Other equals 50; Other displays exact complement');
   const fixture={total:5,data:[['overlap-1','needle',['rule-A','rule-B']],['overlap-2','needle',['rule-A']],['overlap-3','elsewhere',['rule-B']],['overlap-4','elsewhere',['rule-C']],['overlap-5','elsewhere',null]].map(([id,name,rules])=>({id,name,created:'2026-12-09T19:10:00Z',occurred:'2026-12-09T19:00:00Z',CustomFields:rules?{splunkoriginalsource:rules}:{}}))};
   await loadText(env,JSON.stringify(fixture),5);await env.get('presetButtons').children.find(b=>b.dataset.preset==='rule').click();assert.ok(env.get('groupAccounting').textContent.includes('3 grouped | 2 other = 5 cases'));assert.ok(env.get('groupAccounting').textContent.includes('1 in multiple groups'));assert.equal(env.probe.state.groups.reduce((n,g)=>n+g.count,0),4);assert.equal(JSON.stringify(env.probe.state.other.map(c=>c.id).sort()),JSON.stringify(['overlap-4','overlap-5']));await env.get('groupList').children.find(b=>b.dataset.key==='other').click();assert.equal(JSON.stringify(env.probe.state.selected.caseIds.slice().sort()),JSON.stringify(['overlap-4','overlap-5']));
   env.get('search').value='needle';await env.get('search').fire('input');for(const fn of [...env.timers.values()])fn();await flush();assert.equal(env.get('groupAccounting').textContent,'2 grouped | 0 other = 2 cases');assert.equal(env.probe.state.other.length,0);assert.ok(!env.get('groupList').children.some(b=>b.dataset.key==='other'));
   env.get('search').value='overlap-4';await env.get('search').fire('input');for(const fn of [...env.timers.values()])fn();await flush();assert.equal(env.get('groupAccounting').textContent,'0 grouped | 1 other = 1 cases');await env.get('groupList').children.find(b=>b.dataset.key==='other').click();assert.equal(env.probe.state.selected.caseIds.length,1);assert.equal(env.probe.state.selected.caseIds[0],'overlap-4');await env.get('clearBtn').click();assertCleared(env);assert.equal(env.probe.state.other.length,0);assert.equal(env.get('groupAccounting').textContent,'');console.log('PASS overlapping groups count union, Other preserves exact remainder, search recalculates accounting, and Clear removes accounting state');
  }
 }
 if(checkSearch){
  await load(env);const popup=()=>env.get('pivot-select-popup'),search=()=>env.get('pivot-select-search'),list=()=>env.get('pivot-select-list');
  const trigger=id=>env.doc.querySelectorAll('.psc-button').find(b=>b.dataset.pivotSelectFor===id);
  const checkTriggers=()=>{for(const s of env.doc.querySelectorAll('select'))assert.equal(env.doc.querySelectorAll('.psc-button').filter(b=>b.dataset.pivotSelectFor===s.id).length,1,'one searchable trigger per current native select');};
  const open=async id=>{const b=trigger(id);assert.ok(b,'searchable trigger exists');await b.click();assert.equal(popup().hidden,false);return search();};
  const filter=async query=>{search().value=query;await search().fire('input');return list().querySelectorAll('[data-psc-index]');};
  const optionText=option=>option.querySelector('.psc-option-name')?.textContent||option.textContent;
  const optionHaystack=option=>(optionText(option)+' '+(option.querySelector('.psc-option-preview')?.textContent||'')).toLowerCase();
  const pick=async(id,query,text)=>{await open(id);const options=await filter(query);const option=options.find(o=>optionText(o)===text);assert.ok(option,'expected option found');await (option.querySelector('.psc-option-name')||option).click();await flush();assert.equal(popup().hidden,true);};
  checkTriggers();let timeChanges=0;env.get('timeBasis').addEventListener('change',()=>timeChanges++);await pick('timeBasis','CREATED','Created');assert.equal(env.get('timeBasis').value,'created');assert.equal(timeChanges,1);assert.ok(trigger('timeBasis').textContent.includes('Created'));
  await trigger('timeBasis').fire('keydown',{key:'o'});assert.equal(popup().hidden,false);assert.equal(search().value,'o');await filter('occurred');await search().fire('keydown',{key:'ArrowDown'});await search().fire('keydown',{key:'Enter'});await flush();assert.equal(env.get('timeBasis').value,'occurred');assert.equal(timeChanges,2);console.log('PASS all current native selects have one trigger; click and typed keyboard selection update value exactly once');
  await env.get('settingsBtn').click();await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='mapping').click();checkTriggers();assert.ok(env.get('map_host'));let hostChanges=0;env.get('map_host').addEventListener('change',()=>hostChanges++);
  await open('map_host');assert.equal(popup().parentElement,env.get('settingsDialog'),'popup belongs to the active modal');const matches=await filter('TARGET HOST');assert.ok(matches.some(o=>optionText(o)==='CustomFields.targethostname'));assert.ok(matches.every(o=>['target','host'].every(t=>optionHaystack(o).includes(t))));await matches.find(o=>optionText(o)==='CustomFields.targethostname').click();assert.equal(env.get('map_host').value,'CustomFields.targethostname');assert.equal(hostChanges,1);
  await pick('map_host','not mapped','Not mapped');assert.equal(env.get('map_host').value,'');assert.equal(hostChanges,2);await pick('map_host','target host','CustomFields.targethostname');const originalHost=env.get('map_host').value;
  await open('map_host');await filter('no_such_field_987654');await search().fire('keydown',{key:'Enter'});assert.equal(env.get('map_host').value,originalHost);assert.equal(popup().hidden,false);const escape=await search().fire('keydown',{key:'Escape'});assert.equal(escape.defaultPrevented,true);assert.equal(popup().hidden,true);assert.equal(env.get('settingsDialog').open,true);assert.equal(search().value,'');assert.equal(env.get('pivot-select-status').textContent,'');
  await open('map_host');await filter('source');await search().fire('keydown',{key:'Tab'});assert.equal(popup().hidden,true);assert.equal(env.get('map_host').value,originalHost);assert.equal(env.get('settingsDialog').open,true);
  await open('map_host');await filter('source');await env.get('settingsDialog').fire('pointerdown');assert.equal(popup().hidden,true);assert.equal(env.get('map_host').value,originalHost);console.log('PASS dynamic field search is case-insensitive and multiword; empty selection, no-match Enter, Escape, Tab and outside cancellation preserve valid values/modal');
  await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='custom').click();checkTriggers();await pick('custom1','target host','CustomFields.targethostname');assert.equal(env.get('custom1').value,'CustomFields.targethostname');
  await open('custom1');const staleOption=list().querySelectorAll('[data-psc-index]').find(o=>Number(o.dataset.pscIndex)>0);assert.ok(staleOption);const custom=env.get('custom1');const a=env.doc.createElement('option');a.value='fresh-a';a.textContent='Fresh A';const b=env.doc.createElement('option');b.value='fresh-b';b.textContent='Fresh B';custom.replaceChildren(a,b);custom.value='fresh-a';let staleChanges=0;custom.addEventListener('change',()=>staleChanges++);await staleOption.click();assert.equal(custom.value,'fresh-a');assert.equal(staleChanges,0);env.ctx.PivotSelect.close();env.ctx.PivotSelect.refresh();assert.ok(trigger('custom1').textContent.includes('Fresh A'));
  await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='custom').click();assert.ok(env.get('custom1').options.some(o=>o.value==='CustomFields.targethostname'));assert.ok(!env.get('custom1').options.some(o=>o.value==='fresh-a'));checkTriggers();
  await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='display').click();await pick('displayZone','computer','Computer local time');assert.equal(env.get('displayZone').value,'local');await env.get('resetSettingsBtn').click();assert.equal(env.get('displayZone').value,'UTC');assert.ok(trigger('displayZone').textContent.includes('UTC'));console.log('PASS Custom field choices, regenerated option rejection, refreshed labels, and Reset preferences synchronization');
  await open('displayZone');await filter('local');await env.get('clearBtn').click();assertCleared(env);assert.equal(popup().hidden,true);assert.equal(search().value,'');assert.equal(env.get('pivot-select-status').textContent,'');checkTriggers();
  await loadText(env,fs.readFileSync(csvPath,'utf8'),12);await env.get('settingsBtn').click();await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='mapping').click();checkTriggers();await open('map_host');const freshOptions=await filter('target host');assert.ok(freshOptions.some(o=>optionText(o)==='Target Hostname'));assert.ok(!freshOptions.some(o=>optionText(o)==='CustomFields.targethostname'));env.ctx.PivotSelect.close();console.log('PASS Clear closes and empties popup; CSV reimport regenerates field choices without stale JSON options');
 }
 if(checkDiscovery){
  const {clearSharedFieldSearch}=JSON.parse(fs.readFileSync(path.join(samplesDir,'integration_expectations.json'),'utf8'));
  const summarize=env.ctx.PivotFieldStats.summarize;const statsFixture=[{id:'stats-a',fields:{evidence:['old','shared']}},{id:'stats-a',fields:{evidence:['shared','shared']}},{id:'stats-b',fields:{evidence:['shared','shared','only-b']}},{id:'stats-c',fields:{evidence:'unknown'}}];const stat=summarize(statsFixture,['evidence'],{normalize:env.ctx.PivotCore.normalize})[0];assert.equal(stat.total,3);assert.equal(stat.populated,2);assert.equal(stat.distinct,2);assert.equal(stat.values.find(v=>v.value==='shared').count,2);assert.equal(stat.values.find(v=>v.value==='only-b').count,1);assert.ok(!stat.values.some(v=>v.value==='old'));console.log('PASS field statistics count distinct case IDs and distinct per-case values with last-row duplicate semantics');
  await load(env);const current=env.probe.state;const fileField=current.mapping.filename;const rawFileStat=current.fieldStats.get(fileField);assert.ok(rawFileStat);const independentPop=current.cases.filter(c=>(Array.isArray(c.fields[fileField])?c.fields[fileField].flat(Infinity):[c.fields[fileField]]).some(v=>env.ctx.PivotCore.normalize(v)!=='')).length;assert.equal(rawFileStat.populated,independentPop);assert.equal(rawFileStat.total,50);
  await env.get('settingsBtn').click();await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='mapping').click();const mapOption=env.get('map_filename').options.find(o=>o.value===fileField);assert.ok(mapOption);assert.equal(mapOption.textContent,fileField);assert.equal(mapOption.dataset.coverage,`${independentPop}/50 cases`);assert.ok(mapOption.dataset.preview);
  await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='custom').click();const customOption=env.get('custom1').options.find(o=>o.value===fileField);assert.ok(customOption);assert.equal(customOption.textContent,fileField);assert.equal(customOption.dataset.coverage,mapOption.dataset.coverage);const customTrigger=env.doc.querySelectorAll('.psc-button').find(b=>b.dataset.pivotSelectFor==='custom1');await customTrigger.click();const popupSearch=env.get('pivot-select-search');popupSearch.value='filename';await popupSearch.fire('input');const renderedOption=env.get('pivot-select-list').querySelectorAll('[data-psc-index]').find(o=>o.querySelector('.psc-option-name')?.textContent===fileField);assert.ok(renderedOption);assert.equal(renderedOption.querySelector('.psc-option-count').textContent,customOption.dataset.coverage);assert.equal(renderedOption.querySelector('.psc-option-preview').textContent,customOption.dataset.preview);await renderedOption.querySelector('.psc-option-name').click();assert.equal(env.get('custom1').value,fileField);assert.ok(env.get('customHint1').textContent.includes(`${independentPop}/50 cases populated`));assert.ok(env.get('customHint1').textContent.includes(rawFileStat.distinct+' distinct values'));env.get('settingsDialog').close();console.log('PASS mapping/custom options show accurate coverage and preview metadata without modifying native field values');
  await env.get('presetButtons').children.find(b=>b.dataset.preset==='files').click();const fileGroup=current.groups.find(g=>g.sharedFileNames?.length===4);assert.ok(fileGroup);await env.get('groupList').children.find(b=>b.dataset.key===fileGroup.key).click();assert.equal(current.selected.count,15);await env.get('sharedFieldsBtn').click();assert.equal(env.get('sharedFieldsDialog').open,true);assert.ok(env.get('sharedFieldStatus').textContent.startsWith('15 selected cases'));
  const fileRows=env.get('sharedFieldRows').children.filter(row=>row.querySelector('[data-pivot-field]')?.dataset.pivotField==='@File names');assert.equal(fileRows.length,4);for(const row of fileRows){assert.equal(row.children[2].textContent,'15/15');assert.equal(row.querySelector('.shared-source').textContent,fileField);assert.ok(fileGroup.sharedFileNames.includes(row.children[1].textContent));}
  const selectedIDs=new Set(current.selected.caseIds);
  const cachedFileStats=current.sharedAll.find(s=>s.field==='@File names');
  for(const value of cachedFileStats.values){
   assert.equal(value.count,15);
   assert.equal(JSON.stringify([...value.caseIds].sort()),JSON.stringify([...selectedIDs].sort()));
  }
  assert.equal(env.get('sharedEvidenceOnly').checked,false);
  env.get('sharedFieldSearch').value=clearSharedFieldSearch;
  await env.get('sharedFieldSearch').fire('input');
  const foundRows=env.get('sharedFieldRows').children.filter(r=>r.querySelector('[data-pivot-field]'));
  assert.ok(foundRows.length>0);
  assert.ok(foundRows.every(r=>r.textContent.toLowerCase().includes(clearSharedFieldSearch)));
  const selectedFieldAction=foundRows.find(r=>r.querySelector('[data-pivot-field]').dataset.pivotField==='@File names')?.querySelector('[data-pivot-field]');
  assert.ok(selectedFieldAction);
  await selectedFieldAction.click();
  assert.equal(env.get('sharedFieldsDialog').open,false);
  assert.equal(current.preset,'files');
  assert.ok(current.groups.some(g=>g.sharedFileNames?.some(value=>value.toLowerCase().includes(clearSharedFieldSearch))&&g.count===15));
  console.log('PASS selected-group Shared fields shows four actual filenames at 15/15 with exact source and membership, and Group by works');

  const fieldName='zzLongUnmappedField'+'FieldName'.repeat(20);
  const sharedText='long literal '+'Z'.repeat(300)+' final-search-term';
  const extraFields=Object.fromEntries(Array.from({length:60},(_,i)=>['custom'+String(i).padStart(2,'0'),'shared'+i]));
  extraFields[fieldName]=sharedText;
  const batchFixture={total:2,data:['batch-a','batch-b'].map(id=>({
   id,name:id,created:'2026-12-09T19:10:00Z',rawJSON:'opaque-root-test',rawData:'opaque-root-test',CustomFields:extraFields
  }))};
  await loadText(env,JSON.stringify(batchFixture),2);
  await env.get('allBtn').click();
  await env.get('sharedFieldsBtn').click();
  const sharedRows=()=>env.get('sharedFieldRows').children.filter(row=>row.querySelector('[data-pivot-field]'));
  const longFieldRow=()=>sharedRows().find(row=>row.querySelector('[data-pivot-field]').dataset.pivotField==='CustomFields.'+fieldName);
  assert.equal(sharedRows().length,50);
  assert.equal(longFieldRow(),undefined);
  assert.ok(env.get('sharedFieldsMore'));
  env.get('sharedFieldSearch').value='final-search-term';
  await env.get('sharedFieldSearch').fire('input');
  assert.equal(sharedRows().length,1);
  assert.equal(longFieldRow().children[1].textContent,sharedText);
  assert.equal(longFieldRow().querySelector('.shared-source').textContent,'CustomFields.'+fieldName);
  assert.equal(longFieldRow().querySelector('[data-pivot-field]').textContent,'Group by');
  env.get('sharedEvidenceOnly').checked=true;
  await env.get('sharedEvidenceOnly').fire('change');
  assert.equal(sharedRows().length,0);
  env.get('sharedEvidenceOnly').checked=false;
  await env.get('sharedEvidenceOnly').fire('change');
  assert.equal(sharedRows().length,1);
  env.get('sharedFieldSearch').value='opaque-root-test';
  await env.get('sharedFieldSearch').fire('input');
  assert.equal(sharedRows().length,0);
  env.get('sharedFieldSearch').value='';
  await env.get('sharedFieldSearch').fire('input');
  assert.equal(sharedRows().length,50);
  await env.get('sharedFieldsMore').click();
  assert.ok(longFieldRow());
  assert.equal(env.get('sharedFieldsMore'),null);
  await env.get('clearBtn').click();
  assertCleared(env);
  assert.equal(env.get('sharedFieldRows').children.length,0);
  console.log('PASS all discovered shared fields are searched before paging, with optional mapped evidence and complete values');
  const discoveryFixture={total:3,data:[['discovery-a','-shared.exe\n-shared.exe'],['discovery-b','-shared.exe\n-only-b.exe'],['discovery-c','-only-c.exe\n-only-c.exe']].map(([id,filename])=>({id,name:id,created:'2026-12-09T19:10:00Z',occurred:'2026-12-09T19:00:00Z',CustomFields:{filename}}))};await loadText(env,JSON.stringify(discoveryFixture),3);await env.get('allBtn').click();await env.get('sharedFieldsBtn').click();const repeatedRows=env.get('sharedFieldRows').children.filter(row=>row.querySelector('[data-pivot-field]')?.dataset.pivotField==='@File names');assert.equal(repeatedRows.length,1);assert.equal(repeatedRows[0].children[1].textContent,'shared.exe');assert.equal(repeatedRows[0].children[2].textContent,'2/3');assert.ok(!env.get('sharedFieldRows').textContent.includes('only-b.exe'));assert.ok(!env.get('sharedFieldRows').textContent.includes('only-c.exe'));await env.get('clearBtn').click();assertCleared(env);assert.equal(current.fieldStats.size,0);assert.equal(current.sharedStats.length,0);assert.equal(current.sharedAll,null);assert.equal(env.get('sharedFieldsDialog').open,false);assert.equal(env.get('sharedFieldRows').children.length,0);assert.equal(env.get('sharedFieldSearch').value,'');assert.equal(env.get('sharedFieldStatus').textContent,'');for(const id of ['customHint1','customHint2','customHint3'])assert.equal(env.get(id).textContent,'');assert.equal(env.get('sharedFieldsBtn').disabled,true);console.log('PASS shared view excludes singleton values and deduplicates repeated file entries; Clear removes discovery data and hints');
  const caseFixture={total:2,data:['Variant.exe','variant.exe'].map((filename,i)=>({id:'case-variant-'+i,name:'Variant trigger',created:'2026-12-09T19:10:00Z',occurred:'2026-12-09T19:00:00Z',CustomFields:{filename}}))};await loadText(env,JSON.stringify(caseFixture),2);assert.equal(current.fieldStats.get('@File names').distinct,2);await env.get('settingsBtn').click();env.get('ignoreCase').checked=true;await env.get('ignoreCase').fire('change');assert.equal(current.fieldStats.get('@File names').distinct,1);await env.get('resetSettingsBtn').click();assert.equal(env.get('ignoreCase').checked,false);assert.equal(current.fieldStats.get('@File names').distinct,2);await env.get('clearBtn').click();assertCleared(env);console.log('PASS Reset preferences rebuilds distinct-value counts after ignore-case changes');

 }
 assert.ok(![...env.saved.values()].some(v=>JSON.parse(sample).data.some(row=>v.includes(String(row.id)))),'saved preferences contain none of sample case IDs');console.log('PASS storage contains no imported case IDs');
 console.log('Completed focused DOM-shim state regression. No browser rendering or permission behavior claimed.');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
