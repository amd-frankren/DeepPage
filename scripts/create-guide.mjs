import { PDFDocument, StandardFonts, rgb, PDFName, PDFString } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const pdf = await PDFDocument.create();
pdf.setTitle('DeepPage | A little space. A deeper thought.');
pdf.setAuthor('DeepPage');
pdf.setSubject('An offline guide to your new PDF reader');
const serif = await pdf.embedFont(StandardFonts.TimesRoman);
const sans = await pdf.embedFont(StandardFonts.Helvetica);
const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
const green = rgb(.23, .42, .32), ink = rgb(.17, .22, .19), muted = rgb(.48, .53, .49);
const chapters = [
  { label: 'Welcome to DeepPage', title: ['A little space.', 'A deeper thought.'], sub: 'YOUR SPACE TO READ', body: [
    'Welcome to DeepPage, your quiet space for PDF documents.',
    'Open a file, find your place, and give the next page your attention.',
    'No accounts. No uploads. Just you and your documents.',
  ], sections: [['01', 'Make yourself at home', 'Drag a PDF into the window, or press Ctrl + O to open a local file.'], ['02', 'Pick up where you left off', 'DeepPage remembers your page for each recently opened document.'], ['03', 'Find the words that matter', 'Press Ctrl + F to search text across the entire document.']] },
  { label: 'Find your reading rhythm', title: ['Find your', 'reading rhythm.'], sub: 'BUILT FOR FOCUS', body: [
    'A good reader should get out of your way.',
    'Keep the tools you need close, and give the page room to breathe.',
    'DeepPage renders nearby pages as you scroll to manage memory.',
  ], sections: [['01', 'See the bigger picture', 'Use page thumbnails or the document outline to move between sections.'], ['02', 'Make the page fit', 'Choose Fit width, Fit page, or a zoom level from the toolbar.'], ['03', 'A space for every document', 'Keep up to eight PDFs open in tabs. Ctrl + W closes the current tab.']] },
  { label: 'Shortcuts for your flow', title: ['Less clicking.', 'More reading.'], sub: 'SMALL TOOLS, BETTER FLOW', body: [
    'The best shortcuts are the ones you already know.',
    'Try these while reading this guide in DeepPage.',
    'Press F1 at any time to see the keyboard reference.',
  ], sections: [['Ctrl + O', 'Open a PDF', 'Choose a local document with the native Windows file picker.'], ['Ctrl + F', 'Search this document', 'Search for DeepPage to try the full-document text search.'], ['Ctrl + / -', 'Zoom in or out', 'Press Ctrl + 0 to return to Fit width.'], ['Left / Right', 'Turn the page', 'Home goes to the beginning. End goes to the last page.']] },
  { label: 'Your files stay yours', title: ['Your documents.', 'Your space.'], sub: 'LOCAL BY DESIGN', body: [
    'DeepPage reads your PDF files on this device.',
    'Your document content is never sent to a server by the reader.',
    'Recently opened file paths and page numbers are saved locally.',
  ], sections: [['01', 'Ready when you are', 'All PDF rendering resources are bundled for offline reading.'], ['02', 'A note about scanned pages', 'Image-only scans can be viewed. Text search requires a text layer.'], ['03', 'A focused first edition', 'This version is a reader. PDF editing, OCR and annotations come later.']] },
];

for (const [index, chapter] of chapters.entries()) {
  const page = pdf.addPage([595, 842]);
  page.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(.993, .992, .977) });
  page.drawText('DEEP PAGE', { x: 55, y: 785, size: 10, font: bold, color: green });
  page.drawText('THE READING COLLECTION', { x: 355, y: 785, size: 8, font: sans, color: muted });
  page.drawLine({ start: { x: 55, y: 766 }, end: { x: 540, y: 766 }, thickness: .5, color: rgb(.83, .87, .82) });
  page.drawText(chapter.sub, { x: 55, y: 718, size: 8, font: bold, color: green });
  chapter.title.forEach((text, i) => page.drawText(text, { x: 52, y: 653 - i * 53, size: 45, font: serif, color: ink }));
  page.drawRectangle({ x: 55, y: 562, width: 33, height: 3, color: green });
  chapter.body.forEach((text, i) => page.drawText(text, { x: 55, y: 530 - i * 20, size: 11, font: sans, color: muted }));
  chapter.sections.forEach(([number, title, description], i) => {
    const y = 415 - i * 80;
    page.drawText(number, { x: 55, y, size: 10, font: bold, color: green });
    page.drawText(title, { x: 137, y, size: 13, font: bold, color: ink });
    // A small typesetting wrapper keeps long sentences inside the page margins.
    const words = description.split(' '); let line = '', lines = [];
    for (const word of words) { if (sans.widthOfTextAtSize(`${line} ${word}`, 10) > 390) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word; }
    lines.push(line);
    lines.forEach((text, j) => page.drawText(text, { x: 137, y: y - 22 - j * 15, size: 10, font: sans, color: muted }));
  });
  page.drawLine({ start: { x: 55, y: 70 }, end: { x: 540, y: 70 }, thickness: .5, color: rgb(.83, .87, .82) });
  page.drawText('ONE PAGE AT A TIME.', { x: 55, y: 48, size: 7, font: sans, color: muted });
  page.drawText(String(index + 1).padStart(2, '0'), { x: 525, y: 48, size: 9, font: bold, color: green });
}

const outline = pdf.context.obj({ Type: 'Outlines', Count: chapters.length });
const outlineRef = pdf.context.register(outline);
const entries = chapters.map((chapter, i) => pdf.context.obj({ Title: PDFString.of(chapter.label), Parent: outlineRef, Dest: [pdf.getPages()[i].ref, PDFName.of('Fit')] }));
const refs = entries.map(entry => pdf.context.register(entry));
entries.forEach((entry, i) => { if (i) entry.set(PDFName.of('Prev'), refs[i - 1]); if (i < refs.length - 1) entry.set(PDFName.of('Next'), refs[i + 1]); });
outline.set(PDFName.of('First'), refs[0]); outline.set(PDFName.of('Last'), refs.at(-1));
pdf.catalog.set(PDFName.of('Outlines'), outlineRef);
mkdirSync('public', { recursive: true });
writeFileSync('public/guide.pdf', await pdf.save());
console.log('Created offline reading guide (4 pages).');
