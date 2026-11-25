import test from 'node:test';
import assert from 'node:assert/strict';
import { budgets, cloudState, decideRoute, deviceMode, isCloudConfigured, isIncomplete } from '../src/lib/route.js';
import exampleConfig from '../src/firebase-config.example.js';

const base = { tokens: 1000, contextWindow: 9216, device: 'available', privateMode: true, cloudConfigured: false };

test('budgets scale with the context window and fall back to the default', () => {
  assert.deepEqual(budgets(9216), { singlePass: 2764, chunk: 1843 });
  assert.deepEqual(budgets(undefined), budgets(9216));
  assert.deepEqual(budgets(0), budgets(9216));
  assert.ok(budgets(4096).singlePass < budgets(9216).singlePass);
});

test('a short document is read on the device in one pass, with no cloud offer', () => {
  const r = decideRoute(base);
  assert.equal(r.action, 'device');
  assert.equal(r.offerCloud, false);
});

test('a document at the budget still fits; one token over is chunked', () => {
  const limit = budgets(9216).singlePass;
  assert.equal(decideRoute({ ...base, tokens: limit }).action, 'device');
  assert.equal(decideRoute({ ...base, tokens: limit + 1 }).action, 'chunked');
});

test('a long document is chunked on the device and the cloud is only offered', () => {
  for (const privateMode of [true, false]) {
    for (const cloudConfigured of [true, false]) {
      const r = decideRoute({ ...base, tokens: 8000, privateMode, cloudConfigured });
      assert.equal(r.action, 'chunked');
      assert.equal(r.offerCloud, true);
    }
  }
});

test('the cloud option reflects private mode and configuration', () => {
  assert.equal(cloudState({ privateMode: true, cloudConfigured: true }), 'private');
  assert.equal(cloudState({ privateMode: true, cloudConfigured: false }), 'private');
  assert.equal(cloudState({ privateMode: false, cloudConfigured: false }), 'not-configured');
  assert.equal(cloudState({ privateMode: false, cloudConfigured: true }), 'ready');
});

test('a model that still needs downloading leads to setup, never to the cloud', () => {
  for (const device of ['downloadable', 'downloading']) {
    const r = decideRoute({ ...base, device, privateMode: false, cloudConfigured: true });
    assert.equal(r.action, 'setup');
    assert.equal(r.offerCloud, false);
  }
});

test('without an on-device model: blocked in private mode, consent prompt otherwise', () => {
  assert.equal(decideRoute({ ...base, device: 'unavailable' }).action, 'blocked');
  assert.equal(decideRoute({ ...base, device: 'unavailable', cloudConfigured: true }).action, 'blocked');
  assert.equal(decideRoute({ ...base, device: 'unavailable', privateMode: false }).action, 'blocked');
  const r = decideRoute({ ...base, device: 'unavailable', privateMode: false, cloudConfigured: true });
  assert.equal(r.action, 'cloud-consent');
  assert.equal(r.cloud, 'ready');
});

test('no route sends text to the cloud by itself', () => {
  for (const device of ['available', 'downloadable', 'downloading', 'unavailable']) {
    for (const privateMode of [true, false]) {
      for (const cloudConfigured of [true, false]) {
        for (const tokens of [10, 5000, 50000]) {
          const { action } = decideRoute({ tokens, contextWindow: 9216, device, privateMode, cloudConfigured });
          assert.ok(['device', 'chunked', 'setup', 'cloud-consent', 'blocked'].includes(action));
          if (privateMode) assert.notEqual(action, 'cloud-consent');
        }
      }
    }
  }
});

test('an answer missing a whole part counts as incomplete', () => {
  assert.equal(isIncomplete({ agreeing: [], watch: [{}], ask: ['q'] }), true);
  assert.equal(isIncomplete({ agreeing: ['a'], watch: [], ask: [] }), true);
  assert.equal(isIncomplete({ agreeing: ['a'], watch: [], ask: ['q'] }), false);
  assert.equal(isIncomplete({ agreeing: ['a'], watch: [{}], ask: [] }), false);
});

test('private mode always uses ONLY_ON_DEVICE', () => {
  assert.equal(deviceMode({ privateMode: true, cloudConfigured: true }), 'ONLY_ON_DEVICE');
  assert.equal(deviceMode({ privateMode: true, cloudConfigured: false }), 'ONLY_ON_DEVICE');
  assert.equal(deviceMode({ privateMode: false, cloudConfigured: false }), 'ONLY_ON_DEVICE');
  assert.equal(deviceMode({ privateMode: false, cloudConfigured: true }), 'PREFER_ON_DEVICE');
});

test('the example config counts as not configured', () => {
  assert.equal(isCloudConfigured(exampleConfig), false);
  assert.equal(isCloudConfigured(null), false);
  assert.equal(isCloudConfigured({}), false);
  assert.equal(isCloudConfigured({ apiKey: 'PLACEHOLDER-not-a-real-key', projectId: 'placeholder-project', appId: '1:0:web:0' }), false);
});

test('a filled-in config counts as configured', () => {
  assert.equal(
    isCloudConfigured({ apiKey: 'AIzaSyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY', projectId: 'fineprint-demo-4821', appId: '1:482100112233:web:9f8e7d6c5b4a39281706' }),
    true,
  );
});
