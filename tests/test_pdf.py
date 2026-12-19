import unittest,sys,tempfile,os,copy,hashlib
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'python'))
from engine import Engine,validate_data,name_key
from pypdf import PdfReader
from reportlab.pdfgen import canvas
import pypdfium2 as pdfium

class PdfTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory();cls.base=Path(cls.tmp.name);cls.pdf=cls.base/'source.pdf'
  # A separate, non-sample geometry proves no page number or coordinate constants.
  from reportlab.pdfbase import pdfmetrics
  c=canvas.Canvas(str(cls.pdf),pagesize=(450,650),invariant=1)
  for i in range(3):
   c.setFont('JournalHand',14);c.drawString(40,610,'Другая группа' if i!=1 else 'ТЕСТ-1 - Математика')
   if i==1:
    c.setFont('JournalHand',10);c.drawString(60,540,'ФИО студента')
    for x in [30,50,180,210,240,270]:c.line(x,460,x,560)
    for top in [90,120,140,160,180,190]:c.line(30,650-top,270,650-top)
    for n,name in enumerate(['Иванов И. П.','Петров П. С.','Сидоров А. В.'],1):c.drawString(34,650-(120+(n-1)*20)-14,str(n));c.drawString(55,650-(120+(n-1)*20)-14,name)
   c.showPage()
  c.save();cls.engine=Engine();cls.info=cls.engine.inspect(str(cls.pdf),'ТЕСТ-1','Математика')
 @classmethod
 def tearDownClass(cls):cls.tmp.cleanup()
 def request(self):
  dates=['2026-09-24','2026-10-01','2026-10-08'];symbols=['*','Н',None]
  data={'schemaVersion':1,'source':'brs-dom','capturedAt':'2026-12-03T12:00:00Z','group':'ТЕСТ-1','discipline':'Математика','dates':[{'date':d,'lessonType':'Практ.'} for d in dates],'students':[{'number':1,'fullName':'Иванов Иван Петрович','entries':[{'date':d,'attendance':['present','absent',None][i],'rawAttendance':symbols[i],'score':0 if i<2 else None,'rawScore':'0' if i<2 else None} for i,d in enumerate(dates)]}]}
  geometry={'width':450,'height':650,'columns':[180,210,240,270],'headerTop':90,'headerBottom':120,'rows':[{'id':1,'label':'Иванов И. П.','top':120,'bottom':140}],'dateRotation':90,'fingerprint':'test','source':'auto'}
  return {'data':data,'page':2,'geometry':geometry,'matches':[{'student':0,'row':1,'status':'matched','candidates':[1]}],'dates':dates,'style':{'writeDates':True,'addScores':False,'style':'careful','ink':1,'presentSymbol':'.','absentSymbol':'н'},'shiftX':0,'shiftY':0}
 def test_same_day_columns_and_independent_selection(self):
  r=self.request();student=r['data']['students'][0]
  for i,(header,entry) in enumerate(zip(r['data']['dates'],student['entries']),1):
   header.update(date='2026-11-20',lessonNumber=i);entry.update(date='2026-11-20',lessonNumber=i)
  student['entries'][1].update(score=7,rawScore='7')
  student['entries'].reverse()
  r['style'].update(addScores=True,presentSymbol='P',absentSymbol='A')
  r['dates']=['2026-11-20#003','2026-11-20#002','2026-11-20#001']
  def render():
   out=self.base/'lessons.pdf';self.engine.export(r,'layer',str(out))
   return PdfReader(out).pages[0].extract_text().split()
  self.assertEqual(render(),['20.11.2026']*3+['P','A','7'])
  r['dates']=['2026-11-20#002']
  self.assertEqual(render(),['20.11.2026','A','7'])
  r['dates']=['2026-11-20#003']
  self.assertEqual(render(),['20.11.2026'])
  r['dates']=['2026-11-20#004']
  with self.assertRaises(ValueError):render()
  student['entries'][0]['lessonNumber']=2
  with self.assertRaises(ValueError):validate_data(r['data'])
 def test_dynamic_page_search(self):self.assertEqual(self.info['matches'],[2]);self.assertEqual(len(self.info['pages']),3)
 def test_exports_and_determinism(self):
  r=self.request()
  for mode,count in [('page',1),('full',3),('layer',1)]:
   out=self.base/(mode+'.pdf');self.engine.export(r,mode,str(out));pdf=PdfReader(out);self.assertEqual(len(pdf.pages),count)
   if mode=='layer':self.assertNotIn('Иванов',pdf.pages[0].extract_text());self.assertNotIn('ФИО',pdf.pages[0].extract_text());self.assertNotIn('/XObject',pdf.pages[0]['/Resources'])
  a=self.base/'a.pdf';b=self.base/'b.pdf';self.engine.export(r,'layer',str(a));self.engine.export(r,'layer',str(b));self.assertEqual(a.read_bytes(),b.read_bytes())
  original=PdfReader(self.pdf);full=PdfReader(self.base/'full.pdf');self.assertEqual(original.pages[0].get_contents().get_data(),full.pages[0].get_contents().get_data());self.assertEqual(original.pages[2].get_contents().get_data(),full.pages[2].get_contents().get_data())
 def test_bad_match_and_overflow_blocked(self):
  r=self.request();r['matches'][0]['row']=None
  with self.assertRaises(ValueError):self.engine.export(r,'page',str(self.base/'no.pdf'))
  r=self.request();r['geometry']['columns']=[180,210]
  with self.assertRaises(ValueError):self.engine.export(r,'page',str(self.base/'no.pdf'))
  r=self.request();r['geometry']['rows'][0]['label']='Другой А. А.'
  with self.assertRaises(ValueError):self.engine.export(r,'page',str(self.base/'no.pdf'))
 def test_null_zero_and_custom_symbols(self):
  r=self.request();validate_data(r['data']);r['style']['addScores']=True
  self.engine.export(r,'layer',str(self.base/'zero.pdf'));r['style']['addScores']=False;self.engine.export(r,'layer',str(self.base/'no-score.pdf'));self.assertEqual((self.base/'zero.pdf').read_bytes(),(self.base/'no-score.pdf').read_bytes())
 def test_replaced_pdf_invalidates_old_request(self):
  r=self.request();r['sourceGeneration']=self.engine.generation-1
  with self.assertRaises(ValueError):self.engine.export(r,'page',str(self.base/'stale.pdf'))
  with self.assertRaises(ValueError):self.engine.inspect(str(self.base/'does-not-exist.pdf'),'ТЕСТ-1','Математика')
  self.assertEqual(self.engine.search('ТЕСТ-1','Математика')['matches'],[2])
 def test_calibration_single_page(self):
  r=self.request();self.engine.export(r,'calibration',str(self.base/'cal.pdf'));self.assertEqual(len(PdfReader(self.base/'cal.pdf').pages),1)

if __name__=='__main__':unittest.main()
