import { Composition, registerRoot } from 'remotion'
import { VideoComposition } from './VideoComposition'
import { calculateTimelineDuration } from '../utils/time-utils'
import type { VideoClip, BgmClip, EditorConfig } from '../types/editor.types'

const defaults = { clips: [] as VideoClip[], bgmTrack: [] as BgmClip[], config: { fps: 24, width: 960, height: 544 } as EditorConfig }
function RenderComposition(props: typeof defaults & Record<string, unknown>) { return <VideoComposition {...props} /> }
function RenderRoot() {
  return <Composition id="ComicEpisode" component={RenderComposition} durationInFrames={1} fps={24} width={960} height={544} defaultProps={defaults} calculateMetadata={({ props }) => ({ durationInFrames: calculateTimelineDuration(props.clips), fps: props.config.fps, width: props.config.width, height: props.config.height })} />
}
registerRoot(RenderRoot)
