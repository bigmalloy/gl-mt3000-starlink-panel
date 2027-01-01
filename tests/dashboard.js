// Run with node tests/dashboard.js. No router, browser or package downloads required.
'use strict';
const assert = require('node:assert/strict');
const ui = require('../files/gl-sdk4-ui-starlink.common.js');
const h = (tag, options, children) => [tag, typeof options === 'string' ? options : options.attrs, children];
const render = (vm, card) => JSON.stringify(vm[card](h));

async function test() {
  const vm = ui.data();
  for (const [name, fn] of Object.entries(ui.methods)) vm[name] = fn.bind(vm);
  vm.dish = {attitude:'FILTER_CONVERGED', bore_azimuth_deg:173.3, bore_elevation_deg:67.3,
    desired_azimuth_deg:-175.2, desired_elevation_deg:62.5};
  assert.match(render(vm, 'alignmentCard'), /6.8° off target/);
  assert.match(render(vm, 'alignmentCard'), /11.5° CW/);
  vm.dish.attitude = 'FILTER_INVALID';
  assert.doesNotMatch(render(vm, 'alignmentCard'), /off target|On target/);

  vm.history = {sample_count:4, pop_ping_latency_ms:[30,40,50,60], power_in:{}};
  assert.match(render(vm, 'historyCard'), /60.0 ms/);
  assert.match(render(vm, 'historyCard'), /3s span/);
  assert.match(render(vm, 'historyCard'), /Dish power · No samples/);
  const loss = Array(900).fill(0);
  loss[1] = 1;
  vm.history = {pop_ping_drop_rate:loss};
  assert.match(render(vm, 'historyCard'), /0.0,10.0/);

  vm.obstruction = {rows:1, cols:1, snr:[-1]};
  vm.buildObstructionPoints(vm.obstruction);
  assert.match(render(vm, 'obstructionCard'), /Collecting obstruction data/);
  assert.throws(() => vm.buildObstructionPoints({rows:2,cols:2,snr:[0]}));

  vm.dish.alerts = {lower_signal_than_predicted:true, dish_water_detected:true, is_heating:true};
  assert.match(render(vm, 'alertsStrip'), /Signal weaker than expected/);
  assert.match(render(vm, 'alertsStrip'), /Dish Water Detected/);
  assert.doesNotMatch(render(vm, 'alertsStrip'), /No active warnings/);
  vm.history = {pop_ping_latency_ms:[10, null, 30]};
  assert.match(render(vm, 'historyCard'), /M0.0,67.3  M600.0,10.0/);

  global.document = {hidden:true, addEventListener(){}, removeEventListener(){}};
  global.cancelAnimationFrame = () => {};
  let calls = 0;
  vm.rpc = async () => { calls++; throw Error('offline'); };
  ui.created.call(vm);
  assert.equal(calls, 0);
  document.hidden = false;
  vm.jobs.dish.pending = true; // A concurrent status check already covers reachability.
  vm.jobs.dish.started = Date.now();
  await Promise.all([vm.pollDish('history'), vm.pollDish('history')]);
  assert.equal(calls, 1);
  assert.equal(vm.jobs.history.delay, 10000);
  assert.match(render(vm, 'historyCard'), /Refresh failed/);
  vm.rpc = async () => ({available:true, sample_count:0});
  await vm.pollDish('history');
  assert.equal(vm.jobs.history.delay, 5000);
  assert.equal(vm.historyError, '');
  vm.rpc = async () => ({available:true, power_in:Array(900).fill(16),
    pop_ping_latency_ms:[20,null,40], events:[{reason:'OUTAGE_OBSTRUCTED',severity:'WARNING',start_ms:1000,duration_s:1.2}]});
  await vm.pollDish('history');
  vm.detailsOpen = true;
  const details = render(vm, 'detailsCard');
  assert.match(details, /4.00 Wh/);
  assert.match(details, /30.0 ms avg · 40.0 ms P95/);
  vm.eventsOpen = true;
  assert.doesNotMatch(details, /Outage Obstructed/);
  assert.match(render(vm, "eventsCard"), /Outage Obstructed/);
  assert.doesNotMatch(details, /Battery|USB-C/);
  vm.dish.usbc = {power_w:10,max_power_w:65};
  vm.dish.battery = {state_of_charge:60,power_w:5,temperature_c:24,is_charging:true};
  assert.match(render(vm, 'detailsCard'), /10.0 W · 65 W max/);
  assert.match(render(vm, 'detailsCard'), /60% · Charging/);
  vm.rpc = async () => ({available:true, pop_ping_latency_ms:[10,40,100], pop_ping_drop_rate:[0,0.5,1],
    downlink_throughput_bps:[8e6,8e6], uplink_throughput_bps:[8000], outages:[{duration:1.25},{duration:2.5}]});
  await vm.pollDish('history');
  assert.match(render(vm, 'detailsCard'), /20.0 ms avg · 40.0 ms P95/);
  assert.match(render(vm, 'detailsCard'), /10.0–40.0 ms/);
  assert.match(render(vm, 'detailsCard'), /2.00 MB/);
  assert.match(render(vm, 'detailsCard'), /1.00 kB/);
  assert.match(render(vm, "eventsCard"), /3.75 s total/);
  assert.match(render(vm, 'eventsCard'), /Time unavailable/);
  assert.match(render(vm, 'detailsCard'), /10.0 ms median/);
  vm.rpc = async () => ({available:true, sample_count:900,
    events:[{reason:'OUTAGE_OBSTRUCTED',severity:'WARNING',start_ms:1798819781960,duration_s:0.51994624}],
    outages:[{cause:'OBSTRUCTED',startTimestampNs:1482854999960129300,duration:0.51994624}],
    pop_ping_drop_rate:[1,1,null,1,0.05,...Array(10).fill(0)],
    pop_ping_latency_ms:[...Array(5).fill(20),...Array(5).fill(40)],
    downlink_throughput_bps:Array(10).fill(400000), uplink_throughput_bps:Array(10).fill(100000),
    power_in:Array(900).fill(16)});
  await vm.pollDish('history');
  const events = render(vm, 'eventsCard');
  assert.equal(events.split('Outage Obstructed').length, 2);
  assert.match(events, /1 outage · 0.52 s total/);
  assert.doesNotMatch(events, /2016|Time unavailable/);
  const stats = render(vm, 'detailsCard');
  assert.match(stats, /10.0 ms · loss-free/);
  assert.match(stats, /0.5–1 Mbps combined/);
  assert.match(stats, /30.0 ms avg · 10 loss-free samples/);
  assert.match(stats, /2 periods · 2 s longest/);
  assert.match(stats, /384 Wh\/day/);
  const graphs = render(vm, 'historyCard');
  assert.match(graphs, /Last 15 min/);
  assert.match(graphs, /0 – 100%/);
  assert.match(graphs, /91.7V96/); // 5% spike stays small
  assert.match(graphs, /3 s at 100%/);
  assert.match(graphs, /4.00 Wh/);
  vm.history = {pop_ping_drop_rate:[0,0.05,0]};
  assert.match(render(vm, 'historyCard'), /91.7V96/);
  vm.dish.alerts = {is_heating:true};
  assert.match(render(vm, 'alertsStrip'), /No active warnings/);
  vm.dish.service_restricted = true;
  vm.dish.disablement = 'ACCOUNT_DISABLED';
  assert.match(render(vm, 'alertsStrip'), /Service restricted · Account Disabled/);
  ui.beforeDestroy.call(vm);
  console.log('Dashboard checks passed');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
