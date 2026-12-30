"""Glyph outlines + card textures for the film. usage: make_assets.py OUT_DIR"""
import sys, os, struct
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from shapely.geometry import Polygon
from shapely.ops import unary_union
import uharfbuzz as hb
from PIL import Image, ImageDraw, ImageFont
here=os.path.dirname(os.path.abspath(__file__)); out=sys.argv[1]; os.makedirs(out,exist_ok=True)
f=instantiateVariableFont(TTFont(here+'/fonts/funnel.ttf'),{'wght':700}); f.save(out+'/funnel-bold.ttf')
gs=f.getGlyphSet(); order=f.getGlyphOrder(); cap=f['OS/2'].sCapHeight
def rings(name):
    p=DecomposingRecordingPen(gs); gs[name].draw(p); R=[];c=[]
    for op,a in p.value:
        if op=='moveTo': c=[a[0]]
        elif op=='lineTo': c.append(a[0])
        elif op=='qCurveTo':
            pts=list(a); s=c[-1]
            for i in range(len(pts)-1):
                q=pts[i]; e=pts[i+1] if i==len(pts)-2 else ((pts[i][0]+pts[i+1][0])/2,(pts[i][1]+pts[i+1][1])/2)
                for k in range(1,9):
                    t=k/8; c.append(tuple((1-t)**2*s[j]+2*t*(1-t)*q[j]+t*t*e[j] for j in(0,1)))
                s=e
        elif op=='curveTo':
            s=c[-1];b1,b2,e=a
            for k in range(1,13):
                t=k/12; c.append(tuple((1-t)**3*s[j]+3*t*(1-t)**2*b1[j]+3*t*t*(1-t)*b2[j]+t**3*e[j] for j in(0,1)))
        elif op in('closePath','endPath'): R.append(c)
    return R
def area(r): return sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(r,r[1:]+r[:1]))/2
def polys(name):
    R=rings(name); sgn=1 if area(max(R,key=lambda r:abs(area(r))))>0 else -1
    pos=unary_union([Polygon(r).buffer(0) for r in R if area(r)*sgn>0]); neg=[Polygon(r).buffer(0) for r in R if area(r)*sgn<0]
    g=pos.difference(unary_union(neg)) if neg else pos
    res=[]
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        p=p.simplify(cap*0.0015)
        res.append([[(x/cap,y/cap) for x,y in list(r.coords)[:-1]] for r in [p.exterior,*p.interiors]])
    return res
face=hb.Face(hb.Blob.from_file_path(out+'/funnel-bold.ttf')); font=hb.Font(face)
PH=["Your attention","Agents don\u2019t get tired","You do","Decide once","Look where it counts"]
glyphs=[];idx={};data=[]
phr=[]
for text in PH:
    b=hb.Buffer(); b.add_str(text); b.guess_segment_properties(); hb.shape(font,b)
    x=0; words=[[]]
    for i,p in zip(b.glyph_infos,b.glyph_positions):
        n=order[i.codepoint]
        if text[i.cluster]==' ': words.append([])
        else:
            if n not in idx: idx[n]=len(glyphs); glyphs.append(polys(n))
            words[-1].append((idx[n],(x+p.x_offset)/cap))
        x+=p.x_advance-0.012*cap
    phr.append((words,x/cap))
def bb(g): xs=[p[0] for q in glyphs[g] for p in q[0]]; ys=[p[1] for q in glyphs[g] for p in q[0]]; return min(xs),max(xs),max(ys)
data.append(len(glyphs))
for g in glyphs:
    data.append(len(g))
    for poly in g:
        data.append(len(poly))
        for r in poly:
            data.append(len(r)); [data.extend(p) for p in r]
data.append(len(phr))
for words,w in phr:
    data+= [w,len(words)]
    for W in words:
        x0=W[0][1]+bb(W[0][0])[0]; x1=W[-1][1]+bb(W[-1][0])[1]; mid=(x0+x1)/2
        g,gx=min(W,key=lambda l:abs(l[1]+sum(bb(l[0])[:2])/2-mid)); a,c,t=bb(g)
        data+=[x0,x1,gx+(a+c)/2,t,len(W)]
        for l in W: data+=l
open(out+'/glyphs.bin','wb').write(struct.pack('<%df'%len(data),*data)); print('glyphs',len(glyphs),'floats',len(data),[round(w,2) for _,w in phr])
# ---- cards
def F(n,s,w):
    x=ImageFont.truetype(here+'/fonts/'+n,s); x.set_variation_by_axes([w]); return x
W,H=828,540
INK=(17,17,20);WHITE=(250,250,250);COB=(38,72,255);YEL=(238,240,52);MINT=(40,214,150);PINK=(255,150,208);LILAC=(190,176,255)
cards=[("agent-1","Allow edit?","billing.ts",COB,WHITE),("agent-4","Allow bash?","rm -rf dist",YEL,INK),("agent-2","+2,481 \u2212316","review diff",INK,WHITE),
("agent-7","Agent 7\nneeds you","now",PINK,INK),("agent-3","Plan ready.\nApprove?","42 steps",MINT,INK),("agent-1","Allow edit?","auth.ts",LILAC,INK),
("agent-5","Continue?","y / n",COB,WHITE),("agent-2","Tests red.\nRetry?","14 failed",INK,WHITE),("agent-6","Still\nthere?","idle 4m",YEL,INK),
("agent-8","Merge\nconflict","9 files",PINK,INK),("agent-3","Allow edit?","schema.sql",MINT,INK),("agent-9","Agent 9\nneeds you","again",LILAC,INK)]
def mix(a,b,t): return tuple(int(x+(y-x)*t) for x,y in zip(a,b))
def card(tag,big,sub,bg,fg,k):
    im=Image.new('RGBA',(W,H),bg+(255,)); d=ImageDraw.Draw(im); m=F('geistmono.ttf',40,500)
    d.ellipse((36,46,60,70),fill=fg); d.text((78,34),tag,font=m,fill=fg)
    s=122
    while max(d.textlength(l,font=F('funnel.ttf',s,700)) for l in big.split('\n'))>W-72: s-=4
    d.multiline_text((36,(110 if '\n' in big else 165)),big,font=F('funnel.ttf',s,700),fill=fg,spacing=-6)
    d.text((36,H-84),sub,font=m,fill=mix(bg,fg,.75))
    d.rounded_rectangle((W-300,H-104,W-176,H-32),36,fill=fg); d.text((W-238,H-69),"yes",font=m,fill=bg,anchor='mm')
    d.rounded_rectangle((W-160,H-104,W-36,H-32),36,outline=fg,width=5); d.text((W-98,H-69),"no",font=m,fill=fg,anchor='mm')
    im.save(f'{out}/card{k}.png'); open(f'{out}/card{k}.rgba','wb').write(im.tobytes())
for k,c in enumerate(cards): card(*c,k)
W2,H2=1240,620
for k,(n,big,sub) in enumerate([("1 of 3","It deleted a\nfailing test.","auth.test.ts"),("2 of 3","It guessed:\nhard delete.","never asked you"),("3 of 3","It dropped\na column.","no way back")]):
    im=Image.new('RGBA',(W2,H2),(20,20,24,255)); d=ImageDraw.Draw(im); m=F('geistmono.ttf',42,500)
    d.text((60,52),n,font=m,fill=(255,92,48)); d.multiline_text((56,140),big,font=F('funnel.ttf',150,700),fill=WHITE,spacing=0); d.text((60,H2-104),sub,font=m,fill=(170,170,178))
    im.save(f'{out}/find{k}.png'); open(f'{out}/find{k}.rgba','wb').write(im.tobytes())
sheet=Image.new('RGB',(4*420,5*280),(200,200,200))
for k in range(12): sheet.paste(Image.open(f'{out}/card{k}.png').resize((410,267)).convert('RGB'),(k%4*420+5,k//4*280+5))
for k in range(3): sheet.paste(Image.open(f'{out}/find{k}.png').resize((520,260)).convert('RGB'),(k*540+5,3*280+10))
sheet.save(out+'/sheet.png')
