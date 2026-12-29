// Package apperr defines the application error model shared by every layer.
//
// It is deliberately HTTP-free: status codes are derived from Kind only at the
// HTTP boundary. Errors carry a stable machine-readable Name, a human Message
// and an optional Cause for server-side logging.
package apperr

import (
	"errors"

	"chem-factory/pkg/lang"
)

// Kind classifies an application error. KindInternal is the zero value so a
// bare &apperr.Error{} fails safe as a 500.
type Kind int

const (
	KindInternal Kind = iota
	KindBadRequest
	KindUnauthorized
	KindForbidden
	KindNotFound
	KindConflict
)

// String returns the stable lowercase name of k, or "unknown".
func (k Kind) String() string {
	switch k {
	case KindInternal:
		return "internal"
	case KindBadRequest:
		return "bad_request"
	case KindUnauthorized:
		return "unauthorized"
	case KindForbidden:
		return "forbidden"
	case KindNotFound:
		return "not_found"
	case KindConflict:
		return "conflict"
	default:
		return "unknown"
	}
}

// Error is an application error. Name is a stable machine-readable identifier
// (for example lang.ErrorInsufficientBalance); Message is a human-readable
// message that may be empty; Cause is the underlying error for server-side
// logs and may be nil.
type Error struct {
	Kind    Kind
	Name    string
	Message string
	Cause   error
}

// Error returns "Name: Cause" using whichever parts are non-empty, falling
// back to "internal error". A nil receiver is safe and also returns
// "internal error". Message is intentionally not part of the error string.
func (e *Error) Error() string {
	if e == nil {
		return "internal error"
	}

	cause := ""
	if e.Cause != nil {
		cause = e.Cause.Error()
	}

	switch {
	case e.Name != "" && cause != "":
		return e.Name + ": " + cause
	case e.Name != "":
		return e.Name
	case cause != "":
		return cause
	default:
		return "internal error"
	}
}

// Unwrap returns Cause so errors.Is and errors.As can walk the chain. A nil
// receiver is safe and returns nil.
func (e *Error) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Cause
}

// New constructs a fresh Error with the given kind, name, message and cause.
// cause may be nil.
func New(kind Kind, name, message string, cause error) *Error {
	return &Error{
		Kind:    kind,
		Name:    name,
		Message: message,
		Cause:   cause,
	}
}

// firstNonNil returns the first non-nil cause, or nil if there is none.
func firstNonNil(causes []error) error {
	for _, cause := range causes {
		if cause != nil {
			return cause
		}
	}
	return nil
}

func newKindError(kind Kind, name, message string, causes []error) *Error {
	return New(kind, name, message, firstNonNil(causes))
}

// BadRequest constructs a KindBadRequest error. cause is optional; the first
// non-nil cause wins.
func BadRequest(name, message string, cause ...error) *Error {
	return newKindError(KindBadRequest, name, message, cause)
}

// Unauthorized constructs a KindUnauthorized error. cause is optional; the
// first non-nil cause wins.
func Unauthorized(name, message string, cause ...error) *Error {
	return newKindError(KindUnauthorized, name, message, cause)
}

// Forbidden constructs a KindForbidden error. cause is optional; the first
// non-nil cause wins.
func Forbidden(name, message string, cause ...error) *Error {
	return newKindError(KindForbidden, name, message, cause)
}

// NotFound constructs a KindNotFound error. cause is optional; the first
// non-nil cause wins.
func NotFound(name, message string, cause ...error) *Error {
	return newKindError(KindNotFound, name, message, cause)
}

// Conflict constructs a KindConflict error. cause is optional; the first
// non-nil cause wins.
func Conflict(name, message string, cause ...error) *Error {
	return newKindError(KindConflict, name, message, cause)
}

// Internal constructs an unexpected-failure error with the shared unexpected
// name/message constants and the given cause.
func Internal(cause error) *Error {
	return New(KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected, cause)
}

// From extracts the outermost *Error from err's chain. It returns nil for a
// nil err, and wraps any non-apperr error with Internal so the cause is never
// lost.
func From(err error) *Error {
	if err == nil {
		return nil
	}

	var ae *Error
	if errors.As(err, &ae) && ae != nil {
		return ae
	}

	return Internal(err)
}

// Is reports whether err is, or wraps, an *Error of the given kind. A nil err
// matches nothing. Non-apperr errors are classified as KindInternal via From.
func Is(err error, kind Kind) bool {
	if err == nil {
		return false
	}
	return From(err).Kind == kind
}

// KindOf returns the Kind of the outermost *Error in err's chain. A nil err or
// a non-apperr error yields KindInternal.
func KindOf(err error) Kind {
	if err == nil {
		return KindInternal
	}
	return From(err).Kind
}
