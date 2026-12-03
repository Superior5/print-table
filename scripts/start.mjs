import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
const require=createRequire(import.meta.url);const executable=require('electron');const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(executable,['.'],{stdio:'inherit',env});child.on('exit',code=>process.exit(code??0));child.on('error',e=>{console.error(e.message);process.exit(1);});
