# Known limitations

HIVE 1.0 is young software for one person. It was tested by its makers and by AI reviewers, on one computer. It has not been used by many people, and no human specialist has audited its security. Do not call it ready for production.

- **Tested on one computer:** macOS on an Apple M4 with Node 26. The app and the website were tested in Chromium, Firefox and WebKit, the engine of Safari. Linux, Windows, real phones and screen readers were not tested. Memory pressure is measured on macOS only.
- **One real model tested:** `qwen3:4b` through Ollama, one call at a time. OpenAI-compatible servers were tested only against a scripted server.
- **Coding tools need macOS.** Three of the four run only inside the macOS sandbox. Codex brings its own, but HIVE with Codex was not tested on another system.
- **Coding tools were not tested with accounts,** because that uses a subscription or costs money. With the small local model they made a change that the task described, Codex only once in two attempts. None of them found a small mistake by itself. [Details](integrations.md).
- **HIVE does not change your project.** You apply the patch yourself. A large project is copied for each run, which takes about a second for 2,000 files. Folders over 400 MB or 20,000 files are refused.
- **Tests decide what "tested" means.** A change can pass your tests and still be wrong.
- **Secrets are recognised by the names of files.** A password inside an ordinary file is copied with it.
- **Small models make mistakes.** Checked quotes exist in your sources, but the conclusions can still be wrong.
- **No web research.** Agents work with text you supply, one folder you allow, the built-in tools, and coding tools without a browser.
- **Suggested strategies follow simple rules.** HIVE looks at your finished missions of the same kind and says what it saw, but it does not learn.
- **Text only.** PDF, Word and images have to be converted first. A document can have up to 2 MB.
- **Token counts come from the model server.** Before a call starts, HIVE reserves an estimate for its text and its longest possible answer. The estimate counts four characters as one token, so a text in another script can go a little over the limit.
- **One owner, one computer.** There are no accounts. Everybody who has the access key can do everything.
- **The journal grows** until you delete missions. Deleting a mission removes its results and its events, and the journal notes the deletion.
- **The laboratory** uses small suites. They show tendencies on your computer, not general truths.

Not planned for this version: remote workers, Windows packages, connections to external memory, and native apps.
