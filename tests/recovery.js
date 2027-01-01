// Exercise the actual dashboard timers with a simulated clock and dish.
'use strict';
const assert = require('node:assert/strict');
const ui = require('../files/gl-sdk4-ui-starlink.common.js');
const timers = new Set();
let now = 0;
Date.now = () => now;
global.document = {hidden:false, addEventListener(){}, removeEventListener(){}};
global.cancelAnimationFrame = () => {};
global.setTimeout = (fn, delay, repeat=false) => {
  const timer = {fn, due:now + delay, repeat};
  timers.add(timer);
  return timer;
};
global.setInterval = (fn, delay) => setTimeout(fn, delay, delay);
global.clearInterval = global.clearTimeout = timer => timers.delete(timer);
const flush = () => new Promise(resolve => setImmediate(resolve));
async function advance(ms) {
  const end = now + ms;
  await flush();
  for (;;) {
    const next = [...timers].sort((a,b) => a.due - b.due)[0];
    if (!next || next.due > end) break;
    now = next.due;
    if (next.repeat) next.due += next.repeat;
    else timers.delete(next);
    next.fn();
    await flush();
  }
  now = end;
}

async function run() {
  const vm = ui.data();
  for (const [name, fn] of Object.entries(ui.methods)) vm[name] = fn.bind(vm);
  vm.$nextTick = fn => fn();
  const calls = [];
  let online = false, uptime = 800, blockHistory = false, release, state = 'CONNECTED';
  vm.rpc = async method => {
    calls.push(method);
    if (!online) throw Error('no power');
    if (method === 'dish') return {available:true,uptime,state};
    if (method === 'history') {
      if (blockHistory) return new Promise(resolve => { release = resolve; });
      return {available:true,sample_count:uptime};
    }
    return {available:true,rows:1,cols:1,snr:[-1]};
  };
  const html = () => JSON.stringify(ui.render.call(vm, (tag, data, children) =>
    [tag, typeof data === 'string' ? data : data.attrs, children]));
  ui.created.call(vm);
  await advance(0);
  assert.match(html(), /Reconnecting/);
  await advance(25000);
  assert.deepEqual(calls, ['dish','dish','dish']);
  assert.match(html(), /Dish unreachable/);
  assert.equal(vm.retryIn, 5);
  online = true;
  await vm.retryStatus();
  await flush();
  assert.deepEqual(calls.slice(-3), ['dish','history','obstruction_map']);
  assert.equal(vm.failures, 0);
  assert.match(html(), /Connected/);
  await advance(10000);
  assert.equal(calls.length, 8);
  assert.deepEqual(calls.slice(-2), ['history','history']);
  online = false;
  await advance(10000);
  assert.match(html(), /Showing last known readings/);
  assert.doesNotMatch(html(), /Connected|Reboot dish|No active warnings/);
  vm.rebootDish();
  const count = calls.length;
  await advance(30000);
  assert.deepEqual(calls.slice(count), ['dish','dish','dish']);
  assert.equal(vm.history.sample_count, 800);
  uptime = 4;
  online = true;
  await advance(5000);
  assert.match(html(), /Restart detected/);
  assert.equal(vm.history.sample_count, 4);
  assert.deepEqual(calls.slice(-3), ['dish','history','obstruction_map']);

  blockHistory = true;
  const pending = vm.pollDish('history');
  await flush();
  online = false;
  await vm.retryStatus();
  online = true;
  blockHistory = false;
  uptime = 15;
  await vm.retryStatus();
  release({available:true,sample_count:999});
  await pending;
  assert.equal(vm.history.sample_count, 15);
  state = 'BOOTING';
  await vm.retryStatus();
  assert.match(html(), /Starting/);
  state = 'NO_SATS';
  await vm.retryStatus();
  assert.match(html(), /Searching/);
  assert.equal(vm.failures, 0);
  // A timeout response from the Rust helper should use the same retry path
  // as an RPC rejection, counting request duration towards the ten seconds.
  const rpc = vm.rpc;
  vm.rpc = () => new Promise(resolve => setTimeout(() =>
    resolve({available:false,error:'Dish request timed out'}), 3000));
  const timeout = vm.retryStatus();
  await advance(3000);
  await timeout;
  assert.equal(vm.retryIn, 7);
  assert.match(html(), /Reconnecting/);
  vm.rpc = rpc;
  document.hidden = true;
  vm.syncPolling();
  assert.equal(timers.size, 0);
  document.hidden = false;
  await vm.syncPolling();
  await flush();
  assert.deepEqual(calls.slice(-3), ['dish','history','obstruction_map']);
  ui.beforeDestroy.call(vm);
  assert.equal(timers.size, 0);
  console.log('Power loss and recovery checks passed');
}
async function cadence() {
  const vm = ui.data();
  for (const [name, fn] of Object.entries(ui.methods)) vm[name] = fn.bind(vm);
  vm.$nextTick = fn => fn();
  let uptime = 600, current = 600;
  const counts = {dish:0,history:0,obstruction_map:0};
  vm.rpc = async method => {
    counts[method]++;
    if (method === 'dish') return {available:true, state:'CONNECTED', uptime,
      uplink_bps:999,downlink_bps:999,latency_ms:999,drop_rate:0.99};
    if (method === 'history') return {available:true, current, sample_count:2,
      downlink_throughput_bps:[1,123], uplink_throughput_bps:[2,456],
      pop_ping_latency_ms:[11,32], pop_ping_drop_rate:[0,0.04]};
    return {available:true,rows:1,cols:1,snr:[-1]};
  };
  ui.created.call(vm);
  await advance(0);
  const html = JSON.stringify(ui.render.call(vm, (tag, data, children) =>
    [tag, typeof data === 'string' ? data : data.attrs, children]));
  for (const value of ['123 bps','456 bps','32.0 ms','4.00%']) assert.ok(html.split(value).length >= 3, value);
  assert.doesNotMatch(html, /999 bps|999.0 ms|99.00%/);
  await advance(299999);
  assert.deepEqual(counts,{dish:10, history:60, obstruction_map:1});
  await advance(1);
  assert.deepEqual(counts,{dish:11, history:61, obstruction_map:2});
  vm.toggleAlignment();
  await advance(30000);
  assert.deepEqual(counts,{dish:26, history:67, obstruction_map:3});
  await advance(270000);
  assert.equal(vm.liveAlignment,false);
  assert.equal(counts.history,121);
  const before = {...counts};
  await advance(10000);
  assert.deepEqual(counts,{...before,history:before.history+2});
  vm.toggleAlignment();
  await advance(0);
  document.hidden = true;
  vm.syncPolling();
  assert.equal(vm.liveAlignment,false);
  assert.equal(timers.size,0);
  const hidden = {...counts};
  await advance(1000);
  document.hidden = false;
  vm.syncPolling();
  await advance(0);
  assert.deepEqual(counts, hidden);
  uptime = current = 2;
  await advance(4000);
  assert.deepEqual(counts,{dish:hidden.dish+1, history:hidden.history+1, obstruction_map:hidden.obstruction_map+1});
  assert.ok(vm.restartedAt);
  ui.beforeDestroy.call(vm);
  assert.equal(timers.size,0);
  console.log('Polling budget, latest readings, mode expiry and tab visibility passed');
}
run().then(cadence).catch(e => {console.error(e); process.exitCode = 1;});
