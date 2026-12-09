(function (global) {
  'use strict';

  const { Indicators, Datafeed, Drawings } = global.OpenChart;

  const RIGHT_AXIS_W = 68;
  const BOTTOM_AXIS_H = 26;

  function niceStep(range, targetTicks) {
    if (range <= 0 || !Number.isFinite(range)) return 1;
    const raw = range / Math.max(1, targetTicks);
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const frac = raw / pow;
    let nice = 1;
    if (frac <= 1.5) nice = 1;
    else if (frac <= 3) nice = 2;
    else if (frac <= 7) nice = 5;
    else nice = 10;
    return nice * pow;
  }

  function formatTimestamp(ms, tf) {
    const d = new Date(ms);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (tf === '1M') {
      const utcMon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
      return `${utcMon} '${String(d.getUTCFullYear()).slice(2)}`;
    }
    if (tf === '1d' || tf === '1w') return `${day} ${mon} '${String(d.getFullYear()).slice(2)}`;
    return `${day} ${mon} ${hh}:${mm}`;
  }

  function formatCountdown(msRemaining) {
    if (msRemaining <= 0) return '00:00';
    const totalSec = Math.floor(msRemaining / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  class ChartPane {
    constructor(id, hostEl, callbacks) {
      this.id = id;
      this.hostEl = hostEl;
      this.cb = callbacks || {};

      this.symbol = 'BTCUSDT';
      this.timeframe = '1h';
      this.chartType = 'candles';
      this.meta = Datafeed.getSymbolMeta(this.symbol);
      this.feedSource = 'sim';
      this.bars = [];
      this.replayCutIndex = null;
      this.replayPickMode = false;

      this.rightOffset = 8;
      this.barSpacing = 9;
      this.autoScale = true;
      this.logScale = false;
      this.pctScale = false;
      this.invertScale = false;
      this.manualMin = null;
      this.manualMax = null;

      this.indicators = [];
      this.drawings = [];
      this.undoStack = [];
      this.redoStack = [];
      this.selectedDrawingId = null;
      this.hideAllDrawings = false;
      this.lockAllDrawings = false;

      this.crosshair = { active: false, x: 0, y: 0, barIdx: null, price: null };
      this.syncedTime = null;
      this.draftDrawing = null;
      this.tempMeasure = null;
      this.snapPoint = null;
      this.dragState = null;
      this.unsubLive = null;

      this._buildDOM();
      this._bindEvents();
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.hostEl);
      this.resize();
    }

    _buildDOM() {
      this.hostEl.innerHTML = '';
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'chart-canvas';

      this.hud = document.createElement('div');
      this.hud.className = 'pane-hud';
      this.hud.innerHTML = `
        <div class="pane-ohlc-row">
          <span class="pane-sym-badge"></span>
          <div class="ohlc-vals"></div>
        </div>
        <div class="pane-ind-list"></div>
      `;

      this.hostEl.appendChild(this.canvas);
      this.hostEl.appendChild(this.hud);
      this.ctx = this.canvas.getContext('2d');
      this.symBadgeEl = this.hud.querySelector('.pane-sym-badge');
      this.ohlcEl = this.hud.querySelector('.ohlc-vals');
      this.indListEl = this.hud.querySelector('.pane-ind-list');
    }

    resize() {
      const rect = this.hostEl.getBoundingClientRect();
      this.width = Math.max(120, Math.floor(rect.width));
      this.height = Math.max(120, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      this.dpr = dpr;
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.render();
    }

    getVisibleBarsSource() {
      const raw = this.replayCutIndex !== null
        ? this.bars.slice(0, Math.max(1, this.replayCutIndex + 1))
        : this.bars;
      if (this.chartType === 'heikin') return Datafeed.toHeikinAshi(raw);
      return raw;
    }

    async loadSymbol(symbol, timeframe, keepDrawings = false) {
      if (this.unsubLive) {
        this.unsubLive();
        this.unsubLive = null;
      }
      this.symbol = (symbol || 'BTCUSDT').toUpperCase().trim();
      this.timeframe = timeframe || this.timeframe;
      this.meta = Datafeed.getSymbolMeta(this.symbol);
      if (!keepDrawings) {
        this.selectedDrawingId = null;
      }
      this.replayCutIndex = null;
      this.autoScale = true;
      this.rightOffset = 8;

      const { bars, source, meta } = await Datafeed.loadBars(this.symbol, this.timeframe);
      this.bars = bars;
      this.feedSource = source;
      this.meta = meta;

      this._subscribeStream();
      this.renderHUD();
      this.render();
      if (this.cb.onDataUpdated) this.cb.onDataUpdated(this);
    }

    setCustomBars(bars, label) {
      if (this.unsubLive) {
        this.unsubLive();
        this.unsubLive = null;
      }
      this.symbol = label || 'CSV_DATA';
      this.bars = bars;
      this.feedSource = 'csv';
      this.meta = { symbol: this.symbol, desc: 'Imported CSV', cat: 'custom', precision: 2 };
      this.replayCutIndex = null;
      this.autoScale = true;
      this.rightOffset = 6;
      this.renderHUD();
      this.render();
      if (this.cb.onDataUpdated) this.cb.onDataUpdated(this);
    }

    _subscribeStream() {
      if (this.unsubLive) this.unsubLive();
      this.unsubLive = Datafeed.subscribeLive(
        this.symbol,
        this.timeframe,
        this.feedSource,
        (ev) => {
          if (this.replayCutIndex !== null || this.bars.length === 0) return;
          const last = this.bars[this.bars.length - 1];
          if (ev.type === 'bar') {
            const b = ev.bar;
            if (b.time === last.time) {
              this.bars[this.bars.length - 1] = b;
            } else if (b.time > last.time) {
              this.bars.push(b);
            }
          } else if (ev.type === 'sim-tick') {
            const step = ev.step;
            const nowBucket = Datafeed.getTfStartTime(this.timeframe, Date.now());
            const drift = (Math.random() - 0.495) * ev.vol * 0.28 * last.close;
            if (nowBucket > last.time) {
              const o = last.close;
              const c = Math.max(1e-6, o + drift);
              this.bars.push({
                time: nowBucket,
                open: o,
                high: Math.max(o, c),
                low: Math.min(o, c),
                close: c,
                volume: Math.round(50 + Math.random() * 200)
              });
            } else {
              last.close = Math.max(1e-6, last.close + drift);
              last.high = Math.max(last.high, last.close);
              last.low = Math.min(last.low, last.close);
              last.volume += Math.round(Math.random() * 25);
            }
          }
          if (this.cb.onPriceTick) this.cb.onPriceTick(this.symbol, this.bars[this.bars.length - 1].close);
          this.renderHUD();
          this.render();
        },
        (status) => {
          this.feedSource = status;
          if (this.cb.onFeedStatus) this.cb.onFeedStatus(this);
        },
        this.meta
      );
    }

    pushUndo() {
      this.undoStack.push(JSON.stringify(this.drawings));
      if (this.undoStack.length > 80) this.undoStack.shift();
      this.redoStack.length = 0;
      if (this.cb.onDrawingsChanged) this.cb.onDrawingsChanged(this);
    }

    undo() {
      if (this.undoStack.length === 0) return;
      this.redoStack.push(JSON.stringify(this.drawings));
      this.drawings = JSON.parse(this.undoStack.pop());
      this.selectedDrawingId = null;
      this.render();
      if (this.cb.onDrawingsChanged) this.cb.onDrawingsChanged(this);
    }

    redo() {
      if (this.redoStack.length === 0) return;
      this.undoStack.push(JSON.stringify(this.drawings));
      this.drawings = JSON.parse(this.redoStack.pop());
      this.selectedDrawingId = null;
      this.render();
      if (this.cb.onDrawingsChanged) this.cb.onDrawingsChanged(this);
    }

    addIndicator(type, period, color) {
      const cat = Indicators.CATALOG.find(c => c.type === type);
      if (!cat) return;
      const palette = ['#50d2c1', '#f5b041', '#97fce4', '#1fc79e', '#e91e63', '#26c6da', '#ed4e66', '#a78bfa'];
      const chosenColor = color || palette[this.indicators.length % palette.length] || cat.defaultColor;
      this.indicators.push({
        id: 'ind_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        type,
        period: period !== undefined ? period : cat.defaultPeriod,
        color: chosenColor,
        visible: true
      });
      this.renderHUD();
      this.render();
      if (this.cb.onIndicatorsChanged) this.cb.onIndicatorsChanged(this);
    }

    removeIndicator(id) {
      this.indicators = this.indicators.filter(i => i.id !== id);
      this.renderHUD();
      this.render();
      if (this.cb.onIndicatorsChanged) this.cb.onIndicatorsChanged(this);
    }

    resetView() {
      this.rightOffset = 8;
      this.barSpacing = 9;
      this.autoScale = true;
      this.render();
    }

    _getLayoutGeometry() {
      const plotW = Math.max(60, this.width - RIGHT_AXIS_W);
      const totalH = Math.max(60, this.height - BOTTOM_AXIS_H);
      const subInds = this.indicators.filter(i => {
        if (!i.visible) return false;
        const c = Indicators.CATALOG.find(x => x.type === i.type);
        return c && c.pane === 'sub';
      });
      const subCount = subInds.length;
      const maxSubShare = Math.min(0.55, subCount * 0.17);
      const subEachH = subCount > 0 ? Math.floor((totalH * maxSubShare) / subCount) : 0;
      const mainH = Math.max(60, totalH - subEachH * subCount);
      return { plotW, totalH, mainH, subEachH, subInds };
    }

    _getCoordHelpers(bars, mainH, plotW) {
      const lastIndex = Math.max(0, bars.length - 1);
      const indexToX = (idx) => plotW - (lastIndex - idx + this.rightOffset) * this.barSpacing;
      const xToIndex = (x) => lastIndex + this.rightOffset - (plotW - x) / this.barSpacing;

      const startIdx = Math.max(0, Math.floor(xToIndex(0)) - 1);
      const endIdx = Math.min(lastIndex, Math.ceil(xToIndex(plotW)) + 1);

      const basePctPrice = bars[Math.max(0, Math.min(lastIndex, startIdx))]?.close || 1;
      const toDisplayVal = (price) => {
        if (this.pctScale) return ((price - basePctPrice) / basePctPrice) * 100;
        return price;
      };
      const fromDisplayVal = (val) => {
        if (this.pctScale) return basePctPrice * (1 + val / 100);
        return val;
      };

      const toNorm = (price) => {
        const v = toDisplayVal(price);
        if (this.logScale && !this.pctScale) return Math.log10(Math.max(v, 1e-8));
        return v;
      };
      const fromNorm = (norm) => {
        const v = (this.logScale && !this.pctScale) ? Math.pow(10, norm) : norm;
        return fromDisplayVal(v);
      };

      let minNorm = Infinity;
      let maxNorm = -Infinity;

      if (this.autoScale || this.manualMin === null || this.manualMax === null) {
        for (let i = startIdx; i <= endIdx; i++) {
          const b = bars[i];
          if (!b) continue;
          minNorm = Math.min(minNorm, toNorm(b.low));
          maxNorm = Math.max(maxNorm, toNorm(b.high));
        }
        if (!Number.isFinite(minNorm) || !Number.isFinite(maxNorm)) {
          minNorm = 0;
          maxNorm = 100;
        }
        if (Math.abs(maxNorm - minNorm) < 1e-9) {
          minNorm -= 1;
          maxNorm += 1;
        }
        const pad = (maxNorm - minNorm) * 0.08;
        minNorm -= pad;
        maxNorm += pad;
        this.manualMin = minNorm;
        this.manualMax = maxNorm;
      } else {
        minNorm = this.manualMin;
        maxNorm = this.manualMax;
      }

      const span = Math.max(1e-9, maxNorm - minNorm);
      const priceToY = (price) => {
        const n = toNorm(price);
        const ratio = (n - minNorm) / span;
        return 6 + (this.invertScale ? ratio : 1 - ratio) * (mainH - 12);
      };
      const yToPrice = (y) => {
        const ratio = (y - 6) / Math.max(1, mainH - 12);
        const n = minNorm + (this.invertScale ? ratio : 1 - ratio) * span;
        return fromNorm(n);
      };

      return {
        lastIndex, startIdx, endIdx,
        indexToX, xToIndex,
        priceToY, yToPrice,
        minNorm, maxNorm, toDisplayVal, fromDisplayVal, toNorm, fromNorm
      };
    }

    renderHUD() {
      const bars = this.getVisibleBarsSource();
      if (bars.length === 0) return;
      const idx = this.crosshair.active && this.crosshair.barIdx !== null
        ? Math.max(0, Math.min(bars.length - 1, Math.round(this.crosshair.barIdx)))
        : bars.length - 1;
      const b = bars[idx];
      const prev = bars[Math.max(0, idx - 1)];
      const chg = b.close - prev.close;
      const pct = prev.close ? (chg / prev.close) * 100 : 0;
      const cls = b.close >= b.open ? 'up' : 'dn';
      const p = this.meta.precision ?? 2;

      const srcTag = this.feedSource === 'hyperliquid' ? 'Hyperliquid' : this.feedSource === 'live' ? 'Binance' : this.feedSource === 'csv' ? 'CSV' : 'Sim';
      this.symBadgeEl.textContent = `${this.symbol} · ${this.timeframe.toUpperCase()} · ${srcTag}${this.replayCutIndex !== null ? ' [REPLAY]' : ''}`;
      this.ohlcEl.innerHTML = `
        <span><span class="k">O</span><span class="${cls}">${b.open.toFixed(p)}</span></span>
        <span><span class="k">H</span><span class="${cls}">${b.high.toFixed(p)}</span></span>
        <span><span class="k">L</span><span class="${cls}">${b.low.toFixed(p)}</span></span>
        <span><span class="k">C</span><span class="${cls}">${b.close.toFixed(p)}</span></span>
        <span class="${cls}">${chg >= 0 ? '+' : ''}${chg.toFixed(p)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)</span>
        <span><span class="k">V</span>${Math.round(b.volume || 0).toLocaleString()}</span>
      `;

      // Render active indicator pills
      this.indListEl.innerHTML = '';
      for (const ind of this.indicators) {
        const pill = document.createElement('div');
        pill.className = 'ind-pill';
        const label = ind.period > 0 ? `${ind.type.toUpperCase()} (${ind.period})` : ind.type.toUpperCase();
        pill.innerHTML = `
          <span class="ind-dot" style="background:${ind.color};opacity:${ind.visible ? 1 : 0.3}"></span>
          <span style="opacity:${ind.visible ? 1 : 0.45}">${label}</span>
          <button class="ind-pill-btn vis" title="Toggle Visibility">${ind.visible ? '👁' : '🚫'}</button>
          <button class="ind-pill-btn del" title="Remove">✕</button>
        `;
        pill.querySelector('.vis').onclick = (e) => {
          e.stopPropagation();
          ind.visible = !ind.visible;
          this.renderHUD();
          this.render();
          if (this.cb.onIndicatorsChanged) this.cb.onIndicatorsChanged(this);
        };
        pill.querySelector('.del').onclick = (e) => {
          e.stopPropagation();
          this.removeIndicator(ind.id);
        };
        this.indListEl.appendChild(pill);
      }
    }

    render() {
      const ctx = this.ctx;
      if (!ctx || !this.width || !this.height) return;

      const styles = getComputedStyle(document.documentElement);
      const bgPanel = styles.getPropertyValue('--bg-panel').trim() || '#131722';
      const gridColor = styles.getPropertyValue('--grid-line').trim() || 'rgba(255,255,255,0.05)';
      const borderColor = styles.getPropertyValue('--border').trim() || '#2a2e39';
      const textMuted = styles.getPropertyValue('--text-muted').trim() || '#787b86';
      const textBright = styles.getPropertyValue('--text-bright').trim() || '#f0f3fa';
      const bullColor = styles.getPropertyValue('--bull').trim() || '#089981';
      const bearColor = styles.getPropertyValue('--bear').trim() || '#f23645';
      const crosshairCol = styles.getPropertyValue('--crosshair').trim() || 'rgba(209,212,220,0.45)';

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.fillStyle = bgPanel;
      ctx.fillRect(0, 0, this.width, this.height);

      const bars = this.getVisibleBarsSource();
      if (bars.length === 0) {
        ctx.fillStyle = textMuted;
        ctx.font = '13px sans-serif';
        ctx.fillText('Loading market data...', 20, 40);
        ctx.restore();
        return;
      }

      const geom = this._getLayoutGeometry();
      const { plotW, totalH, mainH, subEachH, subInds } = geom;
      const coord = this._getCoordHelpers(bars, mainH, plotW);
      this._lastGeom = geom;
      this._lastCoord = coord;

      const precision = this.meta.precision ?? 2;

      // Clip main plot area
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, mainH);
      ctx.clip();

      // Horizontal price grid + ticks
      const topDisp = coord.toDisplayVal(coord.yToPrice(6));
      const botDisp = coord.toDisplayVal(coord.yToPrice(mainH - 6));
      const dispRange = Math.abs(topDisp - botDisp);
      const priceStep = niceStep(dispRange, Math.max(4, Math.floor(mainH / 52)));
      const firstTick = Math.floor(Math.min(topDisp, botDisp) / priceStep) * priceStep;
      const yTicks = [];
      for (let v = firstTick; v <= Math.max(topDisp, botDisp) + priceStep * 0.5; v += priceStep) {
        const realP = coord.fromDisplayVal(v);
        if (this.logScale && !this.pctScale && realP <= 0) continue;
        const y = coord.priceToY(realP);
        if (y >= 4 && y <= mainH - 4) {
          yTicks.push({ y, val: v });
          ctx.strokeStyle = gridColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, Math.round(y) + 0.5);
          ctx.lineTo(plotW, Math.round(y) + 0.5);
          ctx.stroke();
        }
      }

      // Vertical time grid
      const minPxBetweenTimeLabels = 90;
      const barStep = Math.max(1, Math.ceil(minPxBetweenTimeLabels / Math.max(2, this.barSpacing)));
      const xTicks = [];
      const firstBarTick = Math.max(0, Math.floor(coord.startIdx / barStep) * barStep);
      for (let i = firstBarTick; i <= coord.endIdx; i += barStep) {
        if (!bars[i]) continue;
        const x = coord.indexToX(i);
        if (x >= 10 && x <= plotW - 10) {
          xTicks.push({ x, time: bars[i].time });
          ctx.strokeStyle = gridColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, 0);
          ctx.lineTo(Math.round(x) + 0.5, totalH);
          ctx.stroke();
        }
      }

      // Render Chart Series
      const candleW = Math.max(1, Math.min(this.barSpacing * 0.72, 34));
      if (this.chartType === 'line' || this.chartType === 'area') {
        ctx.beginPath();
        let started = false;
        let firstX = 0;
        let lastX = 0;
        for (let i = coord.startIdx; i <= coord.endIdx; i++) {
          const b = bars[i];
          if (!b) continue;
          const x = coord.indexToX(i);
          const y = coord.priceToY(b.close);
          if (!started) { ctx.moveTo(x, y); firstX = x; started = true; }
          else ctx.lineTo(x, y);
          lastX = x;
        }
        ctx.strokeStyle = '#50d2c1';
        ctx.lineWidth = 2;
        ctx.stroke();
        if (this.chartType === 'area' && started) {
          ctx.lineTo(lastX, mainH);
          ctx.lineTo(firstX, mainH);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, 0, 0, mainH);
          grad.addColorStop(0, 'rgba(80, 210, 193, 0.28)');
          grad.addColorStop(1, 'rgba(80, 210, 193, 0.01)');
          ctx.fillStyle = grad;
          ctx.fill();
        }
      } else {
        for (let i = coord.startIdx; i <= coord.endIdx; i++) {
          const b = bars[i];
          if (!b) continue;
          const x = coord.indexToX(i);
          const yO = coord.priceToY(b.open);
          const yH = coord.priceToY(b.high);
          const yL = coord.priceToY(b.low);
          const yC = coord.priceToY(b.close);
          const isUp = b.close >= b.open;
          const col = isUp ? bullColor : bearColor;

          if (this.chartType === 'bars') {
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(1, Math.min(2, candleW / 3));
            const arm = Math.max(2, candleW * 0.45);
            ctx.beginPath();
            ctx.moveTo(x, yH);
            ctx.lineTo(x, yL);
            ctx.moveTo(x - arm, yO);
            ctx.lineTo(x, yO);
            ctx.moveTo(x, yC);
            ctx.lineTo(x + arm, yC);
            ctx.stroke();
          } else {
            // Wick
            ctx.strokeStyle = col;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.round(x) + 0.5, yH);
            ctx.lineTo(Math.round(x) + 0.5, yL);
            ctx.stroke();

            // Body
            const top = Math.min(yO, yC);
            const h = Math.max(1.2, Math.abs(yC - yO));
            const bx = x - candleW / 2;
            if (this.chartType === 'hollow' && isUp) {
              ctx.strokeStyle = col;
              ctx.lineWidth = 1.2;
              ctx.strokeRect(bx, top, candleW, h);
            } else {
              ctx.fillStyle = col;
              ctx.fillRect(bx, top, candleW, h);
            }
          }
        }
      }

      // Overlay Indicators
      for (const ind of this.indicators) {
        if (!ind.visible) continue;
        const cat = Indicators.CATALOG.find(c => c.type === ind.type);
        if (!cat || cat.pane !== 'main') continue;
        const res = Indicators.computeIndicator(ind, bars);

        if (res.supertrend) {
          const { line, dir } = res.supertrend;
          for (let i = Math.max(1, coord.startIdx); i <= coord.endIdx; i++) {
            if (line[i] === null || line[i - 1] === null) continue;
            ctx.strokeStyle = dir[i] === 1 ? bullColor : bearColor;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(coord.indexToX(i - 1), coord.priceToY(line[i - 1]));
            ctx.lineTo(coord.indexToX(i), coord.priceToY(line[i]));
            ctx.stroke();
          }
          continue;
        }

        if (res.bandFill && res.series.length >= 3) {
          const upper = res.series[res.bandFill[0]].values;
          const lower = res.series[res.bandFill[1]].values;
          ctx.beginPath();
          let started = false;
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            if (upper[i] === null) continue;
            const x = coord.indexToX(i);
            const y = coord.priceToY(upper[i]);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          for (let i = coord.endIdx; i >= coord.startIdx; i--) {
            if (lower[i] === null) continue;
            ctx.lineTo(coord.indexToX(i), coord.priceToY(lower[i]));
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(38, 166, 154, 0.08)';
          ctx.fill();
        }

        for (const s of (res.series || [])) {
          ctx.save();
          ctx.strokeStyle = s.color;
          ctx.globalAlpha = s.alpha || 1;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          let started = false;
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            const v = s.values[i];
            if (v === null || v === undefined) continue;
            const x = coord.indexToX(i);
            const y = coord.priceToY(v);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // Price Alerts horizontal lines for this symbol
      const alerts = this.cb.getAlerts ? this.cb.getAlerts(this.symbol) : [];
      for (const al of alerts) {
        if (al.triggered) continue;
        const ay = coord.priceToY(al.price);
        if (ay >= 0 && ay <= mainH) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(0, ay);
          ctx.lineTo(plotW, ay);
          ctx.stroke();
          ctx.fillStyle = '#f59e0b';
          ctx.font = 'bold 10px sans-serif';
          ctx.fillText(`🔔 Alert ${al.price.toFixed(precision)}`, 10, ay - 4);
          ctx.restore();
        }
      }

      // Live Price Line
      const lastBar = bars[bars.length - 1];
      const lastY = coord.priceToY(lastBar.close);
      const lastCol = lastBar.close >= lastBar.open ? bullColor : bearColor;
      if (lastY >= 0 && lastY <= mainH) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = lastCol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, lastY);
        ctx.lineTo(plotW, lastY);
        ctx.stroke();
        ctx.restore();
      }

      // Drawings
      const tfMs = Datafeed.getTfMs(this.timeframe);
      if (!this.hideAllDrawings) {
        Drawings.drawAll(ctx, this.drawings, this.selectedDrawingId, coord, {
          plotW, plotH: mainH, precision, tfMs
        });
      }
      if (this.draftDrawing) {
        Drawings.drawOne(ctx, this.draftDrawing, coord, {
          plotW, plotH: mainH, precision, tfMs, isSelected: true
        });
      }
      if (this.tempMeasure) {
        Drawings.drawOne(ctx, this.tempMeasure, coord, {
          plotW, plotH: mainH, precision, tfMs, isSelected: false
        });
      }
      if (this.snapPoint) {
        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(coord.indexToX(this.snapPoint.index), coord.priceToY(this.snapPoint.price), 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore(); // end main plot clip

      // Draw Y-axis for main pane
      ctx.fillStyle = bgPanel;
      ctx.fillRect(plotW, 0, RIGHT_AXIS_W, totalH);
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotW + 0.5, 0);
      ctx.lineTo(plotW + 0.5, totalH);
      ctx.stroke();

      ctx.fillStyle = textMuted;
      ctx.font = '11px Consolas, monospace';
      for (const tk of yTicks) {
        const label = this.pctScale ? `${tk.val.toFixed(1)}%` : tk.val.toFixed(precision);
        ctx.fillText(label, plotW + 6, tk.y + 3.5);
      }

      // Horizontal line price pills on Y axis
      if (!this.hideAllDrawings) {
        for (const drw of this.drawings) {
          if (!drw.visible || (drw.type !== 'hline' && drw.type !== 'hray')) continue;
          const y = coord.priceToY(drw.points[0].price);
          if (y >= 6 && y <= mainH - 6) {
            ctx.fillStyle = drw.color || '#2962ff';
            ctx.fillRect(plotW + 1, y - 9, RIGHT_AXIS_W - 2, 18);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 11px Consolas, monospace';
            ctx.fillText(drw.points[0].price.toFixed(precision), plotW + 6, y + 4);
          }
        }
      }

      // Last Price Pill + Countdown on Y axis
      if (lastY >= 8 && lastY <= mainH - 8) {
        const boxH = this.replayCutIndex === null ? 30 : 18;
        ctx.fillStyle = lastCol;
        ctx.fillRect(plotW + 1, lastY - 9, RIGHT_AXIS_W - 2, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px Consolas, monospace';
        const dispLast = coord.toDisplayVal(lastBar.close);
        const lastTxt = this.pctScale ? `${dispLast.toFixed(2)}%` : dispLast.toFixed(precision);
        ctx.fillText(lastTxt, plotW + 6, lastY + 4);
        if (this.replayCutIndex === null) {
          const nextBarClose = lastBar.time + tfMs;
          const cd = formatCountdown(nextBarClose - Date.now());
          ctx.font = '10px Consolas, monospace';
          ctx.fillText(cd, plotW + 6, lastY + 17);
        }
      }

      // Sub-Panes (Volume, RSI, MACD, Stoch, ATR)
      for (let sIdx = 0; sIdx < subInds.length; sIdx++) {
        const ind = subInds[sIdx];
        const topY = mainH + sIdx * subEachH;
        const res = Indicators.computeIndicator(ind, bars);

        // Divider
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, topY + 0.5);
        ctx.lineTo(this.width, topY + 0.5);
        ctx.stroke();

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, topY, plotW, subEachH);
        ctx.clip();

        // Compute subpane min/max
        let sMin = Infinity;
        let sMax = -Infinity;
        if (res.bounds) {
          sMin = res.bounds[0];
          sMax = res.bounds[1];
        } else if (res.volumes) {
          sMin = 0;
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            sMax = Math.max(sMax, res.volumes[i] || 0);
          }
          if (sMax <= 0) sMax = 10;
          sMax *= 1.12;
        } else {
          for (const s of (res.series || [])) {
            for (let i = coord.startIdx; i <= coord.endIdx; i++) {
              const v = s.values[i];
              if (v !== null && v !== undefined) {
                sMin = Math.min(sMin, v);
                sMax = Math.max(sMax, v);
              }
            }
          }
          if (res.hist) {
            for (let i = coord.startIdx; i <= coord.endIdx; i++) {
              const v = res.hist[i];
              if (v !== null && v !== undefined) {
                sMin = Math.min(sMin, v);
                sMax = Math.max(sMax, v);
              }
            }
          }
          if (!Number.isFinite(sMin)) { sMin = 0; sMax = 1; }
          const pad = Math.max(1e-6, (sMax - sMin) * 0.12);
          sMin -= pad;
          sMax += pad;
        }

        const subToY = (val) => topY + 14 + (1 - (val - sMin) / Math.max(1e-9, sMax - sMin)) * (subEachH - 20);

        // Ref lines
        if (res.refLines) {
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = 'rgba(120,123,134,0.35)';
          for (const rl of res.refLines) {
            const ry = subToY(rl);
            ctx.beginPath();
            ctx.moveTo(0, ry);
            ctx.lineTo(plotW, ry);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Volume bars
        if (res.volumes) {
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            const b = bars[i];
            if (!b) continue;
            const x = coord.indexToX(i);
            const vy = subToY(res.volumes[i] || 0);
            ctx.fillStyle = b.close >= b.open ? 'rgba(8, 153, 129, 0.45)' : 'rgba(242, 54, 69, 0.45)';
            ctx.fillRect(x - candleW / 2, vy, candleW, topY + subEachH - vy);
          }
          if (res.vma) {
            ctx.strokeStyle = '#ff9800';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            let started = false;
            for (let i = coord.startIdx; i <= coord.endIdx; i++) {
              const v = res.vma[i];
              if (v === null) continue;
              const x = coord.indexToX(i);
              const y = subToY(v);
              if (!started) { ctx.moveTo(x, y); started = true; }
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }

        // MACD histogram
        if (res.hist) {
          const zeroY = subToY(0);
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            const hv = res.hist[i];
            if (hv === null || hv === undefined) continue;
            const x = coord.indexToX(i);
            const y = subToY(hv);
            ctx.fillStyle = hv >= 0 ? 'rgba(8, 153, 129, 0.55)' : 'rgba(242, 54, 69, 0.55)';
            ctx.fillRect(x - candleW / 2, Math.min(zeroY, y), candleW, Math.max(1, Math.abs(y - zeroY)));
          }
        }

        // Subpane lines
        for (const s of (res.series || [])) {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          let started = false;
          for (let i = coord.startIdx; i <= coord.endIdx; i++) {
            const v = s.values[i];
            if (v === null || v === undefined) continue;
            const x = coord.indexToX(i);
            const y = subToY(v);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // Subpane title
        ctx.fillStyle = textMuted;
        ctx.font = 'bold 10.5px sans-serif';
        ctx.fillText(`${ind.type.toUpperCase()} (${ind.period})`, 10, topY + 13);

        ctx.restore();

        // Subpane Y-axis ticks
        ctx.fillStyle = textMuted;
        ctx.font = '10px Consolas, monospace';
        const ticks = res.refLines && res.refLines.length ? res.refLines : [sMax, (sMax + sMin) / 2, sMin];
        for (const tv of ticks.slice(0, 3)) {
          const ty = subToY(tv);
          if (ty > topY + 8 && ty < topY + subEachH - 4) {
            ctx.fillText(Math.abs(tv) >= 1000 ? Math.round(tv).toString() : tv.toFixed(1), plotW + 6, ty + 3);
          }
        }
      }

      // Bottom Time Axis
      ctx.fillStyle = bgPanel;
      ctx.fillRect(0, totalH, this.width, BOTTOM_AXIS_H);
      ctx.strokeStyle = borderColor;
      ctx.beginPath();
      ctx.moveTo(0, totalH + 0.5);
      ctx.lineTo(this.width, totalH + 0.5);
      ctx.stroke();

      ctx.fillStyle = textMuted;
      ctx.font = '11px Consolas, monospace';
      ctx.textAlign = 'center';
      for (const xt of xTicks) {
        ctx.fillText(formatTimestamp(xt.time, this.timeframe), xt.x, totalH + 17);
      }
      ctx.textAlign = 'left';

      // Crosshair (local or synced)
      let chX = null;
      let chY = null;
      let chTime = null;
      if (this.crosshair.active && this.crosshair.x < plotW && this.crosshair.y < totalH) {
        chX = this.crosshair.x;
        chY = this.crosshair.y;
        const bIdx = Math.max(0, Math.min(bars.length - 1, Math.round(coord.xToIndex(chX))));
        chTime = bars[bIdx]?.time;
      } else if (this.syncedTime !== null) {
        // Find closest bar by timestamp
        let bestI = -1;
        let bestDiff = Infinity;
        for (let i = coord.startIdx; i <= coord.endIdx; i++) {
          const d = Math.abs(bars[i].time - this.syncedTime);
          if (d < bestDiff) { bestDiff = d; bestI = i; }
        }
        if (bestI >= 0) {
          chX = coord.indexToX(bestI);
          chTime = bars[bestI].time;
        }
      }

      if (chX !== null && chX >= 0 && chX <= plotW) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = crosshairCol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(chX) + 0.5, 0);
        ctx.lineTo(Math.round(chX) + 0.5, totalH);
        ctx.stroke();

        if (chY !== null && chY >= 0 && chY <= mainH) {
          ctx.beginPath();
          ctx.moveTo(0, Math.round(chY) + 0.5);
          ctx.lineTo(plotW, Math.round(chY) + 0.5);
          ctx.stroke();

          // Y crosshair pill
          const pHover = coord.yToPrice(chY);
          const dispP = coord.toDisplayVal(pHover);
          const lbl = this.pctScale ? `${dispP.toFixed(2)}%` : dispP.toFixed(precision);
          ctx.fillStyle = '#2a3636';
          ctx.fillRect(plotW + 1, chY - 9, RIGHT_AXIS_W - 2, 18);
          ctx.fillStyle = '#edf5f4';
          ctx.font = 'bold 11px "JetBrains Mono", Consolas, monospace';
          ctx.fillText(lbl, plotW + 6, chY + 4);
        }

        // X crosshair time pill
        if (chTime) {
          const tLbl = formatTimestamp(chTime, this.timeframe);
          const tw = ctx.measureText(tLbl).width + 14;
          const tx = Math.max(2, Math.min(plotW - tw - 2, chX - tw / 2));
          ctx.fillStyle = '#2a3636';
          ctx.fillRect(tx, totalH + 3, tw, 20);
          ctx.fillStyle = '#edf5f4';
          ctx.font = 'bold 11px "JetBrains Mono", Consolas, monospace';
          ctx.fillText(tLbl, tx + 7, totalH + 17);
        }
        ctx.restore();
      }

      ctx.restore();
    }

    _getPointerPoint(mx, my) {
      const bars = this.getVisibleBarsSource();
      const coord = this._lastCoord;
      const rawIdx = coord.xToIndex(mx);
      const rawPrice = coord.yToPrice(my);
      const magnetOn = this.cb.isMagnetOn ? this.cb.isMagnetOn() : false;
      if (magnetOn && bars.length > 0) {
        const snap = Drawings.snapToOHLC(bars, rawIdx, rawPrice, coord.yToPrice, coord.priceToY, my);
        this.snapPoint = snap.snapped ? { index: snap.index, price: snap.price } : null;
        return { index: snap.index, price: snap.price };
      }
      this.snapPoint = null;
      return { index: rawIdx, price: rawPrice };
    }

    _applyShiftConstraint(anchorPt, pt, toolType, mx, my) {
      const coord = this._lastCoord;
      if (!coord || !anchorPt) return pt;
      const straightTools = ['trendline', 'ray', 'extended', 'channel', 'callout', 'rect', 'path'];
      if (!straightTools.includes(toolType)) return pt;

      const ax = coord.indexToX(anchorPt.index);
      const ay = coord.priceToY(anchorPt.price);
      const dx = mx - ax;
      const dy = my - ay;

      if (toolType === 'rect') {
        const size = Math.max(Math.abs(dx), Math.abs(dy));
        const sx = ax + Math.sign(dx || 1) * size;
        const sy = ay + Math.sign(dy || 1) * size;
        return { index: coord.xToIndex(sx), price: coord.yToPrice(sy) };
      }

      // Snap angle to 0 deg (horizontal), 90 deg (vertical), or 45 deg diagonal
      const TAN_22_5 = 0.41421356;
      if (Math.abs(dy) <= Math.abs(dx) * TAN_22_5) {
        return { index: pt.index, price: anchorPt.price };
      }
      if (Math.abs(dx) <= Math.abs(dy) * TAN_22_5) {
        return { index: anchorPt.index, price: pt.price };
      }
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const sx = ax + Math.sign(dx || 1) * dist;
      const sy = ay + Math.sign(dy || 1) * dist;
      return { index: coord.xToIndex(sx), price: coord.yToPrice(sy) };
    }

    _bindEvents() {
      const canvas = this.canvas;

      canvas.addEventListener('mousedown', (e) => {
        if (this.cb.onActivate) this.cb.onActivate(this);
        if (e.button === 2) return; // right click handled separately

        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const geom = this._lastGeom || this._getLayoutGeometry();
        const coord = this._lastCoord;
        if (!coord) return;

        // Replay click-to-cut
        if (this.replayPickMode && mx < geom.plotW && my < geom.mainH) {
          const bars = this.bars;
          const idx = Math.max(5, Math.min(bars.length - 1, Math.round(coord.xToIndex(mx))));
          this.replayCutIndex = idx;
          this.replayPickMode = false;
          if (this.cb.onReplayCut) this.cb.onReplayCut(this, idx);
          this.renderHUD();
          this.render();
          return;
        }

        // Dragging Y-Axis
        if (mx >= geom.plotW && my < geom.mainH) {
          this.autoScale = false;
          this.dragState = {
            kind: 'yaxis',
            startY: my,
            startMin: coord.minNorm,
            startMax: coord.maxNorm
          };
          return;
        }

        // Dragging X-Axis
        if (my >= geom.totalH) {
          this.dragState = {
            kind: 'xaxis',
            startX: mx,
            startSpacing: this.barSpacing
          };
          return;
        }

        const activeTool = this.cb.getActiveTool ? this.cb.getActiveTool() : 'crosshair';

        // Shift+Drag quick ruler in crosshair mode
        if (activeTool === 'crosshair' && e.shiftKey && mx < geom.plotW && my < geom.mainH) {
          const pt = this._getPointerPoint(mx, my);
          this.tempMeasure = Drawings.createDrawing('measure', [pt, { ...pt }]);
          this.dragState = { kind: 'tempMeasure' };
          this.render();
          return;
        }

        // Crosshair / selection mode
        if (activeTool === 'crosshair' || e.button === 1) {
          if (e.button !== 1 && !this.hideAllDrawings) {
            // Check hit on existing drawings (reverse order = top-most first)
            for (let i = this.drawings.length - 1; i >= 0; i--) {
              const drw = this.drawings[i];
              const hit = Drawings.hitTest(drw, mx, my, coord);
              if (hit) {
                this.selectedDrawingId = drw.id;
                if (this.cb.onSelectionChanged) this.cb.onSelectionChanged(this, drw);
                if (!drw.locked && !this.lockAllDrawings) {
                  this.pushUndo();
                  const pt = { index: coord.xToIndex(mx), price: coord.yToPrice(my) };
                  this.dragState = {
                    kind: hit.kind === 'handle' ? 'dragHandle' : 'dragDrawing',
                    drw,
                    handleIdx: hit.handleIdx,
                    startPt: pt,
                    origPoints: drw.points.map(p => ({ ...p }))
                  };
                }
                this.render();
                return;
              }
            }
          }

          if (this.selectedDrawingId !== null) {
            this.selectedDrawingId = null;
            if (this.cb.onSelectionChanged) this.cb.onSelectionChanged(this, null);
          }

          this.dragState = {
            kind: 'pan',
            startX: mx,
            startY: my,
            startOffset: this.rightOffset,
            startMin: coord.minNorm,
            startMax: coord.maxNorm,
            mainH: geom.mainH
          };
          return;
        }

        // Drawing Tool Placement
        if (mx < geom.plotW && my < geom.mainH) {
          const pt = this._getPointerPoint(mx, my);

          // Multi-click Path tool
          if (this.draftDrawing && this.draftDrawing._pathMode) {
            const pts = this.draftDrawing.points;
            const prevAnchor = pts[pts.length - 2] || pts[0];
            const constrainedPt = e.shiftKey
              ? this._applyShiftConstraint(prevAnchor, pt, 'path', mx, my)
              : pt;
            if (e.detail >= 2) {
              if (pts.length > 2) pts.pop();
              else pts[pts.length - 1] = constrainedPt;
              this._commitDraft();
              return;
            }
            pts[pts.length - 1] = constrainedPt;
            pts.push({ ...constrainedPt });
            this.render();
            return;
          }

          // Multi-click channel completion (step 2 -> 3)
          if (this.draftDrawing && this.draftDrawing.type === 'channel' && this.draftDrawing.points.length === 2) {
            this.draftDrawing.points.push(pt);
            this._commitDraft();
            return;
          }

          // Second click for 2-point tools if started by click-move-click
          if (this.draftDrawing && this.draftDrawing._clickMode) {
            const snappedPt = e.shiftKey
              ? this._applyShiftConstraint(this.draftDrawing.points[0], pt, this.draftDrawing.type, mx, my)
              : pt;
            this.draftDrawing.points[1] = snappedPt;
            if (this.draftDrawing.type === 'channel') {
              this.draftDrawing._clickMode = false;
              this.render();
              return;
            }
            this._commitDraft();
            return;
          }

          // Single-click instant tools
          if (activeTool === 'hline' || activeTool === 'hray' || activeTool === 'vline' || activeTool === 'text') {
            this.pushUndo();
            const drw = Drawings.createDrawing(activeTool, [pt]);
            if (activeTool === 'text' && this.cb.onRequestTextEdit) {
              this.drawings.push(drw);
              this.selectedDrawingId = drw.id;
              this.cb.onRequestTextEdit(this, drw);
            } else {
              this.drawings.push(drw);
              this.selectedDrawingId = drw.id;
            }
            this._afterDrawingCreated(drw);
            return;
          }

          // Brush freehand
          if (activeTool === 'brush') {
            this.draftDrawing = Drawings.createDrawing('brush', [pt]);
            this.dragState = { kind: 'brush' };
            this.render();
            return;
          }

          // Multi-point Path tool
          if (activeTool === 'path') {
            this.draftDrawing = Drawings.createDrawing('path', [pt, { ...pt }]);
            this.draftDrawing._pathMode = true;
            this.render();
            return;
          }

          // Long / Short RR position
          if (activeTool === 'long' || activeTool === 'short') {
            const isLong = activeTool === 'long';
            const tp = isLong ? pt.price * 1.02 : pt.price * 0.98;
            const sl = isLong ? pt.price * 0.99 : pt.price * 1.01;
            this.draftDrawing = Drawings.createDrawing(activeTool, [
              pt,
              { index: pt.index + 16, price: tp },
              { index: pt.index + 16, price: sl }
            ]);
            this.dragState = { kind: 'drawDrag', startX: mx, startY: my };
            this.render();
            return;
          }

          // Standard 2-point tools
          this.draftDrawing = Drawings.createDrawing(activeTool, [pt, { ...pt }]);
          this.dragState = { kind: 'drawDrag', startX: mx, startY: my };
          this.render();
        }
      });

      window.addEventListener('mousemove', (e) => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const coord = this._lastCoord;
        const geom = this._lastGeom || this._getLayoutGeometry();

        if (!this.dragState && mx >= 0 && mx <= this.width && my >= 0 && my <= this.height) {
          this.crosshair = {
            active: true,
            x: mx,
            y: my,
            barIdx: coord ? coord.xToIndex(mx) : null,
            price: coord ? coord.yToPrice(my) : null
          };
          if (coord && this.cb.onCrosshairMove) {
            const bars = this.getVisibleBarsSource();
            const bIdx = Math.max(0, Math.min(bars.length - 1, Math.round(coord.xToIndex(mx))));
            this.cb.onCrosshairMove(this, bars[bIdx]?.time || null);
          }

          // Hover snap preview when drawing tool active
          const activeTool = this.cb.getActiveTool ? this.cb.getActiveTool() : 'crosshair';
          if (activeTool !== 'crosshair' && coord && mx < geom.plotW && my < geom.mainH) {
            const pt = this._getPointerPoint(mx, my);
            if (this.draftDrawing) {
              if (this.draftDrawing._pathMode) {
                const pts = this.draftDrawing.points;
                const prevAnchor = pts[pts.length - 2] || pts[0];
                pts[pts.length - 1] = e.shiftKey
                  ? this._applyShiftConstraint(prevAnchor, pt, 'path', mx, my)
                  : pt;
              } else if (this.draftDrawing.type === 'channel' && this.draftDrawing.points.length >= 2) {
                this.draftDrawing.points[2] = pt;
              } else if (this.draftDrawing._clickMode) {
                this.draftDrawing.points[1] = e.shiftKey
                  ? this._applyShiftConstraint(this.draftDrawing.points[0], pt, this.draftDrawing.type, mx, my)
                  : pt;
              }
            }
          } else {
            this.snapPoint = null;
          }

          // Cursor feedback
          if (mx >= geom.plotW && my < geom.mainH) canvas.style.cursor = 'ns-resize';
          else if (my >= geom.totalH) canvas.style.cursor = 'ew-resize';
          else if (this.replayPickMode) canvas.style.cursor = 'cell';
          else canvas.style.cursor = 'crosshair';

          this.renderHUD();
          this.render();
        }

        if (!this.dragState || !coord) return;

        if (this.dragState.kind === 'pan') {
          const dx = mx - this.dragState.startX;
          this.rightOffset = this.dragState.startOffset - dx / this.barSpacing;
          if (!this.autoScale) {
            const dy = my - this.dragState.startY;
            const span = this.dragState.startMax - this.dragState.startMin;
            const direction = this.invertScale ? -1 : 1;
            const deltaNorm = (dy / Math.max(1, this.dragState.mainH - 12)) * span * direction;
            this.manualMin = this.dragState.startMin + deltaNorm;
            this.manualMax = this.dragState.startMax + deltaNorm;
          }
          this.render();
        } else if (this.dragState.kind === 'yaxis') {
          const dy = my - this.dragState.startY;
          const factor = Math.exp(dy * 0.006);
          const mid = (this.dragState.startMax + this.dragState.startMin) / 2;
          const half = ((this.dragState.startMax - this.dragState.startMin) / 2) * factor;
          this.manualMin = mid - half;
          this.manualMax = mid + half;
          this.render();
        } else if (this.dragState.kind === 'xaxis') {
          const dx = mx - this.dragState.startX;
          this.barSpacing = Math.max(2.2, Math.min(70, this.dragState.startSpacing * Math.exp(-dx * 0.005)));
          this.render();
        } else if (this.dragState.kind === 'tempMeasure' && this.tempMeasure) {
          this.tempMeasure.points[1] = this._getPointerPoint(mx, my);
          this.render();
        } else if (this.dragState.kind === 'brush' && this.draftDrawing) {
          const pt = { index: coord.xToIndex(mx), price: coord.yToPrice(my) };
          const lastPt = this.draftDrawing.points[this.draftDrawing.points.length - 1];
          if (Math.abs(coord.indexToX(lastPt.index) - mx) > 2 || Math.abs(coord.priceToY(lastPt.price) - my) > 2) {
            this.draftDrawing.points.push(pt);
            this.render();
          }
        } else if (this.dragState.kind === 'drawDrag' && this.draftDrawing) {
          const rawPt = this._getPointerPoint(mx, my);
          const pt = e.shiftKey
            ? this._applyShiftConstraint(this.draftDrawing.points[0], rawPt, this.draftDrawing.type, mx, my)
            : rawPt;
          if (this.draftDrawing.type === 'long' || this.draftDrawing.type === 'short') {
            this.draftDrawing.points[1] = { index: Math.max(this.draftDrawing.points[0].index + 4, pt.index), price: pt.price };
            this.draftDrawing.points[2].index = this.draftDrawing.points[1].index;
          } else {
            this.draftDrawing.points[1] = pt;
          }
          this.render();
        } else if (this.dragState.kind === 'dragHandle') {
          const rawPt = this._getPointerPoint(mx, my);
          const drw = this.dragState.drw;
          let pt = rawPt;
          if (e.shiftKey && drw.points.length >= 2) {
            if (drw.type === 'path') {
              const anchorIdx = this.dragState.handleIdx > 0 ? this.dragState.handleIdx - 1 : 1;
              pt = this._applyShiftConstraint(drw.points[anchorIdx], rawPt, 'path', mx, my);
            } else if (this.dragState.handleIdx === 0 || this.dragState.handleIdx === 1) {
              const anchorIdx = this.dragState.handleIdx === 0 ? 1 : 0;
              pt = this._applyShiftConstraint(drw.points[anchorIdx], rawPt, drw.type, mx, my);
            }
          }
          drw.points[this.dragState.handleIdx] = pt;
          if ((drw.type === 'long' || drw.type === 'short') && (this.dragState.handleIdx === 1 || this.dragState.handleIdx === 2)) {
            drw.points[1].index = pt.index;
            drw.points[2].index = pt.index;
          }
          this.render();
        } else if (this.dragState.kind === 'dragDrawing') {
          const curPt = { index: coord.xToIndex(mx), price: coord.yToPrice(my) };
          const dIdx = curPt.index - this.dragState.startPt.index;
          const dPrice = curPt.price - this.dragState.startPt.price;
          this.dragState.drw.points = this.dragState.origPoints.map(p => ({
            index: p.index + dIdx,
            price: p.price + dPrice
          }));
          this.render();
        }
      });

      window.addEventListener('mouseup', (e) => {
        if (!this.dragState) return;
        const ds = this.dragState;
        this.dragState = null;

        if (ds.kind === 'tempMeasure') {
          this.tempMeasure = null;
          this.render();
          return;
        }
        if (ds.kind === 'brush' && this.draftDrawing) {
          if (this.draftDrawing.points.length >= 2) this._commitDraft();
          else { this.draftDrawing = null; this.render(); }
          return;
        }
        if (ds.kind === 'drawDrag' && this.draftDrawing) {
          const rect = canvas.getBoundingClientRect();
          const dist = Math.hypot((e.clientX - rect.left) - ds.startX, (e.clientY - rect.top) - ds.startY);
          if (dist < 6) {
            if (this.draftDrawing.type === 'long' || this.draftDrawing.type === 'short') {
              this._commitDraft();
            } else {
              // Switch to click-move-click mode
              this.draftDrawing._clickMode = true;
            }
          } else {
            if (this.draftDrawing.type === 'channel') {
              // Wait for 3rd click for channel width
              this.draftDrawing.points[2] = { ...this.draftDrawing.points[1] };
              this.render();
            } else {
              this._commitDraft();
            }
          }
        }
        if (ds.kind === 'dragHandle' || ds.kind === 'dragDrawing') {
          if (this.cb.onDrawingsChanged) this.cb.onDrawingsChanged(this);
        }
      });

      canvas.addEventListener('mouseleave', () => {
        this.crosshair.active = false;
        this.snapPoint = null;
        if (this.cb.onCrosshairMove) this.cb.onCrosshairMove(this, null);
        this.renderHUD();
        this.render();
      });

      canvas.addEventListener('dblclick', (e) => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const geom = this._lastGeom || this._getLayoutGeometry();
        if (mx >= geom.plotW) {
          this.autoScale = true;
          this.render();
          return;
        }
        if (my >= geom.totalH) {
          this.resetView();
          return;
        }
        // Double-click text/callout to edit
        if (this.selectedDrawingId) {
          const drw = this.drawings.find(d => d.id === this.selectedDrawingId);
          if (drw && (drw.type === 'text' || drw.type === 'callout' || drw.type === 'hline')) {
            if (this.cb.onRequestTextEdit) this.cb.onRequestTextEdit(this, drw);
          }
        }
      });

      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const coord = this._lastCoord;
        if (!coord) return;
        const geom = this._lastGeom || this._getLayoutGeometry();
        const anchorIdx = coord.xToIndex(mx);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const nextSpacing = Math.max(2.2, Math.min(72, this.barSpacing * factor));
        const barsFromRight = (geom.plotW - mx) / nextSpacing;
        this.barSpacing = nextSpacing;
        this.rightOffset = anchorIdx + barsFromRight - coord.lastIndex;
        this.render();
      }, { passive: false });

      canvas.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (this.cb.onActivate) this.cb.onActivate(this);
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const price = this._lastCoord ? this._lastCoord.yToPrice(my) : null;
        if (this.cb.onContextMenu) {
          this.cb.onContextMenu(this, e.clientX, e.clientY, price, mx, my);
        }
      });
    }

    finishPath() {
      if (!this.draftDrawing || !this.draftDrawing._pathMode) return false;
      if (this.draftDrawing.points.length > 2) {
        this.draftDrawing.points.pop();
        this._commitDraft();
      } else {
        this.draftDrawing = null;
        this.render();
      }
      return true;
    }

    _commitDraft() {
      if (!this.draftDrawing) return;
      const drw = this.draftDrawing;
      delete drw._clickMode;
      delete drw._pathMode;
      this.draftDrawing = null;
      this.pushUndo();
      this.drawings.push(drw);
      this.selectedDrawingId = drw.id;
      if (drw.type === 'callout' && this.cb.onRequestTextEdit) {
        this.cb.onRequestTextEdit(this, drw);
      }
      this._afterDrawingCreated(drw);
    }

    _afterDrawingCreated(drw) {
      this.render();
      if (this.cb.onSelectionChanged) this.cb.onSelectionChanged(this, drw);
      if (this.cb.onDrawingsChanged) this.cb.onDrawingsChanged(this);
      if (this.cb.onDrawingFinished) this.cb.onDrawingFinished(this, drw);
    }

    destroy() {
      if (this.unsubLive) this.unsubLive();
      if (this._resizeObserver) this._resizeObserver.disconnect();
    }
  }

  global.OpenChart = global.OpenChart || {};
  global.OpenChart.ChartPane = ChartPane;
})(window);
