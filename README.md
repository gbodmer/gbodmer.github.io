# gbodmer.github.io

Personal website of Guy Bodmer, built with plain HTML and CSS and hosted on GitHub Pages.

Live at: https://gbodmer.github.io

## Editing

- `index.html` – the content (text, sections, projects)
- `style.css` – the design (colours, layout, fonts)

To preview locally, open `index.html` in a browser, or use the **Live Server** extension in VS Code.

To publish changes: commit and push to `main`. GitHub Pages updates the site within a minute or two.

## 3D scenes

- `landing.css` – the dark product-page layer, scroll stages and animations
- `src/scene.js` – the three.js scenes (skating payload, ratchet), modelled in code
- `js/scene.js` – the bundled, minified file the page loads (three.js is bundled in, so the page needs no CDN)

After editing `src/scene.js`, rebuild the bundle:

```
npm i three esbuild
npx esbuild src/scene.js --bundle --minify --format=esm --outfile=js/scene.js
```
