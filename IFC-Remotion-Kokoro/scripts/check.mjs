import fs from 'node:fs';
import {renderSvg} from '../src/graphics.mjs';
const read=name=>JSON.parse(fs.readFileSync(new URL('../src/'+name,import.meta.url),'utf8'));
const scenes=read('scenes.json'), timeline=read('timeline.json');
let end=0;
if(scenes.length!==9 || timeline.scenes.length!==9 || timeline.fps!==30) throw Error('Invalid scene count or fps');
for (const [i,s] of timeline.scenes.entries()) {
 if(s.startFrame!==end || s.durationInFrames<=0) throw Error('Invalid scene boundaries');
 let prev=0;
 for(const c of s.cues){if(c.startFrame<prev || c.endFrame<=c.startFrame || c.endFrame>s.durationInFrames || c.beat>=scenes[i].cues.length) throw Error('Invalid cue'); prev=c.endFrame;renderSvg({scenes,timeline,frame:s.startFrame+c.startFrame});}
 end+=s.durationInFrames;
}
if(end!==timeline.durationInFrames||end/30<240||end/30>300) throw Error('Duration outside 4–5 minutes');
if(timeline.hasAudio&&!fs.existsSync(new URL('../public/narration.wav',import.meta.url))) throw Error('Narration file missing');
if(timeline.hasMusic&&!fs.existsSync(new URL('../public/music.wav',import.meta.url))) throw Error('Music file missing');
console.log(`PASS: 9 scenes, ${end/30}s, ${scenes.flatMap(s=>s.cues).join(' ').split(/\s+/).length} narrated words, audio=${timeline.hasAudio}`);
