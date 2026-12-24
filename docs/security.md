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

- A model has no tools. It cannot start tasks, run commands, read files, ask for permissions or approve anything.
- Text from sources is fenced as data in the prompt. A hostile document can still influence what a model writes, as with every language model. It cannot cause an action.
- Answers are shown through a small reader that creates plain text elements. HTML in an answer stays visible text.
- HIVE never runs generated code or commands.

## Files

Only the folder survey reads files, only with your permission for one folder and one mission, and only while that mission runs. It does not follow links and skips hidden files, files that look like secrets, binary files and files over 1 MB. Your home folder as a whole, hidden folders and Library are refused, and HIVE's own data is skipped wherever it lies.

Tools run in worker threads with a memory limit and a time limit. That contains mistakes. It is **not a sandbox** against hostile code, which is why no such code runs.

## Permissions

Each mission lists what it needs: calculations, its inputs, one folder, the local model, or a remote model. Starting it requires your consent to the exact plan that you reviewed. A plan that was drafted by a remote model needs a separate consent beforehand, because the objective and the beginning of each document are sent for it.

## Keys and logs

The key for a model server comes from the environment only. It is never stored, shown, logged or exported. Text that looks like a credential is removed from error messages and events. It is not removed from your own documents and results.

## Network

HIVE connects to the model server in Settings and to nothing else. Servers outside this computer are refused until you allow them. There is no telemetry and no update check.

## Review before the release candidate

An independent review by a second AI agent read the server and the parts of the page that handle keys and model text. It found 13 faults, most of them shown by running code. All are fixed. `test/unit/review.test.ts` and two browser tests cover them. These tests fail on the code before the fixes.

The most important ones: a cancelled experiment could hold back all missions until a restart. A plan draft could reach a remote model server before the owner had agreed. A crafted model answer could block the server. A model could imitate the list of checked evidence. A website could replace the saved key with a wrong one and lock the owner out.

**Known and accepted:** a program that runs under your account and swaps a folder in the exact moment between check and reading could mislead the folder survey. Such a program can read the files anyway.

This was not an audit by a human security specialist.
