"""template.html에 core.js와 ui.js를 넣어 한 파일짜리 시뮬레이션 페이지(index.html)를 만든다.

사용법: python build.py
"""
import pathlib

root = pathlib.Path(__file__).parent
tpl = (root / 'template.html').read_text(encoding='utf8')
core = (root / 'core.js').read_text(encoding='utf8')
ui = (root / 'ui.js').read_text(encoding='utf8')
assert '</script' not in core and '</script' not in ui

font = '\n'.join(
    '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/nanum-gothic@5.3.0/korean-%d.css">' % w
    for w in (400, 700, 800))
page = (tpl.replace('/*FONT*/', font)
           .replace('<script>/*CORE*/</script>', '<script>\n' + core + '\n</script>')
           .replace('<script>/*UI*/</script>', '<script>\n' + ui + '\n</script>'))
(root / 'index.html').write_text(page, encoding='utf8')
print('index.html', len(page.encode('utf8')), 'bytes')
