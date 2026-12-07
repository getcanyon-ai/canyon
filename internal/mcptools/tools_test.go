package mcptools

import (
	"strings"
	"testing"
)

// An agent working from Canyon's tools reads the preamble, not the skill: it says which environment a secret goes
// to, or production stays without the value preview has (#435).
func TestThePreambleSaysWhichEnvironmentASecretGoesTo(t *testing.T) {
	if said := "canyon secret set NAME (add --env prod when production is the one missing it)"; !strings.Contains(Preamble, said) {
		t.Errorf("the preamble does not say %q:\n%s", said, Preamble)
	}
}
