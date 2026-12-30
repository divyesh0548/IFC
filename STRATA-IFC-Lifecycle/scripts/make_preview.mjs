import {readFileSync,writeFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const scenes=read('src/scenes.json'),timeline=read('src/timeline.json');
const graphics=read('src/graphics.mjs').replace('export function renderSvg','function renderSvg');
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>STRATA — IFC Lifecycle</title><style>
*{box-sizing:border-box}body{margin:0;background:#EAF0F4;color:#15334D;font:15px/1.5 'Segoe UI',Arial,sans-serif}main{max-width:1100px;margin:28px auto;padding:0 16px}h1{font-size:25px;margin:0}p{margin:5px 0 16px;color:#657B8D}#screen{width:100%;aspect-ratio:16/9;border:1px solid #d7e2e9;box-shadow:0 12px 28px #15334D13;border-radius:10px;overflow:hidden;background:#f5f7fa}.controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:17px 0}button{font:inherit;cursor:pointer;border:1px solid #c6d4df;background:white;color:#15334D;border-radius:7px;padding:8px 11px}button.primary{background:#15334D;color:white;border-color:#15334D}#seek{flex:1;min-width:100px;accent-color:#168b8b}#chapters{display:flex;gap:7px;flex-wrap:wrap}button.active{border-color:#168b8b;background:#e2f3f0;color:#168b8b}small{display:block;color:#657b8d;margin-top:17px}
</style><main><h1>STRATA — Understanding the IFC Lifecycle</h1><p>Silent animation preview. Use the video file for playback with narration.</p><div id="screen"></div><div class="controls"><button class="primary" id="play">Play</button><button id="restart">Restart</button><input type="range" id="seek" aria-label="Timeline" min="0" step="1"><span id="time"></span><label><input id="captions" type="checkbox" checked> Captions</label></div><div id="chapters"></div><small>Original vector illustrations • nine scenes • no external dependencies for this preview.</small></main><script>
${graphics}
const scenes=${scenes},timeline=${timeline};let frame=24,playing=false,last=0,base=0;
const screen=document.getElementById('screen'),seek=document.getElementById('seek'),time=document.getElementById('time'),play=document.getElementById('play'),captions=document.getElementById('captions');seek.max=timeline.durationInFrames-1;
const buttons=scenes.map((s,i)=>{const b=document.createElement('button');b.textContent=s.title;b.onclick=()=>jump(timeline.scenes[i].startFrame+25);document.getElementById('chapters').append(b);return b;});
const fmt=f=>{let s=Math.floor(f/timeline.fps);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
function draw(){screen.innerHTML=renderSvg({scenes,timeline,frame,subtitles:captions.checked});seek.value=frame;time.textContent=fmt(frame)+' / '+fmt(timeline.durationInFrames);buttons.forEach((b,i)=>b.classList.toggle('active',frame>=timeline.scenes[i].startFrame&&frame<timeline.scenes[i].startFrame+timeline.scenes[i].durationInFrames));}
function jump(f){frame=Math.max(0,Math.min(timeline.durationInFrames-1,f));base=frame;last=performance.now();draw();}
function tick(t){if(!playing)return;let n=Math.min(timeline.durationInFrames-1,Math.floor(base+(t-last)*timeline.fps/1000));if(n!==frame){frame=n;draw()}if(frame===timeline.durationInFrames-1){playing=false;play.textContent='Play';return}requestAnimationFrame(tick);}
play.onclick=()=>{playing=!playing;play.textContent=playing?'Pause':'Play';if(playing){if(frame===timeline.durationInFrames-1)frame=0;base=frame;last=performance.now();requestAnimationFrame(tick)}};
seek.oninput=()=>jump(+seek.value);document.getElementById('restart').onclick=()=>jump(0);captions.onchange=draw;draw();
</script></html>`;
writeFileSync(new URL('../preview.html',import.meta.url),html);
