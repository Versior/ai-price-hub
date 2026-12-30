package main

import (
	"testing"
	"time"
)

func TestTierOf(t *testing.T) {
	cases := map[string]int{
		"Team 20x 真头车长效": 20,
		"10XTeam 质保首登":   10,
		"G歌 5x team 独享":  5,
		"codex PLUS/Team2X": 2,
		"长效 1x team":     1,
		"48个月team 8折优惠码": 0,
	}
	for title, want := range cases {
		if got := TierOf(title); got != want {
			t.Errorf("TierOf(%q) = %d, want %d", title, got, want)
		}
	}
}

func TestParseTimestamp(t *testing.T) {
	s, ts := ParseTimestamp("2026-12-30T11:44:01.022+00:00")
	if s == "" || ts <= 0 {
		t.Fatalf("expected valid timestamp, got %q / %d", s, ts)
	}
	expected := time.Date(2026, 12, 30, 11, 44, 1, 0, time.UTC).Unix()
	if ts != expected {
		t.Errorf("ts = %d, want %d", ts, expected)
	}
}

func TestMergeOffersFreshnessFirst(t *testing.T) {
	staleOffer := Offer{
		Source: "cardnav", Title: "Team 5x", Price: 30, URL: "https://wzyp.cn/item/abc",
		UpdatedTS: 1700000000, InStock: true, Tier: 5,
	}
	freshOffer := Offer{
		Source: "priceai", Title: "Team 5x Business", Price: 45, URL: "https://wzyp.cn/item/abc",
		UpdatedTS: 1700010000, InStock: true, Tier: 5, Business: true,
	}
	merged := MergeOffers([]Offer{staleOffer, freshOffer})
	if len(merged) != 1 {
		t.Fatalf("expected 1 merged offer, got %d", len(merged))
	}
	m := merged[0]
	if m.Price != 45 {
		t.Errorf("freshness-first price = %v, want 45 (not stale 30)", m.Price)
	}
	if m.AltMinPrice != 30 || m.AltMaxPrice != 45 {
		t.Errorf("spread = %v..%v, want 30..45", m.AltMinPrice, m.AltMaxPrice)
	}
	if !m.Business || len(m.Sources) != 2 {
		t.Errorf("expected business=true and 2 sources, got biz=%v sources=%v", m.Business, m.Sources)
	}
}

func TestAntiBanShieldQuotaAndWAF(t *testing.T) {
	eng := NewEngine(t.TempDir())

	// 1. 首次允许通过并记入配额
	norm, host, cached, blocked := eng.CheckVerifyQuota("https://wzyp.cn/item/one")
	if blocked != nil || cached != nil || host != "wzyp.cn" {
		t.Fatalf("first verify should pass, got blocked=%+v cached=%+v", blocked, cached)
	}
	p := 43.0
	eng.RecordVerifySuccess(norm, VerifyEntry{
		Listed: true, InStock: true, RealPrice: &p,
		VerifiedAt: "2026-12-30 20:00:00", VerifiedTS: float64(time.Now().Unix()), Method: "test",
	})

	// 2. 相同 URL 立即命中 30 分钟本地缓存
	_, _, cached2, blocked2 := eng.CheckVerifyQuota("https://wzyp.cn/item/one")
	if blocked2 != nil || cached2 == nil || *cached2.RealPrice != 43.0 {
		t.Fatalf("expected cache hit for same URL, got cached=%+v blocked=%+v", cached2, blocked2)
	}

	// 3. 不同 URL 立刻触发同域名/全局防封冷却拦截
	_, _, _, blocked3 := eng.CheckVerifyQuota("https://wzyp.cn/item/two")
	if blocked3 == nil || !blocked3.Blocked {
		t.Fatalf("expected anti-ban cooldown block on immediate second URL")
	}

	// 4. 触发 WAF 熔断后，该域名应立即进入 60 分钟保护
	eng.RecordVerifyWAF("example-shop.cn", "https://example-shop.cn/item/x", 520)
	_, _, _, wafBlocked := eng.CheckVerifyQuota("https://example-shop.cn/item/y")
	if wafBlocked == nil || !wafBlocked.Blocked {
		t.Fatalf("expected WAF circuit breaker block")
	}
}

func TestFakeLinkAndBaitFilter(t *testing.T) {
	if IsValidProductURL("https://example.com/") {
		t.Errorf("bare homepage URL should be rejected as non-product link")
	}
	if IsValidProductURL("javascript:alert(1)") {
		t.Errorf("non-http URL should be rejected")
	}
	if !IsValidProductURL("https://wzyp.cn/item/b9jay2") {
		t.Errorf("real product URL should be accepted")
	}
	if !IsSuspectBait("48个月team 8折优惠码 现拍现用") || !IsSuspectBait("1元补差价专拍链接") {
		t.Errorf("bait/coupon/price-diff titles should be flagged as suspect")
	}
	if IsSuspectBait("ChatGPT Team 5x 独享席位 质保30天") {
		t.Errorf("normal product title should not be flagged as suspect")
	}
}
