package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const sessionCookie = "mapmind-desktop"

var assetPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

type desktopServer struct {
	host    string
	session string
	launch  string
	library *library
	web     fs.FS
}

func randomToken() string {
	var buffer [32]byte
	// crypto/rand guarantees successful reads or terminates the process.
	rand.Read(buffer[:])
	return hex.EncodeToString(buffer[:])
}

func constantEqual(given, expected string) bool {
	return subtle.ConstantTimeCompare([]byte(given), []byte(expected)) == 1
}

func jsonResponse(w http.ResponseWriter, status int, payload any) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		status, encoded = 500, []byte(`{"error":"本地文件服务发生错误。"}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(encoded)
}

func jsonError(w http.ResponseWriter, err error) {
	var known apiError
	switch {
	case errors.As(err, &known) && known.status < 500:
		jsonResponse(w, known.status, map[string]string{"error": known.text})
	case errors.Is(err, fs.ErrNotExist):
		jsonResponse(w, 404, map[string]string{"error": "文件不存在。"})
	default:
		log.Print(err)
		jsonResponse(w, 500, map[string]string{"error": "本地文件服务发生错误。"})
	}
}

func (s *desktopServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")

	origin := "http://" + s.host
	if r.Host != s.host || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin) ||
		r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		jsonError(w, fail(403, "无法访问桌面文件服务。"))
		return
	}

	if r.Method == "GET" && r.URL.Path == "/" && constantEqual(r.URL.Query().Get("launch"), s.launch) {
		http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: s.session, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}

	cookie, err := r.Cookie(sessionCookie)
	if err != nil || !constantEqual(cookie.Value, s.session) {
		jsonError(w, fail(403, "无法访问桌面文件服务。"))
		return
	}

	if strings.HasPrefix(r.URL.Path, "/api/") {
		status, value, err := s.library.handle(w, r)
		if err != nil {
			jsonError(w, err)
		} else {
			jsonResponse(w, status, value)
		}
		return
	}

	if r.Method != "GET" && r.Method != "HEAD" {
		jsonError(w, fail(405, "不支持请求方法。"))
		return
	}
	file := ""
	switch {
	case r.URL.Path == "/" || r.URL.Path == "/index.html":
		file = "index.html"
	case strings.HasPrefix(r.URL.Path, "/assets/"):
		name := strings.TrimPrefix(r.URL.Path, "/assets/")
		if assetPattern.MatchString(name) && !strings.Contains(name, "..") {
			file = "assets/" + name
		}
	}
	if file == "" {
		jsonError(w, fail(404, "页面不存在。"))
		return
	}
	body, err := fs.ReadFile(s.web, file)
	if err != nil {
		jsonError(w, err)
		return
	}
	contentType := mime.TypeByExtension(filepath.Ext(file))
	if filepath.Ext(file) == ".js" {
		contentType = "text/javascript; charset=utf-8"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(200)
	if r.Method != "HEAD" {
		_, _ = w.Write(body)
	}
}

func localListener(settings string) (net.Listener, error) {
	portFile := filepath.Join(settings, "loopback-port")
	if stored, err := os.ReadFile(portFile); err == nil {
		if port, err := strconv.Atoi(strings.TrimSpace(string(stored))); err == nil && port >= 1024 && port <= 65535 {
			if listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port)); err == nil {
				return listener, nil
			}
		}
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err == nil {
		port := listener.Addr().(*net.TCPAddr).Port
		if writeErr := os.WriteFile(portFile, []byte(strconv.Itoa(port)+"\n"), 0600); writeErr != nil {
			log.Print(writeErr)
		}
	}
	return listener, err
}

func desktopHTTPServer(handler http.Handler) *http.Server {
	return &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 64 << 10}
}
