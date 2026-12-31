use crate::models::*;
use crate::shield::{normalize_offer_url, AntiBanShield};
use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::{Client, Proxy};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::Mutex as AsyncMutex;
use url::Url;

const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const AGG_COOLDOWN_SECS: f64 = 600.0;
const AUTH_COOLDOWN_SECS: f64 = 3600.0;
const SEARCH_CACHE_TTL: Duration = Duration::from_secs(180);
const AUX_CACHE_TTL: Duration = Duration::from_secs(300);
const BIZ_CACHE_TTL: Duration = Duration::from_secs(180);
const SNAPSHOT_MAX_QUERIES: usize = 10;
const SNAPSHOT_MAX_ITEMS: usize = 260;

static RE_SPACES: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static RE_TIER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[^\d.])(\d{1,2})\s*x(?:team|plus|pro|[\s｜|/，,、~\p{Han}]|$)").unwrap()
});
static RE_SCRIPT_JSON: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<script[^>]*type="application/json"[^>]*>(.*?)</script>"#).unwrap()
});
static RE_SUSPECT_BAIT: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)补差价|专拍|拍前联系|改价|运费链接|测试链接|测试商品|优惠码|折扣码|8折优惠|7折优惠|仅咨询|联系客服下单|1元链接|定金|押金|仅.*教程|文字教程|不含账号|纯教程|教学视频|攻略文档").unwrap()
});
static RE_DELIVERY_PROXY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)仅反代|无账密|sub2|cpa格式|仅提供sub|仅token|反代接口|api反代|纯反代").unwrap()
});
static RE_DELIVERY_INVITE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)激活链接|代充|直充|代付|邀请链接|卡密兑换|老号升级|帮升级|自备号|官方订阅代").unwrap()
});
static RE_DELIVERY_ACCOUNT: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)成品号|独享号|独享账号|独立账号|带原邮|含邮箱|可改密|账密|独立成品|一手号").unwrap()
});
static RE_DELIVERY_SEAT: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)席位|拼车|上车|母号|头车|车位|合租|团队位|拉人").unwrap()
});
static RE_WARRANTY_DISCLAIMER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:不(?:包|提供)?(?:质保|保修|售后)|无(?:法)?质保)\s*(?:降智|限流|负载|封号|被封|掉号|被踢|风控|翻车|额度|速度|次数|429|变笨|降级|ban|封禁|锁号|异常)").unwrap()
});
static RE_WARRANTY_NO: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)无(?:任何)?质保|不(?:包|提供)?质保|无(?:任何)?售后|不包售后|质保0|零质保").unwrap()
});
static RE_WARRANTY_LONG: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)永久质保|翻车包补|包补到底|用到死|全期质保|质保全程").unwrap()
});
static RE_WARRANTY_MONTHS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:质保|包|保)\s*(\d{1,2})\s*个?月").unwrap()
});
static RE_WARRANTY_DAYS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:质保|包|保)\s*(\d{1,3})\s*天").unwrap()
});
static RE_WARRANTY_HOURS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:质保|包|保)\s*(\d{1,3})\s*(?:小时|h)").unwrap()
});
static RE_WARRANTY_CN_HOURS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:质保|包|保)\s*([一二两三四五六七八九十])\s*个?小时").unwrap()
});
static RE_WARRANTY_CN_DAYS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:质保|包|保)\s*([一二两三四五六七八九十])\s*天").unwrap()
});
static RE_HTML_TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_TG_TITLE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)tgme_channel_info_header_title[^>]*><span[^>]*>(.*?)</span>"#).unwrap()
});
static RE_TG_SUBS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)tgme_channel_info_counter[^>]*><span[^>]*>(.*?)</span>"#).unwrap()
});
static RE_TG_MSGS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)tgme_widget_message_text[^>]*>(.*?)</div>"#).unwrap()
});

pub fn tidy(s: &str) -> String {
    RE_SPACES.replace_all(s, " ").trim().to_string()
}

pub fn is_valid_product_url(raw: &str) -> bool {
    let Ok(u) = Url::parse(raw.trim()) else {
        return false;
    };
    if !matches!(u.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = u.host_str() else {
        return false;
    };
    if !host.contains('.') {
        return false;
    }
    (u.path().len() > 1 && u.path() != "/") || u.query().is_some()
}

pub fn is_suspect_bait(title: &str) -> bool {
    RE_SUSPECT_BAIT.is_match(title)
}

pub fn tier_of(title: &str) -> i32 {
    let mut best = 0;
    for cap in RE_TIER.captures_iter(title) {
        if let Some(m) = cap.get(1) {
            if let Ok(v) = m.as_str().parse::<i32>() {
                if matches!(v, 1 | 2 | 3 | 5 | 10 | 20) && v > best {
                    best = v;
                }
            }
        }
    }
    best
}

pub fn parse_delivery_mode(title: &str) -> Option<String> {
    if RE_DELIVERY_PROXY.is_match(title) {
        return Some("proxy".to_string());
    }
    if RE_DELIVERY_INVITE.is_match(title) {
        return Some("invite".to_string());
    }
    if RE_DELIVERY_ACCOUNT.is_match(title) {
        return Some("account".to_string());
    }
    if RE_DELIVERY_SEAT.is_match(title) {
        return Some("seat".to_string());
    }
    None
}

fn parse_cn_digit(s: &str) -> Option<i32> {
    match s {
        "一" => Some(1),
        "二" | "两" => Some(2),
        "三" => Some(3),
        "四" => Some(4),
        "五" => Some(5),
        "六" => Some(6),
        "七" => Some(7),
        "八" => Some(8),
        "九" => Some(9),
        "十" => Some(10),
        _ => None,
    }
}

/// 解析质保时长，返回 `(warranty_days, warranty_hours)`：
/// - `warranty_days`: `-1` 无质保，`0` 保首登，`>=1` 有质保天数（小时级质保同样记 `1` 以便「仅质保」筛选）
/// - `warranty_hours`: 明确为小时级质保时记录精确小时数（如 `1h` / `2h` / `12h` / `24h`）
pub fn parse_warranty(title: &str, warranty: Option<&str>) -> (Option<i32>, Option<i32>) {
    let raw_hay = match warranty {
        Some(w) if !w.trim().is_empty() => format!("{title} 质保{w}"),
        _ => title.to_string(),
    };
    // 先剥离免责限定（如“不质保降智限流负载”），避免把局部免责误判为整单“无质保”
    let hay = RE_WARRANTY_DISCLAIMER.replace_all(&raw_hay, " ");

    // 1. 优先识别明确的正向质保时长，避免被其他条款误杀
    if RE_WARRANTY_LONG.is_match(&hay) {
        return (Some(365), None);
    }
    if let Some(c) = RE_WARRANTY_MONTHS.captures(&hay) {
        if let Ok(m) = c[1].parse::<i32>() {
            if m > 0 && m <= 24 {
                return (Some(m * 30), None);
            }
        }
    }
    if hay.contains("月保") || hay.contains("包月") || hay.contains("质保一个月") {
        return (Some(30), None);
    }
    if let Some(c) = RE_WARRANTY_DAYS.captures(&hay) {
        if let Ok(d) = c[1].parse::<i32>() {
            if d > 0 && d <= 365 {
                return (Some(d), None);
            }
        }
    }
    if let Some(c) = RE_WARRANTY_CN_DAYS.captures(&hay) {
        if let Some(d) = parse_cn_digit(&c[1]) {
            return (Some(d), None);
        }
    }
    if let Some(c) = RE_WARRANTY_HOURS.captures(&hay) {
        if let Ok(h) = c[1].parse::<i32>() {
            if h > 0 && h <= 720 {
                let days = ((h + 23) / 24).max(1);
                let hrs = if h <= 48 { Some(h) } else { None };
                return (Some(days), hrs);
            }
        }
    }
    if let Some(c) = RE_WARRANTY_CN_HOURS.captures(&hay) {
        if let Some(h) = parse_cn_digit(&c[1]) {
            return (Some(1), Some(h));
        }
    }
    if hay.contains("首登") {
        return (Some(0), None);
    }
    // 2. 没有正向质保时长且命中真正的整单无质保声明时，才标为 -1
    if RE_WARRANTY_NO.is_match(&hay) {
        return (Some(-1), None);
    }
    (None, None)
}

pub fn parse_warranty_days(title: &str, warranty: Option<&str>) -> Option<i32> {
    parse_warranty(title, warranty).0
}

pub fn is_business_query(query: &str) -> bool {
    let q = query.trim().to_lowercase();
    q.contains("team")
        || q.contains("business")
        || q.contains("codex")
        || q.contains("gpt")
        || q.contains("openai")
}

fn calc_unit_price(price: f64, tier: i32) -> Option<f64> {
    if tier > 1 && price > 0.0 {
        Some(((price / tier as f64) * 100.0).round() / 100.0)
    } else {
        None
    }
}

pub fn parse_timestamp(raw: &str) -> (String, i64) {
    let s = raw.trim();
    if s.is_empty() {
        return (String::new(), 0);
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        let local = dt.with_timezone(&Local);
        return (local.format("%Y-%m-%d %H:%M").to_string(), local.timestamp());
    }
    let norm = s.replace('T', " ");
    for fmt in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"] {
        let candidate = if norm.len() > 26 { &norm[..26] } else { &norm };
        if let Ok(ndt) = NaiveDateTime::parse_from_str(candidate, fmt) {
            if let Some(local) = Local.from_local_datetime(&ndt).single() {
                return (local.format("%Y-%m-%d %H:%M").to_string(), local.timestamp());
            }
        }
    }
    let truncated: String = norm.chars().take(16).collect();
    (truncated, 0)
}

fn val_str(v: Option<&Value>) -> String {
    v.and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn val_f64(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite()),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|f| f.is_finite()),
        _ => None,
    }
}

fn val_i64(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64),
        _ => None,
    }
}

fn val_bool(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(Value::String(s)) => matches!(s.to_lowercase().as_str(), "true" | "1" | "yes"),
        _ => false,
    }
}

fn make_offer(
    source: &str,
    title: &str,
    price: Option<f64>,
    stock: Option<i64>,
    shop: &str,
    raw_url: &str,
    updated: &str,
    category: &str,
    in_stock: bool,
) -> Option<Offer> {
    let clean_title = tidy(title);
    let price = price?;
    let link = normalize_offer_url(raw_url);
    if clean_title.is_empty() || price <= 0.0 || price > 50000.0 || !is_valid_product_url(&link) {
        return None;
    }
    let (updated_local, updated_ts) = parse_timestamp(updated);
    let low_title = clean_title.to_lowercase();
    let business = low_title.contains("business") && !low_title.contains("notion");
    let suspect = is_suspect_bait(&clean_title);
    let shop_host = Url::parse(&link)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_lowercase()))
        .unwrap_or_default();

    let tier = tier_of(&clean_title);
    let delivery_mode = parse_delivery_mode(&clean_title);
    let (warranty_days, warranty_hours) = parse_warranty(&clean_title, None);
    let unit_price = calc_unit_price(price, tier);

    Some(Offer {
        source: source.to_string(),
        sources: vec![source.to_string()],
        title: clean_title.clone(),
        price,
        alt_min_price: Some(price),
        alt_max_price: Some(price),
        stock,
        shop: tidy(shop),
        shop_host,
        shop_url: None,
        telegram: None,
        url: link,
        updated: updated_local,
        updated_ts,
        category: category.to_string(),
        in_stock,
        tier,
        business,
        suspect,
        warranty: None,
        warranty_days,
        warranty_hours,
        delivery: None,
        delivery_mode,
        unit_price,
        stale_days: None,
        freshness: None,
        min_qty: None,
        lowb_id: None,
        verified: false,
        real_price: None,
        real_max_price: None,
        real_stock: None,
        listed: None,
        verified_at: None,
        verify_method: None,
    })
}

pub fn merge_offers(all: Vec<Offer>) -> Vec<Offer> {
    let mut merged: HashMap<String, Offer> = HashMap::with_capacity(all.len());
    let mut order: Vec<String> = Vec::with_capacity(all.len());

    for offer in all {
        let key = offer.url.to_lowercase();
        if key.is_empty() {
            continue;
        }
        let Some(existing) = merged.get(&key).cloned() else {
            order.push(key.clone());
            merged.insert(key, offer);
            continue;
        };

        let min_p = existing.alt_min_price.unwrap_or(existing.price).min(offer.price);
        let max_p = existing.alt_max_price.unwrap_or(existing.price).max(offer.price);
        let mut srcs = existing.sources.clone();
        if !srcs.contains(&offer.source) {
            srcs.push(offer.source.clone());
        }

        let prefer_new = if offer.updated_ts > existing.updated_ts + 60 {
            true
        } else if existing.updated_ts > offer.updated_ts + 60 {
            false
        } else {
            match (offer.stock.is_some(), existing.stock.is_some()) {
                (true, false) => true,
                (false, true) => false,
                _ => offer.price < existing.price,
            }
        };

        let (mut winner, loser) = if prefer_new {
            (offer, existing)
        } else {
            (existing, offer)
        };
        winner.sources = srcs;
        winner.alt_min_price = Some(min_p);
        winner.alt_max_price = Some(max_p);
        winner.business = winner.business || loser.business;
        winner.suspect = winner.suspect || loser.suspect;
        winner.tier = winner.tier.max(loser.tier);
        if winner.stock.is_none() {
            winner.stock = loser.stock;
        }
        if winner.telegram.is_none() {
            winner.telegram = loser.telegram;
        }
        if winner.shop.is_empty() {
            winner.shop = loser.shop;
        }
        if winner.warranty.is_none() {
            winner.warranty = loser.warranty;
        }
        if winner.warranty_days.is_none() {
            winner.warranty_days = loser.warranty_days;
        }
        if winner.warranty_hours.is_none() {
            winner.warranty_hours = loser.warranty_hours;
        }
        if winner.delivery.is_none() {
            winner.delivery = loser.delivery;
        }
        if winner.delivery_mode.is_none() {
            winner.delivery_mode = loser.delivery_mode;
        }
        winner.unit_price = calc_unit_price(winner.price, winner.tier);
        if winner.lowb_id.is_none() {
            winner.lowb_id = loser.lowb_id;
        }
        merged.insert(key, winner);
    }

    order.into_iter().filter_map(|k| merged.remove(&k)).collect()
}

#[derive(Clone)]
struct SearchCacheEntry {
    at: Instant,
    fetched_at: String,
    items: Vec<Offer>,
    status: HashMap<String, SourceStatus>,
}

struct RuntimeConfig {
    enabled_sources: HashMap<String, bool>,
    max_pages: usize,
    proxy_mode: String,
    proxy_url: String,
    client: Client,
}

enum HttpOutcome {
    Ok(Vec<u8>),
    Throttled(i64),
    Err(String),
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct DiskSnapshotEntry {
    fetched_at: String,
    saved_ts: i64,
    items: Vec<Offer>,
    status: HashMap<String, SourceStatus>,
}

pub struct HubEngine {
    pub shield: Arc<AntiBanShield>,
    cache_dir: PathBuf,
    cfg: RwLock<RuntimeConfig>,
    host_locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    last_hit: Mutex<HashMap<String, Instant>>,
    agg_cool: Mutex<HashMap<String, (Instant, f64)>>,

    search_cache: Mutex<HashMap<String, SearchCacheEntry>>,
    disk_snapshots: Mutex<HashMap<String, DiskSnapshotEntry>>,
    biz_cache: Mutex<Option<(Instant, Vec<Offer>)>>,
    priceai_cache: Mutex<Option<(Instant, String, Vec<Value>)>>,
    shuka_cache: Mutex<Option<(Instant, Vec<Value>)>>,
    suppliers_cache: Mutex<Option<(Instant, ChannelsPayload)>>,
    relays_cache: Mutex<Option<(Instant, ChannelsPayload)>>,
    catalog_cache: Mutex<Option<(Instant, MarketCatalogResponse)>>,
    trend_cache: Mutex<HashMap<String, (Instant, CategoryTrendResponse)>>,
}

fn build_http_client(proxy_mode: &str, proxy_url: &str) -> Client {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(reqwest::header::USER_AGENT, UA.parse().unwrap());
    headers.insert(
        reqwest::header::ACCEPT,
        "application/json, text/html;q=0.9, */*;q=0.8".parse().unwrap(),
    );
    headers.insert(
        reqwest::header::ACCEPT_LANGUAGE,
        "zh-CN,zh;q=0.9".parse().unwrap(),
    );

    let mut builder = Client::builder()
        .default_headers(headers)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(35));

    if proxy_mode == "custom" && !proxy_url.trim().is_empty() {
        if let Ok(p) = Proxy::all(proxy_url.trim()) {
            builder = builder.proxy(p);
        }
    }
    builder.build().unwrap_or_else(|_| Client::new())
}

impl HubEngine {
    pub fn new(cache_dir: Option<PathBuf>) -> Self {
        let dir = cache_dir.unwrap_or_else(|| {
            dirs::cache_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join("com.versior.ai-price-hub")
        });
        let mut enabled = HashMap::new();
        for k in ["cardnav", "ldxp", "lowb", "priceai", "shuka", "business"] {
            enabled.insert(k.to_string(), true);
        }
        // aiprobe 上游当前需要鉴权 (HTTP 401)，默认关闭避免无意义报错，可在设置中手动开启
        enabled.insert("aiprobe".to_string(), false);
        let client = build_http_client("system", "");
        let snap_path = dir.join("search_snapshots.json");
        let loaded_snaps: HashMap<String, DiskSnapshotEntry> = std::fs::read_to_string(&snap_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        Self {
            shield: Arc::new(AntiBanShield::new(dir.clone())),
            cache_dir: dir,
            cfg: RwLock::new(RuntimeConfig {
                enabled_sources: enabled,
                max_pages: 3,
                proxy_mode: "system".to_string(),
                proxy_url: String::new(),
                client,
            }),
            host_locks: Mutex::new(HashMap::new()),
            last_hit: Mutex::new(HashMap::new()),
            agg_cool: Mutex::new(HashMap::new()),
            search_cache: Mutex::new(HashMap::new()),
            disk_snapshots: Mutex::new(loaded_snaps),
            biz_cache: Mutex::new(None),
            priceai_cache: Mutex::new(None),
            shuka_cache: Mutex::new(None),
            suppliers_cache: Mutex::new(None),
            relays_cache: Mutex::new(None),
            catalog_cache: Mutex::new(None),
            trend_cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn apply_settings(&self, patch: RuntimeSettingsPatch) {
        self.shield
            .update_rules(patch.verify_gap_sec, patch.verify_max_per_10m, patch.verify_cache_min);

        let mut cfg = self.cfg.write().unwrap();
        if let Some(srcs) = patch.sources {
            for k in ["cardnav", "ldxp", "lowb", "aiprobe", "priceai", "shuka", "business"] {
                if let Some(&v) = srcs.get(k) {
                    cfg.enabled_sources.insert(k.to_string(), v);
                }
            }
        }
        if let Some(p) = patch.max_pages {
            cfg.max_pages = p.clamp(1, 5);
        }
        let new_mode = patch.proxy_mode.unwrap_or_else(|| cfg.proxy_mode.clone());
        let new_url = patch.proxy_url.unwrap_or_else(|| cfg.proxy_url.clone());
        if new_mode != cfg.proxy_mode || new_url != cfg.proxy_url {
            cfg.proxy_mode = new_mode;
            cfg.proxy_url = new_url;
            cfg.client = build_http_client(&cfg.proxy_mode, &cfg.proxy_url);
        }
    }

    pub fn agg_cooldown_snapshot(&self) -> HashMap<String, i64> {
        let mut out = HashMap::new();
        let mut g = self.agg_cool.lock().unwrap();
        g.retain(|h, (t, dur)| {
            let el = t.elapsed().as_secs_f64();
            if el < *dur {
                out.insert(h.clone(), (*dur - el).ceil() as i64);
                true
            } else {
                false
            }
        });
        out
    }

    pub fn shield_snapshot(&self) -> ShieldStatus {
        self.shield.snapshot(self.agg_cooldown_snapshot())
    }

    fn agg_cooldown_remain(&self, host: &str) -> i64 {
        let mut g = self.agg_cool.lock().unwrap();
        if let Some((t, dur)) = g.get(host) {
            let el = t.elapsed().as_secs_f64();
            if el < *dur {
                return (*dur - el).ceil() as i64;
            }
            g.remove(host);
        }
        0
    }

    pub fn get_disk_snapshot(&self, query: &str) -> Option<SearchResponse> {
        let key = query.trim().to_lowercase();
        let mut entry = self.disk_snapshots.lock().unwrap().get(&key).cloned()?;
        for it in &mut entry.items {
            let (wd, wh) = parse_warranty(&it.title, it.warranty.as_deref());
            it.warranty_days = wd;
            it.warranty_hours = wh;
        }
        Some(SearchResponse {
            items: self.overlay_verified(entry.items),
            status: entry.status,
            cached: true,
            fetched_at: entry.fetched_at,
            shield: self.shield_snapshot(),
        })
    }

    fn save_disk_snapshot(
        &self,
        key: &str,
        fetched_at: &str,
        items: &[Offer],
        status: &HashMap<String, SourceStatus>,
    ) {
        let mut trimmed: Vec<Offer> = items.iter().take(SNAPSHOT_MAX_ITEMS).cloned().collect();
        // 优先保留有效在售且价格较低的前 N 条，确保下次冷启动瞬开最有价值的结果
        trimmed.sort_by(|a, b| {
            let ga = if a.in_stock { 0 } else { 1 };
            let gb = if b.in_stock { 0 } else { 1 };
            ga.cmp(&gb).then_with(|| {
                a.price
                    .partial_cmp(&b.price)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        });
        let entry = DiskSnapshotEntry {
            fetched_at: fetched_at.to_string(),
            saved_ts: Local::now().timestamp(),
            items: trimmed,
            status: status.clone(),
        };
        let serialized = {
            let mut map = self.disk_snapshots.lock().unwrap();
            map.insert(key.to_string(), entry);
            while map.len() > SNAPSHOT_MAX_QUERIES {
                if let Some(oldest) = map
                    .iter()
                    .min_by_key(|(_, v)| v.saved_ts)
                    .map(|(k, _)| k.clone())
                {
                    map.remove(&oldest);
                } else {
                    break;
                }
            }
            serde_json::to_string(&*map).ok()
        };
        if let Some(json) = serialized {
            let _ = std::fs::create_dir_all(&self.cache_dir);
            let tmp = self.cache_dir.join("search_snapshots.json.tmp");
            let dst = self.cache_dir.join("search_snapshots.json");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &dst);
            }
        }
    }

    fn host_lock(&self, host: &str) -> Arc<AsyncMutex<()>> {
        let mut g = self.host_locks.lock().unwrap();
        g.entry(host.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    async fn http_get(&self, raw_url: &str) -> HttpOutcome {
        let Ok(parsed) = Url::parse(raw_url) else {
            return HttpOutcome::Err("无效链接".to_string());
        };
        let host = parsed.host_str().unwrap_or("").to_lowercase();
        if host.is_empty() {
            return HttpOutcome::Err("无效域名".to_string());
        }
        let rem = self.agg_cooldown_remain(&host);
        if rem > 0 {
            return HttpOutcome::Throttled(rem);
        }

        let min_gap = if host.contains("cardnav")
            || host.contains("priceai")
            || host.contains("lowb")
            || host.contains("shukaplanet")
            || host == "t.me"
        {
            Duration::from_millis(2000)
        } else {
            Duration::from_millis(1500)
        };

        let lock = self.host_lock(&host);
        let _guard = lock.lock().await;

        let rem2 = self.agg_cooldown_remain(&host);
        if rem2 > 0 {
            return HttpOutcome::Throttled(rem2);
        }

        let sleep_dur = {
            let g = self.last_hit.lock().unwrap();
            g.get(&host).and_then(|t| min_gap.checked_sub(t.elapsed()))
        };
        if let Some(d) = sleep_dur {
            tokio::time::sleep(d).await;
        }

        let rem3 = self.agg_cooldown_remain(&host);
        if rem3 > 0 {
            return HttpOutcome::Throttled(rem3);
        }

        {
            let mut g = self.last_hit.lock().unwrap();
            g.insert(host.clone(), Instant::now());
        }

        let client = self.cfg.read().unwrap().client.clone();
        drop(_guard);

        let resp = match client.get(raw_url).send().await {
            Ok(r) => r,
            Err(e) => {
                if e.is_timeout() {
                    return HttpOutcome::Err("请求超时".to_string());
                }
                return HttpOutcome::Err("网络或代理连接失败".to_string());
            }
        };

        let code = resp.status().as_u16();
        if code == 401 {
            self.agg_cool
                .lock()
                .unwrap()
                .insert(host, (Instant::now(), AUTH_COOLDOWN_SECS));
            return HttpOutcome::Err("接口需鉴权 (HTTP 401)，已自动退避 60 分钟".to_string());
        }
        if matches!(code, 403 | 428 | 429) {
            self.agg_cool
                .lock()
                .unwrap()
                .insert(host, (Instant::now(), AGG_COOLDOWN_SECS));
            return HttpOutcome::Throttled(AGG_COOLDOWN_SECS as i64);
        }
        if code >= 400 {
            return HttpOutcome::Err(format!("HTTP {code}"));
        }
        match resp.bytes().await {
            Ok(b) => HttpOutcome::Ok(b.to_vec()),
            Err(_) => HttpOutcome::Err("读取响应失败".to_string()),
        }
    }

    // ── 6 大聚合源抓取 ──

    async fn fetch_cardnav(&self, query: &str, max_pages: usize) -> (Vec<Offer>, bool, i64, String) {
        let mut out = Vec::new();
        for page in 1..=max_pages {
            if page > 1 {
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            let u = format!(
                "https://cardnav.xyz/market?q={}&page={page}&pageSize=100",
                url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
            );
            let bytes = match self.http_get(&u).await {
                HttpOutcome::Ok(b) => b,
                HttpOutcome::Throttled(cd) => return (out, true, cd, String::new()),
                HttpOutcome::Err(e) => return (out, false, 0, e),
            };
            let html = String::from_utf8_lossy(&bytes);
            let mut root: Option<Value> = None;
            for cap in RE_SCRIPT_JSON.captures_iter(&html) {
                if let Some(m) = cap.get(1) {
                    if let Ok(v) = serde_json::from_str::<Value>(m.as_str()) {
                        if v.get("rows").is_some() {
                            root = Some(v);
                            break;
                        }
                    }
                }
            }
            let Some(root) = root else {
                if page == 1 {
                    return (out, false, 0, "页面结构变化或需验证".to_string());
                }
                break;
            };
            if let Some(rows) = root.get("rows").and_then(|v| v.as_array()) {
                for row in rows {
                    let stock = val_i64(row.get("stock"));
                    let in_stock = val_bool(row.get("inStock")) && stock.map_or(true, |s| s > 0);
                    if let Some(of) = make_offer(
                        "cardnav",
                        &val_str(row.get("name")),
                        val_f64(row.get("priceNumber")),
                        stock,
                        &val_str(row.get("siteName")),
                        &val_str(row.get("productUrl")),
                        &val_str(row.get("refreshTime")),
                        &val_str(row.get("autoCategory")),
                        in_stock,
                    ) {
                        out.push(of);
                    }
                }
            }
            let pc = val_i64(root.get("pageCount")).unwrap_or(1) as usize;
            if page >= pc {
                break;
            }
        }
        (out, false, 0, String::new())
    }

    fn parse_ldxp_offer(raw: &Value) -> Option<Offer> {
        let status = val_str(raw.get("stockStatus"));
        let known = matches!(status.as_str(), "sufficient" | "normal" | "low");
        let stock = val_i64(raw.get("stockCount"));
        let in_stock = known || stock.map_or(false, |s| s > 0);
        let mut of = make_offer(
            "ldxp",
            &val_str(raw.get("name")),
            val_f64(raw.get("price")),
            stock,
            &val_str(raw.get("shopName")),
            &val_str(raw.get("itemUrl")),
            &val_str(raw.get("updatedAt")),
            &val_str(raw.get("category")),
            in_stock,
        )?;
        of.stale_days = val_i64(raw.get("staleDays"));
        let tg = val_str(raw.get("telegram"));
        if !tg.is_empty() {
            of.telegram = Some(tg);
        }
        let su = val_str(raw.get("shopUrl"));
        if !su.is_empty() {
            of.shop_url = Some(su);
        }
        Some(of)
    }

    async fn fetch_ldxp(&self, query: &str, max_pages: usize) -> (Vec<Offer>, bool, i64, String) {
        let mut out = Vec::new();
        for page in 1..=max_pages {
            if page > 1 {
                tokio::time::sleep(Duration::from_millis(1500)).await;
            }
            let u = format!(
                "https://ldxp.qizhang.org/api/products?q={}&sort=relevance&page={page}&pageSize=60",
                url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
            );
            let bytes = match self.http_get(&u).await {
                HttpOutcome::Ok(b) => b,
                HttpOutcome::Throttled(cd) => return (out, true, cd, String::new()),
                HttpOutcome::Err(e) => return (out, false, 0, e),
            };
            let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
                if page == 1 {
                    return (out, false, 0, "返回非 JSON 数据".to_string());
                }
                break;
            };
            if let Some(items) = root.get("items").and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(offers) = item.get("offers").and_then(|v| v.as_array()) {
                        for raw in offers {
                            if let Some(of) = Self::parse_ldxp_offer(raw) {
                                out.push(of);
                            }
                        }
                    }
                }
            }
            let tp = val_i64(root.get("totalPages")).unwrap_or(1) as usize;
            if page >= tp {
                break;
            }
        }
        (out, false, 0, String::new())
    }

    async fn fetch_lowb(&self, query: &str, max_pages: usize) -> (Vec<Offer>, bool, i64, String) {
        let capped = max_pages.min(2);
        let needles: Vec<String> = query
            .to_lowercase()
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        let mut out = Vec::new();
        for page in 1..=capped {
            if page > 1 {
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            let u = format!(
                "https://lowb.cc/api/v1/public/products?q={}&page={page}&page_size=60",
                url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
            );
            let bytes = match self.http_get(&u).await {
                HttpOutcome::Ok(b) => b,
                HttpOutcome::Throttled(cd) => return (out, true, cd, String::new()),
                HttpOutcome::Err(e) => return (out, false, 0, e),
            };
            let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
                if page == 1 {
                    return (out, false, 0, "返回非 JSON 数据".to_string());
                }
                break;
            };
            if let Some(items) = root.get("items").and_then(|v| v.as_array()) {
                for it in items {
                    let av = val_str(it.get("availability"));
                    if !av.is_empty() && av != "active" {
                        continue;
                    }
                    let name = val_str(it.get("name"));
                    let cat = val_str(it.get("category_name"));
                    let hay = format!("{name} {cat}").to_lowercase();
                    if !needles.is_empty() && !needles.iter().any(|n| hay.contains(n)) {
                        continue;
                    }
                    let stock = val_i64(it.get("stock_count"));
                    let in_stock =
                        val_str(it.get("stock_status")) == "available" || stock.map_or(false, |s| s > 0);
                    if let Some(mut of) = make_offer(
                        "lowb",
                        &name,
                        val_f64(it.get("price")),
                        stock,
                        &val_str(it.get("shop_name")),
                        &val_str(it.get("product_url")),
                        &val_str(it.get("last_synced_at")),
                        &cat,
                        in_stock,
                    ) {
                        let del = val_str(it.get("delivery_type"));
                        if !del.is_empty() {
                            of.delivery = Some(del);
                        }
                        let pid = val_str(it.get("id"));
                        if !pid.is_empty() {
                            of.lowb_id = Some(pid);
                        }
                        out.push(of);
                    }
                }
            }
            let tp = val_i64(root.get("total_pages")).unwrap_or(1) as usize;
            if page >= tp {
                break;
            }
        }
        (out, false, 0, String::new())
    }

    async fn fetch_aiprobe(&self, query: &str, max_pages: usize) -> (Vec<Offer>, bool, i64, String) {
        let mut out = Vec::new();
        for page in 1..=max_pages {
            if page > 1 {
                tokio::time::sleep(Duration::from_millis(1500)).await;
            }
            let u = format!(
                "https://aiprobe.yumeapi.cn/api/v1/resources/catalog?q={}&page={page}",
                url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>()
            );
            let bytes = match self.http_get(&u).await {
                HttpOutcome::Ok(b) => b,
                HttpOutcome::Throttled(cd) => return (out, true, cd, String::new()),
                HttpOutcome::Err(e) => return (out, false, 0, e),
            };
            let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
                if page == 1 {
                    return (out, false, 0, "返回非 JSON 数据".to_string());
                }
                break;
            };
            if let Some(groups) = root.get("groups").and_then(|v| v.as_array()) {
                for g in groups {
                    if let Some(entries) = g.get("entries").and_then(|v| v.as_array()) {
                        for ent in entries {
                            let stock = val_i64(ent.get("stock"));
                            let in_stock = val_bool(ent.get("available")) && stock.map_or(true, |s| s > 0);
                            if let Some(of) = make_offer(
                                "aiprobe",
                                &val_str(ent.get("name")),
                                val_f64(ent.get("price")),
                                stock,
                                &val_str(ent.get("shop")),
                                &val_str(ent.get("url")),
                                &val_str(ent.get("checkedAt")),
                                &val_str(ent.get("category")),
                                in_stock,
                            ) {
                                out.push(of);
                            }
                        }
                    }
                }
            }
            let pc = val_i64(root.get("pages")).unwrap_or(1) as usize;
            if page >= pc {
                break;
            }
        }
        (out, false, 0, String::new())
    }

    async fn fetch_business(&self, force: bool) -> (Vec<Offer>, bool, i64, String) {
        if !force {
            if let Some((at, cached)) = self.biz_cache.lock().unwrap().as_ref() {
                if at.elapsed() < BIZ_CACHE_TTL {
                    return (cached.clone(), false, 0, String::new());
                }
            }
        }
        let bytes = match self
            .http_get("https://ldxp.qizhang.org/api/products?q=business&sort=relevance&page=1&pageSize=60")
            .await
        {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(cd) => return (Vec::new(), true, cd, String::new()),
            HttpOutcome::Err(e) => return (Vec::new(), false, 0, e),
        };
        let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
            return (Vec::new(), false, 0, "返回非 JSON 数据".to_string());
        };
        let mut out = Vec::new();
        if let Some(items) = root.get("items").and_then(|v| v.as_array()) {
            for item in items {
                if let Some(offers) = item.get("offers").and_then(|v| v.as_array()) {
                    for raw in offers {
                        let low = val_str(raw.get("name")).to_lowercase();
                        if !low.contains("business") || low.contains("notion") {
                            continue;
                        }
                        if let Some(of) = Self::parse_ldxp_offer(raw) {
                            out.push(of);
                        }
                    }
                }
            }
        }
        *self.biz_cache.lock().unwrap() = Some((Instant::now(), out.clone()));
        (out, false, 0, String::new())
    }

    fn filter_priceai(products: &[Value], gen_at: &str, query: &str) -> Vec<Offer> {
        let needles: Vec<String> = query
            .to_lowercase()
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        if needles.is_empty() {
            return Vec::new();
        }
        let mut out = Vec::new();
        for prod in products {
            let prod_hay = format!(
                "{} {} {} {} {}",
                val_str(prod.get("id")),
                val_str(prod.get("name")),
                val_str(prod.get("spec")),
                val_str(prod.get("platform")),
                val_str(prod.get("summary")),
            )
            .to_lowercase();
            let mut candidates: Vec<&Value> = Vec::new();
            if let Some(arr) = prod.get("top_offers").and_then(|v| v.as_array()) {
                candidates.extend(arr.iter());
            }
            if let Some(low) = prod.get("lowest_offer") {
                if low.is_object() {
                    candidates.push(low);
                }
            }
            for of in candidates {
                let title = val_str(of.get("title"));
                let hay = format!("{prod_hay} {}", title.to_lowercase());
                if !needles.iter().all(|n| hay.contains(n)) {
                    continue;
                }
                let mut store = val_str(of.get("source_store_name"));
                if store.is_empty() {
                    store = val_str(of.get("source_name"));
                }
                let in_stock = val_str(of.get("status")) == "in_stock"
                    || val_str(of.get("effective_status")) == "available";
                let ts = ["verified_at", "last_seen_at", "captured_at"]
                    .iter()
                    .map(|k| val_str(of.get(*k)))
                    .find(|s| !s.is_empty())
                    .or_else(|| {
                        let ls = val_str(prod.get("latest_seen_at"));
                        if !ls.is_empty() { Some(ls) } else { None }
                    })
                    .unwrap_or_else(|| gen_at.to_string());
                if let Some(mut made) = make_offer(
                    "priceai",
                    &title,
                    val_f64(of.get("price")),
                    val_i64(of.get("stock_count")),
                    &store,
                    &val_str(of.get("url")),
                    &ts,
                    &val_str(prod.get("name")),
                    in_stock,
                ) {
                    let fr = val_str(of.get("freshness_status"));
                    if !fr.is_empty() {
                        made.freshness = Some(fr);
                    }
                    if let Some(mq) = val_i64(of.get("min_order_quantity")) {
                        if mq > 1 {
                            made.min_qty = Some(mq);
                        }
                    }
                    out.push(made);
                }
            }
        }
        out
    }

    async fn fetch_priceai(&self, query: &str, force: bool) -> (Vec<Offer>, bool, i64, String) {
        if !force {
            if let Some((at, gen_at, prods)) = self.priceai_cache.lock().unwrap().as_ref() {
                if at.elapsed() < AUX_CACHE_TTL {
                    return (Self::filter_priceai(prods, gen_at, query), false, 0, String::new());
                }
            }
        }
        let p_bytes = match self.http_get("https://data.priceai.cc/latest.json").await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(cd) => return (Vec::new(), true, cd, String::new()),
            HttpOutcome::Err(e) => return (Vec::new(), false, 0, e),
        };
        let Ok(ptr) = serde_json::from_slice::<Value>(&p_bytes) else {
            return (Vec::new(), false, 0, "快照索引解析失败".to_string());
        };
        let snap_url = val_str(ptr.get("snapshot_url"));
        let gen_at = val_str(ptr.get("generated_at"));
        if snap_url.is_empty() {
            return (Vec::new(), false, 0, "快照索引缺失".to_string());
        }
        let s_bytes = match self.http_get(&snap_url).await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(cd) => return (Vec::new(), true, cd, String::new()),
            HttpOutcome::Err(e) => return (Vec::new(), false, 0, e),
        };
        let Ok(snap) = serde_json::from_slice::<Value>(&s_bytes) else {
            return (Vec::new(), false, 0, "快照 JSON 格式异常".to_string());
        };
        let Some(prods) = snap.get("products").and_then(|v| v.as_array()).cloned() else {
            return (Vec::new(), false, 0, "快照缺少 products 字段".to_string());
        };
        let out = Self::filter_priceai(&prods, &gen_at, query);
        *self.priceai_cache.lock().unwrap() = Some((Instant::now(), gen_at, prods));
        (out, false, 0, String::new())
    }

    fn filter_shuka(items: &[Value], query: &str) -> Vec<Offer> {
        let needles: Vec<String> = query
            .to_lowercase()
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        if needles.is_empty() {
            return Vec::new();
        }
        let mut out = Vec::new();
        for it in items {
            let title = val_str(it.get("title"));
            let variant = val_str(it.get("variant"));
            let delivery = val_str(it.get("delivery"));
            let hay = format!("{title} {variant} {delivery}").to_lowercase();
            if !needles.iter().all(|n| hay.contains(n)) {
                continue;
            }
            let stock = val_i64(it.get("stock"));
            let in_stock = stock.map_or(true, |s| s > 0);
            if let Some(mut made) = make_offer(
                "shuka",
                &title,
                val_f64(it.get("price")),
                stock,
                &val_str(it.get("shop")),
                &val_str(it.get("url")),
                &val_str(it.get("refreshed")),
                &variant,
                in_stock,
            ) {
                let w = val_str(it.get("warranty"));
                if !w.is_empty() {
                    if made.warranty_days.is_none() {
                        let (wd, wh) = parse_warranty(&made.title, Some(&w));
                        made.warranty_days = wd;
                        made.warranty_hours = wh;
                    }
                    made.warranty = Some(w);
                }
                if !delivery.is_empty() {
                    made.delivery = Some(delivery);
                }
                out.push(made);
            }
        }
        out
    }

    async fn fetch_shuka(&self, query: &str, force: bool) -> (Vec<Offer>, bool, i64, String) {
        if !force {
            if let Some((at, items)) = self.shuka_cache.lock().unwrap().as_ref() {
                if at.elapsed() < AUX_CACHE_TTL {
                    return (Self::filter_shuka(items, query), false, 0, String::new());
                }
            }
        }
        let bytes = match self.http_get("https://shukaplanet.com/api/prices.json").await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(cd) => return (Vec::new(), true, cd, String::new()),
            HttpOutcome::Err(e) => return (Vec::new(), false, 0, e),
        };
        let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
            return (Vec::new(), false, 0, "数卡星球 JSON 格式异常".to_string());
        };
        let Some(items) = root.get("items").and_then(|v| v.as_array()).cloned() else {
            return (Vec::new(), false, 0, "数卡星球缺少 items 字段".to_string());
        };
        let out = Self::filter_shuka(&items, query);
        *self.shuka_cache.lock().unwrap() = Some((Instant::now(), items));
        (out, false, 0, String::new())
    }

    fn overlay_verified(&self, items: Vec<Offer>) -> Vec<Offer> {
        items
            .into_iter()
            .map(|mut it| {
                if let Some(v) = self.shield.get_cached(&it.url) {
                    it.verified = true;
                    it.real_price = v.real_price;
                    it.real_max_price = v.max_price;
                    it.real_stock = v.real_stock;
                    it.listed = Some(v.listed);
                    it.in_stock = v.in_stock;
                    it.verified_at = Some(v.verified_at);
                    it.verify_method = Some(v.method);
                }
                it
            })
            .collect()
    }

    pub async fn search_stream<F>(
        self: &Arc<Self>,
        seq: u64,
        query: &str,
        force: bool,
        mut on_chunk: F,
    ) -> SearchResponse
    where
        F: FnMut(SearchStreamChunk),
    {
        let key = query.trim().to_lowercase();
        if !force {
            if let Some(entry) = self.search_cache.lock().unwrap().get(&key).cloned() {
                if entry.at.elapsed() < SEARCH_CACHE_TTL {
                    let resp = SearchResponse {
                        items: self.overlay_verified(entry.items),
                        status: entry.status,
                        cached: true,
                        fetched_at: entry.fetched_at,
                        shield: self.shield_snapshot(),
                    };
                    on_chunk(SearchStreamChunk {
                        seq,
                        query: query.to_string(),
                        done_sources: resp.status.len(),
                        total_sources: resp.status.len(),
                        finished: true,
                        from_snapshot: false,
                        items: resp.items.clone(),
                        status: resp.status.clone(),
                        cached: true,
                        fetched_at: resp.fetched_at.clone(),
                        shield: resp.shield.clone(),
                    });
                    return resp;
                }
            }
            // SWR 策略：若存在本地磁盘快照，0ms 先推送旧快照实现冷启动瞬开
            if let Some(snap) = self.get_disk_snapshot(query) {
                on_chunk(SearchStreamChunk {
                    seq,
                    query: query.to_string(),
                    done_sources: 0,
                    total_sources: 1,
                    finished: false,
                    from_snapshot: true,
                    items: snap.items,
                    status: snap.status,
                    cached: true,
                    fetched_at: snap.fetched_at,
                    shield: snap.shield,
                });
            }
        }

        let (enabled, max_p) = {
            let cfg = self.cfg.read().unwrap();
            (cfg.enabled_sources.clone(), cfg.max_pages)
        };

        let mut join_set: tokio::task::JoinSet<(&'static str, Vec<Offer>, SourceStatus)> =
            tokio::task::JoinSet::new();
        let spawn_into = |js: &mut tokio::task::JoinSet<(&'static str, Vec<Offer>, SourceStatus)>,
                          name: &'static str,
                          fut: std::pin::Pin<
            Box<dyn std::future::Future<Output = (Vec<Offer>, bool, i64, String)> + Send>,
        >| {
            js.spawn(async move {
                let t0 = Instant::now();
                let (offers, throttled, cd, err) = fut.await;
                let ms = t0.elapsed().as_millis() as u64;
                let detail = if throttled {
                    format!(
                        "源站限流或需要人机验证，自动冷却剩余约 {} 秒",
                        if cd > 0 { cd } else { AGG_COOLDOWN_SECS as i64 }
                    )
                } else {
                    err.clone()
                };
                let st = SourceStatus {
                    count: offers.len(),
                    ok: !throttled && err.is_empty(),
                    throttled,
                    cooldown: cd,
                    error: detail,
                    ms,
                };
                (name, offers, st)
            });
        };

        if *enabled.get("shuka").unwrap_or(&true) {
            let me = Arc::clone(self);
            let q = query.to_string();
            spawn_into(&mut join_set, "shuka", Box::pin(async move { me.fetch_shuka(&q, force).await }));
        }
        if *enabled.get("priceai").unwrap_or(&true) {
            let me = Arc::clone(self);
            let q = query.to_string();
            spawn_into(&mut join_set, "priceai", Box::pin(async move { me.fetch_priceai(&q, force).await }));
        }
        if *enabled.get("ldxp").unwrap_or(&true) {
            let me = Arc::clone(self);
            let q = query.to_string();
            spawn_into(&mut join_set, "ldxp", Box::pin(async move { me.fetch_ldxp(&q, max_p).await }));
        }
        if *enabled.get("lowb").unwrap_or(&true) {
            let me = Arc::clone(self);
            let q = query.to_string();
            spawn_into(&mut join_set, "lowb", Box::pin(async move { me.fetch_lowb(&q, max_p).await }));
        }
        if *enabled.get("cardnav").unwrap_or(&true) {
            let me = Arc::clone(self);
            let q = query.to_string();
            let cp = (max_p + 1).min(5);
            spawn_into(&mut join_set, "cardnav", Box::pin(async move { me.fetch_cardnav(&q, cp).await }));
        }
        if *enabled.get("aiprobe").unwrap_or(&false) {
            let me = Arc::clone(self);
            let q = query.to_string();
            spawn_into(&mut join_set, "aiprobe", Box::pin(async move { me.fetch_aiprobe(&q, max_p).await }));
        }
        // 仅在搜索 Team / Business / Codex / GPT 相关词时触发 Business 通道，避免搜 Gemini/Claude 白排队
        if *enabled.get("business").unwrap_or(&true) && is_business_query(query) {
            let me = Arc::clone(self);
            spawn_into(&mut join_set, "business", Box::pin(async move { me.fetch_business(force).await }));
        }

        let total_sources = join_set.len();
        let mut done_sources = 0usize;
        let mut all = Vec::new();
        let mut status = HashMap::new();

        while let Some(res) = join_set.join_next().await {
            done_sources += 1;
            if let Ok((name, offers, st)) = res {
                all.extend(offers);
                status.insert(name.to_string(), st);
            }
            let finished = done_sources >= total_sources;
            let merged_now = merge_offers(all.clone());
            let stamp_now = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
            let overlaid = self.overlay_verified(merged_now.clone());

            if finished {
                {
                    let mut cache = self.search_cache.lock().unwrap();
                    cache.insert(
                        key.clone(),
                        SearchCacheEntry {
                            at: Instant::now(),
                            fetched_at: stamp_now.clone(),
                            items: merged_now.clone(),
                            status: status.clone(),
                        },
                    );
                    if cache.len() > 40 {
                        if let Some(oldest) = cache
                            .iter()
                            .min_by_key(|(_, v)| v.at)
                            .map(|(k, _)| k.clone())
                        {
                            cache.remove(&oldest);
                        }
                    }
                }
                if !merged_now.is_empty() {
                    self.save_disk_snapshot(&key, &stamp_now, &merged_now, &status);
                }
            }

            on_chunk(SearchStreamChunk {
                seq,
                query: query.to_string(),
                done_sources,
                total_sources,
                finished,
                from_snapshot: false,
                items: overlaid,
                status: status.clone(),
                cached: false,
                fetched_at: stamp_now,
                shield: self.shield_snapshot(),
            });
        }

        let merged = merge_offers(all);
        let stamp = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
        SearchResponse {
            items: self.overlay_verified(merged),
            status,
            cached: false,
            fetched_at: stamp,
            shield: self.shield_snapshot(),
        }
    }

    pub async fn search_all(self: &Arc<Self>, query: &str, force: bool) -> SearchResponse {
        self.search_stream(0, query, force, |_| {}).await
    }

    // ── 多渠道目录：TG / 供货频道 + 在线 API 中转站 + TG 公开预览验真 ──

    pub async fn fetch_channels(&self, kind: &str, force: bool) -> ChannelsPayload {
        if kind == "relays" {
            if !force {
                if let Some((at, payload)) = self.relays_cache.lock().unwrap().as_ref() {
                    if at.elapsed() < AUX_CACHE_TTL {
                        return payload.clone();
                    }
                }
            }
            let bytes = match self
                .http_get("https://lowb.cc/api/v1/public/relays?online_only=true&page=1&page_size=100")
                .await
            {
                HttpOutcome::Ok(b) => b,
                HttpOutcome::Throttled(_) => {
                    return ChannelsPayload {
                        ok: false,
                        kind: "relays".to_string(),
                        total: 0,
                        items: Vec::new(),
                        error: Some("源站冷却中，请稍后再试".to_string()),
                    }
                }
                HttpOutcome::Err(e) => {
                    return ChannelsPayload {
                        ok: false,
                        kind: "relays".to_string(),
                        total: 0,
                        items: Vec::new(),
                        error: Some(e),
                    }
                }
            };
            let root: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            let mut clean = Vec::new();
            if let Some(arr) = root.get("items").and_then(|v| v.as_array()) {
                for it in arr {
                    let u = val_str(it.get("url"));
                    if (!u.starts_with("http://") && !u.starts_with("https://")) || !val_bool(it.get("online")) {
                        continue;
                    }
                    let tags: Vec<String> = it
                        .get("tags")
                        .and_then(|v| v.as_array())
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    let relay = RelayChannel {
                        id: {
                            let id = val_str(it.get("id"));
                            if id.is_empty() { u.clone() } else { id }
                        },
                        name: tidy(&val_str(it.get("name"))),
                        url: u,
                        hostname: val_str(it.get("hostname")),
                        system: val_str(it.get("system_label")),
                        latency_ms: val_i64(it.get("latency_ms")).unwrap_or(0),
                        uptime_30d: val_f64(it.get("uptime_30d_pct")).unwrap_or(0.0),
                        register_enabled: val_bool(it.get("register_enabled")),
                        tags,
                    };
                    if let Ok(v) = serde_json::to_value(relay) {
                        clean.push(v);
                    }
                }
            }
            let payload = ChannelsPayload {
                ok: true,
                kind: "relays".to_string(),
                total: clean.len(),
                items: clean,
                error: None,
            };
            *self.relays_cache.lock().unwrap() = Some((Instant::now(), payload.clone()));
            return payload;
        }

        if !force {
            if let Some((at, payload)) = self.suppliers_cache.lock().unwrap().as_ref() {
                if at.elapsed() < AUX_CACHE_TTL {
                    return payload.clone();
                }
            }
        }
        let bytes = match self
            .http_get("https://lowb.cc/api/v1/public/suppliers?page=1&page_size=100")
            .await
        {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return ChannelsPayload {
                    ok: false,
                    kind: "tg".to_string(),
                    total: 0,
                    items: Vec::new(),
                    error: Some("源站冷却中，请稍后再试".to_string()),
                }
            }
            HttpOutcome::Err(e) => {
                return ChannelsPayload {
                    ok: false,
                    kind: "tg".to_string(),
                    total: 0,
                    items: Vec::new(),
                    error: Some(e),
                }
            }
        };
        let root: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        let mut clean = Vec::new();
        if let Some(arr) = root.get("items").and_then(|v| v.as_array()) {
            for it in arr {
                let u = val_str(it.get("url"));
                if !u.starts_with("http://") && !u.starts_with("https://") {
                    continue;
                }
                let (ls, ts) = parse_timestamp(&val_str(it.get("last_seen_at")));
                let tags: Vec<String> = it
                    .get("tags")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let sup = SupplierChannel {
                    id: {
                        let id = val_str(it.get("id"));
                        if id.is_empty() { u.clone() } else { id }
                    },
                    name: tidy(&val_str(it.get("name"))),
                    url: u,
                    hostname: val_str(it.get("hostname")),
                    platform: {
                        let p = val_str(it.get("platform"));
                        if p.is_empty() { "website".to_string() } else { p }
                    },
                    tags,
                    mentions_30d: val_i64(it.get("mention_count_30d")).unwrap_or(0),
                    last_seen: ls,
                    last_seen_ts: ts,
                };
                if let Ok(v) = serde_json::to_value(sup) {
                    clean.push(v);
                }
            }
        }
        let payload = ChannelsPayload {
            ok: true,
            kind: "tg".to_string(),
            total: clean.len(),
            items: clean,
            error: None,
        };
        *self.suppliers_cache.lock().unwrap() = Some((Instant::now(), payload.clone()));
        payload
    }

    pub async fn verify_tg_channel(&self, raw_url: &str) -> TgPreviewResult {
        let Ok(u) = Url::parse(raw_url.trim()) else {
            return TgPreviewResult {
                ok: false,
                url: raw_url.to_string(),
                alive: false,
                title: String::new(),
                subscribers: String::new(),
                recent_messages: Vec::new(),
                error: "链接格式无效".to_string(),
            };
        };
        let host = u.host_str().unwrap_or("").to_lowercase();
        if host != "t.me" && host != "telegram.me" {
            return TgPreviewResult {
                ok: false,
                url: raw_url.to_string(),
                alive: false,
                title: String::new(),
                subscribers: String::new(),
                recent_messages: Vec::new(),
                error: "仅支持 t.me 公开频道核验".to_string(),
            };
        }
        let handle = u.path().trim_matches('/').trim_start_matches("s/");
        if handle.is_empty() || handle.starts_with('+') || handle.contains('/') {
            return TgPreviewResult {
                ok: false,
                url: raw_url.to_string(),
                alive: false,
                title: String::new(),
                subscribers: String::new(),
                recent_messages: Vec::new(),
                error: "私有邀请链接或机器人暂不支持网页预览".to_string(),
            };
        }
        let bytes = match self.http_get(&format!("https://t.me/s/{handle}")).await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return TgPreviewResult {
                    ok: false,
                    url: raw_url.to_string(),
                    alive: false,
                    title: String::new(),
                    subscribers: String::new(),
                    recent_messages: Vec::new(),
                    error: "Telegram 预览节流冷却中".to_string(),
                }
            }
            HttpOutcome::Err(e) => {
                return TgPreviewResult {
                    ok: false,
                    url: raw_url.to_string(),
                    alive: false,
                    title: String::new(),
                    subscribers: String::new(),
                    recent_messages: Vec::new(),
                    error: e,
                }
            }
        };
        let html = String::from_utf8_lossy(&bytes);
        let title = RE_TG_TITLE
            .captures(&html)
            .and_then(|c| c.get(1))
            .map(|m| tidy(&RE_HTML_TAGS.replace_all(m.as_str(), " ")))
            .unwrap_or_default();
        let subscribers = RE_TG_SUBS
            .captures(&html)
            .and_then(|c| c.get(1))
            .map(|m| tidy(m.as_str()))
            .unwrap_or_default();
        let msgs: Vec<String> = RE_TG_MSGS
            .captures_iter(&html)
            .filter_map(|c| c.get(1).map(|m| m.as_str()))
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .take(2)
            .filter_map(|raw| {
                let mut plain = tidy(&RE_HTML_TAGS.replace_all(raw, " "));
                if plain.chars().count() > 180 {
                    plain = plain.chars().take(180).collect::<String>() + "…";
                }
                if plain.is_empty() { None } else { Some(plain) }
            })
            .collect();
        let alive = !title.is_empty() || !msgs.is_empty();
        TgPreviewResult {
            ok: alive,
            url: raw_url.to_string(),
            alive,
            title,
            subscribers,
            recent_messages: msgs,
            error: if alive {
                String::new()
            } else {
                "该频道未开启公开预览或已失效/私密".to_string()
            },
        }
    }

    // ── 新增：大盘 30 天价格走势、单品 90 天历史曲线、实时降价/补货异动流 ──

    pub async fn fetch_market_catalog(&self, force: bool) -> MarketCatalogResponse {
        if !force {
            if let Some((at, cached)) = self.catalog_cache.lock().unwrap().as_ref() {
                if at.elapsed() < AUX_CACHE_TTL {
                    return cached.clone();
                }
            }
        }
        let bytes = match self.http_get("https://lowb.cc/api/v1/public/catalog").await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return MarketCatalogResponse {
                    ok: false,
                    total_products: 0,
                    total_in_stock: 0,
                    categories: Vec::new(),
                    error: Some("大盘行情冷却中".to_string()),
                }
            }
            HttpOutcome::Err(e) => {
                return MarketCatalogResponse {
                    ok: false,
                    total_products: 0,
                    total_in_stock: 0,
                    categories: Vec::new(),
                    error: Some(e),
                }
            }
        };
        let root: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        let mut categories = Vec::new();
        if let Some(arr) = root.get("categories").and_then(|v| v.as_array()) {
            for c in arr {
                let code = val_str(c.get("code"));
                let name = val_str(c.get("name"));
                if code.is_empty() || name.is_empty() {
                    continue;
                }
                let trend_7d = c
                    .get("trend_7d")
                    .and_then(|v| v.as_array())
                    .map(|ta| {
                        ta.iter()
                            .filter_map(|p| {
                                Some(MiniTrendPoint {
                                    stat_date: val_str(p.get("stat_date")),
                                    min_price: val_f64(p.get("min_price"))?,
                                    median_price: val_f64(p.get("median_price")).unwrap_or(0.0),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                categories.push(MarketCategory {
                    code,
                    name,
                    platform_key: val_str(c.get("platform_key")),
                    count: val_i64(c.get("count")).unwrap_or(0),
                    in_stock_count: val_i64(c.get("in_stock_count")).unwrap_or(0),
                    shop_count: val_i64(c.get("shop_count")).unwrap_or(0),
                    min_price: val_f64(c.get("min_price")).unwrap_or(0.0),
                    warranty_min_price: val_f64(c.get("warranty_min_price")),
                    p25_price: val_f64(c.get("p25_price")),
                    median_price: val_f64(c.get("median_price")),
                    trend_delta_pct: val_f64(c.get("trend_delta_pct")),
                    trend_7d,
                });
            }
        }
        let resp = MarketCatalogResponse {
            ok: true,
            total_products: val_i64(root.get("total_products")).unwrap_or(0),
            total_in_stock: val_i64(root.get("total_in_stock")).unwrap_or(0),
            categories,
            error: None,
        };
        *self.catalog_cache.lock().unwrap() = Some((Instant::now(), resp.clone()));
        resp
    }

    pub async fn fetch_category_trend(&self, code: &str, days: u32) -> CategoryTrendResponse {
        let key = format!("{code}:{days}");
        if let Some((at, cached)) = self.trend_cache.lock().unwrap().get(&key) {
            if at.elapsed() < AUX_CACHE_TTL {
                return cached.clone();
            }
        }
        let safe_code: String = code
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        let url = format!(
            "https://lowb.cc/api/v1/public/categories/{safe_code}/trend?days={}",
            days.clamp(7, 90)
        );
        let bytes = match self.http_get(&url).await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return CategoryTrendResponse {
                    ok: false,
                    code: safe_code,
                    points: Vec::new(),
                    error: Some("走势接口冷却中".to_string()),
                }
            }
            HttpOutcome::Err(e) => {
                return CategoryTrendResponse {
                    ok: false,
                    code: safe_code,
                    points: Vec::new(),
                    error: Some(e),
                }
            }
        };
        let arr: Vec<Value> = serde_json::from_slice(&bytes).unwrap_or_default();
        let points = arr
            .iter()
            .filter_map(|p| {
                Some(CategoryTrendPoint {
                    stat_date: val_str(p.get("stat_date")),
                    product_count: val_i64(p.get("product_count")).unwrap_or(0),
                    in_stock_count: val_i64(p.get("in_stock_count")).unwrap_or(0),
                    shop_count: val_i64(p.get("shop_count")).unwrap_or(0),
                    min_price: val_f64(p.get("min_price"))?,
                    p25_price: val_f64(p.get("p25_price")),
                    median_price: val_f64(p.get("median_price")),
                })
            })
            .collect();
        let resp = CategoryTrendResponse {
            ok: true,
            code: safe_code,
            points,
            error: None,
        };
        self.trend_cache
            .lock()
            .unwrap()
            .insert(key, (Instant::now(), resp.clone()));
        resp
    }

    pub async fn fetch_market_changes(&self, kind: &str) -> MarketChangesResponse {
        let safe_kind = match kind {
            "price_drop" | "restock" | "first_seen" | "price_up" | "all" => kind,
            _ => "price_drop",
        };
        let url = format!("https://lowb.cc/api/v1/public/changes?kind={safe_kind}&limit=60");
        let bytes = match self.http_get(&url).await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return MarketChangesResponse {
                    ok: false,
                    kind: safe_kind.to_string(),
                    items: Vec::new(),
                    error: Some("异动接口冷却中".to_string()),
                }
            }
            HttpOutcome::Err(e) => {
                return MarketChangesResponse {
                    ok: false,
                    kind: safe_kind.to_string(),
                    items: Vec::new(),
                    error: Some(e),
                }
            }
        };
        let arr: Vec<Value> = serde_json::from_slice(&bytes).unwrap_or_default();
        let items = arr
            .iter()
            .filter_map(|e| {
                let name = tidy(&val_str(e.get("product_name")));
                if name.is_empty() {
                    return None;
                }
                let (obs_local, _) = parse_timestamp(&val_str(e.get("observed_at")));
                Some(MarketChangeEvent {
                    id: val_i64(e.get("id")).unwrap_or(0),
                    product_id: val_str(e.get("product_id")),
                    product_name: name,
                    shop_name: tidy(&val_str(e.get("shop_name"))),
                    category_code: val_str(e.get("category_code")),
                    category_name: val_str(e.get("category_name")),
                    change_type: val_str(e.get("change_type")),
                    old_price: val_f64(e.get("old_price")),
                    new_price: val_f64(e.get("new_price")),
                    price_delta_pct: val_f64(e.get("price_delta_pct")),
                    old_stock: val_i64(e.get("old_stock")),
                    new_stock: val_i64(e.get("new_stock")),
                    observed_at: obs_local,
                })
            })
            .collect();
        MarketChangesResponse {
            ok: true,
            kind: safe_kind.to_string(),
            items,
            error: None,
        }
    }

    pub async fn fetch_product_history(&self, product_id: &str, days: u32) -> ProductHistoryResponse {
        let safe_id: String = product_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if safe_id.is_empty() {
            return ProductHistoryResponse {
                ok: false,
                product_id: String::new(),
                product_url: None,
                points: Vec::new(),
                error: Some("无效商品 ID".to_string()),
            };
        }
        let url = format!(
            "https://lowb.cc/api/v1/public/products/{safe_id}?days={}",
            days.clamp(7, 90)
        );
        let bytes = match self.http_get(&url).await {
            HttpOutcome::Ok(b) => b,
            HttpOutcome::Throttled(_) => {
                return ProductHistoryResponse {
                    ok: false,
                    product_id: safe_id,
                    product_url: None,
                    points: Vec::new(),
                    error: Some("历史接口冷却中".to_string()),
                }
            }
            HttpOutcome::Err(e) => {
                return ProductHistoryResponse {
                    ok: false,
                    product_id: safe_id,
                    product_url: None,
                    points: Vec::new(),
                    error: Some(e),
                }
            }
        };
        let root: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        let product_url = root
            .get("product")
            .and_then(|p| p.get("product_url"))
            .and_then(|v| v.as_str())
            .map(String::from);
        let mut points = Vec::new();
        if let Some(hist) = root.get("history").and_then(|v| v.as_array()) {
            for h in hist {
                let Some(price) = val_f64(h.get("new_price")).or_else(|| val_f64(h.get("old_price"))) else {
                    continue;
                };
                if price <= 0.0 {
                    continue;
                }
                let (date, ts) = parse_timestamp(&val_str(h.get("observed_at")));
                points.push(ProductHistoryPoint {
                    ts,
                    date,
                    price,
                    stock: val_i64(h.get("new_stock")),
                    change_type: val_str(h.get("change_type")),
                });
            }
        }
        points.sort_by_key(|p| p.ts);
        ProductHistoryResponse {
            ok: true,
            product_id: safe_id,
            product_url,
            points,
            error: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shield::{now_unix_f64, QuotaDecision};

    #[test]
    fn test_tier_of() {
        assert_eq!(tier_of("Team 20x 真头车长效"), 20);
        assert_eq!(tier_of("10XTeam 质保首登"), 10);
        assert_eq!(tier_of("G歌 5x team 独享"), 5);
        assert_eq!(tier_of("codex PLUS/Team2X"), 2);
        assert_eq!(tier_of("48个月team 8折优惠码"), 0);
    }

    #[test]
    fn test_fake_link_and_bait() {
        assert!(!is_valid_product_url("https://example.com/"));
        assert!(!is_valid_product_url("javascript:alert(1)"));
        assert!(is_valid_product_url("https://wzyp.cn/item/b9jay2"));
        assert!(is_suspect_bait("48个月team 8折优惠码"));
        assert!(is_suspect_bait("1元补差价专拍链接"));
        assert!(!is_suspect_bait("ChatGPT Team 5x 独享席位 质保30天"));
    }

    #[test]
    fn test_merge_freshness_first() {
        let stale = make_offer(
            "cardnav",
            "Team 5x",
            Some(30.0),
            Some(5),
            "ShopA",
            "https://wzyp.cn/item/abc",
            "2026-12-28T00:00:00Z",
            "Team",
            true,
        )
        .unwrap();
        let fresh = make_offer(
            "priceai",
            "Team 5x Business",
            Some(45.0),
            Some(10),
            "ShopA",
            "https://wzyp.cn/item/abc",
            "2026-12-30T10:00:00Z",
            "Team",
            true,
        )
        .unwrap();
        let merged = merge_offers(vec![stale, fresh]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].price, 45.0);
        assert_eq!(merged[0].alt_min_price, Some(30.0));
        assert_eq!(merged[0].alt_max_price, Some(45.0));
        assert!(merged[0].business);
        assert_eq!(merged[0].sources.len(), 2);
    }

    #[test]
    fn test_shield_quota_cache_and_waf() {
        let tmp = std::env::temp_dir().join(format!("aph_test_{}", rand::random::<u64>()));
        let shield = AntiBanShield::new(tmp.clone());

        let norm = match shield.check_and_acquire("https://wzyp.cn/item/one") {
            QuotaDecision::Allowed { norm_url, .. } => norm_url,
            _ => panic!("expected first verify allowed"),
        };
        shield.record_success(
            &norm,
            VerifyEntry {
                listed: true,
                in_stock: true,
                real_price: Some(43.0),
                max_price: None,
                real_stock: Some(12),
                verified_at: "2026-12-30 20:00:00".to_string(),
                verified_ts: now_unix_f64(),
                method: "test".to_string(),
            },
        );

        match shield.check_and_acquire("https://wzyp.cn/item/one") {
            QuotaDecision::Cached { entry, .. } => assert_eq!(entry.real_price, Some(43.0)),
            _ => panic!("expected cache hit"),
        }

        match shield.check_and_acquire("https://wzyp.cn/item/two") {
            QuotaDecision::Blocked(r) => assert!(r.blocked),
            _ => panic!("expected anti-ban cooldown block"),
        }

        shield.record_waf("shop.example.com", "https://shop.example.com/item/x", 520);
        match shield.check_and_acquire("https://shop.example.com/item/y") {
            QuotaDecision::Blocked(r) => assert!(r.waf && r.blocked),
            _ => panic!("expected WAF circuit breaker"),
        }

        let _ = std::fs::remove_dir_all(tmp);
    }

    #[test]
    fn test_delivery_mode_and_warranty_and_unit_price() {
        assert_eq!(
            parse_delivery_mode("【仅反代无账密】codex PLUS/Team2X 仅提供sub2/cpa格式"),
            Some("proxy".to_string())
        );
        assert_eq!(
            parse_delivery_mode("Gemini12个月Plus激活链接|需要绑卡"),
            Some("invite".to_string())
        );
        assert_eq!(
            parse_delivery_mode("ChatGPT Plus 独享成品号 带原邮可改密"),
            Some("account".to_string())
        );
        assert_eq!(
            parse_delivery_mode("Team 10x 旗舰大头车席位"),
            Some("seat".to_string())
        );

        assert_eq!(parse_warranty("无任何质保！", None), (Some(-1), None));
        assert_eq!(parse_warranty("质保首登", None), (Some(0), None));
        assert_eq!(parse_warranty("质保24小时Plus订阅", None), (Some(1), Some(24)));
        assert_eq!(
            parse_warranty("Team 10X | 质保2H 只质保封号 封空间", None),
            (Some(1), Some(2))
        );
        assert_eq!(
            parse_warranty("【质保1小时】不质保降智限流负载，默认降智", None),
            (Some(1), Some(1))
        );
        assert_eq!(parse_warranty("质保一小时 支持Codex", None), (Some(1), Some(1)));
        assert_eq!(parse_warranty("不质保降智限流，默认降智", None), (None, None));
        assert_eq!(parse_warranty("质保30天包补", None), (Some(30), None));
        assert_eq!(parse_warranty("质保3个月", None), (Some(90), None));
        assert_eq!(parse_warranty("翻车包补长效车", None), (Some(365), None));

        let of = make_offer(
            "ldxp",
            "Team 10x 独享成品号 质保30天",
            Some(45.0),
            Some(12),
            "良心小店",
            "https://wzyp.cn/item/xyz123",
            "2026-12-30T10:00:00Z",
            "Team",
            true,
        )
        .unwrap();
        assert_eq!(of.tier, 10);
        assert_eq!(of.unit_price, Some(4.5));
        assert_eq!(of.delivery_mode.as_deref(), Some("account"));
        assert_eq!(of.warranty_days, Some(30));
    }

    #[test]
    fn test_tutorial_bait_and_business_query_guard() {
        assert!(is_suspect_bait("Gemini登陆教程（仅文字教程，不含账号，不含客服指导）"));
        assert!(is_business_query("team 5x"));
        assert!(is_business_query("codex"));
        assert!(!is_business_query("gemini"));
        assert!(!is_business_query("claude max"));
    }

    #[test]
    fn test_parse_ldxp_offer_fixture_and_disk_snapshot() {
        let raw = serde_json::json!({
            "name": "Team 5x 长效车 质保30天",
            "price": 32.5,
            "stockCount": 8,
            "stockStatus": "normal",
            "shopName": "测试店",
            "itemUrl": "https://www.16688.com.cn/item/998877",
            "updatedAt": "2026-12-30T12:00:00Z",
            "category": "ChatGPT",
            "telegram": "@test_shop"
        });
        let of = HubEngine::parse_ldxp_offer(&raw).expect("ldxp fixture should parse");
        assert_eq!(of.shop_host, "www.16688.com.cn");
        assert_eq!(of.tier, 5);
        assert_eq!(of.unit_price, Some(6.5));
        assert_eq!(of.warranty_days, Some(30));
        assert_eq!(of.telegram.as_deref(), Some("@test_shop"));

        let tmp = std::env::temp_dir().join(format!("aph_snap_test_{}", rand::random::<u64>()));
        let eng1 = HubEngine::new(Some(tmp.clone()));
        let mut st = HashMap::new();
        st.insert(
            "ldxp".to_string(),
            SourceStatus {
                count: 1,
                ok: true,
                throttled: false,
                cooldown: 0,
                error: String::new(),
                ms: 120,
            },
        );
        eng1.save_disk_snapshot("team", "2026-12-30 20:00:00", &[of.clone()], &st);

        // Reload engine from disk and confirm instant SWR snapshot recovery
        let eng2 = HubEngine::new(Some(tmp.clone()));
        let snap = eng2.get_disk_snapshot("TEAM").expect("disk snapshot should reload");
        assert_eq!(snap.items.len(), 1);
        assert_eq!(snap.items[0].price, 32.5);
        assert!(snap.cached);
        let _ = std::fs::remove_dir_all(tmp);
    }
}
