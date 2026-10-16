"""An independent anatomy-only inspection, without identity matching distractions."""
import base64
import io
import json
from pathlib import Path
from PIL import Image
from local_vision import image_content


def inspect_anatomy(frames:list[Path],infer):
    findings=[]
    status={'type':'string','enum':['pass','fail','uncertain']}
    person={'type':'object','additionalProperties':False,'required':['position','left_leg','right_leg','other_limbs','status','evidence'],'properties':{key:{'type':'string','maxLength':240} for key in ['position','left_leg','right_leg','other_limbs','evidence']}}
    person['properties']['status']=status
    schema={'type':'object','additionalProperties':False,'required':['people','physics','issues'],'properties':{'people':{'type':'array','items':person},'physics':status,'issues':{'type':'array','maxItems':5,'items':{'type':'string','maxLength':180}}}}
    for frame in frames:
        content=[{'type':'text','text':'Inspect this generated frame for anatomy and physical support only. First image is the full frame; remaining images are overlapping enlarged views of the SAME frame, not extra people.'},image_content(frame,1280)]
        with Image.open(frame) as source:
            width,height=source.size
            for bounds in [(0,0,int(width*.6),height),(int(width*.4),0,width,height)]:
                crop=source.crop(bounds).convert('RGB');crop.thumbnail((960,960));buffer=io.BytesIO();crop.save(buffer,format='JPEG',quality=95)
                content.append({'type':'image_url','image_url':{'url':'data:image/jpeg;base64,'+base64.b64encode(buffer.getvalue()).decode()}})
        system='You are a strict anatomy and physical-contact inspector. Inspect only what is visible in the generated frame. FIRST enumerate EVERY visible person by image position. For each, explicitly trace their anatomical left leg and right leg from the SAME pelvis through thigh, knee, shin and foot. State occluded/out-of-frame parts rather than inventing them. Describe any other apparent limb near this person and identify which body it belongs to. Look for a third leg, a disconnected thigh, or a lying lower body combined with a sitting lower body. Reject extra, duplicated, disconnected, twisted, merged or misplaced limbs; a leg starting from the wrong hip; multiple pelvises on one torso; impossible joints or support. Check arms and hands too. Distinguish overlapping DIFFERENT people from one malformed person. Valid occlusion and out-of-frame limbs are not defects. A seated or lying pose is allowed only if its visible joint chain makes physical sense. Each person needs specific evidence even for pass; do not write a generic all-clear. Return pass only when ALL visible people pass, fail for definite defects, uncertain for ambiguous visible anatomy. Write concise observations in Chinese. Do not discuss clothing identity or style.'
        response=infer({'model':'local','messages':[{'role':'system','content':system},{'role':'user','content':content}],'temperature':0,'max_tokens':4096,'response_format':{'type':'json_schema','json_schema':{'name':'anatomy_inspection','strict':True,'schema':schema}},'chat_template_kwargs':{'enable_thinking':False}})
        if response['choices'][0]['finish_reason']=='length':raise ValueError('Anatomy inspection was truncated')
        report=json.loads(response['choices'][0]['message']['content'])
        if report.get('physics') not in ['pass','fail','uncertain'] or not isinstance(report.get('issues'),list) or any(not isinstance(issue,str) for issue in report['issues']):raise ValueError('Invalid anatomy inspection result')
        people=report.get('people')
        if not isinstance(people,list) or not people:raise ValueError('Anatomy inspector did not inspect any visible person')
        for person in people:
            if person.get('status') not in ['pass','fail','uncertain'] or any(not isinstance(person.get(key),str) or not person[key].strip() for key in ['position','left_leg','right_leg','other_limbs','evidence']):raise ValueError('Incomplete anatomy evidence')
        failed=[person for person in people if person['status']!='pass']
        if failed:
            report['physics']='fail' if any(person['status']=='fail' for person in failed) else 'uncertain'
            report['issues'] += [person['position']+': '+person['evidence'] for person in failed]
        if (report['physics']=='pass') != (not report['issues']):raise ValueError('Anatomy inspection evidence contradicts its verdict')
        findings.append(report)
    return findings


def merge_anatomy(visual:dict,findings:list[dict]):
    failures=[finding for finding in findings if finding['physics']!='pass']
    if failures:
        for report in visual['reports']:
            report['physics']='fail' if report['physics']=='fail' or any(f['physics']=='fail' for f in failures) else 'uncertain'
            report['issues'] += [issue for finding in failures for issue in finding['issues']]
            report['accepted']=False
        visual['accepted']=False
    return visual
