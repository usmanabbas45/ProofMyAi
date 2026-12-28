# Daily marketing video

Makes one 30-40s vertical (1080x1920) ProofMyAI short from real app screens, with a labelled AI narrator voice and burned-in subtitles.

1. Tools (fresh container; the models go in `<work>/models/`, and each video's folder is `<work>/<date>/`, because render.py loads `../models` from it): `pip install kokoro-onnx soundfile imageio-ffmpeg pillow numpy` (run with `python3.13`), and download
   `kokoro-v1.0.onnx` and `voices-v1.0.bin` from https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0 into `<work>/models/`.
2. App: `npm ci && npm run build`, copy `.next/static` and `public` into `.next/standalone`, then start it on port 3998 with a fresh
   `DATABASE_PATH`, `APP_SECRET`, `DISABLE_CAPTCHA=1 DISABLE_BREACH_CHECK=1 DISABLE_BACKGROUND_TIMERS=1 APP_URL=http://localhost:3998`.
3. Screens: `node capture.mjs <work>/<date> shots.json` (logs in, opens the demo project, screenshots the pages listed).
4. Script: write `<date>/spec.json` (see `2026-12-20/spec.json`; scene kinds: chat, versus, statement, shot, cta; `say` is the subtitle, `speak` the pronunciation).
5. Render: `python3.13 render.py <work>/<date> <date>/spec.json <out>.mp4` (also writes `<out>-cover.jpg`).
6. Tick the topic in `topics.md`.
