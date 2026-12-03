import {app,BrowserWindow,ipcMain,dialog,protocol,session,net} from 'electron';
import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm,chmod} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {journalSchema,styleSchema,defaultStyle,type Preferences,type RenderRequest,type ExportMode} from '../../../packages/shared/src/model';
if(process.env.JOURNAL_TEST_USER_DATA)app.setPath('userData',process.env.JOURNAL_TEST_USER_DATA);
protocol.registerSchemesAsPrivileged([{scheme:'journal',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
let win:BrowserWindow;let temp='';let sourceName='';let child:ChildProcessWithoutNullStreams;let serial=0;let generation=0;
const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();
const previews=new Map<string,Uint8Array>();
const root=()=>app.isPackaged?process.resourcesPath:path.resolve(__dirname,'../..');
async function worker(){
 const executable=app.isPackaged?path.join(root(),'pdf-engine','pdf-engine'):path.join(root(),'.venv','bin','python');
 const args=app.isPackaged?[]:[path.join(root(),'python','engine.py')];
 if(!existsSync(executable))throw new Error('PDF-модуль не собран. Выполните npm run package:python или установите зависимости Python для разработки.');
 child=spawn(executable,args,{stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONUNBUFFERED:'1',PYTHONDONTWRITEBYTECODE:'1'}});
 createInterface({input:child.stdout}).on('line',line=>{try{const m=JSON.parse(line),p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(new Error(m.error)):p.resolve(m.result);}catch{}});
 child.stderr.on('data',()=>{});
 const fail=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('PDF-модуль остановился. Перезапустите приложение.'));}pending.clear();};child.on('error',fail);child.on('exit',fail);
 await call({op:'ping'});
}
function call(command:Record<string,unknown>):Promise<any>{return new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Обработка PDF заняла слишком много времени. Проверьте файл и перезапустите приложение.'));},120000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({...command,id})+'\n');});}
const rowSchema=z.object({id:z.number().int().positive(),label:z.string().max(300),top:z.number().finite(),bottom:z.number().finite()});
const geomSchema=z.object({width:z.number().positive().max(3000),height:z.number().positive().max(3000),columns:z.array(z.number().finite()).min(2).max(401),headerTop:z.number().finite(),headerBottom:z.number().finite(),rows:z.array(rowSchema).min(1).max(1000),dateRotation:z.union([z.literal(0),z.literal(90)]),fingerprint:z.string().max(100),source:z.enum(['auto','manual','profile']),dateTemplates:z.array(z.object({year:z.string().regex(/^\d{4}$/),textCenterX:z.number().finite().optional(),dayTop:z.number().finite(),dayBottom:z.number().finite(),monthTop:z.number().finite(),monthBottom:z.number().finite()}).nullable()).optional()});
const requestSchema=z.object({sourceGeneration:z.number().int().positive(),data:journalSchema,page:z.number().int().positive().max(10000),geometry:geomSchema,matches:z.array(z.object({student:z.number().int().nonnegative(),row:z.number().int().positive().nullable(),status:z.enum(['matched','manual','missing','ambiguous']),candidates:z.array(z.number().int())})).max(1000),dates:z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(400),style:styleSchema,shiftX:z.number().min(-20).max(20),shiftY:z.number().min(-20).max(20)});
const calibrationSchema=z.object({x:z.number().min(-20).max(20),y:z.number().min(-20).max(20),feed:z.string().max(200),flip:z.string().max(200),margin:z.number().min(0).max(30)});
const prefsSchema=z.object({style:styleSchema,profiles:z.record(z.string().max(100),geomSchema),printers:z.record(z.string().max(500),calibrationSchema)});
async function prefs():Promise<Preferences>{try{return prefsSchema.parse(JSON.parse(await readFile(path.join(app.getPath('userData'),'settings.json'),'utf8')));}catch{return {style:defaultStyle,profiles:{},printers:{}};}}
function ipc(name:string,handler:(arg:any)=>Promise<any>){ipcMain.handle(name,async(event,arg)=>{
 if(event.sender!==win.webContents||event.senderFrame?.url!== 'journal://app/index.html')throw new Error('Недопустимый источник команды.');
 try{return {ok:true,value:await handler(arg)};}catch(e){const message=e instanceof z.ZodError?'Некорректные данные. Проверьте поля и повторите импорт.':(e as Error).message;return {ok:false,error:message};}
});}
async function makePreview(request:RenderRequest,mode:ExportMode){if(request.sourceGeneration!==generation)throw new Error('Исходный PDF изменился. Повторите выбор страницы и сверку.');const out=path.join(temp,randomUUID()+'.pdf');try{await call({op:'export',request:mode==='page'||mode==='full'?{...request,shiftX:0,shiftY:0}:request,mode,output:out});const bytes=await readFile(out);return bytes;}finally{await rm(out,{force:true});}}
async function loadPdf(bytes:Uint8Array,name:string,group:string,discipline:string){
 if(bytes.byteLength>80_000_000||bytes.byteLength<5||!Buffer.from(bytes.subarray(0,5)).equals(Buffer.from('%PDF-')))throw new Error('Выберите PDF размером до 80 МБ.');
 const candidate=path.join(temp,'source-'+randomUUID()+'.pdf');await writeFile(candidate,bytes,{mode:0o600});
 try{const result=await call({op:'inspect',path:candidate,group,discipline});sourceName=path.basename(name);generation++;previews.clear();return {...result,name:sourceName,bytes:new Uint8Array(bytes),generation};}catch(e){await rm(candidate,{force:true});throw e;}
}
async function start(){
 temp=await mkdtemp(path.join(os.tmpdir(),'journal-local-'));await chmod(temp,0o700);
 protocol.handle('journal',async req=>{const u=new URL(req.url);if(u.host==='app'){
  const relative=decodeURIComponent(u.pathname).slice(1);const base=path.join(app.getAppPath(),'dist','renderer');const file=path.resolve(base,relative||'index.html');
  if(!file.startsWith(base+path.sep))return new Response('Forbidden',{status:403});try{const bytes=await readFile(file);const type=file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':file.endsWith('.js')||file.endsWith('.mjs')?'text/javascript':'application/octet-stream';return new Response(bytes,{headers:{'Content-Type':type}});}catch{return new Response('Not found',{status:404});}
 }
 if(u.host==='preview'){const bytes=previews.get(u.pathname.slice(1));return bytes?new Response(bytes as any,{headers:{'Content-Type':'application/pdf','Cache-Control':'no-store'}}):new Response('Not found',{status:404});}
 return new Response('Forbidden',{status:403});});
 session.defaultSession.webRequest.onBeforeRequest((details,cb)=>cb({cancel:!details.url.startsWith('journal://')&&!details.url.startsWith('devtools://')&&!details.url.startsWith('blob:')&&!details.url.startsWith('data:')}));
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
 win=new BrowserWindow({width:1440,height:960,minWidth:1120,minHeight:760,title:'Журнал',backgroundColor:'#f6f5f0',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,spellcheck:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,url)=>{if(url!=='journal://app/index.html')e.preventDefault();});
 ipc('preferences',async()=>prefs());
 ipc('savePreferences',async arg=>{const settings=prefsSchema.parse(arg);if(Object.keys(settings.profiles).length>100||Object.keys(settings.printers).length>100)throw new Error('Слишком много сохранённых профилей.');
  // Retain geometry only. Imported names must never leak into settings.
  for(const g of Object.values(settings.profiles))g.rows=g.rows.map(r=>({...r,label:''}));
  await writeFile(path.join(app.getPath('userData'),'settings.json'),JSON.stringify(settings),{mode:0o600});return true;});
 ipc('openData',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Данные журнала',extensions:['json','html','htm','txt']}]});if(r.canceled)return null;const b=await readFile(r.filePaths[0]);if(b.length>8_000_000)throw new Error('Файл данных превышает 8 МБ.');return {name:path.basename(r.filePaths[0]),text:b.toString('utf8')};});
 ipc('openPDF',async arg=>{const a=z.object({group:z.string().max(200),discipline:z.string().max(400)}).parse(arg);const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PDF-журнал',extensions:['pdf']}]});if(r.canceled)return null;return loadPdf(await readFile(r.filePaths[0]),r.filePaths[0],a.group,a.discipline);});
 ipc('dropPDF',async arg=>{const a=z.object({name:z.string().max(300),bytes:z.instanceof(Uint8Array),group:z.string().max(200),discipline:z.string().max(400)}).parse(arg);return loadPdf(a.bytes,a.name,a.group,a.discipline);});
 ipc('search',async arg=>{const a=z.object({group:z.string().max(200),discipline:z.string().max(400)}).parse(arg);return call({op:'search',...a});});
 ipc('analyze',async arg=>call({op:'analyze',page:z.number().int().positive().max(10000).parse(arg)}));
 ipc('preview',async arg=>{const a=z.object({request:requestSchema,mode:z.enum(['page','layer','calibration'])}).parse(arg);return new Uint8Array(await makePreview(a.request,a.mode));});
 ipc('save',async arg=>{const a=z.object({request:requestSchema,mode:z.enum(['page','full','layer','calibration'])}).parse(arg);const bytes=await makePreview(a.request,a.mode);const suffix={page:'страница',full:'журнал',layer:'слой',calibration:'калибровка'}[a.mode];const r=await dialog.showSaveDialog(win,{defaultPath:`${a.request.data.group}-${suffix}.pdf`,filters:[{name:'PDF',extensions:['pdf']}]});if(r.canceled||!r.filePath)return null;
  if(existsSync(r.filePath))throw new Error('Файл с таким именем уже существует. Выберите новое имя: исходные файлы и результаты не перезаписываются.');
  await writeFile(r.filePath,bytes,{flag:'wx',mode:0o600});return r.filePath;});
 ipc('printers',async()=> (await win.webContents.getPrintersAsync()).map(p=>({name:p.name,displayName:p.displayName,isDefault:(p.options as Record<string,unknown>)['printer-is-default']==='true',description:p.description})));
 ipc('printerMargins',async arg=>{const printer=z.string().max(300).parse(arg);if(process.platform!=='darwin')return null;const helper=app.isPackaged?path.join(root(),'print-helper'):path.join(root(),'build','print-helper');if(!existsSync(helper))return null;return new Promise((resolve,reject)=>{const p=spawn(helper,['--margins',printer],{stdio:['ignore','pipe','pipe'],timeout:10000});let output='';p.stdout.on('data',d=>output+=d);p.on('error',reject);p.on('exit',code=>{try{resolve(code===0?JSON.parse(output):null);}catch{resolve(null);}});});});
 ipc('print',async arg=>{const a=z.object({request:requestSchema,mode:z.enum(['page','layer','calibration']),printer:z.string().max(300)}).parse(arg);const bytes=await makePreview(a.request,a.mode);const out=path.join(temp,randomUUID()+'.pdf');await writeFile(out,bytes,{mode:0o600});
  if(process.platform==='darwin'){
   const helper=app.isPackaged?path.join(root(),'print-helper'):path.join(root(),'build','print-helper');if(!existsSync(helper))throw new Error('Модуль системной печати не собран. Выполните npm run package:python.');
   try{await new Promise<void>((resolve,reject)=>{const p=spawn(helper,[out,a.printer],{stdio:['ignore','pipe','pipe']});let err='';p.stderr.on('data',d=>err+=d);p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(new Error(err||'Не удалось открыть системный диалог печати.')));});}finally{await rm(out,{force:true});}
   return true;
  }
  const token=randomUUID()+'.pdf';previews.set(token,bytes);const pw=new BrowserWindow({show:true,width:850,height:920,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});pw.webContents.setWindowOpenHandler(()=>({action:'deny'}));await pw.loadURL('journal://preview/'+token);await new Promise<void>((resolve,reject)=>pw.webContents.print({silent:false,deviceName:a.printer,scaleFactor:100,pageSize:'A4',duplexMode:'simplex',margins:{marginType:'none'},pageRanges:[{from:0,to:0}]},(ok,reason)=>{pw.close();previews.delete(token);ok?resolve():reject(new Error(reason));}));await rm(out,{force:true});return true;
 });
 await win.loadURL('journal://app/index.html');
 try{await worker();}catch(e){dialog.showErrorBox('PDF-модуль',(e as Error).message);}
 if(process.env.JOURNAL_SMOKE_TEST==='1'){
  const report:Record<string,unknown>={packaged:app.isPackaged,ready:await call({op:'ping'}),sandbox:true,nodeIntegration:false};
  report.ui=await win.webContents.executeJavaScript('({title:document.title,text:document.body.innerText,api:typeof window.journal})');
  if(process.env.JOURNAL_SMOKE_PDF){const result=await call({op:'inspect',path:process.env.JOURNAL_SMOKE_PDF,group:'ИВТ-25-э',discipline:'IT-практикум'});report.pdf=result.matches;report.analysis=await call({op:'analyze',page:result.matches[0]});}
  await writeFile(process.env.JOURNAL_SMOKE_OUTPUT||path.join(temp,'smoke.json'),JSON.stringify(report,null,2));if(process.env.JOURNAL_SMOKE_SCREENSHOT)await writeFile(process.env.JOURNAL_SMOKE_SCREENSHOT,(await win.webContents.capturePage()).toPNG());app.quit();
 }
}
app.whenReady().then(start).catch(e=>{dialog.showErrorBox('Ошибка запуска',(e as Error).message);app.quit();});
app.on('window-all-closed',()=>app.quit());let cleaning=false;app.on('will-quit',e=>{if(cleaning)return;e.preventDefault();cleaning=true;child?.kill();void rm(temp||path.join(os.tmpdir(),'journal-no-temp'),{recursive:true,force:true}).finally(()=>app.exit(0));});
