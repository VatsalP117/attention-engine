import base64,re
s=open('concept.src.html').read()
s=re.sub(r'@@(\w+)@@',lambda m:base64.b64encode(open(m[1]+'.woff2','rb').read()).decode(),s)
open('../prototype.html','w').write(s);print(len(s))
