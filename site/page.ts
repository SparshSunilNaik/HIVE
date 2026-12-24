import { HARNESS_IDS, type HarnessId } from '../src/shared/contracts.ts';
import { HARNESSES } from '../src/harness/registry.ts';

/** Facts about each coding tool, kept next to the documents. See docs/integrations.md. */
export interface Tested { version: string; described: [number, number] }
export interface SiteData {
  version: string;
  repository: string;
  tested: Record<HarnessId, Tested>;
  results: { computer: string; suites: Record<string, { model: string | null; repeats: number; results: { id: string; label: string; note: string; wallMs: number; correct: number; jobs: number; tokens: number; workers: number; agents: number; toolRuns?: number }[] }> };
  festival: { recorded: string; mission: { title: string }; agents: { role: string; name: string }[]; events: { type: string; agentId: string | null; data: any }[] };
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const seconds = (ms: number): string => (ms < 950 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

const CREW = [
  { name: 'Pip', job: 'Coordinator', text: 'Takes your objective, splits it into small tasks and keeps an eye on every group.', says: 'One big job? Let me make it many little ones.' },
  { name: 'Mochi', job: 'Researcher', text: 'Reads your documents and writes down what is really there, always with the exact quote.', says: 'If I cannot quote it, I do not claim it.' },
  { name: 'Bean', job: 'Courier', text: 'Carries results from one desk to the next. Every letter you see is a recorded message.', says: 'Special delivery!' },
  { name: 'Clover', job: 'Verifier', text: 'Checks results with ordinary code wherever that is possible, and sends mistakes back.', says: 'Lovely. Now let me check it.' },
  { name: 'Biscuit', job: 'Archivist', text: 'Files the finished work together with a record of what was checked and what was not.', says: 'Everything has its shelf.' },
];

const STEPS = [
  { place: 'hall', title: 'You bring one objective', text: 'Write what you want in a sentence or two. Add documents, a table or a project folder if the work needs them.',
    more: 'HIVE suggests one of six ways to work, from a single agent to teams with leads. The suggestion follows fixed rules and says why. You can always choose another one.' },
  { place: 'library', title: 'It becomes a plan that you approve', text: 'The objective turns into small tasks that depend on each other. You see the plan, its limits and every permission first. Nothing runs before you press start.',
    more: 'A plan is a graph without loops. HIVE checks it and fixes it with a fingerprint, so that exactly the plan you saw is what runs. Tasks, model calls, tokens and time all have limits.' },
  { place: 'workshop', title: 'Agents work, pass letters and check each other', text: 'Free agents pick up tasks that fit their role. Results travel to the next desk. When something fails, it is tried again, and when a check fails, the work goes back.',
    more: 'A scheduler hands out each task with a lease in SQLite, so a crash loses at most the running step. After a restart, HIVE goes on where it stopped. Results are stored once, even if two answers arrive.' },
  { place: 'archive', title: 'You get the result, and how far to trust it', text: 'The finished document says what code has confirmed, what only a model has judged and what nobody has checked.',
    more: 'This record is written by code from stored checks, so a model cannot vouch for itself. The whole mission can be replayed from its journal, and exported as Markdown or JSON.' },
];

function bars(rows: { label: string; note: string; value: number; text: string; mark?: boolean }[], label: string): string {
  const max = Math.max(...rows.map((r) => r.value));
  return `<ul class="bars" aria-label="${esc(label)}">${rows.map((r) => `<li${r.mark ? ' class="mark"' : ''}><span>${esc(r.label)} <small>${esc(r.note)}</small></span><i style="--w:${Math.max(1, (r.value / max) * 100).toFixed(1)}%" aria-hidden="true"></i><b>${esc(r.text)}</b></li>`).join('')}</ul>`;
}

export function page(d: SiteData): string {
  const release = `${d.repository}/releases/tag/v${d.version}`;
  const files = `${d.repository}/releases/download/v${d.version}`;
  const s = d.results.suites;
  const primes = s.primes!.results; const reading = s.reading?.results; const packing = s.packing!.results;
  const by = (list: typeof primes, id: string) => list.find((r) => r.id === id)!;
  const faster = (by(primes, 'one').wallMs / by(primes, 'medium').wallMs).toFixed(1);
  const kinds = Object.fromEntries(['task.succeeded', 'task.retry', 'message.delivered', 'verification.recorded'].map((k) => [k, d.festival.events.filter((e) => e.type === k).length]));
  const repairs = s.coding?.results ?? [];
  const repair = (label: string): string => { const r = repairs.find((x) => x.label === label); return !r ? 'Not tried' : r.correct ? `Yes, in ${seconds(r.wallMs)}` : `No, ${r.toolRuns} ${r.toolRuns === 1 ? 'try' : 'tries'} in ${seconds(r.wallMs)}`; };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HIVE: Little minds. Big ideas.</title>
<meta name="description" content="Meet a little colony of AI agents working together to solve big problems. HIVE runs on your own computer.">
<meta name="theme-color" content="#bfe6f7">
<meta property="og:title" content="HIVE: Little minds. Big ideas.">
<meta property="og:description" content="Meet a little colony of AI agents working together to solve big problems.">
<meta property="og:image" content="https://sparshsunilnaik.github.io/HIVE/social.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The pixel village of HIVE, where little agents work in open houses around a lantern tree.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="HIVE">
<meta property="og:url" content="https://sparshsunilnaik.github.io/HIVE/">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="https://sparshsunilnaik.github.io/HIVE/">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="preload" href="jersey.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="atkinson.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="sky">
  <nav aria-label="Main"><a class="brand" href="#top"><img src="icon.svg" alt="" width="34" height="34">HIVE</a><a href="#agents">Agents</a><a href="#how">How it works</a><a href="#tools">Coding tools</a><a href="#results">Results</a><a href="#get">Get HIVE</a><button type="button" id="night" aria-pressed="false" hidden>Night</button></nav>
  <div class="intro" id="top">
    <h1><span class="little">Little minds. </span><span class="big"><span class="word">Big ideas.</span><span class="on-top" aria-hidden="true">${[['Pip', 'b', 0], ['Mochi', 'i', 1], ['Bean', 'e', 0], ['Clover', 'a', 0], ['Biscuit', 's', 1]].map(([n, at, small]) => `<img class="at-${at}${small ? ' wide-only' : ''}" src="${String(n).toLowerCase()}${n === 'Mochi' ? '-read' : ''}.png" data-who="${n}" alt="" width="66" height="84">`).join('')}</span></span></h1>
    <div class="lead"><p>Meet a little colony of AI agents working together to solve big problems.</p>
      <div class="actions"><a class="button" href="#village">Explore the colony</a><a class="button light" href="#get">Get HIVE</a><a class="button light" href="${d.repository}">View on GitHub</a></div></div>
  </div>
</header>
<main id="main">
<section class="village" id="village" aria-labelledby="village-title">
  <h2 id="village-title" class="sr">The colony</h2>
  <div class="view"><img class="poster" src="village.png" alt="A pixel village with seven open houses around a courtyard with a pond and a lantern tree. Agents sit at desks, stroll and carry letters."><canvas hidden></canvas><div class="card" role="status" hidden></div></div>
  <div class="player">
    <p class="label"><b>Recorded demonstration.</b> The lantern festival is a scripted mission, recorded on ${new Date(d.festival.recorded).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}: no model ran, and its results are made up. The scheduling, the ${kinds['task.retry']} retries and the ${kinds['message.delivered']} letters really happened. <span class="tip">Select an agent or a house to look closer.</span></p>
    <div class="controls" hidden><button type="button" id="play">Pause</button><button type="button" id="again">Start again</button><button type="button" id="end">Skip to the result</button><button type="button" id="speed" aria-label="Speed 1×">1×</button><input type="range" id="seek" min="0" value="0" aria-label="Position in the recording"></div>
    <p class="now" id="now"></p>
    <details id="outcome" hidden><summary>Read what the colony delivered</summary><div class="paper" id="result"></div></details>
    <noscript><p>The moving village needs JavaScript. Everything else on this page works without it.</p></noscript>
  </div>
</section>

<section class="meadow" id="agents" aria-labelledby="agents-title">
  <div class="wrap"><h2 id="agents-title">Meet the agents</h2><p class="sub">An agent is a role with a name. Forty-eight live in a new colony, and ten roles share the work. An agent without a task costs nothing at all.</p>
  <ul class="crew">${CREW.map((c) => `<li><button type="button" data-who="${c.name}" aria-label="Say hello to ${c.name}"><img src="${c.name.toLowerCase()}.png" alt="" width="176" height="224" loading="lazy"></button><h3>${c.name}</h3><p class="job">${c.job}</p><p>${c.text}</p><q>${c.says}</q></li>`).join('')}</ul>
  <p class="fine">The looks and the lines are ours. What agents do in the app comes from recorded events, never from made-up thoughts.</p></div>
</section>

<section class="path" id="how" aria-labelledby="how-title">
  <div class="wrap"><h2 id="how-title">How a mission works</h2>
  <ol class="steps">${STEPS.map((x) => `<li><img src="${x.place}.png" alt="" loading="lazy"><div><h3>${x.title}</h3><p>${x.text}</p><details><summary>The technical part</summary><p>${x.more}</p></details></div></li>`).join('')}</ol></div>
</section>

<section class="count" aria-labelledby="count-title">
  <div class="wrap"><h2 id="count-title">Many agents do not mean many model calls</h2>
  <p class="sub">This is how a new colony is set up. A thousand agents would still share the same six workers and the same single model slot.</p>
  <dl><div><dt>48 agents</dt><dd class="folk" aria-hidden="true"><img src="folk-48.png" alt="" loading="lazy"></dd><dd>live in the village. They are names and roles in a database.</dd></div><div><dt>6 workers</dt><dd class="folk" aria-hidden="true"><img src="folk-6.png" alt="" loading="lazy"></dd><dd>tasks can run at the same time. The rest of the queue waits.</dd></div><div><dt>1 model slot</dt><dd class="folk" aria-hidden="true"><img src="folk-1.png" alt="" loading="lazy"></dd><dd>one request goes to the language model at a time, because it needs most of your memory.</dd></div></dl></div>
</section>

<section class="pond" id="results" aria-labelledby="results-title">
  <div class="wrap"><h2 id="results-title">Is a swarm worth it?</h2>
  <p class="sub">HIVE has a laboratory that asks this question. We print the answers that speak against us as well.</p>
  <div class="findings">
    <article><h3>Yes, when work can be divided</h3><p>Six workers found all primes below ${(6_000_000).toLocaleString('en-US')} ${faster} times sooner than one. But 300 agents were no faster than 24, because both had six workers.</p>${bars(['one', 'small', 'medium', 'large'].map((id) => { const r = by(primes, id); return { label: `${r.agents} ${r.agents === 1 ? 'agent' : 'agents'}`, note: `${r.workers} ${r.workers === 1 ? 'worker' : 'workers'}`, value: r.wallMs, text: seconds(r.wallMs), mark: id === 'medium' }; }), 'Time to count the primes')}</article>
    ${reading ? `<article><h3>No, for a simple question</h3><p>Five questions about two short letters: one model call answered ${by(reading, 'single').correct} of ${by(reading, 'single').jobs} correctly, and a small swarm ${by(reading, 'swarm').correct}. The swarm used ${(by(reading, 'swarm').tokens / by(reading, 'single').tokens).toFixed(1)} times the tokens.</p>${bars(reading.map((r) => ({ label: r.label, note: `${r.correct} of ${r.jobs} correct`, value: r.wallMs, text: seconds(r.wallMs), mark: r.id === 'single' })), 'Time for all five questions')}</article>` : ''}
    <article><h3>Sometimes, the right method wins</h3><p>Ten packing puzzles: one quick method found the best answer in ${by(packing, 'single').correct}, three competing methods in ${by(packing, 'three').correct}. One exact method found all ${by(packing, 'exact').correct}, all by itself.</p>${bars(packing.map((r) => ({ label: r.label, note: r.note, value: r.correct, text: `${r.correct} of ${r.jobs}`, mark: r.id === 'exact' })), 'Puzzles with the best answer')}</article>
  </div>
  <p class="fine">Measured on one computer (${esc(d.results.computer)})${s.reading?.model ? `, with the small local model ${esc(s.reading.model)}` : ''}. Five questions and ten puzzles are an indication, not proof. You can run the same experiments in the app.</p></div>
</section>

<section class="workshop" id="tools" aria-labelledby="tools-title">
  <div class="wrap"><h2 id="tools-title">Works with the coding tools you have</h2>
  <p class="sub">An agent can hand a task to a coding tool. The tool changes a private copy of your project, your tests decide, and you get a patch. In the other direction, these tools can plan missions in HIVE. You start them.</p>
  <div class="scroll" role="region" aria-label="Coding tools" tabindex="0"><table><thead><tr><th scope="col">Tool</th><th scope="col">Takes work from HIVE</th><th scope="col">Uses HIVE over MCP</th><th scope="col">Made a described change, real model</th><th scope="col">Found a bug by itself, real model</th></tr></thead><tbody>${HARNESS_IDS.map((h) => `<tr><th scope="row"><img src="charm-${h}.png" alt="" width="33" height="33"> ${HARNESSES[h].label} <small>${esc(d.tested[h].version)}</small></th><td>Yes, scripted test</td><td>Yes, scripted test</td><td>${d.tested[h].described[0]} of ${d.tested[h].described[1]} attempts</td><td>${repair(HARNESSES[h].label)}</td></tr>`).join('')}</tbody></table></div>
  <p class="fine">In a scripted test, the real program runs and a script plays the model. In the last two columns ${s.coding?.model ? `the small model ${esc(s.coding.model)}` : 'a small model'} on the same computer did the thinking. It can carry out a change, but did not find a bug by itself. This is about the connection and not about how good a tool is. Tested on macOS with the versions shown. Nothing was tested with a paid account. The names belong to their owners, who have nothing to do with HIVE. The little helpers are our own drawings.</p></div>
</section>

<section class="looks" aria-labelledby="looks-title">
  <div class="wrap"><h2 id="looks-title">A closer look</h2>
  <div class="shots"><figure><img src="shot-review.jpg" width="1470" height="830" loading="lazy" alt="A plan before its start, with its limits and the permissions it asks for."><figcaption>You see the plan, the limits and the permissions first.</figcaption></figure><figure><img src="shot-agent.jpg" width="1470" height="830" loading="lazy" alt="The village with one agent selected, and a panel with the current task."><figcaption>Select any agent to see what it does now.</figcaption></figure><figure><img src="shot-result.jpg" width="1470" height="830" loading="lazy" alt="A finished document with a list of checks."><figcaption>Every result says what was checked.</figcaption></figure></div></div>
</section>

<section class="evening" id="get" aria-labelledby="get-title">
  <div class="wrap"><h2 id="get-title">Bring the colony home</h2>
  <div class="get"><div><p class="sub">HIVE runs on your computer. It needs no account, sends no statistics, and works without any model for its built-in missions.</p>
    <ol class="setup"><li><p>Install <a href="https://nodejs.org">Node.js</a> 22.18 or newer. Then run:</p><pre tabindex="0"><code>git clone ${d.repository}.git
cd HIVE
npm install
npm start</code></pre><button type="button" id="copy" hidden>Copy the commands</button><p class="or">Without Git: <a href="${files}/hive-${d.version}.tar.gz">download HIVE ${d.version}</a> and compare it with its <a href="${files}/SHA256SUMS">checksum</a>. <a href="${release}">What is new</a></p></li><li><p>Your browser opens the village. Press "Watch the demo".</p></li><li><p>For missions with a language model, start <a href="https://ollama.com">Ollama</a> with a model that you have, or name another server in Settings.</p></li></ol></div>
    <div class="promises"><h3>What it will not do</h3><ul><li>Start anything that you have not approved</li><li>Change a file in your project</li><li>Send text to another computer without asking</li><li>Spend money behind your back</li></ul><h3>Please know</h3><ul><li>HIVE is young and was tested on one Mac. Linux and Windows were not tested</li><li>No outside specialist has checked its security, so do not use it for critical work</li><li>Coding tools need macOS, and were not tested with paid accounts</li><li>Models make mistakes, small ones more often</li></ul><p><a href="${d.repository}/blob/main/docs/limitations.md">Everything it cannot do yet</a></p></div></div></div>
</section>
</main>
<footer class="evening"><div class="wrap"><p><b>HIVE</b> Little minds. Big ideas.</p><p><a href="${d.repository}">GitHub</a> <a href="${d.repository}/tree/main/docs">Documents</a> <a href="${d.repository}/blob/main/SECURITY.md">Security</a></p><p>HIVE ${d.version} is free and open source under the <a href="license.txt">Apache License 2.0</a>. Copyright 2026 Sparsh Sunil Naik. No cookies and no statistics on this page. Fonts: <a href="jersey-license.txt">Jersey 15</a> and <a href="atkinson-license.txt">Atkinson Hyperlegible Next</a>, SIL Open Font License. Made with <a href="preact-license.txt">Preact</a>, MIT License.</p></div></footer>
<script type="module" src="site.js"></script>
</body>
</html>
`;
}
