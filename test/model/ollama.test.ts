// Uses a real local model. Run it on purpose: npm run test:model
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../../src/server/db.ts';
import { Engine } from '../../src/server/engine.ts';
import { TEMPLATES } from '../../src/server/templates.ts';

const skip = process.env.HIVE_REAL_MODEL ? false : 'Set HIVE_REAL_MODEL=1 to use a local model.';

test('a local model answers from documents, and every quote it relies on exists', { skip, timeout: 240_000 }, async (t) => {
  const db = new Db(':memory:');
  const engine = new Engine(db, {});
  t.after(async () => { await engine.close(); db.close(); });
  const health = await engine.provider().health();
  assert.ok(health.ok && health.models.some((m) => m.chat), `Ollama with a chat model is needed. ${JSON.stringify(health)}`);
  const sample = TEMPLATES.find((v) => v.id === 'documents')!;
  const planned = await engine.create({ template: sample.id, objective: sample.objective, inputs: sample.sampleInputs });
  engine.start(planned.id, planned.planHash!, planned.requiredScopes);
  await engine.finished(planned.id);
  const d = engine.detail(planned.id);
  assert.equal(d.mission.state, 'completed', d.mission.error ?? '');
  assert.equal(d.mission.mode, 'live');
  assert.equal(d.mission.outcome, 'evidence_checked');
  assert.ok(d.mission.usage.modelCalls >= 4 && d.mission.usage.completionTokens > 0);
  const final = d.artifacts.findLast((a) => a.kind === 'deliverable')!;
  assert.match(engine.store.content(planned.id, final.id).text, /F1/);
  t.diagnostic(`${d.mission.model}: ${d.mission.usage.modelCalls} calls, ${d.mission.usage.promptTokens + d.mission.usage.completionTokens} tokens, ${Math.round(d.mission.usage.activeMs / 1000)} s`);
});
