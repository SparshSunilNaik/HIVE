# Contributing

HIVE is in maintenance: corrections are welcome, larger features are not planned.

Thank you for helping the colony. Bug reports, tests on other computers and small, clear changes are the most useful.

1. **Tell us first** about larger changes, in an issue. It saves you work that does not fit.
2. **Start with a test** that shows the fault or the new behaviour.
3. **Run `npm run check`** before you send a pull request. There is no automatic check on GitHub. [How to test](docs/testing.md).
4. **One idea in one commit**, with a message such as `fix: stop waits for running tools`. We use `feat`, `fix`, `test`, `docs`, `perf`, `security`, `refactor` and `build`.

What matters here:

- **Honest results.** Never let something look more certain, more tested or more real than it is. Simulations are always labelled.
- **The owner decides.** Nothing starts, leaves the computer or costs money without a clear yes.
- **Few dependencies.** The server uses only Node.js. A new package needs a good reason.
- **Plain words** in the app and in the documents. Short sentences, no jargon.
- **The village stays the village.** Pictures are drawn by code in `web/colony`. Movement shows recorded events, and decoration never pretends to be work.

To connect another coding tool, follow the [adapter guide](docs/adapters.md).

What you contribute comes under the [Apache License 2.0](LICENSE), like the rest of HIVE. Only send work that you may give away, and name the source and license of anything that is not your own.

Do not include keys, private documents, full paths of your computer or copied artwork. Report security problems as described in [SECURITY.md](SECURITY.md), not in an issue.
