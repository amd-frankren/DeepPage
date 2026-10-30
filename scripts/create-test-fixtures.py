"""Optional fixture regeneration: pip install reportlab pypdf (not needed to run tests)."""
from pathlib import Path

from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from pypdf import PdfReader, PdfWriter

root = Path('tests/fixtures')
root.mkdir(parents=True, exist_ok=True)
pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
doc = canvas.Canvas(str(root / 'chinese.pdf'), pagesize=(595, 842))
doc.setTitle('中文阅读测试')
doc.setFont('STSong-Light', 23)
doc.drawString(55, 750, '你好，深页阅读器')
doc.setFont('STSong-Light', 13)
doc.drawString(55, 715, '这是一份中文 PDF，用来验证离线字体、搜索和文字选择。')
doc.setFont('Helvetica', 12)
doc.drawString(55, 675, 'Chinese PDF test / mixed page sizes / 20 pages')
doc.showPage()
doc.setPageSize((842, 595))
doc.setFont('Helvetica', 25)
doc.drawString(55, 500, 'A landscape page')
doc.showPage()
doc.setPageSize((595, 842))
for index in range(3, 21):
    doc.setFont('Helvetica', 25)
    doc.drawString(55, 750, 'Lazy rendering test - page %s' % index)
    doc.showPage()
doc.save()

writer = PdfWriter()
writer.append(PdfReader('public/guide.pdf'))
writer.encrypt('deeppage-test')
with (root / 'password.pdf').open('wb') as target:
    writer.write(target)
print('Created Chinese/mixed-size and password-protected PDF fixtures.')
