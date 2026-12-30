import json,re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
SCENES=json.loads((ROOT/'src/scenes.json').read_text(encoding='utf-8'))
FPS=30

def chunks(text):
    return re.split(r'(?<=[.!?])\s+(?=[A-Z])',text)

def preview():
    all_items=[[(b,x) for b,p in enumerate(s['cues']) for x in chunks(p)] for s in SCENES]
    total=sum(len(x.split())+1 for items in all_items for _,x in items)
    budget=174*FPS
    cursor=0; entries=[]; acc=0
    for items in all_items:
        start=cursor; cues=[]
        for b,x in items:
            f=round(budget*(acc+len(x.split())+1)/total); acc+=len(x.split())+1
            cues.append(dict(text=x,beat=b,startFrame=cursor-start,endFrame=f-start)); cursor=f
        entries.append(dict(startFrame=start,durationInFrames=cursor-start,cues=cues))
    return dict(fps=FPS,durationInFrames=cursor,hasAudio=False,scenes=entries)

if __name__=='__main__':
    (ROOT/'src/timeline.json').write_text(json.dumps(preview(),indent=2,ensure_ascii=False),encoding='utf-8')
