'use strict';
// Integration checks of the exact standalone artifact in a Node VM with a
// minimal DOM/event shim. This does not verify browser rendering or permissions.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createEnvironment}=require('./pivot_dom_harness.cjs');
const artifact=process.argv[2]||path.join(__dirname,'..','dist','index.html');
const samplesDir=path.join(__dirname,'..','.local_samples');
const {currentFiles:currentFileExpectations,olderFiles:olderFileExpectations}=
 JSON.parse(fs.readFileSync(path.join(samplesDir,'integration_expectations.json'),'utf8'));
const reportPath=path.join(samplesDir,'pivot_regression_report.json');
const captureBytes=fs.readFileSync(path.join(samplesDir,'raw','Pasted text(1).txt'));
const captureText=captureBytes.toString('utf8');
const current=JSON.parse(zlib.gunzipSync(Buffer.from(captureText.replace(/\s/g,''),'base64')));
const old=JSON.parse(fs.readFileSync(path.join(samplesDir,'sample_2.json'),'utf8'));
const csvText=fs.readFileSync(path.join(samplesDir,'sample_1.json'),'utf8');
const csvRead=spawnSync('python3',['-c',
 'import csv,io,json,sys; print(json.dumps(list(csv.DictReader(io.StringIO(sys.stdin.read())))))'],
 {input:csvText,encoding:'utf8',maxBuffer:8*1024*1024});
assert.equal(csvRead.status,0,'Independent CSV decoding');
const csvRows=JSON.parse(csvRead.stdout);
const unique=rows=>[...new Map(rows.map(r=>[String(r.id).trim(),r])).values()];
const ids=rows=>unique(rows).map(r=>String(r.id).trim()).sort();
const currentIds=ids(current.data),currentById=new Map(unique(current.data).map(r=>[String(r.id),r]));
const same=(actual,expected,message)=>assert.ok(JSON.stringify(actual)===JSON.stringify(expected),message);
const sameSet=(actual,expected,message)=>same([...actual].sort(),[...expected].sort(),message);
const report={artifact:{bytes:fs.statSync(artifact).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex')},
 environment:'Node VM and minimal DOM/event shim; no browser rendering or permission claim',
 current:{rows:current.data.length,unique_case_ids:currentIds.length,reported_total:current.total},checks:[],status:'running'};
const check=name=>{report.checks.push(name);console.log('PASS '+name);};
const env=createEnvironment(artifact),S=env.probe.state,P=env.ctx.PivotCore;
async function load(text,source='Regression capture'){
 env.get('pasteInput').value=text;
 await env.get('loadTextBtn').click();await env.flush();
 assert.equal(S.loading,false,'Import completed');
 assert.equal(S.pending,null,'No unresolved candidate picker');
 assert.equal(env.get('workspace').hidden,false,'Imported results visible');
}
function verifyIdentity(rows,total){
 sameSet(S.cases.map(c=>c.id),ids(rows),'Exact case identities preserved');
 assert.equal(S.rows.length,rows.length,'Imported source row count');
 assert.equal(S.total,total,'Response total retained');
}
async function choosePreset(preset){
 env.ctx.PivotSelect.close();
 const button=env.get('presetButtons').children.find(b=>b.dataset.preset===preset);
 if(button)await button.click();else{const menu=env.get('otherPivot');assert.ok(menu.options.some(o=>o.value===preset),'Preset available');menu.value=preset;await menu.fire('change');}
 assert.equal(S.preset,preset,'Preset selection');
}
function bundleState(){return S.groups.map(g=>({names:[...g.sharedFileNames].sort(),ids:[...g.caseIds].sort()})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));}
function evidenceFor(c){const key=Object.getOwnPropertySymbols(c.fields).find(s=>s.description==='fileEvidence');assert.ok(key,'Per-case evidence retained');return c.fields[key];}
async function openRecord(id){
 await env.get('allBtn').click();
 const row=env.get('caseRows').querySelector('tbody').children.find(r=>r.children[0].textContent===id);
 assert.ok(row,'Case row available');await row.click();
 assert.equal(env.get('recordDialog').open,true);assert.equal(S.record.id,id);
}
function detail(label){const pair=env.get('recordDetails').children.find(p=>p.querySelector('dt')?.textContent===label);return pair?.querySelector('dd')||null;}
function rawRows(){return env.get('rawFields').children.map(tr=>({field:tr.children[0].textContent,value:tr.children[1].textContent}));}
async function queryRaw(query){env.get('rawFieldSearch').value=query;await env.get('rawFieldSearch').fire('input');return rawRows();}
function verifyTimeSources(sourceRows){
 const sourceById=new Map(unique(sourceRows).map(r=>[String(r.id),r]));
 assert.equal(S.mapping.created,'created');assert.equal(S.mapping.occurred,'occurred');
 let valid=0,different=0;
 for(const c of S.cases){const raw=sourceById.get(c.id);for(const role of ['created','occurred']){same(c.fields[S.mapping[role]],raw[role],'Raw '+role+' timestamp preserved');const expected=Date.parse(String(raw[role]).replace(/ UTC$/,' GMT'));const actual=P.parseTime(raw[role],{naiveZone:'UTC',dateOrder:'YMD'});if(Number.isFinite(expected)){assert.equal(actual,expected,'Timestamp instant preserved');valid++;}}if(raw.created!==raw.occurred)different++;}
 return{valid_instants:valid,cases_with_distinct_times:different};
}
function checkFileAccounting(){
 const membership=new Map();for(const g of S.groups)for(const id of g.caseIds)membership.set(id,(membership.get(id)||0)+1);
 const remaining=S.filtered.map(c=>c.id).filter(id=>!membership.has(id));
 sameSet(S.other.map(c=>c.id),remaining,'Other contains exact file-group complement');
 assert.ok(env.get('groupAccounting').textContent.startsWith(membership.size+' grouped | '+remaining.length+' other = '+S.filtered.length+' cases'));
 return{groups:S.groups.length,grouped:membership.size,other:remaining.length};
}
(async()=>{
 await load(captureText);verifyIdentity(current.data,current.total);assert.equal(S.encoding,'gzip+base64');
 await env.get('allBtn').click();
 sameSet(env.get('caseRows').querySelector('tbody').children.map(tr=>tr.children[0].textContent),currentIds,'All cases displays every current ID');
 report.current.time=verifyTimeSources(current.data);
 check('current gzip/base64 capture preserves identities, totals, Created and Occurred');

 // Original fields are authoritative source text even when derived fields exist.
 for(const c of S.cases){const original=currentById.get(c.id);for(const key of ['filename','filehash','threatdescription'])if(Object.hasOwn(original.CustomFields||{},key))same(c.fields['CustomFields.'+key],original.CustomFields[key],'Original '+key+' source retained');
  if(Array.isArray(original.labels)){const expected=original.labels.filter(l=>Object.hasOwn(l,'value')).map(l=>l.value);const actual=c.fields['labels[].value'];same(Array.isArray(actual)?actual:[actual],expected,'Original per-label value strings retained');}}
 assert.ok(S.fields.some(f=>f.startsWith('@JSON')),'Structured embedded JSON is exposed separately');
 assert.ok(S.fields.some(f=>f.startsWith('@Label')),'Label-aware fields are exposed');
 assert.ok(S.parseMetadata&&typeof S.parseMetadata==='object','Parse metadata retained');
 report.current.flattened_fields=S.fields.length;
 check('raw fields remain unchanged while embedded JSON and label-aware fields become searchable');

 const expectedNames=currentFileExpectations.names;
 const recordId=currentFileExpectations.caseIds[0];
 for(const id of currentFileExpectations.caseIds){
  const c=S.cases.find(c=>c.id===id),raw=currentById.get(id),e=evidenceFor(c);
  sameSet(c.fields['@File names'],expectedNames,'Exact recovered file names');
  sameSet(e.reported.map(v=>v.value),currentFileExpectations.reportedNames,'Only valid reported name retained');
  sameSet(new Set(e.references.map(v=>v.value)),currentFileExpectations.referencedNames,'Only literal XLL references recovered');
  for(const item of e.references){assert.ok(['CustomFields.threatdescription','CustomFields.commandline'].includes(item.source),'Reference uses an explicit command source');assert.equal(item.section,item.source==='CustomFields.threatdescription'?'Process Command Line':'Command line');const source=raw.CustomFields[item.source.slice('CustomFields.'.length)];assert.ok(typeof source==='string','Reference source remains a raw string');assert.ok(Number.isInteger(item.start)&&Number.isInteger(item.end)&&item.start>=0&&item.end>item.start);assert.equal(source.slice(item.start,item.end),item.value,'Reference UTF-16 span points to unchanged source');assert.ok(source.includes(item.excerpt),'Reference excerpt is an exact original substring');assert.ok(item.excerpt.includes(item.value),'Reference excerpt contains its literal filename');}
  sameSet(e.excluded.map(v=>v.value),currentFileExpectations.excludedValues,'Malformed reported values retained as excluded evidence');
  assert.ok(!c.fields['@File names'].some(n=>currentFileExpectations.excludedKeys.includes(n)),'Directory and ancestor/entrypoint executables do not leak into recovered names');
 }
 await choosePreset('files');const expectedBundles=[{names:currentFileExpectations.otherBundleNames.slice().sort(),ids:current.data.filter(r=>r.CustomFields?.filename===currentFileExpectations.otherBundleReportedValue).map(r=>String(r.id)).sort()},{names:expectedNames.slice().sort(),ids:currentFileExpectations.caseIds.slice()}].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 same(bundleState(),expectedBundles,'Filename bundles reflect exact same-case membership');
 report.current.files=checkFileAccounting();assert.equal(report.current.files.grouped,4);assert.equal(report.current.files.other,10);
 const baselineBundles=JSON.stringify(bundleState());
 check('Files replaces corrupt keys with literal XLL references and preserves exact source spans');

 // Hash array strings must no longer become one giant literal hash key.
 const hashes=S.cases.filter(c=>{try{return Array.isArray(JSON.parse(currentById.get(c.id).CustomFields?.filehash||''));}catch{return false;}});
 assert.ok(hashes.length,'Current capture contains an encoded hash array');
 for(const c of hashes){const expected=JSON.parse(currentById.get(c.id).CustomFields.filehash).map(String);sameSet(c.fields['@File hashes'],expected,'Hash values decoded separately without changing source');}
 check('JSON-encoded file hash arrays are available as exact individual values');

 await openRecord(recordId);
 assert.equal(detail('File names')?.textContent,currentFileExpectations.reportedNames[0]);
 sameSet(detail('Referenced files')?.textContent.split('\n'),currentFileExpectations.referencedNames,'Reported and referenced file details are separate');
 assert.equal(env.get('recordFileSources').hidden,false);assert.equal(env.get('recordFileSources').open,false,'File source explanation is collapsed');
 const sourceText=env.get('recordFileSourceRows').textContent;assert.ok(currentFileExpectations.excludedValues.every(value=>sourceText.includes(value)),'Excluded upstream source values remain reviewable');
 assert.ok(detail('Created')&&detail('Occurred'),'Both timestamp details available');
 assert.equal(detail('Created').title,currentById.get(recordId).created);assert.equal(detail('Occurred').title,currentById.get(recordId).occurred);
 env.get('rawDetails').open=true;await env.get('rawDetails').fire('toggle');
 const selected=S.record,allRaw=rawRows();
 const nested=allRaw.find(r=>(r.field.startsWith('@JSON')||r.field.startsWith('@Label'))&&r.value.trim());assert.ok(nested,'Decoded populated field appears in All fields');
 const found=await queryRaw(nested.field);assert.ok(found.some(r=>r.field===nested.field&&r.value===nested.value),'Exact decoded path is searchable in record');
 const rawFileRows=await queryRaw('customfields.filename');assert.ok(rawFileRows.some(r=>r.field==='CustomFields.filename'&&r.value===currentById.get(selected.id).CustomFields.filename),'Raw malformed filename string remains searchable and intact');
 const none=await queryRaw('this-regression-query-does-not-exist');assert.equal(none.length,0,'No-match search empties record field list');
 env.get('recordDialog').close();
 check('case details separate reported/referenced files and preserve searchable raw evidence');

 await env.get('settingsBtn').click();await env.get('settingsDialog').querySelectorAll('[data-tab]').find(b=>b.dataset.tab==='custom').click();
 const select=env.get('custom1'),option=select.options.find(o=>o.value.startsWith('@JSON')||o.value.startsWith('@Label'));assert.ok(option,'Decoded paths available for custom pivots');
 const expectedPopulated=S.cases.filter(c=>{const v=c.fields[option.value];return Array.isArray(v)?v.some(x=>String(x??'').trim()):String(v??'').trim();}).length;
 assert.equal(option.dataset.coverage,expectedPopulated+'/'+S.cases.length+' cases','Decoded-field option coverage');
 await env.doc.querySelectorAll('.psc-button').find(b=>b.dataset.pivotSelectFor==='custom1').click();
 env.get('pivot-select-search').value=option.value;await env.get('pivot-select-search').fire('input');
 const choice=env.get('pivot-select-list').querySelectorAll('[data-psc-index]').find(o=>o.querySelector('.psc-option-name')?.textContent===option.value);assert.ok(choice,'Search finds the exact decoded path');
 await choice.querySelector('.psc-option-name').click();assert.equal(select.value,option.value,'Search choice preserves original field path');
 env.get('settingsDialog').close();
 await choosePreset('files');await env.get('allBtn').click();await env.get('sharedFieldsBtn').click();
 const fileShared=env.get('sharedFieldRows').children.filter(tr=>tr.querySelector('[data-pivot-field]')?.dataset.pivotField==='@File names');
 for(const name of expectedNames){const row=fileShared.find(tr=>tr.children[1].textContent===name);assert.ok(row,'Recovered filename appears in Shared fields');assert.equal(row.children[2].textContent,'2/14');assert.equal(row.querySelector('.shared-source').textContent,S.mapping.filename+' + command references');}
 assert.ok(!fileShared.some(tr=>/[{}']/.test(tr.children[1].textContent)),'Corrupt reported keys absent from shared Files');env.get('sharedFieldsDialog').close();
 check('decoded paths remain selectable and shared file values retain exact case counts');

 await load(captureText);await load(captureText);verifyIdentity(current.data,current.total);assert.equal(S.build.duplicateIds,0);await choosePreset('files');assert.equal(JSON.stringify(bundleState()),baselineBundles);
 await load(JSON.stringify(current));verifyIdentity(current.data,current.total);await choosePreset('files');assert.equal(JSON.stringify(bundleState()),baselineBundles);
 env.get('fileInput').files=[{name:'capture.txt',size:captureBytes.length,arrayBuffer:async()=>captureBytes.buffer.slice(captureBytes.byteOffset,captureBytes.byteOffset+captureBytes.byteLength)}];await env.get('fileInput').fire('change');await env.flush();verifyIdentity(current.data,current.total);await choosePreset('files');assert.equal(JSON.stringify(bundleState()),baselineBundles);
 check('repeated Load, plain JSON and original byte-file input produce one identical snapshot');

 await load(JSON.stringify(old));verifyIdentity(old.data,old.total);report.old={cases:S.cases.length,reported_total:S.total,time:verifyTimeSources(old.data)};
 const extensionlessFiles=old.data.filter(r=>typeof r.CustomFields?.filename==='string'&&r.CustomFields.filename.includes(olderFileExpectations.extensionlessNamePrefix));
 assert.ok(extensionlessFiles.length,'Older capture includes explicit extensionless file names');
 for(const raw of extensionlessFiles){const c=S.cases.find(c=>c.id===String(raw.id)),expected=raw.CustomFields.filename.split('\n').map(v=>v.slice(1));sameSet(c.fields['@File names'],expected,'Valid original filename bundle unchanged');assert.equal(evidenceFor(c).references.length,0,'Single-line process narratives do not add recovered noise');}
 const excelRaw=old.data.find(r=>String(r.id)===olderFileExpectations.workbookCaseId),excel=S.cases.find(c=>c.id===olderFileExpectations.workbookCaseId);
 assert.ok(!excelRaw.CustomFields.filename,'Earlier capture really lacks reported names in workbook-reference case');
 sameSet(excel.fields['@File names'],olderFileExpectations.bundleNames,'Single-line command references fill genuinely missing filename data');
 for(const ref of evidenceFor(excel).references){assert.equal(ref.source,'CustomFields.threatdescription');assert.equal(excelRaw.CustomFields.threatdescription.slice(ref.start,ref.end),ref.value,'Recovered workbook reference points to exact source');}
 await choosePreset('files');const excelBundle=S.groups.find(g=>g.caseIds.includes(olderFileExpectations.workbookCaseId));
 sameSet(excelBundle.caseIds,olderFileExpectations.bundleCaseIds,'Recovered and reported workbook names join the exact two cases');sameSet(excelBundle.sharedFileNames,olderFileExpectations.bundleNames,'Only shared workbook values form the bundle');
 report.old.missing_name_match={cases:excelBundle.count,shared_names:excelBundle.sharedFileNames.length};

 const originalRows=S.rows;
 const packedRows=zlib.gzipSync(JSON.stringify(old.data)).toString('base64');
 await load(JSON.stringify({total:old.total,data:packedRows}));
 verifyIdentity(old.data,old.total);
 same(S.rows,originalRows,'Packed rows preserve original field values');
 same(verifyTimeSources(old.data),report.old.time,'Packed rows preserve both source times');
 assert.equal(S.encoding,'plain','The envelope is plain JSON');
 const loadedCases=S.cases;
 env.get('pasteInput').value=JSON.stringify({total:0,data:packedRows.slice(0,-16)});
 await env.get('loadTextBtn').click();await env.flush();
 assert.ok(env.get('importError').textContent.trim(),'Truncated packed rows show an import error');
 assert.equal(S.loading,false,'Failed packed import releases Load');
 assert.ok(S.cases===loadedCases,'Failed packed import preserves the previous snapshot');
 verifyIdentity(old.data,old.total);
 check('packed Paste and Load preserves rows, source times and totals, and rejects truncation');

 await load(csvText);verifyIdentity(csvRows,null);report.csv={cases:S.cases.length,time:verifyTimeSources(csvRows)};
 check('older JSON and CSV captures retain totals, explicit extensionless names and both times');

 await load(captureText);await openRecord(recordId);await queryRaw(currentFileExpectations.rawFieldQuery);await env.get('clearBtn').click();
 assert.equal(S.parseMetadata,null);assert.equal(S.record,null);assert.equal(S.cases.length,0);assert.equal(S.rows.length,0);assert.equal(S.fields.length,0);assert.equal(S.fieldStats.size,0);assert.equal(S.search.size,0);assert.equal(S.sharedStats.length,0);assert.equal(S.sharedAll,null);assert.equal(S.pending,null);assert.equal(S.other.length,0);
 for(const id of ['recordFileSourceRows','rawFields','recordDetails','sharedFieldRows','caseRows','groupList'])assert.equal(env.get(id).children.length,0,'Clear wipes '+id);
 for(const id of ['rawFieldSearch','pasteInput','sharedFieldSearch','copyText'])assert.equal(env.get(id).value,'','Clear wipes '+id);
 assert.equal(env.get('recordFileSources').hidden,true);assert.equal(env.get('recordFileSources').open,false);assert.equal(env.get('recordDialog').open,false);assert.equal(env.get('workspace').hidden,true);assert.equal(env.get('groupAccounting').textContent,'');
 for(const value of env.saved.values())assert.ok(!currentIds.some(id=>value.includes(id)),'No current case IDs persisted in preferences');
 check('Clear removes raw/derived evidence, provenance, search results and parse metadata');

 const firstCommand=String.raw`C:\Windows\System32\powershell.exe -NoProfile -File "C:\Node-A\queue-sync.ps1"`;
 const secondCommand=String.raw`D:\Tools\powershell.exe -NoProfile -File "D:\Node-B\queue-sync.ps1"`;
 const otherCommand=String.raw`C:\Tools\audit.exe --check scheduled-task`;
 const commandCase=(id,host,account,occurred,evidence)=>({id,name:'Synthetic queue case',created:occurred,occurred,
  CustomFields:{targethostname:host,targetusername:account,...evidence}});
 const early='2026-12-10T15:00:00Z',later='2026-12-10T15:30:00Z';
 const commandCases=[
  commandCase('command-a','NODE-A.Example',String.raw`ORG\svc-queue-a$`,early,{commandline:firstCommand,filename:'reported.exe'}),
  commandCase('command-b','NODE-B.Example',String.raw`ORG\svc-queue-b$`,later,{threatdescription:'Process Command Line: '+secondCommand+'\nParent Command Line: unrelated.exe\nProcess Command Line: '+otherCommand,filename:'reported.exe'}),
  commandCase('different-file','NODE-C.Example',String.raw`ORG\svc-queue-c$`,early,{commandline:firstCommand.replace('queue-sync.ps1','unrelated.ps1')}),
  commandCase('different-option','NODE-D.Example',String.raw`ORG\svc-queue-d$`,early,{commandline:firstCommand.replace('-NoProfile','-NonInteractive')}),
  commandCase('case-variant','NODE-E.Example',String.raw`ORG\svc-queue-e$`,later,{commandline:firstCommand.replace('queue-sync.ps1','QUEUE-SYNC.ps1')})
 ];
 await load(JSON.stringify({total:commandCases.length,data:commandCases}),'Synthetic command replay');
 await choosePreset('commands');
 assert.equal(S.groups.length,1,'One group shares both command anchors');
 sameSet(S.groups[0].caseIds,['command-a','command-b'],'Exact distinct matching IDs');
 sameSet(S.other.map(c=>c.id),['different-file','different-option','case-variant'],'Unmatched command cases stay in Other');
 assert.match(env.get('groupAccounting').textContent,/2 grouped \| 3 other = 5 cases/);
 const table=env.get('caseRows');
 for(const label of ['Host','Account'])assert.ok(table.querySelectorAll('th').some(th=>th.textContent===label),'Shows '+label);
 assert.ok(table.textContent.includes('NODE-B.Example')&&table.textContent.includes(String.raw`ORG\svc-queue-b$`),'Exact host and account shown');
 const caseRow=table.querySelector('tbody').children.find(tr=>tr.children[0].textContent==='command-b');
 assert.ok(caseRow);await caseRow.click();
 const commandSource=detail('Command sources');
 assert.ok(commandSource?.querySelector('details')&&!commandSource.querySelector('details').open,'Command source stays collapsed');
 assert.ok(commandSource.textContent.includes('CustomFields.threatdescription')&&commandSource.textContent.includes(secondCommand),'Original command and source shown');
 assert.ok(!commandSource.textContent.includes('unrelated.exe'),'Parent section excluded');
 assert.ok(!commandSource.textContent.includes(otherCommand),'Selected group only shows its matching occurrence');
 env.get('recordDialog').close();
 env.get('ignoreCase').checked=true;await env.get('ignoreCase').fire('change');
 sameSet(S.groups[0].caseIds,['command-a','command-b','case-variant'],'Case folding is opt-in');
 env.get('ignoreCase').checked=false;await env.get('ignoreCase').fire('change');
 env.get('windowMinutes').value='5';await env.get('windowMinutes').fire('change');
 assert.equal(S.groups.length,0,'Command group respects the time window');
 assert.equal(S.other.length,5);
 await env.get('clearBtn').click();
 assert.equal(S.cases.length,0);assert.equal(env.get('recordDetails').children.length,0);
 check('Commands groups across identities with explicit source evidence, separates differing anchors, and respects the time window and Clear');

 const genericTitle='Risk Threshold Exceeded For Object Over 24 Hour Period';
 const historyRule='Example endpoint telemetry rule';
 const historyHash='ab'.repeat(32);
 const currentCase={id:'current-case',name:genericTitle,created:later,occurred:later,
  CustomFields:{targethostname:'host.example',splunkoriginalsource:historyRule,filehash:historyHash}};
 await load(JSON.stringify({total:1,data:[currentCase]}),'Synthetic current cases');
 const historyRows=[
  ['Case ID','Name','Occurred','Status','Hostname','Contributing risk rule','File hash'],
  ['prior-artifact','Example past activity',early,'Closed','host.example','',historyHash],
  ['prior-rule','Example past detection',early,'Closed','different.example',historyRule,''],
  ['prior-generic',genericTitle,early,'Closed','','',''],
  ['later-artifact','Example later activity','2026-12-10T16:00:00Z','Closed','host.example','',historyHash],
  ['undated-artifact','Example undated activity','','Closed','host.example','',historyHash],
  ...Array.from({length:484},(_,i)=>['unrelated-'+i,'Example unrelated case',early,'Closed','other-'+i+'.example','',''])
 ];
 const historyBytes=new TextEncoder().encode(P.escapeCSV(historyRows));
 env.get('historyInput').files=[{name:'synthetic-history.csv',size:historyBytes.length,arrayBuffer:async()=>historyBytes.buffer}];
 await env.get('historyInput').fire('change');await env.flush();
 assert.equal(env.get('historyStatus').textContent,'489 history cases loaded');
 sameSet(S.cases.map(c=>c.id),['current-case'],'History does not replace current cases');
 await openRecord('current-case');
 const priorRows=env.get('priorRows');
 assert.match(env.get('priorStatus').textContent,/2 matches \| 487 earlier cases checked by Occurred in loaded history \| 1 dates unavailable/);
 same(priorRows.children.map(row=>row.children[0]?.children[0]?.textContent),['Case prior-artifact','Case prior-rule'],'Specific evidence ranks first, generic titles and later/undated cases excluded');
 assert.ok(priorRows.textContent.includes('CustomFields.filehash')&&priorRows.textContent.includes('Prior case: File hash'),'Both evidence sources are available');
 env.get('recordDialog').close();
 await load(JSON.stringify({total:1,data:[{...currentCase,id:'new-current-case'}]}),'Replacement current snapshot');
 await openRecord('new-current-case');assert.equal(priorRows.children.length,2,'History survives current replacement');
 await env.get('clearBtn').click();
 assert.equal(env.get('historyStatus').textContent,'');assert.equal(priorRows.children.length,0);
 assert.equal(env.get('priorStatus').textContent,'');assert.equal(env.get('priorCases').hidden,true);
 check('A 489-case history import keeps current cases separate and shows ranked, dated prior matches with evidence');

 await load(JSON.stringify({data:[currentCase,{...currentCase,id:'prior-in-snapshot',occurred:early}]}),'Synthetic mixed snapshot');
 await openRecord('current-case');
 assert.match(env.get('priorStatus').textContent,/1 match \| 1 earlier cases checked by Occurred in the current snapshot/);
 assert.ok(priorRows.textContent.includes('Case prior-in-snapshot'));
 let resolveHistory;
 const historyRead=new Promise(resolve=>{resolveHistory=resolve;});
 env.get('historyInput').files=[{name:'pending-history.csv',size:historyBytes.length,arrayBuffer:()=>historyRead}];
 const historyLoad=env.get('historyInput').fire('change');
 assert.equal(env.get('historyStatus').textContent,'Loading history');
 await env.get('clearBtn').click();resolveHistory(historyBytes.buffer);await historyLoad;
 assert.equal(env.get('historyStatus').textContent,'');assert.equal(priorRows.children.length,0);
 check('Mixed-snapshot comparison and Clear of pending history stay local to the current session');

 report.status='passed';report.completed_at=new Date().toISOString();fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');console.log('Count-only integration report written.');
})().catch(error=>{report.status='failed';report.failure={name:error.name,message:error.message,stack:error.stack?.split('\n').slice(0,7)};report.completed_at=new Date().toISOString();fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');console.error('FAIL '+error.message);process.exitCode=1;});
