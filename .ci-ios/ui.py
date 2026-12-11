import json, os, subprocess, time
from pathlib import Path
from PIL import Image

uid=os.environ['SIM_ID']
out=Path('/tmp/ios-impact-evidence')

def cmd(*args, must=True):
    return subprocess.run(args, text=True, capture_output=True, check=must, timeout=35)

def tree():
    try: result=cmd('axe','describe-ui','--udid',uid,must=False)
    except subprocess.TimeoutExpired: return []
    if result.returncode: return []
    try: base=json.loads(result.stdout)
    except ValueError: return []
    nodes=[]
    def visit(node):
        if isinstance(node, list):
            for child in node: visit(child)
        if isinstance(node, dict):
            if 'AXLabel' in node or 'label' in node: nodes.append(node)
            for value in node.values():
                if isinstance(value,(dict,list)): visit(value)
    visit(base)
    return nodes

def label(node): return str(node.get('AXLabel') or node.get('label') or '')
def labels(nodes): return [label(n) for n in nodes if label(n)]
def shot(name):
    p=out/(name+'.png')
    cmd('xcrun','simctl','io',uid,'screenshot',str(p))
    return p
def click(name):
    return cmd('axe','tap','--label',name,'--udid',uid,must=False).returncode==0
def center_touch(node):
    frame=node.get('frame') or node.get('AXFrame') or {}
    if isinstance(frame,str):
        import re
        v=[float(value) for value in re.findall(r'-?\d+(?:\.\d+)?',frame)]
        if len(v)>=4: frame=dict(zip(('x','y','width','height'),v))
    if not isinstance(frame,dict) or not {'x','y','width','height'}<=set(frame): return False
    x=int(frame['x']+frame['width']/2); y=int(frame['y']+frame['height']/2)
    return cmd('axe','tap','-x',str(x),'-y',str(y),'--udid',uid,must=False).returncode==0

def wait(name, sec, dismiss=False):
    until=time.monotonic()+sec
    last=[]; lasttap=0
    while time.monotonic()<until:
        nodes=tree(); last=labels(nodes)
        if dismiss:
            for button in ('Continue','Allow','Open','Got it','Got It','OK','Dismiss','Close','Not Now','Continue without an account'):
                if button in last:
                    print('Startup prompt:',button,flush=True)
                    click(button); time.sleep(.8); break
            else:
                if name in last: return nodes
                if name=='맥북 연결됨' and '맥북 연결' in last and time.monotonic()-lasttap>3:
                    btn=next(n for n in nodes if label(n)=='맥북 연결')
                    print('Tap receiver button', flush=True)
                    center_touch(btn) or click('맥북 연결')
                    lasttap=time.monotonic()
        elif name in last: return nodes
        time.sleep(1)
    shot('failure')
    print('Visible:',last[:75],flush=True)
    raise RuntimeError('Missing '+name)

wait('맥북 연결',170,True)
shot('01-receiver')
connect_node=next(n for n in tree() if label(n)=='맥북 연결')
center_touch(connect_node) or click('맥북 연결')
wait('맥북 연결됨',60,True)
shot('02-connected')
Path('/tmp/ios-impact-publish').touch()
nodes=wait('최근 영상',60)
shot('03-received')
# AVKit can delay exposing its overlay after the view is mounted.
candidates=('Play','Play Video','Play video','재생','비디오 재생')
until=time.monotonic()+12
played=False
while time.monotonic()<until and not played:
    nodes=tree()
    for candidate in candidates:
        if candidate in labels(nodes) and click(candidate): played=True; break
    if not played: time.sleep(.4)
if not played:
    # iOS can omit its central AVKit play button from the accessibility hierarchy.
    nodes=tree()
    heading=next((n for n in nodes if label(n)=='최근 영상'),None)
    if not heading or not isinstance(heading.get('frame'),dict):
        shot('failure'); raise RuntimeError('No native player. UI '+str(labels(nodes)[:50]))
    frame=heading['frame']
    x=frame['x']+frame['width']*.5
    y=frame['y']+frame['height']+41+frame['width']*9/32
    print('Tap native player at',x,y,flush=True)
    cmd('axe','tap','-x',str(int(x)),'-y',str(int(y)),'--udid',uid)
colors={}
def sample():
    p=shot('latest'); im=Image.open(p).convert('RGB')
    im.thumbnail((230,460))
    counts=dict(red=0,green=0,blue=0)
    for r,g,b in im.getdata():
        if r>175 and g<80 and b<80: counts['red']+=1
        if g>175 and r<80 and b<80: counts['green']+=1
        if b>175 and r<80 and g<80: counts['blue']+=1
    color=max(counts,key=counts.get)
    if counts[color]>=800 and color not in colors:
        colors[color]=counts[color]
        (out/('04-playback-'+color+'.png')).write_bytes(p.read_bytes())
        print('Decoded video frame:',color,counts[color],flush=True)
for attempt in range(4):
    for k in range(20):
        sample()
        if {'green','blue'}<=set(colors): break
        time.sleep(.14)
    if {'green','blue'}<=set(colors): break
    now=tree(); print('Player controls',labels(now)[:60],flush=True)
    buttons=[n for n in now if label(n) in (*candidates,'Replay','Replay video')]
    if buttons:
        center_touch(buttons[0]) or click(label(buttons[0]))
    else:
        header=next(n for n in now if label(n)=='최근 영상')
        frame=header['frame']
        cmd('axe','tap','-x',str(int(frame['x']+frame['width']*.5)),'-y',str(int(frame['y']+frame['height']+41+frame['width']*9/32)),'--udid',uid)
if not {'green','blue'}<=set(colors):
    shot('failure'); raise RuntimeError('Playback did not advance to both colors: '+str(colors))
(out/'result.json').write_text(json.dumps({'screen':'React Native','paired':True,'sseDelivered':True,'nativePlaybackFrames':colors}))
print('PASS: app connected and AVKit rendered changing video frames.',flush=True)
