"""Generate narration, exact frame timings, and an optional original quiet music bed."""
import argparse, json, math, re
import numpy as np
import soundfile as sf
from timing import ROOT, SCENES, FPS, chunks
SR=24000; SPF=SR//FPS

def say(text):
    return re.sub(r'\b(IFC|RCM)\b', lambda m: ' '.join(m[0]), text).replace('2013','twenty thirteen')

def silence(seconds): return np.zeros(round(seconds*SR),dtype=np.float32)

def framepad(a): return np.pad(a,(0,(-len(a))%SPF))

def make_music(seconds):
    # Original gentle chord bed, no third-party recording or melody.
    n=round(seconds*SR); out=np.zeros(n,np.float32); beat=2.8
    chords=[(130.81,164.81,196,261.63),(110,130.81,164.81,220),(87.31,130.81,174.61,220),(98,146.83,196,246.94)]
    for i in range(math.ceil(seconds/beat)):
        start=round(i*beat*SR); length=min(round(3.4*SR),n-start)
        if length<=0: break
        t=np.arange(length,dtype=np.float32)/SR
        env=np.minimum(t/.45,1)*np.maximum(0,1-t/3.4)**1.6
        wave=sum(np.sin(2*np.pi*f*t)+.16*np.sin(4*np.pi*f*t) for f in chords[i%4])/4
        out[start:start+length]+=(.08*env*wave).astype(np.float32)
    ramp=np.minimum(np.arange(n)/SR/2,1)*np.minimum(np.arange(n)[::-1]/SR/3,1)
    return (out*ramp).astype(np.float32)

def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--voice',default='am_michael'); parser.add_argument('--speed',type=float,default=.96); parser.add_argument('--no-music',action='store_true'); parser.add_argument('--device',default='cpu'); args=parser.parse_args()
    if not .65<=args.speed<=1.35: parser.error('Speed must be between 0.65 and 1.35')
    from kokoro import KPipeline
    pipeline=KPipeline(lang_code='b' if args.voice.startswith('bm_') else 'a', device=args.device)
    public=ROOT/'public'; public.mkdir(exist_ok=True)
    # Do not replace a working timeline until audio and duration checks succeed.
    def synth(speed):
        all_audio=[]; scenes=[]; global_frame=0
        for i,scene in enumerate(SCENES):
            print(f'Scene {i+1}/9: {scene["title"]} (speed {speed:.3f})',flush=True)
            local=[framepad(silence(.5))]; local_frame=len(local[0])//SPF; caps=[]
            for beat,para in enumerate(scene['cues']):
                for sentence in chunks(para):
                    generated=[]
                    for _,_,audio in pipeline(say(sentence),voice=args.voice,speed=speed):
                        if audio is not None:
                            generated.append(np.asarray(audio.detach().cpu() if hasattr(audio,'detach') else audio,dtype=np.float32).reshape(-1))
                    if not generated: raise RuntimeError(f'No audio generated for {sentence}')
                    sound=framepad(np.concatenate(generated)); end=local_frame+len(sound)//SPF
                    caps.append(dict(text=sentence,beat=beat,startFrame=local_frame,endFrame=end))
                    local.append(sound); pause=framepad(silence(.22 if sentence!=chunks(para)[-1] else .38)); local.append(pause); local_frame=end+len(pause)//SPF
            tail=framepad(silence(.65 if i<8 else 1.5)); local.append(tail); local_frame+=len(tail)//SPF
            scenes.append(dict(startFrame=global_frame,durationInFrames=local_frame,cues=caps)); global_frame+=local_frame; all_audio.extend(local)
        return np.concatenate(all_audio),scenes,global_frame
    speed=args.speed
    for attempt in range(3):
        audio,scenes,frames=synth(speed); seconds=frames/FPS
        print(f'Narration duration: {seconds:.2f}s',flush=True)
        if 240<=seconds<=299: break
        speed=max(.65,min(1.35,speed*seconds/280))
    else: raise RuntimeError('Could not meet 4–5 minute duration. Try another --speed or --voice. No new final audio written.')
    peak=np.max(np.abs(audio)); audio=audio*min(1.5,.87/max(peak,.001))
    sf.write(public/'narration.wav',audio,SR,subtype='PCM_16')
    if not args.no_music: sf.write(public/'music.wav',make_music(seconds),SR,subtype='PCM_16')
    timeline=dict(fps=FPS,durationInFrames=frames,hasAudio=True,hasMusic=not args.no_music,voice=args.voice,speed=speed,scenes=scenes)
    (ROOT/'src/timeline.json').write_text(json.dumps(timeline,indent=2),encoding='utf-8')
    def stamp(frame):
        ms=round(frame*1000/FPS); h,ms=divmod(ms,3600000); m,ms=divmod(ms,60000); s,ms=divmod(ms,1000); return f'{h:02}:{m:02}:{s:02},{ms:03}'
    lines=[]
    for scene in scenes:
        for c in scene['cues']:
            lines.extend([str(len(lines)//4+1),f'{stamp(scene["startFrame"]+c["startFrame"])} --> {stamp(scene["startFrame"]+c["endFrame"])}',c['text'],''])
    (public/'IFC.srt').write_text('\n'.join(lines),encoding='utf-8')
    print(f'Audio, exact timeline and SRT generated. Total duration: {seconds:.2f} seconds.')

if __name__=='__main__': main()
