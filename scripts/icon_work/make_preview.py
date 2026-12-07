import base64, json
from pathlib import Path

data = json.load(open(r'D:\desktop\bilibilimusic\scripts\icon_work\b64.json'))
l512 = data['icon-512.png']
d512 = data['icon-512-dark.png']
l192 = data['icon-192.png']
d192 = data['icon-192-dark.png']

tpl = '''<!DOCTYPE html>
<html>
<head>
<meta charset=utf-8>
<style>
body { margin:0; padding:24px; background:#808080; font-family:sans-serif; }
h2, h3 { color:white; }
.row { display:flex; gap:24px; align-items:flex-start; margin-bottom:32px; }
.card { text-align:center; font-size:12px; }
.card label { display:block; margin-bottom:8px; }
img { display:block; border-radius:0; }
.bg-light { background:#f5f5f7; padding:16px; border-radius:12px; }
.bg-dark  { background:#1c1c1e; padding:16px; border-radius:12px; }
.bg-light label { color:#333; }
</style>
</head>
<body>
<h2>图标预览（灰色背景，检查边缘是否干净）</h2>
<div class="row">
  <div class="card"><label>浅色 512px</label><img src="data:image/png;base64,__L512__" width=256 height=256></div>
  <div class="card"><label>深色 512px</label><img src="data:image/png;base64,__D512__" width=256 height=256></div>
</div>
<div class="row">
  <div class="card"><label>浅色 192px</label><img src="data:image/png;base64,__L192__" width=96 height=96></div>
  <div class="card"><label>深色 192px</label><img src="data:image/png;base64,__D192__" width=96 height=96></div>
</div>
<h3>白色背景（模拟浅色系统）</h3>
<div class="row">
  <div class="card bg-light"><label>浅色</label><img src="data:image/png;base64,__L192__" width=96 height=96></div>
  <div class="card bg-light"><label>深色</label><img src="data:image/png;base64,__D192__" width=96 height=96></div>
</div>
<h3>深色背景（模拟深色系统）</h3>
<div class="row">
  <div class="card bg-dark"><label>浅色</label><img src="data:image/png;base64,__L192__" width=96 height=96></div>
  <div class="card bg-dark"><label>深色</label><img src="data:image/png;base64,__D192__" width=96 height=96></div>
</div>
</body></html>'''

html = tpl.replace('__L512__', l512).replace('__D512__', d512).replace('__L192__', l192).replace('__D192__', d192)
Path(r'D:\desktop\bilibilimusic\scripts\icon_work\preview.html').write_text(html, encoding='utf-8')
print('HTML written, len:', len(html))
