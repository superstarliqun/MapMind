package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

const maxBody = 5_000_000

var filenamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*\.json$`)

func validFilename(name string) bool {
	return filenamePattern.MatchString(name) && !strings.Contains(name, "..")
}

type apiError struct {
	status int
	text   string
}

func (e apiError) Error() string { return e.text }

func fail(status int, text string) error { return apiError{status, text} }

type library struct {
	mu     sync.Mutex
	active string
	trash  string
	marker string
}

func openLibrary(dataDir string) (*library, error) {
	if absolute, err := filepath.Abs(dataDir); err == nil {
		dataDir = absolute
	}
	trash := filepath.Join(dataDir, ".trash")
	if err := os.MkdirAll(trash, 0700); err != nil {
		return nil, err
	}
	return &library{active: dataDir, trash: trash, marker: filepath.Join(dataDir, ".library-initialized")}, nil
}

type summary struct {
	File     string  `json:"file"`
	Title    string  `json:"title,omitempty"`
	Modified float64 `json:"modified"`
}

type invalidFile struct {
	File   string `json:"file"`
	Reason string `json:"reason"`
}

type listing struct {
	Maps    []summary     `json:"maps"`
	Invalid []invalidFile `json:"invalid"`
}

func regularFile(path string) (fs.FileInfo, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fail(404, "文件不存在。")
	}
	return info, nil
}

func modified(info fs.FileInfo) float64 { return float64(info.ModTime().UnixNano()) / 1e6 }

func validate(raw json.RawMessage) (string, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil || doc == nil {
		return "", fail(400, "导图文档必须是 JSON 对象。")
	}
	var version float64
	if err := json.Unmarshal(doc["version"], &version); err != nil || version != 1 {
		return "", fail(400, "仅支持 MapMind 版本 1 的导图 JSON。")
	}
	var title string
	if err := json.Unmarshal(doc["title"], &title); err != nil ||
		strings.TrimSpace(strings.Trim(title, "\ufeff")) == "" || len(utf16.Encode([]rune(title))) > 60 {
		return "", fail(400, "导图标题无效。")
	}
	var layout string
	if err := json.Unmarshal(doc["layout"], &layout); err != nil || (layout != "right" && layout != "balanced") {
		return "", fail(400, "导图布局无效。")
	}
	var root map[string]json.RawMessage
	var id *string
	if err := json.Unmarshal(doc["root"], &root); err != nil || json.Unmarshal(root["id"], &id) != nil || id == nil {
		return "", fail(400, "导图中的主题数据无效。")
	}
	for _, field := range []struct{ key, message string }{
		{"free", "自由节点数据无效。"}, {"relations", "关系线数据无效。"},
	} {
		if value, present := doc[field.key]; present && !bytes.HasPrefix(bytes.TrimSpace(value), []byte("[")) {
			return "", fail(400, field.message)
		}
	}
	return title, nil
}

func readDocument(directory, name string) (json.RawMessage, summary, error) {
	path := filepath.Join(directory, name)
	info, err := regularFile(path)
	if err != nil {
		return nil, summary{}, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, summary{}, err
	}
	if !json.Valid(raw) {
		return nil, summary{}, fail(422, "JSON 格式错误。")
	}
	title, err := validate(raw)
	if err != nil {
		return nil, summary{}, err
	}
	return raw, summary{name, title, modified(info)}, nil
}

func list(directory string) (listing, error) {
	result := listing{Maps: []summary{}, Invalid: []invalidFile{}}
	entries, err := os.ReadDir(directory)
	if errors.Is(err, fs.ErrNotExist) {
		return result, nil
	}
	if err != nil {
		return listing{}, err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !entry.Type().IsRegular() || !validFilename(name) {
			continue
		}
		_, item, err := readDocument(directory, name)
		if err != nil {
			result.Invalid = append(result.Invalid, invalidFile{name, err.Error()})
		} else {
			result.Maps = append(result.Maps, item)
		}
	}
	sort.SliceStable(result.Maps, func(i, j int) bool { return result.Maps[i].Modified > result.Maps[j].Modified })
	return result, nil
}

func readBody(w http.ResponseWriter, r *http.Request, missing string) (json.RawMessage, error) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		return nil, fail(413, "请求内容超过 5 MB。")
	case err != nil:
		return nil, fail(400, "请求已中断。")
	case len(bytes.TrimSpace(body)) == 0:
		return nil, fail(400, missing)
	case !json.Valid(body):
		return nil, fail(400, "JSON 格式错误。")
	}
	return body, nil
}

func readMapBody(w http.ResponseWriter, r *http.Request) (json.RawMessage, error) {
	raw, err := readBody(w, r, "缺少导图内容。")
	if err == nil {
		_, err = validate(raw)
	}
	return raw, err
}

func writeDocument(path string, raw json.RawMessage) (summary, error) {
	var formatted bytes.Buffer
	if err := json.Indent(&formatted, raw, "", "  "); err != nil {
		return summary{}, err
	}
	formatted.WriteByte('\n')
	temp, err := os.CreateTemp(filepath.Dir(path), ".mapmind-*.tmp")
	if err != nil {
		return summary{}, err
	}
	defer os.Remove(temp.Name())
	_, writeErr := temp.Write(formatted.Bytes())
	if writeErr == nil {
		writeErr = temp.Sync()
	}
	closeErr := temp.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return summary{}, err
	}
	if err := os.Rename(temp.Name(), path); err != nil {
		return summary{}, err
	}
	info, err := regularFile(path)
	if err != nil {
		return summary{}, err
	}
	return summary{File: filepath.Base(path), Modified: modified(info)}, nil
}

func available(path string) (bool, error) {
	_, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return true, nil
	}
	return false, err
}

func uniqueName(directory, name string) (string, error) {
	base := strings.TrimSuffix(name, ".json")
	for i := 0; ; i++ {
		candidate := name
		if i > 0 {
			candidate = fmt.Sprintf("%s-%d.json", base, i)
		}
		free, err := available(filepath.Join(directory, candidate))
		if err != nil || free {
			return candidate, err
		}
	}
}

func moveDocument(from, to, name, missing string) (summary, error) {
	source := filepath.Join(from, name)
	info, err := regularFile(source)
	if errors.Is(err, fs.ErrNotExist) {
		return summary{}, fail(404, missing)
	}
	if err != nil {
		return summary{}, err
	}
	candidate, err := uniqueName(to, name)
	if err != nil {
		return summary{}, err
	}
	if err := os.Rename(source, filepath.Join(to, candidate)); err != nil {
		return summary{}, err
	}
	return summary{File: candidate, Modified: modified(info)}, nil
}

func (l *library) purge(w http.ResponseWriter, r *http.Request) (any, error) {
	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if contentType != "application/json" {
		return nil, fail(415, "请使用 JSON 提交删除清单。")
	}
	raw, err := readBody(w, r, "缺少要删除的文件清单。")
	if err != nil {
		return nil, err
	}
	var request struct{ Files []string }
	if err := json.Unmarshal(raw, &request); err != nil || len(request.Files) == 0 {
		return nil, fail(400, "要删除的文件清单无效。")
	}
	for _, file := range request.Files {
		if !validFilename(file) {
			return nil, fail(400, "要删除的文件清单无效。")
		}
	}
	marker, err := os.OpenFile(l.marker, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	if err := marker.Close(); err != nil {
		return nil, err
	}
	seen := make(map[string]bool)
	removed, failed := []string{}, []string{}
	for _, name := range request.Files {
		if seen[name] {
			continue
		}
		seen[name] = true
		path := filepath.Join(l.trash, name)
		_, err := regularFile(path)
		if err == nil {
			err = os.Remove(path)
		}
		if err == nil || errors.Is(err, fs.ErrNotExist) {
			removed = append(removed, name)
		} else {
			failed = append(failed, name)
		}
	}
	return map[string][]string{"removed": removed, "failed": failed}, nil
}

func (l *library) handle(w http.ResponseWriter, r *http.Request) (int, any, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	switch r.URL.Path {
	case "/api/maps":
		switch r.Method {
		case "GET":
			result, err := list(l.active)
			if err != nil {
				return 0, nil, err
			}
			_, markerErr := os.Stat(l.marker)
			return 200, struct {
				listing
				Initialized    bool   `json:"initialized"`
				Directory      string `json:"directory"`
				TrashDirectory string `json:"trashDirectory"`
			}{result, markerErr == nil, l.active, l.trash}, nil
		case "POST":
			raw, err := readMapBody(w, r)
			if err != nil {
				return 0, nil, err
			}
			for i := 0; i < 20; i++ {
				var suffix [2]byte
				if _, err := rand.Read(suffix[:]); err != nil {
					return 0, nil, err
				}
				name := "map-" + time.Now().Format("20060102-150405") + "-" + hex.EncodeToString(suffix[:]) + ".json"
				path := filepath.Join(l.active, name)
				free, err := available(path)
				if err != nil {
					return 0, nil, err
				}
				if free {
					item, err := writeDocument(path, raw)
					return 201, item, err
				}
			}
			return 0, nil, fail(500, "无法生成唯一的文件名。")
		}
	case "/api/trash":
		if r.Method == "GET" {
			result, err := list(l.trash)
			return 200, result, err
		}
	case "/api/trash/purge":
		if r.Method == "POST" {
			result, err := l.purge(w, r)
			return 200, result, err
		}
	default:
		parts := strings.Split(r.URL.EscapedPath(), "/")
		if len(parts) < 4 {
			return 0, nil, fail(404, "接口不存在。")
		}
		if parts[2] == "maps" && len(parts) == 4 {
			name := strings.TrimPrefix(r.URL.Path, "/api/maps/")
			if !validFilename(name) {
				return 0, nil, fail(400, "文件名无效。")
			}
			switch r.Method {
			case "GET":
				raw, item, err := readDocument(l.active, name)
				return 200, struct {
					summary
					Document json.RawMessage `json:"document"`
				}{item, raw}, err
			case "PUT":
				path := filepath.Join(l.active, name)
				if _, err := regularFile(path); err != nil {
					return 0, nil, err
				}
				raw, err := readMapBody(w, r)
				if err != nil {
					return 0, nil, err
				}
				item, err := writeDocument(path, raw)
				return 200, item, err
			}
		} else if len(parts) == 5 && ((parts[2] == "maps" && parts[4] == "trash") ||
			(parts[2] == "trash" && parts[4] == "restore")) {
			if r.Method == "POST" {
				decoded := strings.TrimPrefix(r.URL.Path, "/api/"+parts[2]+"/")
				name := strings.TrimSuffix(decoded, "/"+parts[4])
				if !validFilename(name) {
					return 0, nil, fail(400, "文件名无效。")
				}
				if parts[2] == "maps" {
					item, err := moveDocument(l.active, l.trash, name, "data 中的文件不存在。")
					return 200, item, err
				}
				item, err := moveDocument(l.trash, l.active, name, "回收站中的文件不存在。")
				return 200, item, err
			}
		} else {
			return 0, nil, fail(404, "接口不存在。")
		}
	}
	return 0, nil, fail(405, "不支持的请求方法。")
}
