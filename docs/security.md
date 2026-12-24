# Security

HIVE is a program for one owner on one computer. It protects your data from other websites, from other local web pages, and from hostile text in documents and model answers. It does not protect against programs that already run under your user account: they can read `data/` directly.

## Access

- The server listens on 127.0.0.1 only. Requests with another host name are refused, which stops DNS rebinding.
- Every API call needs the access key, a random 256-bit value in `data/access-key` that only you can read. `npm run open` passes it to the page in the part of the address that browsers do not send to servers. The page removes it from the address and keeps it in its local storage.
- No cookies. Browsers share cookies between all ports of a computer, so another local page could use them. A header key does not have this weakness.
- Requests from other origins are refused, even with the key.
- The page loads nothing from other sites. A strict content security policy enforces this.

## Models and documents

Everything from a document or a model is treated as text.

- A model that HIVE asks directly has no tools. It cannot start tasks, run commands, read files, ask for permissions or approve anything.
- Text from sources is fenced as data in the prompt. A hostile document can still influence what a model writes, as with every language model. It cannot cause an action.
- Answers are shown through a small reader that creates plain text elements. HTML in an answer stays visible text.
- Code from a model runs only in coding missions, only in a copy of your project, and only after you agreed. The next section describes this.

## Coding tools

Claude Code, Codex, Pi and OpenCode are switched off until you switch them on in Settings. A tool then needs your consent again for every mission.

- **It works on a copy.** Each run gets a private folder with a copy of your project. The original is never changed. You get a patch, and you decide whether to apply it.
- **Secrets stay behind.** Files with usual names for keys and passwords, links, and the project's own settings for coding tools are not copied. The result lists what was left out. A password inside an ordinary source file is copied, because HIVE cannot recognise it.
- **Git never reads the settings of your project.** They can start programs. HIVE lists the files with a history folder of its own, and refuses a repository that a tool creates inside the copy. On macOS Git itself also runs in the sandbox, in case there is a trick that nobody knows yet.
- **On macOS a sandbox stands around it.** The tool cannot read your home folder, other disks or temporary files of other programs, apart from its own login when you let it use your account, and it can write only to its job folder. Codex brings its own sandbox, and HIVE uses that one. On other systems HIVE has no sandbox and says so.
- **With your account, a tool may write only what it needs in your home folder.** Claude Code: its login. OpenCode: its history, its log and the output of tools. Pi: nothing, because even its login file can name a program to start. Codex keeps its own records, and the commands of its model cannot reach them. Settings, hooks, extensions and instructions stay out of reach, because they would run later without a sandbox.
- **Test commands** run in the same sandbox without any network. HIVE starts one program with its arguments and never a shell.
- **With your account, the tool needs the internet.** What it can read, it could also send. That is the content of the copy, not the rest of your computer. With a model on this computer, it reaches only this computer.
- **Limits:** one tool at a time, a time limit for each run, a number of runs for each mission. HIVE stops the whole family of processes when time is up or when you press stop.

A sandbox of the operating system is a strong layer, not a proof. It does not stop a program from talking to other programs of the same user through the system. Do not give HIVE projects that you would not open with the coding tool yourself.

## Other programs that use HIVE

Programs get a second key, in `data/client-key`. It opens only `/api/v1` and shows only missions that programs made. They can plan a mission, but you start it. You can allow programs to start missions that need no model, no folder and no tool. Folders must be on a list that you keep in Settings.

A tool that works for HIVE and calls HIVE again is recognised by its process and by its mission. Such a chain ends after one step, so HIVE cannot call itself without end.

This separation protects against mistakes and against confused models. It does not protect against a hostile program under your account, which could read the owner's key from `data/`.

## Files

Outside coding missions, only the folder survey reads files, only with your permission for one folder and one mission, and only while that mission runs. It does not follow links and skips hidden files, files that look like secrets, binary files and files over 1 MB. Your home folder as a whole, hidden folders and Library are refused, and HIVE's own data is skipped wherever it lies.

Tools run in worker threads with a memory limit and a time limit. That contains mistakes. It is **not a sandbox** against hostile code, which is why no such code runs.

## Permissions

Each mission lists what it needs: calculations, its inputs, one folder, the local model, a remote model, a coding tool, or a test command. Starting it requires your consent to the exact plan that you reviewed. A plan that was drafted by a remote model needs a separate consent beforehand, because the objective and the beginning of each document are sent for it.

## Keys and logs

The key for a model server comes from the environment only. It is never stored, shown, logged or exported, and coding tools do not receive it. Text that looks like a credential is removed from error messages and events. It is not removed from your own documents and results.

## Network

HIVE itself connects to the model server in Settings and to nothing else. Coding tools that use your account connect to their maker. Servers outside this computer are refused until you allow them. There is no telemetry and no update check.

## Review before version 1.0

A second AI agent reviewed the coding tools, the API for programs, the MCP server and the command line. It found three faults and showed all three by running code. While these were fixed, two more came up. All are fixed, with tests in `test/unit/workspace.test.ts` and `test/unit/escape.test.ts` that failed before.

Two were serious. A project with a crafted Git configuration could start a program outside the sandbox when HIVE listed its files. And a tool that used the owner's account could write into its own folder in the home folder. With Pi, a hostile project could have planted something there that runs the next time. This code was never part of a published version.

Afterwards one hostile project with every trick we know went through every place where HIVE starts a program: the copy, reading and changing with a tool, building on a patch, the test command, and whole missions. The four real tools did the same in both modes, with a model that tries to plant files. Nothing started and nothing was planted. The tests first prove that the trap works without protection. [The register](release/findings.md) has the details.

## Review before 0.9.0-rc.1

An independent review by a second AI agent read the server and the parts of the page that handle keys and model text. It found 13 faults, most of them shown by running code. All are fixed. `test/unit/review.test.ts` and two browser tests cover them. These tests fail on the code before the fixes.

The most important ones: a cancelled experiment could hold back all missions until a restart. A plan draft could reach a remote model server before the owner had agreed. A crafted model answer could block the server. A model could imitate the list of checked evidence. A website could replace the saved key with a wrong one and lock the owner out.

**Known and accepted:** a program that runs under your account and swaps a folder in the exact moment between check and reading could mislead the folder survey. Such a program can read the files anyway.

This was not an audit by a human security specialist.
