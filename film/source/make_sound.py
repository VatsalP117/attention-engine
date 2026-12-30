"""Synthesised score + foley, 120 BPM, every hit on a picture contact. usage: make_sound.py OUT.wav"""
import sys, numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io import wavfile
SR=48000; D=33.0; N=int(D*SR); rng=np.random.default_rng(7)
bus={k:np.zeros((N,2)) for k in('drum','bass','music','foley','fx')}
def T(d): return np.arange(int(d*SR))/SR
def add(b,t,x,g=1.0,pan=0.0):
    i=int(round(t*SR)); 
    if i<0: x=x[-i:]; i=0
    if x.ndim==1: a=(pan+1)*np.pi/4; x=np.stack([x*np.cos(a),x*np.sin(a)],1)*1.2
    n=min(len(x),N-i)
    if n>0: bus[b][i:i+n]+=x[:n]*g
def filt(x,kind,f,o=2): return sosfilt(butter(o,f,kind,fs=SR,output='sos'),x,axis=0)
def hz(m): return 440*2**((m-69)/12)
def fade(x,a=.002,r=.01):
    n=len(x);e=np.ones(n);k=int(a*SR);e[:k]=np.linspace(0,1,k);k=int(r*SR);e[-k:]*=np.linspace(1,0,k);return x*(e if x.ndim==1 else e[:,None])
def marimba(m,d=.7,br=1.):
    t=T(d);f=hz(m);x=np.sin(2*np.pi*f*t)*np.exp(-t*7)+.45*br*np.sin(2*np.pi*f*3.93*t)*np.exp(-t*22)+.18*br*np.sin(2*np.pi*f*9.5*t)*np.exp(-t*50)
    n=rng.standard_normal(len(t))*np.exp(-t*400)*.25; return fade(x+filt(n,'highpass',1500))
def kick(p=1.):
    t=T(.42);f=46+130*np.exp(-t*34);x=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*8.5);return fade(np.tanh(1.8*x)*p+filt(rng.standard_normal(len(t)),'highpass',3000)*np.exp(-t*500)*.18)
def clap():
    t=T(.28);n=filt(rng.standard_normal(len(t)),'bandpass',[900,5200]);e=sum(np.where(t>=o,np.exp(-(t-o)*q),0) for o,q in((0,180),(.011,180),(.022,24)));return fade(n*e*.6)
def hat(d=.05): t=T(d*3);return fade(filt(rng.standard_normal(len(t)),'highpass',8000)*np.exp(-t/d*2.4)*.5)
def shaker(): t=T(.09);return fade(filt(rng.standard_normal(len(t)),'bandpass',[5000,12000])*np.sin(np.pi*t/.09)**2*.4)
def bass(m,d):
    t=T(d);f=hz(m);x=sum(np.sin(2*np.pi*f*k*t+.3*k)/k**1.35 for k in range(1,9));x=np.tanh(1.5*x*np.exp(-t*2.2));return fade(filt(x,'lowpass',900),.004,.03)
def chord(ms,d,cut=3000,a=.01,dec=2.5):
    t=T(d);L=np.zeros(len(t));R=np.zeros(len(t))
    for m in ms:
        for k,dt in enumerate((-.08,.0,.08)):
            f=hz(m+dt);ph=rng.random()*6.28;s=sum(np.sin(2*np.pi*f*h*t+ph*h)/h for h in range(1,min(14,int(9000/f))))
            L+=s*(.9-.35*k);R+=s*(.2+.35*k)
    x=np.stack([L,R],1)/len(ms)*np.exp(-t*dec)[:,None];return fade(filt(x,'lowpass',cut),a,.05)
def whoosh(d,peak=.6,lo=300,hi=6000):
    t=T(d);u=t/d;n=rng.standard_normal((len(t),2));out=np.zeros_like(n);env=np.where(u<peak,(u/peak)**2.2,((1-u)/(1-peak))**1.6)
    for k in range(6):
        f=lo*(hi/lo)**(k/5);w=np.exp(-((np.where(u<peak,u/peak,1-(u-peak)/(1-peak)*.6)*5-k)/1.0)**2);out+=filt(n,'bandpass',[f*.7,min(f*1.4,20000)])*w[:,None]
    return fade(out*env[:,None]*.5)
def boom(d=1.8,f0=44):
    t=T(d);f=f0+90*np.exp(-t*16);x=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*2.6);n=filt(rng.standard_normal(len(t)),'lowpass',420)*np.exp(-t*6)*1.2;return fade(np.tanh(1.7*(x+n)))
def bonk(m,s=1.):   # rubber ball contact: pitch drops with weight
    t=T(.22);f=hz(m)*(1+.7*np.exp(-t*60));return fade(np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*24)*s+filt(rng.standard_normal(len(t)),'bandpass',[700,3500])*np.exp(-t*220)*.35)
def ding(m,d=.5):
    t=T(d);f=hz(m);return fade((np.sin(2*np.pi*f*t)+.5*np.sin(2*np.pi*f*2.0*t)+.25*np.sin(2*np.pi*f*3.01*t))*np.exp(-t*11)*.5)
def bell(m,d=3.):
    t=T(d);f=hz(m);return fade(sum(a*np.sin(2*np.pi*f*r*t)*np.exp(-t*q) for a,r,q in((1,1,1.6),(.6,2,2.2),(.35,2.76,3.4),(.2,5.4,6),(.1,8.9,10))))
b=.5
Cs=[[57,60,64,67],[53,57,60,64],[60,64,67,71],[55,59,62,66]]  # Am7 Fmaj7 Cmaj7 G
root=[33,29,36,31]
# --- 0-3.75 open: a bounce and four notes
for t,m in((.5,57),(1.0,69),(1.5,72),(2.0,76),(2.3,64),(2.5,60)):
    g=.9 if t<2.2 else .35; add('foley',t,bonk(m-12),.55*g); add('music',t,marimba(m),.55*g,(t-1.2)*.3)
add('music',2.0,chord([57,64,69,72,76],1.9,2600,.01,1.3),.34); add('drum',.5,kick(),.7); add('drum',2.0,kick(),.9)
for t in(2.75,3.0,3.25,3.5): add('drum',t,shaker(),.35)
add('fx',3.1,whoosh(.95,.85),.55)
# --- 4-9.75 grind
def land(i): return 4+.5*i if i<5 else 6+.25*(i-4) if i<13 else 8+.125*(i-12)
sc=[57,60,64,67,69,72,76,79]
for i in range(25):
    t=land(i); m=sc[i%8]+(i//8)*2; fat=i/24
    add('foley',t,bonk(m-12-int(fat*5)),.5,(-1)**i*.25); add('music',t,marimba(m,.5,1+fat),.42,(-1)**i*.3)
    add('fx',t+.02,ding([84,88,83,91][i%4]-(i%3)),.10+.09*fat,(-1)**i*.6)   # notification pings pile up
for k in range(int(5.5/b)):
    t=4+k*b; bar=int((t-4)//2)
    add('drum',t,kick(),.85)
    if k%2==1: add('drum',t,clap(),.42)
    add('bass',t+.25,bass(root[bar%4]+12,.24),.42); add('bass',t,bass(root[bar%4],.24),.4)
    for q in range(4 if t<8 else 8): add('drum',t+q*b/(4 if t<8 else 8),hat(.03 if q%2==0 else .05),.16+.05*(q%2))
    if k%4==0: add('music',t,chord(Cs[bar%4],1.9,1500+700*bar,.01,1.6),.30)
t=T(3.4);r=(t/3.4); sw=np.sin(2*np.pi*np.cumsum(hz(57)*2**(r*1.6))/SR)*r**2*.16+filt(rng.standard_normal(len(t)),'highpass',2500)*r**3*.16
add('fx',6.2,fade(sw,.01,.004),.8)
# --- 9.6-13 exhausted: everything stops
t=T(.9);f=hz(64)*2**(-t*3.0);add('fx',9.62,fade(np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*2.5)),.32)
add('drum',10.05,boom(2.2,38),.62)
for t0,m in((10.12,45),(10.25,48),(10.5,52),(10.75,55)): add('music',t0,marimba(m,.9,.4),.38)
for t0,m in((11.55,43),(11.8,40)): add('music',t0,marimba(m,1.,.3),.45)
add('foley',12.0,bonk(33),.9); add('drum',12.0,boom(1.0,34),.35); add('foley',12.22,bonk(30),.25)
# --- 13-18 the field
pt=T(2.1);pad=chord([45,52,57,59,64],2.1,900,.3,.2);add('music',13.0,pad,.36)
for k in range(32): add('fx',13+k*.0625,marimba(81+[0,3,7,10][k%4]-(k%5)*2,.12,.3),.07,np.sin(k*1.7)*.8)
add('foley',13.5,bonk(45),.3);add('foley',14.0,bonk(48),.45)
add('fx',13.55,whoosh(1.45,.985,200,9000),.85)
add('drum',15.0,boom(2.6,42),1.15);add('drum',15.0,clap(),.4);add('fx',15.0,whoosh(1.5,.08,200,5000),.8)
add('music',15.0,chord([33,45,57,64,69,72,76],3.0,3200,.004,.9),.52)
for k in range(22): u=(k/22)**.8;add('fx',15.06+u*1.24,marimba(96-k*2,.1,.2),.13*(1-.5*u),np.sin(k*2.1)*.7)
for t0,m in((16.5,69),(16.75,72),(17.0,76)): add('music',t0,bell(m,2.),.27,(t0-16.75)*1.6); add('drum',t0,kick(),.75);add('foley',t0,marimba(m),.4)
add('fx',17.35,whoosh(.68,.95),.4)
# --- 18-22.5 three findings
for q,(t0,c,r0) in enumerate(((18.0,[57,64,67,71,76],33),(19.5,[53,60,64,67,72],29),(21.0,[52,59,62,68,74],28))):
    add('drum',t0,boom(1.3,46),.78);add('drum',t0,clap(),.34);add('music',t0,chord(c,1.5,3400,.004,1.9),.46);add('bass',t0,bass(r0,.9),.55)
    add('foley',t0,marimba(c[-1]),.5);add('foley',t0+.3,bonk(c[0]),.3);add('music',t0+.3,marimba(c[-1]+3,.4),.2)
    for k in range(1,6): add('drum',t0+k*.25,shaker(),.22)
    if q<2: add('fx',t0+.93,whoosh(.6,.72),.5,)
    for k in(.75,1.0): add('drum',t0+k,kick(),.42)
add('fx',21.95,whoosh(1.05,.97,250,9000),.7)
# --- 22.5-25 decide once
for t0,m in((23.0,72),(23.5,76),(24.0,79)): add('foley',t0,bonk(m-12),.55);add('music',t0,marimba(m),.6);add('drum',t0,kick(),.9)
add('music',23.0,chord([53,60,65,69,72],1.0,2600,.005,1.8),.34);add('music',24.0,chord([55,62,67,71,74,79],1.2,3200,.005,1.1),.42)
add('foley',24.25,bonk(67),.25)
for t0 in(24.5,24.625,24.75,24.8125,24.875,24.9375): add('drum',t0,clap(),.2+.35*(t0-24.5))
add('fx',24.2,whoosh(.82,.97,300,10000),.7)
# --- 25-28 let it rip: full groove, a gate every 1/8
add('drum',25.0,boom(1.4,46),.8);add('fx',25.0,whoosh(1.2,.05,300,9000),.5)
arp=[69,72,76,81,79,76,72,76]
for k in range(24):
    t0=25+k*.125; bar=int(k//8); c=[[57,60,64,69],[53,57,60,65],[55,59,62,67]][bar]
    add('music',t0,marimba(arp[k%8]+[0,-4,-2][bar],.35,1.2),.36,np.sin(k*.9)*.5)
    add('fx',t0,whoosh(.17,.5,500,5000),.24,(-1)**k*.7); add('drum',t0,hat(.03 if k%4 else .07),.2)
    if k%4==0: add('drum',t0,kick(),.95)
    if k%8==4: add('drum',t0,clap(),.5)
    if k%2==1: add('bass',t0,bass([33,29,31][bar]+12*(k%4==3),.14),.55)
    if k%8==0: add('music',t0,chord([m+12 for m in c]+[c[0]],1.0,4500,.004,1.4),.50)
add('fx',27.2,whoosh(.85,.96,300,11000),.65)
# --- 28-33 close
for t0,m in((28.5,69),(29.0,72),(29.25,74),(29.5,76)): add('foley',t0,bonk(m-12),.5);add('music',t0,marimba(m,.9),.62);add('drum',t0,kick(),.6)
add('foley',30.0,bonk(60),.6);add('drum',30.0,boom(2.0,44),.62);add('music',30.0,marimba(81,1.2),.6);add('music',30.0,bell(81,3.),.16)
add('music',30.0,chord([45,52,57,60,64,67,71,76],3.0,2600,.006,1.0),.50);add('foley',30.28,bonk(64),.22);add('foley',30.46,bonk(62),.09)
# --- mix: kick ducks music and bass, one small room, gentle glue
kd=np.abs(bus['drum']).max(1); e=np.zeros(N); a=np.exp(-1/(SR*.11)); from scipy.signal import lfilter
pk=np.maximum.reduceat(kd,np.arange(0,N,48)); y=0; o=[]
for p in pk: y=max(p,y*np.exp(-48/(SR*.10))); o.append(y)
duck=1-.45*np.clip(np.interp(np.arange(N),np.arange(len(o))*48,o),0,1)
bus['music']*=duck[:,None]; bus['bass']*=duck[:,None]
def room(d,dec,lo):
    t=T(d);n=rng.standard_normal((len(t),2))*np.exp(-t*dec)[:,None];n[:int(.012*SR)]=0;n=filt(filt(n,'lowpass',lo),'highpass',250);return n/np.sqrt((n**2).sum(0))
ir=room(1.6,4.2,6500); send=bus['music']*.55+bus['foley']*.35+bus['fx']*.35+filt(bus['drum'],'highpass',500)*.18
wet=np.stack([fftconvolve(send[:,c],ir[:,c])[:N] for c in(0,1)],1)
mix=sum(bus.values())+wet*.42; mix=filt(mix,'highpass',28)
mix=mix+1.5*filt(mix,'highpass',1300,1)-.22*filt(mix,'lowpass',90,1)   # air up, sub down
mid=mix.mean(1,keepdims=True); side=filt(mix-mid,'highpass',180); mix=mid+side*1.6
mix[int(9.62*SR):int(10.05*SR)]*=np.linspace(1,.55,int(10.05*SR)-int(9.62*SR))[:,None]
mix=np.tanh(mix*.95)/.95; k=int(1.0*SR); mix[-k:]*=np.cos(np.linspace(0,np.pi/2,k))[:,None]
mix*=10**(-5.2/20)/np.abs(mix).max()
wavfile.write(sys.argv[1],SR,(mix*32767).astype(np.int16)); print('ok',mix.shape)
