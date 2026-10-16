"""Export portable GUI graphs from API graphs using the installed node schemas."""
import json
import sys
import uuid
from pathlib import Path
from urllib.request import urlopen


def convert(graph,schemas):
    used=set()
    def visit(key):
        if key in used:return
        used.add(key)
        for value in graph[key]['inputs'].values():
            if isinstance(value,list) and len(value)==2 and str(value[0]) in graph:visit(str(value[0]))
    visit('92')
    graph={key:value for key,value in graph.items() if key in used}
    ids={key:i+1 for i,key in enumerate(graph)}
    nodes={};slots={};links=[];depths={}
    def depth(key):
        if key not in depths:
            sources=[str(value[0]) for value in graph[key]['inputs'].values() if isinstance(value,list) and len(value)==2 and str(value[0]) in graph]
            depths[key]=1+max([depth(source) for source in sources],default=-1)
        return depths[key]
    rows={}
    for order,(key,entry) in enumerate(graph.items()):
        schema=schemas[entry['class_type']];inputs=[];widgets=[]
        for group in ['required','optional']:
            for name,definition in schema.get('input',{}).get(group,{}).items():
                dtype=definition[0];options=definition[1] if len(definition)>1 else {}
                if dtype=='COMFY_AUTOGROW_V3':
                    for port in [p for p in entry['inputs'] if p.startswith(name+'.')]:
                        primitive=next(iter(options['template']['input']['required'].values()))[0]
                        slots[key,port]=len(inputs);inputs.append({'name':port,'type':primitive,'link':None})
                    continue
                value=entry['inputs'].get(name)
                connected=isinstance(value,list) and len(value)==2 and str(value[0]) in graph
                primitive=isinstance(dtype,list) or dtype in ['INT','FLOAT','STRING','BOOLEAN','COMBO','COMFY_DYNAMICCOMBO_V3']
                if primitive and not options.get('forceInput'):
                    default=options.get('default',dtype[0] if isinstance(dtype,list) else False if dtype=='BOOLEAN' else '' if dtype=='STRING' else 0)
                    widgets.append(default if connected or value is None else value)
                    if options.get('control_after_generate'):widgets.append('fixed')
                    if options.get('image_upload'):widgets.append('image')
                    if connected:
                        slots[key,name]=len(inputs);inputs.append({'name':name,'type':'COMBO' if isinstance(dtype,list) else dtype,'link':None,'widget':{'name':name}})
                else:
                    slots[key,name]=len(inputs);inputs.append({'name':name,'type':dtype,'link':None})
        outputs=[{'name':name,'type':dtype,'links':None,'slot_index':i} for i,(name,dtype) in enumerate(zip(schema.get('output_name',schema.get('output',[])),schema.get('output',[])))]
        column=depth(key);row=rows.get(column,0);rows[column]=row+1
        node={'id':ids[key],'type':entry['class_type'],'pos':[column*650,row*400],'size':[590,330],'flags':{},'order':order,'mode':0,'inputs':inputs,'outputs':outputs,'properties':{'Node name for S&R':entry['class_type']},'widgets_values':widgets}
        if key=='dialogue-text':node['title']='准确对白 · 只改这里，同时用于生成与语音自检'
        if key=='dialogue-prompt':node['title']='画面与表演描述 · 保留 __WAOO_DIALOGUE__ 占位符';node['size']=[590,900]
        if entry['class_type']=='LoadImage':node['title']='已确认分镜首帧 · 请上传';node['size']=[590,550]
        nodes[key]=node
    for key,entry in graph.items():
        for name,value in entry['inputs'].items():
            if not(isinstance(value,list) and len(value)==2 and str(value[0]) in graph):continue
            origin,slot=str(value[0]),value[1];target=slots[key,name];index=len(links)+1
            dtype=nodes[origin]['outputs'][slot]['type']
            links.append([index,ids[origin],slot,ids[key],target,dtype]);nodes[key]['inputs'][target]['link']=index
            output=nodes[origin]['outputs'][slot]
            if output['links'] is None:output['links']=[]
            output['links'].append(index)
    return {'id':str(uuid.uuid4()),'revision':0,'last_node_id':len(nodes),'last_link_id':len(links),'nodes':list(nodes.values()),'links':links,'groups':[],'config':{},'extra':{'ds':{'scale':0.35,'offset':[50,50]}},'version':0.4}


if __name__=='__main__':
    source,destination=sys.argv[1:]
    info=json.load(urlopen('http://127.0.0.1:8188/object_info'))
    Path(destination).write_text(json.dumps(convert(json.loads(Path(source).read_text('utf8')),info),ensure_ascii=False,indent=2),encoding='utf8')
