use crate::models::{ShieldRules, ShieldStatus, ShopHostQuota, VerifyEntry, VerifyResult};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

pub const VERIFY_GLOBAL_GAP: f64 = 3.0;
pub const VERIFY_MAX_PER_HOUR: usize = 15;
pub const VERIFY_WAF_COOLDOWN: f64 = 3600.0;

#[derive(Default, Serialize, Deserialize)]
struct PersistedShieldFile {
    #[serde(default)]
    hits: HashMap<String, Vec<f64>>,
    #[serde(default)]
    waf: HashMap<String, f64>,
}

struct ShieldInner {
    busy: bool,
    last_global_ts: f64,
    verify_gap_sec: f64,
    max_per_10m: usize,
    cache_ttl_sec: f64,
    verify_cache: HashMap<String, VerifyEntry>,
    shop_hits: HashMap<String, Vec<f64>>,
    shop_waf: HashMap<String, f64>,
}

pub struct AntiBanShield {
    cache_dir: PathBuf,
    inner: Mutex<ShieldInner>,
}

pub enum QuotaDecision {
    Cached { norm_url: String, entry: VerifyEntry },
    Allowed { norm_url: String, host: String },
    Blocked(VerifyResult),
}

pub fn now_unix_f64() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

pub fn normalize_offer_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("utm_") {
        if let Some(idx) = trimmed.find('?') {
            return trimmed[..idx].to_string();
        }
    }
    trimmed.to_string()
}

impl AntiBanShield {
    pub fn new(cache_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&cache_dir);
        let verify_cache = fs::read_to_string(cache_dir.join("verify_cache.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<HashMap<String, VerifyEntry>>(&s).ok())
            .unwrap_or_default();
        let persisted = fs::read_to_string(cache_dir.join("shield_state.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<PersistedShieldFile>(&s).ok())
            .unwrap_or_default();

        Self {
            cache_dir,
            inner: Mutex::new(ShieldInner {
                busy: false,
                last_global_ts: 0.0,
                verify_gap_sec: 8.0,
                max_per_10m: 5,
                cache_ttl_sec: 1800.0,
                verify_cache,
                shop_hits: persisted.hits,
                shop_waf: persisted.waf,
            }),
        }
    }

    pub fn update_rules(&self, gap_sec: Option<f64>, max_10m: Option<usize>, cache_min: Option<i64>) {
        let mut g = self.inner.lock().unwrap();
        if let Some(v) = gap_sec {
            g.verify_gap_sec = v.clamp(6.0, 30.0);
        }
        if let Some(v) = max_10m {
            g.max_per_10m = v.clamp(1, 6);
        }
        if let Some(v) = cache_min {
            g.cache_ttl_sec = (v.clamp(10, 120) * 60) as f64;
        }
    }

    pub fn get_cached(&self, raw_url: &str) -> Option<VerifyEntry> {
        let key = normalize_offer_url(raw_url).to_lowercase();
        let now = now_unix_f64();
        let g = self.inner.lock().unwrap();
        g.verify_cache
            .get(&key)
            .filter(|e| now - e.verified_ts <= g.cache_ttl_sec)
            .cloned()
    }

    pub fn check_and_acquire(&self, raw_url: &str) -> QuotaDecision {
        let norm_url = normalize_offer_url(raw_url);
        let parsed = match Url::parse(&norm_url) {
            Ok(u) if matches!(u.scheme(), "http" | "https") && u.host_str().is_some() => u,
            _ => {
                return QuotaDecision::Blocked(VerifyResult {
                    ok: false,
                    url: norm_url,
                    from_cache: false,
                    blocked: false,
                    waf: false,
                    retry_after: None,
                    http_status: None,
                    error: Some("商品链接格式无效".to_string()),
                    listed: None,
                    in_stock: None,
                    real_price: None,
                    max_price: None,
                    real_stock: None,
                    verified_at: None,
                    method: None,
                })
            }
        };
        let host = parsed.host_str().unwrap_or("").to_lowercase();
        let now = now_unix_f64();
        let mut g = self.inner.lock().unwrap();

        if let Some(entry) = g.verify_cache.get(&norm_url.to_lowercase()) {
            if now - entry.verified_ts <= g.cache_ttl_sec {
                return QuotaDecision::Cached {
                    norm_url,
                    entry: entry.clone(),
                };
            }
        }

        let blocked_res = |msg: String, retry_after: Option<i64>, waf: bool| {
            QuotaDecision::Blocked(VerifyResult {
                ok: false,
                url: norm_url.clone(),
                from_cache: false,
                blocked: true,
                waf,
                retry_after,
                http_status: None,
                error: Some(msg),
                listed: None,
                in_stock: None,
                real_price: None,
                max_price: None,
                real_stock: None,
                verified_at: None,
                method: None,
            })
        };

        if g.busy {
            return blocked_res(
                "正在核实另一条商品，为保护 IP 已禁止并发，请稍候".to_string(),
                Some(3),
                false,
            );
        }

        if let Some(&until) = g.shop_waf.get(&host) {
            if until > now {
                let rem = (until - now).ceil() as i64;
                let mins = ((rem + 59) / 60).max(1);
                return blocked_res(
                    format!("{host} 已触发风控熔断，保护 IP 冷却剩余 {mins} 分钟"),
                    Some(rem),
                    true,
                );
            }
        }

        let global_wait = VERIFY_GLOBAL_GAP - (now - g.last_global_ts);
        if global_wait > 0.1 {
            let rem = global_wait.ceil() as i64;
            return blocked_res(
                format!("防封节流中，请 {rem} 秒后再核实下一条"),
                Some(rem),
                false,
            );
        }

        let hits = g.shop_hits.entry(host.clone()).or_default();
        let mut in_10m = 0usize;
        let mut in_1h = 0usize;
        let mut last_host = 0.0f64;
        for &ts in hits.iter() {
            let age = now - ts;
            if age < 600.0 {
                in_10m += 1;
            }
            if age < 3600.0 {
                in_1h += 1;
            }
            if ts > last_host {
                last_host = ts;
            }
        }

        let host_gap = g.verify_gap_sec - (now - last_host);
        if host_gap > 0.1 {
            let rem = host_gap.ceil() as i64;
            return blocked_res(
                format!("同域名 {host} 冷却中，请 {rem} 秒后再试"),
                Some(rem),
                false,
            );
        }
        if in_10m >= g.max_per_10m {
            return blocked_res(
                format!(
                    "{host} 10 分钟安全配额（{} 次）已满，暂停核实以防封 IP",
                    g.max_per_10m
                ),
                Some(600),
                false,
            );
        }
        if in_1h >= VERIFY_MAX_PER_HOUR {
            return blocked_res(
                format!("{host} 1 小时安全配额（{VERIFY_MAX_PER_HOUR} 次）已满，请直接浏览器查看"),
                Some(1800),
                false,
            );
        }

        let jitter: f64 = rand::thread_rng().gen_range(0.0..1.5);
        g.busy = true;
        g.last_global_ts = now + jitter;
        g.shop_hits.entry(host.clone()).or_default().push(now);
        self.persist_shield_locked(&mut g);

        QuotaDecision::Allowed { norm_url, host }
    }

    pub fn record_success(&self, norm_url: &str, entry: VerifyEntry) -> VerifyResult {
        let mut g = self.inner.lock().unwrap();
        g.busy = false;
        g.verify_cache.insert(norm_url.to_lowercase(), entry.clone());
        self.persist_cache_locked(&mut g);
        VerifyResult {
            ok: true,
            url: norm_url.to_string(),
            from_cache: false,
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
        }
    }

    pub fn record_waf(&self, host: &str, norm_url: &str, status: u16) -> VerifyResult {
        let now = now_unix_f64();
        let mut g = self.inner.lock().unwrap();
        g.busy = false;
        g.shop_waf.insert(host.to_string(), now + VERIFY_WAF_COOLDOWN);
        self.persist_shield_locked(&mut g);
        VerifyResult {
            ok: false,
            url: norm_url.to_string(),
            from_cache: false,
            blocked: true,
            waf: true,
            retry_after: Some(VERIFY_WAF_COOLDOWN as i64),
            http_status: Some(status),
            error: Some(format!(
                "{host} 返回风控/验证（HTTP {status}），已自动熔断 60 分钟保护 IP"
            )),
            listed: None,
            in_stock: None,
            real_price: None,
            max_price: None,
            real_stock: None,
            verified_at: None,
            method: None,
        }
    }

    pub fn release_busy(&self) {
        let mut g = self.inner.lock().unwrap();
        g.busy = false;
    }

    pub fn clear_verify_cache(&self) {
        let mut g = self.inner.lock().unwrap();
        g.verify_cache.clear();
        self.persist_cache_locked(&mut g);
    }

    pub fn snapshot(&self, agg_cooldown: HashMap<String, i64>) -> ShieldStatus {
        let now = now_unix_f64();
        let g = self.inner.lock().unwrap();
        let cache_count = g
            .verify_cache
            .values()
            .filter(|e| now - e.verified_ts <= g.cache_ttl_sec)
            .count();

        let mut shop_hosts = HashMap::new();
        for (h, hits) in &g.shop_hits {
            let mut in_10m = 0usize;
            let mut in_1h = 0usize;
            let mut last = 0.0f64;
            for &ts in hits {
                let age = now - ts;
                if age < 600.0 {
                    in_10m += 1;
                }
                if age < 3600.0 {
                    in_1h += 1;
                }
                if ts > last {
                    last = ts;
                }
            }
            if in_1h > 0 {
                shop_hosts.insert(
                    h.clone(),
                    ShopHostQuota {
                        used_10m: in_10m,
                        limit_10m: g.max_per_10m,
                        used_1h: in_1h,
                        limit_1h: VERIFY_MAX_PER_HOUR,
                        gap_wait: (g.verify_gap_sec - (now - last)).max(0.0).ceil() as i64,
                    },
                );
            }
        }

        let mut shop_waf = HashMap::new();
        for (h, &until) in &g.shop_waf {
            if until > now {
                shop_waf.insert(h.clone(), (until - now).ceil() as i64);
            }
        }

        ShieldStatus {
            agg_cooldown,
            shop_hosts,
            shop_waf,
            verify_cache_count: cache_count,
            rules: ShieldRules {
                same_host_gap_sec: g.verify_gap_sec as i64,
                global_gap_sec: VERIFY_GLOBAL_GAP as i64,
                max_per_10m: g.max_per_10m,
                max_per_1h: VERIFY_MAX_PER_HOUR,
                cache_ttl_min: (g.cache_ttl_sec / 60.0) as i64,
                waf_cooldown_min: (VERIFY_WAF_COOLDOWN / 60.0) as i64,
            },
        }
    }

    fn persist_cache_locked(&self, g: &mut ShieldInner) {
        let now = now_unix_f64();
        let ttl = g.cache_ttl_sec;
        g.verify_cache.retain(|_, v| now - v.verified_ts <= ttl);
        if let Ok(json) = serde_json::to_string(&g.verify_cache) {
            let _ = fs::write(self.cache_dir.join("verify_cache.json"), json);
        }
    }

    fn persist_shield_locked(&self, g: &mut ShieldInner) {
        let now = now_unix_f64();
        g.shop_hits.retain(|_, arr| {
            arr.retain(|&ts| now - ts < 3600.0);
            !arr.is_empty()
        });
        g.shop_waf.retain(|_, &mut until| until > now);
        let file = PersistedShieldFile {
            hits: g.shop_hits.clone(),
            waf: g.shop_waf.clone(),
        };
        if let Ok(json) = serde_json::to_string(&file) {
            let _ = fs::write(self.cache_dir.join("shield_state.json"), json);
        }
    }
}
