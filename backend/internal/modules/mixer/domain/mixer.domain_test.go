package domain_test

import (
	"testing"
	"time"

	mixdomain "chem-factory/internal/modules/mixer/domain"
	"chem-factory/pkg/gameconfig"
)

func TestEffectiveDuration(t *testing.T) {
	cases := []struct {
		name            string
		stored          int
		materialMixTime int
		named           bool
		want            int
	}{
		{name: "stored duration wins for named recipe", stored: 24, materialMixTime: 60, named: true, want: 24},
		{name: "stored duration wins for unnamed recipe", stored: 12, materialMixTime: 0, named: false, want: 12},
		{name: "stored minimum one second wins", stored: 1, materialMixTime: 0, named: true, want: 1},
		{name: "legacy named positive mix time", stored: 0, materialMixTime: 30, named: true, want: 30},
		{name: "legacy named zero mix time is immediately ready", stored: 0, materialMixTime: 0, named: true, want: 0},
		{name: "legacy named negative mix time clamped to zero", stored: 0, materialMixTime: -5, named: true, want: 0},
		{name: "legacy unnamed uses discovery seconds", stored: 0, materialMixTime: 60, named: false, want: gameconfig.MixerDiscoverySeconds},
		{name: "legacy unnamed ignores zero mix time", stored: 0, materialMixTime: 0, named: false, want: gameconfig.MixerDiscoverySeconds},
		{name: "legacy unnamed ignores negative mix time", stored: 0, materialMixTime: -10, named: false, want: gameconfig.MixerDiscoverySeconds},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := mixdomain.Mix{DurationSeconds: tc.stored}
			if got := m.EffectiveDuration(tc.materialMixTime, tc.named); got != tc.want {
				t.Fatalf("EffectiveDuration(%d, %v) = %d, want %d", tc.materialMixTime, tc.named, got, tc.want)
			}
		})
	}
}

func TestEffectiveRemainingSeconds(t *testing.T) {
	t.Run("stored duration counts down", func(t *testing.T) {
		m := mixdomain.Mix{DurationSeconds: 24, DateTime: time.Now().Add(-5 * time.Second)}
		got := m.EffectiveRemainingSeconds(60, true)
		if got < 18 || got > 19 {
			t.Fatalf("EffectiveRemainingSeconds(60, true) = %d, want 18..19", got)
		}
	})

	t.Run("legacy named mix time counts down", func(t *testing.T) {
		m := mixdomain.Mix{DateTime: time.Now().Add(-5 * time.Second)}
		got := m.EffectiveRemainingSeconds(30, true)
		if got < 24 || got > 25 {
			t.Fatalf("EffectiveRemainingSeconds(30, true) = %d, want 24..25", got)
		}
	})

	t.Run("legacy named zero mix time is ready", func(t *testing.T) {
		m := mixdomain.Mix{DateTime: time.Now().Add(-5 * time.Second)}
		if got := m.EffectiveRemainingSeconds(0, true); got != 0 {
			t.Fatalf("EffectiveRemainingSeconds(0, true) = %d, want 0", got)
		}
	})

	t.Run("legacy unnamed uses discovery seconds", func(t *testing.T) {
		m := mixdomain.Mix{DateTime: time.Now().Add(-5 * time.Second)}
		got := m.EffectiveRemainingSeconds(0, false)
		if got < 24 || got > 25 {
			t.Fatalf("EffectiveRemainingSeconds(0, false) = %d, want 24..25", got)
		}
	})

	t.Run("elapsed beyond stored duration clamps to zero", func(t *testing.T) {
		m := mixdomain.Mix{DurationSeconds: 5, DateTime: time.Now().Add(-10 * time.Second)}
		if got := m.EffectiveRemainingSeconds(60, true); got != 0 {
			t.Fatalf("EffectiveRemainingSeconds(60, true) = %d, want 0", got)
		}
	})

	t.Run("elapsed beyond legacy mix time clamps to zero", func(t *testing.T) {
		m := mixdomain.Mix{DateTime: time.Now().Add(-60 * time.Second)}
		if got := m.EffectiveRemainingSeconds(30, true); got != 0 {
			t.Fatalf("EffectiveRemainingSeconds(30, true) = %d, want 0", got)
		}
	})

	t.Run("old RemainingSeconds unchanged", func(t *testing.T) {
		m := mixdomain.Mix{DateTime: time.Now().Add(-10 * time.Second)}
		got := m.RemainingSeconds(30)
		if got < 19 || got > 20 {
			t.Fatalf("RemainingSeconds(30) = %d, want 19..20", got)
		}
	})
}
