# Known limitations

- **Tested on one computer:** macOS on an Apple M4 with Node 26, in Chromium. Linux, Windows, Safari and Firefox were not tested. Memory pressure is measured on macOS only.
- **One real model tested:** `qwen3:4b` through Ollama, one call at a time. OpenAI-compatible servers were tested only against a scripted server.
- **Small models make mistakes.** Checked quotes exist in your sources, but the conclusions can still be wrong.
- **Web research, code execution and file changes are not possible.** Agents work with text you supply, one folder you allow, and the built-in tools.
- **Worker threads are not a security sandbox.** This is why no generated code runs.
- **Suggested strategies follow simple rules.** HIVE does not learn from earlier missions which one works best.
- **Text only.** PDF, Word and images have to be converted first. A document can have up to 2 MB.
- **Token counts come from the model server.** Before a call starts, HIVE reserves an estimate for its text and its longest possible answer. The estimate counts four characters as one token, so a text in another script can go a little over the limit.
- **One owner, one computer.** There are no accounts. Everybody who has the access key can do everything.
- **The journal grows** until you delete missions. Deleting a mission removes its results and its events, and the journal notes the deletion.
- **The laboratory** uses small suites. They show tendencies on your computer, not general truths.

Planned for later, not part of 0.9: remote workers, university computers, Windows packaging, connection to external memory, GitHub Pages, and native apps.
