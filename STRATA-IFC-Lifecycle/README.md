# STRATA — Understanding the IFC Lifecycle
A complete local Remotion + Kokoro project based on the supplied STRATA narration. Nine scenes; Full HD (1920×1080), 30 fps. Professional navy/teal/white vector illustrations, stakeholder roles, organizational hierarchy, risk/control mapping, evidence, effective/returned/ineffective branches, deficiency response, independent audit and continuous improvement. The duplicate supplier payment example is carried across the relevant scenes. There are no website screenshots or UI simulations. The STRATA name and approved closing tagline are included as text; no logo asset is necessary.

## Quick preview (no installation)
Open `preview.html` in Chrome or Edge. This silent preview follows the scene and caption timings from the last run of `npm run preview`.

## Windows setup
As with the earlier IFC project, you'll need Node.js, Python 3.11 (64-bit), and eSpeak NG if required by your Kokoro installation. If you already installed the Python dependencies in your previous project's virtual environment, you can use that Python executable instead of creating a second one.

1. Extract the ZIP and open the **STRATA-IFC-Lifecycle** directory in VS Code.
2. In PowerShell run:

```powershell
npm install
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

3. Generate the complete narration (male Kokoro voice, CPU by default):

```powershell
.\.venv\Scripts\python.exe scripts\generate_audio.py
npm run check
npm run studio
```

4. Review pronunciation, cadence, captions and graphics in Studio. Stop Studio with Ctrl+C and render:

```powershell
npm run render
```

Final output: `out/STRATA-IFC-Lifecycle.mp4`. The composition is named `STRATALifecycle`. Captions are burned into the default video; standalone `public/STRATA.srt` and `public/STRATA.vtt` are also generated for website playback. Disable burned-in subtitles by changing `defaultProps={{subtitles:true}}` to `defaultProps={{subtitles:false}}` in `src/index.jsx` and rendering again.

### Duration and narration
The default voice is `am_michael` at speed 1.10 with a five-minute limit. The generator times all 504 words and adjusts the pace if needed. After regenerating the audio, run `npm run preview` to synchronize the silent HTML preview.

```powershell
.\.venv\Scripts\python.exe scripts\generate_audio.py --voice am_fenrir --speed 1.05
# Optional slower alternative (allows up to six minutes):
.\.venv\Scripts\python.exe scripts\generate_audio.py --voice bm_george --speed 0.95 --max-seconds 360
```

The video uses narration only, without a background music track.

### Files
- `narration.txt` — complete spoken text preserved from the provided script.
- `src/scenes.json` — scene names and verbatim narration paragraphs.
- `src/timeline.json` — initially the 174-second preview timeline, replaced by actual audio timing.
- `src/graphics.mjs` — SVG-based original vector scene renderer, including timing and cue highlights.
- `src/index.jsx` — Remotion composition. Uses a standard HTML div for SVG rendering, avoiding the earlier AbsoluteFill/children conflict.
- `scripts/generate_audio.py` — Kokoro narration, dynamic scene timing, SRT and WebVTT generation.
- `scripts/check.mjs` — validates narration, boundaries, duration, vector frames and actual WAV duration when present.
- `scripts/render.mjs` — renders the final MP4 after verifying generated narration exists.
- `scripts/make_preview.mjs` — rebuilds the standalone silent preview using `npm run preview`.
- `scene-preview.jpg` — contact sheet of representative frames.

### Licensing and verification
The project does not insert a watermark. Remotion is subject to its license (https://www.remotion.dev/docs/license/pricing); check eligibility for your company's use before rendering. Kokoro model information: https://huggingface.co/hexgrad/Kokoro-82M.

Run `npm run check` to verify the narration text, scene and caption boundaries, SVG output and WAV duration.
