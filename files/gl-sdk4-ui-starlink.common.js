module.exports = (function () {
  'use strict';

  function number(value, fallback) {
    var result = Number(value);
    return isFinite(result) ? result : (fallback || 0);
  }

  function percent(value, digits) {
    return (number(value) * 100).toFixed(digits === undefined ? 2 : digits) + '%';
  }

  function degrees(value) {
    return number(value).toFixed(1) + '°';
  }

  function speed(value) {
    value = number(value);
    if (value >= 1e9) return (value / 1e9).toFixed(2) + ' Gbps';
    if (value >= 1e6) return (value / 1e6).toFixed(2) + ' Mbps';
    if (value >= 1e3) return (value / 1e3).toFixed(1) + ' Kbps';
    return value.toFixed(0) + ' bps';
  }

  function duration(value) {
    var seconds = Math.floor(number(value));
    var days = Math.floor(seconds / 86400);
    var hours = Math.floor(seconds % 86400 / 3600);
    var minutes = Math.floor(seconds % 3600 / 60);
    if (days) return days + 'd ' + hours + 'h ' + minutes + 'm';
    if (hours) return hours + 'h ' + minutes + 'm';
    return minutes + 'm';
  }

  function titleCase(value) {
    return String(value || '—').replace(/_/g, ' ').toLowerCase()
      .replace(/(^|\s)\S/g, function (letter) { return letter.toUpperCase(); });
  }

  function trueValue(value) {
    return value === true || value === 'true' || value === 1 || value === '1';
  }

  function alertsFor(dish) {
    if (!dish.alerts && !dish.service_restricted) return null;
    var labels = {
      lower_signal_than_predicted: 'Signal weaker than expected',
      slow_ethernet_speeds_100: '100 Mbps Ethernet',
      dbf_telem_stale: 'Beamforming telemetry stale',
      upsu_router_port_slow: 'Slow power supply router port',
      obstruction_map_reset: 'Rebuilding obstruction map',
      no_ethernet_link: 'No Ethernet link'
    };
    var result = { warnings: [], info: [] };
    if (dish.service_restricted) result.warnings.push('Service restricted · ' + titleCase(dish.disablement));
    Object.keys(dish.alerts || {}).forEach(function (name) {
      if (!trueValue(dish.alerts[name])) return;
      var info = ['is_heating', 'is_power_save_idle', 'obstruction_map_reset'].indexOf(name) >= 0;
      (info ? result.info : result.warnings).push(labels[name] || titleCase(name));
    });
    if (trueValue(dish.snr_persistently_low)) result.warnings.push('Persistently low signal');
    return result;
  }

  // The newest history sample is shared by the graph and header. A null
  // sample means no response, whereas an absent series permits a fallback.
  function latest(history, field, fallback) {
    var values = history && history[field];
    return Array.isArray(values) && values.length ? values[values.length - 1] : fallback;
  }

  function historyStats(data) {
    var rows = [];
    var stats = { rows: rows, traffic: [] };
    var down = data.downlink_throughput_bps || [];
    var up = data.uplink_throughput_bps || [];
    function samples(values) {
      return Array.isArray(values) ? values.filter(function (v) { return v != null && isFinite(v); }) : [];
    }
    function sum(values) {
      return values.reduce(function (a, b) { return a + b; }, 0);
    }
    // The dish supplies one-second samples, with rates in bits per second.
    function usage(label, values) {
      var rates = samples(values);
      if (!rates.length) return;
      var bytes = sum(rates) / 8;
      var units = ['B', 'kB', 'MB', 'GB', 'TB'];
      var i = 0;
      while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
      var volume = bytes.toFixed(i ? 2 : 0) + ' ' + units[i];
      stats.traffic.push((label === 'Downloaded' ? '↓ ' : '↑ ') + volume);
      rows.push([label + ' · ' + age(rates.length), volume + ' · ' + speed(Math.max.apply(Math, rates)) + ' peak']);
    }
    usage('Downloaded', down);
    usage('Uploaded', up);
    var watts = samples(data.power_in);
    if (watts.length) {
      var total = sum(watts);
      var mean = total / watts.length;
      stats.power = mean.toFixed(1) + ' W avg · ' + Math.max.apply(Math, watts).toFixed(1) + ' W peak · ' + (total / 3600).toFixed(2) + ' Wh';
      if (watts.length >= 60) rows.push(['Projected daily energy', (mean * 24).toFixed(0) + ' Wh/day at this average']);
      rows.push(['Power · ' + age(watts.length), (total / watts.length).toFixed(1) + ' W average · ' +
        Math.min.apply(Math, watts).toFixed(1) + ' W min · ' + Math.max.apply(Math, watts).toFixed(1) + ' W peak · ' + (total / 3600).toFixed(2) + ' Wh']);
    }
    // Align by age and weight latency by the fraction of pings answered.
    var rtt = Array.isArray(data.pop_ping_latency_ms) ? data.pop_ping_latency_ms : [];
    var drops = Array.isArray(data.pop_ping_drop_rate) ? data.pop_ping_drop_rate : [];
    var latency = [];
    var clean = [];
    var loads = {};
    var weight = 0;
    var weightedSum = 0;
    rtt.forEach(function (ms, i) {
      var drop = drops[i + drops.length - rtt.length];
      if (ms == null || !isFinite(ms) || drop >= 1) return;
      if (drop === 0) {
        clean.push(ms);
        var offset = i - rtt.length;
        var dl = down[down.length + offset];
        var ul = up[up.length + offset];
        if (dl != null && ul != null && isFinite(dl + ul)) {
          var rate = (dl + ul) / 1e6;
          var bin = rate < 0.5 ? 0 : Math.floor(Math.log2(rate * 2)) + 1;
          (loads[bin] || (loads[bin] = [])).push(ms);
        }
      }
      var replies = 1 - Math.max(0, number(drop));
      latency.push({ ms: ms, replies: replies });
      weightedSum += ms * replies;
      weight += replies;
    });
    if (weight) {
      latency.sort(function (a, b) { return a.ms - b.ms; });
      function quantile(q) {
        var remaining = weight * q;
        for (var i = 0; i < latency.length; i++) {
          remaining -= latency[i].replies;
          if (remaining <= 0) return latency[i].ms;
        }
        return latency[latency.length - 1].ms;
      }
      stats.meanMs = weightedSum / weight;
      stats.latency = stats.meanMs.toFixed(1) + ' ms avg · ' + quantile(0.95).toFixed(1) + ' ms P95';
      rows.push(['Starlink latency', stats.latency]);
      rows.push(['Latency range', latency[0].ms.toFixed(1) + '–' + latency[latency.length - 1].ms.toFixed(1) + ' ms · ' +
        quantile(0.5).toFixed(1) + ' ms median']);
    }
    if (clean.length) {
      var avg = sum(clean) / clean.length;
      var variance = sum(clean.map(function (v) { return Math.pow(v - avg, 2); })) / clean.length;
      rows.push(['Latency standard deviation', Math.sqrt(variance).toFixed(1) + ' ms · loss-free samples']);
    }
    Object.keys(loads).forEach(function (key) {
      var values = loads[key];
      if (values.length < 10) return;
      var upper = Math.pow(2, key - 1);
      var range = key === '0' ? '<0.5' : upper / 2 + '–' + upper;
      rows.push(['Latency at ' + range + ' Mbps combined', (sum(values) / values.length).toFixed(1) +
        ' ms avg · ' + values.length + ' loss-free samples']);
    });
    var loss = samples(drops);
    if (loss.length) {
      var full = 0, runs = 0, longest = 0, run = 0;
      drops.forEach(function (v) {
        if (!(v >= 1)) { run = 0; return; }
        if (!run) runs++;
        full++;
        longest = Math.max(longest, ++run);
      });
      stats.loss = percent(sum(loss) / loss.length) + ' avg · ' + full + ' s at 100%';
      rows.push(['Packet loss', stats.loss]);
      rows.push(['Complete loss', runs + ' periods · ' + longest + ' s longest']);
    }
    return stats;
  }

  // Legacy outage clocks vary by firmware. Only UX events provide a reliable
  // Unix timestamp on the Mini. Never mix records from the two clocks.
  function recentEvents(history) {
    if (Array.isArray(history.events) && history.events.length) return history.events;
    if (!Array.isArray(history.outages)) return [];
    return history.outages.slice(-12).reverse().map(function (o) {
      return { reason: 'OUTAGE_' + (o.cause || 'UNKNOWN'), duration_s: o.duration };
    });
  }

  function downsample(values, peak) {
    if (values.length <= 150) return values;
    var result = [];
    for (var i = 0; i < 150; i++) {
      var bucket = values.slice(Math.floor(i * values.length / 150), Math.floor((i + 1) * values.length / 150));
      if (peak) bucket = bucket.filter(function (v) { return v != null && isFinite(v); });
      if (!bucket.length || bucket.some(function (v) { return v == null || !isFinite(v); })) {
        result.push(null);
        continue;
      }
      result.push(peak ? Math.max.apply(Math, bucket) :
        bucket.reduce(function (sum, v) { return sum + v; }, 0) / bucket.length);
    }
    return result;
  }

  function age(seconds) {
    return (seconds >= 60 ? Math.floor(seconds / 60) + 'm ' : '') + (seconds % 60) + 's';
  }

  function stale(h, error, time, updating) {
    if (updating && time) return h('div', { style: { fontSize: '12px' } }, 'Refreshing · last updated ' + time.toLocaleTimeString());
    return error ? h('div', { style: { color: 'var(--warning)', fontSize: '12px' } },
      'Refresh failed' + (time ? ' · last updated ' + time.toLocaleTimeString() : '') + ' · ' + error) : null;
  }

  function cssColor(name) {
    var probe = document.createElement('span');
    probe.style.color = 'var(' + name + ')';
    probe.style.display = 'none';
    document.body.appendChild(probe);
    var value = window.getComputedStyle(probe).color;
    document.body.removeChild(probe);
    var match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [128, 128, 128];
  }

  function canvasColor(name) {
    return 'rgb(' + cssColor(name).join(',') + ')';
  }

  var CARD = {
    background: 'var(--background-card)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    padding: '16px 20px',
    color: 'var(--text-regular)',
    boxShadow: '0 1px 3px var(--shadow)'
  };

  function card(h, title, body, action) {
    return h('section', { style: Object.assign({}, CARD, { minWidth: '0' }) }, [
      h('div', {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '14px'
        }
      }, [
        h('div', { style: { fontSize: '15px', fontWeight: '600', color: 'var(--text-title)' } }, title),
        action || null
      ]),
      body
    ]);
  }

  function metric(h, label, value, color, hint) {
    return h('div', {
      attrs: { title: hint },
      style: {
        minWidth: '0',
        padding: '8px 10px',
        borderRight: '1px solid var(--divider)'
      }
    }, [
      h('div', { style: { color: 'var(--text-badge)', fontSize: '11px', marginBottom: '4px' } }, label),
      h('div', { style: { color: color || 'var(--text-title)', fontSize: '15px', fontWeight: '600', overflowWrap: 'anywhere' } }, value)
    ]);
  }

  function detailRow(h, label, value, valueColor) {
    return h('div', {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '16px',
        padding: '8px 0',
        borderBottom: '1px solid var(--divider)'
      }
    }, [
      h('span', { style: { color: 'var(--text-subtitle)', fontSize: '13px' } }, label),
      h('span', { style: { color: valueColor || 'var(--text-regular)', fontSize: '13px', fontWeight: '500', textAlign: 'right', overflowWrap: 'anywhere', minWidth: '0' } }, value)
    ]);
  }

  function sparkline(h, title, series, formatter, peak, staleHistory, summary, average) {
    var width = 600;
    var height = 104;
    series = series.filter(function (item) { return Array.isArray(item.values) && item.values.some(function (v) { return v != null && isFinite(v); }); });
    if (!series.length) return h('div', { style: { fontSize: '13px' } }, title + ' · No samples');
    var count = Math.max.apply(Math, series.map(function (item) { return item.values.length; }));
    function caption(index) {
      return series.map(function (item) {
        var v = item.values[index - count + item.values.length];
        return (item.name === '↓' || item.name === '↑' ? item.name + ' ' : '') + (v == null ? '—' : formatter(v));
      }).join('\n');
    }
    function inspect(event) {
      var svg = event.currentTarget;
      var rect = svg.getBoundingClientRect();
      var fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      var index = Math.round(fraction * (count - 1));
      svg.parentNode.querySelector('[data-caption]').textContent = caption(index);
      svg.lastElementChild.setAttribute('transform', 'translate(' + fraction * width + ' 0)');
      svg.lastElementChild.style.visibility = 'visible';
      svg.nextElementSibling.firstElementChild.textContent = age(count - index - 1) + ' before latest';
    }
    function reset(event) {
      var svg = event.currentTarget;
      svg.parentNode.querySelector('[data-caption]').textContent = caption(count - 1);
      svg.lastElementChild.style.visibility = 'hidden';
      svg.nextElementSibling.firstElementChild.textContent = age(count - 1) + ' span';
    }
    var points = series.map(function (item) {
      var values = downsample(item.values, peak);
      var finite = item.values.filter(function (value) { return value != null && isFinite(Number(value)); });
      return {
        color: item.color,
        length: item.values.length,
        values: values,
        max: finite.length ? Math.max.apply(Math, finite.map(Number)) : 1
      };
    });
    var allMax = Math.max.apply(Math, points.map(function (item) { return item.max; }));
    // Keep loss on a fixed scale. A single lost ping must not look like an outage.
    var span = peak ? 1 : allMax || 1;
    var guide = average == null ? height / 2 : height - 8 - average / span * (height - 18);
    var lines = points.map(function (item) {
      var extent = (item.length - 1) / Math.max(1, count - 1);
      if (peak) {
        var bars = ['', ''];
        item.values.forEach(function (value, index) {
          if (!(value > 0)) return;
          var x = width * index / Math.max(1, item.values.length - 1);
          var y = height - 8 - Math.max(2, Math.min(1, value) * (height - 18));
          bars[value >= 1 ? 1 : 0] += 'M' + x.toFixed(1) + ',' + y.toFixed(1) + 'V' + (height - 8);
        });
        return h('g', {}, bars.map(function (path, index) {
          return h('path', { attrs: { d: path, stroke: index ? 'var(--error)' : 'var(--warning)',
            'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' } });
        }));
      }
      var path = item.values.map(function (value, index) {
        if (value == null || !isFinite(value)) return '';
        var x = width * (1 - (item.values.length - 1 - index) * extent / Math.max(1, item.values.length - 1));
        var y = height - 8 - (number(value) / span) * (height - 18);
        return (index && item.values[index - 1] != null ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      return h('path', {
        attrs: {
          d: path,
          fill: 'none',
          stroke: item.color,
          'stroke-width': '2',
          'vector-effect': 'non-scaling-stroke',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        }
      });
    });
    return h('div', { style: { minWidth: '0' } }, [
      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', minHeight: '36px' } }, [
        h('strong', { style: { color: 'var(--text-regular)', fontSize: '13px' } }, title),
        h('span', { attrs: { 'data-caption': '' }, style: { whiteSpace: 'pre-line', color: 'var(--text-title)', fontSize: '13px', fontWeight: '600', textAlign: 'right' } }, caption(count - 1))
      ]),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-subtitle)' } }, [
        h('span', '0 – ' + (peak ? '100%' : formatter(span))),
        h('span', {}, peak ? [
          h('span', { style: { color: 'var(--warning)' } }, 'Partial '),
          h('span', { style: { color: 'var(--error)' } }, 'Full')
        ] : series.map(function (item) {
          return h('span', { style: { color: item.color } }, item.name === '↓' ? '↓ Down ' : item.name === '↑' ? '↑ Up' : '━ ' + item.name);
        }))
      ]),
      h('svg', {
        on: { pointermove: inspect, pointerdown: inspect, pointerleave: reset, pointercancel: reset },
        attrs: { viewBox: '0 0 ' + width + ' ' + height, preserveAspectRatio: 'none', role: 'img', 'aria-label': title },
        style: { display: 'block', width: '100%', height: '104px', overflow: 'visible' }
      }, [
        h('line', { attrs: { x1: '0', y1: height - 8, x2: width, y2: height - 8, stroke: 'var(--divider)', 'stroke-width': '1' } }),
        h('line', { attrs: { x1: '0', y1: guide, x2: width, y2: guide, stroke: average == null ? 'var(--divider)' : 'var(--text-hint)', 'stroke-width': '1', 'stroke-dasharray': '3 4' } })
      ].concat(lines, [h('line', { attrs: { y1: 0, y2: height, stroke: 'var(--text-title)' }, style: { visibility: 'hidden' } })])),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', color: 'var(--text-hint)', fontSize: '10px', marginTop: '4px' } }, [
        h('span', age(count - 1) + ' span'),
        h('span', staleHistory ? 'Previous snapshot' : 'Latest sample')
      ]),
      summary ? h('div', { style: { fontSize: '11px', marginTop: '6px', color: 'var(--text-subtitle)' } }, summary) : null
    ]);
  }

  return {
    name: 'StarlinkView',
    data: function () {
      return {
        dish: null,
        history: null,
        stats: { rows: [], traffic: [] },
        eventsOpen: false,
        obstruction: null,
        skyPoints: [],
        skyProjectedPoints: [],
        skyTooltip: '',
        skyTooltipLeft: 0,
        skyTooltipTop: 0,
        skyRotation: 0,
        skyTilt: 60,
        skyZoom: 1,
        skyMode: 'binary',
        skyDragging: false,
        skyPointerX: 0,
        skyPointerY: 0,
        loading: true,
        error: '',
        historyError: '',
        mapError: '',
        lastUpdated: null,
        rebooting: false,
        detailsOpen: false,
        liveAlignment: false,
        historyUpdated: null,
        mapUpdated: null,
        refreshing: { history: false, obstruction_map: false },
        failures: 0,
        retryIn: 0,
        restartedAt: null,
        rebootError: ''
      };
    },
    created: function () {
      this.jobs = {
        dish: { interval: 30000, liveInterval: 2000, error: 'error', updated: 'lastUpdated' },
        history: { interval: 5000, error: 'historyError', updated: 'historyUpdated' },
        obstruction_map: { interval: 300000, liveInterval: 30000, error: 'mapError', updated: 'mapUpdated' }
      };
      document.addEventListener('visibilitychange', this.syncPolling);
      this.syncPolling();
    },
    beforeDestroy: function () {
      this.stopped = true;
      document.removeEventListener('visibilitychange', this.syncPolling);
      this.syncPolling();
      cancelAnimationFrame(this.skyFrame);
    },
    methods: {
      rpc: function (method) {
        return window.$rpcRequest('call', ['sid', 'starlink', method, {}]);
      },
      pauseExtras: function () {
        // Discard responses from before a power loss or reboot.
        this.refreshExtras = true;
        ['history', 'obstruction_map'].forEach(function (method) {
          var job = this.jobs[method];
          job.invalid = true;
        }, this);
      },
      intervalFor: function (job) {
        return this.liveAlignment && job.liveInterval || job.interval;
      },
      // A single timer services both cadences. When due together, verify
      // reachability first. Never fetch history or the map while offline.
      schedulePoll: function () {
        clearTimeout(this.pollTimer);
        var status = this.jobs.dish;
        if (this.stopped || document.hidden || status.pending) return;
        var now = Date.now();
        var due = status.started == null ? now : status.started +
          (this.failures ? status.delay : this.intervalFor(status));
        var method = 'dish';
        var history = this.jobs.history;
        if (this.dish && !this.failures && !this.refreshExtras && !history.pending) {
          var next = history.started == null ? now : history.started + (history.delay || history.interval);
          if (next < due && due > now) {
            due = next;
            method = 'history';
          }
        }
        if (due <= now) return this.pollDish(method);
        this.pollTimer = setTimeout(this.schedulePoll, due - now);
      },
      setLiveAlignment: function (enabled) {
        clearTimeout(this.liveTimer);
        this.liveAlignment = enabled && !this.failures && !document.hidden && !this.stopped;
        if (this.liveAlignment) {
          var self = this;
          this.liveTimer = setTimeout(function () { self.setLiveAlignment(false); }, 300000);
        }
        this.schedulePoll();
      },
      toggleAlignment: function () {
        this.setLiveAlignment(!this.liveAlignment);
      },
      syncPolling: function () {
        clearInterval(this.countdown);
        clearTimeout(this.pollTimer);
        if (this.stopped || document.hidden) {
          this.setLiveAlignment(false);
          return;
        }
        // A short tab switch should not reload fresh history and map data.
        if (this.failures || this.refreshExtras) return this.retryStatus();
        return this.schedulePoll();
      },
      retryStatus: function () {
        return this.pollDish('dish');
      },
      acceptStatus: function (data) {
        var previous = this.dish || {};
        var restarted = data.uptime != null && previous.uptime != null &&
          Number(data.uptime) < Number(previous.uptime);
        if (restarted) {
          this.restartedAt = new Date();
          this.pauseExtras();
        }
        this.dish = data;
        if (!restarted) this.freshAfterReset = false;
        this.failures = 0;
        if (previous.attitude !== data.attitude || previous.bore_azimuth_deg !== data.bore_azimuth_deg ||
            previous.bore_elevation_deg !== data.bore_elevation_deg) this.queueSky();
        if (document.hidden) return;
        var force = this.refreshExtras;
        this.refreshExtras = false;
        var mapChanged = previous.map_valid !== data.map_valid ||
          (previous.observation_s != null && data.observation_s != null && data.observation_s < previous.observation_s);
        ['history', 'obstruction_map'].forEach(function (method) {
          var job = this.jobs[method];
          var delay = this[job.error] ? Math.max(job.delay, this.intervalFor(job)) : this.intervalFor(job);
          var reset = method === 'obstruction_map' && mapChanged && !this.mapError && !job.pending;
          if (restarted && method === 'history' && this.freshAfterReset) {
            this.freshAfterReset = false;
            job.invalid = false;
            return;
          }
          if (force || reset || job.started == null || this.jobs.dish.started - job.started >= delay) {
            if (force || reset) this.refreshing[method] = true;
            this.pollDish(method);
          }
        }, this);
      },
      pollDish: function (method) {
        var job = this.jobs[method];
        var status = method === 'dish';
        if (this.stopped || document.hidden || job.pending) return;
        if (!status && (this.refreshExtras || this.failures || !this.dish)) return;
        if (status) {
          clearTimeout(this.pollTimer);
          clearInterval(this.countdown);
          this.retryIn = 0;
        }
        job.pending = true;
        job.invalid = false;
        // Use the same tick for all calls in this cycle, regardless of RPC latency.
        job.started = !status && this.jobs.dish.pending ? this.jobs.dish.started : Date.now();
        if (method === 'history' && !this.jobs.dish.pending) this.schedulePoll();
        var self = this;
        return Promise.resolve().then(function () {
          return self.rpc(method);
        }).then(function (data) {
          if (self.stopped || job.invalid) return;
          if (!data || data.available !== true) throw new Error(data && data.error || 'Data unavailable');
          if (status) {
            self.acceptStatus(data);
          } else if (method === 'history') {
            // A reset of the sample counter can reveal a restart between
            // routine status checks. The returned history is already fresh.
            var counterReset = self.history && data.current != null && self.history.current != null &&
              data.current < self.history.current;
            self.stats = Object.freeze(historyStats(data));
            self.history = Object.freeze(data);
            if (counterReset && self.jobs.dish.started < job.started && !document.hidden) {
              self.freshAfterReset = true;
              self.retryStatus();
            }
          } else {
            self.buildObstructionPoints(data);
            self.obstruction = Object.freeze(data);
            self.skyTooltip = '';
            self.$nextTick(self.queueSky);
          }
          self[job.updated] = new Date();
          self[job.error] = '';
          job.delay = self.intervalFor(job);
        }).catch(function (error) {
          if (self.stopped || job.invalid) return;
          self[job.error] = String(error && error.message || error);
          if (status) {
            self.freshAfterReset = false;
            self.failures++;
            self.pauseExtras();
            self.setLiveAlignment(false);
            job.delay = Math.max(10000, Date.now() - job.started + 1000);
          } else {
            job.delay = Math.min(Math.max(120000, job.interval * 2), Math.max(job.delay || 0, self.intervalFor(job)) * 2);
          }
        }).then(function () {
          job.pending = false;
          if (self.stopped) return;
          if (status) self.loading = false;
          else if (!job.invalid) self.refreshing[method] = false;
          if (document.hidden) return;
          // A pre-outage request may finish after the recovery check.
          if (job.invalid) return self.pollDish(method);
          if (method === 'obstruction_map') return;
          if (!status && self.historyError && !self.failures && self.jobs.dish.started < job.started) {
            return self.retryStatus();
          }
          if (self.failures) {
            var due = job.started + job.delay;
            self.retryIn = Math.ceil((due - Date.now()) / 1000);
            self.countdown = setInterval(function () {
              self.retryIn = Math.max(0, Math.ceil((due - Date.now()) / 1000));
            }, 1000);
          }
          self.schedulePoll();
        });
      },
      queueSky: function () {
        if (this.skyFrame || this.stopped || !this.skyPoints.length) return;
        var self = this;
        this.skyFrame = requestAnimationFrame(function () {
          self.skyFrame = null;
          self.drawObstruction();
        });
      },
      buildObstructionPoints: function (map) {
        var width = Number(map.cols);
        var height = Number(map.rows);
        if (!(width > 0 && height > 0) || !Array.isArray(map.snr) || map.snr.length !== width * height) {
          throw new Error('Invalid obstruction map');
        }
        var points = [];
        var maxTheta = number(map.maxThetaDeg, 80) * Math.PI / 180;
        for (var row = 0; row < height; row++) {
          for (var col = 0; col < width; col++) {
            var snr = Number(map.snr[row * width + col]);
            var nx = (col + 0.5) / width * 2 - 1;
            var ny = (row + 0.5) / height * 2 - 1;
            var radial = Math.hypot(nx, ny);
            if (snr < 0 || !isFinite(snr) || radial > 1) continue;
            var theta = radial * maxTheta;
            var azimuth = Math.atan2(nx, -ny);
            var horizontal = Math.sin(theta);
            var obstructedNeighbors = 0;
            if (snr < 0.8) {
              for (var rowOffset = -1; rowOffset <= 1; rowOffset++) {
                for (var colOffset = -1; colOffset <= 1; colOffset++) {
                  if (!rowOffset && !colOffset) continue;
                  var neighborRow = row + rowOffset;
                  var neighborCol = col + colOffset;
                  if (neighborRow >= 0 && neighborRow < height &&
                      neighborCol >= 0 && neighborCol < width &&
                      map.snr[neighborRow * width + neighborCol] >= 0 &&
                      map.snr[neighborRow * width + neighborCol] < 0.8) {
                    obstructedNeighbors++;
                  }
                }
              }
            }
            points.push({
              sparse: row % 2 === 0 && col % 2 === 0,
              x: horizontal * Math.sin(azimuth),
              y: horizontal * Math.cos(azimuth),
              z: Math.cos(theta),
              azimuth: (azimuth * 180 / Math.PI + 360) % 360,
              elevation: 90 - theta * 180 / Math.PI,
              snr: Math.max(0, Math.min(1, snr)),
              obstructed: snr < 0.8 && obstructedNeighbors > 0
            });
          }
        }
        this.skyPoints = Object.freeze(points);
      },
      obstructionPointer: function (event) {
        if (!this.obstruction) return;
        var rect = event.currentTarget.getBoundingClientRect();
        var canvasX = (event.clientX - rect.left) * event.currentTarget.width / rect.width;
        var canvasY = (event.clientY - rect.top) * event.currentTarget.height / rect.height;
        if (this.skyDragging) {
          var dx = event.clientX - this.skyPointerX;
          var dy = event.clientY - this.skyPointerY;
          this.skyRotation = (this.skyRotation + dx * 0.65 + 360) % 360;
          this.skyTilt = Math.max(25, Math.min(78, this.skyTilt + dy * 0.25));
          this.skyPointerX = event.clientX;
          this.skyPointerY = event.clientY;
          this.skyTooltip = '';
          this.queueSky();
          return;
        }
        var nearest = null;
        var nearestDistance = 64;
        this.skyProjectedPoints.forEach(function (point) {
          var distance = Math.pow(point.x - canvasX, 2) + Math.pow(point.y - canvasY, 2);
          if (distance < nearestDistance) {
            nearest = point;
            nearestDistance = distance;
          }
        });
        if (!nearest) {
          this.skyTooltip = '';
          return;
        }
        this.skyTooltip = (this.obstruction.referenceFrame === 'FRAME_EARTH' ? 'Az ' : 'Local angle ') + nearest.azimuth.toFixed(1) + '° · ' +
          (this.obstruction.referenceFrame === 'FRAME_EARTH' ? 'El ' : 'Local el ') + nearest.elevation.toFixed(1) + '° · Signal ' + Math.round(nearest.snr * 100) + '%';
        this.skyTooltipLeft = Math.min(rect.width - 150, Math.max(8, event.clientX - rect.left + 12));
        this.skyTooltipTop = Math.min(rect.height - 48, Math.max(8, event.clientY - rect.top + 12));
      },
      startSkyDrag: function (event) {
        this.skyDragging = true;
        this.skyPointerX = event.clientX;
        this.skyPointerY = event.clientY;
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      stopSkyDrag: function () {
        this.skyDragging = false;
      },
      wheelSky: function (event) {
        event.preventDefault();
        this.skyZoom = Math.max(0.8, Math.min(1.25, this.skyZoom - event.deltaY * 0.001));
        this.queueSky();
      },
      projectSkyPoint: function (point, centerX, centerY, radius) {
        var yaw = this.skyRotation * Math.PI / 180;
        var tilt = this.skyTilt * Math.PI / 180;
        var x = point.x * Math.cos(yaw) - point.y * Math.sin(yaw);
        var y = -point.x * Math.sin(yaw) - point.y * Math.cos(yaw);
        var screenY = y * Math.cos(tilt) - point.z * Math.sin(tilt);
        return {
          x: centerX + x * radius * this.skyZoom,
          y: centerY + screenY * radius * this.skyZoom,
          depth: y * Math.sin(tilt) + point.z * Math.cos(tilt),
          azimuth: point.azimuth,
          elevation: point.elevation,
          snr: point.snr,
          obstructed: point.obstructed
        };
      },
      drawObstruction: function () {
        var canvas = this.$refs.skyCanvas;
        if (!canvas || !this.skyPoints.length || !this.obstruction) return;
        var context = canvas.getContext('2d');
        var width = canvas.width;
        var height = canvas.height;
        var centerX = width / 2;
        // Fit the zenith arc and the floor ellipse together, even on partial maps.
        var aspect = Math.cos(this.skyTilt * Math.PI / 180);
        var radius = (height - 26) / (1 + 0.86 * aspect);
        var scale = radius * this.skyZoom;
        var centerY = height / 2 + Math.min(scale, radius) * (1 - 0.86 * aspect) / 2;
        var ink = canvasColor('--text-title');
        context.clearRect(0, 0, width, height);
        context.save();
        context.translate(centerX, centerY);
        context.fillStyle = context.strokeStyle = ink;
        var ring = Math.min(scale, radius) * 0.86;
        var labels = [];
        for (var i = 0; i < 120; i++) {
          var angle = i * Math.PI / 60 - this.skyRotation * Math.PI / 180;
          var x = Math.sin(angle);
          var y = -Math.cos(angle) * aspect;
          if (this.obstruction.referenceFrame === 'FRAME_EARTH' && i % 30 === 0) {
            labels.push({ text: 'NESW'[i / 30], x: x * ring, y: y * ring });
          } else if (i % 30 > 2 && i % 30 < 28) {
            context.beginPath();
            context.moveTo(x * ring, y * ring);
            context.lineTo(x * (ring - (i % 5 ? 5 : 10)), y * (ring - (i % 5 ? 5 : 10)));
            context.stroke();
          }
        }


        // Small dish silhouette on the compass plane.
        context.beginPath();
        context.moveTo(-7, 12);
        context.lineTo(6, 12);
        context.lineTo(2, 0);
        context.fill();
        context.transform(1, -0.23, -0.27, 1, 0, -4);
        context.fillRect(-18, -9, 36, 18);
        context.restore();

        var projected = [];
        this.skyPoints.forEach(function (sample) {
          // Thin the clear grid for small screens, preserving every obstruction.
          if (this.obstruction.rows > 90 && !sample.sparse && !sample.obstructed) return;
          projected.push(this.projectSkyPoint(sample, centerX, centerY, radius));
        }.bind(this));
        projected.sort(function (a, b) { return a.depth - b.depth; });
        this.skyProjectedPoints = Object.freeze(projected);
        context.save();
        projected.forEach(function (point) {
          var blocked = this.skyMode === 'binary' && point.obstructed;
          var light = point.depth * 0.8 - (point.x - centerX) / scale * 0.55;
          var distance = Math.hypot(point.x - centerX, (point.y - centerY) * 1.5);
          var fade = Math.max(0.14, Math.min(1, (distance - 16) / 55));
          context.globalAlpha = blocked ? 1 : fade * Math.max(0.12, Math.min(1, 0.45 + light));
          context.fillStyle = blocked ? '#ea484e' : ink;
          if (this.skyMode !== 'binary') {
            context.fillStyle = 'rgb(' + Math.round(255 * (1 - point.snr)) + ',' +
              Math.round(200 * point.snr) + ',' + Math.round(255 * point.snr) + ')';
          }
          context.beginPath();
          context.arc(point.x, point.y, blocked ? 2.5 : 1.45 + point.depth * 0.4, 0, Math.PI * 2);
          context.fill();
        }.bind(this));
        context.restore();

        context.save();
        context.translate(centerX, centerY);
        context.font = 'bold 15px sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.strokeStyle = canvasColor('--background-card');
        context.lineWidth = 4;
        context.fillStyle = ink;
        labels.forEach(function (label) {
          context.strokeText(label.text, label.x, label.y);
          context.fillText(label.text, label.x, label.y);
        });
        context.restore();

        var dish = this.dish || {};
        var bearing = number(dish.bore_azimuth_deg) * Math.PI / 180;
        var markerTheta = (90 - number(dish.bore_elevation_deg)) * Math.PI / 180;
        var marker = this.projectSkyPoint({
          x: Math.sin(markerTheta) * Math.sin(bearing),
          y: Math.sin(markerTheta) * Math.cos(bearing),
          z: Math.cos(markerTheta)
        }, centerX, centerY, radius);
        var markerInside = projected.some(function (point) {
          return Math.pow(point.x - marker.x, 2) + Math.pow(point.y - marker.y, 2) < 100;
        });
        if (this.obstruction.referenceFrame === 'FRAME_EARTH' && dish.attitude === 'FILTER_CONVERGED' &&
            markerInside && dish.bore_elevation_deg != null && dish.bore_azimuth_deg != null) {
          context.fillStyle = canvasColor('--background-controller');
          context.strokeStyle = canvasColor('--warning');
          context.lineWidth = 2;
          context.beginPath();
          context.arc(marker.x, marker.y, 4, 0, Math.PI * 2);
          context.fill();
          context.stroke();
        }
      },
      toggleSkyMode: function () {
        this.skyMode = this.skyMode === 'binary' ? 'signal' : 'binary';
        this.queueSky();
      },
      rebootDish: function () {
        if (this.failures || this.rebooting || !window.confirm('Reboot the Starlink dish?')) return;
        var self = this;
        this.rebooting = true;
        this.rebootError = '';
        this.rpc('reboot_dish').then(function (data) {
          self.rebooting = false;
          if (!data || !data.success) throw new Error(data && data.error || 'Reboot failed');
          self.pollDish('dish');
        }).catch(function (error) {
          self.rebooting = false;
          self.rebootError = String(error && error.message || error);
        });
      },
      obstructionCard: function (h) {
        var dish = this.dish || {};
        var binary = this.skyMode === 'binary';
        var body = this.skyPoints.length ? h('div', {}, [
          h('div', { style: { position: 'relative', width: '100%', maxWidth: '620px', margin: '0 auto' } }, [
            h('canvas', {
              ref: 'skyCanvas',
              attrs: { width: '520', height: '240', 'aria-label': 'Interactive obstruction sky dome' },
              style: { display: 'block', width: '100%', height: 'auto', touchAction: 'none', cursor: 'crosshair' },
              on: {
                pointerdown: this.startSkyDrag,
                pointermove: this.obstructionPointer,
                pointerup: this.stopSkyDrag,
                pointercancel: this.stopSkyDrag,
                pointerleave: function () { this.skyDragging = false; this.skyTooltip = ''; }.bind(this),
                wheel: this.wheelSky
              },
              hook: { insert: this.$nextTick.bind(this, this.queueSky) }
            }),
            this.skyTooltip ? h('div', {
              style: {
                position: 'absolute',
                left: this.skyTooltipLeft + 'px',
                top: this.skyTooltipTop + 'px',
                zIndex: '2',
                pointerEvents: 'none',
                background: 'var(--background-controller)',
                color: 'var(--text-regular)',
                border: '1px solid var(--border)',
                borderRadius: '6px',
                padding: '6px 8px',
                fontSize: '11px',
                boxShadow: '0 2px 8px var(--shadow)'
              }
            }, this.skyTooltip) : null
          ]),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: '12px', color: 'var(--text-subtitle)', fontSize: '11px', marginTop: '-2px' } }, [
            h('span', { style: { display: 'flex', alignItems: 'center', gap: '5px' } }, [h('i', { style: { width: '8px', height: '8px', borderRadius: '50%', background: binary ? 'var(--text-title)' : '#00c8ff' } }), binary ? 'Clear sky' : 'Strong signal']),
            h('span', { style: { display: 'flex', alignItems: 'center', gap: '5px' } }, [h('i', { style: { width: '8px', height: '8px', borderRadius: '50%', background: binary ? '#ea484e' : '#f00' } }), binary ? 'Estimated obstruction' : 'Weak signal']),
            dish.fraction_obstructed == null ? null : h('span', percent(dish.fraction_obstructed) + ' obstructed'),
            h('span', Math.round(this.skyRotation) + '° · drag to rotate')
          ]),
          h('div', { style: { color: 'var(--text-hint)', fontSize: '10px', textAlign: 'center', marginTop: '6px' } },
            (this.mapUpdated ? this.mapUpdated.toLocaleTimeString() + ' · ' : '') +
            (dish.map_valid === true ? 'Valid map · ' : dish.map_valid === false ? 'Map incomplete · ' : '') +
            this.skyPoints.length + ' mapped points')
        ]) : h('div', { style: { padding: '34px 0', color: 'var(--text-subtitle)', textAlign: 'center' } }, this.obstruction ? 'Collecting obstruction data…' : this.mapError || (this.failures ? 'Map updates paused' : 'Loading obstruction map…'));
        return card(h, 'Obstructions', h('div', {}, [
            this.failures || dish.currently_obstructed == null ? null :
              h('div', { style: { textAlign: 'center', fontSize: '12px', color: trueValue(dish.currently_obstructed) ? 'var(--warning)' : 'var(--success)' } },
                trueValue(dish.currently_obstructed) ? 'Obstructed now' : 'Clear now'),
            stale(h, this.obstruction && this.mapError, this.mapUpdated, this.refreshing.obstruction_map && !this.failures), body]),
          this.skyPoints.length ? h('button', {
            attrs: { type: 'button' }, on: { click: this.toggleSkyMode },
            style: { background: 'none', border: 0, cursor: 'pointer', color: 'var(--primary)', fontSize: '12px' }
          }, binary ? 'Show signal' : 'Show obstructions') : null);
      },
      alignmentSwitch: function (h) {
        var live = this.liveAlignment;
        return h('button', {
          attrs: { type: 'button', role: 'switch', 'aria-checked': String(live), disabled: !!this.failures,
            title: 'Refresh alignment every 2 seconds and the map every 30 seconds for 5 minutes' },
          style: { display: 'flex', alignItems: 'center', gap: '6px', border: 0, padding: 0,
            fontSize: '12px', color: 'var(--text-subtitle)', background: 'none', cursor: 'pointer' },
          on: { click: this.toggleAlignment }
        }, [
          h('span', 'Live alignment'),
          h('span', { style: { flexShrink: 0, width: '30px', padding: '2px', borderRadius: '10px',
            background: live ? 'var(--success)' : 'var(--border)' } }, [
            h('span', { style: { display: 'block', width: '13px', height: '13px', borderRadius: '50%',
              background: 'var(--background-card)', marginLeft: live ? '13px' : '0' } })
          ])
        ]);
      },
      alignmentCard: function (h) {
        var d = this.dish || {};
        var values = [d.bore_azimuth_deg, d.bore_elevation_deg, d.desired_azimuth_deg, d.desired_elevation_deg];
        if (!d.attitude || !values.every(function (v) { return v != null && v !== '' && isFinite(v); })) {
          return card(h, 'Antenna alignment', h('div', { style: { color: 'var(--text-subtitle)' } }, 'Alignment data unavailable'), this.alignmentSwitch(h));
        }
        if (d.attitude !== 'FILTER_CONVERGED') {
          var states = { FILTER_RESET: 'Initializing', FILTER_UNCONVERGED: 'Calibrating',
            FILTER_FAULTED: 'Alignment fault', FILTER_INVALID: 'Alignment unavailable' };
          return card(h, 'Antenna alignment', h('div', { style: { color: 'var(--warning)' } },
            states[d.attitude] || 'Alignment unavailable'), this.alignmentSwitch(h));
        }
        var rad = Math.PI / 180;
        var az = values[0] * rad;
        var el = values[1] * rad;
        var target = values[2] * rad;
        var goal = values[3] * rad;
        // Angle between the two boresight vectors, including across the ±180° seam.
        var dot = Math.sin(el) * Math.sin(goal) + Math.cos(el) * Math.cos(goal) * Math.cos(az - target);
        var error = Math.acos(Math.max(-1, Math.min(1, dot))) / rad;
        var rotation = ((values[2] - values[0] + 540) % 360) - 180;
        var elevation = values[3] - values[1];
        var adjustments = [];
        if (Math.abs(rotation).toFixed(1) !== '0.0' && Math.abs(Math.cos(goal)) > 1e-6) {
          adjustments.push('Rotate ' + degrees(Math.abs(rotation)) + (rotation > 0 ? ' CW' : ' CCW'));
        }
        if (Math.abs(elevation).toFixed(1) !== '0.0') adjustments.push((elevation < 0 ? 'Lower ' : 'Raise ') + degrees(Math.abs(elevation)));
        var ink = 'var(--text-title)';
        var accent = 'var(--success)';
        var yaw = 135 * rad - target;

        // Project the long and short edges of a panel perpendicular to its boresight.
        function panel(bearing, elevation, outline) {
          var x = Math.sin(bearing + yaw);
          var y = -Math.cos(bearing + yaw);
          var s = Math.sin(elevation);
          var matrix = [x * s, y * s * 0.33 + Math.cos(elevation) * 0.64, -y, x * 0.33, 120, 60];
          var w = outline ? 74 : 64;
          var height = outline ? 41 : 33;
          return h('rect', {
            attrs: {
              x: -w, y: -height, width: w * 2, height: height * 2, rx: 3,
              transform: 'matrix(' + matrix.join(' ') + ')',
              fill: outline ? 'none' : ink, stroke: outline ? accent : 'var(--background-card)',
              'stroke-width': outline ? 2 : 1, 'vector-effect': 'non-scaling-stroke'
            },
            style: { filter: outline ? 'drop-shadow(0 0 4px var(--success))' : 'none' }
          });
        }
        var scene = [
          h('ellipse', { attrs: { cx: 120, cy: 147, rx: 94, ry: 31, fill: 'none', stroke: ink,
            'stroke-dasharray': '1 5', 'stroke-width': 2, opacity: 0.65 } })
        ];
        'NESW'.split('').forEach(function (label, i) {
          var angle = i * Math.PI / 2 + yaw;
          scene.push(h('text', { attrs: {
            x: 120 + 94 * Math.sin(angle), y: 151 - 31 * Math.cos(angle),
            'text-anchor': 'middle', fill: ink, 'font-size': 15, 'font-weight': 600,
            stroke: 'var(--background-card)', 'stroke-width': 6, 'paint-order': 'stroke'
          } }, label));
        });
        [az, target].forEach(function (bearing, i) {
          scene.push(h('circle', { attrs: {
            cx: 120 + 76 * Math.sin(bearing + yaw), cy: 147 - 25 * Math.cos(bearing + yaw),
            r: i ? 6 : 3, fill: i ? 'none' : ink, stroke: i ? accent : 'none', 'stroke-width': 2
          } }));
        });
        scene.push(panel(az, el, false), panel(target, goal, true));
        var graphic = h('svg', {
          attrs: { viewBox: '0 0 240 190', role: 'img', 'aria-label': 'Solid dish and outlined target above a compass' },
          style: { width: '100%', maxHeight: '190px' }
        }, scene);
        function reading(label, value, color) {
          return h('div', { style: { color: color || ink, fontWeight: '600' } }, [
            h('span', { style: { color: 'var(--text-subtitle)', fontWeight: '400' } }, label + ' '), value
          ]);
        }
        return card(h, 'Antenna alignment', h('div', { style: {
          display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(142px, .7fr)', gap: '10px', alignItems: 'center'
        } }, [
          graphic,
          h('div', { style: { fontSize: '12px', lineHeight: '1.55', color: 'var(--text-subtitle)' } }, [
            h('div', { style: { fontSize: '17px', fontWeight: '600', color: ink } }, degrees(error) + ' off target'),
            h('div', { style: { marginBottom: '8px' } },
              adjustments.join(' · ') || 'Estimate stable'),
            reading('Azimuth', degrees(values[0])),
            reading('Target', degrees(values[2]), accent),
            h('div', { style: { height: '6px' } }),
            reading('Elevation', degrees(values[1])),
            reading('Target', degrees(values[3]), accent)
          ]),
          h('div', { style: { gridColumn: '1 / -1', textAlign: 'center', color: 'var(--text-subtitle)', fontSize: '11px' } },
            'Tilt ' + degrees(d.tilt_angle_deg) + ' · uncertainty ' + degrees(d.attitude_uncertainty_deg) +
            (this.liveAlignment ? ' · 2s updates for 5 min' : ''))
        ]), this.alignmentSwitch(h));
      },
      historyCard: function (h) {
        var history = this.history;
        if (!history) return card(h, 'Live performance', h('div', { style: { color: 'var(--text-subtitle)', padding: '32px 0', textAlign: 'center' } }, this.historyError || (this.failures ? 'History updates paused' : 'Loading dish history…')));
        var outdated = this.historyError || this.failures || this.refreshing.history;
        var body = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 198px),1fr))', gap: '20px' } }, [
          sparkline(h, 'Throughput', [
            { name: '↓', values: history.downlink_throughput_bps, color: 'var(--primary)' },
            { name: '↑', values: history.uplink_throughput_bps, color: 'var(--success)' }
          ], speed, false, outdated, this.stats.traffic.join(' · ')),
          sparkline(h, 'Starlink latency', [
            { name: 'PoP RTT', values: history.pop_ping_latency_ms, color: 'var(--warning)' }
          ], function (value) { return number(value).toFixed(1) + ' ms'; }, false, outdated, this.stats.latency, this.stats.meanMs),
          sparkline(h, 'Packet loss', [
            { name: 'Loss', values: history.pop_ping_drop_rate, color: 'var(--error)' }
          ], percent, true, outdated, this.stats.loss),
          sparkline(h, 'Dish power', [
            { name: 'Power', values: history.power_in, color: 'var(--secondary)' }
          ], function (value) { return number(value).toFixed(1) + ' W'; }, false, outdated, this.stats.power)
        ]);
        return card(h, 'Live performance', h('div', {}, [stale(h, this.historyError, this.historyUpdated, this.refreshing.history && !this.failures), body]), h('span', { style: { color: 'var(--text-hint)', fontSize: '11px' } }, (history.sample_count ? 'Last ' + (history.sample_count % 60 ? age(history.sample_count) : history.sample_count / 60 + ' min') : 'Waiting for samples') + (this.historyUpdated ? ' · ' + this.historyUpdated.toLocaleTimeString() : '')));
      },
      alertsStrip: function (h) {
        var dish = this.dish || {};
        var alerts = alertsFor(dish);
        var warning = !alerts || alerts.warnings.length > 0;
        var messages = alerts ? alerts.warnings.concat(alerts.info) : ['Alert data unavailable'];
        var tone = warning ? 'warning' : 'success';
        return h('section', { style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
          padding: '10px 14px', border: '1px solid var(--' + tone + ')', borderRadius: '8px',
          background: 'var(--' + tone + '-background)', color: 'var(--' + tone + ')', fontSize: '12px'
        } }, [
          h('strong', 'Dish health'),
          h('span', { style: { textAlign: 'right' } }, (warning ? messages : ['No active warnings'].concat(messages)).join(' · '))
        ]);
      },
      eventsCard: function (h) {
        var events = this.history ? recentEvents(this.history) : [];
        var outages = events.filter(function (e) { return /^OUTAGE_/.test(e.reason); });
        var seconds = outages.reduce(function (total, e) { return total + Math.max(0, number(e.duration_s)); }, 0);
        var summary = !this.history ? 'History unavailable' : !events.length ? 'None recorded' :
          events.length + ' logged' + (outages.length ? ' · ' + outages.length + (outages.length === 1 ? ' outage · ' : ' outages · ') + seconds.toFixed(2) + ' s total' : '');
        return card(h, 'Recent events', h('div', {}, [
          h('div', { style: { fontSize: '12px', color: 'var(--text-subtitle)' } }, summary),
          this.eventsOpen ? h('div', {}, events.map(function (event) {
            var when = event.start_ms > 0 ? new Date(event.start_ms).toLocaleString() : 'Time unavailable';
            return detailRow(h, when + (event.severity ? ' · ' + titleCase(event.severity) : ''),
              titleCase(event.reason) + (event.duration_s > 0 ? ' · ' + event.duration_s.toFixed(2) + ' s' : ''));
          })) : null
        ]), events.length ? h('button', {
          attrs: { type: 'button', 'aria-expanded': String(this.eventsOpen) },
          style: { background: 'none', border: 0, color: 'var(--primary)', cursor: 'pointer' },
          on: { click: function () { this.eventsOpen = !this.eventsOpen; }.bind(this) }
        }, this.eventsOpen ? 'Hide events' : 'Show events') : null);
      },
      detailsCard: function (h) {
        var d = this.dish || {};
        var rows = [
          ['Hardware', d.hardware],
          ['Satellite link', titleCase(d.state)],
          ['Service eligibility', titleCase(d.disablement)],
          ['RF ready', d.rs_rf == null ? 'Unknown' : trueValue(d.rs_rf) ? 'Yes' : 'No'],
          ['Country', d.country_code],
          ['Boot count', String(d.bootcount || 0)],
          ['Signal above noise floor', trueValue(d.snr_above_noise) ? 'Yes' : 'No'],
          ['Download restriction', titleCase(d.dl_restrict)],
          ['Upload restriction', titleCase(d.ul_restrict)],
          ['Software', d.software],
          ['Dish ID', d.dish_id],
          ['Service class', titleCase(d.class_of_service)],
          ['Mobility', titleCase(d.mobility_class)],
          ['Ethernet', d.eth_speed_mbps ? d.eth_speed_mbps + ' Mbps' : 'Unknown'],
          ['GPS', d.gps_inhibited ? 'Disabled' : d.gps_valid == null ? 'Unknown' : trueValue(d.gps_valid) ? d.gps_sats + ' satellites' : 'Not valid'],
          ['Software update', titleCase(d.sw_update_state) +
            (d.update_progress && d.sw_update_state !== 'IDLE' ? ' · ' + percent(d.update_progress, 0) : '') +
            (d.update_reboot_required ? ' · reboot required' : '')],
          ['Reboot reason', titleCase(d.reboot_reason)],
          ['Snow melt', titleCase(d.snow_melt_mode)],
          ['Initialization', duration(d.init_gps_s) + ' GPS · ' + duration(d.init_first_ping_s) + ' first ping · ' + duration(d.init_stable_s) + ' stable'],
          ['Ready states', ['rf', 'l1l2', 'scp', 'xphy', 'aap', 'cady'].filter(function (key) { return trueValue(d['rs_' + key]); }).join(', ').toUpperCase() || 'None'],
          ['Obstruction samples', String(d.obst_patches_valid || 0)]
        ];
        if (d.seconds_to_slot > 0) rows.push(['First scheduled slot', d.seconds_to_slot.toFixed(1) + ' s']);
        if (d.update_reboot_utc) rows.push(['Scheduled restart', new Date(d.update_reboot_utc * 1000).toLocaleString()]);
        if (this.obstruction) rows.push(['Obstruction grid', this.obstruction.rows + ' × ' + this.obstruction.cols +
          ' · ' + titleCase(this.obstruction.referenceFrame) + ' · 0–' + this.obstruction.maxThetaDeg + '° from zenith']);
        if (d.currently_obstructed != null) rows.push(['Currently obstructed', trueValue(d.currently_obstructed) ? 'Yes' : 'No']);
        if (d.avg_obstruction_dur > 0) rows.push(['Prolonged obstructions', d.avg_obstruction_dur.toFixed(1) +
          ' s average · ' + number(d.avg_obstruction_int).toFixed(1) + ' s apart']);
        if (!d.attitude && d.bore_azimuth_deg != null && d.bore_elevation_deg != null) {
          rows.push(['Boresight', degrees(d.bore_azimuth_deg) + ' azimuth · ' + degrees(d.bore_elevation_deg) + ' elevation']);
        }
        if (d.actuator_state) rows.push(['Actuator', titleCase(d.actuator_state.replace('ACTUATOR_STATE_', ''))]);
        if (d.power_source) rows.push(['Power source', {usbc:'USB-C', battery:'Battery', usbc_and_battery:'USB-C and battery'}[d.power_source] || d.power_source]);
        if (d.usbc) rows.push(['USB-C', d.usbc.power_w.toFixed(1) + ' W' + (d.usbc.max_power_w ? ' · ' + d.usbc.max_power_w + ' W max' : '')]);
        if (d.battery) {
          var battery = d.battery;
          var minutes = battery.is_charging ? battery.time_to_charge_minutes : battery.time_to_empty_minutes;
          rows.push(['Battery', battery.state_of_charge + '% · ' + (battery.is_charging ? 'Charging' : 'Attached') +
            (minutes ? ' · ' + minutes + ' min remaining' : '')]);
          rows.push(['Battery readings', battery.power_w.toFixed(1) + ' W · ' + battery.temperature_c.toFixed(1) + ' °C']);
        }
        rows = rows.concat(this.stats.rows);
        return card(h, 'Technical details',
          this.detailsOpen ? h('div', {}, rows.map(function (row) { return detailRow(h, row[0], row[1]); })) : null,
          h('button', {
            attrs: { type: 'button', 'aria-expanded': String(this.detailsOpen) },
            style: { background: 'none', border: '0', color: 'var(--primary)', cursor: 'pointer', padding: '0', fontSize: '13px' },
            on: { click: function () { this.detailsOpen = !this.detailsOpen; }.bind(this) }
          }, this.detailsOpen ? 'Hide details' : 'Show details'));
      }
    },
    render: function (h) {
      var dish = this.dish || {};
      if (this.loading) {
        return h('div', { style: { padding: '40px', color: 'var(--text-subtitle)', textAlign: 'center' } }, 'Loading Starlink data…');
      }
      var offline = this.failures > 0;
      var history = this.historyError || this.refreshing.history ? null : this.history;
      var loss = latest(history, 'pop_ping_drop_rate', dish.drop_rate);
      var latency = latest(history, 'pop_ping_latency_ms', dish.latency_ms);
      var download = latest(history, 'downlink_throughput_bps', dish.downlink_bps);
      var upload = latest(history, 'uplink_throughput_bps', dish.uplink_bps);
      var power = latest(history, 'power_in');
      var updated = history && this.historyUpdated || this.lastUpdated;
      var state = dish.state || 'UNKNOWN';
      var starting = state === 'BOOTING' || ((state === 'UNKNOWN' || state === 'CONNECTED') &&
        dish.rs_rf != null && !trueValue(dish.rs_rf) && dish.uptime != null && dish.uptime < 120);
      var searching = state === 'SKY_SEARCH' || state === 'NO_SATS' || state === 'NO_SCHEDULE' || state === 'SEARCHING';
      var label = starting ? 'Starting' : searching ? 'Searching' : titleCase(state);
      var color = starting || searching || dish.service_restricted ? 'var(--warning)' : state === 'CONNECTED' ? 'var(--success)' : 'var(--error)';
      var header = card(h, 'Starlink Dish', h('div', {}, [
        offline ? h('div', { style: { color: this.failures === 1 ? 'var(--warning)' : 'var(--error)', fontSize: '13px' } }, [
          h('strong', { style: { fontSize: '17px' } }, this.failures === 1 ? 'Reconnecting' : 'Dish unreachable'),
          h('div', { style: { margin: '6px 0', overflowWrap: 'anywhere' } }, this.error),
          h('div', { style: { color: 'var(--text-subtitle)' } }, [
            updated ? 'Last seen ' + updated.toLocaleString() + ' · ' : '',
            this.retryIn ? 'Next retry in ' + this.retryIn + 's' : 'Checking connection…'
          ]),
          this.dish ? h('div', { style: { marginTop: '8px' } }, 'Showing last known readings') : null
        ]) : null,
        this.dish ? h('div', { style: {
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(112px,1fr))', marginBottom: '12px',
          filter: offline ? 'grayscale(1)' : 'none', opacity: offline ? 0.65 : 1
        } }, [
          offline ? null : metric(h, 'Status', label, color),
          metric(h, 'Starlink latency', latency == null || loss >= 1 ? '—' : number(latency).toFixed(1) + ' ms'),
          metric(h, 'Packet loss', loss == null ? '—' : percent(loss), number(loss) ? 'var(--warning)' : 'var(--success)'),
          metric(h, 'Download', download == null ? '—' : speed(download), 'var(--primary)'),
          metric(h, 'Upload', upload == null ? '—' : speed(upload), 'var(--success)'),
          metric(h, 'Obstruction', dish.fraction_obstructed == null ? '—' : percent(dish.fraction_obstructed)),
          dish.signal_quality == null ? null : metric(h, 'Signal quality', percent(dish.signal_quality, 0), null,
            'Normalized dish signal quality. The dish separately checks whether the signal meets its prediction.'),
          metric(h, 'Dish power', power == null ? '—' : number(power).toFixed(1) + ' W')
        ]) : null,
        offline ? null : h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-hint)', fontSize: '11px' } }, [
          h('span', 'Status ' + (this.lastUpdated ? this.lastUpdated.toLocaleTimeString() : '—') + (history && updated ? ' · Traffic ' + updated.toLocaleTimeString() : '')),
          this.restartedAt ? h('span', 'Restart detected ' + this.restartedAt.toLocaleTimeString()) : null,
          h('span', 'Uptime ' + (dish.uptime == null ? '—' : duration(dish.uptime)))
        ])
      ]), offline ? h('button', {
        attrs: { type: 'button', disabled: !this.retryIn },
        style: { color: 'var(--primary)', background: 'none', border: '1px solid currentColor', borderRadius: '16px', padding: '5px 12px', cursor: 'pointer' },
        on: { click: this.retryStatus }
      }, 'Retry now') : h('button', {
        attrs: { type: 'button', disabled: this.rebooting },
        style: {
          padding: '6px 13px',
          borderRadius: '18px',
          border: '1px solid var(--error)',
          background: 'var(--background-controller)',
          color: 'var(--error)',
          cursor: this.rebooting ? 'not-allowed' : 'pointer'
        },
        on: { click: this.rebootDish }
      }, this.rebooting ? 'Rebooting…' : 'Reboot dish'));

      return h('div', {
        style: {
          maxWidth: '1000px',
          margin: '0 auto',
          padding: '16px',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          gap: '16px'
        }
      }, [
        header,
        this.rebootError ? h('div', { style: { color: 'var(--error)' } }, this.rebootError) : null,
        this.dish ? h('div', { style: {
          display: 'grid', gap: '16px', gridTemplateColumns: 'minmax(0,1fr)',
          filter: offline ? 'grayscale(1)' : 'none', opacity: offline ? 0.65 : 1
        } }, [
          offline ? null : this.alertsStrip(h),
          this.historyCard(h),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 360px),1fr))', gap: '16px', minWidth: '0' } }, [
            this.obstructionCard(h),
            this.alignmentCard(h)
          ]),
          this.eventsCard(h),
          this.detailsCard(h)
        ]) : null,
        h('div', { style: { textAlign: 'center', fontSize: '11px', color: 'var(--text-hint)' } },
          offline ? 'History and obstruction updates paused' : (this.liveAlignment ? 'Graphs every 5s · status and alignment every 2s · map every 30s' :
            'Graphs every 5s · status and alignment every 30s · map every 5 min'))
      ]);
    }
  };
})()
