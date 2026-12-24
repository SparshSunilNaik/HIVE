import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from './price.js';

test('a small order costs the full price', () => assert.equal(total(9, 200), 1800));
test('ten lanterns are enough for the lower price', () => assert.equal(total(10, 200), 1800));
test('a large order costs ten percent less', () => assert.equal(total(20, 200), 3600));
