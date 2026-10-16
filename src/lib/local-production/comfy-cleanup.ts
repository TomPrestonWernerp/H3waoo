type Request = (route:string,body?:unknown,signal?:AbortSignal)=>Promise<unknown>
function record(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid ComfyUI cleanup response')
  return value as Record<string,unknown>
}
function contains(queue:unknown,id:string):boolean{
  if(!Array.isArray(queue))throw new Error('Invalid ComfyUI cleanup queue')
  return queue.some(entry=>Array.isArray(entry)&&entry[1]===id)
}

/** Never send an unscoped /interrupt: the GUI may be running another user's job. */
export async function stopOwnComfyExecution(id:string,request:Request):Promise<void>{
  const signal=AbortSignal.timeout(30000)
  let queue=record(await request('/queue',undefined,signal))
  if(contains(queue.queue_pending,id)){
    await request('/queue',{delete:[id]},signal)
    queue=record(await request('/queue',undefined,signal))
  }
  if(contains(queue.queue_running,id)){
    const system=record(record(await request('/system_stats',undefined,signal)).system)
    const version=typeof system.comfyui_version==='string'?/^(\d+)\.(\d+)\.(\d+)/.exec(system.comfyui_version):null
    if(!version||!(Number(version[1])>0||Number(version[2])>=40))throw new Error('Cannot verify targeted ComfyUI interrupt support; no global interrupt was sent')
    await request('/interrupt',{prompt_id:id},signal)
  }
  while(contains(queue.queue_running,id)||contains(queue.queue_pending,id)){
    signal.throwIfAborted()
    await new Promise<void>(resolve=>setTimeout(resolve,500))
    queue=record(await request('/queue',undefined,signal))
  }
}
