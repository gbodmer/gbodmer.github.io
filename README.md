# gbodmer.github.io

Personal website of Guy Bodmer, built with plain HTML and CSS and hosted on GitHub Pages.

Live at: https://gbodmer.github.io

## Editing

- `index.html` – the content (text, sections, projects)
- `style.css` – the design (colours, layout, fonts)

To preview locally, open `index.html` in a browser, or use the **Live Server** extension in VS Code.

To publish changes: commit and push to `main`. GitHub Pages updates the site within a minute or two.

## 3D scrolling

- `landing.css` – the dark look and every scroll-driven 3D effect (hero, project deck, sport ring, film screen)
- `main.js` – measures the scroll position and hands it to the CSS as numbers (`--s`, `--p`); no libraries
- `src/scene.js` – the three.js stage for the ice-skateable payload (rotating model, exploded view)
- `js/scene.js` – the bundled file the page loads (three.js is bundled in, so the page needs no CDN)
- `media/skate/*.bin` – simplified meshes of the real parts (16-bit positions + triangle indices)
- `img/share.jpg` – the preview card shown when the link is shared (LinkedIn, WhatsApp, ...)

After editing `src/scene.js`, rebuild the bundle:

```
npm i three esbuild
npx esbuild src/scene.js --bundle --minify --format=esm --outfile=js/scene.js
```

With JavaScript off or "reduce motion" on, the page falls back to a plain static layout.
