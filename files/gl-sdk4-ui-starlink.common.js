module.exports = (function () {
  'use strict';

  function fmtSpeed(bps) {
    bps = Number(bps) || 0;
    if (bps >= 1e6) return (bps / 1e6).toFixed(2) + ' Mbps';
    if (bps >= 1e3) return (bps / 1e3).toFixed(1) + ' Kbps';
    return bps.toFixed(0) + ' bps';
  }

  function fmtUptime(s) {
    s = Math.floor(Number(s) || 0);
    var d = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm ' + sec + 's';
  }

  function fmtPct(v) {
    return (Number(v) * 100).toFixed(2) + '%';
  }

  function fmtDeg(v) {
    return (Number(v) || 0).toFixed(1) + '°';
  }

  var CARD = {
    background: 'var(--background-card)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    padding: '16px 20px',
    marginBottom: '16px',
    color: 'var(--text-regular)',
    boxShadow: '0 1px 3px var(--shadow)'
  };

  var LABEL = {
    color: 'var(--text-badge)',
    fontSize: '12px',
    marginBottom: '2px'
  };

  var VALUE = {
    fontSize: '15px',
    fontWeight: '500',
    color: 'var(--text-regular)'
  };

  function row(h, label, value, valueStyle) {
    return h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', padding: '8px 0', borderBottom: '1px solid var(--divider)' } }, [
      h('span', { style: { color: 'var(--text-subtitle)', fontSize: '13px' } }, label),
      h('span', { style: Object.assign({ color: 'var(--text-regular)', fontSize: '13px', fontWeight: '500', textAlign: 'right' }, valueStyle || {}) }, value)
    ]);
  }

  function cardSection(h, title, rows) {
    return h('div', { style: CARD }, [
      h('div', { style: { fontSize: '14px', fontWeight: '600', color: 'var(--text-title)', marginBottom: '8px', paddingBottom: '8px', borderBottom: '1px solid var(--divider)' } }, title),
      h('div', {}, rows)
    ]);
  }

  return {
    name: 'StarlinkView',

    data: function () {
      return {
        dish: null,
        loading: true,
        error: null,
        timer: null,
        lastUpdated: null,
        rebooting: false,
        rebootMsg: null
      };
    },

    created: function () {
      this.fetchData();
      this.timer = setInterval(this.fetchData, 5000);
    },

    beforeDestroy: function () {
      if (this.timer) clearInterval(this.timer);
    },

    methods: {
      rebootDish: function () {
        if (!window.confirm('Reboot the Starlink dish?')) return;
        var self = this;
        self.rebooting = true;
        self.rebootMsg = null;
        window.$rpcRequest('call', ['sid', 'starlink', 'reboot_dish', {}])
          .then(function (data) {
            self.rebooting = false;
            self.rebootMsg = (data && data.success) ? 'Reboot command sent.' : 'Reboot failed: ' + (data && data.error || 'unknown error');
          })
          .catch(function (e) {
            self.rebooting = false;
            self.rebootMsg = 'Error: ' + String(e && e.message ? e.message : e);
          });
      },

      fetchData: function () {
        var self = this;
        window.$rpcRequest('call', ['sid', 'starlink', 'dish', {}])
          .then(function (data) {
            self.dish = data;
            self.loading = false;
            self.error = null;
            self.lastUpdated = new Date().toLocaleTimeString();
          })
          .catch(function (e) {
            self.error = String(e && e.message ? e.message : e) || 'Request failed';
            self.loading = false;
          });
      }
    },

    render: function (h) {
      var self = this;

      // Loading state
      if (self.loading) {
        return h('div', { style: { padding: '40px', textAlign: 'center', color: 'var(--text-subtitle)' } }, 'Loading Starlink data…');
      }

      // Error state
      if (self.error) {
        return h('div', { style: { padding: '40px', textAlign: 'center', color: 'var(--error)' } }, 'Error: ' + self.error);
      }

      var d = self.dish || {};
      var connected = d.state === 'CONNECTED';
      var stateColor = connected ? 'var(--success)' : 'var(--error)';

      var header = h('div', { style: Object.assign({}, CARD, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '20px' }) }, [
        h('div', {}, [
          h('div', { style: { fontSize: '18px', fontWeight: '600', color: 'var(--text-title)' } }, 'Starlink Dish'),
          h('div', { style: { fontSize: '12px', color: 'var(--text-badge)', marginTop: '4px' } }, d.dish_id || ''),
        ]),
        h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' } }, [
          h('span', {
            style: {
              display: 'inline-block',
              padding: '4px 14px',
              borderRadius: '20px',
              fontSize: '13px',
              fontWeight: '600',
              background: connected ? 'var(--success-background)' : 'var(--error-background)',
              color: stateColor,
              border: '1px solid ' + stateColor
            }
          }, d.state || 'UNKNOWN'),
          self.lastUpdated ? h('span', { style: { fontSize: '11px', color: 'var(--text-hint)' } }, 'Updated ' + self.lastUpdated) : null,
          h('button', {
            style: {
              marginTop: '6px',
              padding: '4px 12px',
              fontSize: '12px',
              borderRadius: '18px',
              border: '1px solid var(--error)',
              background: self.rebooting ? 'var(--error-background)' : 'var(--background-controller)',
              color: 'var(--error)',
              cursor: self.rebooting ? 'not-allowed' : 'pointer'
            },
            attrs: { disabled: self.rebooting },
            on: { click: self.rebootDish }
          }, self.rebooting ? 'Rebooting…' : 'Reboot dish')
        ])
      ]);

      var dropRate = Number(d.drop_rate) || 0;
      var speedCard = cardSection(h, 'Performance', [
        row(h, 'Download', fmtSpeed(d.downlink_bps), { color: 'var(--primary)' }),
        row(h, 'Upload', fmtSpeed(d.uplink_bps), { color: 'var(--success)' }),
        row(h, 'Latency', (Number(d.latency_ms) || 0).toFixed(1) + ' ms'),
        row(h, 'Drop rate', fmtPct(d.drop_rate),
          { color: dropRate > 0.01 ? 'var(--error)' : dropRate > 0.001 ? 'var(--warning)' : 'var(--success)' }),
        row(h, 'Uptime', fmtUptime(d.uptime)),
        row(h, 'Ethernet', (d.eth_speed_mbps || '—') + (d.eth_speed_mbps ? ' Mbps' : ''))
      ]);

      var dlRestrict = d.dl_restrict || 'NOT_BANDWIDTH_LIMITED';
      var ulRestrict = d.ul_restrict || 'NOT_BANDWIDTH_LIMITED';
      var dlLimited = dlRestrict !== 'NOT_BANDWIDTH_LIMITED';
      var ulLimited = ulRestrict !== 'NOT_BANDWIDTH_LIMITED';

      var signalCard = cardSection(h, 'Signal & Obstruction', [
        row(h, 'SNR',
          d.snr_above_noise === 'true' ? 'Above noise floor' : 'Low',
          { color: d.snr_above_noise === 'true' ? 'var(--success)' : 'var(--warning)' }),
        row(h, 'SNR persistently low',
          d.snr_persistently_low === 'true' ? 'Yes' : 'No',
          { color: d.snr_persistently_low === 'true' ? 'var(--error)' : 'var(--success)' }),
        row(h, 'Obstruction',
          fmtPct(d.fraction_obstructed),
          { color: Number(d.fraction_obstructed) > 0.01 ? 'var(--warning)' : 'var(--success)' }),
        row(h, 'Currently obstructed',
          d.currently_obstructed === 'true' ? 'Yes' : 'No',
          { color: d.currently_obstructed === 'true' ? 'var(--error)' : 'var(--success)' }),
        row(h, 'GPS satellites', String(d.gps_sats || '—')),
        row(h, 'GPS valid', d.gps_valid === 'true' ? 'Yes' : 'No',
          { color: d.gps_valid === 'true' ? 'var(--success)' : 'var(--warning)' }),
        row(h, 'DL restricted', dlLimited ? dlRestrict.replace(/_/g, ' ') : 'No',
          { color: dlLimited ? 'var(--warning)' : 'var(--success)' }),
        row(h, 'UL restricted', ulLimited ? ulRestrict.replace(/_/g, ' ') : 'No',
          { color: ulLimited ? 'var(--warning)' : 'var(--success)' }),
        row(h, 'Disablement', d.disablement || '—',
          { color: d.disablement === 'OKAY' ? 'var(--success)' : 'var(--warning)' })
      ]);

      var alignCard = cardSection(h, 'Antenna Alignment', [
        row(h, 'Tilt angle', fmtDeg(d.tilt_angle_deg),
          { color: Number(d.tilt_angle_deg) > 5 ? 'var(--warning)' : 'var(--text-regular)' }),
        row(h, 'Boresight elevation', fmtDeg(d.bore_elevation_deg)),
        row(h, 'Desired elevation', fmtDeg(d.desired_elevation_deg)),
        row(h, 'Boresight azimuth', fmtDeg(d.bore_azimuth_deg)),
        row(h, 'Desired azimuth', fmtDeg(d.desired_azimuth_deg)),
        row(h, 'Attitude uncertainty', fmtDeg(d.attitude_uncertainty_deg)),
        row(h, 'Attitude state', (d.attitude || '—').replace(/_/g, ' '))
      ]);

      var swUpdateState = d.sw_update_state || '—';
      var infoCard = cardSection(h, 'Device Info', [
        row(h, 'Hardware', d.hardware || '—'),
        row(h, 'Software', d.software || '—'),
        row(h, 'SW update', swUpdateState.replace(/_/g, ' '),
          { color: swUpdateState === 'IDLE' ? 'var(--success)' : 'var(--warning)' }),
        row(h, 'Country', d.country_code || '—'),
        row(h, 'Boot count', String(d.bootcount || '—')),
        row(h, 'Snow melt', (d.snow_melt_mode || '—').replace(/_/g, ' ')),
        row(h, 'Mobility', (d.mobility_class || '—').replace(/_/g, ' '))
      ]);

      var alertKeys = ['al_heating','al_mast','al_motors','al_psu_throttle','al_roaming',
        'al_shutdown','al_slow_eth','al_throttle','al_unexpected_location','al_install_pending'];
      var activeAlerts = alertKeys.filter(function(k) { return d[k] === 'true'; });

      var alertCard = cardSection(h, 'Alerts', activeAlerts.length === 0
        ? [row(h, 'Status', 'No active alerts', { color: 'var(--success)' })]
        : activeAlerts.map(function(k) {
            return row(h, k.replace(/^al_/, '').replace(/_/g, ' '), 'ACTIVE', { color: 'var(--error)' });
          })
      );

      var rebootBanner = self.rebootMsg ? h('div', {
        style: {
          padding: '10px 16px',
          marginBottom: '16px',
          borderRadius: '6px',
          fontSize: '13px',
          background: self.rebootMsg.startsWith('Reboot command') ? 'var(--success-background)' : 'var(--error-background)',
          color: self.rebootMsg.startsWith('Reboot command') ? 'var(--success)' : 'var(--error)',
          border: '1px solid ' + (self.rebootMsg.startsWith('Reboot command') ? 'var(--success)' : 'var(--error)')
        }
      }, self.rebootMsg) : null;

      return h('div', { style: { padding: '16px', maxWidth: '720px', margin: '0 auto' } }, [
        header,
        rebootBanner,
        speedCard,
        signalCard,
        alignCard,
        infoCard,
        alertCard,
        h('div', { style: { textAlign: 'center', fontSize: '11px', color: 'var(--text-hint)', marginTop: '8px' } },
          'Auto-refreshes every 5s · Last updated: ' + (self.lastUpdated || '—'))
      ]);
    }
  };
})()
