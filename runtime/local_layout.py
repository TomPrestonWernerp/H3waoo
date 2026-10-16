"""Plan dynamic actor edit regions from the actual composition and identity references."""
import io
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw
from local_vision import image_content


def reference_sheet(people):
    columns=max(1,math.ceil(math.sqrt(len(people))))
    width=max(96,768//columns)
    height=width*3//2
    sheet=Image.new('RGB',(columns*width,math.ceil(len(people)/columns)*(height+24)), 'white')
    draw=ImageDraw.Draw(sheet)
    for index,person in enumerate(people):
        with Image.open(person['file']) as source:
            photo=source.convert('RGB');photo.thumbnail((width,height))
        left=(index%columns)*width;top=(index//columns)*(height+24)
        draw.text((left+4,top+3),f'CHARACTER_{index+1}',fill='black')
        sheet.paste(photo,(left+(width-photo.width)//2,top+24))
    return sheet


def plan_regions(source:Path,people:list[dict],expectation:str,infer):
    import base64
    if not people:raise ValueError('Regional refinement requires at least one character')
    sheet=reference_sheet(people);buffer=io.BytesIO();sheet.save(buffer,format='PNG')
    ids=[f'CHARACTER_{index+1}' for index in range(len(people))]
    number={'type':'number','minimum':0,'maximum':1}
    item={'type':'object','additionalProperties':False,'required':['id','pose','left','top','right','bottom'],'properties':{'id':{'type':'string','enum':ids},'pose':{'type':'string','maxLength':600},'left':number,'top':number,'right':number,'bottom':number}}
    schema={'type':'object','additionalProperties':False,'required':['feasible','reason','regions'],'properties':{'feasible':{'type':'boolean'},'reason':{'type':'string','maxLength':300},'regions':{'type':'array','minItems':len(ids),'maxItems':len(ids),'items':item}}}
    content=[{'type':'text','text':'CURRENT DRAFT FRAME. Plan local edits in these exact image coordinates.'},image_content(source,1280),{'type':'text','text':'INTENDED IDENTITY REFERENCE SHEET. Each labelled portrait defines ONE actor intended in this draft. Match each portrait to an existing draft body using shot position, pose and clothes. Wrong draft faces or outfits MUST be replaced by these identities; portraits are not an additional cast to insert alongside the draft cast.'},{'type':'image_url','image_url':{'url':'data:image/png;base64,'+base64.b64encode(buffer.getvalue()).decode()}},{'type':'text','text':json.dumps({'shot_intent':expectation,'characters':[{'id':key,'name':person['name']} for key,person in zip(ids,people)]},ensure_ascii=False)}]
    system='You plan physically plausible local character repairs for a film frame. Return only the required JSON. Locate each required actor in the current draft using their identity portrait and requested pose. Give a tight normalized bounding box around that actor (include head, body and clothing), not the whole frame. Coordinates start at the top-left. If an actor is missing, reserve a physically plausible free region matching the shot, scale, perspective and support. Avoid covering another actor or altering established architecture. Keep the original pose when it already matches the request. Output one region for every exact ID. Distinct actors need distinct regions; never silently drop or merge people. Set feasible=false with a clear reason if the requested composition cannot fit. Use concise English poses; do not assume a particular location, number of actors, furniture, clothing, style or time of day.'
    system+=' Return normalized left, top, right, bottom edge coordinates between 0 and 1, with left < right and top < bottom. Never confuse right/bottom edges with width/height.'
    params={'model':'local','messages':[{'role':'system','content':system},{'role':'user','content':content}],'temperature':0,'max_tokens':4096,'response_format':{'type':'json_schema','json_schema':{'name':'character_regions','strict':True,'schema':schema}},'chat_template_kwargs':{'enable_thinking':False}}
    response=infer(params)
    if response['choices'][0]['finish_reason']=='length':raise ValueError('Region planning output was truncated')
    result=json.loads(response['choices'][0]['message']['content'])
    if not result.get('feasible'):raise ValueError('Cannot fit the requested cast into this composition: '+str(result.get('reason')))
    regions=result.get('regions')
    if not isinstance(regions,list) or sorted(item.get('id','') for item in regions)!=sorted(ids):raise ValueError('Regional plan omitted or duplicated a character')
    for item in regions:
        if any(not isinstance(item.get(key),(int,float)) or isinstance(item[key],bool) or not math.isfinite(item[key]) for key in ['left','top','right','bottom']):raise ValueError('Invalid region coordinates')
        if not (0<=item['left']<item['right']<=1 and 0<=item['top']<item['bottom']<=1):raise ValueError('Character region is outside the frame')
        item['width']=item['right']-item['left'];item['height']=item['bottom']-item['top']
        item['x']=item.pop('left');item['y']=item.pop('top');item.pop('right');item.pop('bottom')
        item['name']=people[ids.index(item.pop('id'))]['name']
    return {'regions':regions}
