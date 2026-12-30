package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	userAgent          = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	aggCooldownSec     = 600.0
	searchCacheTTL     = 180 * time.Second
	businessCacheTTL   = 180 * time.Second
	priceaiSnapshotTTL = 300 * time.Second
	verifyGlobalGap    = 3.0
	verifyMaxPerHour   = 15
	verifyWafCooldown  = 3600.0
)

type Offer struct {
	Source       string   `json:"source"`
	Sources      []string `json:"sources,omitempty"`
	Title        string   `json:"title"`
	Price        float64  `json:"price"`
	AltMinPrice  float64  `json:"alt_min_price,omitempty"`
	AltMaxPrice  float64  `json:"alt_max_price,omitempty"`
	Stock        *int     `json:"stock"`
	Shop         string   `json:"shop"`
	ShopHost     string   `json:"shop_host"`
	ShopURL      string   `json:"shop_url,omitempty"`
	Telegram     string   `json:"telegram,omitempty"`
	URL          string   `json:"url"`
	Updated      string   `json:"updated"`
	UpdatedTS    int64    `json:"updated_ts"`
	Category     string   `json:"category"`
	InStock      bool     `json:"in_stock"`
	Tier         int      `json:"tier"`
	Business     bool     `json:"business"`
	Suspect      bool     `json:"suspect,omitempty"`
	Warranty     string   `json:"warranty,omitempty"`
	Delivery     string   `json:"delivery,omitempty"`
	StaleDays    *int     `json:"stale_days,omitempty"`
	Freshness    string   `json:"freshness,omitempty"`
	MinQty       *int     `json:"min_qty,omitempty"`
	Verified     bool     `json:"verified,omitempty"`
	RealPrice    *float64 `json:"real_price,omitempty"`
	RealMaxPrice *float64 `json:"real_max_price,omitempty"`
	RealStock    *int     `json:"real_stock,omitempty"`
	Listed       *bool    `json:"listed,omitempty"`
	VerifiedAt   string   `json:"verified_at,omitempty"`
	VerifyMethod string   `json:"verify_method,omitempty"`
}

type SourceStatus struct {
	Count     int    `json:"count"`
	OK        bool   `json:"ok"`
	Throttled bool   `json:"throttled"`
	Cooldown  int    `json:"cooldown"`
	Error     string `json:"error"`
	MS        int64  `json:"ms"`
}

type RuntimeSettings struct {
	Sources         map[string]bool `json:"sources"`
	MaxPages        int             `json:"maxPages"`
	ProxyMode       string          `json:"proxyMode"`
	ProxyURL        string          `json:"proxyUrl"`
	VerifyGapSec    float64         `json:"verifyGapSec"`
	VerifyMaxPer10m int             `json:"verifyMaxPer10m"`
	VerifyCacheMin  int             `json:"verifyCacheMin"`
}

type VerifyEntry struct {
	Listed     bool     `json:"listed"`
	InStock    bool     `json:"in_stock"`
	RealPrice  *float64 `json:"real_price,omitempty"`
	MaxPrice   *float64 `json:"max_price,omitempty"`
	RealStock  *int     `json:"real_stock,omitempty"`
	VerifiedAt string   `json:"verified_at"`
	VerifiedTS float64  `json:"verified_ts"`
	Method     string   `json:"method"`
}

type VerifyResult struct {
	OK         bool     `json:"ok"`
	URL        string   `json:"url"`
	FromCache  bool     `json:"from_cache,omitempty"`
	Blocked    bool     `json:"blocked,omitempty"`
	WAF        bool     `json:"waf,omitempty"`
	RetryAfter int      `json:"retry_after,omitempty"`
	HTTPStatus int      `json:"http_status,omitempty"`
	Error      string   `json:"error,omitempty"`
	Listed     *bool    `json:"listed,omitempty"`
	InStock    *bool    `json:"in_stock,omitempty"`
	RealPrice  *float64 `json:"real_price,omitempty"`
	MaxPrice   *float64 `json:"max_price,omitempty"`
	RealStock  *int     `json:"real_stock,omitempty"`
	VerifiedAt string   `json:"verified_at,omitempty"`
	Method     string   `json:"method,omitempty"`
}

type searchCacheEntry struct {
	At        time.Time
	FetchedAt string
	Items     []Offer
	Status    map[string]SourceStatus
}

type Engine struct {
	cacheDir string

	cfgMu           sync.RWMutex
	enabledSources  map[string]bool
	maxPages        int
	proxyMode       string
	proxyURL        string
	httpClient      *http.Client
	verifyGapSec    float64
	verifyMaxPer10m int
	verifyCacheTTL  float64

	throttleMu sync.Mutex
	hostMu     map[string]*sync.Mutex
	lastHit    map[string]time.Time
	aggCool    map[string]time.Time

	cacheMu        sync.Mutex
	searchCache    map[string]searchCacheEntry
	bizCacheAt     time.Time
	bizCache       []Offer
	priceaiAt      time.Time
	priceaiGenAt   string
	priceaiProds   []map[string]any
	shukaAt        time.Time
	shukaItems     []map[string]any
	suppliersAt    time.Time
	suppliersCache map[string]any
	relaysAt       time.Time
	relaysCache    map[string]any

	shieldMu      sync.Mutex
	verifyBusy    bool
	lastGlobalVer float64
	verifyCache   map[string]VerifyEntry
	shopHits      map[string][]float64
	shopWafUntil  map[string]float64
}

func NewEngine(cacheDir string) *Engine {
	if cacheDir == "" {
		base, err := os.UserCacheDir()
		if err != nil {
			base = os.TempDir()
		}
		cacheDir = filepath.Join(base, "AI-Price-Hub")
	}
	_ = os.MkdirAll(cacheDir, 0o755)

	e := &Engine{
		cacheDir: cacheDir,
		enabledSources: map[string]bool{
			"cardnav": true, "ldxp": true, "lowb": true, "aiprobe": true, "priceai": true, "shuka": true, "business": true,
		},
		maxPages:        3,
		proxyMode:       "system",
		verifyGapSec:    8.0,
		verifyMaxPer10m: 5,
		verifyCacheTTL:  1800.0,
		hostMu:          make(map[string]*sync.Mutex),
		lastHit:         make(map[string]time.Time),
		aggCool:         make(map[string]time.Time),
		searchCache:     make(map[string]searchCacheEntry),
		verifyCache:     make(map[string]VerifyEntry),
		shopHits:        make(map[string][]float64),
		shopWafUntil:    make(map[string]float64),
	}
	e.httpClient = e.buildClientLocked()
	e.loadShieldFiles()
	return e
}

func (e *Engine) buildClientLocked() *http.Client {
	tr := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
	}
	if e.proxyMode == "custom" && strings.TrimSpace(e.proxyURL) != "" {
		if pu, err := url.Parse(strings.TrimSpace(e.proxyURL)); err == nil && pu.Host != "" {
			tr.Proxy = http.ProxyURL(pu)
		}
	}
	return &http.Client{
		Transport: tr,
		Timeout:   35 * time.Second,
	}
}

func (e *Engine) ApplySettings(s RuntimeSettings) {
	e.cfgMu.Lock()
	defer e.cfgMu.Unlock()
	if s.Sources != nil {
		for _, k := range []string{"cardnav", "ldxp", "lowb", "aiprobe", "priceai", "shuka", "business"} {
			if v, ok := s.Sources[k]; ok {
				e.enabledSources[k] = v
			}
		}
	}
	if s.MaxPages >= 1 && s.MaxPages <= 5 {
		e.maxPages = s.MaxPages
	}
	if s.VerifyGapSec >= 6 && s.VerifyGapSec <= 30 {
		e.verifyGapSec = s.VerifyGapSec
	}
	if s.VerifyMaxPer10m >= 1 && s.VerifyMaxPer10m <= 6 {
		e.verifyMaxPer10m = s.VerifyMaxPer10m
	}
	if s.VerifyCacheMin >= 10 && s.VerifyCacheMin <= 120 {
		e.verifyCacheTTL = float64(s.VerifyCacheMin * 60)
	}
	mode := s.ProxyMode
	if mode == "" {
		mode = e.proxyMode
	}
	if mode != e.proxyMode || s.ProxyURL != e.proxyURL {
		e.proxyMode = mode
		e.proxyURL = s.ProxyURL
		e.httpClient = e.buildClientLocked()
	}
}

func (e *Engine) loadShieldFiles() {
	if raw, err := os.ReadFile(filepath.Join(e.cacheDir, "verify_cache.json")); err == nil {
		_ = json.Unmarshal(raw, &e.verifyCache)
	}
	if raw, err := os.ReadFile(filepath.Join(e.cacheDir, "shield_state.json")); err == nil {
		var st struct {
			Hits map[string][]float64 `json:"hits"`
			WAF  map[string]float64   `json:"waf"`
		}
		if json.Unmarshal(raw, &st) == nil {
			if st.Hits != nil {
				e.shopHits = st.Hits
			}
			if st.WAF != nil {
				e.shopWafUntil = st.WAF
			}
		}
	}
}

func (e *Engine) persistVerifyCacheLocked() {
	now := float64(time.Now().Unix())
	e.cfgMu.RLock()
	ttl := e.verifyCacheTTL
	e.cfgMu.RUnlock()
	for k, v := range e.verifyCache {
		if now-v.VerifiedTS > ttl {
			delete(e.verifyCache, k)
		}
	}
	if b, err := json.Marshal(e.verifyCache); err == nil {
		_ = os.WriteFile(filepath.Join(e.cacheDir, "verify_cache.json"), b, 0o644)
	}
}

func (e *Engine) persistShieldStateLocked() {
	now := float64(time.Now().Unix())
	for h, arr := range e.shopHits {
		var kept []float64
		for _, ts := range arr {
			if now-ts < 3600 {
				kept = append(kept, ts)
			}
		}
		if len(kept) == 0 {
			delete(e.shopHits, h)
		} else {
			e.shopHits[h] = kept
		}
	}
	for h, until := range e.shopWafUntil {
		if until <= now {
			delete(e.shopWafUntil, h)
		}
	}
	payload := map[string]any{"hits": e.shopHits, "waf": e.shopWafUntil}
	if b, err := json.Marshal(payload); err == nil {
		_ = os.WriteFile(filepath.Join(e.cacheDir, "shield_state.json"), b, 0o644)
	}
}

func (e *Engine) ClearVerifyCache() {
	e.shieldMu.Lock()
	e.verifyCache = make(map[string]VerifyEntry)
	e.persistVerifyCacheLocked()
	e.shieldMu.Unlock()
}

func (e *Engine) ShieldSnapshot() map[string]any {
	now := float64(time.Now().Unix())
	agg := map[string]int{}
	e.throttleMu.Lock()
	for h, t := range e.aggCool {
		if el := time.Since(t).Seconds(); el < aggCooldownSec {
			agg[h] = int(math.Ceil(aggCooldownSec - el))
		}
	}
	e.throttleMu.Unlock()

	e.cfgMu.RLock()
	gapSec := e.verifyGapSec
	max10m := e.verifyMaxPer10m
	cacheTTL := e.verifyCacheTTL
	e.cfgMu.RUnlock()

	shopHosts := map[string]any{}
	shopWaf := map[string]int{}
	cacheCount := 0

	e.shieldMu.Lock()
	for _, v := range e.verifyCache {
		if now-v.VerifiedTS <= cacheTTL {
			cacheCount++
		}
	}
	for h, arr := range e.shopHits {
		in10, in1h := 0, 0
		var lastTs float64
		for _, ts := range arr {
			age := now - ts
			if age < 600 {
				in10++
			}
			if age < 3600 {
				in1h++
			}
			if ts > lastTs {
				lastTs = ts
			}
		}
		if in1h > 0 {
			shopHosts[h] = map[string]any{
				"used_10m":  in10,
				"limit_10m": max10m,
				"used_1h":   in1h,
				"limit_1h":  verifyMaxPerHour,
				"gap_wait":  int(math.Ceil(math.Max(0, gapSec-(now-lastTs)))),
			}
		}
	}
	for h, until := range e.shopWafUntil {
		if until > now {
			shopWaf[h] = int(math.Ceil(until - now))
		}
	}
	e.shieldMu.Unlock()

	return map[string]any{
		"agg_cooldown":       agg,
		"shop_hosts":         shopHosts,
		"shop_waf":           shopWaf,
		"verify_cache_count": cacheCount,
		"rules": map[string]any{
			"same_host_gap_sec": int(gapSec),
			"global_gap_sec":    int(verifyGlobalGap),
			"max_per_10m":       max10m,
			"max_per_1h":        verifyMaxPerHour,
			"cache_ttl_min":     int(cacheTTL / 60),
			"waf_cooldown_min":  int(verifyWafCooldown / 60),
		},
	}
}

// ── 工具函数 ──

var (
	reSpaces      = regexp.MustCompile(`\s+`)
	reTier        = regexp.MustCompile(`(?i)(?:^|[^\d.])(\d{1,2})\s*x(?:team|plus|pro|[\s｜|/，,、~\p{Han}]|$)`)
	reScript      = regexp.MustCompile(`(?is)<script[^>]*type="application/json"[^>]*>(.*?)</script>`)
	reSuspectBait = regexp.MustCompile(`(?i)补差价|专拍|拍前联系|改价|运费链接|测试链接|测试商品|优惠码|折扣码|8折优惠|7折优惠|仅咨询|联系客服下单|1元链接|定金|押金`)
	reHTMLTags    = regexp.MustCompile(`<[^>]+>`)
	reTGTitle     = regexp.MustCompile(`(?is)tgme_channel_info_header_title[^>]*><span[^>]*>(.*?)</span>`)
	reTGSubs      = regexp.MustCompile(`(?is)tgme_channel_info_counter[^>]*><span[^>]*>(.*?)</span>`)
	reTGMsgs      = regexp.MustCompile(`(?is)tgme_widget_message_text[^>]*>(.*?)</div>`)
)

func IsValidProductURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	host := strings.ToLower(u.Host)
	if host == "" || !strings.Contains(host, ".") {
		return false
	}
	return (len(u.Path) > 1 && u.Path != "/") || len(u.RawQuery) > 0
}

func IsSuspectBait(title string) bool {
	return reSuspectBait.MatchString(title)
}

func Tidy(s string) string {
	return strings.TrimSpace(reSpaces.ReplaceAllString(s, " "))
}

func NormalizeURL(raw string) string {
	s := strings.TrimSpace(raw)
	if strings.Contains(s, "utm_") {
		if idx := strings.IndexByte(s, '?'); idx > 0 {
			s = s[:idx]
		}
	}
	return s
}

func TierOf(title string) int {
	best := 0
	for _, m := range reTier.FindAllStringSubmatch(title, -1) {
		if len(m) < 2 {
			continue
		}
		v, err := strconv.Atoi(m[1])
		if err != nil {
			continue
		}
		switch v {
		case 1, 2, 3, 5, 10, 20:
			if v > best {
				best = v
			}
		}
	}
	return best
}

func ParseTimestamp(raw string) (string, int64) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", 0
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02T15:04:05.999999999-07:00",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
	}
	for _, layout := range layouts {
		var t time.Time
		var err error
		if strings.Contains(layout, "Z") || strings.Contains(layout, "-07") {
			t, err = time.Parse(layout, s)
		} else {
			t, err = time.ParseInLocation(layout, strings.ReplaceAll(s, "T", " "), time.Local)
		}
		if err == nil {
			local := t.In(time.Local)
			return local.Format("2006-01-02 15:04"), local.Unix()
		}
	}
	norm := strings.ReplaceAll(s, "T", " ")
	if len(norm) > 16 {
		norm = norm[:16]
	}
	return norm, 0
}

func numVal(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, !math.IsNaN(x) && !math.IsInf(x, 0)
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f, err == nil
	}
	return 0, false
}

func strVal(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func makeOffer(source, title string, priceAny, stockAny any, shop, rawURL, updated, category string, inStock bool) (Offer, bool) {
	cleanTitle := Tidy(title)
	price, ok := numVal(priceAny)
	link := NormalizeURL(rawURL)
	if cleanTitle == "" || !ok || link == "" || price <= 0 || price > 50000 || !IsValidProductURL(link) {
		return Offer{}, false
	}
	updStr, updTs := ParseTimestamp(updated)
	var stockPtr *int
	if sv, ok := numVal(stockAny); ok {
		si := int(sv)
		stockPtr = &si
	}
	lowerTitle := strings.ToLower(cleanTitle)
	isBiz := strings.Contains(lowerTitle, "business") && !strings.Contains(lowerTitle, "notion")
	host := ""
	if u, err := url.Parse(link); err == nil {
		host = strings.ToLower(u.Host)
	}
	return Offer{
		Source:    source,
		Title:     cleanTitle,
		Price:     price,
		Stock:     stockPtr,
		Shop:      Tidy(shop),
		ShopHost:  host,
		URL:       link,
		Updated:   updStr,
		UpdatedTS: updTs,
		Category:  category,
		InStock:   inStock,
		Tier:      TierOf(cleanTitle),
		Business:  isBiz,
		Suspect:   IsSuspectBait(cleanTitle),
	}, true
}

// ── 聚合站 HTTP + 串行节流 ──

func (e *Engine) getHostMutex(host string) *sync.Mutex {
	e.throttleMu.Lock()
	defer e.throttleMu.Unlock()
	m, ok := e.hostMu[host]
	if !ok {
		m = &sync.Mutex{}
		e.hostMu[host] = m
	}
	return m
}

func (e *Engine) aggCooldownRemain(host string) int {
	e.throttleMu.Lock()
	defer e.throttleMu.Unlock()
	if t, ok := e.aggCool[host]; ok {
		el := time.Since(t).Seconds()
		if el < aggCooldownSec {
			return int(math.Ceil(aggCooldownSec - el))
		}
		delete(e.aggCool, host)
	}
	return 0
}

func (e *Engine) httpGet(rawURL string) (body []byte, throttled bool, cooldown int, errMsg string) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" {
		return nil, false, 0, "无效链接"
	}
	host := strings.ToLower(u.Host)
	if rem := e.aggCooldownRemain(host); rem > 0 {
		return nil, true, rem, ""
	}
	minGap := 1500 * time.Millisecond
	if strings.Contains(host, "cardnav") || strings.Contains(host, "priceai") ||
		strings.Contains(host, "lowb") || strings.Contains(host, "shukaplanet") || host == "t.me" {
		minGap = 2000 * time.Millisecond
	}

	hm := e.getHostMutex(host)
	hm.Lock()
	if rem := e.aggCooldownRemain(host); rem > 0 {
		hm.Unlock()
		return nil, true, rem, ""
	}
	e.throttleMu.Lock()
	last := e.lastHit[host]
	e.throttleMu.Unlock()
	if !last.IsZero() {
		if gap := time.Since(last); gap < minGap {
			time.Sleep(minGap - gap)
		}
	}
	if rem := e.aggCooldownRemain(host); rem > 0 {
		hm.Unlock()
		return nil, true, rem, ""
	}
	e.throttleMu.Lock()
	e.lastHit[host] = time.Now()
	e.throttleMu.Unlock()
	hm.Unlock()

	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, false, 0, err.Error()
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json, text/html;q=0.9, */*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")

	e.cfgMu.RLock()
	client := e.httpClient
	e.cfgMu.RUnlock()

	resp, err := client.Do(req)
	if err != nil {
		return nil, false, 0, "网络或代理连接失败"
	}
	defer resp.Body.Close()
	if resp.StatusCode == 428 || resp.StatusCode == 429 || resp.StatusCode == 403 {
		e.throttleMu.Lock()
		e.aggCool[host] = time.Now()
		e.throttleMu.Unlock()
		return nil, true, int(aggCooldownSec), ""
	}
	if resp.StatusCode >= 400 {
		return nil, false, 0, fmt.Sprintf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, false, 0, "读取响应失败"
	}
	return data, false, 0, ""
}

// ── 四个聚合站采集 ──

func (e *Engine) fetchCardnav(query string, maxPages int) ([]Offer, bool, int, string) {
	var out []Offer
	for page := 1; page <= maxPages; page++ {
		if page > 1 {
			time.Sleep(2 * time.Second)
		}
		u := fmt.Sprintf("https://cardnav.xyz/market?q=%s&page=%d&pageSize=100", url.QueryEscape(query), page)
		data, th, cd, errMsg := e.httpGet(u)
		if th || errMsg != "" {
			return out, th, cd, errMsg
		}
		var root map[string]any
		for _, m := range reScript.FindAllSubmatch(data, -1) {
			var parsed map[string]any
			if json.Unmarshal(m[1], &parsed) == nil && parsed["rows"] != nil {
				root = parsed
				break
			}
		}
		if root == nil {
			if page == 1 {
				return out, false, 0, "页面结构变化或需验证"
			}
			break
		}
		if rows, ok := root["rows"].([]any); ok {
			for _, raw := range rows {
				row, ok := raw.(map[string]any)
				if !ok {
					continue
				}
				inStock, _ := row["inStock"].(bool)
				if sv, ok := numVal(row["stock"]); ok && sv <= 0 {
					inStock = false
				}
				if of, ok := makeOffer("cardnav", strVal(row["name"]), row["priceNumber"], row["stock"],
					strVal(row["siteName"]), strVal(row["productUrl"]), strVal(row["refreshTime"]),
					strVal(row["autoCategory"]), inStock); ok {
					out = append(out, of)
				}
			}
		}
		pc, _ := numVal(root["pageCount"])
		if int(pc) <= page {
			break
		}
	}
	return out, false, 0, ""
}

func parseLdxpOffer(raw map[string]any) (Offer, bool) {
	status := strVal(raw["stockStatus"])
	known := status == "sufficient" || status == "normal" || status == "low"
	sv, hasStock := numVal(raw["stockCount"])
	inStock := known || (hasStock && sv > 0)
	of, ok := makeOffer("ldxp", strVal(raw["name"]), raw["price"], raw["stockCount"],
		strVal(raw["shopName"]), strVal(raw["itemUrl"]), strVal(raw["updatedAt"]),
		strVal(raw["category"]), inStock)
	if !ok {
		return Offer{}, false
	}
	if sd, ok := numVal(raw["staleDays"]); ok {
		i := int(sd)
		of.StaleDays = &i
	}
	if tg := strVal(raw["telegram"]); tg != "" {
		of.Telegram = tg
	}
	if su := strVal(raw["shopUrl"]); su != "" {
		of.ShopURL = su
	}
	return of, true
}

func (e *Engine) fetchLdxp(query string, maxPages int) ([]Offer, bool, int, string) {
	var out []Offer
	for page := 1; page <= maxPages; page++ {
		if page > 1 {
			time.Sleep(1500 * time.Millisecond)
		}
		u := fmt.Sprintf("https://ldxp.qizhang.org/api/products?q=%s&sort=relevance&page=%d&pageSize=60",
			url.QueryEscape(query), page)
		data, th, cd, errMsg := e.httpGet(u)
		if th || errMsg != "" {
			return out, th, cd, errMsg
		}
		var root map[string]any
		if json.Unmarshal(data, &root) != nil {
			if page == 1 {
				return out, false, 0, "返回非 JSON 数据"
			}
			break
		}
		if items, ok := root["items"].([]any); ok {
			for _, itRaw := range items {
				it, ok := itRaw.(map[string]any)
				if !ok {
					continue
				}
				offers, _ := it["offers"].([]any)
				for _, ofRaw := range offers {
					if m, ok := ofRaw.(map[string]any); ok {
						if of, ok := parseLdxpOffer(m); ok {
							out = append(out, of)
						}
					}
				}
			}
		}
		tp, _ := numVal(root["totalPages"])
		if int(tp) <= page {
			break
		}
	}
	return out, false, 0, ""
}

func (e *Engine) fetchAiprobe(query string, maxPages int) ([]Offer, bool, int, string) {
	var out []Offer
	for page := 1; page <= maxPages; page++ {
		if page > 1 {
			time.Sleep(1500 * time.Millisecond)
		}
		u := fmt.Sprintf("https://aiprobe.yumeapi.cn/api/v1/resources/catalog?q=%s&page=%d",
			url.QueryEscape(query), page)
		data, th, cd, errMsg := e.httpGet(u)
		if th || errMsg != "" {
			return out, th, cd, errMsg
		}
		var root map[string]any
		if json.Unmarshal(data, &root) != nil {
			if page == 1 {
				return out, false, 0, "返回非 JSON 数据"
			}
			break
		}
		if groups, ok := root["groups"].([]any); ok {
			for _, gRaw := range groups {
				g, ok := gRaw.(map[string]any)
				if !ok {
					continue
				}
				entries, _ := g["entries"].([]any)
				for _, eRaw := range entries {
					ent, ok := eRaw.(map[string]any)
					if !ok {
						continue
					}
					avail, _ := ent["available"].(bool)
					if sv, ok := numVal(ent["stock"]); ok && sv <= 0 {
						avail = false
					}
					if of, ok := makeOffer("aiprobe", strVal(ent["name"]), ent["price"], ent["stock"],
						strVal(ent["shop"]), strVal(ent["url"]), strVal(ent["checkedAt"]),
						strVal(ent["category"]), avail); ok {
						out = append(out, of)
					}
				}
			}
		}
		pc, _ := numVal(root["pages"])
		if int(pc) <= page {
			break
		}
	}
	return out, false, 0, ""
}

func (e *Engine) fetchBusiness(force bool) ([]Offer, bool, int, string) {
	if !force {
		e.cacheMu.Lock()
		if !e.bizCacheAt.IsZero() && time.Since(e.bizCacheAt) < businessCacheTTL {
			cp := append([]Offer(nil), e.bizCache...)
			e.cacheMu.Unlock()
			return cp, false, 0, ""
		}
		e.cacheMu.Unlock()
	}
	data, th, cd, errMsg := e.httpGet("https://ldxp.qizhang.org/api/products?q=business&sort=relevance&page=1&pageSize=60")
	if th || errMsg != "" {
		return nil, th, cd, errMsg
	}
	var root map[string]any
	if json.Unmarshal(data, &root) != nil {
		return nil, false, 0, "返回非 JSON 数据"
	}
	var out []Offer
	if items, ok := root["items"].([]any); ok {
		for _, itRaw := range items {
			it, ok := itRaw.(map[string]any)
			if !ok {
				continue
			}
			offers, _ := it["offers"].([]any)
			for _, ofRaw := range offers {
				m, ok := ofRaw.(map[string]any)
				if !ok {
					continue
				}
				lower := strings.ToLower(strVal(m["name"]))
				if !strings.Contains(lower, "business") || strings.Contains(lower, "notion") {
					continue
				}
				if of, ok := parseLdxpOffer(m); ok {
					out = append(out, of)
				}
			}
		}
	}
	e.cacheMu.Lock()
	e.bizCacheAt = time.Now()
	e.bizCache = append([]Offer(nil), out...)
	e.cacheMu.Unlock()
	return out, false, 0, ""
}

func filterPriceai(products []map[string]any, genAt, query string) []Offer {
	needles := strings.Fields(strings.ToLower(query))
	if len(needles) == 0 {
		return nil
	}
	var out []Offer
	for _, prod := range products {
		prodHay := strings.ToLower(strings.Join([]string{
			strVal(prod["id"]), strVal(prod["name"]), strVal(prod["spec"]),
			strVal(prod["platform"]), strVal(prod["summary"]),
		}, " "))
		var candidates []map[string]any
		if tops, ok := prod["top_offers"].([]any); ok {
			for _, raw := range tops {
				if m, ok := raw.(map[string]any); ok {
					candidates = append(candidates, m)
				}
			}
		}
		if low, ok := prod["lowest_offer"].(map[string]any); ok {
			candidates = append(candidates, low)
		}
		for _, of := range candidates {
			title := strVal(of["title"])
			fullHay := prodHay + " " + strings.ToLower(title)
			matched := true
			for _, n := range needles {
				if !strings.Contains(fullHay, n) {
					matched = false
					break
				}
			}
			if !matched {
				continue
			}
			store := strVal(of["source_store_name"])
			if store == "" {
				store = strVal(of["source_name"])
			}
			inStock := strVal(of["status"]) == "in_stock" || strVal(of["effective_status"]) == "available"
			ts := strVal(of["verified_at"])
			if ts == "" {
				ts = strVal(of["last_seen_at"])
			}
			if ts == "" {
				ts = strVal(of["captured_at"])
			}
			if ts == "" {
				ts = strVal(prod["latest_seen_at"])
			}
			if ts == "" {
				ts = genAt
			}
			made, ok := makeOffer("priceai", title, of["price"], of["stock_count"], store,
				strVal(of["url"]), ts, strVal(prod["name"]), inStock)
			if !ok {
				continue
			}
			made.Freshness = strVal(of["freshness_status"])
			if mq, ok := numVal(of["min_order_quantity"]); ok && int(mq) > 1 {
				i := int(mq)
				made.MinQty = &i
			}
			out = append(out, made)
		}
	}
	return out
}

func (e *Engine) fetchPriceai(query string, force bool) ([]Offer, bool, int, string) {
	if !force {
		e.cacheMu.Lock()
		if !e.priceaiAt.IsZero() && time.Since(e.priceaiAt) < priceaiSnapshotTTL {
			prods := e.priceaiProds
			gen := e.priceaiGenAt
			e.cacheMu.Unlock()
			return filterPriceai(prods, gen, query), false, 0, ""
		}
		e.cacheMu.Unlock()
	}
	pData, th, cd, errMsg := e.httpGet("https://data.priceai.cc/latest.json")
	if th || errMsg != "" {
		return nil, th, cd, errMsg
	}
	var ptr map[string]any
	if json.Unmarshal(pData, &ptr) != nil {
		return nil, false, 0, "快照索引解析失败"
	}
	snapURL := strVal(ptr["snapshot_url"])
	genAt := strVal(ptr["generated_at"])
	if snapURL == "" {
		return nil, false, 0, "快照索引缺失"
	}
	sData, th, cd, errMsg := e.httpGet(snapURL)
	if th || errMsg != "" {
		return nil, th, cd, errMsg
	}
	var snap struct {
		Products []map[string]any `json:"products"`
	}
	if json.Unmarshal(sData, &snap) != nil || snap.Products == nil {
		return nil, false, 0, "快照 JSON 格式异常"
	}
	e.cacheMu.Lock()
	e.priceaiAt = time.Now()
	e.priceaiGenAt = genAt
	e.priceaiProds = snap.Products
	e.cacheMu.Unlock()
	return filterPriceai(snap.Products, genAt, query), false, 0, ""
}

func (e *Engine) fetchLowb(query string, maxPages int) ([]Offer, bool, int, string) {
	capped := maxPages
	if capped > 2 {
		capped = 2
	}
	needles := strings.Fields(strings.ToLower(query))
	var out []Offer
	for page := 1; page <= capped; page++ {
		if page > 1 {
			time.Sleep(2 * time.Second)
		}
		u := fmt.Sprintf("https://lowb.cc/api/v1/public/products?q=%s&page=%d&page_size=60", url.QueryEscape(query), page)
		data, th, cd, errMsg := e.httpGet(u)
		if th || errMsg != "" {
			return out, th, cd, errMsg
		}
		var root map[string]any
		if json.Unmarshal(data, &root) != nil {
			if page == 1 {
				return out, false, 0, "返回非 JSON 数据"
			}
			break
		}
		if items, ok := root["items"].([]any); ok {
			for _, raw := range items {
				it, ok := raw.(map[string]any)
				if !ok {
					continue
				}
				if av := strVal(it["availability"]); av != "" && av != "active" {
					continue
				}
				name := strVal(it["name"])
				cat := strVal(it["category_name"])
				hay := strings.ToLower(name + " " + cat)
				relevant := len(needles) == 0
				for _, n := range needles {
					if strings.Contains(hay, n) {
						relevant = true
						break
					}
				}
				if !relevant {
					continue
				}
				sv, hasStock := numVal(it["stock_count"])
				inStock := strVal(it["stock_status"]) == "available" || (hasStock && sv > 0)
				if made, ok := makeOffer("lowb", name, it["price"], it["stock_count"],
					strVal(it["shop_name"]), strVal(it["product_url"]), strVal(it["last_synced_at"]),
					cat, inStock); ok {
					made.Delivery = strVal(it["delivery_type"])
					out = append(out, made)
				}
			}
		}
		tp, _ := numVal(root["total_pages"])
		if int(tp) <= page {
			break
		}
	}
	return out, false, 0, ""
}

func filterShuka(items []map[string]any, query string) []Offer {
	needles := strings.Fields(strings.ToLower(query))
	if len(needles) == 0 {
		return nil
	}
	var out []Offer
	for _, it := range items {
		title := strVal(it["title"])
		variant := strVal(it["variant"])
		delivery := strVal(it["delivery"])
		hay := strings.ToLower(title + " " + variant + " " + delivery)
		matched := true
		for _, n := range needles {
			if !strings.Contains(hay, n) {
				matched = false
				break
			}
		}
		if !matched {
			continue
		}
		sv, hasStock := numVal(it["stock"])
		inStock := !hasStock || sv > 0
		if made, ok := makeOffer("shuka", title, it["price"], it["stock"],
			strVal(it["shop"]), strVal(it["url"]), strVal(it["refreshed"]), variant, inStock); ok {
			made.Warranty = strVal(it["warranty"])
			made.Delivery = delivery
			out = append(out, made)
		}
	}
	return out
}

func (e *Engine) fetchShuka(query string, force bool) ([]Offer, bool, int, string) {
	if !force {
		e.cacheMu.Lock()
		if !e.shukaAt.IsZero() && time.Since(e.shukaAt) < priceaiSnapshotTTL {
			items := e.shukaItems
			e.cacheMu.Unlock()
			return filterShuka(items, query), false, 0, ""
		}
		e.cacheMu.Unlock()
	}
	data, th, cd, errMsg := e.httpGet("https://shukaplanet.com/api/prices.json")
	if th || errMsg != "" {
		return nil, th, cd, errMsg
	}
	var root struct {
		Items []map[string]any `json:"items"`
	}
	if json.Unmarshal(data, &root) != nil || root.Items == nil {
		return nil, false, 0, "数卡星球 JSON 格式异常"
	}
	e.cacheMu.Lock()
	e.shukaAt = time.Now()
	e.shukaItems = root.Items
	e.cacheMu.Unlock()
	return filterShuka(root.Items, query), false, 0, ""
}

func (e *Engine) FetchChannels(kind string, force bool) map[string]any {
	if kind == "relays" {
		if !force {
			e.cacheMu.Lock()
			if !e.relaysAt.IsZero() && time.Since(e.relaysAt) < 5*time.Minute && e.relaysCache != nil {
				res := e.relaysCache
				e.cacheMu.Unlock()
				return res
			}
			e.cacheMu.Unlock()
		}
		data, _, _, errMsg := e.httpGet("https://lowb.cc/api/v1/public/relays?online_only=true&page=1&page_size=100")
		if errMsg != "" || len(data) == 0 {
			return map[string]any{"ok": false, "type": "relays", "items": []any{}, "error": errMsg}
		}
		var root map[string]any
		_ = json.Unmarshal(data, &root)
		rawItems, _ := root["items"].([]any)
		var clean []map[string]any
		for _, r := range rawItems {
			it, ok := r.(map[string]any)
			if !ok {
				continue
			}
			u := strVal(it["url"])
			if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
				continue
			}
			if online, _ := it["online"].(bool); !online {
				continue
			}
			lat, _ := numVal(it["latency_ms"])
			up, _ := numVal(it["uptime_30d_pct"])
			reg, _ := it["register_enabled"].(bool)
			clean = append(clean, map[string]any{
				"id": it["id"], "name": Tidy(strVal(it["name"])), "url": u,
				"hostname": strVal(it["hostname"]), "system": strVal(it["system_label"]),
				"latency_ms": int(lat), "uptime_30d": up, "register_enabled": reg,
				"tags": it["tags"],
			})
		}
		res := map[string]any{"ok": true, "type": "relays", "total": len(clean), "items": clean}
		e.cacheMu.Lock()
		e.relaysAt = time.Now()
		e.relaysCache = res
		e.cacheMu.Unlock()
		return res
	}

	if !force {
		e.cacheMu.Lock()
		if !e.suppliersAt.IsZero() && time.Since(e.suppliersAt) < 5*time.Minute && e.suppliersCache != nil {
			res := e.suppliersCache
			e.cacheMu.Unlock()
			return res
		}
		e.cacheMu.Unlock()
	}
	data, _, _, errMsg := e.httpGet("https://lowb.cc/api/v1/public/suppliers?page=1&page_size=100")
	if errMsg != "" || len(data) == 0 {
		return map[string]any{"ok": false, "type": "tg", "items": []any{}, "error": errMsg}
	}
	var root map[string]any
	_ = json.Unmarshal(data, &root)
	rawItems, _ := root["items"].([]any)
	var clean []map[string]any
	for _, r := range rawItems {
		it, ok := r.(map[string]any)
		if !ok {
			continue
		}
		u := strVal(it["url"])
		if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
			continue
		}
		ls, ts := ParseTimestamp(strVal(it["last_seen_at"]))
		m30, _ := numVal(it["mention_count_30d"])
		clean = append(clean, map[string]any{
			"id": it["id"], "name": Tidy(strVal(it["name"])), "url": u,
			"hostname": strVal(it["hostname"]), "platform": strVal(it["platform"]),
			"tags": it["tags"], "mentions_30d": int(m30),
			"last_seen": ls, "last_seen_ts": ts,
		})
	}
	res := map[string]any{"ok": true, "type": "tg", "total": len(clean), "items": clean}
	e.cacheMu.Lock()
	e.suppliersAt = time.Now()
	e.suppliersCache = res
	e.cacheMu.Unlock()
	return res
}

func (e *Engine) VerifyTelegramChannel(rawURL string) map[string]any {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (strings.ToLower(u.Host) != "t.me" && strings.ToLower(u.Host) != "telegram.me") {
		return map[string]any{"ok": false, "url": rawURL, "error": "仅支持 t.me 公开频道核验"}
	}
	handle := strings.TrimPrefix(strings.Trim(u.Path, "/"), "s/")
	if handle == "" || strings.HasPrefix(handle, "+") || strings.Contains(handle, "/") {
		return map[string]any{"ok": false, "url": rawURL, "error": "私有邀请链接或机器人暂不支持网页预览"}
	}
	data, _, _, errMsg := e.httpGet("https://t.me/s/" + handle)
	if errMsg != "" || len(data) == 0 {
		return map[string]any{"ok": false, "url": rawURL, "error": errMsg}
	}
	html := string(data)
	title := ""
	if m := reTGTitle.FindStringSubmatch(html); len(m) >= 2 {
		title = Tidy(reHTMLTags.ReplaceAllString(m[1], " "))
	}
	subs := ""
	if m := reTGSubs.FindStringSubmatch(html); len(m) >= 2 {
		subs = Tidy(m[1])
	}
	ms := reTGMsgs.FindAllStringSubmatch(html, -1)
	var snippets []string
	for i := len(ms) - 1; i >= 0 && len(snippets) < 2; i-- {
		plain := Tidy(reHTMLTags.ReplaceAllString(ms[i][1], " "))
		runes := []rune(plain)
		if len(runes) > 180 {
			plain = string(runes[:180]) + "…"
		}
		if plain != "" {
			snippets = append(snippets, plain)
		}
	}
	alive := title != "" || len(snippets) > 0
	errOut := ""
	if !alive {
		errOut = "该频道未开启公开预览或已失效/私密"
	}
	return map[string]any{
		"ok": alive, "url": rawURL, "alive": alive, "title": title,
		"subscribers": subs, "recent_messages": snippets, "error": errOut,
	}
}

// ── 最新时间戳优先合并 ──

func MergeOffers(all []Offer) []Offer {
	merged := make(map[string]*Offer, len(all))
	var order []string

	for _, of := range all {
		key := strings.ToLower(of.URL)
		if key == "" {
			continue
		}
		ex, exists := merged[key]
		if !exists {
			cp := of
			cp.Sources = []string{of.Source}
			cp.AltMinPrice = of.Price
			cp.AltMaxPrice = of.Price
			merged[key] = &cp
			order = append(order, key)
			continue
		}

		minP := math.Min(ex.AltMinPrice, of.Price)
		maxP := math.Max(ex.AltMaxPrice, of.Price)
		srcs := ex.Sources
		foundSrc := false
		for _, s := range srcs {
			if s == of.Source {
				foundSrc = true
				break
			}
		}
		if !foundSrc && of.Source != "" {
			srcs = append(srcs, of.Source)
		}

		preferNew := false
		if of.UpdatedTS > ex.UpdatedTS+60 {
			preferNew = true
		} else if ex.UpdatedTS > of.UpdatedTS+60 {
			preferNew = false
		} else {
			if of.Stock != nil && ex.Stock == nil {
				preferNew = true
			} else if of.Stock == nil && ex.Stock != nil {
				preferNew = false
			} else {
				preferNew = of.Price < ex.Price
			}
		}

		var winner, loser Offer
		if preferNew {
			winner, loser = of, *ex
		} else {
			winner, loser = *ex, of
		}
		winner.Sources = srcs
		winner.AltMinPrice = minP
		winner.AltMaxPrice = maxP
		winner.Business = winner.Business || loser.Business
		winner.Suspect = winner.Suspect || loser.Suspect
		if winner.Warranty == "" && loser.Warranty != "" {
			winner.Warranty = loser.Warranty
		}
		if winner.Delivery == "" && loser.Delivery != "" {
			winner.Delivery = loser.Delivery
		}
		if loser.Tier > winner.Tier {
			winner.Tier = loser.Tier
		}
		if winner.Stock == nil && loser.Stock != nil {
			winner.Stock = loser.Stock
		}
		if winner.Telegram == "" && loser.Telegram != "" {
			winner.Telegram = loser.Telegram
		}
		if winner.Shop == "" && loser.Shop != "" {
			winner.Shop = loser.Shop
		}
		merged[key] = &winner
	}

	out := make([]Offer, 0, len(order))
	for _, k := range order {
		out = append(out, *merged[k])
	}
	return out
}

func (e *Engine) overlayVerified(items []Offer) []Offer {
	now := float64(time.Now().Unix())
	e.cfgMu.RLock()
	ttl := e.verifyCacheTTL
	e.cfgMu.RUnlock()

	e.shieldMu.Lock()
	defer e.shieldMu.Unlock()

	out := make([]Offer, len(items))
	for i, it := range items {
		v, ok := e.verifyCache[strings.ToLower(it.URL)]
		if ok && now-v.VerifiedTS <= ttl {
			it.Verified = true
			it.RealPrice = v.RealPrice
			it.RealMaxPrice = v.MaxPrice
			it.RealStock = v.RealStock
			listed := v.Listed
			it.Listed = &listed
			it.InStock = v.InStock
			it.VerifiedAt = v.VerifiedAt
			it.VerifyMethod = v.Method
		}
		out[i] = it
	}
	return out
}

func (e *Engine) SearchAll(query string, force bool) map[string]any {
	key := strings.ToLower(strings.TrimSpace(query))
	if !force {
		e.cacheMu.Lock()
		c, ok := e.searchCache[key]
		e.cacheMu.Unlock()
		if ok && time.Since(c.At) < searchCacheTTL {
			return map[string]any{
				"items":      e.overlayVerified(c.Items),
				"status":     c.Status,
				"cached":     true,
				"fetched_at": c.FetchedAt,
				"shield":     e.ShieldSnapshot(),
			}
		}
	}

	e.cfgMu.RLock()
	srcs := make(map[string]bool, len(e.enabledSources))
	for k, v := range e.enabledSources {
		srcs[k] = v
	}
	maxP := e.maxPages
	e.cfgMu.RUnlock()

	var wg sync.WaitGroup
	var mu sync.Mutex
	var all []Offer
	status := make(map[string]SourceStatus)

	runSrc := func(name string, fn func() ([]Offer, bool, int, string)) {
		if !srcs[name] {
			return
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			t0 := time.Now()
			offers, th, cd, errMsg := fn()
			ms := time.Since(t0).Milliseconds()
			detail := errMsg
			if th {
				if cd <= 0 {
					cd = int(aggCooldownSec)
				}
				detail = fmt.Sprintf("源站限流或需要人机验证，自动冷却剩余约 %d 秒", cd)
			}
			mu.Lock()
			all = append(all, offers...)
			status[name] = SourceStatus{
				Count:     len(offers),
				OK:        !th && errMsg == "",
				Throttled: th,
				Cooldown:  cd,
				Error:     detail,
				MS:        ms,
			}
			mu.Unlock()
		}()
	}

	cardPages := maxP + 1
	if cardPages > 5 {
		cardPages = 5
	}
	runSrc("cardnav", func() ([]Offer, bool, int, string) { return e.fetchCardnav(query, cardPages) })
	runSrc("ldxp", func() ([]Offer, bool, int, string) { return e.fetchLdxp(query, maxP) })
	runSrc("lowb", func() ([]Offer, bool, int, string) { return e.fetchLowb(query, maxP) })
	runSrc("aiprobe", func() ([]Offer, bool, int, string) { return e.fetchAiprobe(query, maxP) })
	runSrc("business", func() ([]Offer, bool, int, string) { return e.fetchBusiness(force) })
	runSrc("priceai", func() ([]Offer, bool, int, string) { return e.fetchPriceai(query, force) })
	runSrc("shuka", func() ([]Offer, bool, int, string) { return e.fetchShuka(query, force) })

	wg.Wait()

	merged := MergeOffers(all)
	stamp := time.Now().Format("2006-01-02 15:04:05")

	e.cacheMu.Lock()
	e.searchCache[key] = searchCacheEntry{
		At: time.Now(), FetchedAt: stamp, Items: merged, Status: status,
	}
	if len(e.searchCache) > 40 {
		var oldestK string
		var oldestT time.Time
		for k, v := range e.searchCache {
			if oldestK == "" || v.At.Before(oldestT) {
				oldestK, oldestT = k, v.At
			}
		}
		if oldestK != "" {
			delete(e.searchCache, oldestK)
		}
	}
	e.cacheMu.Unlock()

	return map[string]any{
		"items":      e.overlayVerified(merged),
		"status":     status,
		"cached":     false,
		"fetched_at": stamp,
		"shield":     e.ShieldSnapshot(),
	}
}

// ── 五重防封单条核价守卫 ──

func (e *Engine) CheckVerifyQuota(rawURL string) (normURL, host string, cached *VerifyEntry, blocked *VerifyResult) {
	normURL = NormalizeURL(rawURL)
	u, err := url.Parse(normURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return normURL, "", nil, &VerifyResult{OK: false, URL: normURL, Error: "商品链接格式无效"}
	}
	host = strings.ToLower(u.Host)
	now := float64(time.Now().Unix())

	e.cfgMu.RLock()
	gapSec := e.verifyGapSec
	max10m := e.verifyMaxPer10m
	cacheTTL := e.verifyCacheTTL
	e.cfgMu.RUnlock()

	e.shieldMu.Lock()
	defer e.shieldMu.Unlock()

	if c, ok := e.verifyCache[strings.ToLower(normURL)]; ok && now-c.VerifiedTS <= cacheTTL {
		cp := c
		return normURL, host, &cp, nil
	}
	if e.verifyBusy {
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, Error: "正在核实另一条商品，为保护 IP 已禁止并发",
		}
	}
	if until := e.shopWafUntil[host]; until > now {
		rem := int(math.Ceil(until - now))
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, RetryAfter: rem,
			Error: fmt.Sprintf("%s 已触发风控熔断，保护 IP 冷却剩余 %d 分钟", host, max(1, (rem+59)/60)),
		}
	}
	if gw := verifyGlobalGap - (now - e.lastGlobalVer); gw > 0.1 {
		rem := int(math.Ceil(gw))
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, RetryAfter: rem,
			Error: fmt.Sprintf("防封节流中，请 %d 秒后再核实下一条", rem),
		}
	}
	hits := e.shopHits[host]
	in10, in1h := 0, 0
	var lastHost float64
	for _, ts := range hits {
		age := now - ts
		if age < 600 {
			in10++
		}
		if age < 3600 {
			in1h++
		}
		if ts > lastHost {
			lastHost = ts
		}
	}
	if hg := gapSec - (now - lastHost); hg > 0.1 {
		rem := int(math.Ceil(hg))
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, RetryAfter: rem,
			Error: fmt.Sprintf("同域名 %s 冷却中，请 %d 秒后再试", host, rem),
		}
	}
	if in10 >= max10m {
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, RetryAfter: 600,
			Error: fmt.Sprintf("%s 10 分钟安全配额（%d 次）已满，暂停核实以防封 IP", host, max10m),
		}
	}
	if in1h >= verifyMaxPerHour {
		return normURL, host, nil, &VerifyResult{
			OK: false, URL: normURL, Blocked: true, RetryAfter: 1800,
			Error: fmt.Sprintf("%s 1 小时安全配额（%d 次）已满，请直接浏览器查看", host, verifyMaxPerHour),
		}
	}

	e.verifyBusy = true
	e.lastGlobalVer = now + rand.Float64()*1.5
	e.shopHits[host] = append(e.shopHits[host], now)
	e.persistShieldStateLocked()
	return normURL, host, nil, nil
}

func (e *Engine) RecordVerifyWAF(host, normURL string, code int) VerifyResult {
	now := float64(time.Now().Unix())
	e.shieldMu.Lock()
	e.verifyBusy = false
	e.shopWafUntil[host] = now + verifyWafCooldown
	e.persistShieldStateLocked()
	e.shieldMu.Unlock()
	return VerifyResult{
		OK: false, URL: normURL, WAF: true, Blocked: true, HTTPStatus: code,
		Error: fmt.Sprintf("%s 返回风控/验证（HTTP %d），已自动熔断 60 分钟保护 IP", host, code),
	}
}

func (e *Engine) RecordVerifySuccess(normURL string, entry VerifyEntry) VerifyResult {
	e.shieldMu.Lock()
	e.verifyBusy = false
	e.verifyCache[strings.ToLower(normURL)] = entry
	e.persistVerifyCacheLocked()
	e.shieldMu.Unlock()
	listed := entry.Listed
	inStock := entry.InStock
	return VerifyResult{
		OK: true, URL: normURL, FromCache: false,
		Listed: &listed, InStock: &inStock,
		RealPrice: entry.RealPrice, MaxPrice: entry.MaxPrice, RealStock: entry.RealStock,
		VerifiedAt: entry.VerifiedAt, Method: entry.Method,
	}
}

func (e *Engine) ReleaseVerifyBusy() {
	e.shieldMu.Lock()
	e.verifyBusy = false
	e.shieldMu.Unlock()
}

var (
	reDOMPrice = regexp.MustCompile(`[¥￥]\s*(\d+(?:\.\d{1,2})?)`)
	reDOMStock = regexp.MustCompile(`(?:库存|剩余|可售|现货)[：:\s]*(\d{1,6})`)
	reWafBody  = regexp.MustCompile(`(?i)请完成验证|Just a moment|Attention Required|Access denied|Cloudflare|请求过于频繁|访问过于频繁|Error\s*520|人机验证`)
	reGoneBody = regexp.MustCompile(`商品已下架|该商品已下架|商品不存在|商品已删除|找不到该商品`)
)

// VerifySingleURL 对单条商品页执行轻量安全核验（支持 SSR HTML/JSON 页面，遇 WAF 立刻熔断 60 分钟）
func (e *Engine) VerifySingleURL(rawURL string) VerifyResult {
	normURL, host, cached, blocked := e.CheckVerifyQuota(rawURL)
	if blocked != nil {
		return *blocked
	}
	if cached != nil {
		listed := cached.Listed
		inStock := cached.InStock
		return VerifyResult{
			OK: true, URL: normURL, FromCache: true,
			Listed: &listed, InStock: &inStock,
			RealPrice: cached.RealPrice, MaxPrice: cached.MaxPrice, RealStock: cached.RealStock,
			VerifiedAt: cached.VerifiedAt, Method: cached.Method,
		}
	}

	req, err := http.NewRequest(http.MethodGet, normURL, nil)
	if err != nil {
		e.ReleaseVerifyBusy()
		return VerifyResult{OK: false, URL: normURL, Error: "构造请求失败"}
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")

	e.cfgMu.RLock()
	client := e.httpClient
	e.cfgMu.RUnlock()

	resp, err := client.Do(req)
	if err != nil {
		e.ReleaseVerifyBusy()
		return VerifyResult{OK: false, URL: normURL, Error: "页面连接失败，请检查网络或代理"}
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case 403, 428, 429, 503, 520, 521, 522, 525:
		return e.RecordVerifyWAF(host, normURL, resp.StatusCode)
	}

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	body := string(raw)
	if reWafBody.MatchString(body) {
		return e.RecordVerifyWAF(host, normURL, resp.StatusCode)
	}

	nowStr := time.Now().Format("2006-01-02 15:04:05")
	nowTs := float64(time.Now().Unix())

	if reGoneBody.MatchString(body) {
		z := 0
		return e.RecordVerifySuccess(normURL, VerifyEntry{
			Listed: false, InStock: false, RealStock: &z,
			VerifiedAt: nowStr, VerifiedTS: nowTs, Method: "http",
		})
	}

	if m := reDOMPrice.FindStringSubmatch(body); len(m) >= 2 {
		if pv, err := strconv.ParseFloat(m[1], 64); err == nil && pv > 0 && pv < 100000 {
			var stPtr *int
			if sm := reDOMStock.FindStringSubmatch(body); len(sm) >= 2 {
				if sv, err := strconv.Atoi(sm[1]); err == nil {
					stPtr = &sv
				}
			}
			inStock := (stPtr == nil || *stPtr > 0) && !strings.Contains(body, "已售罄")
			return e.RecordVerifySuccess(normURL, VerifyEntry{
				Listed: true, InStock: inStock, RealPrice: &pv, RealStock: stPtr,
				VerifiedAt: nowStr, VerifiedTS: nowTs, Method: "http",
			})
		}
	}

	e.ReleaseVerifyBusy()
	return VerifyResult{
		OK:    false,
		URL:   normURL,
		Error: "该店铺为动态前端 SPA 渲染，请直接点右侧外链图标在浏览器核对（已保护本机 IP）",
	}
}
