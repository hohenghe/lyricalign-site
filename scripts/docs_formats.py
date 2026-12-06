#!/usr/bin/env python3
"""给 docs.html 插入「支持格式」章节，并把后续编号顺延。"""
import pathlib
import re

p = pathlib.Path("E:/dsh杂/lyricalign-site/public/docs.html")
s = p.read_text(encoding="utf-8")

# 章节顺延：6→7
s = s.replace('>6 · 出错了看哪里<', '>7 · 出错了看哪里<').replace('>6 · When something breaks<', '>7 · When something breaks<')

SECTION = '''
    <h2 id="formats" style="margin-top:44px"><span class="zh">6 · 支持哪些格式</span><span class="en">6 · Supported formats</span></h2>

    <p>
      <span class="zh">不需要装解码包，也不要求先转成 mp3。程序内部统一用 ffmpeg 解码（DSF 走自己的解码器），所以你手上的文件是什么样，拖进来就是什么样。</span>
      <span class="en">No codec packs, no pre-conversion to mp3. Decoding is delegated to ffmpeg, except DSF which has its own decoder — so whatever you have goes straight in.</span>
    </p>

    <h3 style="margin-top:26px"><span class="zh">实测过的九种</span><span class="en">Nine formats, all verified</span></h3>
    <p class="muted" style="font-size:13.5px">
      <span class="zh">同一段 90.00 秒素材，逐个走完整流程（探测 → 解码 → 人声检测 → 切片）。数字是实测值，不是标称。</span>
      <span class="en">The same 90.00-second clip, run through the full pipeline one format at a time. Numbers are measured, not nominal.</span>
    </p>

    <table class="tbl">
      <thead>
        <tr>
          <th><span class="zh">格式</span><span class="en">Format</span></th>
          <th><span class="zh">类型</span><span class="en">Kind</span></th>
          <th><span class="zh">实测采样率 / 位深</span><span class="en">Measured</span></th>
          <th><span class="zh">切片</span><span class="en">Slices</span></th>
          <th><span class="zh">准备耗时</span><span class="en">Prep time</span></th>
        </tr>
      </thead>
      <tbody>
        <tr><td><code>.dsf</code></td><td><span class="zh">DSD 单比特</span><span class="en">DSD 1-bit</span></td><td>352.8 kHz / 8-bit <span class="zh">报告值（原始 2822.4 kHz 1-bit）</span><span class="en">as reported (raw 2822.4 kHz 1-bit)</span></td><td>3 片 / 85 s / 1.95 MB</td><td>1.59 s</td></tr>
        <tr><td><code>.flac</code></td><td><span class="zh">无损</span><span class="en">Lossless</span></td><td>44.1 kHz / 16-bit</td><td>3 片 / 75 s / 1.72 MB</td><td>1.04 s</td></tr>
        <tr><td><code>.wav</code></td><td><span class="zh">无损 PCM</span><span class="en">Lossless PCM</span></td><td>44.1 kHz / 16-bit</td><td>3 片 / 75 s / 1.72 MB</td><td>1.14 s</td></tr>
        <tr><td><code>.aiff</code></td><td><span class="zh">无损 PCM</span><span class="en">Lossless PCM</span></td><td>44.1 kHz / 16-bit</td><td>3 片 / 75 s / 1.72 MB</td><td>1.11 s</td></tr>
        <tr><td><code>.wv</code></td><td><span class="zh">WavPack 无损</span><span class="en">WavPack</span></td><td>44.1 kHz / 16-bit</td><td>3 片 / 75 s / 1.72 MB</td><td>1.09 s</td></tr>
        <tr><td><code>.mp3</code></td><td><span class="zh">有损</span><span class="en">Lossy</span></td><td>44.1 kHz / — </td><td>3 片 / 75 s / 1.72 MB</td><td>1.14 s</td></tr>
        <tr><td><code>.m4a</code> / <code>.aac</code></td><td><span class="zh">有损（ALAC 亦可）</span><span class="en">Lossy (ALAC too)</span></td><td>44.1 kHz / —</td><td>3 片 / 75 s / 1.72 MB</td><td>1.05 s</td></tr>
        <tr><td><code>.ogg</code></td><td><span class="zh">Vorbis 有损</span><span class="en">Vorbis</span></td><td>44.1 kHz / —</td><td>3 片 / 75 s / 1.72 MB</td><td>0.99 s</td></tr>
        <tr><td><code>.opus</code></td><td><span class="zh">有损</span><span class="en">Lossy</span></td><td>48 kHz / —</td><td>3 片 / 75 s / 1.73 MB</td><td>1.24 s</td></tr>
      </tbody>
    </table>

    <h3 style="margin-top:30px"><span class="zh">DSD 是怎么解的</span><span class="en">How DSD is decoded</span></h3>
    <p>
      <span class="zh">DSF 里是一串 2822.4 kHz 的单比特流，不能直接当 PCM 用。程序走三步：</span>
      <span class="en">A DSF file holds a 2822.4 kHz single-bit stream, which is not PCM. Three steps:</span>
    </p>
    <ol>
      <li>
        <span class="zh"><b>密度域降采样</b>：每 8 个比特求一次均值，2 822 400 Hz → 352 800 Hz。这一步把"1 的密度"翻译成幅度。</span>
        <span class="en"><b>Density-domain decimation</b>: average every 8 bits, 2 822 400 Hz → 352 800 Hz. This turns bit density into amplitude.</span>
      </li>
      <li>
        <span class="zh"><b>低通</b>：1535 阶 Blackman 窗 sinc，截止 20.5 kHz。DSD 的噪声整形把量化噪声堆在 40 kHz 以上，必须滤掉，否则会折回到可听频段。</span>
        <span class="en"><b>Low-pass</b>: 1535-tap Blackman-windowed sinc at 20.5 kHz. DSD noise shaping pushes quantization noise above 40 kHz; without filtering it aliases back into the audible band.</span>
      </li>
      <li>
        <span class="zh"><b>抽取到分析采样率</b>：88 200 Hz，再交给 ffmpeg 转 16 kHz 单声道做分析。上传给模型的只有 16 kHz 单声道，原始 DSD 不出本机。</span>
        <span class="en"><b>Decimate for analysis</b>: 88 200 Hz, then ffmpeg to 16 kHz mono. Only that 16 kHz mono slice is uploaded — the original DSD never leaves your machine.</span>
      </li>
    </ol>
    <p class="muted" style="font-size:13.5px">
      <span class="zh">为什么不用 ffmpeg 现成的 DSD 解码：它的 <code>dsf</code> demuxer 输出的是未经低通的比特流（探测会报 352.8 kHz / 8-bit），直接当 PCM 用是满幅方波。这一点在 <code>REPORT.md</code> 的 2.1 节有完整记录。</span>
      <span class="en">Why not ffmpeg's built-in DSD path: its <code>dsf</code> demuxer emits an unfiltered bitstream (probe reports 352.8 kHz / 8-bit); treating that as PCM gives a full-scale square wave. Documented in <code>REPORT.md</code> §2.1.</span>
    </p>

    <h3 style="margin-top:30px"><span class="zh">几个边界情况</span><span class="en">Edge cases</span></h3>
    <table class="tbl">
      <thead><tr>
        <th><span class="zh">情况</span><span class="en">Case</span></th>
        <th><span class="zh">行为</span><span class="en">Behaviour</span></th>
      </tr></thead>
      <tbody>
        <tr>
          <td><span class="zh">24bit / 96 kHz 以上</span><span class="en">24-bit, 96 kHz and up</span></td>
          <td><span class="zh">支持。分析轨统一降到 16 kHz 单声道，高频细节对"听出唱了什么"没有帮助，但不会因此损失时间精度。</span><span class="en">Supported. The analysis track is decimated to 16 kHz mono — no timing loss, and nothing above 8 kHz helps recognise words.</span></td>
        </tr>
        <tr>
          <td><span class="zh">整轨（一张碟一个文件）</span><span class="en">One file per disc</span></td>
          <td><span class="zh">支持，但歌词会按整轨时间标；如果你要分轨，先用 cue 切开再处理更省事。</span><span class="en">Supported, but timestamps are disc-absolute. Splitting by cue first is cheaper.</span></td>
        </tr>
        <tr>
          <td><span class="zh">多声道（5.1 / 4ch）</span><span class="en">Multichannel (5.1 / 4ch)</span></td>
          <td><span class="zh">会降混成单声道。人声一般在中置，降混不会丢主唱；环绕声里的空间信息对配词没有用。</span><span class="en">Downmixed to mono. Vocals usually sit in the centre; spatial cues do not help lyric alignment.</span></td>
        </tr>
        <tr>
          <td><span class="zh">DFF（DSDIFF）</span><span class="en">DFF (DSDIFF)</span></td>
          <td><span class="zh"><b>暂不支持</b>。ffmpeg 没有 dff demuxer，程序也不会假装能读。请先转成 .dsf（<code>ffmpeg -i in.dff out.dsf</code> 或 sacd_extract 直接输出 dsf）。</span><span class="en"><b>Not supported yet.</b> ffmpeg has no dff demuxer and the app will not pretend otherwise. Convert to .dsf first.</span></td>
        </tr>
        <tr>
          <td><span class="zh">文件在 U 盘 / 网络盘</span><span class="en">On a USB or network drive</span></td>
          <td><span class="zh">临时文件写在音频同目录的 <code>.lalign_tmp</code>，导出后自动删除。U 盘空间不足 15 MB 时建议先拷到本地。</span><span class="en">Scratch files go to <code>.lalign_tmp</code> beside the audio and are removed after export. Keep ~15 MB free.</span></td>
        </tr>
      </tbody>
    </table>
'''

anchor = '''    <h2 style="margin-top:44px"><span class="zh">7 · 出错了看哪里</span><span class="en">7 · When something breaks</span></h2>'''
assert anchor in s, "没找到第 7 章锚点"
s = s.replace(anchor, SECTION + "\n" + anchor, 1)

p.write_text(s, encoding="utf-8")
print("docs.html 已插入格式章节")
