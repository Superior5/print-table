import type {Preferences,RenderRequest,ExportMode,PageInfo,Analysis} from '../../../packages/shared/src/model';
export interface PDFInfo {pages:PageInfo[];matches:number[];bytes:Uint8Array;name:string;generation:number}
interface API {
 preferences():Promise<Preferences>;savePreferences(value:Preferences):Promise<boolean>;
 openData():Promise<{name:string;text:string}|null>;
 openPDF(a:{group:string;discipline:string}):Promise<PDFInfo|null>;
 dropPDF(a:{group:string;discipline:string;name:string;bytes:Uint8Array}):Promise<PDFInfo>;
 search(a:{group:string;discipline:string}):Promise<{pages:PageInfo[];matches:number[]}>;
 analyze(page:number):Promise<Analysis>;
 preview(a:{request:RenderRequest;mode:'page'|'layer'|'calibration'}):Promise<Uint8Array>;
 save(a:{request:RenderRequest;mode:ExportMode}):Promise<string|null>;
 printers():Promise<{name:string;displayName:string;isDefault:boolean;description:string}[]>;
 printerMargins(printer:string):Promise<{margin:number;printer:string;paper:string}|null>;
 print(a:{request:RenderRequest;mode:'page'|'layer'|'calibration';printer:string}):Promise<boolean>;
}
declare global {interface Window{journal:API}}
export const api=window.journal;
