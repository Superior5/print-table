import {contextBridge,ipcRenderer} from 'electron';
const api:Record<string,(arg?:unknown)=>Promise<unknown>>={};
for(const method of ['preferences','savePreferences','openData','openPDF','dropPDF','search','analyze','preview','save','printers','printerMargins','print']){
 api[method]=async(arg?:unknown)=>{const response=await ipcRenderer.invoke(method,arg);if(!response.ok)throw new Error(response.error);return response.value;};
}
contextBridge.exposeInMainWorld('journal',Object.freeze(api));
