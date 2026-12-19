package app

// AttachRunNotifier installs the desktop's invalidation bridge before services
// start. Notifications contain only a run ID, never event bodies or credentials.
// Consumers fetch committed SQLite events and use their persisted seq cursor.
func AttachRunNotifier(s *RunService, notify func(string)) { s.notify = notify }

func (s *RunService) notifyRun(id string) {
	if s.notify != nil && runPattern.MatchString(id) {
		s.notify(id)
	}
}
