# DeepPage
A PDF Reader

## Reader defaults

- The desktop window starts maximized. New PDFs open at fit-to-width.
- Home and Settings are at the left of the compact tab bar. Settings contains
  appearance, keyboard shortcuts, translation engine, gateway credentials and
  interface language (English by default, Simplified Chinese, Traditional Chinese).
- Translation opens directly in live, side-by-side mode using AI by default.
  Configure an API token on first use; machine translation is available in Settings.
  Only the current page and its neighbours are translated. Completed pages are
  cached for the open PDF and reused when resizing, rotating or reopening translation.
- Original and translated pages share geometry and buffered PDF rendering. Zooming
  keeps the previous canvas visible until its sharper replacement is ready; Chinese
  overlays remain mounted and scale independently from rendering or network activity.

Run `npm run dev` for browser development without installation or `npm run desktop`
for the desktop development window. Run `npm run build` followed by `npm test` for
the browser regression suite (isolated preview port 1431).
