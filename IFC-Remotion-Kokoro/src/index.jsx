import React from 'react';
import {
  AbsoluteFill,
  Composition,
  Html5Audio,
  registerRoot,
  staticFile,
  useCurrentFrame
} from 'remotion';

import scenes from './scenes.json';
import timeline from './timeline.json';
import { renderSvg } from './graphics.mjs';

function IFCVideo({ subtitles = true }) {
  const frame = useCurrentFrame();

  return (
    <AbsoluteFill style={{ backgroundColor: '#F1F5F9' }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%'
        }}
        dangerouslySetInnerHTML={{
          __html: renderSvg({
            scenes,
            timeline,
            frame,
            subtitles
          })
        }}
      />

      {timeline.hasAudio && (
        <Html5Audio src={staticFile('narration.wav')} />
      )}

      {timeline.hasAudio && timeline.hasMusic && (
        <Html5Audio
          src={staticFile('music.wav')}
          volume={0.30}
        />
      )}
    </AbsoluteFill>
  );
}

function Root() {
  return (
    <Composition
      id="IFCExplainer"
      component={IFCVideo}
      durationInFrames={timeline.durationInFrames}
      fps={timeline.fps}
      width={1920}
      height={1080}
      defaultProps={{ subtitles: true }}
    />
  );
}

registerRoot(Root);