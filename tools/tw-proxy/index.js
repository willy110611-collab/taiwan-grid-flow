// 台灣脈動 — 台灣代抓站（Google Cloud Run functions，區域 asia-east1 台灣）
// 台電 2026-11-27 起擋海外與 Cloudflare 連線 → 中繼站改經這裡抓台電資料。
//  GET /?all=1          一次給 7 份即時資料（中繼站排程每 10 分鐘呼叫一次）
//  GET /?u=<台電網址>   代抓單一台電檔案（開放資料；只限 taipower.com.tw，不轉送 196 MB 的機組歷史檔）
//  必須帶標頭 x-key＝環境變數 KEY（中繼站的 Secret TW_PROXY_KEY），否則回 403 → 別人拿到網址也不能用
//  省流量：回應一律 gzip；all 結果在記憶體留 60 秒，重複呼叫不再向台電要
const functions = require('@google-cloud/functions-framework');
const zlib = require('node:zlib');

const TP = 'https://www.taipower.com.tw/d006/loadGraph/loadGraph/data/';
const LIVE = ['genary.json', 'genloadareaperc.csv', 'loadpara.json', 'loadfueltype.csv', 'loadfueltype_1.csv', 'loadareas.csv'];
const FORECAST = 'https://service.taipower.com.tw/data/opendata/apply/file/d006014/001.csv';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' };
let last = null; // { t, body }

const get = async (url) => {
  const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const send = (res, status, type, buf) => { res.set('Content-Type', type).set('Content-Encoding', 'gzip').set('Cache-Control', 'no-store').status(status).send(zlib.gzipSync(buf)); };

functions.http('tw', async (req, res) => {
  if (!process.env.KEY || req.get('x-key') !== process.env.KEY) return res.status(403).send('forbidden');
  try {
    if (req.query.all) {
      if (!last || Date.now() - last.t > 60e3) {
        const names = [...LIVE, 'forecast.csv'];
        const got = await Promise.allSettled(names.map((n) => get(n === 'forecast.csv' ? FORECAST : TP + n)));
        const files = {}, errors = {};
        got.forEach((g, i) => { if (g.status === 'fulfilled') files[names[i]] = g.value.toString('base64'); else errors[names[i]] = String(g.reason?.message || g.reason); });
        last = { t: Date.now(), body: Buffer.from(JSON.stringify({ t: Date.now(), files, errors })) };
      }
      return send(res, 200, 'application/json', last.body);
    }
    const u = new URL(String(req.query.u || ''));
    if (u.protocol !== 'https:' || !/(^|\.)taipower\.com\.tw$/.test(u.hostname) || /d006010/.test(u.pathname)) return res.status(400).send('bad url');
    const buf = await get(u.href);
    return send(res, 200, 'application/octet-stream', buf);
  } catch (e) {
    return res.status(502).send(String(e.message || e));
  }
});
