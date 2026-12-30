//go:build !windows

package main

import (
	"encoding/json"
	"fmt"
	"os"
)

func main() {
	eng := NewEngine("")
	if len(os.Args) > 2 && os.Args[1] == "--selftest" {
		res := eng.SearchAll(os.Args[2], false)
		b, _ := json.Marshal(res)
		fmt.Println(string(b))
		return
	}
	fmt.Println("AI Price Hub Windows CLI helper (build with GOOS=windows GOARCH=amd64 for native WebView2 GUI)")
}
