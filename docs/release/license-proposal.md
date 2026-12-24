# License proposal

**Status: waiting for the owner. Nothing here is in force.** The repository has no `LICENSE` file on purpose.

## Proposal: Apache License 2.0

- Everybody may use, change and share HIVE, also in products, if they keep the notices and mark their changes.
- Contributors grant the use of their patents for their contribution. The MIT license does not say this.
- It gives no right to the name HIVE or the look of the village as a brand.
- It is the license of Codex and compatible with the MIT parts that HIVE uses.

MIT would be shorter and also fits. A copyleft license such as the AGPL would oblige others to publish changed versions, and some companies would not use HIVE then.

## What HIVE contains from others

| Part | Version | License | Where it ends up |
| --- | --- | --- | --- |
| Preact | 11.3.0 | MIT | In the page and the website |
| esbuild | 0.28.2 | MIT | On your computer, builds the page |
| Jersey 15 | 5.3.1 (package) | SIL OFL 1.1 | Served with the page and the website |
| Atkinson Hyperlegible Next | 5.3.1 (package) | SIL OFL 1.1 | Served with the page and the website |
| TypeScript | 7.1.2 | Apache-2.0 | Development only |
| Playwright | 1.66.1 | Apache-2.0 | Development only |
| axe-core and its Playwright package | 4.14.1 | MPL-2.0 | Development only, not changed and not passed on |
| Types for Node.js | 26.6.12 | MIT | Development only |

All of them allow this use. Package files are installed by npm and are not in the repository. The website includes the license texts of both fonts. An archive of the built website should also name Preact.

- **Pictures:** the village, the characters, all icons and the little helpers are drawn by code in this repository. No picture came from outside.
- **Sound:** a few bells, made by code.
- **Coding tools:** HIVE starts programs that the owner has installed. It contains none of their code. The adapters were written from their documentation and by looking at their output. Their names are used only to say what HIVE works with. The helpers are not their logos.
- **FORGE:** its source was read during planning. No code was taken over.
- **Text and code** were written with the help of AI. The owner should know that the protection of such work by copyright is not settled in every country.

## To do after approval

1. Add the unchanged text of the Apache License 2.0 as `LICENSE`, and a short `NOTICE` with name and year.
2. Set `"license": "Apache-2.0"` in `package.json`, replace the last section of the README, and set `license` in `site/data.ts`.
3. State in `CONTRIBUTING.md` that contributions come under the same license.

This is a technical overview and not legal advice.
