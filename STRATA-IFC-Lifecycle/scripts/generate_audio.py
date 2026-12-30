"""Run the approved script through Kokoro, and derive caption timings from the generated speech."""
import argparse,json,re,math,os
import numpy as np
import soundfile as sf
from timing import ROOT,SCENES,FPS,chunks
SR=24000
SPF=SR//FPS

def say(text):
    # Pronunciation only. Original narration and captions remain unchanged.
    return re.sub(r'\b(IFC|RACM)\b',lambda m:' '.join(m[0]),text).replace('STRATA','Strata')

def silence(s): return np.zeros(round(s*SR),np.float32)
def framepad(x): return np.pad(x,(0,(-len(x))%SPF))

def compact_edges(samples):
    # Keep a 60 ms margin around speech. Only remove quiet outer padding,
    # since the timeline already inserts pauses between sentences.
    voiced = np.flatnonzero(np.abs(samples) > 0.0003)
    if not voiced.size:
        raise RuntimeError('Kokoro returned a silent sentence')
    margin = round(.06 * SR)
    return samples[max(0, voiced[0]-margin):voiced[-1]+margin+1]

def stamp(frame, sep=','):
    ms=round(frame*1000/FPS); h,ms=divmod(ms,3600000); m,ms=divmod(ms,60000); s,ms=divmod(ms,1000)
    return f'{h:02}:{m:02}:{s:02}{sep}{ms:03}'

def build_pipeline(voice, device):
    import catalogue
    import torch
    from kokoro import KPipeline

    # spaCy discovers transformer plugins even when Kokoro uses en_core_web_sm.
    # The optional curated transformer requires TorchScript on import.
    entries = catalogue.AVAILABLE_ENTRY_POINTS
    try:
        if not hasattr(torch.jit, 'script'):
            catalogue.AVAILABLE_ENTRY_POINTS = type(entries)(
                ep for ep in entries if ep.module.split('.')[0] != 'spacy_curated_transformers'
            )
        return KPipeline(lang_code='b' if voice.startswith('bm_') else 'a',
                         device=device, trf=False, repo_id='hexgrad/Kokoro-82M')
    finally:
        catalogue.AVAILABLE_ENTRY_POINTS = entries

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--voice',default='am_michael')
    p.add_argument('--speed',type=float,default=1.10)
    p.add_argument('--device',default='cpu')
    p.add_argument('--max-seconds',type=int,default=300,help='Maximum duration in seconds (default 5 minutes).')
    args=p.parse_args()
    if not .65<=args.speed<=1.6 or not 120<=args.max_seconds<=360: p.error('Choose speed .65–1.6 and maximum duration 120–360 seconds.')
    pipe=build_pipeline(args.voice,args.device)
    def synth(speed):
        audio=[]; scenes=[]; start=0
        for i,scene in enumerate(SCENES):
            print(f"Scene {i+1}/{len(SCENES)} • {scene['title']} (speed {speed:.2f})",flush=True)
            local=[framepad(silence(.20))]; f=len(local[0])//SPF; caps=[]
            for beat,para in enumerate(scene['cues']):
                ss=chunks(para)
                for j,sentence in enumerate(ss):
                    pieces=[]
                    for _,_,a in pipe(say(sentence),voice=args.voice,speed=speed):
                        if a is not None: pieces.append(np.asarray(a.detach().cpu() if hasattr(a,'detach') else a,dtype=np.float32).reshape(-1))
                    if not pieces: raise RuntimeError(f'No voice output for: {sentence}')
                    sound=np.concatenate(pieces)
                    if speed >= 1.6:
                        sound=compact_edges(sound)
                    sound=framepad(sound); end=f+len(sound)//SPF
                    caps.append(dict(text=sentence,beat=beat,startFrame=f,endFrame=end))
                    gap=.16 if j<len(ss)-1 else .25
                    pause=framepad(silence(gap/2 if speed >= 1.6 else gap))
                    local.extend([sound,pause]); f=end+len(pause)//SPF
            tail=framepad(silence(.3 if i<len(SCENES)-1 else 1.1)); local.append(tail); f+=len(tail)//SPF
            scenes.append(dict(startFrame=start,durationInFrames=f,cues=caps)); start+=f; audio.extend(local)
        return np.concatenate(audio),scenes,start
    speed=args.speed; target=args.max_seconds-4
    for attempt in range(4):
        audio,scenes,frames=synth(speed); sec=frames/FPS
        print(f'Actual runtime: {sec:.2f} seconds',flush=True)
        if 120<=sec<=args.max_seconds: break
        revised=max(.65,min(1.6,speed*sec/target))
        if abs(revised-speed)<.005: raise RuntimeError('Could not reach the target duration without further speeding up. Try another voice or a larger --max-seconds value for a slower version.')
        speed=revised
    else: raise RuntimeError('Unable to meet runtime. No new final files written.')
    if not np.isfinite(audio).all(): raise RuntimeError('Invalid generated waveform')
    audio*=min(1.4,.88/max(float(np.max(np.abs(audio))),.001))
    public=ROOT/'public'; public.mkdir(exist_ok=True)
    sf.write(public/'narration.tmp.wav',audio,SR,subtype='PCM_16')
    os.replace(public/'narration.tmp.wav',public/'narration.wav')
    entries=[(s['startFrame']+c['startFrame'],s['startFrame']+c['endFrame'],c['text']) for s in scenes for c in s['cues']]
    (public/'STRATA.srt').write_text('\n\n'.join(f'{j+1}\n{stamp(a)} --> {stamp(b)}\n{t}' for j,(a,b,t) in enumerate(entries))+'\n',encoding='utf-8')
    (public/'STRATA.vtt').write_text('WEBVTT\n\n'+'\n\n'.join(f'{stamp(a,".")} --> {stamp(b,".")}\n{t}' for a,b,t in entries)+'\n',encoding='utf-8')
    timeline=dict(fps=FPS,durationInFrames=frames,hasAudio=True,voice=args.voice,speed=speed,maxSeconds=args.max_seconds,scenes=scenes)
    temp=ROOT/'src/timeline.tmp.json'; temp.write_text(json.dumps(timeline,indent=2,ensure_ascii=False),encoding='utf-8'); os.replace(temp,ROOT/'src/timeline.json')
    print(f'Complete: {sec:.2f}s • male voice {args.voice} • speed {speed:.2f}')
if __name__=='__main__':main()
