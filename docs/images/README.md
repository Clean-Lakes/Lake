# README images

`wechat.svg` is the WeChat logo previously used in the README contact section. It comes from SuperTinyIcons and is distributed under the MIT license. [Source](https://github.com/edent/SuperTinyIcons/blob/master/images/svg/wechat.svg) · [License](wechat.LICENSE)

## Specialist collaboration animation

`lake-specialists-light.webp` and `lake-specialists-dark.webp` show a fictional release check in the React workbench in a 20.69-second loop. Three specialists receive tasks and work in parallel. The animation follows the operations specialist's to-do through a Kubernetes check, opens the release tool result, and shows how each specialist reports back. It ends by reopening the Kubernetes tool's inputs and result from the completed task.

Use the Vite command below and open `/test/fixtures/readme-macos.html?theme=light&session=readme-release-group&replay=specialists` or the matching dark URL. Set the viewport to **1200 × 840** at device scale 1 and resize the sidebar to 340 pixels. Record directly from the viewport and encode the frames with `img2webp`.

1. Call `window.lakeReadmeCapture.advanceReplay(1)` through `advanceReplay(3)` to assign the tasks, start them, and issue the tools. Expand the operations specialist's live tool group at step 3.
2. Advance to step 4 to show the deployment result and completed to-do. At step 5, expand the release specialist's tool result while the operations report is visible. Advance through steps 6 and 7 to finish the reports and show the summary.
3. Expand the three specialist reports. Collapse the sidebar, open the operations specialist's execution details, and scroll the expanded tool call into view to show its saved inputs and result.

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
