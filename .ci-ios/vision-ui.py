from pathlib import Path
import json, os, subprocess as sp, time, shutil
from PIL import Image

uid=os.environ['SIM_ID']
out=Path('/tmp/ios-impact-evidence')
live=out/'last-view.png'
stage='opening'

def run(args,timeout=12):
    try:
        proc=sp.run(args,capture_output=True,text=True,timeout=timeout)
        if proc.returncode: print('Test tool:',args[0],str(proc.stderr)[:150],flush=True)
        return proc.stdout if proc.returncode==0 else ''
    except sp.TimeoutExpired:
        print('Retried slow test tool:',args[0:2],flush=True); return ''

def shot():
    for attempt in range(3):
        target=Path('/tmp/ios-impact-shot.png')
        target.unlink(missing_ok=True)
        run(['xcrun','simctl','io',uid,'screenshot',str(target)],18)
        if target.exists():
            shutil.copyfile(target,live)
            im=Image.open(target); im.load(); return im.convert('RGB')
    raise RuntimeError('Failed to capture simulator '+stage)

def keep(name):
    shutil.copyfile(live,out/(name+'.png'))

def scan(im):
    small=im.copy(); small.thumbnail((680,1500))
    small.save('/tmp/ios-impact-ocr.png')
    data=run(['/tmp/ios-impact-read','/tmp/ios-impact-ocr.png'],18)
    try: return json.loads(data)
    except ValueError: return []

def textmatch(items, term):
    return next((n for n in items if term in n['text'].lower().replace(' ','')),None)

def tap(im,x,y):
    # iPhone 17 has a 3× Retina framebuffer. AXe's HID coordinates are points.
    fx,fy=int(im.width/3*x),int(im.height/3*y)
    print('Tap',stage,fx,fy,flush=True)
    run(['axe','tap','-x',str(fx),'-y',str(fy),'--udid',uid],15)

def buttons(im, items):
    terms=['allow','continue','gotit','dismiss','close']
    if any(textmatch(items,x) for x in ['expo','openin','open“','open"','open?']): terms+=['open']
    for term in terms:
        node=next((n for n in items if n['text'].lower().replace(' ','').strip('.,“”"')==term),None)
        if node:
            tap(im,node['x'],node['y']); return True
    return False

def visible_video(im):
    sm=im.copy(); sm.thumbnail((240,560)); w,h=sm.size
    counts={}
    for idx,color in enumerate(('red','green','blue')):
        coords=[]
        for y in range(int(h*.18),int(h*.82),2):
            for x in range(int(w*.08),int(w*.92),2):
                channels=sm.getpixel((x,y))
                if channels[idx]>179 and all(channels[j]<80 for j in range(3) if j!=idx): coords.append((x,y))
        if len(coords)>200:
            mx=sum(p[0] for p in coords)/len(coords)/w
            my=sum(p[1] for p in coords)/len(coords)/h
            counts[color]=(len(coords),mx,my)
    return counts

def green_button(im):
    small=im.copy();small.thumbnail((180,420));w,h=small.size
    pts=[]
    for y in range(int(h*.18),int(h*.61),2):
        for x in range(int(w*.12),int(w*.88),2):
            r,g,b=small.getpixel((x,y))
            if 16<r<62 and 54<g<112 and g>r*1.65 and g>b*1.2: pts.append((x,y))
    if len(pts)>170:
        return sum(p[0] for p in pts)/len(pts)/w,sum(p[1] for p in pts)/len(pts)/h

deadline=time.monotonic()+270
lasttap=0; lastlog=[]; paired=False; recent=False
while time.monotonic()<deadline:
    im=shot();items=scan(im)
    words=[i['text'] for i in items]
    if words!=lastlog: print('UI',words[:30],flush=True);lastlog=words
    if buttons(im,items): time.sleep(1);continue
    if textmatch(items,'맥북연결됨') or textmatch(items,'촬영을시작') or textmatch(items,'영상이저장되면'):
        if not paired:
            keep('02-connected'); print('Native app paired',flush=True)
            Path('/tmp/ios-impact-publish').touch(); paired=True;stage='receiving'
    if paired and (textmatch(items,'최근영상') or visible_video(im)):
        keep('03-received');recent=True;break
    pos=green_button(im)
    if not paired and pos is not None and time.monotonic()-lasttap>2.5:
        if stage=='opening':
            keep('01-receiver');stage='pairing'
        tap(im,*pos);lasttap=time.monotonic()
    elif not paired and textmatch(items,'맥북연결') and textmatch(items,'연결전') and time.monotonic()-lasttap>3:
        tap(im,.5,.344);lasttap=time.monotonic()
    time.sleep(.5)
if not recent: raise RuntimeError('App state stopped at '+stage+'; see last-view.png')
stage='playing'
colors={}; recent_frame=None
def sample(im):
    global recent_frame
    found=visible_video(im)
    for c,(pixels,x,y) in found.items():
        recent_frame=(x,y)
        if c not in colors:
            colors[c]=pixels;keep('04-playback-'+c);print('Video frame',c,pixels,flush=True)
    return found

for trial in range(5):
    im=shot(); sample(im)
    if {'blue','green'}<=set(colors): break
    if recent_frame:
        x,y=recent_frame
    else:
        nodes=scan(im);heading=textmatch(nodes,'최근영상')
        x=.5;y=heading['y']+.17 if heading else .49
    # In the iOS native player the central control is centered in the media region.
    tap(im,.5,y)
    until=time.monotonic()+8
    t0=time.monotonic()
    while time.monotonic()<until:
        im=shot();sample(im)
        if {'blue','green'}<=set(colors): break
        if trial>=1 and time.monotonic()-t0>3:
            now=scan(im)
            play=next((n for n in now if n['text'].lower().strip() in ('play','재생','replay')),None)
            if play: tap(im,play['x'],play['y'])
        time.sleep(.12)
    if {'blue','green'}<=set(colors): break
if not {'green','blue'}<=set(colors): raise RuntimeError('Video playback colors '+str(colors))
(out/'result.json').write_text(json.dumps({'simulator':'iPhone 17','reactNativePair':paired,'SSEClip':recent,'AVKitMovingFrames':colors}))
print('PASS: native connect, SSE clip and decoded green + blue playback.',flush=True)
