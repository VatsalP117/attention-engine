import sys,os
from playwright.sync_api import sync_playwright
W=int(sys.argv[1]);out=sys.argv[2]
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome');pg=b.new_page(viewport={'width':W,'height':760},device_scale_factor=2)
    pg.on('console',lambda m:print(m.text));pg.on('pageerror',lambda e:print('ERR',e))
    pg.goto('file://'+os.path.abspath('../prototype.html'));
    pg.add_style_tag(content='html{background:#fff;padding:8px}')
    for i in range(5):
        pg.click(f'#nav button:nth-child({i+1})');pg.wait_for_timeout(4200 if i==3 else 3000)
        pg.locator('.app').screenshot(path=f'{out}{i}.png')
        print(i,pg.evaluate("""()=>[...document.querySelectorAll('.scr.on, .scr.on *')].filter(e=>e.scrollWidth>e.clientWidth+1&&e.clientWidth>0||e.getBoundingClientRect().bottom>document.querySelector('.stage').getBoundingClientRect().bottom+1).map(e=>e.tagName+e.className+e.id)"""))
        if i==3:
            for k in range(3): pg.click('[data-fix="1"]');pg.wait_for_timeout(1300)
            pg.locator('.app').screenshot(path=f'{out}3b.png')
    b.close()
