package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type testDesktop struct {
	url  string
	data string
	http *http.Client
}

func startTestDesktop(t *testing.T, data string) testDesktop {
	t.Helper()
	library, err := openLibrary(data)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(nil)
	handler := &desktopServer{
		host: server.Listener.Addr().String(), session: randomToken(), launch: randomToken(),
		library: library, web: os.DirFS("../dist"),
	}
	server.Config.Handler = handler
	server.Start()
	t.Cleanup(server.Close)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := server.Client()
	client.Jar = jar
	anonymous, err := client.Get(server.URL + "/api/maps")
	if err != nil {
		t.Fatal(err)
	}
	anonymous.Body.Close()
	if anonymous.StatusCode != 403 {
		t.Fatalf("anonymous status %d", anonymous.StatusCode)
	}
	authorized, err := client.Get(server.URL + "/?launch=" + handler.launch)
	if err != nil {
		t.Fatal(err)
	}
	authorized.Body.Close()
	if authorized.StatusCode != 200 {
		t.Fatalf("index status %d", authorized.StatusCode)
	}
	return testDesktop{server.URL, data, client}
}

func (d testDesktop) request(t *testing.T, method, route string, payload []byte, expected int) []byte {
	t.Helper()
	request, err := http.NewRequest(method, d.url+route, bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := d.http.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != expected {
		t.Fatalf("%s %s: got %d, expected %d: %s", method, route, response.StatusCode, expected, body)
	}
	return body
}

func fixture(title string) []byte {
	return []byte(fmt.Sprintf(`{"version":1,"title":%q,"layout":"right","root":{"id":"root","text":"中心主题"},"free":[],"extension":{"test":true}}`, title))
}

func created(t *testing.T, body []byte) string {
	t.Helper()
	var item summary
	if err := json.Unmarshal(body, &item); err != nil || !validFilename(item.File) || item.Modified <= 0 {
		t.Fatalf("invalid new map result %s: %v", body, err)
	}
	return item.File
}

func TestDesktopCRUDAndExistingData(t *testing.T) {
	data := filepath.Join(t.TempDir(), "data")
	if err := os.MkdirAll(data, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(data, "existing.json"), fixture("已有导图"), 0600); err != nil {
		t.Fatal(err)
	}
	d := startTestDesktop(t, data)
	if maps := d.request(t, "GET", "/api/maps", nil, 200); !bytes.Contains(maps, []byte("已有导图")) {
		t.Fatalf("existing data wasn't shown: %s", maps)
	}
	name := created(t, d.request(t, "POST", "/api/maps", fixture("新建导图"), 201))
	d.request(t, "PUT", "/api/maps/"+name, fixture("修改后"), 200)
	restarted := startTestDesktop(t, data)
	document := restarted.request(t, "GET", "/api/maps/"+name, nil, 200)
	if !bytes.Contains(document, []byte("修改后")) || !bytes.Contains(document, []byte(`"extension":{"test":true}`)) {
		t.Fatalf("round-trip lost a document field: %s", document)
	}
	restarted.request(t, "GET", "/data/existing.json", nil, 404)
	restarted.request(t, "GET", "/assets/index.js", nil, 200)
}

func TestTrashCollisionsAndPurge(t *testing.T) {
	d := startTestDesktop(t, t.TempDir())
	name := created(t, d.request(t, "POST", "/api/maps", fixture("待回收"), 201))
	d.request(t, "POST", "/api/maps/"+name+"/trash", nil, 200)
	d.request(t, "GET", "/api/maps/"+name, nil, 404)
	if err := os.WriteFile(filepath.Join(d.data, name), fixture("同名占用"), 0600); err != nil {
		t.Fatal(err)
	}
	restored := created(t, d.request(t, "POST", "/api/trash/"+name+"/restore", nil, 200))
	if name == restored {
		t.Fatal("restore overwrote an existing document")
	}
	d.request(t, "POST", "/api/maps/"+restored+"/trash", nil, 200)
	d.request(t, "POST", "/api/trash/purge", []byte(`{"files":["../outside.json"]}`), 400)
	payload, _ := json.Marshal(map[string][]string{"files": {restored, "missing.json", restored}})
	purged := d.request(t, "POST", "/api/trash/purge", payload, 200)
	if !bytes.Contains(purged, []byte(`"removed":["`+restored+`","missing.json"]`)) {
		t.Fatalf("purge did not return expected files: %s", purged)
	}
	d.request(t, "GET", "/api/maps/"+name, nil, 200)
	if state := d.request(t, "GET", "/api/maps", nil, 200); !bytes.Contains(state, []byte(`"initialized":true`)) {
		t.Fatal("purge did not preserve initialization marker")
	}
}

func TestMalformedRequestsAndCrossOrigin(t *testing.T) {
	d := startTestDesktop(t, t.TempDir())
	if err := os.WriteFile(filepath.Join(d.data, "bad.json"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if maps := d.request(t, "GET", "/api/maps", nil, 200); !bytes.Contains(maps, []byte("bad.json")) {
		t.Fatalf("invalid file was not reported: %s", maps)
	}
	d.request(t, "GET", "/api/maps/bad.json", nil, 422)
	d.request(t, "GET", "/api/maps/..%2Fother.json", nil, 400)
	d.request(t, "POST", "/api/maps", []byte("{"), 400)
	d.request(t, "POST", "/api/maps", []byte(`{"padding":"`+strings.Repeat("A", maxBody)+`"}`), 413)
	d.request(t, "DELETE", "/api/maps", nil, 405)

	for _, header := range []string{"Host", "Origin", "Sec-Fetch-Site"} {
		request, err := http.NewRequest("GET", d.url+"/api/maps", nil)
		if err != nil {
			t.Fatal(err)
		}
		switch header {
		case "Host":
			request.Host = "example.test"
		case "Origin":
			request.Header.Set(header, "https://example.test")
		default:
			request.Header.Set(header, "cross-site")
		}
		response, err := d.http.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != 403 {
			t.Errorf("%s request gave status %d", header, response.StatusCode)
		}
	}
}

func TestConcurrentCreates(t *testing.T) {
	d := startTestDesktop(t, t.TempDir())
	const count = 12
	files := make(chan string, count)
	var wait sync.WaitGroup
	for i := 0; i < count; i++ {
		wait.Add(1)
		go func() {
			defer wait.Done()
			files <- created(t, d.request(t, "POST", "/api/maps", fixture("并发新建"), 201))
		}()
	}
	wait.Wait()
	close(files)
	set := make(map[string]bool)
	for file := range files {
		set[file] = true
	}
	if len(set) != count {
		t.Fatalf("only %d unique names", len(set))
	}
}
