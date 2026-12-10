'use strict';
// Minimal local DOM/event shim, not a rendering or browser-permission test.
const fs=require('node:fs');
const vm=require('node:vm');
const {spawnSync}=require('node:child_process');
module.exports.createEnvironment=function(htmlPath){
 const html=fs.readFileSync(htmlPath,'utf8');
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

 const env=environment();env.flush=flush;return env;
};
