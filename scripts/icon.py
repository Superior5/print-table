from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import subprocess
root=Path(__file__).resolve().parents[1];out=root/'build/icon.iconset';out.mkdir(parents=True,exist_ok=True)
im=Image.new('RGBA',(1024,1024),(0,0,0,0));d=ImageDraw.Draw(im);d.rounded_rectangle((45,45,979,979),radius=220,fill='#2d654f');d.rounded_rectangle((65,65,959,959),radius=200,outline='#75a286',width=3)
font=ImageFont.truetype(str(root/'python/assets/Caveat.ttf'),820);box=d.textbbox((0,0),'ж',font=font);d.text(((1024-(box[2]-box[0]))/2-box[0],(1024-(box[3]-box[1]))/2-box[1]-35),'ж',font=font,fill='#f8f7ed')
for n in [16,32,128,256,512]:
 im.resize((n,n),Image.Resampling.LANCZOS).save(out/f'icon_{n}x{n}.png');im.resize((n*2,n*2),Image.Resampling.LANCZOS).save(out/f'icon_{n}x{n}@2x.png')
im.save(root/'build/app.icns',format='ICNS',sizes=[(16,16),(32,32),(64,64),(128,128),(256,256),(512,512),(1024,1024)])
