import {describe,it,expect,vi,afterEach} from 'vitest'
const boundary=vi.hoisted(()=>({fetch:vi.fn()}))
vi.mock('@/lib/local-production/transport',()=>({fetchLocal:boundary.fetch}))
import {runComfy} from '@/lib/local-production/comfy'

describe('ComfyUI client timeout regression',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers()})
  it('45-minute polling timeout -> stops its own prompt before returning the error, without global interruption',async()=>{
    vi.useFakeTimers()
    let id='',running=true
    const mutations:Array<{route:string;body:unknown}>=[]
    boundary.fetch.mockImplementation(async(url:string,options:{body?:string})=>{
      const route=new URL(url).pathname
      const body=options.body?JSON.parse(options.body):undefined
      if(body)mutations.push({route,body})
      if(route==='/prompt'){id=body.prompt_id;return Response.json({prompt_id:id})}
      if(route==='/queue')return Response.json({queue_running:running?[[0,id]]:[[1,'manual']],queue_pending:[]})
      if(route==='/system_stats')return Response.json({system:{comfyui_version:'0.40.0'}})
      if(route==='/interrupt'){running=false;return Response.json({})}
      throw new Error(route)
    })
    vi.spyOn(Date,'now').mockReturnValueOnce(0).mockReturnValue(45*60*1000+1)
    const promise=runComfy({graph:{},outputNode:'92',kind:'video',destination:'unused.mp4',saveExecution:async()=>{},context:{taskId:'own-task',projectId:'qa',episodeId:'qa',quality:'quality',signal:new AbortController().signal,checkpoint:async()=>{},progress:async()=>{}}})
    const result=expect(promise).rejects.toThrow('exceeded the 45-minute limit')
    await vi.runAllTimersAsync();await result
    expect(mutations.filter(call=>call.route==='/interrupt')).toEqual([{route:'/interrupt',body:{prompt_id:id}}])
    expect(running).toBe(false)
  })
})
