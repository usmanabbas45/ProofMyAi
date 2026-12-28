"""Daily ProofMyAI short: 1080x1920, real app screenshots, AI narrator voice (labelled), burned-in subtitles."""
import json, subprocess, sys, os
import numpy as np, soundfile as sf
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from kokoro_onnx import Kokoro
import imageio_ffmpeg

D = sys.argv[1]; SPEC = json.load(open(sys.argv[2])); OUT = sys.argv[3]
FF = imageio_ffmpeg.get_ffmpeg_exe()
W, H = 1080, 1920
BG, INK, MUTED, TEAL, RED, CARD, LINE = (245, 247, 250), (17, 24, 39), (75, 85, 101), (14, 116, 144), (220, 38, 38), (255, 255, 255), (226, 229, 235)
F = lambda w, s: ImageFont.truetype(f"/usr/share/fonts/opentype/inter/Inter-{w}.otf", s)
MONO = lambda s: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", s)
work = os.path.join(D, "work"); os.makedirs(work, exist_ok=True)

def wrap(draw, text, font, maxw):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=font) <= maxw: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def text_block(draw, text, font, x, y, maxw, fill, gap=1.18, center=False):
    for line in wrap(draw, text, font, maxw):
        lx = x + (maxw - draw.textlength(line, font=font)) / 2 if center else x
        draw.text((lx, y), line, font=font, fill=fill); y += int(font.size * gap)
    return y

def card(img, box, r=28, fill=CARD, outline=LINE):
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(sh)
    d.rounded_rectangle((box[0], box[1] + 10, box[2], box[3] + 10), r, fill=(0, 0, 0, 28))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(18)))
    ImageDraw.Draw(img).rounded_rectangle(box, r, fill=fill, outline=outline, width=2)

def logo(draw, x, y, s, color=INK, cut=BG):
    k = s / 24
    draw.rounded_rectangle((x + 2 * k, y + 2 * k, x + 22 * k, y + 18 * k), int(5 * k), fill=color)
    draw.polygon([(x + 5 * k, y + 16 * k), (x + 10.4 * k, y + 18 * k), (x + 5 * k, y + 22 * k)], fill=color)
    draw.line([(x + 7.6 * k, y + 10.1 * k), (x + 10.5 * k, y + 13 * k), (x + 16.4 * k, y + 7 * k)], fill=cut, width=max(3, int(2.2 * k)), joint="curve")

def frame_base():
    img = Image.new("RGBA", (W, H), BG + (255,)); d = ImageDraw.Draw(img)
    logo(d, 72, 84, 52); d.text((140, 90), "ProofMyAI", font=F("SemiBold", 40), fill=INK)
    lab = "AI voice"; f = MONO(26); tw = d.textlength(lab, font=f)
    d.rounded_rectangle((W - 72 - tw - 32, 88, W - 72, 136), 10, outline=(200, 205, 214), width=2)
    d.text((W - 72 - tw - 16, 97), lab, font=f, fill=MUTED)
    return img

def subtitle(img, text):
    d = ImageDraw.Draw(img); f = F("Medium", 44)
    lines = wrap(d, text, f, W - 200); h = len(lines) * 56 + 48; y0 = H - 230 - h
    d.rounded_rectangle((60, y0, W - 60, y0 + h), 24, fill=(17, 24, 39, 235))
    y = y0 + 24
    for l in lines:
        d.text(((W - d.textlength(l, font=f)) / 2, y), l, font=f, fill=(245, 247, 250)); y += 56

def bubble(img, d, text, who, y):
    f = F("Regular", 44); maxw = 700
    lines = wrap(d, text, f, maxw); h = len(lines) * 58 + 56
    tw = max(d.textlength(l, font=f) for l in lines) + 72
    x0 = W - 90 - tw if who == "customer" else 90
    fill = INK if who == "customer" else CARD
    card(img, (x0, y, x0 + tw, y + h), 32, fill=fill, outline=None if who == "customer" else LINE)
    yy = y + 28
    for l in lines:
        d.text((x0 + 36, yy), l, font=f, fill=(245, 247, 250) if who == "customer" else INK); yy += 58
    return y + h

def scene(s):
    img = frame_base(); d = ImageDraw.Draw(img); k = s["kind"]
    if k == "chat":
        y = text_block(d, s["title"], F("SemiBold", 76), 72, 250, W - 144, INK)
        y += 80
        for who, t in s["chat"]:
            y = bubble(img, d, t, who, y) + 36
    elif k == "versus":
        y = text_block(d, s["title"], F("SemiBold", 76), 72, 250, W - 144, INK) + 70
        for i, (src, quote) in enumerate(s["quotes"]):
            qf = F("Medium", 52 if len(quote) < 90 else 44)
            h = max(300, 140 + len(wrap(d, quote, qf, W - 260)) * int(qf.size * 1.18) + 30)  # grow to fit long quotes
            box = (72, y, W - 72, y + h); card(img, box, 28)
            d.rectangle((72, y + 24, 78, y + h - 24), fill=TEAL)
            d.text((112, y + 40), src, font=MONO(32), fill=TEAL)
            text_block(d, quote, qf, 112, y + 100, W - 260, INK)
            y += h
            if i == 0:
                d.text(((W - d.textlength("≠", font=F("SemiBold", 120))) / 2, y + 2), "≠", font=F("SemiBold", 120), fill=RED); y += 150
    elif k == "statement":
        y = 620
        text_block(d, s["title"], F("SemiBold", 108), 72, y, W - 144, INK, gap=1.08)
        if s.get("sub"): text_block(d, s["sub"], F("Regular", 52), 72, y + 520, W - 144, MUTED)
    elif k == "shot":
        y = text_block(d, s["title"], F("SemiBold", 70), 72, 240, W - 144, INK) + 50
        shot = Image.open(os.path.join(D, s["image"])).convert("RGBA")
        if s.get("crop"): shot = shot.crop(tuple(s["crop"]))  # [left, top, right, bottom] in screenshot pixels, to zoom into the part that matters
        maxw, maxh = W - 144, H - y - 520
        r = min(maxw / shot.width, maxh / shot.height); shot = shot.resize((int(shot.width * r), int(shot.height * r)), Image.LANCZOS)
        x = (W - shot.width) // 2
        y += max(0, (maxh - shot.height) // 2)  # centre short screenshots in the free space
        card(img, (x - 4, y - 4, x + shot.width + 4, y + shot.height + 4), 30)
        mask = Image.new("L", shot.size, 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, shot.width, shot.height), 26, fill=255)
        img.paste(shot, (x, y), mask)
    elif k == "cta":
        logo(d, (W - 220) // 2, 520, 220)
        text_block(d, "ProofMyAI", F("SemiBold", 110), 72, 800, W - 144, INK, center=True)
        y = text_block(d, s["title"], F("Regular", 56), 72, 960, W - 144, MUTED, center=True) + 60
        url = "proofmyai.com"; f = F("SemiBold", 64); tw = d.textlength(url, font=f)
        d.rounded_rectangle(((W - tw) / 2 - 48, y, (W + tw) / 2 + 48, y + 120), 22, fill=INK)
        d.text(((W - tw) / 2, y + 22), url, font=f, fill=(245, 247, 250))
    subtitle(img, s["say"])
    return img.convert("RGB")

kokoro = Kokoro(os.path.join(D, "../models/kokoro-v1.0.onnx"), os.path.join(D, "../models/voices-v1.0.bin"))
clips, audio, sr = [], [], 24000
for i, s in enumerate(SPEC["scenes"]):
    samples, sr = kokoro.create(s.get("speak", s["say"]), voice=SPEC.get("voice", "am_michael"), speed=SPEC.get("speed", 1.0), lang="en-us")
    pad = np.zeros(int(sr * 0.35), dtype=np.float32)
    seg = np.concatenate([np.zeros(int(sr * 0.15), dtype=np.float32), samples.astype(np.float32), pad])
    audio.append(seg); dur = len(seg) / sr
    png = os.path.join(work, f"s{i}.png"); scene(s).save(png)
    mp4 = os.path.join(work, f"s{i}.mp4"); n = int(dur * 30) + 1
    zoom = "min(zoom+0.0006,1.05)" if s["kind"] != "cta" else "1"
    subprocess.run([FF, "-y", "-loglevel", "error", "-loop", "1", "-i", png, "-vf",
        f"scale=2160:3840,zoompan=z='{zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={n}:s={W}x{H}:fps=30,format=yuv420p",
        "-frames:v", str(n), "-c:v", "libx264", "-preset", "medium", "-crf", "18", mp4], check=True)
    clips.append(mp4)
wav = os.path.join(work, "voice.wav"); sf.write(wav, np.concatenate(audio), sr)
lst = os.path.join(work, "list.txt"); open(lst, "w").write("".join(f"file '{c}'\n" for c in clips))
subprocess.run([FF, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-i", wav, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", OUT], check=True)
subprocess.run([FF, "-y", "-loglevel", "error", "-ss", "1.5", "-i", OUT, "-frames:v", "1", OUT.replace(".mp4", "-cover.jpg")], check=True)
print("done", OUT, round(sum(len(a) for a in audio) / sr, 1), "s")
