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

The page is at https://sparshsunilnaik.github.io/HIVE/. It was published on 24 December 2026, from the branch `gh-pages`, which holds only the built files. GitHub Pages is set to "Deploy from a branch", `gh-pages`, `/ (root)`.

To publish a new version, build it, test it, and commit the result to that branch:

```sh
npm run build:site
git fetch origin gh-pages
git worktree add -B gh-pages ../hive-pages origin/gh-pages
cp -R site/dist/. ../hive-pages/
cd ../hive-pages && git add -A && git commit -m "Publish the website" && git push origin gh-pages
```

Then test the published copy: `HIVE_SITE=https://sparshsunilnaik.github.io/HIVE/ node --test test/e2e/site.test.ts`. Browsers may show the old page for ten minutes.

**GitHub Actions:** the documents of GitHub say that every publication uses one run of its own workflow, and that such runs are free for a public repository. Here Actions is turned off, there is no workflow file, and the first publication worked without any run. Should GitHub ever refuse, the owner decides whether to turn Actions on.
