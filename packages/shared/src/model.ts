import {z} from 'zod';
export const normalise = (s:string) => s.normalize('NFKC').replace(/ё/gi, m=>m==='ё'?'е':'Е').replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,' ').trim().toLowerCase();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>!Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s,'Некорректная дата');
// A single lesson keeps its legacy ISO key. Equal dates use the source column
// order, padded so sorting selections also works for 10 or more lessons.
const lessonNumber = z.number().int().min(1).max(400).optional();
export function lessonKey(lesson: {date:string; lessonNumber?:number}) {
 return lesson.lessonNumber === undefined ? lesson.date : lesson.date + '#' + String(lesson.lessonNumber).padStart(3,'0');
}
export const lessonKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:#\d{3})?$/);
export const journalSchema = z.object({
 schemaVersion:z.literal(1),source:z.literal('brs-dom'),capturedAt:z.iso.datetime({offset:true}),
 group:z.string().trim().min(1,'Укажите группу').max(200),discipline:z.string().trim().min(1,'Укажите дисциплину').max(400),
 dates:z.array(z.object({date,lessonNumber,lessonType:z.string().max(100).nullable()})).min(1).max(400),
 students:z.array(z.object({number:z.number().int().positive(),fullName:z.string().trim().min(2).max(300),entries:z.array(z.object({date,lessonNumber,attendance:z.enum(['present','absent']).nullable(),rawAttendance:z.string().max(30).nullable(),score:z.number().finite().nullable(),rawScore:z.string().max(100).nullable()})).min(1).max(400)})).min(1).max(1000)
}).superRefine((data,ctx)=>{
 const dates=new Set<string>(),names=new Set<string>(),numbers=new Set<number>();
 const counts=new Map<string,number>();
 for(const d of data.dates) counts.set(d.date,(counts.get(d.date)??0)+1);
 for(const d of data.dates){
  const key=lessonKey(d), count=counts.get(d.date)!;
  if(dates.has(key)|| (d.lessonNumber===undefined ? count>1 : d.lessonNumber>count))
   ctx.addIssue({code:'custom',message:'Проверьте номера пар за '+d.date});
  dates.add(key);
 }
 for(const s of data.students){const key=normalise(s.fullName);if(names.has(key)||numbers.has(s.number))ctx.addIssue({code:'custom',message:`Повтор студента: ${s.fullName}`});names.add(key);numbers.add(s.number);const seen=new Set<string>();
  for(const e of s.entries){const id=lessonKey(e);if(!dates.has(id)||seen.has(id))ctx.addIssue({code:'custom',message:`Повторная или неизвестная пара у ${s.fullName}`});seen.add(id);const raw=e.rawAttendance?.trim().toLowerCase()||'';const expected=raw==='*'?'present':raw==='н'?'absent':raw===''?null:'invalid';if(e.attendance!==expected)ctx.addIssue({code:'custom',message:`Отметка и исходный символ не совпадают: ${s.fullName}, ${e.date}`});}
  if(seen.size!==dates.size)ctx.addIssue({code:'custom',message:`Не все пары указаны у ${s.fullName}`});
 }
});
export type Journal=z.infer<typeof journalSchema>;
export function validateJournal(value:unknown):Journal{const r=journalSchema.safeParse(value);if(!r.success)throw new Error(r.error.issues.map(x=>x.message).slice(0,5).join('; '));return {...r.data,dates:[...r.data.dates].sort((a,b)=>lessonKey(a).localeCompare(lessonKey(b)))};}
export function summary(data:Journal, dates=data.dates.map(lessonKey)) {const allowed=new Set(dates);const r={present:0,absent:0,empty:0,scores:0};for(const s of data.students)for(const e of s.entries)if(allowed.has(lessonKey(e))){r[e.attendance==='present'?'present':e.attendance==='absent'?'absent':'empty']++;if(e.score!==null&&e.score!==0)r.scores++;}return r;}
export interface PdfRow {id:number;label:string;top:number;bottom:number}
export interface Geometry {width:number;height:number;columns:number[];headerTop:number;headerBottom:number;rows:PdfRow[];dateRotation:number;fingerprint:string;source:'auto'|'manual'|'profile';dateTemplates?:({year:string;textCenterX?:number;dayTop:number;dayBottom:number;monthTop:number;monthBottom:number}|null)[]}
export interface PageInfo {page:number;title:string;hasText:boolean;width:number;height:number}
export interface Analysis {geometry:Geometry|null;rows:PdfRow[];warning?:string}
export interface Match {student:number;row:number|null;status:'matched'|'missing'|'ambiguous'|'manual';candidates:number[]}
export function nameKey(value:string){const s=normalise(value).replace(/\./g,' ').split(' ').filter(Boolean);return s.length<2?'':`${s[0]}|${s.slice(1,3).map(x=>x[0]).join('')}`;}
export function matchStudents(data:Journal,rows:PdfRow[]):Match[]{return data.students.map((s,student)=>{const key=nameKey(s.fullName);const candidates=rows.filter(r=>key&&nameKey(r.label)===key).map(r=>r.id);return {student,row:candidates.length===1?candidates[0]:null,status:candidates.length===1?'matched':candidates.length?'ambiguous':'missing',candidates};});}
export const styleSchema=z.object({writeDates:z.boolean(),addScores:z.boolean(),style:z.enum(['careful','lively','compact']),ink:z.number().min(.5).max(1.5),presentSymbol:z.string().min(1).max(3),absentSymbol:z.string().min(1).max(3)});
export type Style=z.infer<typeof styleSchema>;
export const defaultStyle:Style={writeDates:true,addScores:false,style:'careful',ink:1,presentSymbol:'.',absentSymbol:'н'};
export interface PrinterCalibration {x:number;y:number;feed:string;flip:string;margin:number}
export interface Preferences {style:Style;profiles:Record<string,Geometry>;printers:Record<string,PrinterCalibration>}
export interface RenderRequest {sourceGeneration:number;data:Journal;page:number;geometry:Geometry;matches:Match[];dates:string[];style:Style;shiftX:number;shiftY:number}
export type ExportMode='page'|'full'|'layer'|'calibration';
