from pathlib import Path
import json, re, math
ROOT=Path(__file__).resolve().parents[1]
SCENES=json.loads((ROOT/'src/scenes.json').read_text(encoding='utf-8'))
FPS=30

def chunks(text):
    # Keep complete sentences for natural speech; a long sentence is displayed over 2-3 lines.
    return re.split(r'(?<=[.!?])\s+(?=[A-Z])', text)

def make_preview():
    cursor=0; entries=[]
    for s in SCENES:
        frames=s['seconds']*FPS; cues=[]; flat=[(i,t) for i,c in enumerate(s['cues']) for t in chunks(c)]
        weights=[len(t.split())+1 for _,t in flat]; count=sum(weights); acc=0
        for (i,t),w in zip(flat,weights):
            start=round(frames*acc/count); acc+=w
            end=round(frames*acc/count)
            cues.append(dict(text=t,beat=i,startFrame=start,endFrame=end))
        entries.append(dict(startFrame=cursor,durationInFrames=frames,cues=cues)); cursor+=frames
    return dict(fps=FPS,durationInFrames=cursor,hasAudio=False,scenes=entries)

if __name__=='__main__':
    (ROOT/'src/timeline.json').write_text(json.dumps(make_preview(),indent=2),encoding='utf-8')
