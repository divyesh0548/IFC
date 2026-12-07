import {readFileSync,existsSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
process.chdir(root);
const timeline=JSON.parse(readFileSync('src/timeline.json','utf8'));
if(!timeline.hasAudio||!existsSync('public/narration.wav')){console.error('Generate Kokoro narration first: python scripts/generate_audio.py');process.exit(1);}
if(timeline.hasMusic&&!existsSync('public/music.wav')){console.error('Music file missing. Regenerate audio.');process.exit(1);}
mkdirSync('out',{recursive:true});
const args=['remotion','render','src/index.jsx','IFCExplainer','out/IFC-Explainer.mp4','--codec=h264','--concurrency=2'];
const r=spawnSync(process.platform==='win32'?'npx.cmd':'npx',args,{stdio:'inherit',shell:process.platform==='win32'});
if(r.error) console.error(r.error);process.exit(r.status??1);
