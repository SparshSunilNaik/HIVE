# The website

The public page is one static page in `site/`. It needs no server, sets no cookies, counts nobody and loads nothing from other sites.

```sh
npm run build:site   # writes site/dist
npm run site         # builds it and shows it at http://127.0.0.1:4484/HIVE/
```

The preview uses the address path `/HIVE/`, as GitHub Pages does. All links inside the page are relative, so it also works below any other path.

## Where the content comes from

| Part | Source |
| --- | --- |
| Text | `site/page.ts` |
| Village and characters | Drawn by the code of the app in `web/colony/`. `scripts/build-site.ts` also makes still pictures of them |
| Demonstration | `site/festival.json`, the event journal of a real run of the scripted demo. Record it again with `node scripts/record-demo.ts` |
| Numbers | `site/results.json`, from experiments of the laboratory. Measure them again with `node scripts/lab-results.ts` |
| Coding tools | Versions and described changes in `site/data.ts`, by hand. The last column is measured, in `site/results.json` |
| Pictures of the app | `docs/images/`, from `npm run screenshots` |

The page says that the festival is scripted, which small model was used, and where a swarm did worse. Keep it that way: change a number only by measuring it.

## Tests

`test/e2e/site.test.ts` checks the page in one browser engine. `HIVE_BROWSER=firefox npm run test:e2e` chooses another: `chromium`, `firefox`, `webkit`, or `chrome` for the installed one. The tests cover the recording, the keyboard, six widths, day and night with the axe rules, less motion, no scripts, and that no request leaves the page.

## Publishing

**The page is not published. This is a decision for the owner.** GitHub Pages can serve it in two ways, and both start a run of GitHub Actions:

1. A workflow of your own that uploads `site/dist`.
2. "Deploy from a branch". GitHub then starts its own workflow, "pages build and deployment", for every change. The file `.nojekyll` only skips Jekyll, not the run.

This project was built under the rule that no Actions run may happen, so neither was set up. For a public repository, runs on GitHub's standard machines are free of charge, but they are still runs. Once the owner allows them, the second way needs no workflow file:

```sh
npm run build:site
git worktree add --orphan -b gh-pages ../hive-pages
cp -R site/dist/. ../hive-pages/
cd ../hive-pages && git add -A && git commit -m "Publish the website" && git push origin gh-pages
```

Then choose Settings, Pages, "Deploy from a branch", `gh-pages`, `/ (root)` on GitHub. The page appears at https://sparshsunilnaik.github.io/HIVE/.
