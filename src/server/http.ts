import { timingSafeEqual, createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { HARNESS_IDS, LIMITS, VERSION, type HarnessId, isTerminalMission, type CreateMission, type PermissionScope, type Settings, type Snapshot } from '../shared/contracts.ts';
import { guardAvailable } from '../harness/guard.ts';
import { HARNESSES } from '../harness/registry.ts';
import { ROLE_IDS } from '../shared/roles.ts';
import { clientGuide } from '../clients.ts';
import { advise } from './advise.ts';
import { createBackup, listBackups } from './backup.ts';
import { eventFromRow, type Param } from './db.ts';
import type { Engine } from './engine.ts';
import { HiveError, asHiveError } from './errors.ts';
import { isRemote } from './graph.ts';
import { Lab } from './lab.ts';
import { outsideRoutes, patchOf, readCaller, type OutsideCall } from './outside.ts';
import { validate, type Schema } from './schema.ts';
import { toTask } from './store.ts';
import { TEMPLATES } from './templates.ts';

const MAX_BODY = 3_000_000;
const MAX_STREAMS = 12;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
const HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'x-frame-options': 'DENY',
};

const str = (maxLength: number, minLength = 0): Schema => ({ type: 'string', minLength, maxLength });
const int = (minimum: number, maximum: number): Schema => ({ type: 'integer', minimum, maximum });
const bool: Schema = { type: 'boolean' };
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required });
const list = (items: Schema, maxItems: number): Schema => ({ type: 'array', items, maxItems });
const SCOPES = ['model.local', 'model.remote', 'inputs.read', 'workspace.read', 'compute', 'workspace.copy', 'command.run', ...HARNESS_IDS.map((h) => `harness.${h}`)];
const TOOL: Schema = { type: 'string', enum: HARNESS_IDS };
/** Never starts with a dash, so it cannot turn into an option of a program. */
const MODEL: Schema = { ...str(120), pattern: '^([A-Za-z0-9][A-Za-z0-9._:/@+-]*)?$' };

const BUDGET = obj({
  maxTasks: int(1, LIMITS.tasksPerMission), maxAgents: int(1, LIMITS.agents), maxParallel: int(1, LIMITS.workers), maxModelCalls: int(0, 2000), maxTokens: int(0, 10_000_000),
  maxDurationMs: int(1000, 86_400_000), maxRetries: int(0, 1000), maxReplans: int(0, 10), maxOutputBytes: int(1000, 50_000_000), maxMessages: int(0, 50_000), maxHarnessRuns: int(0, LIMITS.harnessRuns),
});
const CREATE = obj({
  title: str(120), objective: str(LIMITS.objectiveChars, 3), template: { ...str(40), nullable: true }, strategy: { type: 'string', enum: ['direct', 'pipeline', 'map_reduce', 'planner_executor_verifier', 'competing', 'hierarchical'] },
  mode: { type: 'string', enum: ['simulation', 'deterministic', 'live'] }, constraints: list(str(400, 1), 20), acceptance: list(str(400, 1), 20),
  inputs: list(obj({ name: { ...str(120, 1), pattern: '^[^/\\\\\\p{Cc}]+$' }, mediaType: str(80), text: str(LIMITS.inputBytes) }, ['name', 'mediaType', 'text']), LIMITS.inputs),
  workspace: { ...str(1000), nullable: true }, budget: BUDGET, seed: int(0, 2 ** 31 - 1), gateFinal: bool, allowRemoteDraft: bool,
  crew: list(TOOL, 3), reviewer: { type: 'string', enum: [...HARNESS_IDS, 'model'], nullable: true }, testCommand: { ...str(400), nullable: true }, roleTools: obj(Object.fromEntries(ROLE_IDS.map((r) => [r, TOOL]))),
}, ['objective']);
const START = obj({ plan_hash: str(64, 1), permissions: list({ type: 'string', enum: SCOPES }, 20) }, ['plan_hash']);
const ADVISE = obj({ objective: str(LIMITS.objectiveChars, 3), inputs: list(obj({ name: str(120, 1), mediaType: str(80), text: str(LIMITS.inputBytes) }, ['name', 'text']), LIMITS.inputs), workspace: { ...str(1000), nullable: true } }, ['objective']);
const URL_TEXT: Schema = { ...str(300), pattern: '^(https?://[^\\s@?#]+)?$' };
const SETTINGS = obj({
  provider: { type: 'string', enum: ['ollama', 'openai', 'fixture'] }, ollamaUrl: { ...URL_TEXT, minLength: 8 }, openaiUrl: URL_TEXT, allowRemote: bool, defaultModel: str(120),
  roleModels: obj(Object.fromEntries(ROLE_IDS.map((r) => [r, str(120)]))), contextTokens: int(2048, 131_072), outputTokens: int(128, 16_384), maxWorkers: int(1, LIMITS.workers), maxModelSlots: int(1, LIMITS.modelSlots),
  maxQueued: int(10, LIMITS.queued), colonySize: int(10, LIMITS.agents), lowPower: bool, pauseOnPressure: bool, maxLoadPercent: int(30, 100), budget: BUDGET,
  appearance: obj({ time: { type: 'string', enum: ['auto', 'day', 'night'] }, animation: { type: 'string', enum: ['full', 'calm', 'off'] }, bubbles: bool, nameplates: bool, sound: bool }),
  harnesses: obj(Object.fromEntries(HARNESS_IDS.map((h) => [h, obj({ enabled: bool, source: { type: 'string', enum: ['local', 'account'] }, model: MODEL, path: str(500), slots: int(1, LIMITS.harnessSlots), timeoutMinutes: int(1, 30) }, ['enabled', 'source', 'model', 'path', 'slots', 'timeoutMinutes'])]))),
  maxHarnessSlots: int(1, LIMITS.harnessSlots), externalStart: { type: 'string', enum: ['ask', 'safe'] }, workspaces: list(str(1000, 2), 20),
});
const ROLE = obj({ name: str(40, 2), base: { type: 'string', enum: ROLE_IDS }, instructions: str(1500, 5), model: { ...str(120), nullable: true }, agents: int(1, 100) }, ['name', 'base', 'instructions', 'agents']);

interface Call { params: string[]; query: URLSearchParams; body: () => Promise<unknown> }
type Handler = (c: Call) => unknown;

export interface HiveServer { server: Server; port: number; close(): Promise<void> }

/** A tiny project with one failing test, to try a coding tool with. */
const SAMPLE = join(import.meta.dirname, '../../examples/lantern-shop');

/** What the settings page tells about each coding tool. */
const aboutTools = () => HARNESS_IDS.map((h) => { const { id, label, homepage, license, install, capabilities, confinement, limits } = HARNESSES[h]; return { id, label, homepage, license, install, capabilities, confinement, limits, guard: guardAvailable() }; });

/** The local API and the web page. Listens on 127.0.0.1 only. */
export async function serve(engine: Engine, o: { port: number; key: string; clientKey?: string; webDir: string; dataDir: string; instance: string }): Promise<HiveServer> {
  const { store, db } = engine;
  const lab = new Lab(engine);
  const id = '([a-z]+_[a-f0-9]{16})';
  const body = async <T>(c: Call, schema: Schema): Promise<T> => validate<T>(schema, await c.body(), 'invalid_input', 'request');

  const routes: [string, RegExp, Handler][] = [
    ['GET', /^\/api\/snapshot$/, (): Snapshot => {
      const missions = db.all("SELECT id, state FROM missions WHERE experiment_id IS NULL ORDER BY created_at DESC LIMIT 200");
      const show = missions.filter((m) => !isTerminalMission(m.state));
      const latest = missions.find((m) => isTerminalMission(m.state));
      if (latest) show.push(latest);
      return { version: VERSION, seq: db.lastSeq(), agents: store.agents(), roles: store.roles(), missions: missions.map((m) => store.mission(m.id)), tasks: show.flatMap((m) => store.tasks(m.id)), runtime: engine.runtime(), settings: engine.settings };
    }],
    ['GET', /^\/api\/templates$/, () => TEMPLATES],
    ['GET', /^\/api\/provider$/, async () => { const s = engine.settings; return { provider: s.provider, remote: isRemote(s), keyConfigured: !!process.env.HIVE_OPENAI_API_KEY, ...(await engine.provider().health()) }; }],
    ['POST', /^\/api\/missions$/, async (c) => engine.create(await body<CreateMission>(c, CREATE))],
    ['GET', new RegExp(`^/api/missions/${id}$`), (c) => engine.detail(c.params[0]!)],
    ['DELETE', new RegExp(`^/api/missions/${id}$`), (c) => { engine.remove(c.params[0]!); return {}; }],
    ['POST', new RegExp(`^/api/missions/${id}/start$`), async (c) => { const b = await body<{ planHash: string; scopes: PermissionScope[] }>(c, obj({ planHash: str(64, 1), scopes: list({ type: 'string', enum: SCOPES }, 20) }, ['planHash', 'scopes'])); return engine.start(c.params[0]!, b.planHash, b.scopes); }],
    ['POST', new RegExp(`^/api/missions/${id}/pause$`), (c) => engine.pause(c.params[0]!)],
    ['POST', new RegExp(`^/api/missions/${id}/resume$`), (c) => engine.resume(c.params[0]!)],
    ['POST', new RegExp(`^/api/missions/${id}/cancel$`), (c) => engine.cancel(c.params[0]!)],
    ['POST', new RegExp(`^/api/missions/${id}/budget$`), async (c) => engine.raiseBudget(c.params[0]!, await body(c, BUDGET))],
    ['POST', new RegExp(`^/api/missions/${id}/tasks/${id}/decision$`), async (c) => engine.approve(c.params[0]!, c.params[1]!, (await body<{ approve: boolean }>(c, obj({ approve: bool }, ['approve']))).approve)],
    ['GET', new RegExp(`^/api/missions/${id}/tasks/${id}$`), (c) => {
      const row = store.taskRow(c.params[1]!);
      if (row.mission_id !== c.params[0]) throw new HiveError('not_found', 'This task does not exist in this mission.');
      return { task: toTask(row), attempts: db.all('SELECT attempt, agent_id AS agentId, state, error, started_at AS startedAt, finished_at AS finishedAt, prompt_tokens AS promptTokens, completion_tokens AS completionTokens, info FROM attempts WHERE task_id = ? ORDER BY attempt', row.id), verifications: store.verifications(row.mission_id).filter((v) => v.taskId === row.id), result: row.artifact_id ? store.content(row.mission_id, row.artifact_id) : null };
    }],
    ['GET', new RegExp(`^/api/missions/${id}/artifacts/${id}$`), (c) => store.content(c.params[0]!, c.params[1]!)],
    ['GET', new RegExp(`^/api/missions/${id}/patch$`), (c) => patchOf(engine, c.params[0]!)],
    ['POST', /^\/api\/advise$/, async (c) => advise(db, { ...(await body<{ objective: string }>(c, ADVISE)), tools: HARNESS_IDS.filter((h) => engine.settings.harnesses[h].enabled) })],
    ['GET', /^\/api\/harnesses$/, async () => ({ status: await engine.harnesses(), about: aboutTools(), sample: existsSync(SAMPLE) ? SAMPLE : null, guides: Object.fromEntries(['claude', 'codex', 'pi', 'opencode', 'other'].map((c) => [c, clientGuide(c)])) })],
    ['POST', new RegExp(`^/api/harnesses/(${HARNESS_IDS.join('|')})/check$`), async (c) => (await engine.harnesses([c.params[0] as HarnessId], true))[0]],
    ['GET', new RegExp(`^/api/missions/${id}/events$`), (c) => { store.mission(c.params[0]!); return db.all('SELECT * FROM events WHERE mission_id = ? ORDER BY seq LIMIT 60000', c.params[0]!).map(eventFromRow); }],
    ['GET', new RegExp(`^/api/missions/${id}/export$`), (c) => exportMission(c.params[0]!, c.query.get('format') ?? 'md')],
    ['GET', /^\/api\/journal$/, (c) => {
      const where: string[] = []; const params: Param[] = [];
      for (const [key, column] of [['mission', 'mission_id'], ['agent', 'agent_id']] as const) { const v = c.query.get(key); if (v) { where.push(`${column} = ?`); params.push(v); } }
      const type = c.query.get('type');
      if (type) { if (!/^[a-z]{2,20}$/.test(type)) throw new HiveError('invalid_input', 'Unknown kind of event.'); where.push('type GLOB ?'); params.push(`${type}.*`); }
      const before = Number(c.query.get('before'));
      if (before > 0) { where.push('seq < ?'); params.push(before); }
      const events = db.all(`SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT 120`, ...params).map(eventFromRow);
      const ids = [...new Set(events.flatMap((e) => (e.taskId ? [e.taskId] : [])))];
      const titles = Object.fromEntries(ids.length ? db.all(`SELECT id, json_extract(spec, '$.title') AS title FROM tasks WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map((r) => [r.id, r.title]) : []);
      return { events, titles };
    }],
    ['POST', new RegExp(`^/api/agents/${id}/name$`), async (c) => engine.renameAgent(c.params[0]!, (await body<{ name: string }>(c, obj({ name: str(60, 1) }, ['name']))).name)],
    ['GET', new RegExp(`^/api/agents/${id}/history$`), (c) => db.all('SELECT t.id, t.mission_id AS missionId, m.title AS mission, json_extract(t.spec, \'$.title\') AS title, a.state, a.finished_at AS finishedAt FROM attempts a JOIN tasks t ON t.id = a.task_id JOIN missions m ON m.id = t.mission_id WHERE a.agent_id = ? ORDER BY a.started_at DESC LIMIT 12', c.params[0]!)],
    ['POST', /^\/api\/roles$/, async (c) => { const { agents, model, ...r } = await body<any>(c, ROLE); return engine.addRole({ ...r, name: r.name.trim(), model: model || null }, agents); }],
    ['DELETE', new RegExp(`^/api/roles/${id}$`), (c) => { engine.removeRole(c.params[0]!); return {}; }],
    ['PUT', /^\/api\/settings$/, async (c) => {
      const b = await body<Partial<Settings>>(c, SETTINGS);
      return engine.saveSettings({ ...engine.settings, ...b, budget: { ...engine.settings.budget, ...b.budget }, appearance: { ...engine.settings.appearance, ...b.appearance }, harnesses: { ...engine.settings.harnesses, ...b.harnesses } });
    }],
    ['POST', /^\/api\/emergency-stop$/, () => { if (lab.running) lab.cancel(); engine.emergencyStop(); return engine.runtime(); }],
    ['POST', /^\/api\/emergency-clear$/, () => { engine.clearEmergency(); return engine.runtime(); }],
    ['GET', /^\/api\/lab$/, () => ({ suites: lab.suites(), experiments: lab.list() })],
    ['POST', /^\/api\/lab$/, async (c) => { const b = await body<{ suite: string; repeats?: number }>(c, obj({ suite: str(40, 1), repeats: int(1, 5) }, ['suite'])); return lab.start(b.suite, b.repeats); }],
    ['POST', /^\/api\/lab\/cancel$/, () => { lab.cancel(); return {}; }],
    ['GET', /^\/api\/backups$/, () => listBackups(o.dataDir)],
    ['POST', /^\/api\/backups$/, () => createBackup(db, o.dataDir)],
  ];

  const exportMission = (missionId: string, format: string): { name: string; mediaType: string; text: string } => {
    const d = engine.detail(missionId);
    const name = d.mission.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'mission';
    if (format === 'json') return { name: `${name}.json`, mediaType: 'application/json', text: JSON.stringify({ hive: VERSION, ...d, contents: Object.fromEntries(d.artifacts.map((a) => [a.id, store.content(missionId, a.id).text])) }, null, 2) };
    if (format !== 'md') throw new HiveError('invalid_input', 'Choose "md" or "json".');
    const final = d.artifacts.findLast((a) => a.kind === 'deliverable');
    const text = final ? store.content(missionId, final.id).text
      : `# ${d.mission.title}\n\nThis mission is ${d.mission.state} and has no deliverable.${d.mission.error ? ` ${d.mission.error}` : ''}\n\n${d.tasks.map((t) => `- ${t.title}: ${t.state}${t.error ? ` (${t.error})` : ''}`).join('\n')}\n`;
    return { name: `${name}.md`, mediaType: 'text/markdown', text };
  };

  const outside = outsideRoutes(engine, { dataDir: o.dataDir, exportMission });
  const outsideBody = { create: CREATE, start: START, advise: ADVISE };

  // Only files that exist when HIVE starts are served. A path is a lookup, never a file system access.
  const files = new Map<string, { data: Buffer; type: string }>();
  if (existsSync(o.webDir)) for (const f of readdirSync(o.webDir)) files.set(`/${f}`, { data: readFileSync(join(o.webDir, f)), type: TYPES[extname(f)] ?? 'application/octet-stream' });

  const digest = (s: string) => createHash('sha256').update(s).digest();
  const expected = digest(`Bearer ${o.key}`);
  const expectedClient = o.clientKey ? digest(`Bearer ${o.clientKey}`) : null;
  let port = o.port;
  const streams = new Set<ServerResponse>();

  const send = (res: ServerResponse, status: number, value: unknown) => {
    const text = JSON.stringify(value);
    res.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  };

  const readBody = async (req: IncomingMessage): Promise<unknown> => {
    if (!/^application\/json(;|$)/.test(req.headers['content-type'] ?? '')) throw new HiveError('invalid_input', 'Send JSON.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HiveError('limit_exceeded', 'This request is too large.');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HiveError('invalid_input', 'This is not valid JSON.'); }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const own = `127.0.0.1:${port}`;
    // Blocks DNS rebinding: a foreign name that points to this computer still sends its own Host.
    if (req.headers.host !== own) return send(res, 421, { error: { code: 'forbidden', message: `Open HIVE at http://${own}` } });
    const url = new URL(req.url ?? '/', `http://${own}`);
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: { code: 'invalid_input', message: 'Not allowed.' } });
      const file = files.get(url.pathname === '/' ? '/index.html' : url.pathname);
      if (!file) return send(res, 404, { error: { code: 'not_found', message: files.size ? 'There is nothing here.' : 'The web page is not built. Run "npm run build".' } });
      res.writeHead(200, { ...HEADERS, 'content-type': file.type, 'cache-control': 'no-cache', 'content-length': file.data.length });
      res.end(req.method === 'HEAD' ? undefined : file.data);
      return;
    }
    const site = req.headers['sec-fetch-site'];
    if ((req.headers.origin !== undefined && req.headers.origin !== `http://${own}`) || (site !== undefined && site !== 'same-origin' && site !== 'none')) throw new HiveError('forbidden', 'Requests from other sites are not accepted.');
    if (url.pathname === '/api/health') return send(res, 200, { name: 'hive', version: VERSION, instance: o.instance });
    // The key travels in a header. Cookies are never used: browsers share them between all ports of this computer.
    const given = digest(req.headers.authorization ?? '');
    const owner = timingSafeEqual(given, expected);
    const program = !!expectedClient && timingSafeEqual(given, expectedClient);
    if (!owner && !program) throw new HiveError('unauthorized', 'The access key is missing or wrong. Run "npm run open" to open HIVE with its key.');
    if (url.pathname.startsWith('/api/v1/')) {
      const caller = readCaller(engine, owner ? 'owner' : 'program', req.headers);
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      let found = false;
      for (const [method, pattern, handler] of outside) {
        const match = pattern.exec(url.pathname);
        if (!match) continue;
        found = true;
        if (method !== req.method) continue;
        const call: OutsideCall = { params: match.slice(1), query: url.searchParams, caller, signal: gone.signal, body: async (schema) => validate(outsideBody[schema], await readBody(req), 'invalid_input', 'request') };
        return send(res, 200, await handler(call));
      }
      throw new HiveError(found ? 'invalid_input' : 'not_found', found ? 'This address does not accept this method.' : 'This address does not exist.');
    }
    if (!owner) throw new HiveError('forbidden', 'The client key opens only addresses that begin with /api/v1/.');
    if (url.pathname === '/api/stream' && req.method === 'GET') return stream(req, res, Number(url.searchParams.get('after')) || 0);
    let known = false;
    for (const [method, pattern, handler] of routes) {
      const match = pattern.exec(url.pathname);
      if (!match) continue;
      known = true;
      if (method !== req.method) continue;
      return send(res, 200, await handler({ params: match.slice(1), query: url.searchParams, body: () => readBody(req) }));
    }
    throw new HiveError(known ? 'invalid_input' : 'not_found', known ? 'This address does not accept this method.' : 'This address does not exist.');
  };

  /** One JSON object per line: events, state of the engine, and live progress that is not journalled. */
  const stream = async (req: IncomingMessage, res: ServerResponse, after: number): Promise<void> => {
    if (streams.size >= MAX_STREAMS) throw new HiveError('limit_exceeded', 'Too many HIVE tabs are open. Close one.');
    res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    streams.add(res);
    const write = (value: unknown) => {
      if (res.writableLength > 8_000_000) { res.destroy(); return; }
      res.write(`${JSON.stringify(value)}\n`);
    };
    // Someone who was away for long gets everything in portions. Nothing is awaited after the last one, so no event can slip through.
    let last = after;
    let pending: ReturnType<typeof eventFromRow>[];
    for (;;) {
      pending = db.all('SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 5000', last).map(eventFromRow);
      last = pending.at(-1)?.seq ?? last;
      if (pending.length < 5000) break;
      if (!res.write(`${JSON.stringify({ events: pending })}\n`)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      if (res.destroyed) { streams.delete(res); return; }
    }
    let timer: NodeJS.Timeout | null = null;
    const flush = () => {
      timer = null;
      const events = pending;
      pending = [];
      write({ events, runtime: engine.runtime() });
    };
    const off = db.subscribe((events) => {
      for (const e of events) if (e.seq > last) { pending.push(e); last = e.seq; }
      timer ??= setTimeout(flush, 60);
    });
    const offPulse = engine.onPulse((pulse) => write({ pulse }));
    flush();
    let ticks = 0;
    const beat = setInterval(() => { if (engine.runtime().activeWorkers || ++ticks % 10 === 0) write({ runtime: engine.runtime() }); }, 2000);
    req.on('close', () => { off(); offPulse(); clearInterval(beat); if (timer) clearTimeout(timer); streams.delete(res); });
  };

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, (req, res) => {
    handle(req, res).catch((error) => {
      const failure = asHiveError(error);
      if (failure.code === 'internal') console.error(`${req.method} ${req.url?.split('?')[0]}:`, failure.message);
      if (res.headersSent) return void res.destroy();
      if (failure.code === 'limit_exceeded') res.setHeader('connection', 'close');
      send(res, failure.status, { error: { code: failure.code, message: failure.code === 'internal' ? 'Something went wrong inside HIVE. The log has details.' : failure.message } });
    });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(o.port, '127.0.0.1', resolve); });
  port = (server.address() as AddressInfo).port;
  return {
    server, port,
    async close() {
      for (const s of streams) s.destroy();
      await lab.close();
      await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}
