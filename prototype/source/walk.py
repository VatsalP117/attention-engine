import base64,sys,os,subprocess,shutil
from playwright.sync_api import sync_playwright
T=sys.argv[1];out=sys.argv[2];shutil.rmtree(T,ignore_errors=True);os.makedirs(T);fr=[]
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome');pg=b.new_page(viewport={'width':1920,'height':1080})
    pg.on('pageerror',lambda e:print('ERR',e))
    c=pg.context.new_cdp_session(pg)
    def f(e):
        n=f'{T}/{len(fr):05d}.jpg';open(n,'wb').write(base64.b64decode(e['data']));fr.append((n,e['metadata']['timestamp']));c.send('Page.screencastFrameAck',{'sessionId':e['sessionId']})
    c.on('Page.screencastFrame',f)
    pg.goto('file://'+os.path.abspath('../prototype.html'))
    pg.add_style_tag(content='html{background:#fff}body{overflow:hidden}.app{width:728px;position:absolute;left:334px;top:28px;transform:scale(1.72);transform-origin:0 0}.cap{font-size:17px;text-align:center}#cur{position:fixed;z-index:99;left:0;top:0;width:44px;pointer-events:none;filter:drop-shadow(0 3px 4px #0005)}')
    pg.evaluate("""()=>{const d=document.createElement('div');d.id='cur';d.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 2l15 11-7 1-3.5 7z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>';document.body.append(d);addEventListener('mousemove',e=>d.style.transform=`translate(${e.clientX-7}px,${e.clientY-4}px)`)}""")
    pos=[1300,900];pg.mouse.move(*pos)
    def mv(sel,hover=False):
        r=pg.locator(sel).first.bounding_box();x,y=r['x']+r['width']*.62,r['y']+r['height']*.6;n=30
        for i in range(1,n+1):
            t=i/n;t=t*t*(3-2*t);pg.mouse.move(pos[0]+(x-pos[0])*t,pos[1]+(y-pos[1])*t);pg.wait_for_timeout(12)
        pos[:]=[x,y];pg.wait_for_timeout(180)
        if not hover: pg.mouse.down();pg.mouse.up()
    w=pg.wait_for_timeout
    pg.evaluate('go(0)');c.send('Page.startScreencast',{'format':'jpeg','quality':93,'everyNthFrame':1})
    w(3600);mv('#rip');w(1900);mv('.sent summary');w(2300);mv('#s1 .ghost');w(3300)
    mv('.opt');w(4900);mv('[data-fix="1"]');w(2300);mv('[data-fix="1"]');w(2300);mv('[data-fix="1"]');w(1300);mv('#find [data-go]');w(3500)
    c.send('Page.stopScreencast');b.close()
L=open(T+'/l.txt','w')
for i,(n,t) in enumerate(fr): L.write(f"file '{n}'\nduration {max(.001,(fr[i+1][1]-t) if i+1<len(fr) else 1.2):.4f}\n")
L.write(f"file '{fr[-1][0]}'\n");L.close();print(len(fr),fr[-1][1]-fr[0][1])
subprocess.run(['ffmpeg','-v','error','-y','-f','concat','-safe','0','-i',T+'/l.txt','-vf','fps=60,format=yuv420p','-c:v','libx264','-crf','17','-movflags','+faststart',out],check=True)
