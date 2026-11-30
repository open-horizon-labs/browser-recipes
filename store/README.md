# Chrome Web Store listing assets

Upload these on the item's **Store listing** tab. The extension icons in `extension/icons/` ship in the package.

| File | Store field | Size |
| --- | --- | --- |
| `screenshot-1280x800.png` | Screenshot (at least one is required) | 1280x800 |
| `promo-small-440x280.png` | Small promo tile (optional; items without one are listed after items that have one) | 440x280 |
| `../extension/icons/icon-128.png` | Store icon, read from the package | 128x128, 96x96 artwork with 16 px transparent padding |

For the **Privacy policy** field on the Privacy practices tab, use `https://github.com/open-horizon-labs/browser-recipes/blob/main/PRIVACY.md` after [PRIVACY.md](../PRIVACY.md) is on `main`.

The screenshot shows the real side panel from a build, running a recipe against a synthetic local page. It contains no account or site data. To capture it again after a UI change:

```sh
npm run build
(cd integration && npm ci && npx playwright-core install chromium)
node integration/store-screenshot.mjs
```

The icons and promo tile are drawn from the SVGs here. `icon.svg` makes the 48 and 128 sizes, and `icon-small.svg` makes the 16 and 32 sizes, which have no padding or run badge so they stay legible in the toolbar. To render them again:

```sh
rsvg-convert -w 128 -h 128 store/icon.svg -o extension/icons/icon-128.png
rsvg-convert -w 48 -h 48 store/icon.svg -o extension/icons/icon-48.png
rsvg-convert -w 32 -h 32 store/icon-small.svg -o extension/icons/icon-32.png
rsvg-convert -w 16 -h 16 store/icon-small.svg -o extension/icons/icon-16.png
rsvg-convert -w 440 -h 280 store/promo-small.svg | magick - -background '#0b2f66' -flatten -alpha off store/promo-small-440x280.png
```

`npm test` checks every size.
