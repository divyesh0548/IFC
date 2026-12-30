import {readFileSync,existsSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const t=JSON.parse(readFileSync('src/timeline.json','utf8'));
if(!t.hasAudio||!existsSync('public/narration.wav')){console.error('Generate Kokoro narration first: python scripts/generate_audio.py');process.exit(1);}
const check=spawnSync(process.execPath,['scripts/check.mjs'],{stdio:'inherit'});if(check.status!==0)process.exit(check.status??1);
mkdirSync('out',{recursive:true});
const r=spawnSync(process.platform==='win32'?'npx.cmd':'npx',['remotion','render','src/index.jsx','STRATALifecycle','out/STRATA-IFC-Lifecycle.mp4','--codec=h264','--concurrency=2'],{stdio:'inherit',shell:process.platform==='win32'});
if(r.error)console.error(r.error);process.exit(r.status??1);
