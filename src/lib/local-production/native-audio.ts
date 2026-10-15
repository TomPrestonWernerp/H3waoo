import { z } from 'zod'

const speaker = z.object({ name: z.string().min(1), referenceAudioUrl: z.string().min(1).optional() })
export const nativeAudioSchema = z.object({
  speakers: z.array(speaker),
  lines: z.array(z.object({ speaker: z.string().min(1), text: z.string().min(1), offscreen: z.boolean().optional() })).max(60),
})
export type NativeAudio = z.infer<typeof nativeAudioSchema>
export interface NativeVoiceReference { name: string; file: string }

export function nativeAudioPrompt(audio: NativeAudio, references: NativeVoiceReference[]) {
  if (references.length > 3) throw new Error('H3 节点每次最多三个独立音色参考；请拆分对白镜头。画面人物数量不受此限制。')
  const names = [...new Set(audio.lines.map((line) => line.speaker))]
  if (new Set(audio.speakers.map((item) => item.name)).size !== audio.speakers.length) throw new Error('Duplicate H3 speaker')
  for (const name of names) if (!audio.speakers.some((item) => item.name === name)) throw new Error(`Missing H3 speaker: ${name}`)
  const definitions = names.map((name, index) => `<Subject ${index + 1}> is the character named ${name}, identifiable in the supplied shot image.`)
  const retention: string[] = []
  references.forEach((reference, index) => {
    const speakerIndex = names.indexOf(reference.name)
    if (speakerIndex < 0) throw new Error(`Unused H3 voice reference: ${reference.name}`)
    definitions.push(`<Audio ${index + 1}> is the voice-timbre reference for <Subject ${speakerIndex + 1}> (S${speakerIndex + 1}).`)
    retention.push(`<Audio ${index + 1}>: reference - retain the timbre of ${reference.name}, without copying the sample words or audio signal.`)
  })
  const dialogue = audio.lines.map((line) => {
    const index = names.indexOf(line.speaker) + 1
    const referenceIndex = references.findIndex((reference) => reference.name === line.speaker)
    const words = line.text.replace(/<\/?d>/g, '').trim()
    return `<Subject ${index}> (S${index})${line.offscreen ? ' off-screen' : ''} says${referenceIndex >= 0 ? ` using the voice timbre of <Audio ${referenceIndex + 1}>` : ' in a natural, stable character voice'}, <d>[Chinese] ${words}</d>`
  }).join('\n')
  return { definitions: definitions.join('\n'), retention: retention.join('\n'), dialogue }
}
