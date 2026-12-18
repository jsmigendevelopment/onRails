// Package apperror is the app's one error type: a code from one list, a message a person can act on, and the cause.
package apperror

import "errors"

// Code is one of the web app's error codes. Add a code here, never a one-off string.
type Code string

// The codes, the same list as the web app's.
const (
	Validation      Code = "validation"
	Unauthenticated Code = "unauthenticated"
	Forbidden       Code = "forbidden"
	NotFound        Code = "not_found"
	Conflict        Code = "conflict"
	TooLarge        Code = "too_large"
	RateLimited     Code = "rate_limited"
	Internal        Code = "internal"
	Unavailable     Code = "unavailable"
)

// Statuses is the HTTP status each code answers with; a code not listed is a 500.
var Statuses = map[Code]int{Validation: 400, Unauthenticated: 401, Forbidden: 403, NotFound: 404, Conflict: 409,
	TooLarge: 413, RateLimited: 429, Unavailable: 503}

// Error is an expected error: Message is safe to show, Fields holds a message per input on Validation.
type Error struct {
	Code    Code
	Message string
	Fields  map[string]string
}

// New makes an Error with a code and a message that says what happened and what to do next.
func New(code Code, message string) *Error { return &Error{Code: code, Message: message} }

func (e *Error) Error() string { return string(e.Code) + ": " + e.Message }

// From finds the Error in err's chain, or nil when err is unexpected.
func From(err error) *Error {
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return nil
}
