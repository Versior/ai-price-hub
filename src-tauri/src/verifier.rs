use crate::models::{VerifyEntry, VerifyResult};
use crate::shield::{now_unix_f64, AntiBanShield, QuotaDecision};
use chrono::Local;
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;
use url::Url;

const TITLE_PREFIX: &str = "__APH_VERIFY__:";

/// 注入到隐藏原生 WebView（macOS WKWebView / Windows Edge WebView2）的只读观测脚本
/// 通过改变 document.title 把结构化结果传回 Rust，零远程 IPC 权限暴露。
const OBSERVER_INIT_JS: &str = r#"(function(){
  if (window.__aphObs) return;
  window.__aphObs = { apiPrice: null, apiMaxPrice: null, apiStock: null, apiListed: null, wafStatus: 0, sent: false };
  const O = window.__aphObs;
  function num(v){
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string'){ const m = v.replace(/,/g,'').match(/\d+(?:\.\d{1,2})?/); if (m) return parseFloat(m[0]); }
    return null;
  }
  function emit(obj){
    if (O.sent) return;
    O.sent = true;
    try { document.title = '__APH_VERIFY__:' + JSON.stringify(obj); } catch(_){}
  }
  function inspectObj(obj, depth){
    if (!obj || typeof obj !== 'object' || depth > 5) return;
    if (Array.isArray(obj)){
      const prices = []; let stockSum = 0; let hasStock = false;
      for (const it of obj){
        if (it && typeof it === 'object'){
          const p = num(it.price ?? it.actual_price ?? it.sale_price ?? it.sell_price ?? it.goods_price ?? it.retail_price);
          if (p !== null && p > 0 && p < 100000) prices.push(p);
          const s = num(it.stock ?? it.in_stock ?? it.stock_count ?? it.stock_num ?? it.goods_stock ?? it.card_count ?? it.cards_count ?? it.available_stock ?? it.surplus ?? it.kucun ?? it.quantity);
          if (s !== null && s >= 0){ stockSum += Math.floor(s); hasStock = true; }
        }
      }
      if (prices.length >= 1 && O.apiPrice === null){
        O.apiPrice = Math.min(...prices);
        const mx = Math.max(...prices);
        if (mx > O.apiPrice) O.apiMaxPrice = mx;
        if (hasStock) O.apiStock = stockSum;
      }
      for (const it of obj.slice(0, 8)) inspectObj(it, depth + 1);
      return;
    }
    const keys = Object.keys(obj);
    const looksProduct = keys.some(k => /goods|product|item|title|name|sku|spec|stock|card_count|in_stock|sell_price|actual_price/i.test(k));
    if (looksProduct){
      const p = num(obj.actual_price ?? obj.real_price ?? obj.sale_price ?? obj.sell_price ?? obj.goods_price ?? obj.price ?? obj.min_price ?? obj.retail_price);
      if (p !== null && p > 0 && p < 100000 && O.apiPrice === null){
        O.apiPrice = p;
        const mx = num(obj.max_price);
        if (mx !== null && mx > p) O.apiMaxPrice = mx;
      }
      const s = num(obj.in_stock ?? obj.stock ?? obj.stock_count ?? obj.stock_num ?? obj.goods_stock ?? obj.card_count ?? obj.cards_count ?? obj.available_stock ?? obj.surplus ?? obj.inventory ?? obj.kucun ?? obj.rest_stock ?? obj.unused_count);
      if (s !== null && s >= 0 && O.apiStock === null) O.apiStock = Math.floor(s);
      if (obj.is_open === 0 || obj.is_open === false || obj.status === 0 || obj.status === 'off' || obj.on_sale === false || obj.deleted === true){
        O.apiListed = false;
      } else if (O.apiPrice !== null && O.apiListed === null){
        O.apiListed = true;
      }
    }
    for (const k of keys){
      if (/^(data|goods|product|item|info|detail|result|skus|specs|variants|options)$/i.test(k)){
        inspectObj(obj[k], depth + 1);
      }
    }
  }
  const origFetch = window.fetch;
  if (origFetch){
    window.fetch = function(){
      return origFetch.apply(this, arguments).then(function(res){
        try {
          if ([403,428,429,503,520,521,522,525].includes(res.status)) O.wafStatus = res.status;
          const ct = (res.headers && res.headers.get('content-type')) || '';
          if (res.ok && ct.includes('json')){
            res.clone().json().then(j => { inspectObj(j, 0); check(); }).catch(()=>{});
          }
        } catch(_){}
        return res;
      });
    };
  }
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m, u){ this.__u = u; return origOpen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function(){
    this.addEventListener('load', function(){
      try {
        if ([403,428,429,503,520,521,522,525].includes(this.status)) O.wafStatus = this.status;
        if (this.status === 200 && this.responseText && this.responseText.trim().startsWith('{')){
          inspectObj(JSON.parse(this.responseText), 0);
          check();
        }
      } catch(_){}
    });
    return origSend.apply(this, arguments);
  };
  function check(){
    if (O.sent) return;
    const text = (document.body && document.body.innerText) ? document.body.innerText : '';
    const title = document.title || '';
    const wafRe = /请完成验证|Just a moment|Attention Required|Access denied|Cloudflare|请求过于频繁|访问过于频繁|Error\s*520|人机验证|安全验证/i;
    if (O.wafStatus || wafRe.test(title) || wafRe.test(text.slice(0, 1200))){
      emit({ waf: true, status: O.wafStatus || 403 });
      return;
    }
    const goneRe = /商品已下架|该商品已下架|商品不存在|商品已删除|已下架|找不到该商品/;
    if (O.apiListed === false || goneRe.test(text.slice(0, 2000))){
      emit({ ok: true, listed: false, in_stock: false, price: O.apiPrice, stock: 0, method: O.apiListed === false ? 'api' : 'dom' });
      return;
    }
    if (O.apiPrice !== null){
      let stockVal = O.apiStock;
      if (stockVal === null && text.length > 10){
        const sm = text.slice(0, 2500).match(/(?:库存|剩余|可售|现货)[：:\s]*(\d{1,6})/);
        if (sm) stockVal = parseInt(sm[1], 10);
      }
      const soldOut = (stockVal === 0) || /已售罄|暂无库存|库存不足/.test(text.slice(0, 2000));
      emit({ ok: true, listed: true, in_stock: !soldOut, price: O.apiPrice, max_price: O.apiMaxPrice, stock: stockVal, method: 'api' });
      return;
    }
    let domPrice = null;
    const els = document.querySelectorAll('[class*="price" i], [class*="money" i], [class*="amount" i], [id*="price" i]');
    for (const el of els){
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.textDecorationLine.includes('line-through')) continue;
      if (el.tagName === 'DEL' || el.tagName === 'S') continue;
      const t = (el.innerText || '').trim();
      if (!t || t.length > 40) continue;
      const m = t.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/) || t.match(/^(\d+(?:\.\d{1,2})?)\s*元?$/);
      if (m){ const v = parseFloat(m[1]); if (v > 0 && v < 100000){ domPrice = v; break; } }
    }
    if (domPrice === null && text.length > 20){
      const m = text.slice(0, 2500).match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
      if (m){ const v = parseFloat(m[1]); if (v > 0 && v < 100000) domPrice = v; }
    }
    if (domPrice !== null){
      let domStock = null;
      const sm = text.slice(0, 2500).match(/(?:库存|剩余|可售|现货)[：:\s]*(\d{1,6})/);
      if (sm) domStock = parseInt(sm[1], 10);
      const soldOut = (domStock === 0) || /已售罄|暂无库存|库存不足/.test(text.slice(0, 2000));
      emit({ ok: true, listed: true, in_stock: !soldOut, price: domPrice, stock: domStock, method: 'dom' });
    }
  }
  // 使用 MutationObserver 在价格/库存 DOM 渲染就绪的瞬间立即提取，平均提速 2-3x
  let moTimer = null;
  function scheduleCheck(){
    if (O.sent || moTimer) return;
    moTimer = setTimeout(() => { moTimer = null; check(); }, 80);
  }
  function attachObserver(){
    if (!document.body) { setTimeout(attachObserver, 60); return; }
    try {
      const mo = new MutationObserver(scheduleCheck);
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    } catch(_){}
    check();
  }
  attachObserver();
  setInterval(check, 450);
})();"#;

#[derive(Debug, Deserialize)]
struct ExtractedPayload {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    waf: bool,
    status: Option<u16>,
    listed: Option<bool>,
    in_stock: Option<bool>,
    price: Option<f64>,
    max_price: Option<f64>,
    stock: Option<i64>,
    method: Option<String>,
}

pub async fn verify_offer_via_webview(
    app: &AppHandle,
    shield: &Arc<AntiBanShield>,
    raw_url: &str,
) -> VerifyResult {
    let (norm_url, host) = match shield.check_and_acquire(raw_url) {
        QuotaDecision::Cached { norm_url, entry } => {
            return VerifyResult {
                ok: true,
                url: norm_url,
                from_cache: true,
                blocked: false,
                waf: false,
                retry_after: None,
                http_status: None,
                error: None,
                listed: Some(entry.listed),
                in_stock: Some(entry.in_stock),
                real_price: entry.real_price,
                max_price: entry.max_price,
                real_stock: entry.real_stock,
                verified_at: Some(entry.verified_at),
                method: Some(entry.method),
            };
        }
        QuotaDecision::Blocked(res) => return res,
        QuotaDecision::Allowed { norm_url, host } => (norm_url, host),
    };

    let Ok(parsed_url) = Url::parse(&norm_url) else {
        shield.release_busy();
        return VerifyResult {
            ok: false,
            url: norm_url,
            from_cache: false,
            blocked: false,
            waf: false,
            retry_after: None,
            http_status: None,
            error: Some("商品链接解析失败".to_string()),
            listed: None,
            in_stock: None,
            real_price: None,
            max_price: None,
            real_stock: None,
            verified_at: None,
            method: None,
        };
    };

    let (tx, rx) = oneshot::channel::<ExtractedPayload>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));
    let label = format!("verifier-{}", rand::random::<u32>());

    let tx_for_cb = Arc::clone(&tx_slot);
    let build_res = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title("verify")
        .inner_size(1024.0, 720.0)
        .visible(false)
        .initialization_script(OBSERVER_INIT_JS)
        .on_document_title_changed(move |_win, title| {
            if let Some(raw_json) = title.strip_prefix(TITLE_PREFIX) {
                if let Ok(parsed) = serde_json::from_str::<ExtractedPayload>(raw_json) {
                    if let Some(sender) = tx_for_cb.lock().unwrap().take() {
                        let _ = sender.send(parsed);
                    }
                }
            }
        })
        .build();

    if let Err(e) = build_res {
        shield.release_busy();
        return VerifyResult {
            ok: false,
            url: norm_url,
            from_cache: false,
            blocked: false,
            waf: false,
            retry_after: None,
            http_status: None,
            error: Some(format!("初始化隐藏核验窗口失败：{e}")),
            listed: None,
            in_stock: None,
            real_price: None,
            max_price: None,
            real_stock: None,
            verified_at: None,
            method: None,
        };
    }

    let outcome = tokio::time::timeout(Duration::from_secs(12), rx).await;

    // 无论结果如何立即关闭并销毁隐藏窗口，零后台残留
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.destroy();
    }

    match outcome {
        Ok(Ok(payload)) => {
            if payload.waf {
                return shield.record_waf(&host, &norm_url, payload.status.unwrap_or(403));
            }
            if payload.ok {
                let entry = VerifyEntry {
                    listed: payload.listed.unwrap_or(true),
                    in_stock: payload.in_stock.unwrap_or(true),
                    real_price: payload.price,
                    max_price: payload.max_price,
                    real_stock: payload.stock,
                    verified_at: Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
                    verified_ts: now_unix_f64(),
                    method: payload.method.unwrap_or_else(|| "dom".to_string()),
                };
                return shield.record_success(&norm_url, entry);
            }
            shield.release_busy();
            VerifyResult {
                ok: false,
                url: norm_url,
                from_cache: false,
                blocked: false,
                waf: false,
                retry_after: None,
                http_status: None,
                error: Some("页面未识别出标准价格，请直接打开原链确认".to_string()),
                listed: None,
                in_stock: None,
                real_price: None,
                max_price: None,
                real_stock: None,
                verified_at: None,
                method: None,
            }
        }
        _ => {
            shield.release_busy();
            VerifyResult {
                ok: false,
                url: norm_url,
                from_cache: false,
                blocked: false,
                waf: false,
                retry_after: None,
                http_status: None,
                error: Some("页面加载超时或结构暂不支持自动提取，建议点右侧外链直接确认".to_string()),
                listed: None,
                in_stock: None,
                real_price: None,
                max_price: None,
                real_stock: None,
                verified_at: None,
                method: None,
            }
        }
    }
}
