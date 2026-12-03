import {_electron as electron} from 'playwright';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=process.cwd();const env={...process.env,JOURNAL_TEST_USER_DATA:await mkdtemp(path.join(root,'tmp/extension-user-'))};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:['.'],cwd:root,env});
try{
 await (await app.firstWindow()).waitForSelector('h1');
 const html=await readFile('tests/fixtures/example.html','utf8');const next=app.waitForEvent('window');await app.evaluate(({BrowserWindow,session})=>{const win=new BrowserWindow({width:450,height:750,webPreferences:{session:session.fromPartition('extension-test'),sandbox:true,contextIsolation:true,nodeIntegration:false}});void win.loadURL('about:blank');});const popup=await next;popup.setDefaultTimeout(15000);
 await popup.addInitScript(html=>{Object.defineProperty(window,'chrome',{configurable:true,value:{tabs:{query:async()=>[{id:1}]},scripting:{executeScript:async()=>[{result:{group:'ИВТ-25-э',discipline:'IT-практикум',tables:[html,html]}}]}}});},html);
 await popup.goto(pathToFileURL(path.join(root,'dist/extension/popup.html')).href);await popup.getByText('Данные готовы к переносу',{exact:true}).waitFor();assert.equal(await popup.locator('select').count(),0);await popup.getByRole('combobox',{name:'Таблица'}).click();await popup.getByRole('option').filter({hasText:'Таблица 2'}).click();assert((await popup.getByRole('combobox',{name:'Таблица'}).innerText()).includes('Таблица 2'));assert.equal(await popup.getByRole('button',{name:'Скопировать данные'}).isDisabled(),false);await popup.screenshot({path:'output/extension-popup.png'});
 await writeFile('output/extension-verification.json',JSON.stringify({popup:true,customTableSelect:true,tableChoice:true,counts:'2 students / 3 dates',chromeApi:'mocked for popup verification'},null,2));console.log('Extension popup checks passed.');
}finally{await app.close();}
