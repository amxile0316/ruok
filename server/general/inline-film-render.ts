import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {renderAppFilm} from './app-render.ts';
import {KIT_DIR} from './kit-env.ts';
import type {Film2} from './layers.ts';
/** 出片子进程：CW_WORK / CW_MEDIA 由父进程在 import 之前设好，渲染画面 → film mux 混流出 out.mp4。 */
const work=process.argv[2];
if(!work)throw Error('缺少工作目录');
try{
 await renderAppFilm({} as Film2,work);
 await promisify(execFile)(process.execPath,[path.join(KIT_DIR,'film.mjs'),'mux'],{cwd:work,env:process.env,maxBuffer:16<<20});
 const video=path.join(work,'out.mp4');
 if(!fs.existsSync(video))throw Error('没有生成 out.mp4');
 process.stdout.write(`RESULT:${JSON.stringify({video})}\n`);
}catch(error){
 process.stderr.write(String(error instanceof Error?error.message:String(error)));
 process.exitCode=1;
}