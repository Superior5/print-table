"""Local JSON-lines PDF worker. No network access, no user-data persistence."""
from __future__ import annotations
import sys, json, io, re, math, hashlib, random, copy, os, struct
from pathlib import Path
from datetime import date
from collections import Counter
import pdfplumber
import pypdfium2 as pdfium
from pypdf import PdfReader, PdfWriter, Transformation
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

ASSETS = Path(__file__).resolve().parent / 'assets'
pdfmetrics.registerFont(TTFont('JournalHand', str(ASSETS/'Caveat.ttf')))
MM = 72/25.4

def normalise(s):
    return re.sub(r'\s+', ' ', re.sub('[‐‑‒–—−]', '-', s).replace('ё','е').replace('Ё','Е')).strip().lower()

def compact(s): return re.sub(r'\s+', '', normalise(s))
def name_key(s):
    parts=normalise(s).replace('.', ' ').split()
    return (parts[0], ''.join(x[0] for x in parts[1:3])) if len(parts)>1 else None

def cluster(values, tolerance=.85):
    groups=[]
    for v in sorted(values):
        if groups and abs(v-sum(groups[-1])/len(groups[-1]))<tolerance: groups[-1].append(v)
        else: groups.append([v])
    return [sum(g)/len(g) for g in groups]

def lesson_key(item):
    if 'lessonNumber' not in item:
        return item['date']
    number=item['lessonNumber']
    if type(number) is not int or not 1<=number<=400:
        raise ValueError('Некорректный номер пары.')
    return f"{item['date']}#{number:03d}"

def validate_data(data):
    if data.get('schemaVersion')!=1 or data.get('source')!='brs-dom': raise ValueError('Неподдерживаемая версия данных. Обновите расширение.')
    if not data.get('group','').strip() or not data.get('discipline','').strip(): raise ValueError('Укажите группу и дисциплину.')
    headers=data['dates']
    if not 1<=len(headers)<=400: raise ValueError('Некорректное число пар.')
    counts=Counter(d['date'] for d in headers)
    dates=set()
    for d in headers:
        day=d['date']
        if date.fromisoformat(day).isoformat()!=day: raise ValueError('Некорректная дата.')
        key=lesson_key(d)
        if key in dates or (counts[day]>1 and 'lessonNumber' not in d) or d.get('lessonNumber',1)>counts[day]:
            raise ValueError('Проверьте номера пар за '+day)
        dates.add(key)
    names=set(); numbers=set()
    if not 1<=len(data['students'])<=1000: raise ValueError('Некорректное число студентов.')
    for s in data['students']:
        key=normalise(s['fullName']); n=s['number']
        if not key or key in names or n in numbers: raise ValueError('Повтор студента или номера.')
        names.add(key);numbers.add(n)
        entries=s['entries']
        if len(entries)!=len(dates) or {lesson_key(e) for e in entries}!=dates: raise ValueError('Набор пар студента не совпадает с заголовками.')
        for e in entries:
            raw=(e.get('rawAttendance') or '').strip().lower()
            expected={'*':'present','н':'absent','':None}.get(raw,'invalid')
            if expected=='invalid' or e.get('attendance')!=expected: raise ValueError('Отметка не соответствует исходному символу.')
            if e['score'] is not None and (isinstance(e['score'],bool) or not isinstance(e['score'],(int,float)) or not math.isfinite(e['score'])): raise ValueError('Некорректный балл.')

class Engine:
    def __init__(self): self.path=None;self.pages=[];self.cache={};self.generation=0
    def inspect(self,path,group='',discipline=''):
        try: doc=pdfium.PdfDocument(path)
        except Exception as e: raise ValueError('PDF не открывается. Проверьте файл и снимите защиту паролем.') from e
        pages=[]
        for i in range(len(doc)):
            p=doc[i];tp=p.get_textpage();t=tp.get_text_range();tp.close()
            # PDFium sometimes inserts a linebreak between every glyph. Match a compact form.
            pages.append({'page':i+1,'title':re.sub(r'\s+',' ',t[:250]).strip(), 'hasText':bool(t.strip()),'width':p.get_width(),'height':p.get_height(),'_text':t})
            p.close()
        doc.close()
        self.path=path;self.pages=pages;self.cache={};self.generation+=1
        return self.search(group,discipline)
    def search(self,group,discipline):
        matches=[p['page'] for p in self.pages if compact(group) and compact(discipline) and compact(group) in compact(p['_text']) and compact(discipline) in compact(p['_text'])]
        return {'pages':[{k:v for k,v in p.items() if not k.startswith('_')} for p in self.pages], 'matches':matches}
    def analyze(self,page):
        if page in self.cache:return self.cache[page]
        if not 1<=page<=len(self.pages):raise ValueError('Выберите существующую страницу.')
        with pdfplumber.open(self.path) as doc:
            p=doc.pages[page-1];words=p.extract_words(x_tolerance=1.2,y_tolerance=2)
            fio=next((w for w in words if normalise(w['text'])=='фио'),None)
            if not fio:
                result={'geometry':None,'rows':[],'warning':'Не найдена текстовая таблица с ФИО. Для скана или другого бланка выполните ручную калибровку и подтвердите каждое ФИО.'};self.cache[page]=result;return result
            edges=[e for e in p.edges if not (e['orientation']=='v' and e['height']>p.height*.85)]
            # Rectangle edges include the coloured cells and thin filled grid strokes.
            number_words=[w for w in words if re.fullmatch(r'\d{1,3}',w['text']) and w['x1']<fio['x0'] and w['top']>fio['bottom']]
            if len(number_words)<2: return {'geometry':None,'rows':[],'warning':'Не удалось определить строки. Выполните ручную калибровку.'}
            cy=(number_words[0]['top']+number_words[0]['bottom'])/2
            vx=cluster([e['x0'] for e in edges if e['orientation']=='v' and e['top']<cy<e['bottom']])
            anchor=(fio['x0']+fio['x1'])/2
            name_left=max((x for x in vx if x<anchor),default=0)
            name_right=min((x for x in vx if x>anchor),default=p.width)
            columns=[x for x in vx if x>=name_right-.8]
            hy=cluster([e['top'] for e in edges if e['orientation']=='h' and e['x0']<=name_right+3 and e['x1']>=name_right+8])
            rows=[]
            for w in number_words:
                center=(w['top']+w['bottom'])/2
                top=max((y for y in hy if y<center),default=None);bottom=min((y for y in hy if y>center),default=None)
                if top is None or bottom is None:continue
                label=' '.join(x['text'] for x in words if name_left<x['x0']<name_right and abs((x['top']+x['bottom'])/2-center)<3)
                rows.append({'id':int(w['text']),'label':label,'top':top,'bottom':bottom})
            rows.sort(key=lambda r:r['top'])
            if len(columns)<2 or not rows or len(set(r['id'] for r in rows))!=len(rows):return {'geometry':None,'rows':rows,'warning':'Сетка не распознана уверенно. Выполните ручную калибровку.'}
            first_top=rows[0]['top'];header_bottom=first_top
            header_top=max((y for y in hy if y<first_top-rows[0]['bottom']+first_top),default=first_top-50)
            # Identify the connected tall header cell immediately above the first row.
            header_v=[e for e in edges if e['orientation']=='v' and abs(e['x0']-columns[0])<1 and e['bottom']<=first_top+1 and e['bottom']>first_top-2 and e['bottom']-e['top']>15]
            if header_v:header_top=min(e['top'] for e in header_v)
            rotated=[c for c in p.chars if columns[0]<c['x0']<columns[-1] and header_top<c['top']<header_bottom and not c['upright']]
            templates=[]
            for left,right in zip(columns,columns[1:]):
                chars=[c for c in rotated if left<c['x0']<right];slashes=sorted([c for c in chars if c['text']=='/'],key=lambda c:c['top'],reverse=True)
                year=''.join(c['text'] for c in sorted(chars,key=lambda c:c['top'],reverse=True) if c['text'].isdigit())
                if len(slashes)==2 and len(year)==4:
                    low,high=slashes
                    year_chars=[c for c in chars if c['text'].isdigit()]
                    center_x=(min(c['x0'] for c in year_chars)+max(c['x1'] for c in year_chars))/2
                    templates.append({'year':year,'dayTop':low['bottom']+.45,'dayBottom':header_bottom-1,'monthTop':high['bottom']+.45,'monthBottom':low['top']-.45,'textCenterX':center_x})
                else: templates.append(None)
            # Fingerprint includes only geometric structure, never names or source text.
            structure={'width':p.width,'height':p.height,'columns':[round(x,1) for x in columns],'rows':[[round(r['top'],1),round(r['bottom'],1)] for r in rows],'header':[round(header_top,1),round(header_bottom,1)]}
            fp=hashlib.sha256(json.dumps(structure,sort_keys=True).encode()).hexdigest()[:24]
            geom={'width':p.width,'height':p.height,'columns':columns,'rows':rows,'headerTop':header_top,'headerBottom':header_bottom,'dateRotation':90 if rotated else 0,'fingerprint':fp,'source':'auto','dateTemplates':templates}
            result={'geometry':geom,'rows':rows};self.cache[page]=result;return result

    def validate_request(self,r):
        validate_data(r['data']);g=r['geometry'];page=r['page']
        if 'sourceGeneration' in r and r['sourceGeneration']!=self.generation:raise ValueError('Исходный PDF изменился. Выберите страницу и повторите сверку.')
        if not 1<=page<=len(self.pages):raise ValueError('Выберите страницу PDF.')
        source=self.pages[page-1]
        if abs(source['width']-g['width'])>1 or abs(source['height']-g['height'])>1:raise ValueError('Разметка относится к другому формату страницы.')
        cols=g['columns'];rows=g['rows']
        if len(cols)<2 or any(not math.isfinite(x) or x<0 or x>g['width'] for x in cols) or any(b-a<3 for a,b in zip(cols,cols[1:])):raise ValueError('Неверные границы столбцов. Повторите калибровку.')
        if not (0<=g['headerTop']<g['headerBottom']<=g['height']):raise ValueError('Некорректная область дат.')
        if any(not (0<=x['top']<x['bottom']<=g['height']) for x in rows):raise ValueError('Некорректная разметка строк.')
        if len({x['id'] for x in rows})!=len(rows):raise ValueError('Повтор строки в разметке.')
        ordered=sorted(rows,key=lambda x:x['top'])
        if any(a['bottom']>b['top']+.2 for a,b in zip(ordered,ordered[1:])):raise ValueError('Строки разметки пересекаются.')
        if rows and g['headerBottom']>min(x['top'] for x in rows)+.2:raise ValueError('Область дат пересекает строки студентов.')
        dates=r['dates']
        if not dates or len(dates)!=len(set(dates)) or len(dates)>len(cols)-1:raise ValueError('Проверьте выбор пар и количество столбцов.')
        if not set(dates).issubset(lesson_key(x) for x in r['data']['dates']):raise ValueError('Выбрана неизвестная пара.')
        matches=r['matches'];used=set();students=set();rowids={x['id'] for x in rows}
        if len(matches)!=len(r['data']['students']):raise ValueError('Не все студенты сверены.')
        for m in matches:
            if m['student'] in students or not 0<=m['student']<len(matches):raise ValueError('Ошибка списка соответствий.')
            students.add(m['student'])
            if m.get('row') not in rowids or m.get('status') not in ('matched','manual') or m['row'] in used:raise ValueError('Есть несверенные или повторно назначенные строки. Подтвердите каждое ФИО.')
            used.add(m['row'])
            if m['status']=='matched':
                row=next(x for x in rows if x['id']==m['row'])
                if not name_key(row['label']) or name_key(row['label'])!=name_key(r['data']['students'][m['student']]['fullName']):raise ValueError('ФИО не совпадает. Подтвердите соответствие вручную.')
        for i,t in enumerate(g.get('dateTemplates') or []):
            if t and (i>=len(cols)-1 or not (g['headerTop']<=t['dayTop']<t['dayBottom']<=g['headerBottom']) or not (g['headerTop']<=t['monthTop']<t['monthBottom']<=g['headerBottom'])):raise ValueError('Область вписывания дат выходит за заголовок. Повторите калибровку.')
        if abs(r.get('shiftX',0))>20 or abs(r.get('shiftY',0))>20:raise ValueError('Сдвиг не должен превышать 20 мм.')

    def export(self,r,mode,output):
        if mode not in ('page','full','layer','calibration'):raise ValueError('Неизвестный вид экспорта.')
        if mode!='calibration':self.validate_request(r)
        g=r['geometry'];buf=io.BytesIO();c=canvas.Canvas(buf,pagesize=(g['width'],g['height']),invariant=1,pageCompression=1)
        c.translate(r.get('shiftX',0)*MM, -r.get('shiftY',0)*MM)
        if mode=='calibration':
            c.setStrokeColorRGB(0,0,0);c.setLineWidth(.5)
            for x,y in [(25*MM,25*MM),(g['width']-25*MM,25*MM),(25*MM,g['height']-25*MM),(g['width']-25*MM,g['height']-25*MM)]:
                c.line(x-6,y,x+6,y);c.line(x,y-6,x,y+6)
            c.setFont('JournalHand',15);c.drawString(25*MM,g['height']/2,'Калибровка • 100% • одна сторона');c.setFont('JournalHand',11);c.drawString(25*MM,g['height']/2-20,'Центры крестов: 25 мм от каждого края.');c.line(25*MM,50*MM,125*MM,50*MM);c.drawString(25*MM,55*MM,'Контрольный отрезок: 100 мм')
        else:
            style=r['style'];dates=sorted(r['dates']);columns=g['columns'];rowmap={x['id']:x for x in g['rows']}
            date_templates=g.get('dateTemplates') or []
            if g.get('source')=='profile' and date_templates:
                automatic=self.analyze(r['page']).get('geometry')
                if automatic and automatic['fingerprint']==g['fingerprint']:
                    date_templates=automatic.get('dateTemplates') or date_templates
            if style['writeDates']:
                for index,d in enumerate(dates):
                    left,right=columns[index:index+2];template=date_templates[index] if index<len(date_templates) else None
                    year,month,day=d.split('#')[0].split('-')
                    if template:
                        if template['year']!=year:raise ValueError(f'В заголовке бланка напечатан {template["year"]} год, а дата относится к {year}. Выключите «Вписать даты» или выберите бланк нужного года.')
                        draw_date_component(c,day,(left,template['dayTop'],right,template['dayBottom']),g['height'],d+'day',style,template.get('textCenterX',left+(right-left)*.34))
                        draw_date_component(c,month,(left,template['monthTop'],right,template['monthBottom']),g['height'],d+'month',style,template.get('textCenterX',left+(right-left)*.34))
                    else: draw_text(c,f'{day}.{month}.{year}',(left,g['headerTop'],right,g['headerBottom']),g['height'],d,style,g['dateRotation'])
            for m in r['matches']:
                student=r['data']['students'][m['student']];row=rowmap[m['row']];entries={lesson_key(e):e for e in student['entries']}
                for index,d in enumerate(dates):
                    e=entries[d];left,right=columns[index:index+2];box=(left,row['top'],right,row['bottom']);seed=normalise(student['fullName'])+'|'+d
                    mark=style['presentSymbol'] if e['attendance']=='present' else style['absentSymbol'] if e['attendance']=='absent' else None
                    score=e['score'] if style['addScores'] and e['score'] not in (0,None) else None
                    if mark is not None:
                        markbox=(left,row['top'],left+(right-left)*.52,row['bottom']) if score is not None else box
                        if mark in ('.','н'): draw_mark(c,mark,markbox,g['height'],seed,style)
                        else: draw_text(c,mark,markbox,g['height'],seed,style)
                    if score is not None:
                        scorebox=(left+(right-left)*.51,row['top'],right,row['bottom']) if mark else box
                        draw_text(c,f'{score:g}',scorebox,g['height'],seed+'score',style)
        c.showPage();c.save();buf.seek(0)
        layer=PdfReader(buf).pages[0];writer=PdfWriter()
        if mode in ('layer','calibration'):writer.add_page(layer)
        else:
            reader=PdfReader(self.path)
            indices=range(len(reader.pages)) if mode=='full' else [r['page']-1]
            for i in indices:
                p=writer.add_page(reader.pages[i])
                if i==r['page']-1:
                    if p.rotation:p.transfer_rotation_to_content()
                    p.merge_page(layer)
        # PrintScaling is a PDF viewer preference; system drivers must also use actual size.
        from pypdf.generic import DictionaryObject,NameObject
        writer._root_object[NameObject('/ViewerPreferences')]=DictionaryObject({NameObject('/PrintScaling'):NameObject('/None'),NameObject('/Duplex'):NameObject('/Simplex')})
        with open(output,'wb') as out:writer.write(out)
        return {'pages':len(writer.pages),'bytes':Path(output).stat().st_size}

def rng_for(seed):return random.Random(int.from_bytes(hashlib.sha256(seed.encode()).digest()[:8],'big'))
def clip(c,box,height):
    l,t,r,b=box;p=c.beginPath();p.rect(l+1,height-b+1,max(0,r-l-2),max(0,b-t-2));c.clipPath(p,stroke=0,fill=0)

def digit_bounds(text):
    """Use actual digit ink bounds instead of font line height for narrow date slots."""
    face=pdfmetrics.getFont('JournalHand').face
    glyf=next(table['offset'] for table in face.tables if table['tag']=='glyf')
    boxes=[];advance=0
    for char in text:
        glyph=face.charToGlyph[ord(char)]
        _,x0,y0,x1,y1=struct.unpack_from('>hhhhh',face._ttf_data,glyf+face.glyphPos[glyph])
        boxes.append(((x0/face.unitsPerEm)+advance,y0/face.unitsPerEm,(x1/face.unitsPerEm)+advance,y1/face.unitsPerEm))
        advance+=face.charWidths[ord(char)]/1000
    return min(b[0] for b in boxes),min(b[1] for b in boxes),max(b[2] for b in boxes),max(b[3] for b in boxes)

def draw_date_component(c,text,box,height,seed,style,center_x):
    l,t,r,b=box;bounds=digit_bounds(text);x0,y0,x1,y1=bounds
    # The longitudinal space is between the printed slashes. Both parts target
    # the same size, while their visible centres align with the printed year.
    size=min(13,(b-t-1.2)/(x1-x0),(r-l-2)/(y1-y0))
    if size<=0:return
    rng=rng_for(seed);jitter={'careful':.08,'lively':.16,'compact':.05}[style['style']]
    center_x=max(l+1+(y1-y0)*size/2,min(r-1-(y1-y0)*size/2,center_x))
    c.saveState();path=c.beginPath();path.rect(l+.4,height-b+.4,r-l-.8,b-t-.8);c.clipPath(path,stroke=0,fill=0)
    c.translate(center_x+rng.uniform(-jitter,jitter),height-(t+b)/2+rng.uniform(-jitter,jitter));c.rotate(90)
    c.setFont('JournalHand',size);c.setFillColorRGB(.025,.025,.025)
    c.drawString(-(x0+x1)*size/2,-(y0+y1)*size/2,text);c.restoreState()

def draw_text(c,text,box,height,seed,style,rotation=0):
    l,t,r,b=box;w=r-l;h=b-t
    if w<3 or h<3:return
    rng=rng_for(seed);spread={'careful':.35,'lively':.7,'compact':.2}[style['style']]
    c.saveState();clip(c,box,height);c.translate((l+r)/2+rng.uniform(-spread,spread),(height-(t+b)/2)+rng.uniform(-spread,spread));c.rotate(rotation+rng.uniform(-1.3,1.3)*spread)
    aw,ah=(h-3,w-3) if rotation else (w-3,h-3)
    size=min(13 if rotation else 12,ah/1.05);size=min(size,aw/max(pdfmetrics.stringWidth(text,'JournalHand',1),.01));c.setFont('JournalHand',size);c.setFillColorRGB(.025,.025,.025)
    c.drawCentredString(0,-size*.3,text);c.restoreState()

def draw_mark(c,mark,box,height,seed,style):
    l,t,r,b=box;rng=rng_for(seed);w=r-l;h=b-t
    spread={'careful':.3,'lively':.65,'compact':.18}[style['style']]
    c.saveState();clip(c,box,height);c.translate((l+r)/2+rng.uniform(-spread,spread),height-(t+b)/2+rng.uniform(-spread,spread));c.rotate(rng.uniform(-5,5)*spread)
    c.setStrokeColorRGB(.02,.02,.02);c.setFillColorRGB(.02,.02,.02);c.setLineCap(1);c.setLineJoin(1)
    if mark=='.':
        rad=min(w,h)*.068*rng.uniform(.85,1.12)*style['ink'];c.ellipse(-rad,-rad*.9,rad,rad*.9,fill=1,stroke=0)
    else:
        scale=min(w/10,h/10,1);c.scale(scale,scale);c.transform(1,0,rng.uniform(.08,.2),1,0,0)
        variant=rng.randrange(3);c.setLineWidth(.64*style['ink']*rng.uniform(.9,1.1));p=c.beginPath()
        if variant==0:p.moveTo(-2.8,-2.8);p.curveTo(-3,-.6,-2.3,1.7,-2.2,3)
        elif variant==1:p.moveTo(-3,-2.7);p.curveTo(-2.7,-.7,-2.7,1.6,-2.1,3)
        else:p.moveTo(-2.6,-3);p.curveTo(-3,.1,-2,2,-2.4,3)
        p.moveTo(-2.6,-.1);p.curveTo(-.8,-.4,1.3,.4,2.4,.1);p.moveTo(2.6,3);p.curveTo(2.2,1.4,1.8,-1.7,2.5,-2.7);c.drawPath(p)
    c.restoreState()

def main():
    engine=Engine()
    for line in sys.stdin:
        req={}
        try:
            req=json.loads(line);op=req['op']
            if op=='inspect':result=engine.inspect(req['path'],req.get('group',''),req.get('discipline',''))
            elif op=='search':result=engine.search(req['group'],req['discipline'])
            elif op=='analyze':result=engine.analyze(req['page'])
            elif op=='export':result=engine.export(req['request'],req['mode'],req['output'])
            elif op=='ping':result={'ready':True}
            else:raise ValueError('Неизвестная команда PDF-модуля.')
            response={'id':req.get('id'),'result':result}
        except Exception as e:
            response={'id':req.get('id'),'error':str(e) or 'Ошибка PDF-модуля. Проверьте файл.'}
        print(json.dumps(response,ensure_ascii=False),flush=True)

if __name__=='__main__':main()
