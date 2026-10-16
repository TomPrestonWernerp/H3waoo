/** Explicit UI shot controls have priority over prose inferred by a language model. */
export function framingConstraint(value:string|null|undefined):string {
  if(!value)return ''
  const framing=/大特写|extreme close/i.test(value)?'extreme close-up, a face detail fills the frame'
    :/特写|close-up/i.test(value)?'close-up, face and shoulders dominate the frame'
    :/近景|close shot/i.test(value)?'close shot, frame the subject from the chest upward; do not show a full body'
    :/中景|medium/i.test(value)?'medium shot, frame the subject approximately from the waist upward'
    :/全景|wide|long shot/i.test(value)?'wide shot, show the complete subject and the surrounding environment':''
  const angle=/俯拍|high angle/i.test(value)?'camera looks downward from above the subject'
    :/仰拍|low angle/i.test(value)?'camera looks upward from below the subject'
    :/过肩|over.?shoulder/i.test(value)?'over-the-shoulder viewpoint'
    :/平视|eye.?level/i.test(value)?'eye-level viewpoint':''
  return [framing,angle].filter(Boolean).join('; ') || `Follow this explicit custom shot framing: ${value}`
}

export function movementConstraint(value:string|null|undefined):string {
  if(!value)return ''
  if(/固定|静止|locked|static/i.test(value))return 'Locked-off camera; no camera motion.'
  if(/环绕|orbit/i.test(value))return /缓慢|slow/i.test(value)?'Slow continuous camera orbit around the subject.':'Continuous camera orbit around the subject.'
  if(/手持跟随|handheld.*follow/i.test(value))return 'Handheld tracking camera follows the subject naturally.'
  if(/拉远|pull.?back/i.test(value))return /猛|快|rapid|fast/i.test(value)?'Rapid camera pullback.':'Slow camera pullback.'
  if(/推近|推镜|dolly.?in/i.test(value))return /猛|快|rapid|fast/i.test(value)?'Rapid camera push-in.':'Slow gentle camera push-in.'
  if(/摇晃|微晃|摇摆|sway/i.test(value))return 'Subtle handheld camera sway; no change of shot scale.'
  if(/跟随|tracking|follow/i.test(value))return 'Tracking camera follows the subject.'
  return `Follow this explicit custom camera movement: ${value}.`
}
