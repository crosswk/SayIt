"""Draws the QR codes in the site's footer: server/web/img/qr/*.png.

The three platforms hand out codes in three different styles (a cartoon, dots, a square with a logo).
Read once and drawn again the same way, they look like one set. PNG, not SVG: WeChat's long-press
recognition does not work on SVG images.   python server/site/make-qr.py   (needs segno)
"""
import os
import segno

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'img', 'qr')
CODES = {
    'wechat': 'http://weixin.qq.com/r/mp/PUWEnCTEwXm_rWD-9xAv',
    'bilibili': 'https://space.bilibili.com/408773931',
    'xiaohongshu': 'http://xhslink.com/m/AKvGPMtRLPZ',
}

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, url in CODES.items():
        # Same version for all, so the modules are the same size side by side.
        segno.make(url, error='m', version=4, micro=False).save(os.path.join(OUT, name + '.png'), scale=10, border=0, dark='#18181b', light='#ffffff')
        print(name, url)
