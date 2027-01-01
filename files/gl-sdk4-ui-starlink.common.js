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

  function downsample(values, maxPoints) {
    values = values || [];
    if (values.length <= maxPoints) return values.slice();
    var result = [];
    var step = (values.length - 1) / (maxPoints - 1);
    for (var i = 0; i < maxPoints; i++) {
      result.push(values[Math.round(i * step)]);
    }
    return result;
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

  function metric(h, label, value, color) {
    return h('div', {
      style: {
        minWidth: '0',
        padding: '8px 10px',
        borderRight: '1px solid var(--divider)'
      }
    }, [
      h('div', { style: { color: 'var(--text-badge)', fontSize: '11px', marginBottom: '4px' } }, label),
      h('div', { style: { color: color || 'var(--text-title)', fontSize: '17px', fontWeight: '600' } }, value)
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
      h('span', { style: { color: valueColor || 'var(--text-regular)', fontSize: '13px', fontWeight: '500', textAlign: 'right' } }, value)
    ]);
  }

  function sparkline(h, title, series, formatter, leftLabel, rightLabel) {
    var width = 600;
    var height = 104;
    var points = series.map(function (item) {
      var values = downsample(item.values, 150);
      var finite = values.filter(function (value) { return isFinite(Number(value)); });
      return {
        color: item.color,
        name: item.name,
        values: values,
        min: finite.length ? Math.min.apply(Math, finite.map(Number)) : 0,
        max: finite.length ? Math.max.apply(Math, finite.map(Number)) : 1
      };
    });
    var allMin = Math.min.apply(Math, points.map(function (item) { return item.min; }));
    var allMax = Math.max.apply(Math, points.map(function (item) { return item.max; }));
    var span = allMax - allMin || 1;
    var lines = points.map(function (item) {
      var path = item.values.map(function (value, index) {
        var x = item.values.length === 1 ? 0 : index * width / (item.values.length - 1);
        var y = height - 8 - ((number(value, item.min) - allMin) / span) * (height - 18);
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      return h('polyline', {
        attrs: {
          points: path,
          fill: 'none',
          stroke: item.color,
          'stroke-width': '2',
          'vector-effect': 'non-scaling-stroke',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        }
      });
    });
    var last = points.length && points[0].values.length ? points[0].values[points[0].values.length - 1] : 0;
    return h('div', { style: { minWidth: '0' } }, [
      h('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '8px' } }, [
        h('strong', { style: { color: 'var(--text-regular)', fontSize: '13px' } }, title),
        h('span', { style: { color: 'var(--text-title)', fontSize: '13px', fontWeight: '600' } }, formatter(last))
      ]),
      h('svg', {
        attrs: { viewBox: '0 0 ' + width + ' ' + height, preserveAspectRatio: 'none', role: 'img', 'aria-label': title },
        style: { display: 'block', width: '100%', height: '104px', overflow: 'visible' }
      }, [
        h('line', { attrs: { x1: '0', y1: height - 8, x2: width, y2: height - 8, stroke: 'var(--divider)', 'stroke-width': '1' } }),
        h('line', { attrs: { x1: '0', y1: height / 2, x2: width, y2: height / 2, stroke: 'var(--divider)', 'stroke-width': '1', 'stroke-dasharray': '3 4' } })
      ].concat(lines)),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', color: 'var(--text-hint)', fontSize: '10px', marginTop: '4px' } }, [
        h('span', leftLabel || '15 min ago'),
        h('span', rightLabel || 'Now')
      ])
    ]);
  }

  return {
    name: 'StarlinkView',
    data: function () {
      return {
        dish: null,
        history: null,
        obstruction: null,
        obstructionImage: '',
        loading: true,
        error: '',
        historyError: '',
        mapError: '',
        lastUpdated: null,
        rebooting: false,
        detailsOpen: false,
        statusTimer: null,
        historyTimer: null,
        mapTimer: null
      };
    },
    created: function () {
      this.refreshStatus();
      this.refreshHistory();
      this.refreshMap();
      this.statusTimer = setInterval(this.refreshStatus, 5000);
      this.historyTimer = setInterval(this.refreshHistory, 10000);
      this.mapTimer = setInterval(this.refreshMap, 60000);
    },
    beforeDestroy: function () {
      clearInterval(this.statusTimer);
      clearInterval(this.historyTimer);
      clearInterval(this.mapTimer);
    },
    methods: {
      rpc: function (method) {
        return window.$rpcRequest('call', ['sid', 'starlink', method, {}]);
      },
      refreshStatus: function () {
        var self = this;
        this.rpc('dish').then(function (data) {
          self.dish = data;
          self.error = data && data.available === false ? data.error : '';
          self.loading = false;
          self.lastUpdated = new Date();
        }).catch(function (error) {
          self.error = String(error && error.message || error || 'Dish unavailable');
          self.loading = false;
        });
      },
      refreshHistory: function () {
        var self = this;
        this.rpc('history').then(function (data) {
          if (!data || data.available === false) throw new Error(data && data.error || 'History unavailable');
          self.history = data;
          self.historyError = '';
        }).catch(function (error) {
          self.historyError = String(error && error.message || error);
        });
      },
      refreshMap: function () {
        var self = this;
        this.rpc('obstruction_map').then(function (data) {
          if (!data || data.available === false) throw new Error(data && data.error || 'Obstruction map unavailable');
          self.obstruction = data;
          self.obstructionImage = self.renderObstructionMap(data);
          self.mapError = '';
        }).catch(function (error) {
          self.mapError = String(error && error.message || error);
        });
      },
      renderObstructionMap: function (map) {
        var width = Number(map.cols);
        var height = Number(map.rows);
        if (!width || !height || !map.snr) return '';
        var canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        var context = canvas.getContext('2d');
        var image = context.createImageData(width, height);
        var clear = cssColor('--success');
        var blocked = cssColor('--error');
        var data = image.data;
        for (var i = 0; i < map.snr.length; i++) {
          var value = Number(map.snr[i]);
          var offset = i * 4;
          if (value < 0 || !isFinite(value)) {
            data[offset + 3] = 0;
          } else {
            value = Math.max(0, Math.min(1, value));
            data[offset] = Math.round(blocked[0] * (1 - value) + clear[0] * value);
            data[offset + 1] = Math.round(blocked[1] * (1 - value) + clear[1] * value);
            data[offset + 2] = Math.round(blocked[2] * (1 - value) + clear[2] * value);
            data[offset + 3] = Math.round(80 + value * 130);
          }
        }
        context.putImageData(image, 0, 0);
        return canvas.toDataURL('image/png');
      },
      rebootDish: function () {
        if (!window.confirm('Reboot the Starlink dish?')) return;
        var self = this;
        this.rebooting = true;
        this.rpc('reboot_dish').then(function (data) {
          self.rebooting = false;
          if (!data || !data.success) throw new Error(data && data.error || 'Reboot failed');
          self.refreshStatus();
        }).catch(function (error) {
          self.rebooting = false;
          self.error = String(error && error.message || error);
        });
      },
      obstructionCard: function (h) {
        var dish = this.dish || {};
        var image = this.obstructionImage;
        var body = image ? h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(150px, .8fr)', gap: '20px', alignItems: 'center' } }, [
          h('div', { style: { position: 'relative', maxWidth: '260px', margin: '0 auto', aspectRatio: '1' } }, [
            h('div', { style: { position: 'absolute', inset: '0', borderRadius: '50%', border: '1px solid var(--border)', background: 'var(--background-content)' } }),
            h('img', { attrs: { src: image, alt: 'Dish obstruction map' }, style: { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'fill', borderRadius: '50%' } }),
            h('span', { style: { position: 'absolute', top: '2px', left: '50%', transform: 'translateX(-50%)', color: 'var(--text-title)', fontSize: '11px', fontWeight: '600' } }, 'N'),
            h('span', { style: { position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-subtitle)', fontSize: '11px' } }, 'E'),
            h('span', { style: { position: 'absolute', bottom: '2px', left: '50%', transform: 'translateX(-50%)', color: 'var(--text-subtitle)', fontSize: '11px' } }, 'S'),
            h('span', { style: { position: 'absolute', left: '4px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-subtitle)', fontSize: '11px' } }, 'W')
          ]),
          h('div', {}, [
            metric(h, 'Obstructed sky', percent(dish.fraction_obstructed), trueValue(dish.currently_obstructed) ? 'var(--warning)' : 'var(--success)'),
            h('div', { style: { margin: '10px 0', height: '8px', borderRadius: '4px', background: 'linear-gradient(90deg, var(--error), var(--warning), var(--success))' } }),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', color: 'var(--text-hint)', fontSize: '10px' } }, [
              h('span', 'Obstructed'), h('span', 'Clear')
            ]),
            h('div', { style: { color: 'var(--text-subtitle)', fontSize: '12px', lineHeight: '1.5', marginTop: '16px' } },
              this.obstruction.rows + ' × ' + this.obstruction.cols + ' dish samples · ' + titleCase(this.obstruction.referenceFrame))
          ])
        ]) : h('div', { style: { padding: '34px 0', color: 'var(--text-subtitle)', textAlign: 'center' } }, this.mapError || 'Loading obstruction map…');
        return card(h, 'Sky obstruction', body);
      },
      alignmentCard: function (h) {
        var dish = this.dish || {};
        var actual = number(dish.bore_azimuth_deg);
        var desired = number(dish.desired_azimuth_deg);
        var actualElevation = number(dish.bore_elevation_deg);
        var desiredElevation = number(dish.desired_elevation_deg);
        var settled = dish.attitude === 'FILTER_CONVERGED';
        var graphic = h('svg', {
          attrs: { viewBox: '0 0 260 190', role: 'img', 'aria-label': 'Antenna azimuth and elevation' },
          style: { width: '100%', maxHeight: '190px' }
        }, [
          h('circle', { attrs: { cx: '130', cy: '90', r: '70', fill: 'var(--background-content)', stroke: 'var(--border)' } }),
          h('circle', { attrs: { cx: '130', cy: '90', r: '46', fill: 'none', stroke: 'var(--divider)' } }),
          h('line', { attrs: { x1: '130', y1: '20', x2: '130', y2: '160', stroke: 'var(--divider)' } }),
          h('line', { attrs: { x1: '60', y1: '90', x2: '200', y2: '90', stroke: 'var(--divider)' } }),
          h('text', { attrs: { x: '130', y: '13', 'text-anchor': 'middle', fill: 'var(--text-subtitle)', 'font-size': '11' } }, 'N'),
          h('line', {
            attrs: {
              x1: '130', y1: '90',
              x2: 130 + 64 * Math.sin(actual * Math.PI / 180),
              y2: 90 - 64 * Math.cos(actual * Math.PI / 180),
              stroke: 'var(--primary)', 'stroke-width': '3', 'stroke-linecap': 'round'
            }
          }),
          h('line', {
            attrs: {
              x1: '130', y1: '90',
              x2: 130 + 64 * Math.sin(desired * Math.PI / 180),
              y2: 90 - 64 * Math.cos(desired * Math.PI / 180),
              stroke: 'var(--success)', 'stroke-width': '2', 'stroke-dasharray': '5 4', 'stroke-linecap': 'round'
            }
          }),
          h('text', { attrs: { x: '130', y: '184', 'text-anchor': 'middle', fill: 'var(--text-subtitle)', 'font-size': '11' } },
            'Actual ' + degrees(actual) + ' · desired ' + degrees(desired))
        ]);
        return card(h, 'Antenna alignment', h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(130px, .7fr)', gap: '20px', alignItems: 'center' } }, [
          graphic,
          h('div', {}, [
            metric(h, 'Elevation', degrees(actualElevation), 'var(--primary)'),
            h('div', { style: { height: '8px' } }),
            metric(h, 'Desired', degrees(desiredElevation), 'var(--success)'),
            h('div', { style: { color: settled ? 'var(--success)' : 'var(--warning)', fontSize: '12px', marginTop: '14px', fontWeight: '600' } },
              settled ? 'Aligned and converged' : titleCase(dish.attitude)),
            h('div', { style: { color: 'var(--text-hint)', fontSize: '11px', marginTop: '6px' } },
              'Tilt ' + degrees(dish.tilt_angle_deg) + ' · uncertainty ' + degrees(dish.attitude_uncertainty_deg))
          ])
        ]));
      },
      historyCard: function (h) {
        var history = this.history;
        if (!history) return card(h, 'Dish history', h('div', { style: { color: 'var(--text-subtitle)', padding: '32px 0', textAlign: 'center' } }, this.historyError || 'Loading dish history…'));
        var body = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: '20px' } }, [
          sparkline(h, 'Throughput', [
            { name: 'Download', values: history.downlink_throughput_bps, color: 'var(--primary)' },
            { name: 'Upload', values: history.uplink_throughput_bps, color: 'var(--success)' }
          ], speed),
          sparkline(h, 'Latency', [
            { name: 'Latency', values: history.pop_ping_latency_ms, color: 'var(--warning)' }
          ], function (value) { return number(value).toFixed(1) + ' ms'; }),
          sparkline(h, 'Packet loss', [
            { name: 'Loss', values: history.pop_ping_drop_rate, color: 'var(--error)' }
          ], percent),
          sparkline(h, 'Dish power', [
            { name: 'Power', values: history.power_in, color: 'var(--secondary)' }
          ], function (value) { return number(value).toFixed(0) + ' W'; })
        ]);
        return card(h, 'Dish history', body, h('span', { style: { color: 'var(--text-hint)', fontSize: '11px' } }, history.sample_count + ' samples from the dish'));
      },
      detailsCard: function (h) {
        var d = this.dish || {};
        var activeAlerts = ['heating', 'throttle', 'shutdown', 'psu_throttle', 'motors', 'mast', 'slow_eth', 'roaming', 'unexpected_location', 'install_pending']
          .filter(function (key) { return trueValue(d['al_' + key]); })
          .map(titleCase);
        var rows = [
          ['Hardware', d.hardware],
          ['Software', d.software],
          ['Dish ID', d.dish_id],
          ['Service class', titleCase(d.class_of_service)],
          ['Mobility', titleCase(d.mobility_class)],
          ['Ethernet', d.eth_speed_mbps ? d.eth_speed_mbps + ' Mbps' : 'Unknown'],
          ['GPS', trueValue(d.gps_valid) ? d.gps_sats + ' satellites' : 'Not valid'],
          ['Software update', titleCase(d.sw_update_state)],
          ['Snow melt', titleCase(d.snow_melt_mode)],
          ['Initialization', duration(d.init_gps_s) + ' GPS · ' + duration(d.init_first_ping_s) + ' first ping · ' + duration(d.init_stable_s) + ' stable'],
          ['Ready states', ['rf', 'l1l2', 'scp', 'xphy', 'aap', 'cady'].filter(function (key) { return trueValue(d['rs_' + key]); }).join(', ').toUpperCase() || 'None'],
          ['Obstruction samples', String(d.obst_patches_valid || 0)]
        ];
        return card(h, 'Technical details', h('div', {}, [
          h('button', {
            attrs: { type: 'button' },
            style: { background: 'none', border: '0', color: 'var(--primary)', cursor: 'pointer', padding: '0 0 10px', fontSize: '13px' },
            on: { click: function () { this.detailsOpen = !this.detailsOpen; }.bind(this) }
          }, this.detailsOpen ? 'Hide details' : 'Show details'),
          this.detailsOpen ? h('div', {}, rows.map(function (row) { return detailRow(h, row[0], row[1]); }).concat([
            detailRow(h, 'Alerts', activeAlerts.length ? activeAlerts.join(', ') : 'None', activeAlerts.length ? 'var(--warning)' : 'var(--success)')
          ])) : null
        ]));
      }
    },
    render: function (h) {
      var dish = this.dish || {};
      if (this.loading) {
        return h('div', { style: { padding: '40px', color: 'var(--text-subtitle)', textAlign: 'center' } }, 'Loading Starlink data…');
      }
      if (this.error) {
        return h('div', { style: Object.assign({}, CARD, { margin: '20px auto', maxWidth: '720px', color: 'var(--error)' }) }, 'Dish unavailable: ' + this.error);
      }

      var connected = dish.state === 'CONNECTED';
      var header = card(h, 'Starlink Dish', h('div', {}, [
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: '0', marginBottom: '12px' } }, [
          metric(h, 'Status', dish.state || 'UNKNOWN', connected ? 'var(--success)' : 'var(--error)'),
          metric(h, 'Latency', number(dish.latency_ms).toFixed(1) + ' ms'),
          metric(h, 'Packet loss', percent(dish.drop_rate), number(dish.drop_rate) ? 'var(--warning)' : 'var(--success)'),
          metric(h, 'Download', speed(dish.downlink_bps), 'var(--primary)'),
          metric(h, 'Upload', speed(dish.uplink_bps), 'var(--success)'),
          metric(h, 'Obstruction', percent(dish.fraction_obstructed))
        ]),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-hint)', fontSize: '11px' } }, [
          h('span', 'Updated ' + (this.lastUpdated ? this.lastUpdated.toLocaleTimeString() : '—')),
          h('span', 'Uptime ' + duration(dish.uptime))
        ])
      ]), h('button', {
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
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: '16px', minWidth: '0' } }, [
          this.obstructionCard(h),
          this.alignmentCard(h)
        ]),
        this.historyCard(h),
        this.detailsCard(h),
        h('div', { style: { textAlign: 'center', fontSize: '11px', color: 'var(--text-hint)' } },
          'Status every 5s · history every 10s · obstruction map every 60s · all data is read from the dish')
      ]);
    }
  };
})()
