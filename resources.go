// Package resources embeds only the public teaching material used by the console.
package resources

import "embed"

//go:embed testdata/oncall_eval_scenarios.json docs/runbooks/relayim/*.md demo/knowledge/checkout_runbook*.md
var Console embed.FS
