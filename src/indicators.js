(function (global) {
  'use strict';

  const CATALOG = [
    { type: 'sma', name: 'SMA', fullName: 'Simple Moving Average', pane: 'main', defaultPeriod: 20, defaultColor: '#50d2c1', desc: 'Overlay trend average' },
    { type: 'ema', name: 'EMA', fullName: 'Exponential Moving Average', pane: 'main', defaultPeriod: 50, defaultColor: '#ff9800', desc: 'Fast-weighted moving average' },
    { type: 'wma', name: 'WMA', fullName: 'Weighted Moving Average', pane: 'main', defaultPeriod: 20, defaultColor: '#ab47bc', desc: 'Linearly weighted average' },
    { type: 'bb', name: 'BB', fullName: 'Bollinger Bands (20, 2)', pane: 'main', defaultPeriod: 20, defaultColor: '#26a69a', desc: 'Volatility envelope (±2σ)' },
    { type: 'vwap', name: 'VWAP', fullName: 'Volume Weighted Average Price', pane: 'main', defaultPeriod: 0, defaultColor: '#e91e63', desc: 'Session volume benchmark' },
    { type: 'supertrend', name: 'Supertrend', fullName: 'Supertrend (10, 3)', pane: 'main', defaultPeriod: 10, defaultColor: '#1fc79e', desc: 'ATR-based trend trailing stop' },
    { type: 'volume', name: 'Volume', fullName: 'Volume Histogram', pane: 'sub', defaultPeriod: 20, defaultColor: '#1fc79e', desc: 'Bar volume + MA' },
    { type: 'rsi', name: 'RSI', fullName: 'Relative Strength Index', pane: 'sub', defaultPeriod: 14, defaultColor: '#97fce4', desc: 'Momentum oscillator (0-100)' },
    { type: 'macd', name: 'MACD', fullName: 'MACD (12, 26, 9)', pane: 'sub', defaultPeriod: 12, defaultColor: '#50d2c1', desc: 'Trend momentum & histogram' },
    { type: 'stoch', name: 'Stoch', fullName: 'Stochastic Oscillator (14, 3)', pane: 'sub', defaultPeriod: 14, defaultColor: '#26c6da', desc: '%K / %D momentum' },
    { type: 'atr', name: 'ATR', fullName: 'Average True Range', pane: 'sub', defaultPeriod: 14, defaultColor: '#ef5350', desc: 'Market volatility measure' }
  ];

  function calcSMA(values, period) {
    const out = new Array(values.length).fill(null);
    if (period <= 0) return out;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function calcEMA(values, period) {
    const out = new Array(values.length).fill(null);
    if (period <= 0 || values.length < period) return out;
    const k = 2 / (period + 1);
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let ema = sum / period;
    out[period - 1] = ema;
    for (let i = period; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function calcWMA(values, period) {
    const out = new Array(values.length).fill(null);
    if (period <= 0) return out;
    const denom = (period * (period + 1)) / 2;
    for (let i = period - 1; i < values.length; i++) {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += values[i - j] * (period - j);
      }
      out[i] = sum / denom;
    }
    return out;
  }

  function calcBB(closes, period, mult) {
    const mid = calcSMA(closes, period);
    const upper = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
      const m = mid[i];
      let sq = 0;
      for (let j = 0; j < period; j++) {
        const d = closes[i - j] - m;
        sq += d * d;
      }
      const sd = Math.sqrt(sq / period);
      upper[i] = m + mult * sd;
      lower[i] = m - mult * sd;
    }
    return { mid, upper, lower };
  }

  function calcVWAP(bars) {
    const out = new Array(bars.length).fill(null);
    let cumPV = 0;
    let cumV = 0;
    let lastDay = -1;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const day = Math.floor(b.time / 86400000);
      if (day !== lastDay) {
        cumPV = 0;
        cumV = 0;
        lastDay = day;
      }
      const typical = (b.high + b.low + b.close) / 3;
      const vol = Math.max(b.volume || 1, 1);
      cumPV += typical * vol;
      cumV += vol;
      out[i] = cumPV / cumV;
    }
    return out;
  }

  function calcATR(bars, period) {
    const tr = new Array(bars.length).fill(0);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (i === 0) {
        tr[i] = b.high - b.low;
      } else {
        const prevC = bars[i - 1].close;
        tr[i] = Math.max(b.high - b.low, Math.abs(b.high - prevC), Math.abs(b.low - prevC));
      }
    }
    const out = new Array(bars.length).fill(null);
    if (bars.length < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += tr[i];
    let atr = sum / period;
    out[period - 1] = atr;
    for (let i = period; i < bars.length; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
    return out;
  }

  function calcSupertrend(bars, period, mult) {
    const atr = calcATR(bars, period);
    const line = new Array(bars.length).fill(null);
    const dir = new Array(bars.length).fill(1);
    let upperBand = 0;
    let lowerBand = 0;
    let prevDir = 1;

    for (let i = 0; i < bars.length; i++) {
      if (atr[i] === null) continue;
      const hl2 = (bars[i].high + bars[i].low) / 2;
      const basicUpper = hl2 + mult * atr[i];
      const basicLower = hl2 - mult * atr[i];

      if (i === period - 1) {
        upperBand = basicUpper;
        lowerBand = basicLower;
      } else {
        const prevClose = bars[i - 1].close;
        upperBand = basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
        lowerBand = basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;
      }

      let curDir = prevDir;
      if (prevDir === 1 && bars[i].close < lowerBand) curDir = -1;
      else if (prevDir === -1 && bars[i].close > upperBand) curDir = 1;

      dir[i] = curDir;
      line[i] = curDir === 1 ? lowerBand : upperBand;
      prevDir = curDir;
    }
    return { line, dir };
  }

  function calcRSI(closes, period) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const chg = closes[i] - closes[i - 1];
      if (chg >= 0) gainSum += chg;
      else lossSum -= chg;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    for (let i = period + 1; i < closes.length; i++) {
      const chg = closes[i] - closes[i - 1];
      const gain = chg > 0 ? chg : 0;
      const loss = chg < 0 ? -chg : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function calcMACD(closes, fast = 12, slow = 26, signalP = 9) {
    const emaFast = calcEMA(closes, fast);
    const emaSlow = calcEMA(closes, slow);
    const macd = new Array(closes.length).fill(null);
    for (let i = 0; i < closes.length; i++) {
      if (emaFast[i] !== null && emaSlow[i] !== null) {
        macd[i] = emaFast[i] - emaSlow[i];
      }
    }
    // Signal EMA over non-null MACD values
    const validStart = macd.findIndex(v => v !== null);
    const signal = new Array(closes.length).fill(null);
    const hist = new Array(closes.length).fill(null);
    if (validStart !== -1 && closes.length - validStart >= signalP) {
      const slice = macd.slice(validStart);
      const sigSlice = calcEMA(slice, signalP);
      for (let i = 0; i < sigSlice.length; i++) {
        const idx = validStart + i;
        signal[idx] = sigSlice[i];
        if (sigSlice[i] !== null && macd[idx] !== null) {
          hist[idx] = macd[idx] - sigSlice[i];
        }
      }
    }
    return { macd, signal, hist };
  }

  function calcStoch(bars, period = 14, smooth = 3) {
    const kArr = new Array(bars.length).fill(null);
    for (let i = period - 1; i < bars.length; i++) {
      let hh = -Infinity;
      let ll = Infinity;
      for (let j = 0; j < period; j++) {
        hh = Math.max(hh, bars[i - j].high);
        ll = Math.min(ll, bars[i - j].low);
      }
      const denom = hh - ll;
      kArr[i] = denom === 0 ? 50 : ((bars[i].close - ll) / denom) * 100;
    }
    const dArr = new Array(bars.length).fill(null);
    for (let i = period - 1 + smooth - 1; i < bars.length; i++) {
      let sum = 0;
      let ok = true;
      for (let j = 0; j < smooth; j++) {
        if (kArr[i - j] === null) { ok = false; break; }
        sum += kArr[i - j];
      }
      if (ok) dArr[i] = sum / smooth;
    }
    return { k: kArr, d: dArr };
  }

  function computeIndicator(ind, bars) {
    const closes = bars.map(b => b.close);
    const p = Math.max(1, Number(ind.period) || 14);
    switch (ind.type) {
      case 'sma':
        return { series: [{ key: 'sma', values: calcSMA(closes, p), color: ind.color }] };
      case 'ema':
        return { series: [{ key: 'ema', values: calcEMA(closes, p), color: ind.color }] };
      case 'wma':
        return { series: [{ key: 'wma', values: calcWMA(closes, p), color: ind.color }] };
      case 'bb': {
        const bb = calcBB(closes, p, 2);
        return {
          series: [
            { key: 'upper', values: bb.upper, color: ind.color, alpha: 0.85 },
            { key: 'mid', values: bb.mid, color: '#ff9800', alpha: 0.9 },
            { key: 'lower', values: bb.lower, color: ind.color, alpha: 0.85 }
          ],
          bandFill: [0, 2]
        };
      }
      case 'vwap':
        return { series: [{ key: 'vwap', values: calcVWAP(bars), color: ind.color }] };
      case 'supertrend': {
        const st = calcSupertrend(bars, p, 3);
        return { supertrend: st };
      }
      case 'volume': {
        const vols = bars.map(b => b.volume || 0);
        const vma = calcSMA(vols, p);
        return { volumes: vols, vma };
      }
      case 'rsi':
        return {
          series: [{ key: 'rsi', values: calcRSI(closes, p), color: ind.color }],
          bounds: [0, 100],
          refLines: [70, 50, 30]
        };
      case 'macd': {
        const fast = p;
        const slow = Math.max(fast + 4, Math.round(fast * 2.16));
        const m = calcMACD(closes, fast, slow, 9);
        return {
          series: [
            { key: 'macd', values: m.macd, color: ind.color },
            { key: 'signal', values: m.signal, color: '#ff9800' }
          ],
          hist: m.hist,
          refLines: [0]
        };
      }
      case 'stoch': {
        const st = calcStoch(bars, p, 3);
        return {
          series: [
            { key: '%K', values: st.k, color: ind.color },
            { key: '%D', values: st.d, color: '#ff9800' }
          ],
          bounds: [0, 100],
          refLines: [80, 50, 20]
        };
      }
      case 'atr':
        return { series: [{ key: 'atr', values: calcATR(bars, p), color: ind.color }] };
      default:
        return { series: [] };
    }
  }

  global.OpenChart = global.OpenChart || {};
  global.OpenChart.Indicators = {
    CATALOG,
    computeIndicator
  };
})(window);
