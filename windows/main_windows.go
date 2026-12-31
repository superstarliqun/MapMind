package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

//go:embed web
var resources embed.FS

const (
	wmClose = 0x0010
	wmApp   = 0x8000
	wndProc = ^uintptr(3) // GWLP_WNDPROC (-4)
)

var (
	user32     = windows.NewLazySystemDLL("user32.dll")
	messageBox = user32.NewProc("MessageBoxW")
	setWndProc = user32.NewProc("SetWindowLongPtrW")
	callWindow = user32.NewProc("CallWindowProcW")
	postWindow = user32.NewProc("PostMessageW")
)

func main() {
	runtime.LockOSThread()
	version, err := webviewloader.GetInstalledVersion()
	if len(os.Args) == 2 && os.Args[1] == "--check-webview2" {
		if err != nil || version == "" {
			os.Exit(1)
		}
		return
	}
	if err != nil || version == "" {
		alert("需要 Microsoft Edge WebView2 Runtime。请重新运行安装程序以安装它。")
		return
	}
	if err := run(); err != nil {
		alert("MapMind 无法启动。\n" + err.Error())
	}
}

func alert(message string) {
	showMessage(message, 0x30)
}

func showMessage(message string, style uintptr) uintptr {
	title, _ := windows.UTF16PtrFromString("MapMind")
	text, err := windows.UTF16PtrFromString(message)
	if err != nil {
		text, _ = windows.UTF16PtrFromString("MapMind 无法继续。")
	}
	result, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), style)
	return result
}

func run() error {
	mutexName, _ := windows.UTF16PtrFromString(`Local\MapMind-Desktop-26c69cd2`)
	mutex, err := windows.CreateMutex(nil, false, mutexName)
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		return errors.New("MapMind 已在运行。")
	}
	if err != nil {
		return err
	}

	config, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	// The original Windows application used package.json's Chinese product name
	// to choose its userData directory. Open that library directly.
	library, err := openLibrary(filepath.Join(config, "枝序", "data"))
	if err != nil {
		return err
	}
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		local = config
	}
	settings := filepath.Join(local, "MapMind")
	if err := os.MkdirAll(settings, 0700); err != nil {
		return err
	}
	if file, err := os.OpenFile(filepath.Join(settings, "startup.log"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600); err == nil {
		previous := log.Writer()
		defer func() { log.SetOutput(previous); file.Close() }()
		log.SetOutput(file)
	}

	web, err := fs.Sub(resources, "web")
	if err != nil {
		return err
	}
	listener, err := localListener(settings)
	if err != nil {
		return err
	}
	defer listener.Close()
	handler := &desktopServer{host: listener.Addr().String(), session: randomToken(), launch: randomToken(), library: library, web: web}
	server := desktopHTTPServer(handler)
	go func() {
		if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
			log.Print(err)
		}
	}()
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()

	view := webview.NewWithOptions(webview.WebViewOptions{
		DataPath: filepath.Join(settings, "WebView2"), AutoFocus: true,
		WindowOptions: webview.WindowOptions{Title: "MapMind", Width: 1440, Height: 900, Center: true, IconId: 1},
	})
	if view == nil {
		return errors.New("无法创建 WebView2 窗口。")
	}
	defer view.Destroy()
	view.SetSize(440, 480, webview.HintMin)
	origin := "http://" + handler.host
	originJSON, _ := json.Marshal(origin)
	view.Init(fmt.Sprintf("if (location.origin === %s) window.mapMindNative = true;", originJSON))
	if err := installCloseHandler(view, origin, randomToken()); err != nil {
		return err
	}
	view.Navigate(origin + "/?launch=" + handler.launch)
	view.Run()
	return nil
}

func installCloseHandler(view webview.WebView, origin, token string) error {
	hwnd := uintptr(view.Window())
	const done = wmApp + 26
	const timeout = wmApp + 27
	var previous uintptr
	var timer *time.Timer
	var closing bool
	originJSON, _ := json.Marshal(origin)
	tokenJSON, _ := json.Marshal(token)
	script := fmt.Sprintf(`if (location.origin === %s) {
		(async () => {
			let saved = false;
			try { saved = (await window.prepareDesktopClose?.()) ?? true; } catch (_) {}
			await window.mapMindFinishClose(%s, saved);
		})();
	}`, originJSON, tokenJSON)
	if err := view.Bind("mapMindFinishClose", func(proof string, saved bool) error {
		if constantEqual(proof, token) {
			var success uintptr
			if saved {
				success = 1
			}
			postWindow.Call(hwnd, done, success, 0)
		}
		return nil
	}); err != nil {
		return err
	}
	callback := windows.NewCallback(func(window uintptr, message uint32, wparam, lparam uintptr) uintptr {
		switch message {
		case wmClose:
			if !closing {
				closing = true
				view.Eval(script)
				timer = time.AfterFunc(8*time.Second, func() { postWindow.Call(window, timeout, 0, 0) })
			}
			return 0
		case done, timeout:
			if !closing {
				return 0
			}
			closing = false
			if timer != nil {
				timer.Stop()
			}
			if (message == done && wparam == 1) ||
				showMessage("无法确认最近的修改已保存。可以返回导图导出 JSON 备份。仍要关闭吗？", 0x134) == 6 {
				result, _, _ := callWindow.Call(previous, window, wmClose, 0, 0)
				return result
			}
			return 0
		}
		result, _, _ := callWindow.Call(previous, window, uintptr(message), wparam, lparam)
		return result
	})
	var err error
	previous, _, err = setWndProc.Call(hwnd, wndProc, callback)
	if previous == 0 {
		return fmt.Errorf("无法启用关闭窗口前的保存保护：%w", err)
	}
	return nil
}
