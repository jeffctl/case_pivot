(function(){
'use strict';
const P=window.PivotCore,$=id=>document.getElementById(id),FILE_FIELD='@File names',ENTITY_FIELD='@Entities',HASH_FIELD='@File hashes',FILE_EVIDENCE=Symbol('fileEvidence');
const COMMAND_FIELD='@Command patterns',COMMAND_EVIDENCE=Symbol('commandEvidence');
const roles=[['id','Case ID'],['title','Case trigger / title'],['rule','Contributing risk rule'],['entity','Risk object'],['entityType','Risk object type'],['created','Created'],['occurred','Occurred'],['owner','Owner'],['status','Status'],['urgency','Urgency'],['host','Host'],['user','User'],['filename','File names'],['filepath','File paths'],['hash','File hash'],['commandline','Command line'],['destIP','Destination IP']];
const defaults={displayZone:'UTC',naiveZone:'UTC',dateOrder:'YMD',linkTemplate:'',showOwner:true,showUrgency:true,showBothTimes:false,ignoreCase:false,timeBasis:'occurred',preset:'files',maps:{}};
const S={rows:[],fields:[],mapping:{},cases:[],filtered:[],profile:'',encoding:'',source:'',total:null,imported:null,build:null,preset:'entity',custom:[],result:null,groups:[],other:[],selection:'',selected:null,search:new Map(),issues:[],groupError:'',pending:null,record:null,loading:false,loadToken:0,prefs:null,fieldStats:new Map(),sharedStats:[],sharedAll:null,parseMetadata:null};
let toastTimer,searchTimer,importController,historyController;
let history=null;
function refreshDropdowns(){window.PivotSelect.refresh();}
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function string(v){return v===null||v===undefined?'':Array.isArray(v)?v.map(string).join('\n'):typeof v==='object'?JSON.stringify(v):String(v);}
function clean(v){return P.normalize(v,false);}
function values(v){return (Array.isArray(v)?v.flat(Infinity):[v]).map(clean).filter(x=>x!=='');}
function present(v){return values(v).length>0;}
function scalar(v){return values(v)[0]||'';}
function valueLabel(field){if(field===FILE_FIELD)return 'File';if(field===HASH_FIELD)return 'Hash';if(field===ENTITY_FIELD)return 'Entity';const role=roles.find(([r])=>S.mapping[r]===field);return role?role[1]:field.replace(/^CustomFields\./,'');}
function showDialog(id){if(!$(id).open)$(id).showModal();refreshDropdowns();}
function closeDialog(id){window.PivotSelect.close();if($(id).open)$(id).close();}
function flash(text,error=false){$('toast').textContent=text;$('toast').classList.toggle('error',error);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true;},error?7000:3000);}
function errorIn(id,text){$(id).textContent=text;}
function setOptions(select,fields,selected,empty='None'){select.replaceChildren();const blank=node('option',empty);blank.value='';select.append(blank);for(const f of fields){const o=node('option',f);o.value=f;select.append(o);}select.value=fields.includes(selected)?selected:'';}
function loadPrefs(){let saved={};try{saved=JSON.parse(localStorage.getItem('casePivot.preferences.v2')||'{}')||{};}catch{}const p={...defaults,maps:{}};for(const k of ['displayZone','naiveZone'])if(['UTC','local'].includes(saved[k]))p[k]=saved[k];if(['YMD','MDY','DMY'].includes(saved.dateOrder))p.dateOrder=saved.dateOrder;for(const k of ['showOwner','showUrgency','showBothTimes','ignoreCase'])if(typeof saved[k]==='boolean')p[k]=saved[k];if(typeof saved.linkTemplate==='string')p.linkTemplate=saved.linkTemplate;if(['occurred','created'].includes(saved.timeBasis))p.timeBasis=saved.timeBasis;if(typeof saved.preset==='string')p.preset=saved.preset;if(saved.maps&&typeof saved.maps==='object'&&!Array.isArray(saved.maps))for(const [profile,m]of Object.entries(saved.maps)){if(!['json-custom','json-flat','csv-flat','tsv-flat'].includes(profile)||!m||typeof m!=='object')continue;p.maps[profile]=Object.fromEntries(roles.filter(([r])=>typeof m[r]==='string').map(([r])=>[r,m[r]]));}return p;}
function savePrefs(){try{localStorage.setItem('casePivot.preferences.v2',JSON.stringify(S.prefs));}catch{}}
function syncPrefsControls(){for(const k of ['displayZone','naiveZone','dateOrder','linkTemplate','timeBasis'])$(k).value=S.prefs[k];for(const k of ['showOwner','showUrgency','showBothTimes','ignoreCase'])$(k).checked=S.prefs[k];refreshDropdowns();}
function takePrefs(){for(const k of ['displayZone','naiveZone','dateOrder','linkTemplate','timeBasis'])S.prefs[k]=$(k).value;for(const k of ['showOwner','showUrgency','showBothTimes','ignoreCase'])S.prefs[k]=$(k).checked;S.prefs.preset=S.preset;savePrefs();}
async function copy(text){const token=S.loadToken;try{if(!navigator.clipboard)throw Error();await navigator.clipboard.writeText(text);if(token!==S.loadToken)return;flash('Copied');}catch{if(token!==S.loadToken)return;const t=node('textarea');t.value=text;t.style.position='fixed';t.style.left='-10000px';document.body.append(t);t.select();let ok=false;try{ok=document.execCommand('copy');}catch{}t.remove();if(ok)flash('Copied');else{$('copyText').value=text;showDialog('copyDialog');$('copyText').focus();$('copyText').select();}}}
function exportFile(name,content){const u=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));const a=node('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function timeOptions(){return{timeZone:$('naiveZone').value,dateOrder:$('dateOrder').value};}
function timeField(){return S.mapping[$('timeBasis').value]||'';}
function parseTime(v){return P.parseTime(v,timeOptions());}
function fmt(ms,full=false){if(ms===null||!Number.isFinite(ms))return '';const d=new Date(ms);if($('displayZone').value==='UTC')return d.toISOString().replace('T',' ').slice(full?0:5,19)+(full?' UTC':'');const pad=v=>String(v).padStart(2,'0');return(full?d.getFullYear()+'-':'')+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds())+(full?' local':'');}
function timeDisplay(v,full=false){return fmt(parseTime(v),full)||string(v)||'';}
function groupSpan(g){if(g.first===null)return '';return fmt(g.first)+(g.last!==g.first?' to '+fmt(g.last):'');}
function prettyRule(v){return String(v).replace(/^(?:Threat|Access|Endpoint|Network|Identity)\s*-\s*/i,'').replace(/\s*-\s*Rule$/i,'').replace(/_/g,' ');}
function displayGroupValue(field,v){return field===S.mapping.rule?prettyRule(v):String(v);}
function profileFor(parsed,fields){return parsed.format+'-'+(fields.some(f=>f.startsWith('CustomFields.'))?'custom':'flat');}
function chooseMapping(fields,rows,profile){const guess=P.suggestMapping(fields,rows),saved=S.prefs.maps[profile]||{};return Object.fromEntries(roles.map(([r])=>[r,typeof saved[r]==='string'&&(!saved[r]||fields.includes(saved[r]))?saved[r]:guess[r]||'']));}
function fieldsWithData(rows=S.rows,fields=S.fields){return fields.filter(f=>rows.some(r=>present(r[f])));}
function decodedValues(row,field){
 if(!field)return [];
 const parsed=P.parsedFieldFor?row[P.parsedFieldFor(field)]:null;
 return values(Array.isArray(parsed)&&parsed.every(v=>v===null||typeof v!=='object')?parsed:row[field]);
}
function commandKey(match){return match.kind+'\u0000'+match.value;}
function deriveRows(rows,mapping){return rows.map(raw=>{
 const r=Object.assign(Object.create(null),raw),identities=new Set(),kinds={system:'Host',host:'Host',user:'User'};
 const riskKind=scalar(r[mapping.entityType]);
 for(const v of decodedValues(r,mapping.entity))identities.add((kinds[riskKind.toLowerCase()]||riskKind||'Entity')+': '+v);
 for(const [role,kind] of [['host','Host'],['user','User']])for(const v of decodedValues(r,mapping[role]))identities.add(kind+': '+v);
 r[ENTITY_FIELD]=Array.from(identities);
 const evidence=window.PivotEvidence.extract(r,mapping,P);
 r[FILE_FIELD]=evidence.names;r[HASH_FIELD]=decodedValues(r,mapping.hash);
 Object.defineProperty(r,FILE_EVIDENCE,{value:evidence});
 const commands=window.PivotEvidence.commandMatches(r,mapping,P);
 r[COMMAND_FIELD]=[...new Set(commands.map(commandKey))];
 Object.defineProperty(r,COMMAND_EVIDENCE,{value:commands});
 return r;
});}
function setLoading(loading){S.loading=loading;$('loadTextBtn').disabled=loading;$('loadTextBtn').textContent=loading?'Loading':'Load';}
async function importInput(input,source='Pasted response',reservedToken=null){
 const token=reservedToken===null?++S.loadToken:reservedToken;
 if(token!==S.loadToken)return;
 importController?.abort();
 importController=new AbortController();
 const options={signal:importController.signal};
 window.PivotSelect.close();
 S.pending=null;errorIn('importError','');$('candidateWrap').hidden=true;setLoading(true);
 try{
  const decoded=await P.decodeInput(input,options);if(token!==S.loadToken)return;
  const parsed=await P.parseDecodedInput(decoded,options);if(token!==S.loadToken)return;
  const idx=P.selectCandidate(parsed);
  S.pending={parsed,decoded,source,token};
  if(idx<0){
   $('candidateSelect').replaceChildren();
   parsed.candidates.forEach((c,i)=>{const o=node('option',c.label);o.value=String(i);$('candidateSelect').append(o);});
   $('candidateWrap').hidden=false;errorIn('importError','Choose the case records.');return;
  }
  commitCandidate(idx);
 }catch(e){if(token===S.loadToken)errorIn('importError',e.message);}
 finally{if(token===S.loadToken){importController=null;setLoading(false);}}
}
function commitCandidate(index){
 const pending=S.pending;if(!pending||pending.token!==S.loadToken)return;
 try{
  const candidate=pending.parsed.candidates[index];
  if(!candidate)throw Error('Choose the case records.');
  const flat=P.flattenRows(candidate.rows),profile=profileFor(pending.parsed,flat.fields);
  const mapping=chooseMapping(flat.fields,flat.rows,profile);
  if(!mapping.id&&flat.rows.length){S.pending={...pending,flat,profile,mapping,candidate,index};openSettings('mapping');errorIn('mappingError','Choose Case ID, then Apply fields.');return;}
  commitRows(pending,candidate,flat,profile,mapping);
 }catch(e){errorIn('importError',e.message);}
}
function commitRows(pending,candidate,flat,profile,mapping){
 if(pending.token!==S.loadToken)return;
 const rows=flat.rows,fields=flat.fields;
 const built=rows.length?P.buildCases(deriveRows(rows,mapping),mapping):{cases:[],missingId:0,duplicateIds:0,conflictingDuplicates:0};
 if(rows.length&&!built.cases.length)throw Error('No usable case IDs. Check Settings > Fields.');
 $('search').value='';$('ownerFilter').value='';$('statusFilter').value='';S.selection='';
 Object.assign(S,{parseMetadata:flat.metadata||null,rows,fields,mapping,profile,cases:built.cases,build:built,total:Number.isFinite(candidate.total)?candidate.total:null,encoding:pending.decoded.encoding,imported:new Date(),source:pending.source,pending:null,record:null});
 savePrefs();$('pasteInput').value='';$('fileInput').value='';$('candidateWrap').hidden=true;$('candidateSelect').replaceChildren();errorIn('importError','');
 $('recordDetails').replaceChildren();$('rawFields').replaceChildren();$('recordFileSourceRows').replaceChildren();$('recordFileSources').hidden=true;$('recordFileSources').open=false;$('rawFieldSearch').value='';$('copyText').value='';
 for(const id of ['sharedFieldsDialog','settingsDialog','recordDialog','copyDialog'])closeDialog(id);
 renderPriorCases();
 rebuildIndex();renderOwnerStatus();buildPresetControls();render();
}
function rebuildIndex(){S.search=new Map(S.cases.map(c=>[c.id,Object.entries(c.fields).filter(([k])=>!['rawJSON','rawData',COMMAND_FIELD].includes(k)).map(([,v])=>string(v)).join('\n').toLowerCase()]));rebuildFieldStats();}
function renderOwnerStatus(){for(const [id,role,label] of [['ownerFilter','owner','All owners'],['statusFilter','status','All statuses']]){const s=$(id),before=s.value,f=S.mapping[role];s.replaceChildren();const first=node('option',label);first.value='';s.append(first);s.disabled=!f;if(f){for(const v of [...new Set(S.cases.map(c=>string(c.fields[f]).trim()))].sort()){const o=node('option',v||'(blank)');o.value=JSON.stringify(v);s.append(o);}}if([...s.options].some(o=>o.value===before))s.value=before;}}
const presetDefs=[['trigger','Trigger',['title']],['rule','Risk rule',['rule']],['entity','Entity',[]],['files','Files',[]],['commands','Commands',[]],['host','Host',['host']],['user','User',['user']],['hostUser','Host + user',['host','user']],['hash','Hash',['hash']],['destIP','Destination IP',['destIP']],['custom','Custom',[]]];
const visiblePresets=['trigger','rule','entity','files','commands'];
function presetFields(key=S.preset){if(key==='files')return[FILE_FIELD];if(key==='commands')return[COMMAND_FIELD];if(key==='hash')return[HASH_FIELD];if(key==='entity')return[ENTITY_FIELD];if(key==='custom')return S.custom;const def=presetDefs.find(p=>p[0]===key);return def?def[2].map(r=>S.mapping[r]).filter(Boolean):[];}
function usablePreset(key){const fields=presetFields(key);return fields.length>0&&fields.every(f=>S.cases.some(c=>present(c.fields[f])));}
function buildPresetControls(){
 $('presetButtons').replaceChildren();$('otherPivot').replaceChildren();const base=node('option','More pivots');base.value='';$('otherPivot').append(base);
 for(const [key,label] of presetDefs){if(visiblePresets.includes(key)){if(!usablePreset(key))continue;const b=node('button',label);b.dataset.preset=key;b.addEventListener('click',()=>changePreset(key));$('presetButtons').append(b);}else if(key==='custom'||usablePreset(key)){const o=node('option',label);o.value=key;$('otherPivot').append(o);}}
 if(!usablePreset(S.preset))S.preset=['entity','rule','trigger','files'].find(usablePreset)||'custom';highlightPreset();
}
function highlightPreset(){for(const b of $('presetButtons').children)b.classList.toggle('active',b.dataset.preset===S.preset);$('otherPivot').value=visiblePresets.includes(S.preset)?'':S.preset;refreshDropdowns();}
function changePreset(key){if(key==='custom'&&!S.custom.length){openSettings('custom');return;}S.preset=key;S.selection='';takePrefs();highlightPreset();render();}
function filteredCases(){const query=$('search').value.trim().toLowerCase();return S.cases.filter(c=>{if(query&&!S.search.get(c.id).includes(query))return false;for(const [id,role]of [['ownerFilter','owner'],['statusFilter','status']]){const v=$(id).value;if(v&&string(c.fields[S.mapping[role]]).trim()!==JSON.parse(v))return false;}return true;});}
function quality(){const q=[];if(S.total!==null&&S.total!==S.cases.length)q.push(S.cases.length+' case IDs loaded; the latest response reports '+S.total+' results.');if(S.total===null)q.push('The input does not provide a total result count.');if(S.build?.missingId)q.push(S.build.missingId+' imported rows lack a usable case ID.');if(S.build?.duplicateIds)q.push(S.build.duplicateIds+' duplicate ID rows collapsed. Last imported row wins.');if(S.build?.conflictingDuplicates)q.push(S.build.conflictingDuplicates+' repeated IDs had changed fields. Last row kept.');if(S.result?.invalidTimes)q.push(S.result.invalidTimes+' cases have missing or unsupported '+$('timeBasis').value+' timestamps.'+(Number($('windowMinutes').value)?' They are excluded from timed groups.':''));if(S.result?.truncated)q.push(S.result.truncated+' cases exceeded the multi-value combination limit.');if(S.groupError)q.push(S.groupError);return q;}
function render(){
 const loaded=!!S.imported;for(const id of ['workspace','controls','bottom','coverageBtn'])$(id).hidden=!loaded;if(!loaded)return;
 S.filtered=filteredCases();const fields=presetFields();S.groupError='';
 try{if(!fields.length){S.result={groups:[],unmatched:S.filtered,invalidTimes:0,truncated:0};}else S.result=P.groupCases(S.filtered,fields,{ignoreCase:$('ignoreCase').checked,timeField:timeField(),windowMinutes:Number($('windowMinutes').value),...timeOptions()});}catch(e){S.groupError=e.message;S.result={groups:[],unmatched:S.filtered,invalidTimes:0,truncated:0};}
 S.groups=S.result.groups.filter(g=>g.count>1);if(S.preset==='files'){const sets=new Map();for(const g of S.groups){const key=JSON.stringify([...g.caseIds].sort());if(!sets.has(key))sets.set(key,{...g,key:'files:'+key,sharedFileNames:[g.values[0]]});else sets.get(key).sharedFileNames.push(g.values[0]);}S.groups=Array.from(sets.values());for(const g of S.groups){g.sharedFileNames.sort((a,b)=>Number(/\.exe$/i.test(b))-Number(/\.exe$/i.test(a))||b.length-a.length||a.localeCompare(b));g.values=[g.sharedFileNames[0]];}}
 $('coverageBtn').textContent=S.cases.length+' loaded'+(S.total!==null?' | '+S.total+' reported':'');$('coverageBtn').classList.toggle('partial',S.total!==null&&S.total!==S.cases.length);$('coverageBtn').title=S.cases.length+' unique cases loaded from '+S.rows.length+' imported rows.'+(S.total!==null?' The copied response reports '+S.total+' total results.':' No total was supplied.');
 const memberships=new Map();
 for(const g of S.groups)for(const id of g.caseIds)memberships.set(id,(memberships.get(id)||0)+1);
 S.other=S.filtered.filter(c=>!memberships.has(c.id));
 const overlaps=[...memberships.values()].filter(n=>n>1).length;
 const accounting=$('groupAccounting');accounting.replaceChildren();
 accounting.append(node('span',memberships.size+' grouped | '+S.other.length+' other = '+S.filtered.length+' cases'));
 if(overlaps)accounting.append(node('span',overlaps+' in multiple groups'));
 S.issues=quality();$('allBtn').textContent='All '+S.filtered.length+' cases';
 $('snapshotStatus').textContent='Loaded '+S.imported.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false})+' | '+($('displayZone').value==='UTC'?'UTC':'Local')+' display';
 const filtered=S.filtered.length!==S.cases.length;$('filterStatus').textContent=filtered?S.filtered.length+' / '+S.cases.length+' after filters':'';
 $('groupsHeading').textContent=(presetDefs.find(p=>p[0]===S.preset)?.[1]||'Custom')+' | '+S.groups.length+' groups';
 renderGroupList();if(S.selection==='all')selectGroup('all');else if(S.selection==='other'&&S.other.length)selectGroup('other');else if(S.groups.some(g=>g.key===S.selection))selectGroup(S.selection);else selectGroup(S.groups[0]?.key||'all');highlightPreset();
}
function groupCount(count){const out=node('div',undefined,'group-count');out.append(node('b',String(count)),node('small',count===1?'case':'cases'));return out;}
function matchesCommandGroup(match,group){return P.normalize(commandKey(match),$('ignoreCase').checked)===group.values[0];}
function commandGroupMatch(group){return group.cases[0]?.fields[COMMAND_EVIDENCE]?.find(match=>matchesCommandGroup(match,group));}
function commandGroupName(match){
 if(!match)return 'Command match';
 if(match.kind==='anchors')return match.value;
 const preview=match.value.replace(/\s+/g,' ');
 return preview.length>120?preview.slice(0,117)+'...':preview;
}
function renderGroupList(){
 const out=$('groupList');out.replaceChildren();const fields=presetFields();
 for(const g of S.groups.slice(0,500)){
  const b=node('button',undefined,'group-btn');b.dataset.key=g.key;b.append(groupCount(g.count));const text=node('div');
  const names=S.preset==='commands'?[commandGroupName(commandGroupMatch(g))]:g.sharedFileNames||fields.map((f,i)=>displayGroupValue(f,g.values[i]));
  for(const name of names){const label=node('div',name,'group-name');label.title=name;text.append(label);}
  const span=groupSpan(g);if(span)text.append(node('div',span,'group-sub'));
  b.append(text);b.addEventListener('click',()=>selectGroup(g.key));out.append(b);
 }
 if(S.groupError)out.append(node('div','Grouping unavailable. See Settings > Import details.','empty-mini'));
 else if(!S.groups.length&&!S.other.length)out.append(node('div','No cases in this view.','empty-mini'));
 if(S.groups.length>500)out.append(node('div','500 groups shown. Narrow the search.','empty-mini'));
 if(S.other.length){
  const b=node('button',undefined,'group-btn group-other');b.dataset.key='other';b.append(groupCount(S.other.length));
  const text=node('div');text.append(node('div','Other cases','group-name'),node('div','Not in a shared group','group-sub'));
  b.append(text);b.addEventListener('click',()=>selectGroup('other'));out.append(b);
 }
}
function detection(c){const rule=values(c.fields[S.mapping.rule]);return rule.length?{kind:'Risk rule',text:rule.join(' | ')}:{kind:'Trigger',text:scalar(c.fields[S.mapping.title])};}
function selectedCases(){return S.selected?.cases||[];}
function selectGroup(key){
 S.selection=key;
 let group=S.groups.find(g=>g.key===key);
 if(!group){
  const cases=key==='other'?S.other:S.filtered;
  group={key,values:[],caseIds:cases.map(c=>c.id),cases,count:cases.length,first:null,last:null,unknownTimes:0,pseudo:true};
 }
 S.selected=group;
 $('allBtn').classList.toggle('active',group.pseudo&&key!=='other');
 for(const b of $('groupList').querySelectorAll('button[data-key]'))b.classList.toggle('active',b.dataset.key===key);
 const fields=presetFields(), command=S.preset==='commands'&&!group.pseudo?commandGroupMatch(group):null;
 const title=$('selectionTitle');
 if(group.pseudo){title.textContent=key==='other'?'Other cases':'All cases';title.title='';}
 else if(S.preset==='commands'){title.textContent=commandGroupName(command);title.title=title.textContent;}
 else{
  title.textContent=group.sharedFileNames?group.sharedFileNames.join(', '):fields.map((f,i)=>displayGroupValue(f,group.values[i])).join(' + ');
  title.title=(group.sharedFileNames||group.values).join(' | ');
 }
 const entityCount=new Set(group.cases.flatMap(c=>values(c.fields[ENTITY_FIELD]))).size;
 const meta=$('selectionMeta');
 meta.textContent=group.count+' cases'+(group.sharedFileNames?.length>1?' | '+group.sharedFileNames.length+' shared file names':'')+(entityCount?' | '+entityCount+' entity values':'')+(groupSpan(group)?' | '+$('timeBasis').value+' '+groupSpan(group):'');
 if(command)meta.textContent+=command.kind==='anchors'?' | Shared command pattern':' | Command text match';
 const sharedDetections=[...new Set(group.cases.map(c=>JSON.stringify(detection(c))))];
 if(sharedDetections.length===1&&!['rule','trigger'].includes(S.preset)){
  const common=JSON.parse(sharedDetections[0]);
  if(common.text)meta.textContent+=' | '+common.kind+': '+(common.kind==='Risk rule'?prettyRule(common.text):common.text);
 }
 $('copyIdsBtn').disabled=!group.count;$('groupAction').disabled=!group.count;
 $('caseRows').replaceChildren(renderCaseTable(group.cases,fields,group.pseudo));
 updateSharedSummary();
}
function caseURL(id){const template=$('linkTemplate').value.trim();if(!template.includes('{id}'))return null;try{const u=new URL(template.replaceAll('{id}',encodeURIComponent(id)));return['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function caseEntity(c){const risk=scalar(c.fields[S.mapping.entity]);return risk?{name:risk,kind:scalar(c.fields[S.mapping.entityType])}:{name:values(c.fields[ENTITY_FIELD]).join(' | '),kind:''};}
function renderCaseTable(cases,groupFields,pseudo){if(!cases.length)return node('div','No cases in this view.','empty-mini');const wrap=node('div'),table=node('table',undefined,'case-table'),head=node('thead'),header=node('tr'),body=node('tbody');const has=role=>S.mapping[role]&&cases.some(c=>present(c.fields[S.mapping[role]]));const columns=[{key:'id',label:'Case',cls:'case-id'}];
 if(S.preset==='commands'){
  if(has('host'))columns.push({key:'host',label:'Host',cls:'entity-cell'});
  if(has('user'))columns.push({key:'user',label:'Account',cls:'owner-cell'});
 }
 if(columns.length===1&&cases.some(c=>caseEntity(c).name))columns.push({key:'entityDisplay',label:'Entity',cls:'entity-cell'});
 const detections=new Set(cases.map(c=>{const d=detection(c);return d.kind+':'+d.text;}));if(detections.size>1||(pseudo&&cases.some(c=>detection(c).text)))columns.push({key:'detection',label:'Rule / trigger',cls:'rule-cell'});
 const timeKeys=$('showBothTimes').checked?['occurred','created']:[$('timeBasis').value];for(const key of timeKeys)if(S.mapping[key])columns.push({key,label:(key==='created'?'Created':'Occurred')+' ('+($('displayZone').value==='UTC'?'UTC':'local')+')',cls:'time-cell'});
 if($('showOwner').checked&&has('owner'))columns.push({key:'owner',label:'Owner',cls:'owner-cell'});if($('showUrgency').checked&&has('urgency'))columns.push({key:'urgency',label:'Urgency',cls:'urgency-cell'});
 for(const col of columns)header.append(node('th',col.label));head.append(header);table.append(head,body);wrap.append(table);const tf=timeField();const ordered=[...cases].sort((a,b)=>(parseTime(b.fields[tf])??-Infinity)-(parseTime(a.fields[tf])??-Infinity)||a.id.localeCompare(b.id));let shown=0;
 function add(){for(const c of ordered.slice(shown,shown+150)){const tr=node('tr');tr.title='Open case details';for(const col of columns){const td=node('td',undefined,col.cls);const v=c.fields[S.mapping[col.key]];if(col.key==='id'){const u=caseURL(c.id);if(u){const a=node('a',c.id);a.href=u;a.target='_blank';a.rel='noopener noreferrer';a.addEventListener('click',e=>e.stopPropagation());td.append(a);}else td.textContent=c.id;}else if(col.key==='entityDisplay'){const e=caseEntity(c);td.append(node('span',e.name));if(e.kind)td.append(node('span',e.kind,'entity-kind'));}else if(['host','user'].includes(col.key)){td.textContent=decodedValues(c.fields,S.mapping[col.key]).join(' | ');}else if(['occurred','created'].includes(col.key)){td.textContent=timeDisplay(v);td.title=string(v);}else if(col.key==='detection'){const d=detection(c);td.append(node('span',d.kind==='Risk rule'?prettyRule(d.text):d.text));td.append(node('span',d.kind,'entity-kind'));td.title=d.text;}else if(col.key==='urgency'){const s=string(v);td.append(node('span',s,'urgency'+(/^(1-|2-)|critical|high/i.test(s)?' high':'')));}else td.textContent=string(v);tr.append(td);}tr.addEventListener('click',()=>openRecord(c));body.append(tr);}shown=Math.min(shown+150,ordered.length);}
 add();if(cases.length>150){const b=node('button','Show next 150','small');b.style.margin='12px';b.addEventListener('click',()=>{add();if(shown===ordered.length)b.remove();});wrap.append(b);}return wrap;
}
function groupSummary(){
 const g=S.selected;if(!g)return '';
 const lines=[];
 if(g.pseudo)lines.push($('selectionTitle').textContent);
 else if(g.sharedFileNames)lines.push('Shared file names: '+g.sharedFileNames.join(', '));
 else if(S.preset==='commands'){
  const match=commandGroupMatch(g);
  lines.push(match?.kind==='anchors'?'Shared command pattern: '+match.value:'Command text match');
 }
 else presetFields().forEach((f,i)=>lines.push(valueLabel(f)+': '+g.values[i]));
 lines.push('Cases ('+g.count+'): '+g.caseIds.join(', '));
 if(groupSpan(g))lines.push(($('timeBasis').value==='created'?'Created':'Occurred')+': '+groupSpan(g)+' ('+($('displayZone').value==='UTC'?'UTC':'local')+')');
 lines.push('Loaded: '+S.imported.toISOString());return lines.join('\n');
}
function exportSelected(){const selected=selectedCases(),m=S.mapping;const keys=['id','title','rule','entity','entityType','created','occurred','owner','urgency','filename','filepath'];const rows=[keys.map(k=>roles.find(([r])=>r===k)[1])];for(const c of selected)rows.push(keys.map(k=>k==='id'?c.id:string(c.fields[m[k]])));exportFile('case_pivot_selection.csv',P.escapeCSV(rows));}
function addRecordPair(label,value,title=''){
 if(!present(value))return;
 const pair=node('div',undefined,'pair'),dd=node('dd',string(value));
 if(title)dd.title=title;pair.append(node('dt',label),dd);$('recordDetails').append(pair);return dd;
}
function renderRawFields(){
 const out=$('rawFields');out.replaceChildren();if(!S.record)return;
 const terms=$('rawFieldSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
 for(const [f,v]of Object.entries(S.record.fields)){
  if([FILE_FIELD,ENTITY_FIELD,HASH_FIELD,COMMAND_FIELD].includes(f)||!present(v))continue;
  const text=string(v);if(!terms.every(term=>(f+' '+text).toLowerCase().includes(term)))continue;
  const tr=node('tr');tr.append(node('td',f),node('td',text));out.append(tr);
 }
}
function renderFileSources(c){
 const evidence=c.fields[FILE_EVIDENCE],out=$('recordFileSourceRows');out.replaceChildren();
 const has=evidence&&(evidence.references.length||evidence.excluded.length);
 $('recordFileSources').hidden=!has;$('recordFileSources').open=false;if(!has)return;
 for(const item of evidence.reported){
  const block=node('div',undefined,'file-source');block.append(node('strong',item.value),node('div',item.source+' | Reported name','shared-source'));out.append(block);
 }
 for(const item of evidence.references){
  const block=node('div',undefined,'file-source');block.append(node('strong',item.value),node('div',item.source+' | '+item.section+' | Command reference','shared-source'));
  const snippet=node('pre',item.excerpt,'source-excerpt');block.append(snippet);out.append(block);
 }
 for(const item of evidence.excluded){
  const block=node('div',undefined,'file-source');block.append(node('strong',item.value),node('div',item.source+' | '+item.reason,'shared-source'));out.append(block);
 }
}
function renderCommandSources(commands){
 const pair=node('div',undefined,'pair'),body=node('dd'),details=node('details');
 pair.append(node('dt','Command sources'),body);
 body.append(details);
 details.append(node('summary','Command evidence'));
 for(const command of commands){
  const block=node('div',undefined,'file-source');
  const label=command.kind==='anchors'?command.value:'Command text';
  const source=command.source+' | '+command.section;
  block.append(node('strong',label),node('div',source,'shared-source'),node('pre',command.text,'source-excerpt'));
  details.append(block);
 }
 $('recordDetails').append(pair);
}
const historyEvidenceLabels={hash:'File hash',command:'Exact command',pattern:'Command pattern',file:'Filename',host:'Host',user:'Account',ip:'Destination IP',rule:'Contributing risk rule',title:'Case title'};
function historyCase(c,mapping,basis){
 const signals=[];
 const add=(kind,value,source)=>signals.push({kind,value,source});
 for(const [role,kind]of [['host','host'],['user','user'],['destIP','ip'],['rule','rule'],['title','title'],['hash','hash']]){
  const field=mapping[role];
  const found=decodedValues(c.fields,field);
  for(const value of role==='rule'?P.splitEvidenceList(found):found)add(kind,value,field);
 }
 const entityType=scalar(c.fields[mapping.entityType]).toLowerCase();
 const entityKind={host:'host',system:'host',user:'user'}[entityType];
 if(entityKind)for(const value of decodedValues(c.fields,mapping.entity))add(entityKind,value,mapping.entity);
 const files=c.fields[FILE_EVIDENCE];
 for(const item of files.reported)add('file',item.value,item.source);
 for(const item of files.references)add('file',item.value,item.source+' (command reference)');
 for(const item of c.fields[COMMAND_EVIDENCE]){
  const source=item.source+' | '+item.section;
  add('command',item.text,source);
  if(item.kind==='anchors')add('pattern',item.value,source);
 }
 return {id:c.id,time:parseTime(c.fields[mapping[basis]]),title:scalar(c.fields[mapping.title]),status:scalar(c.fields[mapping.status]),signals};
}
function renderPriorCases(){
 const panel=$('priorCases'),rows=$('priorRows'),status=$('priorStatus');
 rows.replaceChildren();status.textContent='';panel.hidden=!S.record;
 if(!S.record)return;
 const basis=$('timeBasis').value,snapshot=history||S;
 const current=historyCase(S.record,S.mapping,basis);
 const candidates=snapshot.cases.map(c=>historyCase(c,snapshot.mapping,basis));
 const result=window.PivotHistory.compare(current,candidates,{ignoreCase:$('ignoreCase').checked});
 const label=basis==='created'?'Created':'Occurred';
 const count=result.matches.length;
 status.textContent=count+(count===1?' match':' matches')+' | '+result.compared+' earlier cases checked by '+label+' in '+(history?'loaded history':'the current snapshot');
 if(snapshot.total>snapshot.cases.length)status.textContent+=' | '+snapshot.cases.length+' loaded of '+snapshot.total+' reported';
 if(result.unknownTime)status.textContent+=' | '+result.unknownTime+' dates unavailable';
 if(result.later)status.textContent+=' | '+result.later+' at or after this case';
 if(!result.matches.length){
  rows.append(node('p',current.time===null?'This case has no usable '+label+' timestamp.':result.compared?'No earlier cases share the available evidence.':'No earlier cases are available in this input.','muted'));
  return;
 }
 let shown=0;
 const more=node('button','Show next 10','small');
 function appendMatches(){
  more.remove();
  for(const match of result.matches.slice(shown,shown+10)){
   const prior=match.case,card=node('article',undefined,'prior-match'),heading=node('h4'),url=caseURL(prior.id);
   if(url){const link=node('a','Case '+prior.id,'nowrap');link.href=url;link.target='_blank';link.rel='noopener noreferrer';heading.append(link);}
   else heading.append(node('span','Case '+prior.id,'nowrap'));
   heading.append(node('span',fmt(prior.time,true),'nowrap muted'));
   card.append(heading);
   if(prior.status||prior.title)card.append(node('div',[prior.status,prior.title].filter(Boolean).join(' | '),'shared-source'));
   for(const ev of match.evidence){
    const details=node('details'),value=string(ev.value),preview=value.length>150?value.slice(0,147)+'...':value;
    const reference=ev.kind==='file'&&[ev.source,ev.priorSource].some(source=>source.endsWith(' (command reference)'));
    const evidenceLabel=reference?'Filename (includes a command reference)':historyEvidenceLabels[ev.kind];
    details.append(node('summary',evidenceLabel+': '+preview),node('div','This case: '+ev.source+' | Prior case: '+ev.priorSource,'shared-source'));
    if(value!==preview)details.append(node('pre',value,'source-excerpt'));
    card.append(details);
   }
   rows.append(card);
  }
  shown+=10;
  if(shown<result.matches.length)rows.append(more);
 }
 more.addEventListener('click',appendMatches);appendMatches();
}
function showHistoryStatus(){
 const status=$('historyStatus');
 status.hidden=!history&&!historyController;
 status.textContent=historyController?'Loading history':history?history.cases.length+' history cases loaded'+(history.total!==null?' | '+history.total+' reported':''):'';
}
async function loadHistory(file){
 historyController?.abort();
 const controller=new AbortController();
 historyController=controller;
 const options={signal:controller.signal};
 errorIn('historyError','');showHistoryStatus();
 try{
  if(file.size>50*1024*1024)throw Error('Use a history file smaller than 50 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(controller.signal.aborted)return;
  const decoded=await P.decodeInput(bytes,options);
  const parsed=await P.parseDecodedInput(decoded,options);
  if(controller.signal.aborted)return;
  const candidate=parsed.candidates[P.selectCandidate(parsed)];
  if(!candidate)throw Error('Open a CSV or a response containing one case list.');
  const flat=P.flattenRows(candidate.rows),mapping=P.suggestMapping(flat.fields,flat.rows);
  const built=mapping.id?P.buildCases(deriveRows(flat.rows,mapping),mapping):{cases:[]};
  if(flat.rows.length&&!built.cases.length)throw Error('The history file needs a usable Case ID field.');
  history={cases:built.cases,mapping,total:candidate.total};
  if($('recordDialog').open)renderPriorCases();
 }catch(error){if(!controller.signal.aborted)errorIn('historyError',error.message);}
 finally{
  if(historyController===controller){historyController=null;$('historyInput').value='';showHistoryStatus();}
 }
}
function openRecord(c){
 S.record=c;$('recordTitle').textContent='Case '+c.id;
 const u=caseURL(c.id);$('recordOpenLink').hidden=!u;if(u)$('recordOpenLink').href=u;
 $('recordDetails').replaceChildren();
 const list=[['title','Case trigger'],['rule','Contributing risk rule'],['entity','Risk object'],['entityType','Entity type'],['host','Host'],['user','User'],['created','Created'],['occurred','Occurred'],['owner','Owner'],['urgency','Urgency']];
 for(const [role,label]of list){
  const field=S.mapping[role],v=c.fields[field];if(!field||!present(v))continue;
  const isTime=['created','occurred'].includes(role),dd=addRecordPair(label,isTime?timeDisplay(v,true):v,isTime?string(v):'');
  if(isTime&&dd)dd.classList.add('nowrap');
 }
 const evidence=c.fields[FILE_EVIDENCE];
 if(evidence){
  addRecordPair('File names',evidence.reported.map(item=>item.value));
  addRecordPair('Referenced files',[...new Set(evidence.references.map(item=>item.value))]);
 }
 addRecordPair('File paths (reported)',c.fields[S.mapping.filepath]);
 addRecordPair('Hash',c.fields[HASH_FIELD]);
 const commands=c.fields[COMMAND_EVIDENCE];
 if(S.preset==='commands'&&commands.length){
  const selected=S.selected;
  renderCommandSources(!selected||selected.pseudo?commands:commands.filter(match=>matchesCommandGroup(match,selected)));
 }
 else addRecordPair('Command line',c.fields[S.mapping.commandline]);
 renderFileSources(c);renderPriorCases();$('rawDetails').open=false;$('rawFieldSearch').value='';$('rawFields').replaceChildren();showDialog('recordDialog');
}
function settingsTab(name){window.PivotSelect.close();for(const k of ['display','mapping','custom','capture'])$('tab-'+k).hidden=k!==name;for(const b of $('settingsDialog').querySelectorAll('[data-tab]'))b.classList.toggle('active',b.dataset.tab===name);if(name==='mapping')mappingUI();if(name==='custom')customUI();if(name==='capture')importDetailsUI();refreshDropdowns();}
function openSettings(tab='display'){settingsTab(tab);showDialog('settingsDialog');}
function mappingUI(){const pending=S.pending?.flat?S.pending:null;const rows=pending?pending.flat.rows:S.rows,fields=pending?pending.flat.fields:S.fields,mapping=pending?pending.mapping:S.mapping;const visible=fieldsWithData(rows,fields);$('mappingFields').replaceChildren();errorIn('mappingError','');if(!fields.length){$('mappingFields').append(node('p','Load cases to map fields.','muted'));return;}for(const [role,title]of roles){const wrap=node('label',title),select=node('select');select.id='map_'+role;const candidates=visible.includes(mapping[role])?visible:[...visible,...(mapping[role]?[mapping[role]]:[])];setOptions(select,candidates,mapping[role],'Not mapped');decorateFieldOptions(select,pending?null:S.fieldStats);const coverage=node('span',undefined,'field-coverage');const update=()=>{const f=select.value;const stat=!pending&&S.fieldStats?.get(f);coverage.textContent=f?(stat?stat.populated+'/'+stat.total+' cases populated':rows.filter(r=>present(r[f])).length+'/'+rows.length+' rows populated'):'';};select.addEventListener('change',update);update();wrap.append(select,coverage);$('mappingFields').append(wrap);}}
function applyMapping(){
 try{
  const mapping=Object.fromEntries(roles.map(([r])=>[r,$('map_'+r)?.value||'']));
  if(!mapping.id)throw Error('Select the case ID field.');
  if(S.pending?.flat){
   const p=S.pending;if(p.token!==S.loadToken)return;
   const diff=Object.fromEntries(roles.filter(([r])=>mapping[r]!==p.mapping[r]).map(([r])=>[r,mapping[r]]));
   S.prefs.maps[p.profile]={...(S.prefs.maps[p.profile]||{}),...diff};
   commitRows(p,p.candidate,p.flat,p.profile,mapping);return;
  }
  const built=P.buildCases(deriveRows(S.rows,mapping),mapping);
  if(!built.cases.length&&S.rows.length)throw Error('No usable IDs in that field.');
  const diff=Object.fromEntries(roles.filter(([r])=>mapping[r]!==S.mapping[r]).map(([r])=>[r,mapping[r]]));
  S.mapping=mapping;S.cases=built.cases;S.build=built;
  S.prefs.maps[S.profile]={...(S.prefs.maps[S.profile]||{}),...diff};savePrefs();
  rebuildIndex();renderOwnerStatus();buildPresetControls();S.selection='';render();closeDialog('settingsDialog');
 }catch(e){errorIn('mappingError',e.message);}
}
function customUI(){const fields=prioritizeFields([...fieldsWithData(),ENTITY_FIELD,FILE_FIELD,HASH_FIELD].filter(f=>S.cases.some(c=>present(c.fields[f]))));for(let i=1;i<=3;i++)setOptions($('custom'+i),fields,S.custom[i-1],i===1?'Choose a field':'None');for(let i=1;i<=3;i++)decorateFieldOptions($('custom'+i));updateCustomHints();}
function importDetailsUI(){
 const out=$('importDetails'),q=$('qualityDetails');out.replaceChildren();q.replaceChildren();
 if(!S.imported){out.append(node('p','No cases loaded.'));return;}
 const entries=[['Loaded cases',String(S.cases.length)],['Imported rows',String(S.rows.length)],['Response total',S.total===null?'Not supplied':String(S.total)],['Imported',S.imported.toISOString()],['Input',S.encoding],['Fields',String(S.fields.length)]];
 if(S.parseMetadata){entries.push(['Embedded JSON values',String(S.parseMetadata.decodedValues||0)],['Label names',String(S.parseMetadata.labelNames||0)]);}
 for(const [k,v]of entries){const row=node('div',undefined,'pair');row.append(node('dt',k),node('dd',v));out.append(row);}
 for(const issue of S.issues)q.append(node('p',issue));
}
function clearCases(){
 window.PivotSelect.close();
 ++S.loadToken;clearTimeout(searchTimer);clearTimeout(toastTimer);
 importController?.abort();importController=null;
 historyController?.abort();historyController=null;history=null;
 $('historyInput').value='';errorIn('historyError','');showHistoryStatus();
 Object.assign(S,{parseMetadata:null,fieldStats:new Map(),sharedStats:[],sharedAll:null,rows:[],fields:[],mapping:{},cases:[],filtered:[],profile:'',encoding:'',source:'',total:null,imported:null,build:null,result:null,groups:[],other:[],selection:'',selected:null,search:new Map(),issues:[],groupError:'',pending:null,record:null,custom:[],preset:S.prefs.preset});
 renderPriorCases();
 // Hide results first, then discard every data-bearing view and pending import.
 for(const id of ['workspace','controls','bottom','coverageBtn','candidateWrap','toast'])$(id).hidden=true;
 for(const id of ['recordFileSourceRows','sharedFieldRows','customHint1','customHint2','customHint3','groupList','groupAccounting','caseRows','recordDetails','rawFields','mappingFields','importDetails','qualityDetails','candidateSelect','presetButtons','otherPivot','custom1','custom2','custom3'])$(id).replaceChildren();
 for(const id of ['pasteInput','search','copyText','fileInput','sharedFieldSearch','rawFieldSearch'])$(id).value='';
 for(const id of ['sharedFieldStatus','coverageBtn','selectionTitle','selectionMeta','snapshotStatus','filterStatus','importError','mappingError','toast'])$(id).textContent='';
 $('coverageBtn').title='';$('coverageBtn').classList.remove('partial');$('selectionTitle').title='';
 $('allBtn').textContent='All cases';$('allBtn').classList.remove('active');$('groupsHeading').textContent='Groups';
 $('recordTitle').textContent='Case';$('recordOpenLink').removeAttribute('href');$('recordOpenLink').hidden=true;$('rawDetails').open=false;$('recordFileSources').open=false;$('recordFileSources').hidden=true;
 $('windowMinutes').value='0';$('groupAction').value='';$('copyIdsBtn').disabled=true;$('groupAction').disabled=true;
 renderOwnerStatus();setLoading(false);$('sharedFieldsBtn').textContent='Shared fields';$('sharedFieldsBtn').disabled=true;$('sharedEvidenceOnly').checked=false;
 for(const id of ['sharedFieldsDialog','recordDialog','settingsDialog','copyDialog','helpDialog'])closeDialog(id);
 refreshDropdowns();$('pasteInput').focus();
}
function initCaptureBookmark(){let src='';try{src=JSON.parse($('captureSource').textContent);}catch{}const url='javascript:'+encodeURIComponent(src);$('captureBookmark').href=url;$('captureBookmark').addEventListener('click',e=>{e.preventDefault();flash('Drag this link to bookmarks, then use it in XSOAR.');});$('copyBookmarkBtn').addEventListener('click',()=>copy(url));}
function discoveryFields(){return [...new Set([...S.fields,ENTITY_FIELD,FILE_FIELD,HASH_FIELD])].filter(f=>!['rawJSON','rawData'].includes(f));}
function summarizeFields(cases,fields){return window.PivotFieldStats.summarize(cases,fields,{ignoreCase:$('ignoreCase').checked,normalize:P.normalize});}
function rebuildFieldStats(){S.fieldStats=new Map(summarizeFields(S.cases,discoveryFields()).map(stat=>[stat.field,stat]));}
function fieldName(field){if(field===FILE_FIELD)return 'File names';if(field===HASH_FIELD)return 'File hashes';if(field===ENTITY_FIELD)return 'Entity';const role=roles.find(([r])=>S.mapping[r]===field);return role?role[1]:field.replace(/^CustomFields\./,'');}
function previewValues(stat){return stat.values.slice(0,2).map(v=>(v.value.replace(/\s+/g,' ').length>150?v.value.replace(/\s+/g,' ').slice(0,147)+'...':v.value.replace(/\s+/g,' '))).join(' | ');}
function decorateFieldOptions(select,stats=S.fieldStats){for(const option of select.options){const stat=stats?.get(option.value);if(!stat){delete option.dataset.coverage;delete option.dataset.preview;continue;}option.dataset.coverage=stat.populated+'/'+stat.total+' cases';option.dataset.preview=previewValues(stat);}}
function evidenceFields(){return [...new Set([FILE_FIELD,HASH_FIELD,...['host','user','entity','destIP','rule','title','filepath','commandline'].map(r=>S.mapping[r]).filter(Boolean)])].filter(field=>!['rawJSON','rawData'].includes(field));}
function prioritizeFields(fields){const priority=evidenceFields(),rank=f=>{const i=priority.indexOf(f);return i<0?priority.length:i;};return [...fields].sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b));}
function updateCustomHints(){for(let i=1;i<=3;i++){const out=$('customHint'+i),stat=S.fieldStats?.get($('custom'+i).value);out.replaceChildren();if(!stat)continue;out.append(node('span',stat.populated+'/'+stat.total+' cases populated | '+stat.distinct+' distinct values'));const preview=previewValues(stat);if(preview){const example=node('span',preview,'field-value-preview');example.title=preview;out.append(example);}}}
function updateSharedSummary(){
 S.sharedStats=summarizeFields(selectedCases(),evidenceFields());S.sharedAll=null;
 $('sharedFieldsBtn').disabled=selectedCases().length<2;
 if($('sharedFieldsDialog').open)renderSharedFields();
 else{$('sharedFieldRows').replaceChildren();$('sharedFieldStatus').textContent='';}
}
function openSharedFields(){if(selectedCases().length<2)return;$('sharedFieldSearch').value='';$('sharedEvidenceOnly').checked=false;renderSharedFields();showDialog('sharedFieldsDialog');$('sharedFieldSearch').focus();}
function renderSharedFields(){
 const cases=selectedCases(),evidenceOnly=$('sharedEvidenceOnly').checked;
 if(!evidenceOnly&&!S.sharedAll)S.sharedAll=summarizeFields(cases,discoveryFields());
 const stats=evidenceOnly?S.sharedStats:S.sharedAll,terms=$('sharedFieldSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean),rows=[];
 for(const stat of stats||[])for(const value of stat.values){if(value.count<2)continue;const text=(stat.field+' '+fieldName(stat.field)+' '+value.value).toLowerCase();if(terms.every(term=>text.includes(term)))rows.push({field:stat.field,...value});}
 const priority=evidenceFields(),rank=field=>{const i=priority.indexOf(field);return i<0?priority.length:i;};
 rows.sort((a,b)=>rank(a.field)-rank(b.field)||a.field.localeCompare(b.field)||b.count-a.count||a.value.localeCompare(b.value));
 const fieldCount=new Set(rows.map(row=>row.field)).size;
 const status=$('sharedFieldStatus'),body=$('sharedFieldRows');body.replaceChildren();
 const heading=cases.length+' selected cases | '+fieldCount+' fields with shared values';
 if(!rows.length){status.textContent=heading;const tr=node('tr'),td=node('td','No shared values match this view.','muted');td.colSpan=3;tr.append(td);body.append(tr);return;}

 const hasReferences=cases.some(c=>c.fields[FILE_EVIDENCE]?.references.length);
 const pageSize=50,page=node('tr',undefined,'shared-page'),pageCell=node('td'),more=node('button',undefined,'small');
 pageCell.colSpan=3;more.id='sharedFieldsMore';pageCell.append(more);page.append(pageCell);body.append(page);
 let shown=0;
 function appendPage(){
  if(page.parentNode!==body)return;
  const batch=rows.slice(shown,shown+pageSize);
  for(const row of batch){
   const tr=node('tr'),fieldCell=node('td'),valueCell=node('td',row.value,'shared-value'),countCell=node('td',row.count+'/'+cases.length,'shared-count');
   const name=fieldName(row.field);
   const button=node('button','Group by','small quiet shared-field-action');button.setAttribute('aria-label','Group by '+name);button.dataset.pivotField=row.field;button.addEventListener('click',()=>useDiscoveredField(row.field));
   const source=row.field===FILE_FIELD?(S.mapping.filename||'File names')+(hasReferences?' + command references':''):row.field===HASH_FIELD?(S.mapping.hash||row.field):row.field;
   const path=node('div',source,'shared-source');path.title=source;fieldCell.append(node('div',name,'shared-field-name'),path,button);tr.append(fieldCell,valueCell,countCell);body.insertBefore(tr,page);
  }
  shown+=batch.length;
  status.textContent=heading+' | '+shown+' of '+rows.length+' shared values';
  if(shown===rows.length)page.remove();
  else more.textContent='Show next '+Math.min(pageSize,rows.length-shown);
 }
 more.addEventListener('click',appendPage);appendPage();
}
function useDiscoveredField(field){
 S.custom=[field];S.preset=field===FILE_FIELD?'files':field===ENTITY_FIELD?'entity':'custom';S.selection='';takePrefs();closeDialog('sharedFieldsDialog');buildPresetControls();render();
}

S.prefs=loadPrefs();S.preset=S.prefs.preset;syncPrefsControls();
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>closeDialog(b.dataset.close));for(const b of document.querySelectorAll('[data-tab]'))b.addEventListener('click',()=>settingsTab(b.dataset.tab));
$('loadTextBtn').addEventListener('click',()=>importInput($('pasteInput').value));
$('useCandidateBtn').addEventListener('click',()=>commitCandidate(Number($('candidateSelect').value)));
$('openBtn').addEventListener('click',()=>{$('fileInput').value='';$('fileInput').click();});
$('openHistoryBtn').addEventListener('click',()=>{$('historyInput').value='';$('historyInput').click();});
$('historyInput').addEventListener('change',e=>{const file=e.target.files[0];if(file)return loadHistory(file);});
$('fileInput').addEventListener('change',async e=>{
 const f=e.target.files[0];if(!f)return;window.PivotSelect.close();const token=++S.loadToken;S.pending=null;setLoading(true);errorIn('importError','');$('candidateWrap').hidden=true;
 importController?.abort();importController=null;
 try{
  if(f.size>50*1024*1024)throw Error('Use a file smaller than 50 MB.');
  const bytes=new Uint8Array(await f.arrayBuffer());if(token!==S.loadToken)return;
  await importInput(bytes,f.name,token);
 }catch(err){if(token===S.loadToken)errorIn('importError',err.message);}
 finally{if(token===S.loadToken)setLoading(false);}
});
$('settingsBtn').addEventListener('click',()=>openSettings());$('coverageBtn').addEventListener('click',()=>openSettings('capture'));$('helpBtn').addEventListener('click',()=>showDialog('helpDialog'));
$('clearBtn').addEventListener('click',clearCases);
$('resetSettingsBtn').addEventListener('click',()=>{S.prefs={...defaults,maps:{}};syncPrefsControls();rebuildFieldStats();savePrefs();S.preset=S.prefs.preset;if(S.imported)buildPresetControls();render();flash('Preferences reset');});
$('applyMappingBtn').addEventListener('click',applyMapping);$('copySchemaBtn').addEventListener('click',()=>copy((S.pending?.flat?.fields||S.fields).join('\n')));
$('otherPivot').addEventListener('change',()=>{const p=$('otherPivot').value;if(p==='custom')openSettings('custom');else if(p)changePreset(p);});$('applyCustomBtn').addEventListener('click',()=>{S.custom=[...new Set([1,2,3].map(i=>$('custom'+i).value).filter(Boolean))];if(!S.custom.length){flash('Choose a grouping field.',true);return;}S.preset='custom';S.selection='';takePrefs();render();closeDialog('settingsDialog');});
$('allBtn').addEventListener('click',()=>selectGroup('all'));$('copyIdsBtn').addEventListener('click',()=>copy(selectedCases().map(c=>c.id).join(', ')));$('groupAction').addEventListener('change',()=>{const action=$('groupAction').value;$('groupAction').value='';if(action==='summary')copy(groupSummary());if(action==='csv')exportSelected();});$('recordCopyBtn').addEventListener('click',()=>{if(S.record)copy(S.record.id);});
$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(render,120);});for(const k of ['displayZone','naiveZone','dateOrder','showOwner','showUrgency','showBothTimes','ignoreCase','timeBasis'])$(k).addEventListener('change',()=>{takePrefs();render();});$('windowMinutes').addEventListener('change',render);$('linkTemplate').addEventListener('change',()=>{const text=$('linkTemplate').value.trim();if(text&&!caseURL('123'))flash('Use an HTTP(S) case URL with {id} in place of its case ID.',true);takePrefs();render();});for(const k of ['ownerFilter','statusFilter'])$(k).addEventListener('change',render);
$('rawDetails').addEventListener('toggle',()=>{if($('rawDetails').open)renderRawFields();});
$('rawFieldSearch').addEventListener('input',renderRawFields);
$('sharedFieldsBtn').addEventListener('click',openSharedFields);$('sharedFieldSearch').addEventListener('input',renderSharedFields);$('sharedEvidenceOnly').addEventListener('change',renderSharedFields);for(let i=1;i<=3;i++)$('custom'+i).addEventListener('change',updateCustomHints);$('ignoreCase').addEventListener('change',rebuildFieldStats);
refreshDropdowns();
window.addEventListener('DOMContentLoaded',initCaptureBookmark);window.addEventListener('error',e=>flash('This action failed: '+e.message,true));
})();
