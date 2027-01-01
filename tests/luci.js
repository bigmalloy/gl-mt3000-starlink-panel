// Verify both LuCI entry points with simulated RPCs. No router access.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function check(path) {
  const calls = [];
  let tick;
  const context = {
    view: {extend: view => view},
    rpc: {declare: ({method}) => async () => {
      calls.push(method);
      return method === 'status' ? {hw_offloading:'1'} :
        {available:true, state:'CONNECTED', attitude:'FILTER_INVALID', hardware:'A & B <test>'};
    }},
    poll: {add: fn => { tick = fn; }},
    window: {}, E: () => ({})
  };
  const panel = vm.runInNewContext('(function(){' + fs.readFileSync(path, 'utf8') + '})()', context);
  const element = panel.render(await panel.load());
  await tick();
  assert.deepEqual(calls, ['status','dish','status','dish']);
  assert.match(element.innerHTML, /A &amp; B &lt;test&gt;/);
  assert.doesNotMatch(element.innerHTML, /well aligned/);
}

Promise.all([
  check('files/status.js'),
  check('openwrt-feed/luci/applications/luci-app-starlink-panel/htdocs/luci-static/resources/view/starlink-panel/status.js')
]).then(() => console.log('LuCI checks passed')).catch(e => { console.error(e); process.exitCode = 1; });
