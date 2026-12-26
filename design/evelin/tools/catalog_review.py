"""Сторінка «на касі → на сайті» для назв і описів товарів (трек ПШ, фаза ПШ5-А).

Читає таблицю `design/evelin/content/catalog-texts.json` і складає ОДИН файл HTML,
який відкривається на телефоні без мережі: мініатюри фото вшито в сам файл.
Нічого не пише в магазин і нікуди, крім файла результату.

    python3 design/evelin/tools/catalog_review.py [--thumbs DIR] [--out FILE]

`--thumbs DIR` — тека з мініатюрами `<id>.webp`; якої мініатюри немає, ту буде
завантажено з відкритої адреси фото (`https://the-live.shop/pos-uploads/…`) і
покладено туди ж. Типово — тимчасова тека. Залежностей, крім Python 3, немає.
"""
import argparse
import base64
import html
import json
import pathlib
import tempfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
TABLE = ROOT / 'content' / 'catalog-texts.json'
PHOTO_HOST = 'https://the-live.shop'
SHOP = 'https://evelinkids.com.ua'   # a tap on a photo opens the product's own page


def thumb_bytes(item, folder):
    """The small public copy of the product's photo, cached in `folder`."""
    if not item.get('thumb'):
        return None
    cached = folder / f"{item['id']}.webp"
    if not cached.exists() or cached.stat().st_size == 0:
        with urllib.request.urlopen(PHOTO_HOST + item['thumb'], timeout=30) as answer:
            cached.write_bytes(answer.read())
    return cached.read_bytes()


def card(item, folder):
    esc = html.escape
    data = thumb_bytes(item, folder)
    photo = (f'<img alt="" width="132" height="132" src="data:image/webp;base64,{base64.b64encode(data).decode()}">'
             if data else '<div class="nophoto">немає фото</div>')
    facts = ' · '.join(x for x in [
        ', '.join(s for s in item['sizes'] if s),
        ', '.join(item['colors']),
        '' if item['available'] else 'немає в наявності',
    ] if x)
    parts = [
        f'<article id="t{item["id"]}"><a class="ph" href="{SHOP}/p/{item["id"]}" target="_blank" rel="noopener">{photo}<b>№ {item["id"]}</b></a><div class="tx">',
        f'<p class="was">На касі лишається: {esc(item["old_name"])}</p>',
        f'<h3><span class="site">На сайті:</span> {esc(item["name"])}</h3>',
        f'<p class="desc">{esc(item["description"])}</p>' if item['description'] else '<p class="none">Опису немає: потрібне фото.</p>',
        f'<p class="facts">{esc(facts)}</p>' if facts else '',
        f'<p class="q">Питання: {esc(item["question"])}</p>' if item.get('question') else '',
        '</div></article>',
    ]
    return ''.join(parts)


def page(doc, folder):
    items = doc['items']
    esc = html.escape
    asked = [i for i in items if i.get('question')]
    no_photo = [i for i in items if not i['has_photo']]
    no_size = [i for i in items if i['size_missing']]
    names_before = len({i['old_name'].strip().lower() for i in items})
    names_after = len({i['name'] for i in items})
    out = ['''<!doctype html><html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evelin Kids — нові назви й описи товарів</title>
<style>
:root{color-scheme:light}
body{margin:0;background:#F7EFE3;color:#2B2440;font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:16px}
h1{font-size:24px;line-height:1.2;margin:8px 0}
h2{font-size:20px;margin:32px 0 4px;padding-top:12px;border-top:2px solid #7A2E5A}
h2 small{font-weight:400;color:#6B6480}
.lead{background:#fff;border-radius:14px;padding:14px 16px;margin:12px 0}
.lead p{margin:6px 0}
.nums{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:12px 0}
.nums div{background:#fff;border-radius:12px;padding:10px 12px}
.nums b{display:block;font-size:22px;color:#7A2E5A}
nav a{display:inline-block;margin:3px 6px 3px 0;padding:5px 10px;border-radius:99px;background:#fff;color:#1F3A6E;text-decoration:none;font-size:14px}
article{display:flex;gap:12px;background:#fff;border-radius:14px;padding:10px;margin:10px 0}
.ph{flex:0 0 132px;text-align:center;text-decoration:none}
.ph img,.nophoto{display:block;width:132px;height:132px;border-radius:10px;object-fit:cover}
.nophoto{background:#EFE6D6;color:#6B6480;font-size:13px;line-height:132px}
.ph b{display:block;margin-top:4px;font-size:13px;color:#6B6480;font-weight:600}
.tx{min-width:0;flex:1}
.was{margin:0;color:#6B6480;font-size:14px}
.site{font-weight:400;color:#6B6480;font-size:14px}
h3{margin:2px 0 4px;font-size:17px;line-height:1.25}
.desc{margin:0 0 4px}
.none{margin:0 0 4px;color:#6B6480;font-style:italic}
.facts{margin:0;color:#6B6480;font-size:13px}
.q{margin:6px 0 0;padding:6px 10px;border-radius:10px;background:#FFE9A8;font-size:15px}
ul.plain{padding-left:20px}
ul.plain li{margin:4px 0}
@media(max-width:420px){.ph{flex-basis:96px}.ph img,.nophoto{width:96px;height:96px}.nophoto{line-height:96px}}
</style></head><body><main>''']
    out.append('<h1>Evelin Kids — нові назви й описи товарів</h1>')
    out.append('<div class="lead"><p><b>Це чернетка. У магазині ще нічого не змінено.</b></p>'
               '<p><b>Назви на касі не змінюються</b>: касир, чек, цінник і пульт ефіру лишаються такими, як є. '
               'Нові назви й описи бачать лише покупці на сайті.</p>'
               '<p>Назви й описи написано за фото кожного товару. Того, чого на фото не видно й чого не було у вашій назві, '
               'в описах немає: ні складу тканини, ні розмірів, ні обіцянок.</p>'
               '<p>Перегляньте, будь ласка. Якщо все добре — достатньо сказати «так». Якщо щось не так — '
               'назвіть номер товару й що виправити. Дотик до фото відкриває товар на сайті.</p></div>')
    out.append('<div class="nums">'
               f'<div><b>{len(items)}</b>товарів у списку</div>'
               f'<div><b>{names_before} → {names_after}</b>різних назв (каса → сайт)</div>'
               f'<div><b>{sum(1 for i in items if i["description"])}</b>описів написано</div>'
               f'<div><b>{len(asked)}</b>питань до вас</div></div>')
    out.append('<nav>' + (f'<a href="#asked">Питання · {len(asked)}</a>' if asked else '')
               + ''.join(f'<a href="#{t["code"]}">{esc(t["name"])} · {sum(1 for i in items if i["type"] == t["code"])}</a>' for t in doc['types'])
               + f'<a href="#nophoto">Без фото · {len(no_photo)}</a><a href="#nosize">Без розміру · {len(no_size)}</a></nav>')
    if asked:
        out.append(f'<h2 id="asked">Питання <small>— {len(asked)}, де з фото не зрозуміло</small></h2>')
        out.append('<p>Якщо не відповісте — лишиться так, як написано: про набір чи комплект там нічого не сказано.</p>')
        out.append('<ul class="plain">' + ''.join(
            f'<li><a href="#t{i["id"]}">№ {i["id"]} {esc(i["name"])}</a> — {esc(i["question"])}</li>' for i in asked) + '</ul>')
    for t in doc['types']:
        group = sorted((i for i in items if i['type'] == t['code']), key=lambda i: (not i['has_photo'], i['name']))
        out.append(f'<h2 id="{t["code"]}">{esc(t["name"])} <small>— {len(group)}</small></h2>')
        out.extend(card(i, folder) for i in group)
    out.append(f'<h2 id="nophoto">Без фото <small>— {len(no_photo)}</small></h2>')
    out.append('<p>У цих товарів немає фото, тому назву лише приведено до ладу, а опису немає. '
               'Коли з’явиться фото — допишу.</p>')
    out.append('<ul class="plain">' + ''.join(
        f'<li><a href="#t{i["id"]}">№ {i["id"]}</a>: {esc(i["old_name"])} → {esc(i["name"])}</li>'
        for i in sorted(no_photo, key=lambda i: i['name'])) + '</ul>')
    out.append(f'<h2 id="nosize">У картці не вказано розмір <small>— {len(no_size)}</small></h2>')
    out.append('<p>У цих товарів є варіант без розміру. На сайті покупець бачить порожній вибір. '
               'Розмір ставиться в картці товару на касі.</p>')
    out.append('<ul class="plain">' + ''.join(
        f'<li><a href="#t{i["id"]}">№ {i["id"]}</a> {esc(i["name"])}</li>' for i in sorted(no_size, key=lambda i: i['name'])) + '</ul>')
    out.append('</main></body></html>')
    return '\n'.join(out)


def main():
    args = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    args.add_argument('--thumbs', type=pathlib.Path)
    args.add_argument('--out', type=pathlib.Path, default=ROOT / 'content' / 'out' / 'catalog-review.html')
    opts = args.parse_args()
    folder = opts.thumbs or pathlib.Path(tempfile.mkdtemp(prefix='catalog-thumbs-'))
    folder.mkdir(parents=True, exist_ok=True)
    doc = json.loads(TABLE.read_text(encoding='utf-8'))
    opts.out.parent.mkdir(parents=True, exist_ok=True)
    opts.out.write_text(page(doc, folder), encoding='utf-8')
    print(f'{opts.out} — {opts.out.stat().st_size // 1024} КБ, товарів: {len(doc["items"])}')


if __name__ == '__main__':
    main()
