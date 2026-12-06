#!/usr/bin/env python3
"""重写首页与文档：从「Live 专用」改成「任何录音都能配歌词」，并突出 DSD。

只改文案与结构，不碰脚本与样式表引用。
"""
import pathlib
import re

BASE = pathlib.Path("E:/dsh杂/lyricalign-site/public")


def sub1(s: str, old: str, new: str, label: str) -> str:
    assert old in s, f"锚点没命中：{label}"
    return s.replace(old, new, 1)


# ============================================================ index.html
p = BASE / "index.html"
s = p.read_text(encoding="utf-8")

# ---- 1) 首屏：全能定位 ----
s = sub1(s, '''      <h1>
        <span class="zh">Live 演唱会的歌词，<br><span class="hl">按这一版录音</span>重算时间轴</span>
        <span class="en">Lyrics that follow <span class="hl">this</span> recording,<br>not the studio one</span>
      </h1>
      <p class="lede">
        <span class="zh">前奏多弹了 90 秒、副歌少唱一遍、歌手临时改了词——现成的 LRC 一律对不上。LyricAlign 先听这一版实际唱了什么，再把每一句贴回真实的那一秒。</span>
        <span class="en">A longer intro, a skipped chorus, a line the singer changed on the night — the LRC you downloaded will be wrong. LyricAlign listens to what was actually sung, then pins every line to the real second.</span>
      </p>''',
'''      <h1>
        <span class="zh">手头任何一版录音，<br>都能配一份<span class="hl">对得上的歌词</span></span>
        <span class="en">Any recording you have —<br>with <span class="hl">lyrics that actually line up</span></span>
      </h1>
      <p class="lede">
        <span class="zh">不只是演唱会。重制版、现场版、翻录的整轨、跟原版不一样的电台剪辑——只要音频和歌词对不上，它都能重新配准。三种格式通吃：<b>下载歌词</b>、<b>校对实际唱词</b>、<b>重算时间轴</b>，你只用在需要的那一步。</span>
        <span class="en">Not just live shows. Remasters, radio edits, full-disc rips, that copy from an old hard drive — if the audio and the lyrics disagree, it fixes the pairing. Three separate jobs: <b>download lyrics</b>, <b>proofread what is actually sung</b>, <b>re-time every line</b>. Use only the one you need.</span>
      </p>''', "hero h1")

s = sub1(s, '''        <span class="zh">Windows · 本地处理 · 一首约 $0.05</span>
        <span class="en">Windows · Local processing · ~$0.05 per song</span>''',
'''        <span class="zh">Windows · 原生解 DSD · 一首约 $0.05</span>
        <span class="en">Windows · Native DSD · ~$0.05 a song</span>''', "eyebrow")

s = sub1(s, '''        <span class="zh">一个 .exe 装好就用 · 无需显卡 · 你的 API Key 只存在本机</span>
        <span class="en">One .exe installer · no GPU · your API key never leaves your machine</span>''',
'''        <span class="zh">一个 .exe 装好就用 · 无需显卡 · 你的 API Key 只存在本机 · 支持 DSF / FLAC / WAV / MP3 等 9 种格式</span>
        <span class="en">One .exe installer · no GPU · your API key never leaves your machine · DSF, FLAC, WAV, MP3 and 5 more</span>''', "meta")

# ---- 2) problems：从 Live 专用改成通用 + 保留三类典型 ----
s = sub1(s, '''    <h2><span class="zh">为什么网上的 LRC 对不上</span><span class="en">Why downloaded lyrics never line up</span></h2>
    <p class="sub">
      <span class="zh">因为那份时间轴属于录音室版本，而你手上是当天晚上那一场。</span>
      <span class="en">Because that timeline belongs to the studio take. Yours is from that night.</span>
    </p>''',
'''    <h2><span class="zh">为什么歌词总是对不上</span><span class="en">Why lyrics never line up</span></h2>
    <p class="sub">
      <span class="zh">那份时间轴属于另一个版本——录音室原版、另一张精选集、另一个人的翻录。前奏长度一变，后面全错。</span>
      <span class="en">That timeline belongs to a different version: the studio take, another compilation, someone else's rip. Change the intro length and everything after it is wrong.</span>
    </p>''', "problems h2")


# ---- 2b) 三张卡片：按「包含关键字就整行替换」，幂等且不依赖缩进 ----
LINE_EDITS = [
    ("现场版常常砍掉第二段主歌",
     '          <span class="zh">现场版、电台剪辑、单曲版常常砍掉一整段。文字还在，时间轴上却永远等不到那一句。</span>'),
    ("Live versions often drop the second verse",
     '          <span class="en">Live takes, radio edits and single versions drop whole verses. The words exist; the audio never arrives.</span>'),
    ("观众欢呼、吉他试音、多弹一段前奏。整首歌后面每一句都往后漂",
     '          <span class="zh">观众欢呼、吉他试音、多弹一段前奏；反过来，重制版也可能把前奏剪短。整首歌后面每一句都漂，越往后偏得越多。</span>'),
    ("Crowd noise, a guitar check, an extra intro phrase. Everything after it drifts",
     '          <span class="en">Crowd noise, a guitar check, an extra intro phrase — or a remaster that trimmed it. Everything after drifts, and the drift grows.</span>'),
]

def apply_line_edits(text: str) -> str:
    out = []
    hits = set()
    for line in text.splitlines(True):
        replaced = False
        for key, newline in LINE_EDITS:
            if key in line and key not in hits:
                out.append(newline + ("\r\n" if line.endswith("\r\n") else "\n"))
                hits.add(key)
                replaced = True
                break
        if not replaced:
            out.append(line)
    missing = [k for k, _ in LINE_EDITS if k not in hits]
    assert not missing, f"这些卡片文案没找到：{missing}"
    return "".join(out)

s = apply_line_edits(s)

# ---- 3) 插入「支持格式」区块（放在 problems 之后）----
FORMATS = '''
<!-- ============ 支持格式 ============ -->
<section id="formats">
  <div class="wrap">
    <h2><span class="zh">格式几乎不挑</span><span class="en">It reads almost anything</span></h2>
    <p class="sub">
      <span class="zh">从 2822.4kHz 的单比特 DSD，到 128kbps 的 mp3，同一套流程。不用先转格式，不用装解码包。</span>
      <span class="en">From single-bit DSD at 2822.4 kHz down to a 128 kbps mp3 — same pipeline. No pre-conversion, no codec packs.</span>
    </p>

    <div class="fmt-dsd">
      <div>
        <div class="badge-row">
          <span class="chip">.dsf</span>
          <span class="chip">DSD64</span>
          <span class="chip">DSD128</span>
          <span class="chip">DSD256</span>
          <span class="chip ok">原生解码</span>
        </div>
        <h3><span class="zh">SACD 抓轨的 DSF，直接拖进来</span><span class="en">SACD rips go straight in</span></h3>
        <p>
          <span class="zh">绝大多数歌词工具只认 mp3、wav，碰到 DSF 要先自己转一遍，转完音质和时间精度都掉一截。LyricAlign 自己解 DSD：不经过任何有损中间格式，也不依赖 ffmpeg 那条会输出未滤波比特流的解码路径。</span>
          <span class="en">Most lyric tools only take mp3 or wav, so you convert first and lose both quality and timing. LyricAlign decodes DSD itself — no lossy intermediate, and not through ffmpeg's unfiltered bitstream path.</span>
        </p>
        <p style="margin:0">
          <span class="zh">实测：391.7 秒的 DSD128 整轨，解码 <b>2.9 秒</b>，人声切片 8 段、上传 5.8 MB。</span>
          <span class="en">Measured: a 391.7-second DSD128 album track decodes in <b>2.9 s</b>; 8 voice slices, 5.8 MB uploaded.</span>
        </p>
      </div>
      <div class="fmt-flow">
        <b>2 822 400 Hz</b> 1-bit<span class="arw"> → </span>密度域 8:1<br>
        <span class="arw">→ </span><b>1535 阶</b> FIR 低通 20.5 kHz<br>
        <span class="arw">→ </span><b>88 200 Hz</b> PCM<span class="arw"> → </span>16 kHz 分析轨
      </div>
    </div>

    <div class="fmt-grid">
      <div class="fmt-card"><div class="ext">FLAC</div><div class="kind"><span class="zh">无损 · 16/24bit</span><span class="en">Lossless · 16/24-bit</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">WAV</div><div class="kind"><span class="zh">无损 · PCM</span><span class="en">Lossless · PCM</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">AIFF</div><div class="kind"><span class="zh">无损 · PCM</span><span class="en">Lossless · PCM</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">WV</div><div class="kind"><span class="zh">WavPack 无损</span><span class="en">WavPack lossless</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">MP3</div><div class="kind"><span class="zh">有损 · 任意码率</span><span class="en">Lossy · any bitrate</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">M4A · AAC</div><div class="kind"><span class="zh">有损 · ALAC 也行</span><span class="en">Lossy · ALAC too</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">OGG</div><div class="kind"><span class="zh">Vorbis 有损</span><span class="en">Vorbis lossy</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
      <div class="fmt-card"><div class="ext">OPUS</div><div class="kind"><span class="zh">有损 · 48 kHz</span><span class="en">Lossy · 48 kHz</span></div><div class="res">✓ <span class="zh">实测通过</span><span class="en">verified</span></div></div>
    </div>

    <p class="meta" style="margin-top:18px">
      <span class="zh">九种格式用同一段 90 秒素材逐个跑过完整流程（解码 → 找人声 → 切片），全部通过，每种 1.0~1.6 秒。见 <a href="docs.html#formats">文档里的格式表</a>。</span>
      <span class="en">All nine were run end-to-end on the same 90-second clip (decode → voice detection → slicing); every one passed in 1.0–1.6 s. Full table in the <a href="docs.html#formats">docs</a>.</span>
    </p>
  </div>
</section>
'''
s = sub1(s, "<!-- ============ 怎么做的 ============ -->", FORMATS + "\n<!-- ============ 怎么做的 ============ -->", "insert formats")

# ---- 4) 导航加「格式」----
s = sub1(s,
    '<a href="#numbers"><span class="zh">实测</span><span class="en">Numbers</span></a>',
    '<a href="#formats"><span class="zh">格式</span><span class="en">Formats</span></a>\n      <a href="#numbers"><span class="zh">实测</span><span class="en">Numbers</span></a>',
    "nav formats")

p.write_text(s, encoding="utf-8")
print("index.html 已重写")
