package tsnetbridge

import (
	"encoding/json"

	"tailscale.com/ipn/ipnstate"
)

type peerInfo struct {
	Name string `json:"name"`
	IP   string `json:"ip"`
}

// EN: Pass only the name and first IPv4 address of online peers across the native bridge.
// RU: Передаём через нативный мост только имя и первый IPv4-адрес устройств, которые сейчас онлайн.
func peersJSON(st *ipnstate.Status) string {
	out := []peerInfo{}
	if st != nil {
		for _, p := range st.Peer {
			if p == nil || !p.Online {
				continue
			}
			for _, a := range p.TailscaleIPs {
				if a.Is4() {
					out = append(out, peerInfo{Name: p.HostName, IP: a.String()})
					break
				}
			}
		}
	}
	b, err := json.Marshal(out)
	if err != nil {
		return "[]"
	}
	return string(b)
}

// EN: Return the last cached peer list under the bridge lock. An empty list is valid before the node is ready.
// RU: Возвращаем последнее сохранённое состояние списка устройств под блокировкой моста. До готовности узла пустой список допустим.
func Peers() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.peers == "" {
		return "[]"
	}
	return g.peers
}
