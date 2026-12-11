# Design Packages Timeline

A read-only monday board view on the Packages board. For the design team and Design Managers it shows a timeline
per package (plan start to planned and critical call-off and site, with float buffer, outstanding actions and the
remaining approval chain), open and closed packages by deliverable type, and upcoming actions. It can be filtered
by project and downloaded as PDF.

| | |
|---|---|
| App ID | 11799337 |
| Hosted on | Packages (Timeline view) |
| Used by | Design team and Design Managers |

## Files

| File | What it holds |
|---|---|
| `index.html` | Page layout; loads the files below |
| `css/styles.css` | All styles |
| `js/monitoring.js` | Error monitoring: sends errors to the central Error Ingest workflow (loaded first) |
| `js/monday-sdk.js` | The monday SDK (`monday-sdk-js` 0.5.9), bundled in the repo |
| `js/report-engine.js` | Runtime configuration, application state and report rendering |
| `js/monday-integration.js` | monday SDK connection, API version, queries and data loading |

Every column is found by title, so renaming a column the view uses breaks it (handover document, Section 7.4.5).
Loaded data is cached per board in app storage.

## monday.com API version

All monday.com calls use API version **2026-07**, the same as the n8n workflows (handover document, Section 9.1).
It is set in `js/monday-integration.js` (`var API_VERSION = "2026-07";`), and every call goes through
`mondayApi()` in that file.

To move to a newer API version, change that line, test on a test board, and release.

## Deploying

Pushing to `main` deploys through `.github/workflows/deploy.yml`, which calls Holden's shared monday deploy
workflow (`Holden-Installations/shared-workflows`, `monday-deploy.yml`). Pull requests to `main` run it too, and
it can be started by hand from the Actions tab. It needs the `MONDAY_API_TOKEN` repository secret.

`index.html` adds a fresh `?v=` stamp to the CSS and script files on every load, so browsers always fetch the
latest copy; there is no stamp to bump.

Release steps (handover document, Section 8.7.5):
1. Make the change on a branch and open a pull request.
2. Test it against a test board.
3. Merge; the pipeline deploys it to monday code as a new app version.
4. Tag the release and record it in the app version register (handover document, Section 9.3).
