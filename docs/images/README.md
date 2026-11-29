# README images

`wechat.svg` is the WeChat logo previously used in the README contact section. It comes from SuperTinyIcons and is distributed under the MIT license. [Source](https://github.com/edent/SuperTinyIcons/blob/master/images/svg/wechat.svg) · [License](wechat.LICENSE)

## Specialist collaboration animation

`lake-specialists-light.webp` and `lake-specialists-dark.webp` show the React workbench handling a fictional release check in an 11.34-second loop. Three specialists work in parallel, report their findings, and appear in the report group beneath the summary. The animation finishes by opening those reports.

Use the Vite command below and open `/test/fixtures/readme-macos.html?theme=light&session=readme-release-group&replay=specialists` or the matching dark URL. Set the viewport to **1200 × 840** at device scale 1 and resize the sidebar to 340 pixels. Call `window.lakeReadmeCapture.advanceReplay(1)` through `advanceReplay(5)` in order to replay the status and replies as the application renders them. Open the three specialist reports once the summary appears. Record directly from the viewport and encode the frames with `img2webp`.

The fixture serves fictional records and events from memory and accepts only read requests.

## Lake v0.3.33 workbench

- `lake-workbench-light.jpg` and `lake-workbench-dark.jpg` show Pilot and three specialists replying under their own names. The viewport is **1200 × 840**.
- `lake-specialist-tasks-light.jpg` and `lake-specialist-tasks-dark.jpg` show a specialist's task history, including executors and dates. The viewport is **1200 × 780**.

These are direct browser captures of the actual React App with a macOS presentation frame, not native OS screenshots. The workspace, components, icons and themes use the shipping v0.3.33 application source, production commit `4fe9c9a3017f4867eae9b36cf685b95289930d3f`. The fixture supplies records and the frame; it does not modify application components or styles.

Capture fixture: [`readme-macos.html`](../../web-agent/web/test/fixtures/readme-macos.html) and [`readme-macos.tsx`](../../web-agent/web/test/fixtures/readme-macos.tsx). Its data is independent of the older SRE demonstration. Names, resources, messages, versions and measurements are fictional. The fixture uses read-only in-memory responses, rejects mutating API requests with HTTP 405, and substitutes local EventSource events. It uses no backend, Lake home, credentials, model service or business resource.

To reproduce the images, use this README update's capture fixture with the application source above, install the locked dependencies, and run from the repository root:

```sh
pnpm --dir web-agent exec vite --config web/vite.config.ts --host 127.0.0.1 --port 5198 --strictPort
```

Open `/test/fixtures/readme-macos.html?theme=light&session=demo-session-0` and the matching `theme=dark` URL. Capture the Pilot conversation at 1200 × 840. Click “服务器运维专员”, wait for four task rows, and capture at 1200 × 780. Use Chromium, device scale 1, reduced motion and JPEG quality 90; wait for fonts and layout to settle, move the pointer to the outer margin, and capture the viewport directly with `Page.captureScreenshot`. No image compositing or screenshot retouching is used. Stop the temporary Vite host afterward.

Both language READMEs share these images and select the matching light/dark asset with `<picture>`. The application UI is Chinese. Asset hashes, fixture provenance and checks are recorded in [`readme-0.3.33.json`](../validation/readme-0.3.33.json).
