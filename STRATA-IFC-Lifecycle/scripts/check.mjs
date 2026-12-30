import fs from 'node:fs';
import {renderSvg} from '../src/graphics.mjs';
const root=new URL('../',import.meta.url);
const read=p=>JSON.parse(fs.readFileSync(new URL(p,root),'utf8'));
const scenes=read('src/scenes.json'),timeline=read('src/timeline.json');
if(scenes.length!==9||timeline.scenes.length!==9||timeline.fps!==30) throw Error('Expected nine scenes at 30fps');
const input=fs.readFileSync(new URL('narration.txt',root),'utf8').trim().replace(/\s+/g,' ');
const actual=scenes.flatMap(s=>s.cues).join(' ').replace(/\s+/g,' ');if(input!==actual) throw Error('Narration text mismatch');
let end=0;
for(const [i,s] of timeline.scenes.entries()){
 if(s.startFrame!==end||s.durationInFrames<=0)throw Error('Scene boundary mismatch');
 let prev=0;
 for(const c of s.cues){
  if(c.startFrame<prev||c.endFrame<=c.startFrame||c.endFrame>s.durationInFrames||c.beat<0||c.beat>=scenes[i].cues.length)throw Error('Cue boundary mismatch');
  if(!scenes[i].cues[c.beat].includes(c.text))throw Error('Cue text mismatch');
  for(const f of [c.startFrame,Math.floor((c.startFrame+c.endFrame)/2),c.endFrame-1]){
    const svg=renderSvg({scenes,timeline,frame:s.startFrame+f});
    if(!svg.startsWith('<svg')||!svg.endsWith('</svg>')||svg.includes('NaN'))throw Error('Invalid vector frame');
  }
  prev=c.endFrame;
 }
 end+=s.durationInFrames;
}
if(end!==timeline.durationInFrames||end/30<120||end/30>(timeline.maxSeconds??180))throw Error('Runtime outside target');
if(timeline.hasAudio){
 const p=new URL('public/narration.wav',root);
 if(!fs.existsSync(p))throw Error('Audio missing');
 const wav=fs.readFileSync(p);if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw Error('Invalid WAV');
 const rate=wav.readUInt32LE(24),channels=wav.readUInt16LE(22),bits=wav.readUInt16LE(34);let off=12,data=0;
 while(off+8<=wav.length){const n=wav.readUInt32LE(off+4);if(wav.toString('ascii',off,off+4)==='data'){data=n;break;}off+=8+n+(n%2);}
 if(Math.abs(data/(rate*channels*(bits/8))-end/30)>1/30)throw Error('Audio duration differs from timeline');
}
console.log(`PASS: 9 scenes; ${(end/30).toFixed(2)} sec; ${actual.split(/\s+/).length} spoken words; narration=${timeline.hasAudio}`);
