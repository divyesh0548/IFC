import React from 'react';
import {AbsoluteFill, Composition, Html5Audio, registerRoot, staticFile, useCurrentFrame} from 'remotion';
import scenes from './scenes.json';
import timeline from './timeline.json';
import {renderSvg} from './graphics.mjs';

function Lifecycle({subtitles=true}) {
  const frame=useCurrentFrame();
  return (
    <AbsoluteFill style={{backgroundColor:'#F5F7FA'}}>
      <div style={{position:'absolute', inset:0, width:'100%',height:'100%'}}
        dangerouslySetInnerHTML={{__html:renderSvg({scenes,timeline,frame,subtitles})}} />
      {timeline.hasAudio && <Html5Audio src={staticFile('narration.wav')} />}
    </AbsoluteFill>
  );
}
function Root(){
  return <Composition id="STRATALifecycle" component={Lifecycle} width={1920} height={1080} fps={timeline.fps} durationInFrames={timeline.durationInFrames} defaultProps={{subtitles:true}} />;
}
registerRoot(Root);
