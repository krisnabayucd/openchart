(function (global) {
  'use strict';

  const { Indicators, Datafeed, Drawings, ChartPane } = global.OpenChart;
  const STORAGE_KEY = 'openchart_state_v1';

  const state = {
    layout: '1x1',
    syncCrosshair: true,
    syncTimeframe: false,
    theme: 'dark',
    activeTool: 'crosshair',
    magnet: false,
    stayDraw: false,
    panes: [],
    activePaneIdx: 0,
    drawingsBySymbol: {},
    watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'HYPE', 'AAPL', 'NVDA', 'TSLA', 'EURUSD', 'XAUUSD'],
    watchlistQuotes: {},
    watchlistSort: 'manual',
    alerts: [],
    replayTimer: null,
    replayPlaying: false,
    editingTextTarget: null
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function showToast(msg, type = 'info') {
    const container = $('#toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  function playAlertBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch (_) {}
  }

  function getActivePane() {
    return state.panes[state.activePaneIdx] || state.panes[0];
  }

  function saveState() {
    try {
      for (const p of state.panes) {
        state.drawingsBySymbol[p.symbol] = p.drawings;
      }
      const payload = {
        layout: state.layout,
        syncCrosshair: state.syncCrosshair,
        syncTimeframe: state.syncTimeframe,
        theme: state.theme,
        watchlist: state.watchlist,
        watchlistSort: state.watchlistSort,
        alerts: state.alerts,
        drawingsBySymbol: state.drawingsBySymbol,
        paneConfigs: state.panes.map(p => ({
          symbol: p.symbol,
          timeframe: p.timeframe,
          chartType: p.chartType,
          logScale: p.logScale,
          pctScale: p.pctScale,
          invertScale: p.invertScale,
          indicators: p.indicators
        }))
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function updateTopAndStatusUI() {
    const pane = getActivePane();
    if (!pane) return;

    $('#active-symbol-label').textContent = pane.symbol;
    const dot = $('#active-feed-dot');
    const isLiveFeed = pane.feedSource === 'live' || pane.feedSource === 'hyperliquid';
    dot.className = 'feed-dot ' + (isLiveFeed ? 'live' : 'sim');
    dot.title = pane.feedSource === 'hyperliquid'
      ? 'Live Hyperliquid WebSocket'
      : pane.feedSource === 'live'
        ? 'Live Binance WebSocket'
        : 'Simulated / Local Feed';

    $$('.tf-btn').forEach(b => b.classList.toggle('active', b.dataset.tf === pane.timeframe));

    const typeNames = {
      candles: 'Candles', hollow: 'Hollow', heikin: 'Heikin Ashi',
      bars: 'Bars', line: 'Line', area: 'Area'
    };
    $('#active-chart-type-label').textContent = typeNames[pane.chartType] || 'Candles';
    $$('#menu-chart-type .menu-item').forEach(m => m.classList.toggle('active', m.dataset.chartType === pane.chartType));

    const totalDrw = pane.drawings.length;
    const totalInd = pane.indicators.length;
    $('#indicator-count-pill').textContent = `${totalInd}/∞`;
    $('#status-drawings').textContent = `Drawings: ${totalDrw} / ∞`;
    $('#status-indicators').textContent = `Indicators: ${totalInd} / ∞`;
    $('#obj-unlimited-stat').textContent = `${totalDrw + totalInd} / ∞`;
    $('#sb-obj-count').textContent = String(totalDrw + totalInd);
    $('#sb-alert-count').textContent = String(state.alerts.filter(a => !a.triggered).length);

    const feedLabel = pane.feedSource === 'hyperliquid'
      ? 'Live Hyperliquid WS'
      : pane.feedSource === 'live'
        ? 'Live Binance WS'
        : pane.feedSource === 'csv'
          ? 'Imported CSV'
          : 'Market Engine (Sim)';
    $('#status-feed').textContent = `Feed: ${feedLabel}`;

    $('#btn-undo').disabled = pane.undoStack.length === 0;
    $('#btn-redo').disabled = pane.redoStack.length === 0;

    $('#btn-scale-auto').classList.toggle('active', pane.autoScale);
    $('#btn-scale-log').classList.toggle('active', pane.logScale);
    $('#btn-scale-pct').classList.toggle('active', pane.pctScale);
    $('#btn-scale-invert').classList.toggle('active', pane.invertScale);

    $('#btn-lock-all').classList.toggle('active', pane.lockAllDrawings);
    $('#btn-hide-all').classList.toggle('active', pane.hideAllDrawings);

    renderObjectTree();
    updateDrawingPropsBar();
  }

  function updateDrawingPropsBar() {
    const pane = getActivePane();
    const bar = $('#drawing-props-bar');
    if (!pane || !pane.selectedDrawingId) {
      bar.classList.add('hidden');
      return;
    }
    const drw = pane.drawings.find(d => d.id === pane.selectedDrawingId);
    if (!drw) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    $('#dp-type-label').textContent = Drawings.TOOL_LABELS[drw.type] || drw.type;
    $('#dp-color').value = drw.color || '#50d2c1';
    $('#dp-fill').value = drw.fill || drw.color || '#50d2c1';
    $('#dp-width').value = String(drw.width || 2);
    $('#dp-style').value = drw.style || 'solid';
    $('#dp-lock').textContent = drw.locked ? 'Unlock' : 'Lock';
    $('#dp-edit-text').classList.toggle('hidden', !(drw.type === 'text' || drw.type === 'callout' || drw.type === 'hline'));
  }

  function setActiveTool(tool) {
    state.activeTool = tool;
    $$('.dt-btn[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    const pane = getActivePane();
    if (pane && pane.draftDrawing) {
      pane.draftDrawing = null;
      pane.render();
    }
  }

  function rebuildGrid(layout, savedPaneConfigs) {
    state.layout = layout;
    $('#active-layout-label').textContent = layout;
    $$('#menu-layout .menu-item').forEach(m => m.classList.toggle('active', m.dataset.layout === layout));

    const grid = $('#chart-grid');
    grid.className = `chart-grid layout-${layout}`;

    const needed = layout === '1x1' ? 1 : layout === '2x2' ? 4 : 2;
    const defaultSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'HYPE'];

    // Preserve existing pane configs
    const existingConfigs = state.panes.map(p => ({
      symbol: p.symbol,
      timeframe: p.timeframe,
      chartType: p.chartType,
      logScale: p.logScale,
      pctScale: p.pctScale,
      indicators: p.indicators
    }));

    for (const p of state.panes) {
      state.drawingsBySymbol[p.symbol] = p.drawings;
      p.destroy();
    }
    state.panes = [];
    grid.innerHTML = '';

    for (let i = 0; i < needed; i++) {
      const host = document.createElement('div');
      host.className = 'chart-pane-host' + (i === 0 ? ' active-pane' : '');
      grid.appendChild(host);

      const cfg = (savedPaneConfigs && savedPaneConfigs[i]) || existingConfigs[i] || {
        symbol: defaultSymbols[i % defaultSymbols.length],
        timeframe: '1h',
        chartType: 'candles',
        logScale: false,
        pctScale: false,
        indicators: [
          { id: 'ind_vol_' + i, type: 'volume', period: 20, color: '#1fc79e', visible: true },
          { id: 'ind_ema_' + i, type: 'ema', period: 20, color: '#97fce4', visible: true }
        ]
      };

      const pane = new ChartPane(i, host, {
        getActiveTool: () => state.activeTool,
        isMagnetOn: () => state.magnet,
        getAlerts: (sym) => state.alerts.filter(a => a.symbol === sym),
        onActivate: (p) => {
          if (state.activePaneIdx !== p.id) {
            state.activePaneIdx = p.id;
            state.panes.forEach((x, idx) => x.hostEl.classList.toggle('active-pane', idx === p.id));
            updateTopAndStatusUI();
          }
        },
        onCrosshairMove: (srcPane, time) => {
          if (!state.syncCrosshair) return;
          for (const other of state.panes) {
            if (other !== srcPane) {
              other.syncedTime = time;
              other.render();
            }
          }
        },
        onSelectionChanged: () => {
          updateDrawingPropsBar();
          renderObjectTree();
        },
        onDrawingsChanged: (p) => {
          state.drawingsBySymbol[p.symbol] = p.drawings;
          updateTopAndStatusUI();
          saveState();
        },
        onDrawingFinished: () => {
          if (!state.stayDraw) setActiveTool('crosshair');
        },
        onIndicatorsChanged: () => {
          updateTopAndStatusUI();
          saveState();
        },
        onDataUpdated: () => {
          updateTopAndStatusUI();
        },
        onFeedStatus: () => {
          updateTopAndStatusUI();
        },
        onPriceTick: (sym, price) => {
          checkAlerts(sym, price);
          updateWatchlistPrice(sym, price);
        },
        onRequestTextEdit: (p, drw) => openTextModal(p, drw),
        onReplayCut: (p, idx) => {
          updateReplayStatus(p);
          showToast(`Replay cut set at bar ${idx + 1}/${p.bars.length}`, 'info');
        },
        onContextMenu: (p, cx, cy, price) => openContextMenu(p, cx, cy, price)
      });

      pane.chartType = cfg.chartType || 'candles';
      pane.logScale = !!cfg.logScale;
      pane.pctScale = !!cfg.pctScale;
      pane.invertScale = !!cfg.invertScale;
      pane.indicators = Array.isArray(cfg.indicators) ? cfg.indicators : [];
      pane.drawings = state.drawingsBySymbol[cfg.symbol] ? JSON.parse(JSON.stringify(state.drawingsBySymbol[cfg.symbol])) : [];

      state.panes.push(pane);
      pane.loadSymbol(cfg.symbol, cfg.timeframe, true);
    }

    state.activePaneIdx = 0;
    updateTopAndStatusUI();
    saveState();
  }

  async function switchPaneSymbol(pane, newSymbol) {
    const clean = newSymbol.toUpperCase().trim();
    if (!clean) return;
    state.drawingsBySymbol[pane.symbol] = pane.drawings;
    pane.drawings = state.drawingsBySymbol[clean] ? JSON.parse(JSON.stringify(state.drawingsBySymbol[clean])) : [];
    pane.undoStack = [];
    pane.redoStack = [];
    await pane.loadSymbol(clean, pane.timeframe, true);
    renderWatchlist();
    updateTopAndStatusUI();
    saveState();
  }

  // Watchlist
  function isWatchlistMarker(item) {
    return item && typeof item === 'object' && item.type === 'marker';
  }

  function getWatchlistItemKey(item) {
    return isWatchlistMarker(item) ? `marker:${item.id}` : `symbol:${item}`;
  }

  async function refreshWatchlistQuotes() {
    for (const sym of state.watchlist) {
      if (isWatchlistMarker(sym)) continue;
      if (!state.watchlistQuotes[sym]) {
        const { bars, meta } = await Datafeed.loadBars(sym, '1d');
        if (bars.length >= 2) {
          const last = bars[bars.length - 1].close;
          const prev = bars[bars.length - 2].close;
          state.watchlistQuotes[sym] = {
            price: last,
            pct: ((last - prev) / prev) * 100,
            precision: meta.precision,
            cat: meta.cat
          };
        }
      }
    }
    renderWatchlist();
  }

  function updateWatchlistPrice(sym, price) {
    const q = state.watchlistQuotes[sym];
    if (q) {
      const old = q.price || price;
      const base = old / (1 + (q.pct || 0) / 100);
      q.price = price;
      q.pct = base ? ((price - base) / base) * 100 : 0;
      if (state.watchlistSort !== 'manual') {
        renderWatchlist();
        return;
      }
      const row = document.querySelector(`.wl-row[data-sym="${sym}"]`);
      if (row) {
        row.querySelector('.wl-price').textContent = Datafeed.formatPrice(price, q.precision);
        const chgEl = row.querySelector('.wl-chg');
        chgEl.textContent = `${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(2)}%`;
        chgEl.className = `wl-chg ${q.pct >= 0 ? 'up' : 'dn'}`;
      }
    }
  }

  function updateWatchlistSortButton() {
    const button = $('#wl-sort-btn');
    if (!button) return;
    button.textContent = state.watchlistSort === 'pct-desc'
      ? '% ↓'
      : state.watchlistSort === 'pct-asc'
        ? '% ↑'
        : '%';
    button.title = state.watchlistSort === 'pct-desc'
      ? 'Percentage change: highest first'
      : state.watchlistSort === 'pct-asc'
        ? 'Percentage change: lowest first'
        : 'Sort by percentage change';
  }

  function getSortedWatchlistItems() {
    let symbols = [...state.watchlist];
    if (state.watchlistSort === 'pct-desc' || state.watchlistSort === 'pct-asc') {
      const sorted = [];
      let section = [];
      const sortSection = () => {
        section.sort((a, b) => {
          const pctA = state.watchlistQuotes[a]?.pct || 0;
          const pctB = state.watchlistQuotes[b]?.pct || 0;
          return state.watchlistSort === 'pct-desc' ? pctB - pctA : pctA - pctB;
        });
        sorted.push(...section);
        section = [];
      };
      for (const item of symbols) {
        if (isWatchlistMarker(item)) {
          sortSection();
          sorted.push(item);
        } else {
          section.push(item);
        }
      }
      sortSection();
      symbols = sorted;
    }
    return symbols;
  }

  function renderWatchlist() {
    const list = $('#watchlist-items');
    const activeSym = getActivePane()?.symbol;
    list.innerHTML = '';
    const symbols = getSortedWatchlistItems();
    for (const item of symbols) {
      if (isWatchlistMarker(item)) {
        const row = document.createElement('div');
        row.className = 'wl-row wl-marker-row';
        row.dataset.wlKey = getWatchlistItemKey(item);
        row.draggable = true;
        row.innerHTML = '<span class="wl-marker-label" title="Double-click to rename"></span><span class="wl-marker-line"></span><button class="wl-del" title="Remove marker" aria-label="Remove marker">✕</button>';
        row.querySelector('.wl-marker-label').textContent = item.label || 'MARKER';
        row.addEventListener('click', (e) => {
          if (!e.target.closest('.wl-del')) return;
          state.watchlist = state.watchlist.filter(entry => getWatchlistItemKey(entry) !== row.dataset.wlKey);
          renderWatchlist();
          saveState();
        });
        row.addEventListener('dblclick', (e) => {
          const label = e.target.closest('.wl-marker-label');
          if (!label) return;
          e.preventDefault();
          e.stopPropagation();
          row.draggable = false;
          const input = document.createElement('input');
          input.className = 'wl-marker-input';
          input.value = item.label || 'MARKER';
          input.setAttribute('aria-label', 'Divider marker name');
          label.replaceWith(input);
          input.focus();
          input.select();

          let finished = false;
          const finishRename = (save) => {
            if (finished) return;
            finished = true;
            const name = input.value.trim();
            if (save && name) {
              item.label = name;
              saveState();
            }
            renderWatchlist();
          };
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              finishRename(true);
            } else if (event.key === 'Escape') {
              finishRename(false);
            }
          });
          input.addEventListener('blur', () => finishRename(true));
        });
        addWatchlistDragHandlers(row);
        list.appendChild(row);
        continue;
      }

      const sym = item;
      const meta = Datafeed.getSymbolMeta(sym);
      const q = state.watchlistQuotes[sym] || { price: meta.basePrice, pct: 0, precision: meta.precision };
      const row = document.createElement('div');
      row.className = 'wl-row' + (sym === activeSym ? ' active' : '');
      row.dataset.sym = sym;
      row.dataset.wlKey = getWatchlistItemKey(sym);
      row.draggable = true;
      row.innerHTML = `
        <div>
          <div class="wl-sym">${sym}</div>
          <div class="wl-cat">${meta.cat.toUpperCase()}</div>
        </div>
        <div class="wl-price">${Datafeed.formatPrice(q.price, q.precision)}</div>
        <div class="wl-chg ${q.pct >= 0 ? 'up' : 'dn'}">${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(2)}%</div>
        <button class="wl-del" title="Remove">✕</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.closest('.wl-del')) {
          state.watchlist = state.watchlist.filter(s => s !== sym);
          renderWatchlist();
          saveState();
          return;
        }
        const pane = getActivePane();
        if (pane) switchPaneSymbol(pane, sym);
      });
      addWatchlistDragHandlers(row);
      list.appendChild(row);
    }
    updateWatchlistSortButton();
  }

  function addWatchlistDragHandlers(row) {
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.dataset.wlKey);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      $$('.wl-row').forEach(item => item.classList.remove('drag-over'));
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const draggedKey = e.dataTransfer.getData('text/plain');
      const fromIndex = state.watchlist.findIndex(item => getWatchlistItemKey(item) === draggedKey);
      if (!draggedKey || draggedKey === row.dataset.wlKey || fromIndex < 0) return;
      const [draggedItem] = state.watchlist.splice(fromIndex, 1);
      const toIndex = state.watchlist.findIndex(item => getWatchlistItemKey(item) === row.dataset.wlKey);
      if (toIndex < 0) {
        state.watchlist.splice(fromIndex, 0, draggedItem);
        return;
      }
      state.watchlist.splice(toIndex, 0, draggedItem);
      state.watchlistSort = 'manual';
      updateWatchlistSortButton();
      renderWatchlist();
      saveState();
    });
  }

  // Object Tree
  function renderObjectTree() {
    const pane = getActivePane();
    const list = $('#object-tree-list');
    if (!pane || !list) return;
    list.innerHTML = '';

    if (pane.drawings.length === 0 && pane.indicators.length === 0) {
      list.innerHTML = '<div style="padding:14px;color:var(--text-muted);text-align:center;">No drawings or indicators yet.<br/>Draw freely — 0 limits!</div>';
      return;
    }

    for (let i = pane.drawings.length - 1; i >= 0; i--) {
      const drw = pane.drawings[i];
      const row = document.createElement('div');
      row.className = 'obj-row' + (drw.id === pane.selectedDrawingId ? ' selected' : '');
      const title = Drawings.TOOL_LABELS[drw.type] || drw.type;
      const sub = drw.text ? `: ${drw.text}` : '';
      row.innerHTML = `
        <span class="obj-swatch" style="background:${drw.color}"></span>
        <span class="obj-title">${title}${sub}</span>
        <button class="obj-act vis" title="Show/Hide">${drw.visible ? '👁' : '🚫'}</button>
        <button class="obj-act lck" title="Lock/Unlock">${drw.locked ? '🔒' : '🔓'}</button>
        <button class="obj-act del" title="Delete">✕</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.classList.contains('vis')) {
          drw.visible = !drw.visible;
          pane.render();
          updateTopAndStatusUI();
          saveState();
          return;
        }
        if (e.target.classList.contains('lck')) {
          drw.locked = !drw.locked;
          pane.render();
          updateTopAndStatusUI();
          saveState();
          return;
        }
        if (e.target.classList.contains('del')) {
          pane.pushUndo();
          pane.drawings = pane.drawings.filter(d => d.id !== drw.id);
          if (pane.selectedDrawingId === drw.id) pane.selectedDrawingId = null;
          pane.render();
          updateTopAndStatusUI();
          saveState();
          return;
        }
        pane.selectedDrawingId = drw.id;
        pane.render();
        updateTopAndStatusUI();
      });
      list.appendChild(row);
    }

    for (const ind of pane.indicators) {
      const row = document.createElement('div');
      row.className = 'obj-row';
      row.innerHTML = `
        <span class="obj-swatch" style="background:${ind.color}"></span>
        <span class="obj-title">Indicator: ${ind.type.toUpperCase()} (${ind.period})</span>
        <button class="obj-act vis" title="Show/Hide">${ind.visible ? '👁' : '🚫'}</button>
        <button class="obj-act del" title="Remove">✕</button>
      `;
      row.querySelector('.vis').onclick = () => {
        ind.visible = !ind.visible;
        pane.renderHUD();
        pane.render();
        updateTopAndStatusUI();
        saveState();
      };
      row.querySelector('.del').onclick = () => {
        pane.removeIndicator(ind.id);
        saveState();
      };
      list.appendChild(row);
    }
  }

  // Alerts
  function checkAlerts(symbol, price) {
    let changed = false;
    for (const al of state.alerts) {
      if (al.triggered || al.symbol !== symbol) continue;
      const hit = (al.condition === 'above' && price >= al.price) ||
                  (al.condition === 'below' && price <= al.price);
      if (hit) {
        al.triggered = true;
        al.triggeredAt = new Date().toLocaleTimeString();
        changed = true;
        playAlertBeep();
        showToast(`🔔 ${al.symbol} ${al.condition === 'above' ? 'crossed above' : 'crossed below'} ${al.price}: ${al.message || 'Target hit!'}`, 'success');
      }
    }
    if (changed) {
      renderAlertsList();
      updateTopAndStatusUI();
      saveState();
      const pane = getActivePane();
      if (pane) pane.render();
    }
  }

  function renderAlertsList() {
    const list = $('#alerts-list');
    list.innerHTML = '';
    if (state.alerts.length === 0) {
      list.innerHTML = '<div style="padding:14px;color:var(--text-muted);text-align:center;">No alerts set.<br/>Click Alert or right-click chart.</div>';
      return;
    }
    for (const al of state.alerts) {
      const row = document.createElement('div');
      row.className = 'alert-row' + (al.triggered ? ' triggered' : '');
      row.innerHTML = `
        <div class="alert-top">
          <span>${al.symbol} ${al.condition === 'above' ? '≥' : '≤'} ${al.price}</span>
          <button class="obj-act del" title="Delete">✕</button>
        </div>
        <div class="alert-sub">
          <span>${al.message || 'Price alert'}</span>
          <span>${al.triggered ? '✓ ' + al.triggeredAt : 'Active'}</span>
        </div>
      `;
      row.querySelector('.del').onclick = () => {
        state.alerts = state.alerts.filter(a => a.id !== al.id);
        renderAlertsList();
        updateTopAndStatusUI();
        saveState();
        getActivePane()?.render();
      };
      list.appendChild(row);
    }
  }

  // Modals
  function openSymbolModal() {
    const modal = $('#modal-symbols');
    modal.classList.remove('hidden');
    const input = $('#symbol-search-input');
    input.value = '';
    renderSymbolSearch('', 'all');
    setTimeout(() => input.focus(), 30);
  }

  function renderSymbolSearch(query, cat) {
    const q = (query || '').toUpperCase().trim();
    const list = $('#symbol-results');
    list.innerHTML = '';

    const matches = Datafeed.SYMBOLS.filter(s => {
      if (cat !== 'all' && s.cat !== cat) return false;
      if (!q) return true;
      return s.symbol.includes(q) || s.desc.toUpperCase().includes(q);
    });

    if (q && !matches.some(m => m.symbol === q)) {
      matches.unshift({ symbol: q, desc: 'Load custom symbol ticker', cat: 'custom' });
    }

    for (const m of matches) {
      const row = document.createElement('div');
      row.className = 'sym-res-row';
      row.innerHTML = `
        <div class="sym-res-left">
          <span class="sym-res-ticker">${m.symbol}</span>
          <span class="sym-res-desc">${m.desc}</span>
        </div>
        <span class="sym-res-cat">${m.cat.toUpperCase()}</span>
      `;
      row.onclick = () => {
        const pane = getActivePane();
        if (pane) switchPaneSymbol(pane, m.symbol);
        modalClose('modal-symbols');
      };
      list.appendChild(row);
    }
  }

  function openIndicatorsModal() {
    $('#modal-indicators').classList.remove('hidden');
    $('#indicator-search-input').value = '';
    renderIndicatorsModal('');
  }

  function renderIndicatorsModal(query) {
    const q = (query || '').toLowerCase().trim();
    const catEl = $('#indicator-catalog');
    const actEl = $('#indicator-active-list');
    const pane = getActivePane();

    catEl.innerHTML = '';
    for (const item of Indicators.CATALOG) {
      if (q && !item.name.toLowerCase().includes(q) && !item.fullName.toLowerCase().includes(q) && !item.desc.toLowerCase().includes(q)) continue;
      const row = document.createElement('div');
      row.className = 'ind-cat-item';
      row.innerHTML = `
        <div>
          <div class="ind-cat-name">${item.fullName}</div>
          <div class="ind-cat-sub">${item.pane === 'main' ? 'Overlay' : 'Oscillator / Sub-pane'} — ${item.desc}</div>
        </div>
        <span style="color:var(--accent);font-weight:700;">+ Add</span>
      `;
      row.onclick = () => {
        if (!pane) return;
        pane.addIndicator(item.type);
        renderIndicatorsModal($('#indicator-search-input').value);
        saveState();
      };
      catEl.appendChild(row);
    }

    actEl.innerHTML = '';
    if (!pane || pane.indicators.length === 0) {
      actEl.innerHTML = '<div style="color:var(--text-muted);padding:10px;">No active indicators on this pane.</div>';
      return;
    }

    for (const ind of pane.indicators) {
      const row = document.createElement('div');
      row.className = 'ind-act-item';
      row.innerHTML = `
        <div>
          <div class="ind-cat-name">${ind.type.toUpperCase()}</div>
          <div class="ind-cat-sub">${ind.period > 0 ? 'Period' : 'Session'}</div>
        </div>
        <div class="ind-act-controls">
          ${ind.period > 0 ? `<input type="number" min="1" max="500" value="${ind.period}" title="Period" />` : ''}
          <input type="color" value="${ind.color}" title="Color" />
          <button class="obj-act del" title="Remove">✕</button>
        </div>
      `;
      const numIn = row.querySelector('input[type="number"]');
      if (numIn) {
        numIn.onchange = () => {
          ind.period = Math.max(1, Number(numIn.value) || 14);
          pane.renderHUD();
          pane.render();
          saveState();
        };
      }
      const colIn = row.querySelector('input[type="color"]');
      colIn.oninput = () => {
        ind.color = colIn.value;
        pane.renderHUD();
        pane.render();
        saveState();
      };
      row.querySelector('.del').onclick = () => {
        pane.removeIndicator(ind.id);
        renderIndicatorsModal($('#indicator-search-input').value);
        saveState();
      };
      actEl.appendChild(row);
    }
  }

  function openAlertModal(defaultPrice) {
    const pane = getActivePane();
    if (!pane || pane.bars.length === 0) return;
    const lastPrice = pane.bars[pane.bars.length - 1].close;
    const target = Number.isFinite(defaultPrice) ? defaultPrice : lastPrice;
    $('#alert-symbol').value = pane.symbol;
    $('#alert-price').value = target.toFixed(pane.meta.precision ?? 2);
    $('#alert-condition').value = target >= lastPrice ? 'above' : 'below';
    $('#alert-msg').value = '';
    $('#modal-alert').classList.remove('hidden');
  }

  function openTextModal(pane, drw) {
    state.editingTextTarget = { pane, drw };
    $('#text-edit-input').value = drw.text || '';
    $('#modal-text').classList.remove('hidden');
    setTimeout(() => $('#text-edit-input').focus(), 30);
  }

  function modalClose(id) {
    $(`#${id}`).classList.add('hidden');
  }

  // Context Menu
  let activeCtxMenu = null;
  function closeContextMenu() {
    if (activeCtxMenu) {
      activeCtxMenu.remove();
      activeCtxMenu = null;
    }
  }

  function openContextMenu(pane, x, y, price) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.left = Math.min(window.innerWidth - 205, x) + 'px';
    menu.style.top = Math.min(window.innerHeight - 210, y) + 'px';

    const precision = pane.meta.precision ?? 2;
    const items = [];
    if (Number.isFinite(price)) {
      items.push({ label: `Add Alert at ${price.toFixed(precision)}`, fn: () => openAlertModal(price) });
      items.push({
        label: `Draw H-Line at ${price.toFixed(precision)}`,
        fn: () => {
          pane.pushUndo();
          const drw = Drawings.createDrawing('hline', [{ index: 0, price }]);
          pane.drawings.push(drw);
          pane.selectedDrawingId = drw.id;
          pane.render();
          updateTopAndStatusUI();
          saveState();
        }
      });
    }
    if (pane.selectedDrawingId) {
      const drw = pane.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) {
        items.push({
          label: drw.locked ? 'Unlock Selected Drawing' : 'Lock Selected Drawing',
          fn: () => { drw.locked = !drw.locked; pane.render(); updateTopAndStatusUI(); saveState(); }
        });
        items.push({
          label: 'Delete Selected Drawing',
          fn: () => {
            pane.pushUndo();
            pane.drawings = pane.drawings.filter(d => d.id !== drw.id);
            pane.selectedDrawingId = null;
            pane.render();
            updateTopAndStatusUI();
            saveState();
          }
        });
      }
    }
    items.push({ label: 'Reset Chart View (Alt+R)', fn: () => pane.resetView() });
    items.push({
      label: 'Remove All Drawings',
      fn: () => {
        if (pane.drawings.length === 0) return;
        pane.pushUndo();
        pane.drawings = [];
        pane.selectedDrawingId = null;
        pane.render();
        updateTopAndStatusUI();
        saveState();
      }
    });

    for (const it of items) {
      const btn = document.createElement('button');
      btn.className = 'menu-item';
      btn.textContent = it.label;
      btn.onclick = () => { closeContextMenu(); it.fn(); };
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    activeCtxMenu = menu;
  }

  // Bar Replay
  function updateReplayStatus(pane) {
    if (!pane) return;
    if (pane.replayCutIndex === null) {
      $('#replay-status').textContent = 'Click "Cut Here" & click a candle';
    } else {
      $('#replay-status').textContent = `Bar ${pane.replayCutIndex + 1} / ${pane.bars.length}`;
    }
  }

  function stopReplayPlayback() {
    if (state.replayTimer) {
      clearInterval(state.replayTimer);
      state.replayTimer = null;
    }
    state.replayPlaying = false;
    $('#replay-play').textContent = '▶ Play';
  }

  function toggleReplayMode() {
    const bar = $('#replay-bar');
    const btn = $('#btn-replay');
    const pane = getActivePane();
    if (!pane) return;

    if (bar.classList.contains('hidden')) {
      bar.classList.remove('hidden');
      btn.classList.add('active');
      if (pane.replayCutIndex === null && pane.bars.length > 40) {
        pane.replayCutIndex = Math.max(20, pane.bars.length - 45);
        pane.renderHUD();
        pane.render();
      }
      updateReplayStatus(pane);
    } else {
      stopReplayPlayback();
      pane.replayPickMode = false;
      pane.replayCutIndex = null;
      pane.renderHUD();
      pane.render();
      bar.classList.add('hidden');
      btn.classList.remove('active');
    }
  }

  // Wire UI
  function bindUI() {
    // Dropdowns
    const toggleDrop = (btnId, menuId) => {
      $(btnId).addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = $(menuId);
        const wasHidden = menu.classList.contains('hidden');
        $$('.dropdown-menu').forEach(m => m.classList.add('hidden'));
        if (wasHidden) menu.classList.remove('hidden');
      });
    };
    toggleDrop('#btn-chart-type', '#menu-chart-type');
    toggleDrop('#btn-layout', '#menu-layout');

    window.addEventListener('click', () => {
      $$('.dropdown-menu').forEach(m => m.classList.add('hidden'));
      closeContextMenu();
    });

    // Timeframes
    $$('.tf-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tf = btn.dataset.tf;
        if (state.syncTimeframe) {
          state.panes.forEach(p => p.loadSymbol(p.symbol, tf, true));
        } else {
          const pane = getActivePane();
          if (pane) pane.loadSymbol(pane.symbol, tf, true);
        }
        updateTopAndStatusUI();
        saveState();
      });
    });

    // Chart Style
    $$('#menu-chart-type .menu-item').forEach(item => {
      item.addEventListener('click', () => {
        const pane = getActivePane();
        if (!pane) return;
        pane.chartType = item.dataset.chartType;
        pane.render();
        updateTopAndStatusUI();
        saveState();
      });
    });

    // Layout
    $$('#menu-layout .menu-item[data-layout]').forEach(item => {
      item.addEventListener('click', () => {
        rebuildGrid(item.dataset.layout);
      });
    });
    $('#chk-sync-crosshair').addEventListener('change', (e) => {
      state.syncCrosshair = e.target.checked;
      saveState();
    });
    $('#chk-sync-tf').addEventListener('change', (e) => {
      state.syncTimeframe = e.target.checked;
      saveState();
    });

    // Symbol Search Modal
    $('#btn-symbol-search').addEventListener('click', openSymbolModal);
    $('#symbol-search-input').addEventListener('input', (e) => {
      const cat = $('#symbol-filter-tabs .sf-tab.active')?.dataset.cat || 'all';
      renderSymbolSearch(e.target.value, cat);
    });
    $('#symbol-search-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = e.target.value.trim();
        if (val) {
          const pane = getActivePane();
          if (pane) switchPaneSymbol(pane, val);
          modalClose('modal-symbols');
        }
      }
    });
    $$('#symbol-filter-tabs .sf-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        $$('#symbol-filter-tabs .sf-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderSymbolSearch($('#symbol-search-input').value, tab.dataset.cat);
      });
    });

    // Indicators Modal
    $('#btn-indicators').addEventListener('click', openIndicatorsModal);
    $('#indicator-search-input').addEventListener('input', (e) => renderIndicatorsModal(e.target.value));

    // Alerts Modal
    $('#btn-alert-add').addEventListener('click', () => openAlertModal());
    $('#alert-save-btn').addEventListener('click', () => {
      const sym = $('#alert-symbol').value;
      const condition = $('#alert-condition').value;
      const price = Number($('#alert-price').value);
      const message = $('#alert-msg').value.trim();
      if (!Number.isFinite(price)) return;
      state.alerts.unshift({
        id: 'al_' + Date.now(),
        symbol: sym,
        condition,
        price,
        message,
        triggered: false
      });
      modalClose('modal-alert');
      renderAlertsList();
      updateTopAndStatusUI();
      saveState();
      getActivePane()?.render();
      showToast(`Alert created for ${sym} at ${price}`, 'success');
    });
    $('#btn-clear-alerts').addEventListener('click', () => {
      state.alerts = [];
      renderAlertsList();
      updateTopAndStatusUI();
      saveState();
      getActivePane()?.render();
    });

    // Text Modal
    $('#text-save-btn').addEventListener('click', () => {
      if (state.editingTextTarget) {
        const { pane, drw } = state.editingTextTarget;
        drw.text = $('#text-edit-input').value.trim() || 'Note';
        pane.render();
        updateTopAndStatusUI();
        saveState();
      }
      modalClose('modal-text');
    });

    // Modal close buttons & backdrop click
    $$('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => modalClose(btn.dataset.closeModal));
    });
    $$('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) bd.classList.add('hidden');
      });
    });

    // Left Drawing Tools
    $$('.dt-btn[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => setActiveTool(btn.dataset.tool));
    });
    $('#btn-magnet').addEventListener('click', () => {
      state.magnet = !state.magnet;
      $('#btn-magnet').classList.toggle('active', state.magnet);
    });
    $('#btn-stay-draw').addEventListener('click', () => {
      state.stayDraw = !state.stayDraw;
      $('#btn-stay-draw').classList.toggle('active', state.stayDraw);
    });
    $('#btn-lock-all').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane) return;
      pane.lockAllDrawings = !pane.lockAllDrawings;
      updateTopAndStatusUI();
    });
    $('#btn-hide-all').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane) return;
      pane.hideAllDrawings = !pane.hideAllDrawings;
      pane.render();
      updateTopAndStatusUI();
    });
    $('#btn-clear-drawings').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane || pane.drawings.length === 0) return;
      pane.pushUndo();
      pane.drawings = [];
      pane.selectedDrawingId = null;
      pane.render();
      updateTopAndStatusUI();
      saveState();
      showToast('Cleared drawings on active chart (Ctrl+Z to undo)', 'info');
    });

    // Undo / Redo
    $('#btn-undo').addEventListener('click', () => { getActivePane()?.undo(); updateTopAndStatusUI(); saveState(); });
    $('#btn-redo').addEventListener('click', () => { getActivePane()?.redo(); updateTopAndStatusUI(); saveState(); });

    // Floating Drawing Props Bar
    $('#dp-color').addEventListener('input', (e) => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) { drw.color = e.target.value; pane.render(); renderObjectTree(); saveState(); }
    });
    $('#dp-fill').addEventListener('input', (e) => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) { drw.fill = e.target.value; pane.render(); saveState(); }
    });
    $('#dp-width').addEventListener('change', (e) => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) { drw.width = Number(e.target.value); pane.render(); saveState(); }
    });
    $('#dp-style').addEventListener('change', (e) => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) { drw.style = e.target.value; pane.render(); saveState(); }
    });
    $('#dp-edit-text').addEventListener('click', () => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) openTextModal(pane, drw);
    });
    $('#dp-lock').addEventListener('click', () => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) { drw.locked = !drw.locked; pane.render(); updateTopAndStatusUI(); saveState(); }
    });
    $('#dp-clone').addEventListener('click', () => {
      const pane = getActivePane();
      const drw = pane?.drawings.find(d => d.id === pane.selectedDrawingId);
      if (drw) {
        pane.pushUndo();
        const copy = Drawings.createDrawing(drw.type, drw.points.map(p => ({ index: p.index + 3, price: p.price * 0.997 })), {
          color: drw.color, fill: drw.fill, width: drw.width, style: drw.style, text: drw.text
        });
        pane.drawings.push(copy);
        pane.selectedDrawingId = copy.id;
        pane.render();
        updateTopAndStatusUI();
        saveState();
      }
    });
    $('#dp-delete').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane || !pane.selectedDrawingId) return;
      pane.pushUndo();
      pane.drawings = pane.drawings.filter(d => d.id !== pane.selectedDrawingId);
      pane.selectedDrawingId = null;
      pane.render();
      updateTopAndStatusUI();
      saveState();
    });

    // Replay Controls
    $('#btn-replay').addEventListener('click', toggleReplayMode);
    $('#replay-exit').addEventListener('click', toggleReplayMode);
    $('#replay-pick').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane) return;
      pane.replayPickMode = !pane.replayPickMode;
      $('#replay-pick').classList.toggle('active', pane.replayPickMode);
      showToast('Click any candle on the chart to start replay from there', 'info');
    });
    $('#replay-back').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane || pane.replayCutIndex === null) return;
      pane.replayCutIndex = Math.max(5, pane.replayCutIndex - 1);
      updateReplayStatus(pane);
      pane.renderHUD();
      pane.render();
    });
    $('#replay-fwd').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane || pane.replayCutIndex === null) return;
      if (pane.replayCutIndex < pane.bars.length - 1) {
        pane.replayCutIndex += 1;
        updateReplayStatus(pane);
        pane.renderHUD();
        pane.render();
      } else {
        stopReplayPlayback();
      }
    });
    $('#replay-play').addEventListener('click', () => {
      const pane = getActivePane();
      if (!pane) return;
      if (state.replayPlaying) {
        stopReplayPlayback();
        return;
      }
      state.replayPlaying = true;
      $('#replay-play').textContent = '⏸ Pause';
      const stepMs = Number($('#replay-speed').value) || 200;
      state.replayTimer = setInterval(() => {
        if (pane.replayCutIndex === null || pane.replayCutIndex >= pane.bars.length - 1) {
          stopReplayPlayback();
          return;
        }
        pane.replayCutIndex += 1;
        updateReplayStatus(pane);
        pane.renderHUD();
        pane.render();
      }, stepMs);
    });
    $('#replay-speed').addEventListener('change', () => {
      if (state.replayPlaying) {
        stopReplayPlayback();
        $('#replay-play').click();
      }
    });

    // Right Sidebar Tabs & Watchlist Add
    $$('.sb-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        $$('.sb-tab').forEach(t => t.classList.remove('active'));
        $$('.sb-pane').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        $(`#tab-${tab.dataset.tab}`).classList.add('active');
      });
    });

    $('#wl-add-btn').addEventListener('click', () => {
      const val = $('#wl-add-input').value.toUpperCase().trim();
      if (!val) return;
      if (!state.watchlist.includes(val)) {
        state.watchlist.push(val);
        $('#wl-add-input').value = '';
        refreshWatchlistQuotes();
        saveState();
      }
    });
    $('#wl-add-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('#wl-add-btn').click();
    });
    const watchlistPane = $('#tab-watchlist');
    const watchlistContextMenu = $('#wl-context-menu');
    watchlistPane.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.sb-pane-header, .wl-context-menu')) return;
      e.preventDefault();
      const row = e.target.closest('.wl-row');
      watchlistContextMenu.dataset.targetKey = row ? row.dataset.wlKey : '';
      watchlistContextMenu.classList.remove('hidden');
      const left = Math.min(e.clientX, window.innerWidth - watchlistContextMenu.offsetWidth - 8);
      const top = Math.min(e.clientY, window.innerHeight - watchlistContextMenu.offsetHeight - 8);
      watchlistContextMenu.style.left = `${Math.max(8, left)}px`;
      watchlistContextMenu.style.top = `${Math.max(8, top)}px`;
    });
    $('#wl-add-marker-action').addEventListener('click', () => {
      const targetKey = watchlistContextMenu.dataset.targetKey;
      const visibleItems = getSortedWatchlistItems();
      state.watchlist = visibleItems;
      const targetIndex = targetKey
        ? state.watchlist.findIndex(item => getWatchlistItemKey(item) === targetKey)
        : state.watchlist.length - 1;
      const marker = { type: 'marker', id: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
      state.watchlist.splice(targetIndex >= 0 ? targetIndex + 1 : state.watchlist.length, 0, marker);
      state.watchlistSort = 'manual';
      watchlistContextMenu.classList.add('hidden');
      renderWatchlist();
      saveState();
    });
    document.addEventListener('click', (e) => {
      if (!watchlistContextMenu.contains(e.target)) watchlistContextMenu.classList.add('hidden');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') watchlistContextMenu.classList.add('hidden');
    });
    $('#wl-sort-btn').addEventListener('click', () => {
      state.watchlistSort = state.watchlistSort === 'pct-desc'
        ? 'pct-asc'
        : 'pct-desc';
      renderWatchlist();
      saveState();
    });

    $('#btn-toggle-sidebar').addEventListener('click', () => {
      const sb = $('#right-sidebar');
      sb.classList.toggle('hidden');
      $('#btn-toggle-sidebar').classList.toggle('active', !sb.classList.contains('hidden'));
    });

    // Theme
    $('#btn-theme').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', state.theme);
      state.panes.forEach(p => p.render());
      saveState();
    });

    // Scale Quick Buttons
    $('#btn-scale-auto').addEventListener('click', () => {
      const p = getActivePane();
      if (p) { p.autoScale = !p.autoScale; p.render(); updateTopAndStatusUI(); }
    });
    $('#btn-scale-log').addEventListener('click', () => {
      const p = getActivePane();
      if (p) { p.logScale = !p.logScale; p.autoScale = true; p.render(); updateTopAndStatusUI(); saveState(); }
    });
    $('#btn-scale-pct').addEventListener('click', () => {
      const p = getActivePane();
      if (p) { p.pctScale = !p.pctScale; p.autoScale = true; p.render(); updateTopAndStatusUI(); saveState(); }
    });
    $('#btn-scale-invert').addEventListener('click', () => {
      const p = getActivePane();
      if (p) { p.invertScale = !p.invertScale; p.render(); updateTopAndStatusUI(); saveState(); }
    });
    $('#btn-reset-view').addEventListener('click', () => getActivePane()?.resetView());

    // Snapshot PNG
    $('#btn-snapshot').addEventListener('click', () => {
      const p = getActivePane();
      if (!p) return;
      const url = p.canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `OpenChart_${p.symbol}_${p.timeframe}.png`;
      a.click();
      showToast('Chart PNG snapshot downloaded', 'success');
    });

    // Export Workspace JSON
    $('#btn-export-json').addEventListener('click', () => {
      saveState();
      const raw = localStorage.getItem(STORAGE_KEY) || '{}';
      const blob = new Blob([raw], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `OpenChart_Workspace_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      showToast('Workspace & all drawings exported to JSON', 'success');
    });

    // Import CSV / JSON
    $('#btn-import-csv').addEventListener('click', () => $('#file-import-input').click());
    $('#file-import-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        try {
          const parsed = JSON.parse(text);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          location.reload();
        } catch (_) {
          showToast('Invalid workspace JSON file', 'error');
        }
      } else {
        const bars = Datafeed.parseCSV(text);
        if (bars.length < 2) {
          showToast('Could not parse OHLCV rows from CSV', 'error');
        } else {
          const pane = getActivePane();
          pane?.setCustomBars(bars, file.name.replace(/\.csv$/i, '').toUpperCase());
          showToast(`Imported ${bars.length} bars from ${file.name}`, 'success');
        }
      }
      e.target.value = '';
    });

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSymbolModal();
        return;
      }
      if (inInput) {
        if (e.key === 'Escape') {
          $$('.modal-backdrop').forEach(m => m.classList.add('hidden'));
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        getActivePane()?.undo();
        updateTopAndStatusUI();
        saveState();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        getActivePane()?.redo();
        updateTopAndStatusUI();
        saveState();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const pane = getActivePane();
        if (pane && pane.selectedDrawingId) {
          e.preventDefault();
          pane.pushUndo();
          pane.drawings = pane.drawings.filter(d => d.id !== pane.selectedDrawingId);
          pane.selectedDrawingId = null;
          pane.render();
          updateTopAndStatusUI();
          saveState();
        }
      } else if (e.key === 'Enter') {
        getActivePane()?.finishPath();
      } else if (e.key === 'Escape') {
        $$('.modal-backdrop').forEach(m => m.classList.add('hidden'));
        const pane = getActivePane();
        if (pane && pane.draftDrawing && pane.draftDrawing._pathMode) {
          pane.finishPath();
        }
        setActiveTool('crosshair');
      } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.altKey) {
        $('#btn-magnet').click();
      } else if (e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 't') setActiveTool('trendline');
        else if (k === 'h') setActiveTool('hline');
        else if (k === 'v') setActiveTool('vline');
        else if (k === 'f') setActiveTool('fib');
        else if (k === 'b') setActiveTool('rect');
        else if (k === 'r') getActivePane()?.resetView();
      }
    });
  }

  function startClock() {
    const el = $('#status-clock');
    const tick = () => {
      const now = new Date();
      const offMin = -now.getTimezoneOffset();
      const sign = offMin >= 0 ? '+' : '-';
      const absH = Math.floor(Math.abs(offMin) / 60);
      const absM = Math.abs(offMin) % 60;
      const tz = absM ? `UTC${sign}${absH}:${String(absM).padStart(2, '0')}` : `UTC${sign}${absH}`;
      el.textContent = `${now.toTimeString().slice(0, 8)} (${tz})`;
    };
    tick();
    setInterval(tick, 1000);
  }

  function init() {
    const saved = loadSavedState();
    if (saved) {
      state.theme = saved.theme || 'dark';
      state.syncCrosshair = saved.syncCrosshair !== undefined ? saved.syncCrosshair : true;
      state.syncTimeframe = !!saved.syncTimeframe;
      state.watchlist = Array.isArray(saved.watchlist) && saved.watchlist.length ? saved.watchlist : state.watchlist;
      state.watchlistSort = ['manual', 'pct-desc', 'pct-asc'].includes(saved.watchlistSort)
        ? saved.watchlistSort
        : 'manual';
      state.alerts = Array.isArray(saved.alerts) ? saved.alerts : [];
      state.drawingsBySymbol = saved.drawingsBySymbol || {};
    }

    document.documentElement.setAttribute('data-theme', state.theme);
    $('#chk-sync-crosshair').checked = state.syncCrosshair;
    $('#chk-sync-tf').checked = state.syncTimeframe;

    bindUI();
    rebuildGrid(saved?.layout || '1x1', saved?.paneConfigs);
    refreshWatchlistQuotes();
    renderAlertsList();
    startClock();
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
