import { describe, expect, it } from 'vitest'
import { framingConstraint,movementConstraint } from '@/lib/local-production/shot-controls'

describe('explicit shot controls',()=>{
  it('平视近景 -> requires chest-up framing and eye-level rather than a whole-body environment view',()=>{
    expect(framingConstraint('平视近景')).toBe('close shot, frame the subject from the chest upward; do not show a full body; eye-level viewpoint')
  })
  it('俯拍中景 and fixed camera -> preserves both independent user settings',()=>{
    expect(framingConstraint('俯拍中景')).toBe('medium shot, frame the subject approximately from the waist upward; camera looks downward from above the subject')
    expect(movementConstraint('固定')).toBe('Locked-off camera; no camera motion.')
  })
  it('slow orbit, handheld tracking and custom camera direction -> explicitly forwards each rather than dropping it',()=>{
    expect(movementConstraint('缓慢环绕')).toBe('Slow continuous camera orbit around the subject.')
    expect(movementConstraint('手持跟随')).toBe('Handheld tracking camera follows the subject naturally.')
    expect(movementConstraint('沿栏杆滑轨移动')).toContain('沿栏杆滑轨移动')
    expect(framingConstraint('荷兰角双人镜头')).toContain('荷兰角双人镜头')
  })
})
