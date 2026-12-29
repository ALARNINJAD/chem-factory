package apperr_test

import (
	"errors"
	"fmt"
	"io"
	"testing"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

// wrapper is a minimal non-apperr error wrapper used to test errors.As/Unwrap
// traversal without relying on fmt.Errorf.
type wrapper struct {
	msg string
	err error
}

func (w wrapper) Error() string { return w.msg + ": " + w.err.Error() }
func (w wrapper) Unwrap() error { return w.err }

func TestKindValuesAndString(t *testing.T) {
	t.Parallel()

	// KindInternal must remain the zero value so &apperr.Error{} fails safe.
	var zero apperr.Kind
	if zero != apperr.KindInternal {
		t.Fatalf("zero Kind = %v, want KindInternal", zero)
	}

	cases := []struct {
		kind apperr.Kind
		want string
	}{
		{apperr.KindInternal, "internal"},
		{apperr.KindBadRequest, "bad_request"},
		{apperr.KindUnauthorized, "unauthorized"},
		{apperr.KindForbidden, "forbidden"},
		{apperr.KindNotFound, "not_found"},
		{apperr.KindConflict, "conflict"},
		{apperr.Kind(99), "unknown"},
		{apperr.Kind(-1), "unknown"},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.want, func(t *testing.T) {
			t.Parallel()
			if got := tc.kind.String(); got != tc.want {
				t.Fatalf("Kind(%d).String() = %q, want %q", int(tc.kind), got, tc.want)
			}
		})
	}

	// The declared constants are distinct and ordered as documented.
	ordered := []apperr.Kind{
		apperr.KindInternal,
		apperr.KindBadRequest,
		apperr.KindUnauthorized,
		apperr.KindForbidden,
		apperr.KindNotFound,
		apperr.KindConflict,
	}
	for i, kind := range ordered {
		if int(kind) != i {
			t.Fatalf("ordered Kind[%d] = %d, want %d", i, int(kind), i)
		}
	}
}

func TestNew(t *testing.T) {
	t.Parallel()

	cause := io.EOF
	got := apperr.New(apperr.KindConflict, "some name", "some message", cause)
	if got == nil {
		t.Fatal("New returned nil")
	}
	if got.Kind != apperr.KindConflict {
		t.Errorf("Kind = %v, want %v", got.Kind, apperr.KindConflict)
	}
	if got.Name != "some name" {
		t.Errorf("Name = %q, want %q", got.Name, "some name")
	}
	if got.Message != "some message" {
		t.Errorf("Message = %q, want %q", got.Message, "some message")
	}
	if got.Cause != cause {
		t.Errorf("Cause = %v, want %v", got.Cause, cause)
	}

	noCause := apperr.New(apperr.KindBadRequest, "", "", nil)
	if noCause.Cause != nil {
		t.Errorf("Cause = %v, want nil", noCause.Cause)
	}
	if noCause.Kind != apperr.KindBadRequest {
		t.Errorf("Kind = %v, want %v", noCause.Kind, apperr.KindBadRequest)
	}
}

func TestErrorString(t *testing.T) {
	t.Parallel()

	cause := errors.New("db timeout")

	cases := []struct {
		name string
		err  *apperr.Error
		want string
	}{
		{
			name: "name and cause",
			err:  apperr.New(apperr.KindInternal, "unexpected error", "an unexpected error occurred", cause),
			want: "unexpected error: db timeout",
		},
		{
			name: "name only",
			err:  apperr.New(apperr.KindNotFound, "mix not found", "mix not found", nil),
			want: "mix not found",
		},
		{
			name: "cause only",
			err:  apperr.New(apperr.KindInternal, "", "", cause),
			want: "db timeout",
		},
		{
			name: "neither name nor cause falls back even with message",
			err:  apperr.New(apperr.KindInternal, "", "secret client message", nil),
			want: "internal error",
		},
		{
			name: "zero value Error",
			err:  &apperr.Error{},
			want: "internal error",
		},
		{
			name: "nested apperr cause chains",
			err: apperr.New(
				apperr.KindConflict,
				"outer",
				"",
				apperr.New(apperr.KindNotFound, "inner", "", errors.New("root")),
			),
			want: "outer: inner: root",
		},
		{
			name: "message is not part of error string",
			err: apperr.New(
				apperr.KindUnauthorized,
				lang.ErrorInvalidCredentials,
				lang.MessageInvalidCredentials,
				errors.New("mismatch"),
			),
			want: lang.ErrorInvalidCredentials + ": mismatch",
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := tc.err.Error(); got != tc.want {
				t.Fatalf("Error() = %q, want %q", got, tc.want)
			}
		})
	}

	// A nil *Error is safe to format and yields the internal fallback.
	var nilErr *apperr.Error
	if got := nilErr.Error(); got != "internal error" {
		t.Fatalf("nil *Error.Error() = %q, want %q", got, "internal error")
	}
	if got := fmt.Sprint(nilErr); got != "internal error" {
		t.Fatalf("fmt.Sprint(nil *Error) = %q, want %q", got, "internal error")
	}
}

func TestErrorUnwrap(t *testing.T) {
	t.Parallel()

	cause := errors.New("root cause")
	err := apperr.New(apperr.KindInternal, "unexpected error", "an unexpected error occurred", cause)

	if got := err.Unwrap(); got != cause {
		t.Fatalf("Unwrap() = %v, want %v", got, cause)
	}
	if !errors.Is(err, cause) {
		t.Fatal("errors.Is(err, cause) = false, want true")
	}

	noCause := apperr.New(apperr.KindNotFound, "mix not found", "mix not found", nil)
	if got := noCause.Unwrap(); got != nil {
		t.Fatalf("Unwrap() = %v, want nil", got)
	}

	var nilErr *apperr.Error
	if got := nilErr.Unwrap(); got != nil {
		t.Fatalf("nil *Error.Unwrap() = %v, want nil", got)
	}
}

func TestKindConstructors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		kind  apperr.Kind
		ctor  func(name, message string, cause ...error) *apperr.Error
		label string
	}{
		{"BadRequest", apperr.KindBadRequest, apperr.BadRequest, "bad_request"},
		{"Unauthorized", apperr.KindUnauthorized, apperr.Unauthorized, "unauthorized"},
		{"Forbidden", apperr.KindForbidden, apperr.Forbidden, "forbidden"},
		{"NotFound", apperr.KindNotFound, apperr.NotFound, "not_found"},
		{"Conflict", apperr.KindConflict, apperr.Conflict, "conflict"},
	}

	causeA := errors.New("cause A")
	causeB := errors.New("cause B")

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			// No cause argument.
			noCause := tc.ctor("name", "message")
			if noCause.Kind != tc.kind || noCause.Name != "name" || noCause.Message != "message" {
				t.Fatalf("ctor() = %+v, want kind=%v name=name message=message", noCause, tc.kind)
			}
			if noCause.Cause != nil {
				t.Fatalf("Cause = %v, want nil", noCause.Cause)
			}

			// Single cause argument.
			withCause := tc.ctor("name", "message", causeA)
			if withCause.Cause != causeA {
				t.Fatalf("Cause = %v, want %v", withCause.Cause, causeA)
			}

			// Explicit nil cause is treated as absent.
			explicitNil := tc.ctor("name", "message", nil)
			if explicitNil.Cause != nil {
				t.Fatalf("Cause = %v, want nil", explicitNil.Cause)
			}

			// First non-nil cause wins.
			firstWins := tc.ctor("name", "message", nil, causeA, causeB)
			if firstWins.Cause != causeA {
				t.Fatalf("Cause = %v, want first non-nil %v", firstWins.Cause, causeA)
			}
			allNil := tc.ctor("name", "message", nil, nil)
			if allNil.Cause != nil {
				t.Fatalf("Cause = %v, want nil when all causes are nil", allNil.Cause)
			}

			// Empty name/message are preserved as given.
			empty := tc.ctor("", "")
			if empty.Name != "" || empty.Message != "" || empty.Kind != tc.kind {
				t.Fatalf("ctor(\"\", \"\") = %+v, want empty name/message with kind %v", empty, tc.kind)
			}
			if got := empty.Error(); got != "internal error" {
				t.Fatalf("empty Error() = %q, want %q", got, "internal error")
			}

			// Every call returns a fresh instance.
			a := tc.ctor("name", "message")
			b := tc.ctor("name", "message")
			if a == b {
				t.Fatal("constructor returned the same pointer twice")
			}
			a.Name = "mutated"
			if b.Name != "name" {
				t.Fatalf("mutating one error changed another: b.Name = %q", b.Name)
			}
		})
	}
}

func TestInternal(t *testing.T) {
	t.Parallel()

	cause := errors.New("boom")
	got := apperr.Internal(cause)

	if got.Kind != apperr.KindInternal {
		t.Errorf("Kind = %v, want %v", got.Kind, apperr.KindInternal)
	}
	if got.Name != lang.ErrorUnexpected {
		t.Errorf("Name = %q, want %q", got.Name, lang.ErrorUnexpected)
	}
	if got.Message != lang.MessageUnexpected {
		t.Errorf("Message = %q, want %q", got.Message, lang.MessageUnexpected)
	}
	if got.Cause != cause {
		t.Errorf("Cause = %v, want %v", got.Cause, cause)
	}

	noCause := apperr.Internal(nil)
	if noCause == nil {
		t.Fatal("Internal(nil) returned nil")
	}
	if noCause.Kind != apperr.KindInternal || noCause.Cause != nil {
		t.Errorf("Internal(nil) = %+v, want KindInternal with nil Cause", noCause)
	}
}

func TestFrom(t *testing.T) {
	t.Parallel()

	t.Run("nil returns nil", func(t *testing.T) {
		t.Parallel()
		if got := apperr.From(nil); got != nil {
			t.Fatalf("From(nil) = %v, want nil", got)
		}
	})

	t.Run("direct apperr returns same pointer", func(t *testing.T) {
		t.Parallel()
		orig := apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
		got := apperr.From(orig)
		if got != orig {
			t.Fatalf("From(orig) = %p, want %p", got, orig)
		}
	})

	t.Run("wrapped by fmt.Errorf returns same pointer", func(t *testing.T) {
		t.Parallel()
		orig := apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
		wrapped := fmt.Errorf("usecase layer: %w", orig)

		if got := apperr.From(wrapped); got != orig {
			t.Fatalf("From(wrapped) = %p, want original %p", got, orig)
		}
		if got := apperr.From(fmt.Errorf("twice: %w", wrapped)); got != orig {
			t.Fatalf("From(double wrapped) = %p, want original %p", got, orig)
		}
	})

	t.Run("wrapped by custom Unwrap returns same pointer", func(t *testing.T) {
		t.Parallel()
		orig := apperr.BadRequest(lang.ErrorInvalidMixAmount, lang.MessageInvalidMixAmount)
		wrapped := wrapper{msg: "outer", err: orig}

		if got := apperr.From(wrapped); got != orig {
			t.Fatalf("From(custom wrapper) = %p, want original %p", got, orig)
		}
	})

	t.Run("outermost apperr wins", func(t *testing.T) {
		t.Parallel()
		inner := apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
		outer := apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems, inner)
		wrapped := fmt.Errorf("wrap: %w", outer)

		got := apperr.From(wrapped)
		if got != outer {
			t.Fatalf("From(wrapped outer) = %p, want outermost %p (inner was %p)", got, outer, inner)
		}
		if got.Kind != apperr.KindConflict {
			t.Fatalf("Kind = %v, want %v", got.Kind, apperr.KindConflict)
		}
	})

	t.Run("non-apperr becomes Internal and keeps cause", func(t *testing.T) {
		t.Parallel()
		raw := errors.New("sql: connection refused")
		wrapped := fmt.Errorf("repo query: %w", raw)

		got := apperr.From(wrapped)
		if got == nil {
			t.Fatal("From(non-apperr) returned nil")
		}
		if got.Kind != apperr.KindInternal {
			t.Errorf("Kind = %v, want %v", got.Kind, apperr.KindInternal)
		}
		if got.Name != lang.ErrorUnexpected {
			t.Errorf("Name = %q, want %q", got.Name, lang.ErrorUnexpected)
		}
		if got.Message != lang.MessageUnexpected {
			t.Errorf("Message = %q, want %q", got.Message, lang.MessageUnexpected)
		}
		if got.Cause != wrapped {
			t.Errorf("Cause = %v, want original error %v", got.Cause, wrapped)
		}
		if !errors.Is(got, raw) {
			t.Error("errors.Is(From(non-apperr), raw cause) = false, want true")
		}
	})

	t.Run("typed nil apperr never yields nil result", func(t *testing.T) {
		t.Parallel()
		var typedNil *apperr.Error
		var err error = typedNil

		got := apperr.From(err)
		if got == nil {
			t.Fatal("From(typed nil *Error) returned nil")
		}
		if got.Kind != apperr.KindInternal {
			t.Errorf("Kind = %v, want %v", got.Kind, apperr.KindInternal)
		}
		if got.Error() == "" {
			t.Error("Error() returned empty string")
		}
	})
}

func TestIs(t *testing.T) {
	t.Parallel()

	notFound := apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
	conflict := apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems, notFound)
	wrappedConflict := fmt.Errorf("service: %w", conflict)
	raw := errors.New("plain error")

	cases := []struct {
		name string
		err  error
		kind apperr.Kind
		want bool
	}{
		{"nil vs internal", nil, apperr.KindInternal, false},
		{"nil vs not found", nil, apperr.KindNotFound, false},
		{"direct match", notFound, apperr.KindNotFound, true},
		{"direct mismatch", notFound, apperr.KindConflict, false},
		{"outermost kind wins on wrap", wrappedConflict, apperr.KindConflict, true},
		{"inner kind not matched when outer apperr differs", wrappedConflict, apperr.KindNotFound, false},
		{"wrapped single apperr", fmt.Errorf("wrap: %w", notFound), apperr.KindNotFound, true},
		{"custom wrapper match", wrapper{msg: "w", err: notFound}, apperr.KindNotFound, true},
		{"non-apperr classified internal", raw, apperr.KindInternal, true},
		{"non-apperr not matched as 4xx", raw, apperr.KindNotFound, false},
		{"wrapped non-apperr classified internal", fmt.Errorf("ctx: %w", raw), apperr.KindInternal, true},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := apperr.Is(tc.err, tc.kind); got != tc.want {
				t.Fatalf("Is(%v, %v) = %v, want %v", tc.err, tc.kind, got, tc.want)
			}
		})
	}
}

func TestKindOf(t *testing.T) {
	t.Parallel()

	inner := apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
	outer := apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems, inner)
	raw := errors.New("plain error")

	cases := []struct {
		name string
		err  error
		want apperr.Kind
	}{
		{"nil", nil, apperr.KindInternal},
		{"zero value Error", &apperr.Error{}, apperr.KindInternal},
		{"direct apperr", inner, apperr.KindNotFound},
		{"outermost apperr", outer, apperr.KindConflict},
		{"wrapped apperr", fmt.Errorf("wrap: %w", inner), apperr.KindNotFound},
		{"custom wrapper", wrapper{msg: "w", err: outer}, apperr.KindConflict},
		{"non-apperr", raw, apperr.KindInternal},
		{"wrapped non-apperr", fmt.Errorf("wrap: %w", raw), apperr.KindInternal},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := apperr.KindOf(tc.err); got != tc.want {
				t.Fatalf("KindOf(%v) = %v, want %v", tc.err, got, tc.want)
			}
		})
	}
}

func TestNilSafety(t *testing.T) {
	t.Parallel()

	var nilErr *apperr.Error

	// Methods on a nil *Error must not panic.
	_ = nilErr.Error()
	_ = nilErr.Unwrap()

	// Helpers with nil input must not panic.
	if apperr.From(nil) != nil {
		t.Fatal("From(nil) != nil")
	}
	if apperr.Is(nil, apperr.KindInternal) {
		t.Fatal("Is(nil, KindInternal) = true, want false")
	}
	if got := apperr.KindOf(nil); got != apperr.KindInternal {
		t.Fatalf("KindOf(nil) = %v, want %v", got, apperr.KindInternal)
	}

	// A typed nil *Error passed as error must not panic in any helper.
	var typedNil error = nilErr
	_ = apperr.From(typedNil)
	_ = apperr.Is(typedNil, apperr.KindInternal)
	_ = apperr.KindOf(typedNil)
}

func TestErrorsAsFindsAppError(t *testing.T) {
	t.Parallel()

	orig := apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)
	wrapped := fmt.Errorf("handler: %w", orig)

	var ae *apperr.Error
	if !errors.As(wrapped, &ae) {
		t.Fatal("errors.As failed to find *apperr.Error in wrapped chain")
	}
	if ae != orig {
		t.Fatalf("errors.As target = %p, want %p", ae, orig)
	}
}
