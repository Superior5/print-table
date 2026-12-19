import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import {parseTable,collectPage} from '../packages/shared/src/dom';
import {validateJournal,summary,matchStudents,nameKey,lessonKey} from '../packages/shared/src/model';
const html=readFileSync('tests/fixtures/example.html','utf8');
function parse(text=html){const dom=new JSDOM(text);return parseTable(dom.window.document.querySelector('table')!,'ИВТ-25-э','IT-практикум');}
test('multirow header, chronological dates, Cyrillic absence, zero versus null',()=>{const d=parse();assert.equal(d.students.length,2);assert.equal(d.dates.length,3);assert.deepEqual(d.dates.map(x=>x.date),['2026-10-08','2026-11-26','2026-12-03']);assert.deepEqual(summary(d),{present:4,absent:1,empty:1,scores:1});const empty=d.students[0].entries.find(x=>x.date==='2026-10-08')!;assert.equal(empty.attendance,null);assert.equal(empty.score,null);assert.equal(d.students[0].entries.find(x=>x.date==='2026-12-03')!.score,0);assert.equal(d.students[1].entries.find(x=>x.date==='2026-12-03')!.rawAttendance,'Н');});
test('duplicate lesson keys, duplicate students, invalid dates and unknown marks are refused',()=>{const d=parse();assert.throws(()=>validateJournal({...d,dates:[...d.dates,d.dates[0]]}));assert.throws(()=>validateJournal({...d,students:[...d.students,d.students[0]]}));assert.throws(()=>parse(html.replace('03.12.2026','31.02.2026')));assert.throws(()=>parse(html.replace('>*<','>N<')));});
test('same numeric row cannot substitute for a name, ё and initials are normalised',()=>{const d=parse();const matches=matchStudents(d,[{id:1,label:'Другой А. А.',top:0,bottom:10},{id:8,label:'Петров П. С.',top:10,bottom:20}]);assert.equal(matches[0].status,'missing');assert.equal(matches[1].row,8);assert.equal(nameKey('  Алёхин   Иван  Петрович '),nameKey('Алехин И. П.'));const duplicate=matchStudents(d,[{id:1,label:'Иванова А. П.',top:0,bottom:10},{id:2,label:'Иванова А. П.',top:10,bottom:20}]);assert.equal(duplicate[0].status,'ambiguous');});
test('structural extraction fixture: 26 × 9, 137/91/6 (synthetic marks)',()=>{let index=0;const dates=Array.from({length:9},(_,i)=>`${String(i+1).padStart(2,'0')}.10.2026`);const head=`<thead><tr><th rowspan="3">№</th><th rowspan="3">ФИО</th>${dates.map(d=>`<th colspan="2">${d}</th>`).join('')}</tr><tr>${dates.map(()=>'<th colspan="2">Практ.</th>').join('')}</tr><tr>${dates.map(()=>'<th>П</th><th>О</th>').join('')}</tr></thead>`;const rows=Array.from({length:26},(_,i)=>`<tr><td>${i+1}</td><td>Тестовый${i} Иван Петрович</td>${dates.map(()=>{const n=index++;return `<td>${n<137?'*':n<228?'Н':''}</td><td>${n<228?0:''}</td>`;}).join('')}</tr>`).join('');const d=parse(`<table>${head}<tbody>${rows}</tbody></table>`);assert.equal(d.students.length,26);assert.equal(d.dates.length,9);assert.deepEqual(summary(d),{present:137,absent:91,empty:6,scores:0});});
test('duplicate dropdown IDs are resolved via group input and discipline legend',()=>{const dom=new JSDOM(html+`<div><div role="button" id="group">ИВТ-25-э</div><input name="group" value="77374"><fieldset><legend>Выбрать группу</legend></fieldset></div><div><div role="button" id="group">IT-практикум</div><input value="73100"><fieldset><legend>Выбрать дисциплину</legend></fieldset></div>`);Object.defineProperty(dom.window.Element.prototype,'getClientRects',{value(){return [1];}});const built=buildSync({stdin:{contents:"import {collectPage} from './packages/shared/src/dom'; globalThis.capture=collectPage;",resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',write:false,minify:true});const serialized=runInNewContext(built.outputFiles[0].text+';capture.toString()');const fn=dom.window.Function('getComputedStyle','document',`return (${serialized})()`);const r=fn(dom.window.getComputedStyle,dom.window.document);assert.equal(r.group,'ИВТ-25-э');assert.equal(r.discipline,'IT-практикум');assert.equal(r.tables.length,1);});

test('same-day lessons retain source order, individual scores and blanks across JSON import',()=>{
 const repeated = html.replace(/\d{2}\.\d{2}\.2026/g,'20.11.2026');
 const data=parse(repeated);
 assert.deepEqual(data.dates.map(d=>d.lessonNumber),[1,2,3]);
 assert.deepEqual(data.students[1].entries.map(e=>[e.lessonNumber,e.attendance,e.score]),
   [[1,'absent',0],[2,'present',2],[3,'present',0]]);
 const sharedHeader=repeated.replace(/(<th colspan="2"><div>20\.11\.2026<\/div><\/th>\s*){3}/,'<th colspan="6">20.11.2026</th>');
 assert.deepEqual(parse(sharedHeader).students,data.students);
 data.students[1].entries.reverse();
 const imported=validateJournal(JSON.parse(JSON.stringify(data)));
 assert.deepEqual(summary(imported),{present:4,absent:1,empty:1,scores:1});
 assert.deepEqual(summary(imported,[lessonKey(imported.dates[1])]),{present:2,absent:0,empty:0,scores:1});
 assert.deepEqual(summary(imported,[lessonKey(imported.dates[2])]),{present:1,absent:0,empty:1,scores:0});
 imported.students[0].entries[1].lessonNumber=1;
 assert.throws(()=>validateJournal(imported),/Повторная или неизвестная пара/);
});
test('mixed single and double lesson dates sort chronologically without merging columns',()=>{
 const data=parse(html.replace('03.12.2026','26.11.2026'));
 assert.deepEqual(data.dates.map(lessonKey),['2026-10-08','2026-11-26#001','2026-11-26#002']);
 assert.equal(summary(data,[lessonKey(data.dates[2])]).scores,1);
});
