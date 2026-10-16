import { z } from 'zod'
import { runtimeRequest } from './runtime'

export const speechReportSchema=z.object({accepted:z.boolean(),expectedText:z.string(),transcript:z.string(),editDistance:z.number().int().nonnegative(),characterErrorRate:z.number().nonnegative(),speechSeconds:z.number().nonnegative(),uncertain:z.boolean(),reason:z.string()})
export type SpeechQualityReport=z.infer<typeof speechReportSchema>

export async function inspectSpeech(source:string,lines:string[],signal:AbortSignal):Promise<SpeechQualityReport>{
  const report=speechReportSchema.parse(await runtimeRequest('/audio-check',{source,expected_lines:lines},signal))
  // An ASR service cannot declare a mismatching transcript accepted.
  if(report.accepted && (report.editDistance!==0 || report.uncertain || (!lines.length && report.speechSeconds>=0.25)))throw new Error('语音自检结果矛盾，未放行该视频')
  return report
}
