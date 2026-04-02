// ============================================================
//  BTC Signal Bot — Node.js 24/7
//  Requires Node.js 18+  (fetch natif)
//  Variables d'environnement : TG_TOKEN  TG_CHAT_ID
// ============================================================

const SYMBOL          = 'BTCUSDT';
const INTERVAL_5M     = '5m';
const INTERVAL_1H     = '1h';
const CANDLE_LIMIT_5M = 120;
const CANDLE_LIMIT_1H = 70;
const REFRESH_MS      = 30000; // 30s

const TG_TOKEN   = process.env.TG_TOKEN;
const TG_CHAT_ID = process.env.TG_CHAT_ID;

let lastSignal = null;

// ─── Couleurs console ────────────────────────────────────────
const C = {
  reset:  '\x1b[0m',
  green:  '\x1b[32m',
  red:    '\x1b[31m',
  yellow: '\x1b[33m',
  cyan:   '\x1b[36m',
  dim:    '\x1b[2m',
  bold:   '\x1b[1m',
};
function log(color, ...args) {
  console.log(color + args.join(' ') + C.reset);
}
function nowStr() {
  return new Date().toLocaleTimeString('fr-FR');
}
function fmtPrice(n) {
  return '$' + Math.round(n).toLocaleString('fr-FR');
}

// ─── Binance API ─────────────────────────────────────────────
async function fetchCandles(interval, limit) {
  const url = `https://api.binance.com/api/v3/klines?symbol=${SYMBOL}&interval=${interval}&limit=${limit}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Binance API ${r.status}`);
  return (await r.json()).map(k => ({
    t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5]
  }));
}

// ─── Indicateurs ─────────────────────────────────────────────
function emaArr(data, period) {
  if (data.length < period) return [data[data.length - 1]];
  const k = 2 / (period + 1);
  let val = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const result = [val];
  for (let i = period; i < data.length; i++) {
    val = data[i] * k + val * (1 - k);
    result.push(val);
  }
  return result;
}

function rsi(closes, period = 14) {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  let ag = gains / period, al = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (al === 0) return 100;
  return 100 - 100 / (1 + ag / al);
}

function macdCalc(closes) {
  const e12 = emaArr(closes, 12);
  const e26 = emaArr(closes, 26);
  const offset = e12.length - e26.length;
  const macdLine = e26.map((v, i) => e12[i + offset] - v);
  const signalLine = emaArr(macdLine, 9);
  const last = macdLine[macdLine.length - 1];
  const lastSig = signalLine[signalLine.length - 1];
  return { macd: last, signal: lastSig, hist: last - lastSig };
}

function bollingerB(closes, period = 20) {
  if (closes.length < period) return 0.5;
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const std = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
  const upper = mean + 2 * std, lower = mean - 2 * std;
  if (upper === lower) return 0.5;
  return (closes[closes.length - 1] - lower) / (upper - lower);
}

function atrCalc(candles, period = 14) {
  if (candles.length < 2) return 0;
  const trs = candles.slice(1).map((c, i) =>
    Math.max(c.h - c.l, Math.abs(c.h - candles[i].c), Math.abs(c.l - candles[i].c))
  );
  return trs.slice(-period).reduce((a, b) => a + b, 0) / Math.min(period, trs.length);
}

function adxCalc(candles, period = 14) {
  if (candles.length < period * 2 + 1) return { adx: 20, diPlus: 25, diMinus: 25 };
  const trs = [], dmsP = [], dmsM = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
    const up = c.h - p.h, down = p.l - c.l;
    dmsP.push(up > down && up > 0 ? up : 0);
    dmsM.push(down > up && down > 0 ? down : 0);
  }
  let atr14 = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let dmP14 = dmsP.slice(0, period).reduce((a, b) => a + b, 0);
  let dmM14 = dmsM.slice(0, period).reduce((a, b) => a + b, 0);
  const dxArr = [];
  for (let i = period; i < trs.length; i++) {
    atr14 = atr14 - atr14 / period + trs[i];
    dmP14 = dmP14 - dmP14 / period + dmsP[i];
    dmM14 = dmM14 - dmM14 / period + dmsM[i];
    if (atr14 === 0) continue;
    const diP = (dmP14 / atr14) * 100;
    const diM = (dmM14 / atr14) * 100;
    const sum = diP + diM;
    dxArr.push({ dx: sum === 0 ? 0 : Math.abs(diP - diM) / sum * 100, diP, diM });
  }
  if (dxArr.length < period) return { adx: 20, diPlus: 25, diMinus: 25 };
  let adxVal = dxArr.slice(0, period).reduce((a, b) => a + b.dx, 0) / period;
  for (let i = period; i < dxArr.length; i++) {
    adxVal = (adxVal * (period - 1) + dxArr[i].dx) / period;
  }
  const last = dxArr[dxArr.length - 1];
  return { adx: adxVal, diPlus: last.diP, diMinus: last.diM };
}

function detectBreakout(candles) {
  if (candles.length < 22) return { type: 'NONE', strength: 0 };
  const lookback = candles.slice(-21, -1);
  const highest  = Math.max(...lookback.map(c => c.h));
  const lowest   = Math.min(...lookback.map(c => c.l));
  const current  = candles[candles.length - 1];
  const avgVol   = candles.slice(-20).reduce((a, c) => a + c.v, 0) / 20;
  const volOk    = current.v > avgVol * 1.5;
  const range    = (highest - lowest) / lowest * 100;
  if (current.c > highest && volOk) return { type: 'BULL_BREAKOUT', strength: range };
  if (current.c < lowest  && volOk) return { type: 'BEAR_BREAKOUT', strength: range };
  if ((highest - current.c) / current.c * 100 < 0.25) return { type: 'NEAR_BULL', strength: range };
  if ((current.c - lowest)  / current.c * 100 < 0.25) return { type: 'NEAR_BEAR', strength: range };
  return { type: 'NONE', strength: 0 };
}

function computeHTF(c1h) {
  if (c1h.length < 52) return { trend: 'NEUTRAL', rsi1h: 50, cross: 0, newCross: null };
  const closes = c1h.map(c => c.c);
  const e20 = emaArr(closes, 20);
  const e50 = emaArr(closes, 50);
  const cross     = e20[e20.length - 1] - e50[e50.length - 1];
  const prevCross = e20[e20.length - 2] - e50[e50.length - 2];
  const rsi1h     = rsi(closes);
  const newCross  = (cross > 0 && prevCross <= 0) ? 'GOLDEN' :
                    (cross < 0 && prevCross >= 0) ? 'DEATH'  : null;
  return { trend: cross > 0 ? 'BULL' : 'BEAR', rsi1h, cross, newCross };
}

// ─── Moteur de signal ────────────────────────────────────────
function computeSignal(c5m, c1h) {
  const closes = c5m.map(c => c.c);
  const vols   = c5m.map(c => c.v);
  const last   = c5m[c5m.length - 1];

  const rsiVal       = rsi(closes);
  const e9           = emaArr(closes, 9);
  const e21          = emaArr(closes, 21);
  const emaCross     = e9[e9.length - 1]  - e21[e21.length - 1];
  const emaPrevCross = e9[e9.length - 2]  - e21[e21.length - 2];
  const { hist: macdHist, macd: macdLine } = macdCalc(closes);
  const bbB    = bollingerB(closes);
  const atrVal = atrCalc(c5m);
  const adxRes = adxCalc(c5m);
  const htf    = computeHTF(c1h);
  const bo     = detectBreakout(c5m);
  const price  = closes[closes.length - 1];
  const mom    = closes.length >= 4
    ? (price - closes[closes.length - 4]) / closes[closes.length - 4] * 100 : 0;
  const avgVol   = vols.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const volRatio = vols[vols.length - 1] / avgVol;
  const change5  = (last.c - last.o) / last.o * 100;

  let bull = 0, bear = 0, reasons = [];

  // HTF
  if (htf.newCross === 'GOLDEN')    { bull += 4; reasons.push('★ Golden Cross 1h EMA20/50'); }
  else if (htf.newCross === 'DEATH'){ bear += 4; reasons.push('★ Death Cross 1h EMA20/50'); }
  else if (htf.trend === 'BULL')    { bull += 2; reasons.push('Tendance 1h haussière'); }
  else                              { bear += 2; reasons.push('Tendance 1h baissière'); }
  if (htf.rsi1h < 35) { bull += 1; reasons.push('RSI 1h survendu'); }
  else if (htf.rsi1h > 65) { bear += 1; reasons.push('RSI 1h suracheté'); }

  // Breakout
  if (bo.type === 'BULL_BREAKOUT') { bull += 4; reasons.push('⚡ Breakout haussier 20-bar + volume'); }
  else if (bo.type === 'BEAR_BREAKOUT') { bear += 4; reasons.push('⚡ Breakout baissier 20-bar + volume'); }
  else if (bo.type === 'NEAR_BULL') { bull += 1; reasons.push('Approche résistance 20-bar'); }
  else if (bo.type === 'NEAR_BEAR') { bear += 1; reasons.push('Approche support 20-bar'); }

  // RSI
  if (rsiVal < 30)      { bull += 2; reasons.push('RSI survendu (<30)'); }
  else if (rsiVal < 45) { bull += 1; reasons.push('RSI zone bull'); }
  else if (rsiVal > 70) { bear += 2; reasons.push('RSI suracheté (>70)'); }
  else if (rsiVal > 55) { bear += 1; reasons.push('RSI zone bear'); }

  // EMA Cross 5m
  if (emaCross > 0 && emaPrevCross <= 0)      { bull += 3; reasons.push('Golden Cross EMA 9/21 (5m)'); }
  else if (emaCross < 0 && emaPrevCross >= 0) { bear += 3; reasons.push('Death Cross EMA 9/21 (5m)'); }
  else if (emaCross > 0) { bull += 1; reasons.push('EMA9 > EMA21 (5m)'); }
  else                   { bear += 1; reasons.push('EMA9 < EMA21 (5m)'); }

  // MACD
  if (macdHist > 0 && macdLine > 0)      { bull += 2; reasons.push('MACD positif + momentum'); }
  else if (macdHist > 0)                 { bull += 1; reasons.push('MACD histogramme +'); }
  else if (macdHist < 0 && macdLine < 0) { bear += 2; reasons.push('MACD négatif + momentum'); }
  else                                   { bear += 1; reasons.push('MACD histogramme -'); }

  // Bollinger
  if (bbB < 0.1)      { bull += 2; reasons.push('Prix sous BB inférieure'); }
  else if (bbB > 0.9) { bear += 2; reasons.push('Prix sur BB supérieure'); }

  // Momentum
  if (mom > 0.2)       { bull += 1; reasons.push(`Momentum +${mom.toFixed(2)}%`); }
  else if (mom < -0.2) { bear += 1; reasons.push(`Momentum ${mom.toFixed(2)}%`); }

  // Volume
  if (volRatio > 1.5) {
    if (change5 > 0) { bull += 1; reasons.push(`Volume x${volRatio.toFixed(1)} haussier`); }
    else             { bear += 1; reasons.push(`Volume x${volRatio.toFixed(1)} baissier`); }
  }

  const trendingMarket = adxRes.adx >= 20;
  const htfAligned = (htf.trend === 'BULL' && bull > bear) || (htf.trend === 'BEAR' && bear > bull);
  const maxScore = 22, minScore = 6;

  let direction, confidence;
  if (bull > bear && bull >= minScore && trendingMarket) {
    direction  = 'UP';
    confidence = Math.min(95, Math.round(50 + (bull / maxScore) * 45 + (htfAligned ? 5 : -8)));
  } else if (bear > bull && bear >= minScore && trendingMarket) {
    direction  = 'DOWN';
    confidence = Math.min(95, Math.round(50 + (bear / maxScore) * 45 + (htfAligned ? 5 : -8)));
  } else {
    direction  = 'WAIT';
    confidence = Math.round(30 + Math.abs(bull - bear) * 3);
    if (!trendingMarket) reasons.unshift(`ADX ${adxRes.adx.toFixed(0)} — marché range`);
  }

  return {
    direction, confidence, reasons, price, atrVal,
    bull, bear, rsiVal, emaCross, macdHist, bbB, mom, volRatio, change5,
    adx: adxRes.adx, htf, bo, trendingMarket, htfAligned
  };
}

// ─── Telegram ────────────────────────────────────────────────
async function sendTelegram(text) {
  if (!TG_TOKEN || !TG_CHAT_ID) {
    log(C.yellow, '[TG] TG_TOKEN ou TG_CHAT_ID manquant dans les variables d\'environnement');
    return false;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT_ID, text, parse_mode: 'HTML' })
    });
    const d = await r.json();
    if (!d.ok) { log(C.red, '[TG] Erreur:', d.description); return false; }
    return true;
  } catch (e) {
    log(C.red, '[TG] Erreur réseau:', e.message);
    return false;
  }
}

function buildTelegramMessage(sig) {
  const emoji  = sig.direction === 'UP' ? '🟢' : '🔴';
  const arrow  = sig.direction === 'UP' ? '▲ HAUSSE' : '▼ BAISSE';
  const htfTxt = sig.htfAligned ? '✅ HTF aligné' : '⚠️ HTF non aligné';
  const boLine = sig.bo.type.includes('BREAKOUT')
    ? `\n⚡ <b>BREAKOUT</b> ${sig.bo.type === 'BULL_BREAKOUT' ? 'haussier' : 'baissier'} confirmé`
    : '';
  return (
    `${emoji} <b>BTC Signal Bot — ${arrow}</b>\n\n` +
    `💰 Prix : <b>${fmtPrice(sig.price)}</b>\n` +
    `📊 Confiance : <b>${sig.confidence}%</b>\n` +
    `📈 ADX : ${sig.adx.toFixed(1)} | 1h : ${sig.htf.trend} | ${htfTxt}` +
    `${boLine}\n\n` +
    `📝 ${sig.reasons.slice(0, 3).join(' · ')}\n` +
    `⏰ ${nowStr()}`
  );
}

// ─── Boucle principale ───────────────────────────────────────
async function refresh() {
  try {
    const [c5m, c1h] = await Promise.all([
      fetchCandles(INTERVAL_5M, CANDLE_LIMIT_5M),
      fetchCandles(INTERVAL_1H, CANDLE_LIMIT_1H)
    ]);

    const sig = computeSignal(c5m, c1h);
    const dir = sig.direction;

    // Affichage console
    const color = dir === 'UP' ? C.green : dir === 'DOWN' ? C.red : C.yellow;
    log(color,
      `[${nowStr()}]`,
      dir.padEnd(5),
      `| Conf: ${sig.confidence}%`,
      `| ${fmtPrice(sig.price)}`,
      `| ADX: ${sig.adx.toFixed(1)}`,
      `| HTF: ${sig.htf.trend}`,
      `| Bull: ${sig.bull} Bear: ${sig.bear}`
    );

    // Notification Telegram si changement de direction
    if (dir !== 'WAIT' && dir !== lastSignal) {
      log(C.cyan, `  → Nouveau signal ${dir} — envoi Telegram...`);
      const sent = await sendTelegram(buildTelegramMessage(sig));
      if (sent) log(C.green, '  ✓ Telegram envoyé');
    }

    lastSignal = dir;

  } catch (e) {
    log(C.red, `[${nowStr()}] Erreur: ${e.message}`);
  }
}

// ─── Démarrage ───────────────────────────────────────────────
async function start() {
  console.log('\n' + C.cyan + C.bold +
    '╔══════════════════════════════════════╗\n' +
    '║     BTC SIGNAL BOT — Node.js 24/7   ║\n' +
    '╚══════════════════════════════════════╝' + C.reset);

  if (!TG_TOKEN || !TG_CHAT_ID) {
    log(C.yellow, '\n⚠  Variables TG_TOKEN et TG_CHAT_ID non définies.');
    log(C.yellow, '   Le bot tourne mais les notifications Telegram sont désactivées.\n');
  } else {
    log(C.green, '\n✓ Telegram configuré.');
    await sendTelegram(
      '🤖 <b>BTC Signal Bot démarré</b>\n\n' +
      'Surveillance BTC/USDT activée.\n' +
      'Refresh toutes les 30 secondes.\n' +
      '⏰ ' + new Date().toLocaleString('fr-FR')
    );
  }

  log(C.dim, `\nSymbole : ${SYMBOL} | Refresh : ${REFRESH_MS / 1000}s\n`);

  await refresh();
  setInterval(refresh, REFRESH_MS);
}

start();
