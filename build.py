"""Build dist/Delivery Desk.html: src/index.html with SheetJS inlined so it runs offline.
Usage: python3 build.py path/to/xlsx.full.min.js   (SheetJS 0.18.5, e.g. from cdnjs)"""
import sys,pathlib
src=pathlib.Path('src/index.html').read_text(encoding='utf-8')
x=pathlib.Path(sys.argv[1]).read_text(encoding='utf-8')
i=src.index('<script>\n{')
out=src[:i]+'<script>/* SheetJS Community Edition 0.18.5, Apache-2.0 */\n'+x+'\n</script>\n'+src[i:]
out=out.replace('<title>Delivery Desk prototype</title>','<title>Delivery Desk</title>',1)
pathlib.Path('dist/Delivery Desk.html').write_text(out,encoding='utf-8')
print('wrote dist/Delivery Desk.html')
