/* BeatGrid workspace controller. Plain browser JavaScript, no dependencies. */
(function () {
  'use strict';

  var R = window.BeatGrid;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var MAX_TRACKS = 8;
  var MAX_HUE_SLOTS = 8;
  var SEQ_STEPS = ['--seq-100', '--seq-200', '--seq-300', '--seq-400', '--seq-500', '--seq-600', '--seq-700'];

  var state = {
    bpm: 120,
    ppq: 480,
    gate: 0.5,
    title: 'BeatGrid Study',
    tracks: [],
    nextId: 1,
    analysis: null,
    midi: null,
    lily: '',
    texture: false
  };

  var play = { on: false, step: 0, carry: 0, last: 0, raf: 0 };
  var gridFocus = { track: 0, step: 0 };
  var shortcutsEnabled = true;

  /* ---------- small DOM helpers ---------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var key in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
        if (key === 'className') node.className = attrs[key];
        else if (key === 'style') node.setAttribute('style', attrs[key]);
        else if (key === 'dataset') {
          for (var d in attrs[key]) node.dataset[d] = attrs[key][d];
        } else if (attrs[key] !== null && attrs[key] !== undefined) {
          node.setAttribute(key, String(attrs[key]));
        }
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs, text) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var key in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
      if (key === 'className') node.setAttribute('class', attrs[key]);
      else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, String(attrs[key]));
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function seriesColor(slot) {
    return cssVar('--series-' + ((slot % MAX_HUE_SLOTS) + 1)) || '#2a78d6';
  }

  function seqColor(fraction) {
    var index = Math.min(SEQ_STEPS.length - 1, Math.max(0, Math.round(fraction * (SEQ_STEPS.length - 1))));
    return cssVar(SEQ_STEPS[index]) || '#2a78d6';
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(value, digits) {
    return Number(value).toFixed(digits === undefined ? 2 : digits);
  }

  /* ---------- track model ---------- */

  function makeTrack(config) {
    var c = config || {};
    var pulses = c.pulses === undefined ? (c.pattern ? c.pattern.filter(Boolean).length : 3) : c.pulses;
    var steps = c.steps === undefined ? (c.pattern ? c.pattern.length : 8) : c.steps;
    var rotation = c.rotation === undefined ? 0 : c.rotation;
    var id = state.nextId++;
    return {
      id: id,
      name: c.name || 'Track ' + id,
      pulses: pulses,
      steps: steps,
      rotation: rotation,
      note: c.note === undefined ? 36 : c.note,
      channel: c.channel === undefined ? 9 : c.channel,
      velocity: c.velocity === undefined ? 96 : c.velocity,
      manual: c.pattern ? c.pattern.slice() : null,
      colorSlot: 0
    };
  }

  function addTrack(config) {
    if (state.tracks.length >= MAX_TRACKS) return false;
    var t = makeTrack(config);
    t.colorSlot = state.tracks.length % MAX_HUE_SLOTS;
    state.tracks.push(t);
    return true;
  }

  function toEngineTracks() {
    return state.tracks.map(function (t) {
      var base = { name: t.name, note: t.note, channel: t.channel, velocity: t.velocity };
      if (t.manual) {
        base.pattern = t.manual.slice();
        base.formula = 'Manual ' + t.manual.length + ' steps';
      } else {
        base.pulses = t.pulses;
        base.steps = t.steps;
        base.rotation = t.rotation;
        base.formula = 'E(' + t.pulses + ',' + t.steps + ',' + t.rotation + ')';
      }
      return base;
    });
  }

  function formulaFor(t) {
    return t.manual ? 'Manual ' + t.manual.length + ' steps' : 'E(' + t.pulses + ',' + t.steps + ',' + t.rotation + ')';
  }

  function patternFor(t) {
    return t.manual ? t.manual.slice() : R.euclideanRhythm(t.pulses, t.steps, t.rotation);
  }

  /* ---------- downloads ---------- */

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = el('a', { href: url, download: filename });
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function safeFilename(title, extension) {
    var base = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'beatgrid';
    return base + '.' + extension;
  }

  /* ---------- tooltip ---------- */

  var tooltip = null;

  function showTooltip(target, lines) {
    if (!tooltip) tooltip = $('wheelTooltip');
    clear(tooltip);
    tooltip.appendChild(el('strong', {}, lines.title));
    lines.rows.forEach(function (row) {
      var line = el('div', { className: 'tt-row' });
      if (row.color) line.appendChild(el('span', { className: 'tt-key', style: 'background:' + row.color }));
      line.appendChild(el('span', {}, row.text));
      tooltip.appendChild(line);
    });
    tooltip.hidden = false;
    var box = target.getBoundingClientRect();
    var left = box.left + box.width / 2 + 12;
    var top = box.top - 8;
    var maxLeft = window.innerWidth - tooltip.offsetWidth - 12;
    if (left > maxLeft) left = Math.max(12, box.left - tooltip.offsetWidth - 12);
    tooltip.style.left = left + 'px';
    tooltip.style.top = Math.max(8, Math.min(top, window.innerHeight - tooltip.offsetHeight - 12)) + 'px';
  }

  function hideTooltip() {
    if (tooltip) tooltip.hidden = true;
  }

  /* ---------- controls ---------- */

  function renderPresets() {
    var row = $('presetRow');
    R.PRESETS.forEach(function (preset) {
      var chip = el('button', { type: 'button', className: 'preset-chip', title: preset.description });
      chip.appendChild(el('b', {}, preset.name));
      chip.appendChild(document.createTextNode(' '));
      chip.appendChild(el('em', {}, preset.formula));
      chip.addEventListener('click', function () {
        if (!addTrack(preset)) {
          flashNote('Maximum of ' + MAX_TRACKS + ' tracks');
          return;
        }
        recompute();
        announce(preset.name + ' added as voice ' + state.tracks.length);
      });
      row.appendChild(chip);
    });
  }

  function flashNote(message) {
    $('sessionStatus').textContent = message;
  }

  function announce(message) {
    var live = $('gridLive');
    if (live) live.textContent = message;
  }

  function readControls() {
    var bpm = Number($('bpm').value);
    var ppq = Number($('ppq').value);
    if (!Number.isInteger(bpm) || bpm < 20 || bpm > 300) throw new RangeError('Tempo must be an integer from 20 to 300 BPM');
    if (!$('ppq').value.trim() || !Number.isInteger(ppq) || ppq < 24 || ppq > 960) throw new RangeError('Division must be an integer from 24 to 960');
    var gate = Number($('gate').value);
    if ([0.25, 0.5, 0.75, 1].indexOf(gate) === -1) throw new RangeError('Choose a note gate');
    state.bpm = bpm;
    state.ppq = ppq;
    state.gate = gate;
    state.title = $('title').value.trim() || 'BeatGrid Study';
  }

  /* ---------- step grid editor ---------- */

  function stepCellAt(trackIndex, step) {
    var row = $('trackEditor').children[trackIndex];
    if (!row) return null;
    var cells = row.querySelectorAll('.step-cell');
    if (!cells.length) return null;
    return cells[Math.max(0, Math.min(step, cells.length - 1))];
  }

  function applyRoving() {
    var all = $('trackEditor').querySelectorAll('.step-cell');
    all.forEach(function (cell) { cell.setAttribute('tabindex', '-1'); });
    var target = stepCellAt(gridFocus.track, gridFocus.step);
    if (target) target.setAttribute('tabindex', '0');
  }

  function toggleStep(index, step) {
    var t = state.tracks[index];
    if (!t) return;
    var current = patternFor(t).slice();
    current[step] = current[step] ? 0 : 1;
    t.manual = current;
    recompute();
    announce(t.name + ' step ' + (step + 1) + ' ' + (current[step] ? 'onset' : 'rest'));
  }

  function gridKeydown(event, index, step) {
    var code = event.code || '';
    var stepsHere = patternFor(state.tracks[index]).length;
    var next = null;
    if (code === 'ArrowRight') next = { track: index, step: (step + 1) % stepsHere };
    else if (code === 'ArrowLeft') next = { track: index, step: (step - 1 + stepsHere) % stepsHere };
    else if (code === 'ArrowDown') next = { track: Math.min(index + 1, state.tracks.length - 1), step: step };
    else if (code === 'ArrowUp') next = { track: Math.max(index - 1, 0), step: step };
    else if (code === 'PageDown') next = { track: state.tracks.length - 1, step: step };
    else if (code === 'PageUp') next = { track: 0, step: step };
    else if (code === 'Home') next = { track: index, step: 0 };
    else if (code === 'End') next = { track: index, step: stepsHere - 1 };
    else if (code === 'Space' || code === 'Enter') {
      event.preventDefault();
      toggleStep(index, step);
      return;
    } else {
      return;
    }
    event.preventDefault();
    var cell = stepCellAt(next.track, next.step);
    if (cell) cell.focus();
  }

  function renderEditor() {
    var host = $('trackEditor');
    var refocus = null;
    var active = document.activeElement;
    if (active && active.classList && active.classList.contains('step-cell')) {
      refocus = { track: Number(active.getAttribute('data-track')), step: Number(active.getAttribute('data-step')) };
    }
    clear(host);
    if (state.tracks.length) {
      gridFocus.track = Math.max(0, Math.min(gridFocus.track, state.tracks.length - 1));
      gridFocus.step = Math.max(0, Math.min(gridFocus.step, patternFor(state.tracks[gridFocus.track]).length - 1));
    }
    state.tracks.forEach(function (t, index) {
      t.colorSlot = index % MAX_HUE_SLOTS;
      var row = el('div', { className: 'track-row' });

      var ident = el('div', { className: 'track-ident' });
      var nameLine = el('div', { className: 'track-name-line' });
      nameLine.appendChild(el('span', {
        className: 'series-swatch',
        style: 'background:' + seriesColor(t.colorSlot),
        'aria-hidden': 'true'
      }));
      var nameInput = el('input', {
        type: 'text',
        className: 'track-name-input',
        value: t.name,
        maxlength: 40,
        'aria-label': 'Track ' + (index + 1) + ' name'
      });
      nameInput.addEventListener('input', function () {
        t.name = nameInput.value || 'Track ' + (index + 1);
        recompute({ skipEditor: true });
      });
      nameLine.appendChild(nameInput);
      ident.appendChild(nameLine);
      ident.appendChild(el('span', { className: 'track-formula' }, formulaFor(t) + '  note ' + t.note));

      if (!t.manual) {
        var nums = el('div', { className: 'track-num-row' });
        nums.appendChild(numberField('k', t.pulses, 0, 64, function (v) {
          t.pulses = Math.min(v, t.steps);
          recompute();
        }));
        nums.appendChild(numberField('n', t.steps, 1, 64, function (v) {
          t.steps = Math.max(1, v);
          t.pulses = Math.min(t.pulses, t.steps);
          recompute();
        }));
        nums.appendChild(numberField('rot', t.rotation, -999, 999, function (v) {
          t.rotation = v;
          recompute();
        }));
        nums.appendChild(numberField('note', t.note, 0, 127, function (v) {
          t.note = v;
          recompute();
        }));
        nums.appendChild(numberField('ch', t.channel, 0, 15, function (v) {
          t.channel = v;
          recompute();
        }));
        nums.appendChild(numberField('vel', t.velocity, 1, 127, function (v) {
          t.velocity = v;
          recompute();
        }));
        ident.appendChild(nums);
      } else {
        ident.appendChild(el('span', { className: 'track-formula' }, 'Manual vector, click cells to edit'));
        var voiceNums = el('div', { className: 'track-num-row' });
        voiceNums.appendChild(numberField('note', t.note, 0, 127, function (v) {
          t.note = v;
          recompute();
        }));
        voiceNums.appendChild(numberField('ch', t.channel, 0, 15, function (v) {
          t.channel = v;
          recompute();
        }));
        voiceNums.appendChild(numberField('vel', t.velocity, 1, 127, function (v) {
          t.velocity = v;
          recompute();
        }));
        ident.appendChild(voiceNums);
        var reset = el('button', { type: 'button', className: 'btn btn-ghost' }, 'Reset to Euclidean');
        reset.addEventListener('click', function () {
          t.manual = null;
          recompute();
          announce(t.name + ' restored to ' + formulaFor(t));
        });
        ident.appendChild(reset);
      }
      row.appendChild(ident);

      var pattern = patternFor(t);
      var scroll = el('div', { className: 'track-grid-scroll' });
      var cells = el('div', { className: 'track-cells', role: 'group', 'aria-label': t.name + ' steps' });
      pattern.forEach(function (value, step) {
        var cell = el('button', {
          type: 'button',
          className: 'step-cell' + (value ? ' is-on' : '') + (step % 4 === 0 ? ' is-downbeat' : '') + (step % 4 !== 0 && step % 2 === 0 ? ' is-beat' : ''),
          style: '--cell-color:' + seriesColor(t.colorSlot),
          'aria-label': t.name + ' step ' + (step + 1) + (value ? ' onset' : ' rest'),
          'aria-pressed': value ? 'true' : 'false',
          tabindex: index === gridFocus.track && step === gridFocus.step ? '0' : '-1',
          'data-track': index,
          'data-step': step
        });
        cell.addEventListener('click', function () { toggleStep(index, step); });
        cell.addEventListener('keydown', function (event) { gridKeydown(event, index, step); });
        cell.addEventListener('focus', function () {
          gridFocus = { track: index, step: step };
          applyRoving();
        });
        cells.appendChild(cell);
      });
      scroll.appendChild(cells);
      row.appendChild(scroll);

      var remove = el('button', { type: 'button', className: 'btn btn-ghost remove-btn', 'aria-label': 'Remove ' + t.name }, 'Remove');
      remove.addEventListener('click', function () {
        if (state.tracks.length <= 1) {
          flashNote('Keep at least one track');
          return;
        }
        var removedName = t.name;
        state.tracks.splice(index, 1);
        recompute();
        announce(removedName + ' removed, ' + state.tracks.length + ' voices remain');
      });
      row.appendChild(remove);
      host.appendChild(row);
    });
    $('addTrackBtn').disabled = state.tracks.length >= MAX_TRACKS;
    if (refocus) {
      var target = stepCellAt(Math.min(refocus.track, state.tracks.length - 1), refocus.step);
      if (target) target.focus();
    }
  }

  function numberField(label, value, min, max, onChange) {
    var wrap = el('label', { className: 'mini-field' }, label);
    var input = el('input', { type: 'number', min: min, max: max, step: 1, value: value, 'aria-label': label });
    wrap.appendChild(input);
    input.addEventListener('change', function () {
      var v = Number(input.value);
      if (!input.value.trim() || !Number.isSafeInteger(v)) { input.value = value; flashNote(label + ' must be an integer'); return; }
      v = Math.min(max, Math.max(min, v));
      input.value = v;
      onChange(v);
    });
    return wrap;
  }

  /* ---------- stat tiles ---------- */

  function renderStats(a) {
    $('statCycle').textContent = a.cycleSteps;
    $('statSeconds').textContent = fmt(a.cycleSeconds, 2);
    $('statCoincidence').textContent = a.coincidenceCount;
    $('statSync').textContent = a.syncopation.total;
  }

  /* ---------- wheel (concentric phase polygons) ---------- */

  function renderWheel(a) {
    var svg = $('wheelSvg');
    clear(svg);
    svg.appendChild(svgEl('title', { id: 'wheelTitle' }, 'Euclidean phase wheel'));
    svg.appendChild(svgEl('desc', { id: 'wheelDesc' }, 'One ring per voice over the shared cycle. Focus a marker to inspect its step.'));

    var defs = svgEl('defs');
    var pattern = svgEl('pattern', {
      id: 'bgTexture', width: 6, height: 6,
      patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)'
    });
    pattern.appendChild(svgEl('rect', { width: 6, height: 6, fill: 'transparent' }));
    pattern.appendChild(svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: 'rgba(0,0,0,0.45)', 'stroke-width': 2 }));
    defs.appendChild(pattern);
    svg.appendChild(defs);

    var size = 420;
    var cx = size / 2;
    var cy = size / 2;
    var maxRadius = 182;
    var minRadius = 46;
    var count = a.tracks.length;
    var ringCount = Math.min(count, MAX_HUE_SLOTS);
    var radiusStep = ringCount > 1 ? (maxRadius - minRadius) / (ringCount - 1) : 0;

    // Guide circles: recessive, solid hairlines.
    for (var r = 0; r < ringCount; r++) {
      var radius = ringCount > 1 ? minRadius + r * radiusStep : (minRadius + maxRadius) / 2;
      svg.appendChild(svgEl('circle', {
        cx: cx, cy: cy, r: radius,
        className: 'wheel-guide' + (r === ringCount - 1 ? ' is-baseline' : '')
      }));
    }

    // Twelve reference spokes for reading phase positions.
    for (var s = 0; s < 12; s++) {
      var ang = (s / 12) * Math.PI * 2 - Math.PI / 2;
      svg.appendChild(svgEl('line', {
        x1: cx + Math.cos(ang) * 26, y1: cy + Math.sin(ang) * 26,
        x2: cx + Math.cos(ang) * (maxRadius + 12), y2: cy + Math.sin(ang) * (maxRadius + 12),
        className: 'wheel-spoke'
      }));
      if (s % 3 === 0) {
        var lx = cx + Math.cos(ang) * (maxRadius + 26);
        var ly = cy + Math.sin(ang) * (maxRadius + 26);
        svg.appendChild(svgEl('text', {
          x: lx, y: ly + 3, className: 'wheel-tick', 'text-anchor': 'middle'
        }, (s / 12 * 100).toFixed(0) + '%'));
      }
    }

    // One ring per track. Shared angular axis: one full turn per LCM cycle.
    var dotStride = Math.max(1, Math.ceil(a.cycleSteps / 128));
    a.tracks.slice(0, MAX_HUE_SLOTS).forEach(function (track, i) {
      var radius = ringCount > 1 ? minRadius + i * radiusStep : (minRadius + maxRadius) / 2;
      var color = seriesColor(i);
      var onsetPoints = [];
      var markers = [];

      for (var step = 0; step < a.cycleSteps; step++) {
        var isOn = track.expanded[step] === 1;
        if (step % dotStride !== 0) continue;
        var theta = (step / a.cycleSteps) * Math.PI * 2 - Math.PI / 2;
        var px = cx + Math.cos(theta) * radius;
        var py = cy + Math.sin(theta) * radius;
        if (isOn) onsetPoints.push([px, py]);
        markers.push({ px: px, py: py, step: step, isOn: isOn });
      }

      if (onsetPoints.length >= 2) {
        var d = onsetPoints.map(function (p, k) {
          return (k ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2);
        }).join(' ') + (onsetPoints.length > 2 ? ' Z' : '');
        svg.appendChild(svgEl('path', { d: d, className: 'wheel-arc', stroke: color }));
      }

      markers.forEach(function (m) {
        var dot = svgEl('circle', {
          cx: m.px, cy: m.py, r: m.isOn ? 4.2 : 1.9,
          fill: m.isOn ? color : 'var(--surface-1)',
          className: 'wheel-dot' + (m.isOn ? '' : ' is-rest')
        });
        svg.appendChild(dot);

        var hit = svgEl('circle', { cx: m.px, cy: m.py, r: 10, className: 'wheel-hit', tabindex: 0, role: 'img' });
        var label = track.name + ', step ' + (m.step + 1) + ': ' + (m.isOn ? 'onset' : 'rest');
        hit.setAttribute('aria-label', label);
        var detail = {
          title: m.isOn ? 'Onset' : 'Rest',
          rows: [
            { color: color, text: track.name + ' (' + track.formula + ')' },
            { text: 'Step ' + (m.step + 1) + ' of ' + a.cycleSteps },
            { text: 'Phase ' + fmt(100 * m.step / a.cycleSteps, 1) + '%' }
          ]
        };
        hit.addEventListener('pointermove', function () { showTooltip(hit, detail); });
        hit.addEventListener('pointerleave', hideTooltip);
        hit.addEventListener('focus', function () { showTooltip(hit, detail); });
        hit.addEventListener('blur', hideTooltip);
        svg.appendChild(hit);
      });

      svg.appendChild(svgEl('text', {
        x: cx, y: cy - radius - 5, className: 'wheel-label', 'text-anchor': 'middle'
      }, 'T' + (i + 1)));
    });

    svg.appendChild(svgEl('text', { x: cx, y: cy - 4, className: 'wheel-center', 'text-anchor': 'middle' }, 'LCM ' + a.cycleSteps));
    svg.appendChild(svgEl('text', { x: cx, y: cy + 10, className: 'wheel-center', 'text-anchor': 'middle' }, 'steps'));

    $('wheelCaption').textContent = a.tracks.length + ' ring' + (a.tracks.length === 1 ? '' : 's') +
      ' over one ' + a.cycleSteps + '-step phase cycle (' + fmt(a.cycleSeconds, 2) + ' s). ' +
      'Inner ring is track 1. ' + (dotStride > 1 ? 'Markers sample every ' + dotStride + ' steps. ' : '') +
      'Export the session to preserve every step.';

    renderWheelLegend(a);
    renderWheelTable(a);
    if (play.on) updatePlayheadDom(a);
  }

  /* ---------- silent cycle playhead ---------- */

  function ensurePlayheadGroup() {
    var svg = $('wheelSvg');
    var g = document.getElementById('playheadG');
    if (g) return g;
    g = svgEl('g', { id: 'playheadG', className: 'wheel-playhead' });
    g.appendChild(svgEl('g', { id: 'playHits' }));
    g.appendChild(svgEl('line', { id: 'playLine', x1: 210, y1: 210, x2: 210, y2: 28 }));
    g.appendChild(svgEl('circle', { id: 'playDot', cx: 210, cy: 28, r: 5.5 }));
    svg.appendChild(g);
    return g;
  }

  function updatePlayheadDom(a) {
    ensurePlayheadGroup();
    play.step = play.step % a.cycleSteps;
    var theta = (play.step / a.cycleSteps) * Math.PI * 2 - Math.PI / 2;
    var x2 = 210 + Math.cos(theta) * 182;
    var y2 = 210 + Math.sin(theta) * 182;
    var line = document.getElementById('playLine');
    line.setAttribute('x2', x2.toFixed(2));
    line.setAttribute('y2', y2.toFixed(2));
    var dot = document.getElementById('playDot');
    dot.setAttribute('cx', x2.toFixed(2));
    dot.setAttribute('cy', y2.toFixed(2));
    var ringCount = Math.min(a.tracks.length, MAX_HUE_SLOTS);
    var ringStep = ringCount > 1 ? (182 - 46) / (ringCount - 1) : 0;
    var hits = document.getElementById('playHits');
    clear(hits);
    var voices = 0;
    var names = [];
    a.tracks.forEach(function (t, i) {
      if (t.expanded[play.step] !== 1 || i >= MAX_HUE_SLOTS) return;
      voices++; names.push(t.name);
      var radius = ringCount > 1 ? 46 + i * ringStep : 114;
      hits.appendChild(svgEl('circle', {
        cx: (210 + Math.cos(theta) * radius).toFixed(2),
        cy: (210 + Math.sin(theta) * radius).toFixed(2),
        r: 7.5, className: 'wheel-pulse', stroke: seriesColor(i)
      }));
    });
    var coincident = a.coincidenceSteps && a.coincidenceSteps.indexOf(play.step) !== -1;
    if (coincident) {
      hits.appendChild(svgEl('circle', { cx: x2.toFixed(2), cy: y2.toFixed(2), r: 10, className: 'wheel-coincidence' }));
    }
    $('playStatus').textContent = 'Step ' + (play.step + 1) + ' of ' + a.cycleSteps + ' - ' +
      voices + ' voice' + (voices === 1 ? '' : 's') + ' sounding' +
      (names.length ? ' (' + names.join(', ') + ')' : '') +
      (coincident ? ' - coincidence step' : '');
  }

  function playTick(now) {
    if (!play.on) return;
    var a = state.analysis;
    if (!a) { stopPlay(); return; }
    var dt = Math.max(0, (now - play.last) / 1000);
    play.last = now;
    play.carry += dt / a.secondsPerStep;
    var adv = Math.floor(play.carry);
    if (adv > 0) {
      play.carry -= adv;
      play.step = (play.step + adv) % a.cycleSteps;
      updatePlayheadDom(a);
    }
    play.raf = requestAnimationFrame(playTick);
  }

  function startPlay() {
    if (!state.analysis) return;
    if (play.raf) cancelAnimationFrame(play.raf);
    play.on = true;
    play.step = 0;
    play.carry = 0;
    play.last = performance.now();
    $('cyclePlayBtn').textContent = 'Stop cycle';
    $('cyclePlayBtn').setAttribute('aria-pressed', 'true');
    updatePlayheadDom(state.analysis);
    play.raf = requestAnimationFrame(playTick);
  }

  function stopPlay() {
    play.on = false;
    if (play.raf) { cancelAnimationFrame(play.raf); play.raf = 0; }
    var g = document.getElementById('playheadG');
    if (g) g.parentNode.removeChild(g);
    $('playStatus').textContent = '';
    $('cyclePlayBtn').textContent = 'Run cycle';
    $('cyclePlayBtn').setAttribute('aria-pressed', 'false');
  }

  function renderWheelLegend(a) {
    var host = $('wheelLegend');
    clear(host);
    a.tracks.slice(0, MAX_HUE_SLOTS).forEach(function (track, i) {
      var item = el('span', { className: 'legend-item' });
      item.appendChild(el('span', { className: 'legend-key', style: 'background:' + seriesColor(i), 'aria-hidden': 'true' }));
      item.appendChild(el('span', {}, 'T' + (i + 1) + ' ' + track.name));
      host.appendChild(item);
    });
  }

  function renderWheelTable(a) {
    var table = $('wheelTable');
    clear(table);
    table.appendChild(el('caption', { className: 'sr-only' }, 'Onset states by track and phase step'));
    var thead = el('thead');
    var hr = el('tr');
    hr.appendChild(el('th', { scope: 'col' }, 'Step'));
    a.tracks.forEach(function (track, i) {
      hr.appendChild(el('th', { scope: 'col' }, 'T' + (i + 1) + ' ' + track.name));
    });
    hr.appendChild(el('th', { scope: 'col', className: 'num' }, 'Hits'));
    thead.appendChild(hr);
    table.appendChild(thead);

    var tbody = el('tbody');
    var show = Math.min(a.cycleSteps, 96);
    for (var s = 0; s < show; s++) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, String(s + 1)));
      var hits = 0;
      a.tracks.forEach(function (track) {
        var on = track.expanded[s] === 1;
        if (on) hits++;
        tr.appendChild(el('td', {}, on ? '1' : '0'));
      });
      tr.appendChild(el('td', { className: 'num' }, String(hits)));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    if (show < a.cycleSteps) {
      var foot = el('tfoot');
      var fr = el('tr');
      var cell = el('td', { colspan: String(a.tracks.length + 2) },
        'Showing first ' + show + ' of ' + a.cycleSteps + ' steps. Matrices use the full cycle.');
      fr.appendChild(cell);
      foot.appendChild(fr);
      table.appendChild(foot);
    }
  }

  /* ---------- matrix tables ---------- */

  function renderMatrixTables(a) {
    var n = a.tracks.length;
    var maxCo = 0;
    a.coincidenceMatrix.forEach(function (row) {
      row.forEach(function (v) { if (v > maxCo) maxCo = v; });
    });

    var coTable = $('coincidenceTable');
    clear(coTable);
    coTable.appendChild(el('caption', { className: 'sr-only' }, 'Pairwise onset coincidence counts and rates'));
    var coHead = el('thead');
    var coHeadRow = el('tr');
    coHeadRow.appendChild(el('th', { scope: 'col' }, 'Track'));
    a.tracks.forEach(function (track, i) {
      coHeadRow.appendChild(el('th', { scope: 'col' }, 'T' + (i + 1)));
    });
    coHead.appendChild(coHeadRow);
    coTable.appendChild(coHead);
    var coBody = el('tbody');
    a.tracks.forEach(function (track, i) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, 'T' + (i + 1) + ' ' + track.name));
      for (var j = 0; j < n; j++) {
        var value = a.coincidenceMatrix[i][j];
        var td = el('td');
        var swatch = el('span', {
          className: 'matrix-swatch',
          style: 'background:' + seqColor(maxCo ? value / maxCo : 0),
          'aria-hidden': 'true'
        });
        td.appendChild(swatch);
        td.appendChild(el('span', { className: 'matrix-cell' }, value + '  (' + fmt(a.coincidenceRates[i][j] * 100, 1) + '%)'));
        tr.appendChild(td);
      }
      coBody.appendChild(tr);
    });
    coTable.appendChild(coBody);

    var hamTable = $('hammingTable');
    clear(hamTable);
    hamTable.appendChild(el('caption', { className: 'sr-only' }, 'Pairwise Hamming distances and rates'));
    var hamHead = el('thead');
    var hamHeadRow = el('tr');
    hamHeadRow.appendChild(el('th', { scope: 'col' }, 'Track'));
    a.tracks.forEach(function (track, i) {
      hamHeadRow.appendChild(el('th', { scope: 'col' }, 'T' + (i + 1)));
    });
    hamHead.appendChild(hamHeadRow);
    hamTable.appendChild(hamHead);
    var hamBody = el('tbody');
    a.tracks.forEach(function (track, i) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, 'T' + (i + 1) + ' ' + track.name));
      for (var j = 0; j < n; j++) {
        tr.appendChild(el('td', {},
          a.hammingDistances[i][j] + '  (' + fmt(a.hammingRates[i][j] * 100, 1) + '%)'));
      }
      hamBody.appendChild(tr);
    });
    hamTable.appendChild(hamBody);

    var scale = $('scaleSwatches');
    clear(scale);
    SEQ_STEPS.forEach(function (v) {
      scale.appendChild(el('span', { style: 'background:' + cssVar(v), 'aria-hidden': 'true' }));
    });
  }

  /* ---------- syncopation chart ---------- */

  function renderSync(a) {
    var svg = $('syncSvg');
    clear(svg);
    svg.appendChild(svgEl('title', { id: 'syncTitle' }, 'Illustrative syncopation score per voice'));
    var width = 720;
    var left = 190;
    var right = 640;
    var top = 18;
    var rowHeight = 30;
    var max = Math.max.apply(null, a.syncopation.perTrack.map(function (x) { return x.score; }).concat([1]));

    // Clean ticks on one axis, no second scale.
    for (var tick = 0; tick <= 4; tick++) {
      var x = left + (right - left) * tick / 4;
      svg.appendChild(svgEl('line', { x1: x, y1: top - 4, x2: x, y2: top + a.tracks.length * rowHeight, className: 'sync-axis' }));
      svg.appendChild(svgEl('text', { x: x, y: top + a.tracks.length * rowHeight + 16, className: 'sync-tick', 'text-anchor': 'middle' },
        String(Math.round(max * tick / 4))));
    }

    a.syncopation.perTrack.forEach(function (item, i) {
      var y = top + i * rowHeight + 6;
      var barWidth = (right - left) * item.score / max;
      svg.appendChild(svgEl('text', { x: left - 12, y: y + 13, className: 'sync-label', 'text-anchor': 'end' },
        'T' + (i + 1) + ' ' + item.name));
      var bar = svgEl('rect', {
        x: left, y: y, width: barWidth, height: 18,
        className: 'sync-bar', fill: seriesColor(i),
        rx: 1, ry: 1, tabindex: 0, role: 'img'
      });
      bar.setAttribute('aria-label', item.name + ' syncopation score ' + item.score);
      var detail = {
        title: 'Score ' + item.score,
        rows: [
          { color: seriesColor(i), text: item.name },
          { text: 'Normalized ' + fmt(item.normalized, 2) + ' per onset' },
          { text: item.evaluatedOnsets + ' onsets across ' + item.evaluatedSteps + ' meter-aligned steps' }
        ]
      };
      bar.addEventListener('pointermove', function () { showTooltip(bar, detail); });
      bar.addEventListener('pointerleave', hideTooltip);
      bar.addEventListener('focus', function () { showTooltip(bar, detail); });
      bar.addEventListener('blur', hideTooltip);
      svg.appendChild(bar);
      svg.appendChild(svgEl('text', { x: left + Math.max(2, barWidth) + 8, y: y + 13, className: 'sync-value' }, String(item.score)));
    });
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + (top + a.tracks.length * rowHeight + 26));

    var table = $('syncTable');
    clear(table);
    table.appendChild(el('caption', { className: 'sr-only' }, 'Syncopation scores per track'));
    var head = el('thead');
    var hr = el('tr');
    ['Track', 'Formula', 'Meter steps', 'Score', 'Per onset'].forEach(function (label, i) {
      hr.appendChild(el('th', { scope: 'col', className: i > 1 ? 'num' : '' }, label));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    a.syncopation.perTrack.forEach(function (item, i) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, 'T' + (i + 1) + ' ' + item.name));
      tr.appendChild(el('td', {}, a.tracks[i].formula));
      tr.appendChild(el('td', { className: 'num' }, String(item.evaluatedSteps)));
      tr.appendChild(el('td', { className: 'num' }, String(item.score)));
      tr.appendChild(el('td', { className: 'num' }, fmt(item.normalized, 2)));
      body.appendChild(tr);
    });
    table.appendChild(body);
  }

  /* ---------- LilyPond and MIDI ---------- */

  function renderLily() {
    $('lilyPreview').textContent = state.lily;
  }

  function renderHex() {
    var bytes = state.midi;
    if (!bytes) return;
    var width = parseInt($('hexWidth').value, 10) || 16;
    var range = $('hexRange').value;
    var slice;
    if (range === 'head') slice = bytes.slice(0, 14);
    else if (range === 'track') slice = bytes.slice(14);
    else slice = bytes;
    $('hexDump').textContent = R.hexDump(slice, width);

    var chunks = R.describeMidiChunks(bytes);
    var table = $('chunkTable');
    clear(table);
    table.appendChild(el('caption', { className: 'sr-only' }, 'MIDI chunk layout'));
    var head = el('thead');
    var hr = el('tr');
    ['Chunk', 'Offset', 'Length', 'Bytes', 'Notes'].forEach(function (label, i) {
      hr.appendChild(el('th', { scope: 'col', className: i > 0 && i < 4 ? 'num' : '' }, label));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    chunks.forEach(function (chunk) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, chunk.type));
      tr.appendChild(el('td', { className: 'num' }, String(chunk.offset)));
      tr.appendChild(el('td', { className: 'num' }, String(chunk.length)));
      tr.appendChild(el('td', { className: 'num' }, String(chunk.length + 8)));
      tr.appendChild(el('td', {}, chunk.type === 'MThd' ? 'Format 0, 1 track, division ' + state.ppq : 'Events, VLQ deltas, FF 2F 00'));
      body.appendChild(tr);
    });
    var total = el('tr');
    total.appendChild(el('th', { scope: 'row' }, 'Total file'));
    total.appendChild(el('td', { className: 'num' }, '0'));
    total.appendChild(el('td', { className: 'num' }, ''));
    total.appendChild(el('td', { className: 'num' }, String(bytes.length)));
    total.appendChild(el('td', {}, 'bytes, ' + state.bpm + ' BPM'));
    body.appendChild(total);
    table.appendChild(body);

    $('midiMeta').textContent = 'Binary .mid, ' + bytes.length + ' bytes. MThd and MTrk chunks, VLQ deltas, FF 51 03 tempo at ' +
      state.bpm + ' BPM, ' + state.ppq + ' ticks per quarter note, division is positive.';
  }

  /* ---------- master recompute ---------- */

  function recompute(options) {
    var opts = options || {};
    try {
      readControls();
      var engineTracks = toEngineTracks();
      state.analysis = R.analyzePolyrhythm(engineTracks, state.bpm);
      state.midi = R.encodeMidiFile(engineTracks, state.bpm, state.ppq, { gate: state.gate });
      state.lily = R.exportLilyPond(engineTracks, state.bpm, state.title);
      R.exportSession(currentSession());
    } catch (error) {
      state.analysis = null;
      state.midi = null;
      state.lily = '';
      ['downloadMidiBtn', 'downloadLyBtn', 'copyLyBtn', 'exportSessionBtn', 'downloadPatternsBtn'].forEach(function (id) { $(id).disabled = true; });
      ['wheelSvg', 'syncSvg', 'coincidenceTable', 'hammingTable', 'syncTable', 'wheelTable', 'chunkTable', 'diagnosticsTable'].forEach(function (id) { clear($(id)); });
      $('wheelSvg').appendChild(svgEl('title', { id: 'wheelTitle' }, 'Phase wheel unavailable'));
      $('wheelSvg').appendChild(svgEl('desc', { id: 'wheelDesc' }, 'Correct the session input to restore the diagram.'));
      $('syncSvg').appendChild(svgEl('title', { id: 'syncTitle' }, 'Syncopation chart unavailable'));
      ['statCycle', 'statSeconds', 'statCoincidence', 'statSync'].forEach(function (id) { $(id).textContent = '-'; });
      $('lilyPreview').textContent = '';
      $('hexDump').textContent = '';
      flashNote('Invalid input: ' + error.message);
      if (!opts.skipEditor) renderEditor();
      renderLab();
      return false;
    }
    ['downloadMidiBtn', 'downloadLyBtn', 'copyLyBtn', 'exportSessionBtn', 'downloadPatternsBtn'].forEach(function (id) { $(id).disabled = false; });
    flashNote('Ready. Shared cycle: ' + state.analysis.cycleSteps + ' of ' + R.MAX_CYCLE_STEPS + ' allowed steps.');
    if (!opts.skipEditor) renderEditor();
    renderStats(state.analysis);
    renderWheel(state.analysis);
    renderMatrixTables(state.analysis);
    renderSync(state.analysis);
    renderLily();
    renderHex();
    renderDiagnostics(state.analysis);
    renderLab();
    return true;
  }

  function renderDiagnostics(a) {
    var table = $('diagnosticsTable');
    clear(table);
    var head = el('tr');
    ['Voice', 'Onsets / steps', 'Cyclic gaps', 'Shortest repeat', 'Gap spread', 'Evenness'].forEach(function (label) { head.appendChild(el('th', { scope: 'col' }, label)); });
    var thead = el('thead'); thead.appendChild(head); table.appendChild(thead);
    var body = el('tbody');
    a.tracks.forEach(function (track) {
      var d = R.inspectPattern(track.pattern);
      var row = el('tr');
      [track.name, d.onsets + ' / ' + d.steps, d.gaps.length ? d.gaps.join(' + ') : 'No onsets', d.fundamentalPeriod + ' steps', d.gapSpread, fmt(d.evenness, 3)].forEach(function (value) { row.appendChild(el('td', {}, value)); });
      body.appendChild(row);
    });
    table.appendChild(body);
  }

  function currentSession() {
    return { schema: 'beatgrid/session', version: 1, title: state.title, bpm: state.bpm, ppq: state.ppq, gate: state.gate, tracks: toEngineTracks() };
  }

  /* ---------- polyrhythm necklace and phase-rotation lab ---------- */

  var LAB = window.BeatGridLab || null;
  var lab = {
    ready: false,
    ensembleId: 'default-study',
    bpm: 120,
    voiceIndex: 0,
    selectedRotation: 0,
    rotationMap: {},
    analysisKey: '',
    analysis: null,
    sweepKey: '',
    sweep: null,
    brief: null
  };

  function labEnsembles() {
    var list = LAB.ENSEMBLES.slice();
    list.push({ id: LAB.LIVE_ID, name: 'Live workspace', summary: 'Tracks currently loaded in the studio editor.', tracks: null });
    return list;
  }

  function labLiveTracks() {
    return lab.ensembleId === LAB.LIVE_ID ? toEngineTracks() : null;
  }

  /*
   * Rotation offsets are applied per voice on top of the ensemble or the
   * live workspace. Euclidean voices advance their rotation field; manual
   * vectors rotate in place.
   */
  function labActiveTracks() {
    return LAB.tracksForState({ e: lab.ensembleId, rotations: lab.rotationMap }, labLiveTracks());
  }

  function labRotationOf(index) {
    var r = lab.rotationMap[index];
    return r === undefined ? 0 : r;
  }

  function setLabStatus(message) {
    var node = $('labAuditStatus');
    if (node) node.textContent = message;
  }

  function labCompute() {
    var tracks = labActiveTracks();
    var akey = R.canonicalJson({ tracks: tracks, bpm: lab.bpm });
    if (akey !== lab.analysisKey) {
      lab.analysis = LAB.analyzeEnsemble(tracks, lab.bpm);
      lab.analysisKey = akey;
      lab.sweepKey = '';
    }
    var skey = akey + '|voice' + lab.voiceIndex;
    if (skey !== lab.sweepKey) {
      lab.sweep = LAB.rotationSweep(tracks, lab.voiceIndex, lab.bpm);
      lab.sweepKey = skey;
    }
    lab.brief = LAB.briefFor({
      e: lab.ensembleId,
      bpm: lab.bpm,
      voice: lab.voiceIndex,
      rot: labRotationOf(lab.voiceIndex),
      rotations: lab.rotationMap
    }, labLiveTracks());
  }

  function renderLabCompare() {
    var table = $('labCompareTable');
    clear(table);
    table.appendChild(el('caption', { className: 'sr-only' }, 'Ensemble comparison across presets and the live workspace'));
    var head = el('thead');
    var hr = el('tr');
    ['Ensemble', 'Voices', 'Horizon', 'Coincidences', 'Evenness', 'Mean Hamming', 'Sync per onset', 'MIDI bytes'].forEach(function (label, i) {
      hr.appendChild(el('th', { scope: 'col', className: i > 1 ? 'num' : '' }, label));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    labEnsembles().forEach(function (ens) {
      var tracks = ens.id === LAB.LIVE_ID ? toEngineTracks() : ens.tracks;
      var a;
      try {
        a = LAB.analyzeEnsemble(tracks, lab.bpm);
      } catch (error) {
        a = null;
      }
      var tr = el('tr', { className: 'lab-compare-row' + (ens.id === lab.ensembleId ? ' is-active' : ''), tabindex: '0', 'data-ensemble': ens.id, 'aria-current': ens.id === lab.ensembleId ? 'true' : null });
      tr.appendChild(el('th', { scope: 'row' }, ens.name));
      if (a) {
        tr.appendChild(el('td', { className: 'num' }, String(a.voices.length)));
        tr.appendChild(el('td', { className: 'num' }, String(a.horizon)));
        tr.appendChild(el('td', { className: 'num' }, a.coincidenceCount + ' (' + fmt(a.coincidenceDensity * 100, 1) + '%)'));
        tr.appendChild(el('td', { className: 'num' }, fmt(a.meanEvenness, 3)));
        tr.appendChild(el('td', { className: 'num' }, fmt(a.meanHamming, 1)));
        tr.appendChild(el('td', { className: 'num' }, fmt(a.meanSyncPerOnset, 3)));
        tr.appendChild(el('td', { className: 'num' }, String(a.midiBytes)));
      } else {
        tr.appendChild(el('td', { colspan: '7' }, 'Unavailable for the current workspace'));
      }
      function choose() {
        if (lab.ensembleId === ens.id) return;
        lab.ensembleId = ens.id;
        lab.voiceIndex = 0;
        lab.selectedRotation = 0;
        lab.rotationMap = {};
        $('labEnsembleSel').value = ens.id;
        renderLab();
        announce('Lab ensemble ' + ens.name + ' active');
      }
      tr.addEventListener('click', choose);
      tr.addEventListener('keydown', function (event) {
        if (event.code === 'Enter' || event.code === 'Space') {
          event.preventDefault();
          choose();
        }
      });
      body.appendChild(tr);
    });
    table.appendChild(body);
  }

  function renderLabVoices() {
    var table = $('labVoiceTable');
    clear(table);
    table.appendChild(el('caption', { className: 'sr-only' }, 'Canonical necklaces, evenness, and per onset syncopation for the active ensemble'));
    var head = el('thead');
    var hr = el('tr');
    ['Voice', 'Formula', 'Vector', 'Canonical', 'Gaps', 'Evenness', 'Sync onset', 'Applied rot'].forEach(function (label, i) {
      hr.appendChild(el('th', { scope: 'col', className: i === 5 || i === 6 ? 'num' : '' }, label));
    });
    head.appendChild(hr);
    table.appendChild(head);
    var body = el('tbody');
    lab.analysis.voices.forEach(function (v, i) {
      var tr = el('tr');
      tr.appendChild(el('th', { scope: 'row' }, 'T' + (i + 1) + ' ' + v.name));
      tr.appendChild(el('td', {}, v.formula));
      tr.appendChild(el('td', { className: 'num' }, v.vector));
      tr.appendChild(el('td', { className: 'num' }, v.canonicalVector));
      tr.appendChild(el('td', {}, v.gaps.length ? v.gaps.join('+') : 'none'));
      tr.appendChild(el('td', { className: 'num' }, fmt(v.evenness, 3)));
      tr.appendChild(el('td', { className: 'num' }, fmt(v.syncPerOnset, 3)));
      tr.appendChild(el('td', { className: 'num' }, String(labRotationOf(i))));
      body.appendChild(tr);
    });
    table.appendChild(body);
  }

  function renderLabVoiceSelect() {
    var sel = $('labVoiceSel');
    clear(sel);
    lab.analysis.voices.forEach(function (v, i) {
      sel.appendChild(el('option', { value: String(i), selected: i === lab.voiceIndex ? '' : null }, 'T' + (i + 1) + ' ' + v.name));
    });
    sel.value = String(lab.voiceIndex);
  }

  /* Up to four concentric necklaces, one per voice in its own period. */
  function renderNecklace() {
    var svg = $('labNecklaceSvg');
    clear(svg);
    svg.appendChild(svgEl('title', { id: 'labNecklaceTitle' }, 'Concentric Euclidean polygon necklace'));
    svg.appendChild(svgEl('desc', { id: 'labNecklaceDesc' }, 'Rings hold each voice period as a polygon of onsets; accent rays mark shared onsets across voices.'));
    var a = lab.analysis;
    var size = 420;
    var cx = size / 2;
    var cy = size / 2;
    var voices = a.voices.slice(0, 4);
    var ringCount = voices.length;
    var maxRadius = 182;
    var minRadius = 52;
    var ringStep = ringCount > 1 ? (maxRadius - minRadius) / (ringCount - 1) : 0;

    for (var r = 0; r < ringCount; r++) {
      var radius = ringCount > 1 ? minRadius + r * ringStep : (minRadius + maxRadius) / 2;
      svg.appendChild(svgEl('circle', { cx: cx, cy: cy, r: radius, className: 'neck-guide' + (r === ringCount - 1 ? ' is-baseline' : '') }));
    }

    // Coincident onset rays across the LCM horizon, stride sampled past 160.
    var rayStride = Math.max(1, Math.ceil(a.coincidenceSteps.length / 160));
    var inner = ringCount > 1 ? minRadius - 18 : (minRadius + maxRadius) / 2 - 40;
    var outer = ringCount > 1 ? maxRadius + 14 : (minRadius + maxRadius) / 2 + 40;
    for (var ci = 0; ci < a.coincidenceSteps.length; ci++) {
      if (ci % rayStride !== 0) continue;
      var s = a.coincidenceSteps[ci];
      var ang = (s / a.horizon) * Math.PI * 2 - Math.PI / 2;
      svg.appendChild(svgEl('line', {
        x1: cx + Math.cos(ang) * inner, y1: cy + Math.sin(ang) * inner,
        x2: cx + Math.cos(ang) * outer, y2: cy + Math.sin(ang) * outer,
        className: 'neck-ray'
      }));
    }

    voices.forEach(function (v, i) {
      var radius = ringCount > 1 ? minRadius + i * ringStep : (minRadius + maxRadius) / 2;
      var color = seriesColor(i);
      var n = v.steps;
      var onsetPoints = [];
      for (var step = 0; step < n; step++) {
        var theta = (step / n) * Math.PI * 2 - Math.PI / 2;
        var px = cx + Math.cos(theta) * radius;
        var py = cy + Math.sin(theta) * radius;
        var isOn = v.vector.charAt(step) === '1';
        if (isOn) onsetPoints.push([px, py]);
        svg.appendChild(svgEl('circle', {
          cx: px.toFixed(2), cy: py.toFixed(2), r: isOn ? 4 : 1.8,
          fill: isOn ? color : 'var(--surface-1)',
          className: 'neck-dot' + (isOn ? '' : ' is-rest')
        }));
      }
      if (onsetPoints.length >= 2) {
        var d = onsetPoints.map(function (p, k) {
          return (k ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2);
        }).join(' ') + (onsetPoints.length > 2 ? ' Z' : '');
        svg.appendChild(svgEl('path', { d: d, className: 'neck-poly', stroke: color }));
      }
      svg.appendChild(svgEl('text', {
        x: cx, y: cy - radius - 4, className: 'neck-label', 'text-anchor': 'middle'
      }, 'T' + (i + 1)));
    });

    svg.appendChild(svgEl('text', { x: cx, y: cy - 4, className: 'neck-center', 'text-anchor': 'middle' }, 'LCM ' + a.horizon));
    svg.appendChild(svgEl('text', { x: cx, y: cy + 10, className: 'neck-center', 'text-anchor': 'middle' }, 'steps'));

    $('labNecklaceCaption').textContent = voices.length + ' of ' + a.voices.length + ' voices as necklaces over their own periods. ' +
      a.coincidenceSteps.length + ' coincident onset steps' + (rayStride > 1 ? ', rays sample every ' + rayStride : '') +
      '. Booth canonical forms listed in the table.';
  }

  /* Rotation sweep: one focusable bar per integer rotation. */
  function renderSweep() {
    var svg = $('labSweepSvg');
    clear(svg);
    var sweep = lab.sweep;
    svg.appendChild(svgEl('title', { id: 'labSweepTitle' }, 'Rotation versus coincidence sweep for ' + sweep.voiceName));
    svg.appendChild(svgEl('desc', { id: 'labSweepDesc' }, sweep.steps + ' rotations, ' + sweep.horizon + ' step horizon. In-phase and hocket rotations are marked.'));
    var width = 560;
    var height = 250;
    var left = 40;
    var right = width - 14;
    var top = 16;
    var bottom = height - 30;
    var n = sweep.points.length;
    var maxCount = Math.max(1, sweep.maxCoincidences);
    var barGap = 2;
    var barWidth = Math.max(2, (right - left) / n - barGap);
    var applied = labRotationOf(lab.voiceIndex);

    for (var tick = 0; tick <= 4; tick++) {
      var y = bottom - (bottom - top) * tick / 4;
      svg.appendChild(svgEl('line', { x1: left, y1: y, x2: right, y2: y, className: 'sweep-axis' }));
      svg.appendChild(svgEl('text', { x: left - 6, y: y + 3, className: 'sweep-tick', 'text-anchor': 'end' }, String(Math.round(maxCount * tick / 4))));
    }

    sweep.points.forEach(function (p, i) {
      var barH = (bottom - top) * p.coincidences / maxCount;
      var x = left + i * (barWidth + barGap);
      var y = bottom - barH;
      var cls = 'sweep-bar';
      if (p.coincidences === sweep.maxCoincidences) cls += ' is-inphase';
      else if (p.coincidences === sweep.minCoincidences) cls += ' is-hocket';
      else cls += ' is-mid';
      if (i === applied) cls += ' is-applied';
      if (i === lab.selectedRotation) cls += ' is-selected';
      var bar = svgEl('rect', {
        x: x.toFixed(2), y: y.toFixed(2), width: barWidth.toFixed(2), height: Math.max(1, barH).toFixed(2),
        className: cls, tabindex: '0', role: 'button', 'aria-pressed': i === lab.selectedRotation ? 'true' : 'false'
      });
      bar.setAttribute('aria-label', 'Rotation ' + i + ' of ' + n + ': ' + p.coincidences + ' coincidences, syncopation ' + p.syncopation +
        (i === applied ? ', currently applied' : ''));
      var detail = {
        title: 'Rotation ' + i,
        rows: [
          { text: p.coincidences + ' coincidences (' + fmt(p.density * 100, 1) + '% of horizon)' },
          { text: 'Syncopation ' + p.syncopation + ', ' + fmt(p.syncPerOnset, 2) + ' per onset' },
          { text: 'Mean Hamming ' + fmt(p.meanHamming, 1) + ' vs other voices' }
        ]
      };
      bar.addEventListener('pointermove', function () { showTooltip(bar, detail); });
      bar.addEventListener('pointerleave', hideTooltip);
      bar.addEventListener('focus', function () { showTooltip(bar, detail); });
      bar.addEventListener('blur', hideTooltip);
      function pick() {
        lab.selectedRotation = i;
        renderSweep();
        $('labRotReadout').textContent = 'Rotation ' + i + ' selected: ' + p.coincidences + ' coincidences, syncopation ' + p.syncopation + '.';
      }
      bar.addEventListener('click', pick);
      bar.addEventListener('keydown', function (event) {
        if (event.code === 'Enter' || event.code === 'Space') {
          event.preventDefault();
          pick();
        }
      });
      svg.appendChild(bar);
      if (n <= 16 || i % Math.ceil(n / 16) === 0) {
        svg.appendChild(svgEl('text', { x: x + barWidth / 2, y: bottom + 12, className: 'sweep-rot-label', 'text-anchor': 'middle' }, String(i)));
      }
    });

    svg.appendChild(svgEl('text', { x: left, y: height - 2, className: 'sweep-tick' }, 'rotation r of ' + sweep.voiceName));
    svg.appendChild(svgEl('text', { x: right, y: height - 2, className: 'sweep-tick', 'text-anchor': 'end' }, 'coincidences on ' + sweep.horizon + ' step horizon'));

    $('labSweepCaption').textContent = 'In-phase rotations r = ' + sweep.inPhase.join(', ') + ' reach ' + sweep.maxCoincidences +
      ' coincidences; hocket rotations r = ' + sweep.hocket.join(', ') + ' drop to ' + sweep.minCoincidences +
      '. Applied rotation: ' + applied + '.';
  }

  function renderDigest() {
    $('labDigest').textContent = 'SHA-256 brief fingerprint ' + lab.brief.digest.slice(0, 16) + '...' + lab.brief.digest.slice(-8) +
      ' over ' + lab.brief.json.length + ' canonical bytes';
    $('labDigest').setAttribute('data-digest', lab.brief.digest);
    $('labDigest').setAttribute('title', lab.brief.digest);
  }

  function setLabActionsEnabled(enabled) {
    ['labJsonBtn', 'labCsvBtn', 'labMdBtn', 'labLinkBtn', 'labVerifyBtn', 'labTamperBtn', 'labApplyRotBtn'].forEach(function (id) {
      $(id).disabled = !enabled;
    });
    $('labLoadBtn').disabled = !enabled || lab.ensembleId === LAB.LIVE_ID;
  }

  function clearLabDetails() {
    clear($('labVoiceTable'));
    clear($('labVoiceSel'));
    clear($('labNecklaceSvg'));
    clear($('labSweepSvg'));
    $('labNecklaceSvg').appendChild(svgEl('title', { id: 'labNecklaceTitle' }, 'Necklace unavailable'));
    $('labSweepSvg').appendChild(svgEl('title', { id: 'labSweepTitle' }, 'Rotation sweep unavailable'));
    $('labNecklaceCaption').textContent = '';
    $('labSweepCaption').textContent = '';
    $('labRotReadout').textContent = '';
    $('labDigest').textContent = '';
    $('labDigest').removeAttribute('data-digest');
    $('labDigest').removeAttribute('title');
  }

  function invalidateLab(message) {
    lab.analysis = null;
    lab.sweep = null;
    lab.brief = null;
    lab.analysisKey = '';
    lab.sweepKey = '';
    renderLabCompare();
    clearLabDetails();
    setLabActionsEnabled(false);
    setLabStatus(message);
  }

  function renderLab() {
    if (!lab.ready) return;
    try {
      labCompute();
      renderLabCompare();
      renderLabVoices();
      renderLabVoiceSelect();
      renderNecklace();
      renderSweep();
      renderDigest();
      setLabActionsEnabled(true);
    } catch (error) {
      invalidateLab('Lab paused: ' + error.message);
    }
  }

  /* Restores a #bg= bookmark into the lab. Fail closed: returns false. */
  function applyLabHash(hash) {
    var decoded = LAB.decodeShareHash(hash);
    if (!decoded) return false;
    lab.ensembleId = decoded.e;
    lab.bpm = decoded.bpm;
    lab.rotationMap = {};
    var count = decoded.e === LAB.LIVE_ID ? state.tracks.length : LAB.ensembleById(decoded.e).tracks.length;
    lab.voiceIndex = Math.min(decoded.voice, count - 1);
    var steps;
    if (decoded.e === LAB.LIVE_ID) {
      var t = state.tracks[lab.voiceIndex];
      steps = t ? patternFor(t).length : 1;
    } else {
      steps = LAB.ensembleById(decoded.e).tracks[lab.voiceIndex].steps;
    }
    lab.rotationMap[lab.voiceIndex] = ((decoded.rot % steps) + steps) % steps;
    lab.selectedRotation = lab.rotationMap[lab.voiceIndex];
    $('labEnsembleSel').value = decoded.e;
    $('labBpm').value = String(lab.bpm);
    renderLab();
    return true;
  }

  function initLab() {
    var panel = $('labPanel');
    if (!panel) return;
    if (!LAB || !R) {
      panel.hidden = true;
      return;
    }
    lab.ready = true;
    lab.bpm = state.bpm;
    $('labBpm').value = String(lab.bpm);

    var sel = $('labEnsembleSel');
    labEnsembles().forEach(function (ens) {
      sel.appendChild(el('option', { value: ens.id, title: ens.summary, selected: ens.id === lab.ensembleId ? '' : null }, ens.name));
    });
    sel.addEventListener('change', function () {
      lab.ensembleId = sel.value;
      lab.voiceIndex = 0;
      lab.selectedRotation = 0;
      lab.rotationMap = {};
      renderLab();
      announce('Lab ensemble switched');
    });

    $('labBpm').addEventListener('input', function () {
      var v = Number($('labBpm').value);
      if (Number.isSafeInteger(v) && v >= 20 && v <= 300) {
        lab.bpm = v;
        renderLab();
      }
    });
    $('labBpm').addEventListener('change', function () {
      var v = Number($('labBpm').value);
      if (!Number.isSafeInteger(v) || v < 20 || v > 300) {
        $('labBpm').value = String(lab.bpm);
        setLabStatus('Lab tempo must be an integer from 20 to 300 BPM');
        return;
      }
      lab.bpm = v;
      renderLab();
    });

    $('labVoiceSel').addEventListener('change', function () {
      lab.voiceIndex = Number($('labVoiceSel').value);
      lab.selectedRotation = labRotationOf(lab.voiceIndex);
      renderLab();
      announce('Sweep voice changed');
    });

    $('labApplyRotBtn').addEventListener('click', function () {
      lab.rotationMap[lab.voiceIndex] = lab.selectedRotation;
      renderLab();
      $('labRotReadout').textContent = 'Rotation ' + lab.selectedRotation + ' applied to ' + lab.sweep.voiceName + '.';
      announce('Applied rotation ' + lab.selectedRotation + ' to ' + lab.sweep.voiceName);
    });

    $('labLoadBtn').addEventListener('click', function () {
      if (lab.ensembleId === LAB.LIVE_ID) return;
      try {
        var tracks = labActiveTracks();
        var prospective = { schema: 'beatgrid/session', version: 1, title: state.title, bpm: state.bpm, ppq: state.ppq, gate: state.gate, tracks: tracks };
        var validated = R.validateSession(prospective);
        state.tracks = [];
        gridFocus = { track: 0, step: 0 };
        validated.tracks.forEach(addTrack);
        recompute();
        var name = (LAB.ensembleById(lab.ensembleId) || { name: 'ensemble' }).name;
        flashNote('Loaded ' + validated.tracks.length + ' voices from ' + name + '. Studio tempo kept at ' + state.bpm + ' BPM.');
        announce('Ensemble ' + name + ' loaded into the studio');
      } catch (error) {
        setLabStatus('Load rejected: ' + error.message);
      }
    });

    function labStateForShare() {
      return { e: lab.ensembleId, bpm: lab.bpm, voice: lab.voiceIndex, rot: labRotationOf(lab.voiceIndex) };
    }

    $('labJsonBtn').addEventListener('click', function () {
      if (!lab.brief) return;
      downloadBlob(new Blob([lab.brief.json], { type: 'application/json' }), safeFilename(state.title + ' brief', 'json'));
      setLabStatus('JSON brief exported with digest ' + lab.brief.digest.slice(0, 16) + '...');
    });
    $('labCsvBtn').addEventListener('click', function () {
      if (!lab.brief) return;
      downloadBlob(new Blob([lab.brief.csv], { type: 'text/csv;charset=utf-8' }), safeFilename(state.title + ' brief', 'csv'));
      setLabStatus('CSV brief exported; provenance header carries the same digest.');
    });
    $('labMdBtn').addEventListener('click', function () {
      if (!lab.brief) return;
      downloadBlob(new Blob([lab.brief.markdown], { type: 'text/markdown;charset=utf-8' }), safeFilename(state.title + ' brief', 'md'));
      setLabStatus('Markdown brief exported; footer carries the same digest.');
    });
    $('labLinkBtn').addEventListener('click', function () {
      var base = 'index.html';
      if (typeof location !== 'undefined' && location && location.href) base = String(location.href).split('#')[0];
      var link = base + LAB.encodeShareState(labStateForShare());
      $('labShareOut').value = link;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () {
          setLabStatus('Share link copied to the clipboard.');
        }, function () {
          setLabStatus('Share link is in the field; copy it manually.');
        });
      } else {
        setLabStatus('Share link is in the field; copy it manually.');
      }
    });
    $('labVerifyBtn').addEventListener('click', function () {
      if (!lab.brief) return;
      var result = LAB.verifyBrief(lab.brief.json);
      setLabStatus(result.ok ? 'Digest verified: payload matches ' + result.actual.slice(0, 24) + '...' : 'Digest mismatch: ' + result.reason);
      announce(result.ok ? 'Lab brief digest verified' : 'Lab brief digest mismatch');
    });
    $('labTamperBtn').addEventListener('click', function () {
      if (!lab.brief) return;
      var result = LAB.tamperCheck(lab.brief);
      setLabStatus(result.ok ? 'Tamper check failed: a perturbed payload verified true' : 'Tamper check flagged a mismatch as designed: ' + result.actual.slice(0, 16) + '... != ' + result.expected.slice(0, 16) + '...');
    });
    $('labSelfTestBtn').addEventListener('click', function () {
      var report = LAB.runSelfTests();
      var list = $('labTestList');
      clear(list);
      report.results.forEach(function (item) {
        var li = el('li', { className: item.ok ? 'is-ok' : 'is-bad' }, item.name + (item.ok ? ' ok' : ' FAIL: ' + item.detail));
        list.appendChild(li);
      });
      $('labTestSummary').textContent = report.passed + '/' + report.total + ' self-tests passing';
      announce('Lab self-tests: ' + report.passed + ' of ' + report.total + ' passing');
    });

    window.addEventListener('hashchange', function () {
      if (typeof location !== 'undefined' && location && applyLabHash(location.hash)) {
        announce('Lab state restored from bookmark hash');
      }
    });

    panel.hidden = false;
    if (typeof location !== 'undefined' && location && location.hash && applyLabHash(location.hash)) {
      flashNote('Lab state restored from the bookmark hash.');
    }
    renderLab();
  }

  /*
   * Import is atomic: the workspace only changes after the pasted text has
   * been fully validated by the engine. Session files replace the voice
   * list; pattern files add voices. A rejected import leaves the current
   * session, previews, and exports untouched so work resumes immediately.
   */
  function importSession() {
    var text = $('sessionJson').value;
    if (!text.trim()) {
      flashNote('Import rejected: paste a session or pattern JSON file first');
      return;
    }
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      flashNote('Import rejected: ' + error.message);
      announce('Import rejected');
      return;
    }
    try {
      if (parsed && (parsed.schema === 'beatgrid/pattern' || parsed.schema === 'beatgrid/pattern-set')) {
        var imported = R.importPattern(text);
        var voices = Array.isArray(imported) ? imported : [imported];
        if (state.tracks.length + voices.length > MAX_TRACKS) {
          flashNote('Import rejected: ' + voices.length + ' patterns would exceed the ' + MAX_TRACKS + ' voice limit');
          announce('Import rejected');
          return;
        }
        readControls();
        var prospective = currentSession();
        voices.forEach(function (v) {
          prospective.tracks.push({ name: v.name, pattern: v.pattern.slice(), note: v.note, channel: v.channel, velocity: v.velocity });
        });
        R.validateSession(prospective).tracks.slice(state.tracks.length).forEach(addTrack);
        recompute();
        $('sessionJson').value = R.exportSession(currentSession());
        flashNote('Imported ' + voices.length + ' pattern voice' + (voices.length === 1 ? '' : 's') + ' as manual tracks.');
        announce('Imported ' + voices.length + ' pattern voices');
        return;
      }
      var session = R.importSession(text);
      state.tracks = [];
      gridFocus = { track: 0, step: 0 };
      session.tracks.forEach(addTrack);
      ['bpm', 'ppq', 'gate', 'title'].forEach(function (id) { $(id).value = session[id]; });
      recompute();
      $('sessionJson').value = R.exportSession(currentSession());
      flashNote('Imported ' + session.tracks.length + ' voices.');
      announce('Session imported with ' + session.tracks.length + ' voices');
    } catch (error) {
      flashNote('Import rejected: ' + error.message);
      announce('Import rejected');
    }
  }

  /* ---------- theme and toggles ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var dark = theme === 'dark';
    $('themeBtn').setAttribute('aria-pressed', dark ? 'true' : 'false');
    $('themeLabel').textContent = dark ? 'Light' : 'Dark';
    $('themeIcon').textContent = dark ? '◑' : '◐';
    if (state.analysis) {
      renderWheel(state.analysis);
      renderMatrixTables(state.analysis);
      renderSync(state.analysis);
    }
  }

  function currentThemeIsDark() {
    var stamp = document.documentElement.getAttribute('data-theme');
    if (stamp) return stamp === 'dark';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /*
   * WCAG 2.1.4: the global single-letter bindings (P, A, E, M, L) can be
   * switched off. The choice persists in local storage and the shortcuts
   * disclosure dims the affected bindings so the list stays accurate.
   * Pad navigation keys live on the step cells and always work.
   */
  function setShortcutsEnabled(enabled) {
    shortcutsEnabled = enabled;
    $('keysToggle').checked = enabled;
    var panel = document.querySelector('.shortcuts');
    if (panel) panel.classList.toggle('is-off', !enabled);
    var status = $('shortcutState');
    if (status) {
      status.textContent = enabled ?
        'Single-key shortcuts are on.' :
        'Single-key shortcuts are off; grid navigation still works and the buttons stay clickable.';
    }
  }

  /* ---------- judge demo ---------- */

  /*
   * One click runs the rhythm engine on three real inputs and reveals each
   * result in the proof card on a fixed schedule. Nothing here is preset:
   * every figure comes from R.analyzePolyrhythm on the live session, on two
   * reference inputs, and on every phase rotation of the first voice. The
   * studio session itself is never modified; the silent playhead is only
   * borrowed for the duration of the run.
   */
  var DEMO_SECONDS = 30;
  var DEMO_STAGE_SECONDS = [0, 8, 16];
  var DEMO_REFERENCE = [
    { name: 'prime periods 7, 11 and 13', tracks: [
      { name: 'Prime seven', pulses: 3, steps: 7 },
      { name: 'Prime eleven', pulses: 5, steps: 11 },
      { name: 'Prime thirteen', pulses: 6, steps: 13 }
    ] },
    { name: 'binary periods 4, 8 and 16', tracks: [
      { name: 'Quarter grid', pulses: 2, steps: 4 },
      { name: 'Tresillo', pulses: 3, steps: 8 },
      { name: 'Five in sixteen', pulses: 5, steps: 16 },
      { name: 'Single sixteenth', pulses: 1, steps: 16 }
    ] }
  ];
  var demo = { running: false, timer: 0, elapsed: 0, shown: 0, report: null, startedPlay: false };

  function demoSession() {
    if (!state.analysis) throw new Error('the session settings are invalid');
    var a = state.analysis;
    return { voices: a.tracks.length, cycle: a.cycleSteps, seconds: a.cycleSeconds, bpm: a.bpm, hits: a.coincidenceCount, density: a.coincidenceDensity };
  }

  function demoReference() {
    return DEMO_REFERENCE.map(function (ref) {
      var a = R.analyzePolyrhythm(ref.tracks, state.bpm);
      return { name: ref.name, cycle: a.cycleSteps, hits: a.coincidenceCount };
    });
  }

  function demoPhaseSweep() {
    var tracks = toEngineTracks();
    if (!tracks.length) throw new Error('the session has no voices');
    var first = tracks[0];
    var pattern = first.manual ? first.manual.slice() : R.euclideanRhythm(first.pulses, first.steps, first.rotation);
    var phases = pattern.length;
    if (phases < 2) return { name: first.name, phases: phases, counts: [state.analysis.coincidenceCount] };
    var counts = pattern.map(function (unused, rotation) {
      var copy = tracks.slice();
      copy[0] = { name: first.name, note: first.note, channel: first.channel, velocity: first.velocity, pattern: R.rotateVector(pattern, rotation), formula: 'Rotation ' + rotation };
      return R.analyzePolyrhythm(copy, state.bpm).coincidenceCount;
    });
    return { name: first.name, phases: phases, counts: counts };
  }

  function demoCompute() {
    var started = performance.now();
    var report = {};
    try { report.session = demoSession(); } catch (error) { report.session = null; report.sessionError = error.message; }
    try { report.reference = demoReference(); } catch (error) { report.reference = null; }
    try { report.sweep = report.session ? demoPhaseSweep() : null; } catch (error) { report.sweep = null; }
    report.ms = performance.now() - started;
    return report;
  }

  function demoStageText(index, report) {
    if (index === 0) {
      var s = report.session;
      if (!s) return { error: true, label: 'This session', text: 'Not solving (' + report.sessionError + '). Correct the session settings, then run the demo again.' };
      return { label: 'This session', text: s.voices + ' voices realign after ' + s.cycle + ' steps, which is ' + fmt(s.seconds, 2) + ' s at ' + s.bpm + ' BPM, with ' + s.hits + ' shared hits (' + fmt(s.density * 100, 1) + '% of the cycle).' };
    }
    if (index === 1) {
      var refs = report.reference;
      if (!refs) return { error: true, label: 'Cycle length', text: 'The reference inputs could not be analyzed.' };
      return { label: 'Cycle length', text: 'Voices with ' + refs[0].name + ' need ' + refs[0].cycle + ' steps to realign. Voices with ' + refs[1].name + ' realign every ' + refs[1].cycle + ' steps, ' + fmt(refs[0].cycle / refs[1].cycle, 1) + ' times sooner.' };
    }
    var sweep = report.sweep;
    if (!sweep) return { error: true, label: 'Phase rotation', text: 'The phase sweep could not run on this session.' };
    if (sweep.phases < 2) return { label: 'Phase rotation', text: 'Voice 1 (' + sweep.name + ') has a single step, so there is no phase to rotate.' };
    var min = Math.min.apply(null, sweep.counts);
    var max = Math.max.apply(null, sweep.counts);
    if (min === max) return { label: 'Phase rotation', text: 'Turning voice 1 (' + sweep.name + ') through its ' + sweep.phases + ' phases keeps ' + min + ' shared hits in every phase.' };
    return { label: 'Phase rotation', text: 'Turning voice 1 (' + sweep.name + ') through its ' + sweep.phases + ' phases moves shared hits between ' + min + ' and ' + max + '; phase ' + sweep.counts.indexOf(min) + ' interleaves the most and phase ' + sweep.counts.indexOf(max) + ' locks the most.' };
  }

  function demoVerdictText(report) {
    var s = report.session;
    if (!s) return 'Verdict: the studio session is not solving, so no cycle can be reported. Fix the session settings and run again.';
    var text = 'Verdict: ' + s.voices + ' voices realign after ' + s.cycle + ' steps (' + fmt(s.seconds, 2) + ' s at ' + s.bpm + ' BPM) with ' + s.hits + ' shared hits';
    var sweep = report.sweep;
    if (sweep && sweep.phases > 1) {
      var min = Math.min.apply(null, sweep.counts);
      var max = Math.max.apply(null, sweep.counts);
      text += min === max ? '; rotating voice 1 leaves that count unchanged at ' + min : '; rotating voice 1 alone moves that count between ' + min + ' and ' + max;
    }
    return text + '. Every figure was computed by the rhythm engine in ' + fmt(report.ms, 1) + ' ms.';
  }

  function demoAppendRow(label, text, className) {
    var row = el('dl', { className: 'demo-row' + (className ? ' ' + className : '') });
    row.appendChild(el('dt', {}, label));
    row.appendChild(el('dd', {}, text));
    $('demoProof').appendChild(row);
  }

  function demoReveal(limit) {
    while (demo.shown < DEMO_STAGE_SECONDS.length && limit >= DEMO_STAGE_SECONDS[demo.shown]) {
      var stage = demoStageText(demo.shown, demo.report);
      demoAppendRow((demo.shown + 1) + '. ' + stage.label, stage.text, stage.error ? 'is-error' : '');
      demo.shown++;
    }
  }

  function demoSetRunning(running) {
    demo.running = running;
    $('judgeDemoBtn').textContent = running ? 'Finish demo now' : 'Run 30s Judge Demo';
    $('demoProgress').hidden = !running && demo.elapsed === 0;
  }

  function demoStatus(message) {
    var node = $('demoStatus');
    if (node) node.textContent = message;
  }

  function demoTick() {
    if (!demo.running) return;
    demo.elapsed += 1;
    $('demoProgress').value = String(Math.min(DEMO_SECONDS, demo.elapsed));
    demoReveal(demo.elapsed);
    if (demo.elapsed >= DEMO_SECONDS) demoFinish(true);
    else demo.timer = setTimeout(demoTick, 1000);
  }

  function demoFinish(onTime) {
    clearTimeout(demo.timer);
    demoSetRunning(false);
    demoReveal(DEMO_SECONDS);
    demoAppendRow('Verdict', demoVerdictText(demo.report), 'is-verdict');
    demoStatus(onTime ? 'Demo finished on schedule at 30 s.' : 'Demo finished early at ' + demo.elapsed + ' s.');
    $('demoProgress').value = String(DEMO_SECONDS);
    if (demo.startedPlay) {
      stopPlay();
      demo.startedPlay = false;
    }
  }

  function demoStart() {
    clearTimeout(demo.timer);
    demo.report = demoCompute();
    demo.elapsed = 0;
    demo.shown = 0;
    var card = $('demoProof');
    clear(card);
    card.appendChild(el('p', { className: 'demo-proof-title' }, 'Proof card, computed by the rhythm engine for this run'));
    card.appendChild(el('p', { className: 'demo-status', id: 'demoStatus' }, 'Demo running: stage 1 of 3 shown.'));
    demoReveal(0);
    $('demoProgress').value = '0';
    demoSetRunning(true);
    if (demo.report.session && !play.on) {
      startPlay();
      demo.startedPlay = true;
    }
    demo.timer = setTimeout(demoTick, 1000);
  }

  function demoToggle() {
    if (demo.running) demoFinish(false);
    else demoStart();
  }

  /* ---------- wiring ---------- */

  function wire() {
    $('judgeDemoBtn').addEventListener('click', demoToggle);
    $('importSessionBtn').addEventListener('click', importSession);
    $('exportSessionBtn').addEventListener('click', function () {
      if (!state.analysis) return;
      try {
        var text = R.exportSession(currentSession());
        $('sessionJson').value = text;
        downloadBlob(new Blob([text], { type: 'application/json' }), safeFilename(state.title, 'json'));
        flashNote('Session JSON exported. Manual and Euclidean voices are preserved.');
      } catch (error) {
        flashNote('Export rejected: ' + error.message);
      }
    });
    ['bpm', 'ppq', 'gate', 'title'].forEach(function (id) {
      $(id).addEventListener('input', function () { recompute({ skipEditor: true }); });
      $(id).addEventListener('change', function () { recompute({ skipEditor: true }); });
    });

    $('addTrackBtn').addEventListener('click', function () {
      if (!addTrack({ pulses: 4, steps: 16, name: 'Track ' + (state.tracks.length + 1), note: R.DEFAULT_NOTES[state.tracks.length % 8] })) {
        flashNote('Maximum of ' + MAX_TRACKS + ' tracks');
        return;
      }
      recompute();
      announce('Voice ' + state.tracks.length + ' added');
    });

    $('themeBtn').addEventListener('click', function () {
      var next = currentThemeIsDark() ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('beatgrid-theme', next); } catch (e) { /* storage is optional */ }
    });

    $('printBtn').addEventListener('click', function () { window.print(); });

    $('cyclePlayBtn').addEventListener('click', function () {
      if (play.on) stopPlay();
      else startPlay();
    });

    $('wheelTableBtn').addEventListener('click', function () {
      $('wheelTableWrap').hidden = false;
      $('wheelTableBtn').classList.add('is-active');
      $('wheelTableBtn').setAttribute('aria-pressed', 'true');
      $('wheelChartBtn').classList.remove('is-active');
      $('wheelChartBtn').setAttribute('aria-pressed', 'false');
    });
    $('wheelChartBtn').addEventListener('click', function () {
      $('wheelTableWrap').hidden = true;
      $('wheelChartBtn').classList.add('is-active');
      $('wheelChartBtn').setAttribute('aria-pressed', 'true');
      $('wheelTableBtn').classList.remove('is-active');
      $('wheelTableBtn').setAttribute('aria-pressed', 'false');
    });

    $('textureToggle').addEventListener('change', function () {
      state.texture = $('textureToggle').checked;
      if (state.texture) document.documentElement.setAttribute('data-texture', 'on');
      else document.documentElement.removeAttribute('data-texture');
    });

    $('keysToggle').addEventListener('change', function () {
      setShortcutsEnabled($('keysToggle').checked);
      try { localStorage.setItem('beatgrid-keys', shortcutsEnabled ? 'on' : 'off'); } catch (e) { /* storage is optional */ }
      announce('Single-key shortcuts ' + (shortcutsEnabled ? 'on' : 'off'));
    });

    $('hexWidth').addEventListener('change', renderHex);
    $('hexRange').addEventListener('change', renderHex);

    $('downloadMidiBtn').addEventListener('click', function () {
      if (!state.midi) return;
      downloadBlob(new Blob([state.midi], { type: 'audio/midi' }), safeFilename(state.title, 'mid'));
    });

    $('downloadLyBtn').addEventListener('click', function () {
      if (!state.analysis) return;
      downloadBlob(new Blob([state.lily], { type: 'text/plain;charset=utf-8' }), safeFilename(state.title, 'ly'));
    });

    $('copyLyBtn').addEventListener('click', function () {
      if (!state.analysis) return;
      var button = $('copyLyBtn');
      var done = function () {
        button.textContent = 'Copied';
        setTimeout(function () { button.textContent = 'Copy text'; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(state.lily).then(done, function () { button.textContent = 'Select and copy'; });
      } else {
        button.textContent = 'Select and copy';
      }
    });

    $('downloadPatternsBtn').addEventListener('click', function () {
      if (!state.analysis) return;
      try {
        var payload = {
          schema: 'beatgrid/pattern-set',
          version: 1,
          title: state.title,
          bpm: state.bpm,
          patterns: toEngineTracks().map(function (track) { return R.describePattern(track); })
        };
        var text = R.canonicalJson(payload) + '\n';
        $('sessionJson').value = text;
        downloadBlob(new Blob([text], { type: 'application/json' }), safeFilename(state.title + ' patterns', 'json'));
        flashNote('Canonical pattern JSON exported. Paste it back to restore these voices.');
      } catch (error) {
        flashNote('Export rejected: ' + error.message);
      }
    });

    window.addEventListener('keydown', function (event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!shortcutsEnabled) return;
      var target = event.target;
      if (target && target.tagName && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      var shortcuts = {
        KeyP: 'cyclePlayBtn',
        KeyA: 'addTrackBtn',
        KeyE: 'exportSessionBtn',
        KeyM: 'downloadMidiBtn',
        KeyL: 'downloadLyBtn'
      };
      var id = shortcuts[event.code];
      if (!id) return;
      var button = $(id);
      if (!button || button.disabled) return;
      event.preventDefault();
      button.click();
    });

    window.addEventListener('scroll', hideTooltip, { passive: true });
  }

  function init() {
    var saved = null;
    try { saved = localStorage.getItem('beatgrid-theme'); } catch (e) { /* storage is optional */ }
    if (saved === 'light' || saved === 'dark') applyTheme(saved);

    var savedKeys = null;
    try { savedKeys = localStorage.getItem('beatgrid-keys'); } catch (e) { /* storage is optional */ }
    setShortcutsEnabled(savedKeys !== 'off');

    renderPresets();
    addTrack({ name: 'Tresillo', pulses: 3, steps: 8, note: 36 });
    addTrack({ name: 'Seven in twelve', pulses: 7, steps: 12, note: 56 });
    addTrack({ name: 'Four in nine', pulses: 4, steps: 9, note: 45 });
    wire();
    recompute();
    initLab();
    $('versionLabel').textContent = R.VERSION;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
