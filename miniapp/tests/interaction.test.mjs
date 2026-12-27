import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTravelStore } from '../src/domain/travel.mjs';
import { followups } from '../src/domain/followups.mjs';
import { assistantBlocks, formatAssistantMessage } from '../src/domain/message-format.mjs';

const memory = () => { const data = new Map(); return { async getItem(key) { return data.get(key) || null; }, async setItem(key, value) { data.set(key, value); } }; };
const place = { name: '测试公园', address: '测试路1号', city: '武汉', latitude: 30.5, longitude: 114.3, source: '测试地图', retrieved_at: '2026-11-02T12:00:00+08:00', coordinate_system: 'gcj02', uid: 'p1' };
const answer = { id: 'reply-1', role: 'assistant', mode: 'live', status: 'complete', content: '### Day 1 · 公园\n**上午｜测试公园**\n散步\n**下午｜测试书店**\n看书\n### Day 2 · 城市漫游\n**下午｜测试博物馆**\n参观' };
async function open(t, storage = memory()) { const store = createTravelStore(storage); t.after(() => store.dispose()); await store.hydrate(); return store; }
const titles = (store, id) => store.getState().trips.find((trip) => trip.id === id).days[0].map((item) => item.title);

test('删除安排、行程和收藏地点后可以撤销，完成进度一起恢复', async (t) => {
  const store = await open(t), id = store.saveAssistantTrip(answer, '武汉');
  store.toggleActivity(id, '0-1');
  store.removeActivity(id, 0, 0);
  assert.deepEqual(titles(store, id), ['测试书店']);
  assert.equal(store.getState().toastAction.label, '撤销');
  store.getState().toastAction.run();
  assert.deepEqual(titles(store, id), ['测试公园', '测试书店']);
  assert.deepEqual(store.getState().trips.find((trip) => trip.id === id).completed, ['0-1']);

  store.removeTrip(id); assert.equal(store.getState().trips.some((trip) => trip.id === id), false);
  store.getState().toastAction.run(); assert.deepEqual(titles(store, id), ['测试公园', '测试书店']);

  store.toggleSavedPlace(place, '武汉'); const saved = store.getState().savedPlaces;
  store.removeSavedPlace(saved[0].id); store.getState().toastAction.run();
  assert.deepEqual(store.getState().savedPlaces, saved);
});

test('撤销前又改了行程时保留新的修改，不会被旧内容盖掉', async (t) => {
  const store = await open(t), id = store.saveAssistantTrip(answer, '武汉');
  store.removeActivity(id, 0, 0);
  const undo = store.getState().toastAction;
  store.editActivity(id, 0, 0, { title: '新的书店', time: '下午', detail: '' });
  undo.run();
  assert.deepEqual(titles(store, id), ['新的书店']);
  assert.match(store.getState().toast, /无法撤销/);
});

test('撤销按钮只属于当前提示，也不会写进本机存储', async (t) => {
  const storage = memory(), store = await open(t, storage), id = store.saveAssistantTrip(answer, '武汉');
  store.removeActivity(id, 0, 0); store.toast('另一条提示');
  assert.equal(store.getState().toastAction, null);
  await store.flush();
  assert.doesNotMatch(await storage.getItem('roam.travel.v1'), /toast/);
});

test('保存的行程记得来自哪条回复，重开后仍显示已保存', async (t) => {
  const storage = memory(), store = await open(t, storage); store.saveAssistantTrip(answer, '武汉'); await store.flush();
  const reopened = await open(t, storage);
  assert.equal(reopened.getState().trips[0].messageId, 'reply-1');
});

test('加入行程会说明是否真的新增，方便连续添加', async (t) => {
  const store = await open(t), id = store.saveAssistantTrip(answer, '武汉');
  assert.equal(store.addPlaceToTrip(place, id, 1), true);
  assert.equal(store.addPlaceToTrip(place, id, 1), false);
});

test('接着问的内容跟着查过的东西走，不重复刚问过的话', () => {
  const reply = (labels, extra = {}) => ({ id: 'a', role: 'assistant', mode: 'live', status: 'complete', content: '回答', agent: 'team', sources: labels.map((label) => ({ label })), ...extra });
  assert.deepEqual(followups(reply(['12306：查询车票', '飞猪：查询航班'])), ['坐飞机会更划算吗？', '坐高铁要多久、多少钱？', '返程有哪些车次？']);
  assert.ok(!followups(reply(['12306：查询车票']), null, '坐飞机会更划算吗').includes('坐飞机会更划算吗？'));
  assert.ok(followups(reply([]), { destination: '杭州' }).includes('去杭州坐高铁还是飞机？'));
  assert.equal(followups(reply(['百度地图：查询天气'])).length, 2);
  for (const extra of [{ status: 'streaming' }, { status: 'interrupted' }, { mode: 'demo' }, { content: '' }]) assert.deepEqual(followups(reply(['12306：查询车票'], extra)), []);
  assert.deepEqual(followups(reply([])), [], 'nothing was looked up, so nothing is suggested');
});

test('回答变长时，已经显示的段落保持不变', () => {
  const text = '## 标题\n\n第一段\n\n- 一\n- 二\n\n| 车次 | 票价 |\n|---|---|\n| G1 | 100元 |\n\n最后一段';
  const all = assistantBlocks(text);
  assert.equal(all.length, 5);
  assert.equal(all.join(''), formatAssistantMessage(text));
  assert.deepEqual(assistantBlocks(text.slice(0, text.indexOf('- 二'))).slice(0, 2), all.slice(0, 2));
});

test('动效时长与程序里的时长一致，否则弹层会提前消失或提示条停不住', () => {
  const css = readFileSync(new URL('../src/motion.scss', import.meta.url), 'utf8');
  const layers = readFileSync(new URL('../src/components.tsx', import.meta.url), 'utf8');
  const exit = Number(/\$exit: (\.\d+)s/.exec(css)[1]) * 1000, kept = Number(/EXIT_MS = (\d+)/.exec(layers)[1]);
  assert.ok(kept >= exit && kept - exit <= 60, `${kept} ms must just cover ${exit} ms`);
  const store = readFileSync(new URL('../src/domain/travel.mjs', import.meta.url), 'utf8');
  assert.match(store, /action \? 5000 : 3000/);
  assert.match(css, /toast-life 3s/); assert.match(css, /has-action \{ animation-duration: 5s/);
});
