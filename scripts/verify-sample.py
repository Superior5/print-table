"""Validate the provided PDF with explicitly synthetic attendance; never infer live attendance."""
from pathlib import Path
import sys,json,hashlib,os
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'python'))
from engine import Engine,name_key
from pypdf import PdfReader
import pypdfium2 as pdfium
root=Path(__file__).resolve().parents[1];output=root/'output/pdf';output.mkdir(parents=True,exist_ok=True)
(root/'tmp/pdfs').mkdir(parents=True,exist_ok=True)
source=Path(sys.argv[1]) if len(sys.argv)>1 else Path(os.environ.get('JOURNAL_SAMPLE_PDF','tmp/sample.pdf'))
before=hashlib.sha256(source.read_bytes()).hexdigest();engine=Engine();info=engine.inspect(str(source),'ИВТ-25-э','IT-практикум');assert info['matches']==[12]
analysis=engine.analyze(info['matches'][0]);g=analysis['geometry'];rows=[r for r in g['rows'] if r['label']];assert len(rows)==26;assert len(g['columns'])-1==22
# Synthetic 9-date marks for geometry and export checks; these are not website records.
dates=['2026-09-24','2026-10-01','2026-10-08','2026-10-15','2026-10-22','2026-10-29','2026-11-12','2026-11-26','2026-12-03'];students=[];matches=[];counts={'present':0,'absent':0,'empty':0};i=0
for n,row in enumerate(rows):
 entries=[]
 for d in dates:
  mark='present' if i<137 else 'absent' if i<228 else None;i+=1;counts[mark or 'empty']+=1
  entries.append({'date':d,'attendance':mark,'rawAttendance':{'present':'*','absent':'Н',None:None}[mark],'score':0 if mark else None,'rawScore':'0' if mark else None})
 students.append({'number':n+1,'fullName':row['label'],'entries':entries});matches.append({'student':n,'row':row['id'],'status':'matched','candidates':[row['id']]})
data={'schemaVersion':1,'source':'brs-dom','capturedAt':'2026-12-03T12:00:00Z','group':'ИВТ-25-э','discipline':'IT-практикум','dates':[{'date':d,'lessonType':'Практ.'} for d in dates],'students':students}
request={'data':data,'page':12,'geometry':g,'matches':matches,'dates':dates,'style':{'writeDates':True,'addScores':False,'style':'careful','ink':1,'presentSymbol':'.','absentSymbol':'н'},'shiftX':0,'shiftY':0}
for mode,count in [('page',1),('full',21),('layer',1),('calibration',1)]:
 p=output/f'verification-synthetic-{mode}.pdf';engine.export(request,mode,str(p));reader=PdfReader(p);assert len(reader.pages)==count
 if mode=='layer':
  text=reader.pages[0].extract_text();assert all(row['label'] not in text for row in rows) and 'ФИО' not in text
  assert '/XObject' not in reader.pages[0]['/Resources']
 if mode=='full':
  original=PdfReader(source)
  for n in range(21):
   if n!=11:assert original.pages[n].get_contents().get_data()==reader.pages[n].get_contents().get_data()
engine.export(request,'layer',str(output/'repeat.pdf'));assert (output/'repeat.pdf').read_bytes()==(output/'verification-synthetic-layer.pdf').read_bytes();(output/'repeat.pdf').unlink()
assert before==hashlib.sha256(source.read_bytes()).hexdigest()
doc=pdfium.PdfDocument(str(output/'verification-synthetic-page.pdf'));im=doc[0].render(scale=2).to_pil();im.save(root/'tmp/pdfs/filled.png');im.crop((int(g['columns'][0]*2)-10,int(g['headerTop']*2)-10,int(g['columns'][9]*2)+10,int(rows[8]['bottom']*2)+10)).resize((1000,1000)).save(root/'tmp/pdfs/detail.png')
(root/'tmp/sample-data.json').write_text(json.dumps(data,ensure_ascii=False,indent=2));(root/'tmp/sample-request.json').write_text(json.dumps(request,ensure_ascii=False,indent=2))
from PIL import ImageChops
original_doc=pdfium.PdfDocument(str(source));original_image=original_doc[11].render(scale=2).to_pil()
original_image.save(root/'tmp/pdfs/original.png')
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
scan=canvas.Canvas(str(root/'tmp/scanned.pdf'),pagesize=(595,842));scan.drawImage(ImageReader(original_image),0,0,width=595,height=842);scan.showPage();scan.save()
blank_checked=0
for m in matches:
 row=next(row for row in rows if row['id']==m['row']);entries={e['date']:e for e in students[m['student']]['entries']}
 for col,d in enumerate(dates):
  if entries[d]['attendance'] is None:
   bounds=(int((g['columns'][col]+1.5)*2),int((row['top']+1.5)*2),int((g['columns'][col+1]-1.5)*2),int((row['bottom']-1.5)*2))
   assert ImageChops.difference(original_image.crop(bounds),im.crop(bounds)).getbbox() is None
   blank_checked+=1
assert blank_checked==6
report={'pdf':str(source),'matchedPage':12,'students':len(rows),'dateColumns':len(g['columns'])-1,'syntheticCounts':counts,'pageCount':1,'fullCount':21,'layerCount':1,'deterministic':True,'blankCellsUnchanged':blank_checked,'unchangedSource':True,'attendanceSource':'synthetic, not a capture of the live website'}
(root/'output/verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2));print(json.dumps(report,ensure_ascii=False,indent=2))
