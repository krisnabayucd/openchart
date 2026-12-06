(function (global) {
  'use strict';

  const FIB_LEVELS = [
    { ratio: 0, color: '#787b86' },
    { ratio: 0.236, color: '#f44336' },
    { ratio: 0.382, color: '#ff9800' },
    { ratio: 0.5, color: '#4caf50' },
    { ratio: 0.618, color: '#00bcd4' },
    { ratio: 0.786, color: '#2962ff' },
    { ratio: 1, color: '#787b86' },
    { ratio: 1.618, color: '#ab47bc' }
  ];

  const TOOL_LABELS = {
    trendline: 'Trend Line',
    ray: 'Ray',
    extended: 'Extended Line',
    hline: 'Horizontal Line',
    hray: 'Horizontal Ray',
    vline: 'Vertical Line',
    channel: 'Parallel Channel',
    path: 'Path',
    fib: 'Fib Retracement',
    rect: 'Rectangle',
    pricerange: 'Price Range',
    daterange: 'Date Range',
    measure: 'Date & Price Range',
    long: 'Long Position',
    short: 'Short Position',
    brush: 'Brush',
    text: 'Text Note',
    callout: 'Price Callout'
  };

  let uidCounter = 1;
  function makeId() {
    return 'drw_' + Date.now().toString(36) + '_' + (uidCounter++);
  }

  function createDrawing(type, points, extra = {}) {
    const defaults = {
      id: makeId(),
      type,
      points: points.map(p => ({ index: p.index, price: p.price })),
      color: extra.color || (type === 'long' ? '#1fc79e' : type === 'short' ? '#ed4e66' : '#50d2c1'),
      fill: extra.fill || '#50d2c1',
      width: extra.width || 2,
      style: extra.style || 'solid',
      locked: false,
      visible: true,
      text: extra.text || (type === 'text' ? 'Note' : type === 'callout' ? 'Callout' : ''),
      createdAt: Date.now()
    };
    return defaults;
  }

  function hexToRgba(hex, alpha) {
    if (!hex || hex[0] !== '#') return `rgba(80, 210, 193, ${alpha})`;
    let h = hex.slice(1);
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const num = parseInt(h, 16);
    if (Number.isNaN(num)) return `rgba(80, 210, 193, ${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function applyLineDash(ctx, style) {
    if (style === 'dashed') ctx.setLineDash([7, 5]);
    else if (style === 'dotted') ctx.setLineDash([2, 4]);
    else ctx.setLineDash([]);
  }

  function distPointToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function distPointToLine(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len === 0) return Math.hypot(px - x1, py - y1);
    return Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len;
  }

  function extendRayToRect(x1, y1, x2, y2, w, h, bothWays) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { ax: x1, ay: y1, bx: x2, by: y2 };
    const diag = Math.hypot(w, h) * 2.5;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    return {
      ax: bothWays ? x1 - ux * diag : x1,
      ay: bothWays ? y1 - uy * diag : y1,
      bx: x1 + ux * diag,
      by: y1 + uy * diag
    };
  }

  function snapToOHLC(bars, rawIdx, rawPrice, yToPrice, priceToY, y) {
    const idx = Math.round(rawIdx);
    if (idx < 0 || idx >= bars.length) return { index: rawIdx, price: rawPrice, snapped: false };
    const bar = bars[idx];
    const candidates = [bar.open, bar.high, bar.low, bar.close];
    let bestPrice = rawPrice;
    let bestDist = Infinity;
    for (const c of candidates) {
      const cy = priceToY(c);
      const d = Math.abs(cy - y);
      if (d < bestDist) {
        bestDist = d;
        bestPrice = c;
      }
    }
    if (bestDist <= 28) {
      return { index: idx, price: bestPrice, snapped: true };
    }
    return { index: idx, price: rawPrice, snapped: false };
  }

  function getHandles(drw, coord) {
    if (!drw.points || drw.points.length === 0) return [];
    if (drw.type === 'brush') {
      const first = drw.points[0];
      const last = drw.points[drw.points.length - 1];
      return [
        { ptIdx: 0, x: coord.indexToX(first.index), y: coord.priceToY(first.price) },
        { ptIdx: drw.points.length - 1, x: coord.indexToX(last.index), y: coord.priceToY(last.price) }
      ];
    }
    return drw.points.map((p, i) => ({
      ptIdx: i,
      x: coord.indexToX(p.index),
      y: coord.priceToY(p.price)
    }));
  }

  function hitTest(drw, mx, my, coord) {
    if (!drw.visible || !drw.points || drw.points.length === 0) return null;
    const handles = getHandles(drw, coord);
    for (const h of handles) {
      if (Math.hypot(mx - h.x, my - h.y) <= 8) {
        return { kind: 'handle', handleIdx: h.ptIdx };
      }
    }

    const p0 = drw.points[0];
    const x0 = coord.indexToX(p0.index);
    const y0 = coord.priceToY(p0.price);
    const p1 = drw.points[1];
    const x1 = p1 ? coord.indexToX(p1.index) : x0;
    const y1 = p1 ? coord.priceToY(p1.price) : y0;

    switch (drw.type) {
      case 'hline':
        if (Math.abs(my - y0) <= 6) return { kind: 'body' };
        break;
      case 'hray':
        if (Math.abs(my - y0) <= 6 && mx >= x0 - 6) return { kind: 'body' };
        break;
      case 'vline':
        if (Math.abs(mx - x0) <= 6) return { kind: 'body' };
        break;
      case 'trendline':
      case 'callout':
        if (distPointToSegment(mx, my, x0, y0, x1, y1) <= 7) return { kind: 'body' };
        if (drw.type === 'callout' && Math.abs(mx - x1) <= 70 && Math.abs(my - y1) <= 22) return { kind: 'body' };
        break;
      case 'ray': {
        const dLine = distPointToLine(mx, my, x0, y0, x1, y1);
        const dot = (mx - x0) * (x1 - x0) + (my - y0) * (y1 - y0);
        if (dLine <= 7 && dot >= -10) return { kind: 'body' };
        break;
      }
      case 'extended':
        if (distPointToLine(mx, my, x0, y0, x1, y1) <= 7) return { kind: 'body' };
        break;
      case 'channel': {
        if (distPointToSegment(mx, my, x0, y0, x1, y1) <= 7) return { kind: 'body' };
        if (drw.points[2]) {
          const p2 = drw.points[2];
          const x2 = coord.indexToX(p2.index);
          const y2 = coord.priceToY(p2.price);
          const dx = x1 - x0;
          const dy = y1 - y0;
          const offY = y2 - (y0 + (dx !== 0 ? ((x2 - x0) / dx) * dy : 0));
          if (distPointToSegment(mx, my, x0, y0 + offY, x1, y1 + offY) <= 7) return { kind: 'body' };
        }
        break;
      }
      case 'rect':
      case 'pricerange':
      case 'daterange':
      case 'measure': {
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1);
        const maxY = Math.max(y0, y1);
        if (mx >= minX - 5 && mx <= maxX + 5 && my >= minY - 5 && my <= maxY + 5) return { kind: 'body' };
        break;
      }
      case 'fib': {
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        if (mx >= minX - 8 && mx <= maxX + 8) {
          for (const lv of FIB_LEVELS) {
            const pLv = p0.price + (p1.price - p0.price) * lv.ratio;
            const yLv = coord.priceToY(pLv);
            if (Math.abs(my - yLv) <= 6) return { kind: 'body' };
          }
        }
        break;
      }
      case 'long':
      case 'short': {
        const p2 = drw.points[2] || p1;
        const y2 = coord.priceToY(p2.price);
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1, y2);
        const maxY = Math.max(y0, y1, y2);
        if (mx >= minX - 5 && mx <= maxX + 5 && my >= minY - 5 && my <= maxY + 5) return { kind: 'body' };
        break;
      }
      case 'brush':
      case 'path': {
        for (let i = 1; i < drw.points.length; i++) {
          const ax = coord.indexToX(drw.points[i - 1].index);
          const ay = coord.priceToY(drw.points[i - 1].price);
          const bx = coord.indexToX(drw.points[i].index);
          const by = coord.priceToY(drw.points[i].price);
          if (distPointToSegment(mx, my, ax, ay, bx, by) <= 7) return { kind: 'body' };
        }
        break;
      }
      case 'text': {
        if (Math.abs(mx - x0) <= 60 && Math.abs(my - y0) <= 18) return { kind: 'body' };
        break;
      }
    }
    return null;
  }

  function formatDuration(barsCount, tfMs) {
    const ms = Math.abs(barsCount) * tfMs;
    const mins = Math.round(ms / 60000);
    if (mins < 60) return mins + 'm';
    const hrs = Math.round(mins / 60);
    if (hrs < 48) return hrs + 'h';
    const days = (hrs / 24).toFixed(1);
    return days + 'd';
  }

  function drawOne(ctx, drw, coord, opts) {
    if (!drw.visible || !drw.points || drw.points.length === 0) return;
    const { plotW, plotH, precision, tfMs, isSelected } = opts;
    const p0 = drw.points[0];
    const p1 = drw.points[1] || p0;
    const x0 = coord.indexToX(p0.index);
    const y0 = coord.priceToY(p0.price);
    const x1 = coord.indexToX(p1.index);
    const y1 = coord.priceToY(p1.price);

    ctx.save();
    ctx.strokeStyle = drw.color || '#2962ff';
    ctx.lineWidth = drw.width || 2;
    applyLineDash(ctx, drw.style);

    switch (drw.type) {
      case 'trendline': {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        break;
      }
      case 'ray': {
        const ext = extendRayToRect(x0, y0, x1, y1, plotW, plotH, false);
        ctx.beginPath();
        ctx.moveTo(ext.ax, ext.ay);
        ctx.lineTo(ext.bx, ext.by);
        ctx.stroke();
        break;
      }
      case 'extended': {
        const ext = extendRayToRect(x0, y0, x1, y1, plotW, plotH, true);
        ctx.beginPath();
        ctx.moveTo(ext.ax, ext.ay);
        ctx.lineTo(ext.bx, ext.by);
        ctx.stroke();
        break;
      }
      case 'hline': {
        ctx.beginPath();
        ctx.moveTo(0, y0);
        ctx.lineTo(plotW, y0);
        ctx.stroke();
        if (drw.text) {
          ctx.fillStyle = drw.color;
          ctx.font = '11px sans-serif';
          ctx.fillText(drw.text, 10, y0 - 5);
        }
        break;
      }
      case 'hray': {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(plotW, y0);
        ctx.stroke();
        break;
      }
      case 'vline': {
        ctx.beginPath();
        ctx.moveTo(x0, 0);
        ctx.lineTo(x0, plotH);
        ctx.stroke();
        break;
      }
      case 'channel': {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        const p2 = drw.points[2];
        if (p2) {
          const x2 = coord.indexToX(p2.index);
          const y2 = coord.priceToY(p2.price);
          const dx = x1 - x0;
          const dy = y1 - y0;
          const offY = y2 - (y0 + (dx !== 0 ? ((x2 - x0) / dx) * dy : 0));

          ctx.fillStyle = hexToRgba(drw.fill || drw.color, 0.12);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1, y1 + offY);
          ctx.lineTo(x0, y0 + offY);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(x0, y0 + offY);
          ctx.lineTo(x1, y1 + offY);
          ctx.stroke();

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = 0.6;
          ctx.beginPath();
          ctx.moveTo(x0, y0 + offY / 2);
          ctx.lineTo(x1, y1 + offY / 2);
          ctx.stroke();
          ctx.restore();
        }
        break;
      }
      case 'rect': {
        const rx = Math.min(x0, x1);
        const ry = Math.min(y0, y1);
        const rw = Math.abs(x1 - x0);
        const rh = Math.abs(y1 - y0);
        ctx.fillStyle = hexToRgba(drw.fill || drw.color, 0.16);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
        break;
      }
      case 'fib': {
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        const spanW = Math.max(60, maxX - minX);
        ctx.font = '11px Consolas, monospace';

        for (let i = 0; i < FIB_LEVELS.length; i++) {
          const lv = FIB_LEVELS[i];
          const price = p0.price + (p1.price - p0.price) * lv.ratio;
          const y = coord.priceToY(price);

          if (i > 0) {
            const prevPrice = p0.price + (p1.price - p0.price) * FIB_LEVELS[i - 1].ratio;
            const prevY = coord.priceToY(prevPrice);
            ctx.fillStyle = hexToRgba(lv.color, 0.08);
            ctx.fillRect(minX, Math.min(prevY, y), spanW, Math.abs(y - prevY));
          }

          ctx.strokeStyle = lv.color;
          ctx.lineWidth = lv.ratio === 0 || lv.ratio === 0.618 || lv.ratio === 1 ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(minX, y);
          ctx.lineTo(minX + spanW, y);
          ctx.stroke();

          ctx.fillStyle = lv.color;
          const lbl = `${lv.ratio} (${price.toFixed(precision)})`;
          ctx.fillText(lbl, minX + 6, y - 4);
        }
        break;
      }
      case 'pricerange': {
        const rx = Math.min(x0, x1);
        const ry = Math.min(y0, y1);
        const rw = Math.max(2, Math.abs(x1 - x0));
        const rh = Math.abs(y1 - y0);
        const isUp = p1.price >= p0.price;
        const tint = isUp ? '#19a894' : '#e04a4a';

        ctx.fillStyle = hexToRgba(tint, 0.16);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = tint;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(rx, y0);
        ctx.lineTo(rx + rw, y0);
        ctx.moveTo(rx, y1);
        ctx.lineTo(rx + rw, y1);
        const midX = rx + rw / 2;
        ctx.moveTo(midX, y0);
        ctx.lineTo(midX, y1);
        ctx.stroke();

        const dir = y1 >= y0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(midX - 4, y1 - dir * 6);
        ctx.lineTo(midX, y1);
        ctx.lineTo(midX + 4, y1 - dir * 6);
        ctx.stroke();

        const diff = p1.price - p0.price;
        const pct = p0.price !== 0 ? (diff / p0.price) * 100 : 0;
        const lbl = `${diff >= 0 ? '+' : ''}${diff.toFixed(precision)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
        ctx.font = 'bold 11px "JetBrains Mono", Consolas, monospace';
        const boxW = ctx.measureText(lbl).width + 14;
        const boxH = 22;
        const bx = Math.max(6, Math.min(plotW - boxW - 6, midX - boxW / 2));
        const by = Math.max(6, Math.min(plotH - boxH - 6, isUp ? ry - boxH - 5 : ry + rh + 5));
        ctx.fillStyle = tint;
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(lbl, bx + 7, by + 15);
        break;
      }
      case 'daterange': {
        const rx = Math.min(x0, x1);
        const ry = Math.min(y0, y1);
        const rw = Math.abs(x1 - x0);
        const rh = Math.max(2, Math.abs(y1 - y0));
        const tint = drw.color || '#50d2c1';

        ctx.fillStyle = hexToRgba(tint, 0.14);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = tint;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x0, ry);
        ctx.lineTo(x0, ry + rh);
        ctx.moveTo(x1, ry);
        ctx.lineTo(x1, ry + rh);
        const midY = ry + rh / 2;
        ctx.moveTo(x0, midY);
        ctx.lineTo(x1, midY);
        ctx.stroke();

        const dir = x1 >= x0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(x1 - dir * 6, midY - 4);
        ctx.lineTo(x1, midY);
        ctx.lineTo(x1 - dir * 6, midY + 4);
        ctx.stroke();

        const bars = Math.round(Math.abs(p1.index - p0.index));
        const dur = formatDuration(bars, tfMs);
        const lbl = `${bars} bars, ${dur}`;
        ctx.font = 'bold 11px "JetBrains Mono", Consolas, monospace';
        const boxW = ctx.measureText(lbl).width + 14;
        const boxH = 22;
        const bx = Math.max(6, Math.min(plotW - boxW - 6, rx + rw / 2 - boxW / 2));
        const by = Math.max(6, Math.min(plotH - boxH - 6, ry + rh + 5));
        ctx.fillStyle = '#2a3636';
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.strokeStyle = tint;
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, boxW, boxH);
        ctx.fillStyle = '#edf5f4';
        ctx.fillText(lbl, bx + 7, by + 15);
        break;
      }
      case 'measure': {
        const rx = Math.min(x0, x1);
        const ry = Math.min(y0, y1);
        const rw = Math.abs(x1 - x0);
        const rh = Math.abs(y1 - y0);
        const isUp = p1.price >= p0.price;
        const tint = isUp ? '#1fc79e' : '#ed4e66';

        ctx.fillStyle = hexToRgba(tint, 0.16);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = tint;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx, ry, rw, rh);

        // Center arrows
        const midX = rx + rw / 2;
        const midY = ry + rh / 2;
        ctx.beginPath();
        ctx.moveTo(midX, ry + 4);
        ctx.lineTo(midX, ry + rh - 4);
        ctx.moveTo(rx + 4, midY);
        ctx.lineTo(rx + rw - 4, midY);
        ctx.stroke();

        const diff = p1.price - p0.price;
        const pct = p0.price !== 0 ? (diff / p0.price) * 100 : 0;
        const bars = Math.round(Math.abs(p1.index - p0.index));
        const dur = formatDuration(bars, tfMs);
        const line1 = `${diff >= 0 ? '+' : ''}${diff.toFixed(precision)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
        const line2 = `${bars} bars, ${dur}`;

        ctx.font = 'bold 11px Consolas, monospace';
        const boxW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 16;
        const boxH = 38;
        const bx = Math.max(6, Math.min(plotW - boxW - 6, midX - boxW / 2));
        const by = Math.max(6, Math.min(plotH - boxH - 6, isUp ? ry - boxH - 6 : ry + rh + 6));

        ctx.fillStyle = tint;
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(line1, bx + 8, by + 15);
        ctx.font = '11px Consolas, monospace';
        ctx.fillText(line2, bx + 8, by + 30);
        break;
      }
      case 'long':
      case 'short': {
        const isLong = drw.type === 'long';
        const p2 = drw.points[2] || { index: p1.index, price: isLong ? p0.price * 0.99 : p0.price * 1.01 };
        const y2 = coord.priceToY(p2.price);
        const leftX = Math.min(x0, x1);
        const w = Math.max(40, Math.abs(x1 - x0));

        // Profit zone (p0 -> p1)
        ctx.fillStyle = 'rgba(31, 199, 158, 0.20)';
        ctx.fillRect(leftX, Math.min(y0, y1), w, Math.abs(y1 - y0));
        ctx.strokeStyle = '#1fc79e';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(leftX, Math.min(y0, y1), w, Math.abs(y1 - y0));

        // Stop zone (p0 -> p2)
        ctx.fillStyle = 'rgba(237, 78, 102, 0.20)';
        ctx.fillRect(leftX, Math.min(y0, y2), w, Math.abs(y2 - y0));
        ctx.strokeStyle = '#ed4e66';
        ctx.strokeRect(leftX, Math.min(y0, y2), w, Math.abs(y2 - y0));

        // Entry line
        ctx.strokeStyle = '#d1d4dc';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(leftX, y0);
        ctx.lineTo(leftX + w, y0);
        ctx.stroke();

        const reward = Math.abs(p1.price - p0.price);
        const risk = Math.max(1e-9, Math.abs(p0.price - p2.price));
        const rr = reward / risk;
        const tpPct = (reward / p0.price) * 100;
        const slPct = (risk / p0.price) * 100;

        ctx.font = 'bold 11px Consolas, monospace';
        const tag = `${isLong ? 'LONG' : 'SHORT'}  R:R ${rr.toFixed(2)}`;
        const tw = ctx.measureText(tag).width + 14;
        ctx.fillStyle = '#142422';
        ctx.fillRect(leftX + 4, y0 - 11, tw, 20);
        ctx.strokeStyle = '#294b47';
        ctx.strokeRect(leftX + 4, y0 - 11, tw, 20);
        ctx.fillStyle = '#f4fffd';
        ctx.fillText(tag, leftX + 11, y0 + 3);

        ctx.fillStyle = '#1fc79e';
        ctx.fillText(`TP +${tpPct.toFixed(2)}%`, leftX + 6, y1 + (isLong ? 14 : -6));
        ctx.fillStyle = '#ed4e66';
        ctx.fillText(`SL -${slPct.toFixed(2)}%`, leftX + 6, y2 + (isLong ? -6 : 14));
        break;
      }
      case 'brush': {
        if (drw.points.length < 2) break;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        for (let i = 1; i < drw.points.length; i++) {
          ctx.lineTo(coord.indexToX(drw.points[i].index), coord.priceToY(drw.points[i].price));
        }
        ctx.stroke();
        break;
      }
      case 'path': {
        if (drw.points.length < 2) break;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        for (let i = 1; i < drw.points.length; i++) {
          ctx.lineTo(coord.indexToX(drw.points[i].index), coord.priceToY(drw.points[i].price));
        }
        ctx.stroke();

        ctx.fillStyle = drw.color || '#50d2c1';
        for (let i = 0; i < drw.points.length - 1; i++) {
          const vx = coord.indexToX(drw.points[i].index);
          const vy = coord.priceToY(drw.points[i].price);
          ctx.beginPath();
          ctx.arc(vx, vy, 3, 0, Math.PI * 2);
          ctx.fill();
        }

        const prev = drw.points[drw.points.length - 2];
        const end = drw.points[drw.points.length - 1];
        const ax = coord.indexToX(prev.index);
        const ay = coord.priceToY(prev.price);
        const bx = coord.indexToX(end.index);
        const by = coord.priceToY(end.price);
        const ang = Math.atan2(by - ay, bx - ax);
        const headLen = 10;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - headLen * Math.cos(ang - Math.PI / 6), by - headLen * Math.sin(ang - Math.PI / 6));
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - headLen * Math.cos(ang + Math.PI / 6), by - headLen * Math.sin(ang + Math.PI / 6));
        ctx.stroke();
        break;
      }
      case 'text': {
        const txt = drw.text || 'Note';
        ctx.font = 'bold 13px sans-serif';
        const w = ctx.measureText(txt).width + 14;
        ctx.fillStyle = 'rgba(15, 26, 25, 0.85)';
        ctx.fillRect(x0 - 6, y0 - 14, w, 24);
        ctx.strokeStyle = drw.color;
        ctx.lineWidth = 1;
        ctx.strokeRect(x0 - 6, y0 - 14, w, 24);
        ctx.fillStyle = drw.color;
        ctx.fillText(txt, x0 + 1, y0 + 2);
        break;
      }
      case 'callout': {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        const txt = drw.text || `${p0.price.toFixed(precision)}`;
        ctx.font = 'bold 12px Consolas, monospace';
        const w = ctx.measureText(txt).width + 16;
        const bx = x1 - w / 2;
        const by = y1 - 13;
        ctx.fillStyle = drw.color;
        ctx.fillRect(bx, by, w, 26);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(txt, bx + 8, y1 + 4);
        break;
      }
    }

    // Selection handles
    if (isSelected) {
      ctx.setLineDash([]);
      const handles = getHandles(drw, coord);
      for (const h of handles) {
        ctx.beginPath();
        ctx.arc(h.x, h.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = drw.locked ? '#f5b041' : '#97fce4';
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function drawAll(ctx, drawings, selectedId, coord, opts) {
    for (const drw of drawings) {
      drawOne(ctx, drw, coord, { ...opts, isSelected: drw.id === selectedId });
    }
  }

  global.OpenChart = global.OpenChart || {};
  global.OpenChart.Drawings = {
    TOOL_LABELS,
    FIB_LEVELS,
    createDrawing,
    snapToOHLC,
    hitTest,
    getHandles,
    drawOne,
    drawAll
  };
})(window);
