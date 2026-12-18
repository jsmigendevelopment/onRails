// Package clock is the one place that reads the system time, so tests can pass a fixed clock.
package clock

import "time"

// Clock tells the time in UTC.
type Clock interface{ Now() time.Time }

// System is the real clock.
type System struct{}

// Now is the current instant in UTC.
func (System) Now() time.Time { return time.Now().UTC() }
