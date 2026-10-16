import {describe,it,expect,vi,afterEach} from 'vitest'
import {stopOwnComfyExecution} from '@/lib/local-production/comfy-cleanup'

describe('owned ComfyUI task cleanup',()=>{
  afterEach(()=>vi.useRealTimers())
  it('running own prompt -> sends only targeted interruption, then waits for it to leave the queue',async()=>{
    vi.useFakeTimers()
    let running=true
    const request=vi.fn(async(route:string,body?:unknown)=>{
      if(route==='/queue')return {queue_running:running?[[0,'own']]:[[1,'manual']],queue_pending:[]}
      if(route==='/system_stats')return {system:{comfyui_version:'0.40.0'}}
      if(route==='/interrupt'){expect(body).toEqual({prompt_id:'own'});running=false;return {}}
      throw new Error(route)
    })
    const result=stopOwnComfyExecution('own',request)
    await vi.runAllTimersAsync();await result
    expect(request.mock.calls.filter(call=>call[0]==='/interrupt').map(call=>call[1])).toEqual([{prompt_id:'own'}])
  })
  it('only a manual prompt is active -> never interrupts or deletes it',async()=>{
    const request=vi.fn(async()=>({queue_running:[[0,'manual']],queue_pending:[[1,'other']]}))
    await stopOwnComfyExecution('own',request)
    expect(request.mock.calls.map(call=>call[0])).toEqual(['/queue'])
  })
  it('own pending prompt -> deletes only that ID and preserves the manual running prompt',async()=>{
    let pending=true
    const request=vi.fn(async(route:string,body?:unknown)=>{
      if(body){expect(route).toBe('/queue');expect(body).toEqual({delete:['own']});pending=false}
      return {queue_running:[[0,'manual']],queue_pending:pending?[[1,'own'],[2,'other']]:[[2,'other']]}
    })
    await stopOwnComfyExecution('own',request)
    expect(request.mock.calls.filter(call=>call[1]).map(call=>[call[0],call[1]])).toEqual([['/queue',{delete:['own']}]])
  })
  it('unknown server version -> explicit failure without risking a global interrupt',async()=>{
    const request=vi.fn(async(route:string)=>route==='/queue'?{queue_running:[[0,'own']],queue_pending:[]}:{system:{comfyui_version:'unknown'}})
    await expect(stopOwnComfyExecution('own',request)).rejects.toThrow('no global interrupt')
    expect(request.mock.calls.map(call=>call[0])).toEqual(['/queue','/system_stats'])
  })
})
