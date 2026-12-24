# Add a coding tool

An adapter describes one coding tool in about 60 lines. The scheduler, the process runner and the page know only this description and never the name of a tool.

## What a tool needs

- It runs once without questions and then ends.
- It reads the prompt from standard input, so that the text never shows up in the list of processes.
- It prints progress as one JSON object per line.
- Its own commands, extensions and network access can be switched off with arguments or settings.
- It can use a model server on this computer (for tests that cost nothing).

## Steps

1. **Read how the tool really behaves.** Install it yourself, run it by hand on a sample, and save what it prints. Do not trust the documentation alone.
2. **Write `src/harness/<id>.ts`** and export a `Harness` from `src/harness/types.ts`:

   | Part | Purpose |
   | --- | --- |
   | `id`, `label`, `command`, `homepage`, `license`, `install` | Who it is. HIVE only starts a file that has the name in `command` |
   | `capabilities` | What it can do. Say `false` when you are not sure |
   | `confinement`, `guarded` | `own` only if the tool has a sandbox and you tested it. Otherwise `guard`, and HIVE runs it only inside the macOS sandbox |
   | `login` | A question about the login that makes no model call |
   | `limits` | Sentences for the owner about what does not work |
   | `prepare(job)` | Arguments, environment, prompt and files for one run |
   | `reader()` | Translates each printed line into text, tool, usage, final or error |

   `src/harness/pi.ts` is the shortest example.
3. **Add the id** to `HARNESS_IDS` in `src/shared/contracts.ts`, the adapter to `src/harness/registry.ts`, a label with a colour to `src/shared/tools.ts`, and a little helper to `CHARMS` in `web/colony/props.ts`. TypeScript names any place that you forgot.
4. **Test it without a model.** Add the format of its output to `test/unit/harness.test.ts`. Then add the tool to `test/tools/real.test.ts`, which runs the real program against a scripted model server, and to `test/tools/clients.test.ts` if it can use MCP:

   ```sh
   npm run test:tools
   ```
5. **Try it once with a real local model:** `node test/model/tools.ts <id>`.
6. **Write down the result** in [integrations](integrations.md), with version and date. Use "live verified" only for what you have seen.

## Rules

- Never read, copy or print a login. `own.read` names files that the *tool* may read. HIVE does not open them.
- `own.write` names only the login and pure data. Never settings, hooks, extensions, instructions or programs: they would run later without a sandbox. Add the paths of your tool to `test/unit/escape.test.ts` and `test/tools/hostile.test.ts`.
- Never use a switch that turns off all permission questions, unless HIVE's sandbox stands around the tool and the tool has only the abilities that the task needs.
- Access `none` means no files at all. `read` means that a change in the copy is thrown away. `write` still means a copy.
- An unknown line is ignored. A missing final answer is an error and never a success.
- Report failures through `failure()`. It decides whether another attempt makes sense.
- Settings for a run go into the folders of the job, never into the home folder.
