# Visual CSS Editor

A self-contained, same-origin iframe CSS editor. Click an element in the preview, tweak properties in the sidebar, download the resulting stylesheet.

## Files
- `index.html` — editor shell (iframe + sidebar)
- `editor.js` — editor logic (picker, property panel, history, export)
- `sample.html` — the page being styled (swap this for your user's page)

## Run

Any static file server works. From this directory:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

The iframe must be **same-origin** with the editor — the browser blocks the parent from touching a cross-origin iframe's DOM. If your user pages live on S3, proxy them through your domain or serve the editor on the same host.

## Features
- Click-to-pick any element (hover highlight, selected outline)
- Unique CSS selector generated via `@medv/finder`
- 13 common properties in a sidebar (color, font, spacing, layout)
- Live preview via an injected `<style>` tag
- Undo / redo (Cmd+Z / Cmd+Shift+Z)
- Viewport switcher (desktop / tablet / mobile)
- Copy CSS to clipboard or download as `custom.css`

## Replacing the sample page
Change the `src` on the iframe in `index.html`. The page must be served from the same origin as `index.html`.

## Wiring up S3 upload
Replace the `exportBtn` click handler's blob-download with a `fetch` / presigned-URL PUT to your backend. The CSS string is already serialized in `serializeCSS()`.

## Known limitations (MVP)
- No pseudo-state editing (`:hover`, `:focus`)
- No media-query authoring (viewport switcher is preview-only)
- Selectors aren't re-validated if the underlying markup changes
- Specificity follows the source order — injected rules may lose to more-specific existing rules
