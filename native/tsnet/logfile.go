package tsnetbridge

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var logMu sync.Mutex
var logPath string

// EN: Rotate the previous log when initializing a logger; this limit is checked at startup, not on each entry.
// RU: Проверяем размер прежнего файла при запуске журнала. Ограничение не проверяется при каждой записи.
func logTo(dir string) func(string, ...any) {
	logMu.Lock()
	logPath = filepath.Join(dir, "tsnet.log")
	if st, err := os.Stat(logPath); err == nil && st.Size() > 512<<10 {
		os.Remove(logPath)
	}
	logMu.Unlock()
	return func(format string, args ...any) {
		line := time.Now().Format("15:04:05 ") + fmt.Sprintf(format, args...)
		logMu.Lock()
		defer logMu.Unlock()
		if f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
			f.WriteString(strings.TrimRight(line, "\n") + "\n")
			f.Close()
		}
	}
}

// EN: Return recent local diagnostic lines when available. They are raw logs, not the shareable redacted report.
// RU: Возвращаем последние строки локальной диагностики, если журнал доступен. Это исходные записи, а не очищенный отчёт для отправки.
func LogTail(n int) string {
	logMu.Lock()
	p := logPath
	logMu.Unlock()
	b, err := os.ReadFile(p)
	if err != nil {
		return ""
	}
	l := strings.Split(strings.TrimRight(string(b), "\n"), "\n")
	if len(l) > n {
		l = l[len(l)-n:]
	}
	return strings.Join(l, "\n")
}
