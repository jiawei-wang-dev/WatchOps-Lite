package eino

import "strings"

// constrainRelayIMMetricClaims deliberately trades explanatory freedom for
// grounding. It is not a general natural-language entailment checker.
func constrainRelayIMMetricClaims(output *AgentOutput) {
	facts := map[string]string{}
	for _, item := range output.Evidence {
		if item.SourceName != "relayim-prometheus" {
			continue
		}
		name, _ := item.Metadata["metric_name"].(string)
		switch name {
		case "accepted", "stored":
			facts[item.ID] = item.Content + "。窗口增量是采样估算，不代表精确批次计数，不能证明窗口外没有发布或入库。"
		case "store_lag":
			facts[item.ID] = item.Content + "。这是查询终点的消费组积压，不证明消息已入库或最终送达；须按 message_id 独立核验。"
		}
	}
	constrain := func(text string, ids []string) string {
		values := []string{}
		for _, id := range ids {
			if fact, ok := facts[id]; ok {
				values = append(values, fact)
			}
		}
		if len(values) == 0 {
			return text
		}
		return strings.Join(values, " ")
	}
	changed := 0
	for i := range output.Conclusions {
		item := &output.Conclusions[i]
		if text := constrain(item.Text, item.EvidenceIDs); text != item.Text {
			item.Text = text
			changed++
		}
	}
	for i := range output.Inferences {
		item := &output.Inferences[i]
		if text := constrain(item.Text, item.EvidenceIDs); text != item.Text {
			item.Text = text
			changed++
		}
	}
	if changed > 0 {
		if output.Metadata == nil {
			output.Metadata = map[string]any{}
		}
		output.Metadata["metric_semantics_constrained_claims"] = changed
		output.Limitations = append(output.Limitations, Limitation{Code: "METRIC_SEMANTICS_CONSTRAINED", Message: "涉及窗口增量或存储积压的自由文本已收敛为指标事实；混合引用的因果解释不视为已确认。"})
	}
}
