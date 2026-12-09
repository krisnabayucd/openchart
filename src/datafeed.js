(function (global) {
  'use strict';

  const SYMBOLS = [
    { symbol: 'BTCUSDT', desc: 'Bitcoin / TetherUS', cat: 'crypto', basePrice: 94200, vol: 0.011, precision: 2 },
    { symbol: 'ETHUSDT', desc: 'Ethereum / TetherUS', cat: 'crypto', basePrice: 3480, vol: 0.014, precision: 2 },
    { symbol: 'SOLUSDT', desc: 'Solana / TetherUS', cat: 'crypto', basePrice: 224, vol: 0.021, precision: 2 },
    { symbol: 'HYPE', desc: 'Hyperliquid / USD (Perp)', cat: 'hyperliquid', hlCoin: 'HYPE', basePrice: 26.5, vol: 0.026, precision: 3 },
    { symbol: 'HYPE-SPOT', desc: 'Hyperliquid / USDC (Spot @107)', cat: 'hyperliquid', hlCoin: '@107', basePrice: 26.5, vol: 0.026, precision: 3 },
    { symbol: 'PURR', desc: 'Purr / USDC (Hyperliquid Spot)', cat: 'hyperliquid', hlCoin: 'PURR/USDC', basePrice: 0.32, vol: 0.032, precision: 5 },
    { symbol: 'SUIUSDT', desc: 'Sui / TetherUS', cat: 'crypto', basePrice: 4.12, vol: 0.024, precision: 4 },
    { symbol: 'BNBUSDT', desc: 'BNB / TetherUS', cat: 'crypto', basePrice: 685, vol: 0.013, precision: 2 },
    { symbol: 'XRPUSDT', desc: 'XRP / TetherUS', cat: 'crypto', basePrice: 2.38, vol: 0.022, precision: 4 },
    { symbol: 'DOGEUSDT', desc: 'Dogecoin / TetherUS', cat: 'crypto', basePrice: 0.415, vol: 0.025, precision: 5 },
    { symbol: 'PEPEUSDT', desc: 'Pepe / TetherUS', cat: 'crypto', basePrice: 0.0000215, vol: 0.03, precision: 8 },
    { symbol: 'AVAXUSDT', desc: 'Avalanche / TetherUS', cat: 'crypto', basePrice: 48.2, vol: 0.02, precision: 2 },
    { symbol: 'ADAUSDT', desc: 'Cardano / TetherUS', cat: 'crypto', basePrice: 1.14, vol: 0.021, precision: 4 },
    { symbol: 'LINKUSDT', desc: 'Chainlink / TetherUS', cat: 'crypto', basePrice: 24.5, vol: 0.02, precision: 3 },
    { symbol: 'AAPL', desc: 'Apple Inc. — NASDAQ', cat: 'stocks', basePrice: 242.5, vol: 0.008, precision: 2 },
    { symbol: 'NVDA', desc: 'NVIDIA Corp. — NASDAQ', cat: 'stocks', basePrice: 141.8, vol: 0.015, precision: 2 },
    { symbol: 'TSLA', desc: 'Tesla Inc. — NASDAQ', cat: 'stocks', basePrice: 388.4, vol: 0.018, precision: 2 },
    { symbol: 'MSFT', desc: 'Microsoft Corp. — NASDAQ', cat: 'stocks', basePrice: 446.2, vol: 0.007, precision: 2 },
    { symbol: 'SPY', desc: 'SPDR S&P 500 ETF', cat: 'stocks', basePrice: 606.8, vol: 0.005, precision: 2 },
    { symbol: 'QQQ', desc: 'Invesco QQQ Trust', cat: 'stocks', basePrice: 524.1, vol: 0.007, precision: 2 },
    { symbol: 'EURUSD', desc: 'Euro / US Dollar', cat: 'forex', basePrice: 1.0584, vol: 0.0025, precision: 5 },
    { symbol: 'GBPUSD', desc: 'British Pound / US Dollar', cat: 'forex', basePrice: 1.2742, vol: 0.0028, precision: 5 },
    { symbol: 'USDJPY', desc: 'US Dollar / Japanese Yen', cat: 'forex', basePrice: 150.12, vol: 0.0032, precision: 3 },
    { symbol: 'XAUUSD', desc: 'Gold Spot / US Dollar', cat: 'forex', basePrice: 2648.5, vol: 0.0055, precision: 2 },
    { symbol: 'XAGUSD', desc: 'Silver Spot / US Dollar', cat: 'forex', basePrice: 31.18, vol: 0.011, precision: 3 }
  ];

  const TF_MS = {
    '1m': 60 * 1000,
    '5m': 5 * 60 * 1000,
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '4h': 4 * 60 * 60 * 1000,
    '1d': 24 * 60 * 60 * 1000,
    '1w': 7 * 24 * 60 * 60 * 1000,
    '1M': 30.4375 * 24 * 60 * 60 * 1000
  };

  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function makeRng(seed) {
    let s = seed || 123456789;
    return function () {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function getSymbolMeta(symbol) {
    const clean = (symbol || 'BTCUSDT').toUpperCase().trim();
    const found = SYMBOLS.find(s => s.symbol === clean);
    if (found) return found;

    // Hyperliquid aliases (HYPE, HYPEUSD, HYPEUSDT, HYPE-PERP, HL:BTC, @107, etc.)
    if (clean === 'HYPEUSD' || clean === 'HYPEUSDT' || clean === 'HYPE-PERP' || clean === 'HYPE-USD') {
      return { symbol: clean, desc: 'Hyperliquid / USD (Perp)', cat: 'hyperliquid', hlCoin: 'HYPE', basePrice: 26.5, vol: 0.026, precision: 3 };
    }
    if (clean.startsWith('HL:') || clean.startsWith('@') || clean.endsWith('-PERP') || clean.endsWith('-SPOT')) {
      const hlCoin = clean.replace(/^HL:/, '').replace(/-PERP$/, '').replace(/-SPOT$/, '');
      return { symbol: clean, desc: clean + ' — Hyperliquid', cat: 'hyperliquid', hlCoin, basePrice: 10 + (hashSeed(clean) % 200), vol: 0.022, precision: 3 };
    }

    const isCrypto = clean.endsWith('USDT') || clean.endsWith('USD') || clean.endsWith('BTC');
    const hlFallbackCoin = clean.replace(/(USDT|USDC|USD)$/, '');
    return {
      symbol: clean,
      desc: clean + ' Custom Ticker',
      cat: isCrypto ? 'crypto' : 'custom',
      hlCoin: hlFallbackCoin || clean,
      basePrice: 100 + (hashSeed(clean) % 400),
      vol: 0.012,
      precision: 2
    };
  }

  function inferPrecision(bars, fallback = 2) {
    if (!bars || bars.length === 0) return fallback;
    const p = bars[bars.length - 1].close;
    if (p >= 1000) return 2;
    if (p >= 10) return 3;
    if (p >= 1) return 4;
    if (p >= 0.01) return 5;
    return 7;
  }

  function getTfMs(tf) {
    return TF_MS[tf] || TF_MS['1h'];
  }

  function getTfStartTime(tf, time) {
    if (tf === '1M') {
      const date = new Date(time);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    }
    const step = getTfMs(tf);
    return Math.floor(time / step) * step;
  }

  function generateSimulatedBars(symbol, tf, count = 420) {
    const meta = getSymbolMeta(symbol);
    const step = getTfMs(tf);
    const now = Date.now();
    const lastBarTime = getTfStartTime(tf, now);
    const lastBarDate = new Date(lastBarTime);
    const rng = makeRng(hashSeed(meta.symbol + ':' + tf));

    const tfScale = Math.sqrt(step / TF_MS['1h']);
    const sigma = meta.vol * Math.max(0.22, Math.min(3.5, tfScale));

    // Walk backward in relative multipliers then rescale so latest price ~ basePrice
    const bars = [];
    let price = meta.basePrice * (0.85 + rng() * 0.3);
    let trend = (rng() - 0.48) * 0.002;
    let volRegime = 1;

    for (let i = 0; i < count; i++) {
      if (i % 35 === 0) {
        trend = (rng() - 0.48) * 0.0032;
        volRegime = 0.65 + rng() * 1.1;
      }
      // Box-Muller approx via sum of 3 uniforms
      const n = (rng() + rng() + rng() - 1.5) * 1.15;
      const ret = trend + n * sigma * volRegime;
      const open = price;
      const close = Math.max(meta.basePrice * 0.05, open * (1 + ret));
      const wickUp = Math.abs((rng() + rng()) * 0.5) * sigma * volRegime * open;
      const wickDn = Math.abs((rng() + rng()) * 0.5) * sigma * volRegime * open;
      const high = Math.max(open, close) + wickUp;
      const low = Math.max(meta.basePrice * 0.02, Math.min(open, close) - wickDn);
      const volume = Math.round((400 + rng() * 2400) * (1 + Math.abs(ret) * 45) * volRegime);

      const time = tf === '1M'
        ? Date.UTC(lastBarDate.getUTCFullYear(), lastBarDate.getUTCMonth() - (count - 1 - i), 1)
        : lastBarTime - (count - 1 - i) * step;
      bars.push({ time, open, high, low, close, volume });
      price = close;
    }

    // Smoothly normalize prices around meta.basePrice at end
    const factor = meta.basePrice / bars[bars.length - 1].close;
    for (const b of bars) {
      b.open *= factor;
      b.high *= factor;
      b.low *= factor;
      b.close *= factor;
    }
    return bars;
  }

  async function fetchBinanceBars(symbol, tf, limit = 500) {
    const intervalMap = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w', '1M': '1M' };
    const interval = intervalMap[tf] || '1h';
    const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const raw = await res.json();
      if (!Array.isArray(raw) || raw.length === 0) throw new Error('Empty');
      return raw.map(k => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5])
      }));
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function fetchHyperliquidCandleRequest(coin, tf, count = 450) {
    const step = getTfMs(tf);
    const endTime = Date.now();
    const startTime = endTime - count * step;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch('https://api.hyperliquid.xyz/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'candleSnapshot',
          req: { coin, interval: tf, startTime, endTime }
        }),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HL HTTP ' + res.status);
      const raw = await res.json();
      if (!Array.isArray(raw) || raw.length === 0) throw new Error('HL Empty');
      const bars = raw.map(k => ({
        time: Number(k.t),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v)
      })).sort((a, b) => a.time - b.time);
      return { bars, hlCoin: coin };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function fetchHyperliquidBars(hlCoin, tf, count = 450) {
    try {
      return await fetchHyperliquidCandleRequest(hlCoin, tf, count);
    } catch (err) {
      if (hlCoin === 'HYPE') {
        return await fetchHyperliquidCandleRequest('@107', tf, count);
      }
      throw err;
    }
  }

  async function loadBars(symbol, tf) {
    const baseMeta = getSymbolMeta(symbol);
    const meta = { ...baseMeta };
    if (navigator.onLine !== false) {
      if (meta.cat === 'hyperliquid') {
        try {
          const { bars, hlCoin } = await fetchHyperliquidBars(meta.hlCoin || meta.symbol, tf, 450);
          meta.hlCoin = hlCoin;
          meta.precision = baseMeta.precision ?? inferPrecision(bars, 3);
          return { bars, source: 'hyperliquid', meta };
        } catch (_) {}
      } else if (meta.cat === 'crypto') {
        try {
          const bars = await fetchBinanceBars(meta.symbol, tf, 500);
          return { bars, source: 'live', meta };
        } catch (_) {
          if (meta.hlCoin) {
            try {
              const { bars, hlCoin } = await fetchHyperliquidBars(meta.hlCoin, tf, 450);
              meta.hlCoin = hlCoin;
              meta.precision = inferPrecision(bars, 3);
              return { bars, source: 'hyperliquid', meta };
            } catch (_) {}
          }
        }
      } else if (meta.cat === 'custom') {
        try {
          const { bars, hlCoin } = await fetchHyperliquidBars(meta.hlCoin || meta.symbol, tf, 450);
          meta.hlCoin = hlCoin;
          meta.precision = inferPrecision(bars, 3);
          return { bars, source: 'hyperliquid', meta };
        } catch (_) {}
      }
    }
    const bars = generateSimulatedBars(meta.symbol, tf, 450);
    return { bars, source: 'sim', meta };
  }

  function subscribeLive(symbol, tf, sourceHint, onBarUpdate, onStatus, metaOverride) {
    const meta = metaOverride || getSymbolMeta(symbol);
    let closed = false;
    let ws = null;
    let simTimer = null;

    function startSimFallback() {
      if (closed) return;
      if (onStatus) onStatus('sim');
      const step = getTfMs(tf);
      simTimer = setInterval(() => {
        if (closed) return;
        onBarUpdate({ type: 'sim-tick', step, vol: meta.vol || 0.015 });
      }, 900);
    }

    if (sourceHint === 'hyperliquid') {
      try {
        const hlCoin = meta.hlCoin || meta.symbol;
        ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
        ws.onopen = () => {
          if (closed) return;
          ws.send(JSON.stringify({
            method: 'subscribe',
            subscription: { type: 'candle', coin: hlCoin, interval: tf }
          }));
          if (onStatus) onStatus('hyperliquid');
        };
        ws.onmessage = (ev) => {
          if (closed) return;
          try {
            const msg = JSON.parse(ev.data);
            if (!msg || msg.channel !== 'candle' || !msg.data) return;
            const items = Array.isArray(msg.data) ? msg.data : [msg.data];
            for (const k of items) {
              if (!k || k.t === undefined) continue;
              onBarUpdate({
                type: 'bar',
                bar: {
                  time: Number(k.t),
                  open: Number(k.o),
                  high: Number(k.h),
                  low: Number(k.l),
                  close: Number(k.c),
                  volume: Number(k.v)
                }
              });
            }
          } catch (_) {}
        };
        ws.onerror = () => {
          if (ws) { try { ws.close(); } catch (_) {} }
          startSimFallback();
        };
        ws.onclose = () => {
          if (!closed && !simTimer) startSimFallback();
        };
      } catch (_) {
        startSimFallback();
      }
    } else if (sourceHint === 'live' && meta.cat === 'crypto') {
      try {
        const streamSym = meta.symbol.toLowerCase();
        const interval = tf;
        ws = new WebSocket(`wss://stream.binance.com:9443/ws/${streamSym}@kline_${interval}`);
        ws.onopen = () => {
          if (!closed && onStatus) onStatus('live');
        };
        ws.onmessage = (ev) => {
          if (closed) return;
          try {
            const msg = JSON.parse(ev.data);
            const k = msg && msg.k;
            if (!k) return;
            onBarUpdate({
              type: 'bar',
              bar: {
                time: Number(k.t),
                open: Number(k.o),
                high: Number(k.h),
                low: Number(k.l),
                close: Number(k.c),
                volume: Number(k.v)
              }
            });
          } catch (_) {}
        };
        ws.onerror = () => {
          if (ws) { try { ws.close(); } catch (_) {} }
          startSimFallback();
        };
        ws.onclose = () => {
          if (!closed && !simTimer) startSimFallback();
        };
      } catch (_) {
        startSimFallback();
      }
    } else {
      startSimFallback();
    }

    return () => {
      closed = true;
      if (ws) { try { ws.close(); } catch (_) {} }
      if (simTimer) clearInterval(simTimer);
    };
  }

  function toHeikinAshi(bars) {
    const out = [];
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const haClose = (b.open + b.high + b.low + b.close) / 4;
      const haOpen = i === 0 ? (b.open + b.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
      const haHigh = Math.max(b.high, haOpen, haClose);
      const haLow = Math.min(b.low, haOpen, haClose);
      out.push({
        time: b.time,
        open: haOpen,
        high: haHigh,
        low: haLow,
        close: haClose,
        volume: b.volume
      });
    }
    return out;
  }

  function parseCSV(text) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const header = lines[0].toLowerCase().split(',').map(s => s.trim());
    const idxTime = header.findIndex(h => h.includes('time') || h.includes('date'));
    const idxO = header.findIndex(h => h === 'open' || h === 'o');
    const idxH = header.findIndex(h => h === 'high' || h === 'h');
    const idxL = header.findIndex(h => h === 'low' || h === 'l');
    const idxC = header.findIndex(h => h === 'close' || h === 'c');
    const idxV = header.findIndex(h => h.includes('vol'));

    const bars = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map(s => s.trim());
      if (cols.length < 4) continue;
      let t = idxTime >= 0 ? cols[idxTime] : String(i);
      let timeMs = Number(t);
      if (!Number.isFinite(timeMs)) {
        timeMs = Date.parse(t);
      } else if (timeMs < 1e12) {
        timeMs *= 1000;
      }
      if (!Number.isFinite(timeMs)) continue;
      const open = Number(cols[idxO >= 0 ? idxO : 1]);
      const high = Number(cols[idxH >= 0 ? idxH : 2]);
      const low = Number(cols[idxL >= 0 ? idxL : 3]);
      const close = Number(cols[idxC >= 0 ? idxC : 4]);
      const volume = idxV >= 0 ? Number(cols[idxV]) || 0 : 1000;
      if ([open, high, low, close].every(Number.isFinite)) {
        bars.push({ time: timeMs, open, high, low, close, volume });
      }
    }
    bars.sort((a, b) => a.time - b.time);
    return bars;
  }

  function formatPrice(price, precision = 2) {
    if (!Number.isFinite(price)) return '—';
    let p = precision;
    if (p === undefined || p === null) {
      if (Math.abs(price) >= 1000) p = 2;
      else if (Math.abs(price) >= 10) p = 2;
      else if (Math.abs(price) >= 1) p = 4;
      else p = 5;
    }
    return price.toFixed(p);
  }

  global.OpenChart = global.OpenChart || {};
  global.OpenChart.Datafeed = {
    SYMBOLS,
    TF_MS,
    getSymbolMeta,
    getTfMs,
    getTfStartTime,
    loadBars,
    subscribeLive,
    toHeikinAshi,
    parseCSV,
    formatPrice
  };
})(window);
