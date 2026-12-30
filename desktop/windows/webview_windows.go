//go:build windows

package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strings"

	"github.com/jchv/go-webview2"
)

//go:embed assets/index.html
var embeddedHTML []byte

func evalJSON(w webview2.WebView, fn string, payload any) {
	b, err := json.Marshal(payload)
	if err != nil {
		return
	}
	lit, _ := json.Marshal(string(b))
	js := fmt.Sprintf("window.%s && window.%s(JSON.parse(%s));", fn, fn, string(lit))
	w.Dispatch(func() {
		w.Eval(js)
	})
}

func main() {
	eng := NewEngine("")

	if len(os.Args) > 2 && os.Args[1] == "--selftest" {
		res := eng.SearchAll(os.Args[2], false)
		b, _ := json.Marshal(res)
		fmt.Println(string(b))
		return
	}

	// 本地回环 HTTP 提供内嵌单文件前端，让 WebView2 拥有标准 origin 以启用 localStorage 与剪贴板
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		os.Exit(1)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Content-Type", "text/html; charset=utf-8")
		rw.Header().Set("Cache-Control", "no-store")
		_, _ = rw.Write(embeddedHTML)
	})
	go func() {
		_ = http.Serve(ln, mux)
	}()

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title:  "AI Price Hub — AI 卡网聚合搜索",
			Width:  1380,
			Height: 900,
			Center: true,
		},
	})
	if w == nil {
		os.Exit(1)
	}
	defer w.Destroy()

	_ = w.Bind("hubWinSearch", func(q string, force bool) {
		go func() {
			res := eng.SearchAll(q, force)
			evalJSON(w, "hubRender", res)
			evalJSON(w, "hubShield", eng.ShieldSnapshot())
		}()
	})

	_ = w.Bind("hubWinVerify", func(rawURL string) {
		go func() {
			res := eng.VerifySingleURL(rawURL)
			evalJSON(w, "hubVerifyResult", res)
			evalJSON(w, "hubShield", eng.ShieldSnapshot())
		}()
	})

	_ = w.Bind("hubWinShield", func(action string) {
		go func() {
			if action == "clear_cache" {
				eng.ClearVerifyCache()
			}
			evalJSON(w, "hubShield", eng.ShieldSnapshot())
		}()
	})

	_ = w.Bind("hubWinSettings", func(rawJSON string) {
		var s RuntimeSettings
		if json.Unmarshal([]byte(rawJSON), &s) == nil {
			eng.ApplySettings(s)
		}
		evalJSON(w, "hubShield", eng.ShieldSnapshot())
	})

	_ = w.Bind("hubWinChannels", func(kind string, force bool) {
		go func() {
			evalJSON(w, "hubChannels", eng.FetchChannels(kind, force))
		}()
	})

	_ = w.Bind("hubWinTgPreview", func(rawURL string) {
		go func() {
			evalJSON(w, "hubTgPreview", eng.VerifyTelegramChannel(rawURL))
		}()
	})

	_ = w.Bind("hubWinOpenExternal", func(rawURL string) {
		u := strings.TrimSpace(rawURL)
		if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
			_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", u).Start()
		}
	})

	w.Navigate("http://" + ln.Addr().String() + "/")
	w.Run()
}
