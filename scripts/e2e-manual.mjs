import {_electron as electron} from 'playwright';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd();const launchEnv={...process.env,JOURNAL_TEST_USER_DATA:await mkdtemp(path.join(root,'tmp/manual-user-'))};delete launchEnv.ELECTRON_RUN_AS_NODE;
const executable=process.env.JOURNAL_EXECUTABLE;const app=await electron.launch({...(executable?{executablePath:executable,args:[]}:{args:['.']}),cwd:root,env:launchEnv});
try{
 const page=await app.firstWindow();const data=JSON.parse(await readFile('tmp/sample-data.json','utf8'));data.students=data.students.slice(0,2);await page.locator('#paste').fill(JSON.stringify(data));await page.getByRole('button',{name:'Импортировать данные'}).click();await app.evaluate(({dialog},p)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[p]});},path.join(root,'tmp/scanned.pdf'));
 await page.getByRole('button',{name:'Добавить PDF-журнал'}).click();await page.getByText('Совпадений по группе и дисциплине нет. Проверьте названия или выберите страницу вручную.').waitFor();await page.getByRole('combobox').click();await page.getByRole('listbox').locator('[data-value="1"]').click();await page.getByRole('button',{name:'Открыть ручную калибровку'}).click();
 await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});assert.equal(await page.getByRole('button',{name:'Посмотреть страницу'}).isDisabled(),true);
 const points=[{x:158.14,y:38.56},{x:565.58,y:102.24},{x:158.14,y:102.24},{x:565.58,y:126.39}];
 const svg=page.locator('svg.paper-overlay');for(const p of points){await svg.scrollIntoViewIfNeeded();const box=await svg.boundingBox();await svg.dispatchEvent('click',{clientX:box.x+p.x*box.width/595,clientY:box.y+p.y*box.height/842});}
 await page.getByRole('button',{name:'Применить разметку'}).click();await page.getByText('Сверено 0',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Посмотреть страницу'}).isDisabled(),true);
 for(let i=0;i<2;i++){await page.getByRole('combobox',{name:'Строка для '+data.students[i].fullName}).click();await page.getByRole('listbox').locator(`[data-value="${i+1}"]`).click();}await page.getByText('Сверено 2',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Сохранить профиль',exact:true}).click();await page.getByText('Профиль разметки сохранён без ФИО.').waitFor();
 await page.getByRole('button',{name:'Посмотреть страницу'}).click();await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});assert.equal(await page.locator('.banner.error').count(),0);
 const prefs=await page.evaluate(()=>window.journal.preferences());assert.equal(Object.values(prefs.profiles)[0].rows[0].label,'');await writeFile('output/manual-verification.json',JSON.stringify({scannedDetected:true,noAutomaticAssignments:true,manualMapping:true,profileWithoutNames:true,preview:true},null,2));
 console.log('Scan/manual calibration passed.');
}finally{await app.close();}
