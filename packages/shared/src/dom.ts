import {type Journal,validateJournal} from './model';
const clean=(s:string|null|undefined)=>(s??'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
function expand(rows:HTMLTableRowElement[]){const grid:HTMLTableCellElement[][]=[];rows.forEach((row,y)=>{grid[y]??=[];let x=0;for(const cell of row.cells){while(grid[y][x])x++;const h=Math.min(cell.rowSpan||1,100),w=Math.min(cell.colSpan||1,1000);for(let dy=0;dy<h;dy++){grid[y+dy]??=[];for(let dx=0;dx<w;dx++)grid[y+dy][x+dx]=cell;}x+=w;}});return grid;}
export function parseTable(table:HTMLTableElement,group:string,discipline:string):Journal {
 const headerRows=table.tHead?Array.from(table.tHead.rows):Array.from(table.rows).filter(r=>r.querySelector('th'));
 if(!headerRows.length)throw new Error('В таблице нет заголовков. Дождитесь загрузки таблицы БРС.');
 const header=expand(headerRows);const width=Math.max(...header.map(r=>r.length));const pairs:{date:string;lessonNumber?:number;lessonType:string|null;p:number;o:number}[]=[];
 const fio=header[0].findIndex(c=>/^фио(?:\s|$)/i.test(clean(c.textContent)));
 if(fio<0)throw new Error('Не найден заголовок «ФИО». Проверьте выбранную таблицу.');
 let numberCol=header[0].findIndex(c=>/^(№|номер)/i.test(clean(c.textContent)));
 for(let x=0;x<width;x++){
  const cells=header.map(r=>r[x]).filter(Boolean);const label=clean(cells.at(-1)?.textContent);if(label!=='П')continue;
  const dc=cells.find(c=>/\b\d{2}\.\d{2}\.\d{4}\b/.test(clean(c.textContent)));if(!dc)continue;
  const m=clean(dc.textContent).match(/(\d{2})\.(\d{2})\.(\d{4})/)!;const date=`${m[3]}-${m[2]}-${m[1]}`;
  const next=header.at(-1)?.[x+1];if(clean(next?.textContent)!=='О')throw new Error(`Для ${date} отсутствует столбец «О». Структура таблицы изменилась.`);
  const lesson=cells.filter(c=>c!==dc && !['П','О'].includes(clean(c.textContent))).map(c=>clean(c.textContent)).find(Boolean)||null;
  pairs.push({date,lessonType:lesson,p:x,o:x+1});
 }
 if(!pairs.length)throw new Error('Не найдены даты с парами «П» и «О». Дождитесь загрузки таблицы.');
 // Number each П/О pair before sorting, even under a shared date header.
 const byDay=new Map<string,typeof pairs>();
 for(const pair of pairs){
  const day=byDay.get(pair.date)??[];
  day.push(pair);
  byDay.set(pair.date,day);
 }
 for(const day of byDay.values()) if(day.length>1) day.forEach((pair,i)=>{pair.lessonNumber=i+1;});
 const bodyRows=Array.from(table.rows).filter(r=>!headerRows.includes(r));const body=expand(bodyRows);
 const students=body.filter(r=>r[fio]&&clean(r[fio].textContent)).map((r,index)=>{
  const fullName=clean(r[fio].textContent);if(r.length<width)throw new Error(`Неполная строка: ${fullName}. Дождитесь загрузки таблицы.`);
  return {number:numberCol<0?index+1:Number(clean(r[numberCol].textContent)),fullName,entries:pairs.map(d=>{
   const rawAttendance=clean(r[d.p]?.textContent)||null;const rawScore=clean(r[d.o]?.textContent)||null;
   const attendance=rawAttendance==='*'?'present':rawAttendance?.toLowerCase()==='н'?'absent':rawAttendance===null?null:undefined;
   if(attendance===undefined)throw new Error(`Неизвестная отметка «${rawAttendance}»: ${fullName}, ${d.date}. Проверьте столбцы «П».`);
   const score=rawScore===null?null:Number(rawScore.replace(',','.'));
   if(score!==null&&!Number.isFinite(score))throw new Error(`Не удалось прочитать балл «${rawScore}»: ${fullName}, ${d.date}.`);
   return {date:d.date,lessonNumber:d.lessonNumber,attendance,rawAttendance,score,rawScore};
  })};
 });
 return validateJournal({schemaVersion:1,source:'brs-dom',capturedAt:new Date().toISOString(),group,discipline,dates:pairs.map(({date,lessonNumber,lessonType})=>({date,lessonNumber,lessonType})),students});
}
export function candidates(doc:Document){return Array.from(doc.querySelectorAll('table')).filter(t=>/ФИО/i.test(t.textContent||'')&&/\d{2}\.\d{2}\.\d{4}/.test(t.textContent||''));}
export function importHTML(html:string,group:string,discipline:string,index=0){const doc=new DOMParser().parseFromString(html,'text/html');const tables=candidates(doc);if(!tables.length)throw new Error('В HTML не найдена таблица посещаемости. Скопируйте таблицу целиком с заголовками.');if(!tables[index])throw new Error('Выберите таблицу из списка.');return {data:parseTable(tables[index],group,discipline),count:tables.length};}
// Executed in Chrome's isolated world. Keep this function self-contained.
export function collectPage(){
 const clean=(v:string|null|undefined)=>(v||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
 const visible=(e:Element)=>!!(e as HTMLElement).getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const button=(container:Element|null)=>container?Array.from(container.querySelectorAll('div[role="button"],div[role="combobox"]')).find(visible):undefined;
 const input=document.querySelector('input[name="group"]');let group=clean(button(input?.parentElement||null)?.textContent);let discipline='';
 for(const legend of document.querySelectorAll('legend,label')){
  const text=clean(legend.textContent).toLowerCase();
  if(/выбрать дисциплину|дисциплина/.test(text)){let node:Element|null=legend.parentElement;for(let i=0;i<4&&node;i++,node=node.parentElement){const found=button(node);if(found){discipline=clean(found.textContent);break;}}}
  if(!group&&/выбрать группу/.test(text)){let node:Element|null=legend.parentElement;for(let i=0;i<4&&node;i++,node=node.parentElement){const found=button(node);if(found){group=clean(found.textContent);break;}}}
 }
 const tables=Array.from(document.querySelectorAll('table')).filter(t=>visible(t)&&/ФИО/i.test(t.textContent||'')&&/\d{2}\.\d{2}\.\d{4}/.test(t.textContent||''));
 return {group,discipline,tables:tables.map(t=>t.outerHTML.slice(0,8_000_000))};
}
