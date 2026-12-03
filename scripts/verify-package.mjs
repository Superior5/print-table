import {spawn} from 'node:child_process';
import {readFile,mkdir,mkdtemp,readdir,access,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd();const appDir=process.env.JOURNAL_APP||path.join(root,'release/mac-arm64/Журнал.app');const resources=path.join(appDir,'Contents/Resources');const executable=path.join(appDir,'Contents/MacOS/Журнал');
await access(executable);await access(path.join(resources,'pdf-engine/pdf-engine'));await access(path.join(resources,'pdf-engine/_internal/assets/OFL.txt'));await access(path.join(resources,'print-helper'));
await mkdir('output',{recursive:true});const userData=await mkdtemp(path.join(root,'tmp/package-user-'));const smokeOutput=path.join(root,'output/package-verification.json');await rm(smokeOutput,{force:true});
const env={...process.env,PATH:'/usr/bin:/bin:/usr/sbin:/sbin',JOURNAL_SMOKE_TEST:'1',JOURNAL_TEST_USER_DATA:userData,JOURNAL_SMOKE_PDF:path.resolve(process.env.JOURNAL_SAMPLE_PDF||'tmp/sample.pdf'),JOURNAL_SMOKE_OUTPUT:smokeOutput,JOURNAL_SMOKE_SCREENSHOT:path.join(root,'output/packaged-app.png')};delete env.ELECTRON_RUN_AS_NODE;
await new Promise((resolve,reject)=>{const p=spawn(executable,[],{env,stdio:['ignore','pipe','pipe']});let log='';p.stderr.on('data',d=>log+=d);p.on('error',reject);const timer=setTimeout(()=>{p.kill();reject(new Error('Таймаут запуска пакета: '+log));},60000);p.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error(log));});});
const report=JSON.parse(await readFile(smokeOutput,'utf8'));assert.equal(report.packaged,true);assert.equal(report.ready.ready,true);assert.equal(report.ui.api,'object');assert(report.ui.text.includes('Импорт данных'));assert.deepEqual(report.pdf,[12]);assert.equal(report.analysis.rows.filter(r=>r.label).length,26);assert.equal(report.analysis.geometry.columns.length-1,22);
// Do not retain source names in the public build verification report.
report.analysis={students:26,columns:22};report.ui={title:report.ui.title,api:report.ui.api};report.python='bundled PyInstaller runtime; launched with PATH restricted to system tools';await writeFile(smokeOutput,JSON.stringify(report,null,2));
console.log('Packaged macOS app passed standalone PDF/UI checks.');
