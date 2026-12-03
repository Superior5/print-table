import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd();await mkdir('tmp/e2e',{recursive:true});const userData=await mkdtemp(path.join(root,'tmp/e2e/user-'));
const executable=process.env.JOURNAL_EXECUTABLE;
const launchEnv={...process.env,JOURNAL_TEST_USER_DATA:userData};delete launchEnv.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({...(executable?{executablePath:executable,args:[]}:{args:['.']}),cwd:root,env:launchEnv,timeout:30000});
const errors=[];
async function choose(page,combo,value){await combo.click();await page.getByRole('listbox').locator(`[data-value="${value}"]`).click();}
async function waitPreview(page){await page.locator('[data-preview-status="ready"]').waitFor({timeout:60000});await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});}
try{
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});await page.waitForSelector('h1');
 await page.screenshot({path:'tmp/e2e/import.png'});
 const source=await readFile('tmp/sample-data.json','utf8');await page.locator('#paste').fill(source);await page.getByRole('button',{name:'Импортировать данные'}).click();
 await page.getByRole('heading',{name:'PDF-журнал',exact:true}).waitFor();
 await app.evaluate(({dialog},source)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});},path.resolve(process.env.JOURNAL_SAMPLE_PDF||'tmp/sample.pdf'));
 await page.getByRole('button',{name:'Добавить PDF-журнал'}).click();
 await page.getByText('Страница 12: найдены 26 ФИО и 22 столбца дат.').waitFor({timeout:30000});
 await page.getByRole('button',{name:'Проверить совпадения'}).click();await page.getByText('Сверено 26',{exact:true}).waitFor();
 await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});await page.screenshot({path:'tmp/e2e/matching.png'});
 // Editing a match to another student's row must block moving forward.
 const select=page.getByRole('combobox',{name:'Строка для '+JSON.parse(source).students[0].fullName});await choose(page,select,'2');assert.equal(await page.getByRole('button',{name:'Посмотреть страницу'}).isDisabled(),true);await choose(page,select,'1');
 await page.getByRole('button',{name:'Посмотреть страницу'}).click();await page.waitForFunction(()=>document.querySelector('canvas')?.width>0,{timeout:30000});
 await page.getByRole('button',{name:'Сохранить или распечатать'}).waitFor();await waitPreview(page);await page.waitForFunction(()=>!Array.from(document.querySelectorAll('.banner')).some(x=>x.textContent.includes('Готовим')));assert.equal(await page.locator('.banner.error').count(),0);
 await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});assert.equal(await page.locator('.banner.error').count(),0);await page.screenshot({path:'tmp/e2e/preview.png'});
 await page.getByRole('button',{name:'Сохранить или распечатать'}).click();await page.getByText('Я проверил ФИО, даты и расположение отметок').click();
 for(const [name,file] of [['Заполненная страница','page.pdf'],['Полный журнал','full.pdf'],['Слой для готового листа','layer.pdf']]){
  const target=path.join(root,'tmp/e2e',file);await rm(target,{force:true});await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);await page.getByRole('button',{name:new RegExp(name)}).click();await page.getByText('Сохранено: '+target,{exact:true}).waitFor({timeout:30000});
 }
 await page.getByText('Лист уже распечатан',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'Печать только записей'}).isDisabled(),true);
 await waitPreview(page);await page.getByText('Я проверил ФИО, даты и расположение отметок').click();
 await page.locator('.pdf-viewer[data-updating="false"]').waitFor({timeout:60000});await page.screenshot({path:'tmp/e2e/export.png'});
 const settings=await readFile(path.join(userData,'settings.json'),'utf8').catch(()=>'{"profiles":{},"printers":{}}');assert(JSON.parse(source).students.every(s=>!settings.includes(s.fullName)));assert(!settings.includes('attendance'));assert.deepEqual(errors,[]);
 const security=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.getURL());assert.equal(security,'journal://app/index.html');
 await writeFile('output/e2e.json',JSON.stringify({packaged:!!executable,import:true,matched:26,page:12,exports:['page','full','layer'],duplicateBlocked:true,overprintBlockedUntilCalibration:true,rendererErrors:errors,personalDataInSettings:false},null,2));
 console.log('Electron E2E passed',executable?'packaged':'development');
}finally{await app.close();}
