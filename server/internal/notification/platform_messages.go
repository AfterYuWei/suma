package notification

import (
	"encoding/json"
	"fmt"
	"html"
	"strings"
)

func telegramButtons(message Message) any {
	rows := []any{}
	if message.URL != "" {
		rows = append(rows, []any{map[string]string{"text": messageAction(message), "url": message.URL}})
	}
	return map[string]any{"inline_keyboard": rows}
}

func isNarrativeField(label string) bool {
	return label == "状态说明" || label == "Status details" || label == "建议排查" || label == "Suggested checks"
}

func isAdviceField(label string) bool {
	return label == "建议排查" || label == "Suggested checks"
}

func statusEmoji(status string) string {
	switch status {
	case "success", "recovered":
		return "🟢"
	case "pending", "warning":
		return "🟠"
	case "error", "critical":
		return "🔴"
	default:
		return "ℹ️"
	}
}

func feishuSingleCardElements(card MessageCard) []any {
	var meta, narrative []MessageField
	for _, field := range card.Fields {
		if isNarrativeField(field.Label) {
			narrative = append(narrative, field)
		} else {
			meta = append(meta, field)
		}
	}
	elements := []any{}
	if len(meta) == 1 {
		// Single-field cards stay as a single markdown block.
		elements = append(elements, map[string]any{
			"tag":     "markdown",
			"content": "**" + escapeFeishu(meta[0].Label) + "**\n" + escapeFeishu(meta[0].Value),
		})
	} else if len(meta) > 1 {
		// Render compact metadata fields in a clean 2-column grid for rapid scanning on mobile & desktop.
		for i := 0; i < len(meta); i += 2 {
			cols := []any{
				map[string]any{
					"tag":    "column",
					"width":  "weighted",
					"weight": 1,
					"elements": []any{map[string]any{
						"tag":     "markdown",
						"content": "<font color='grey'>" + escapeFeishu(meta[i].Label) + "</font>\n**" + escapeFeishu(meta[i].Value) + "**",
					}},
				},
			}
			if i+1 < len(meta) {
				cols = append(cols, map[string]any{
					"tag":    "column",
					"width":  "weighted",
					"weight": 1,
					"elements": []any{map[string]any{
						"tag":     "markdown",
						"content": "<font color='grey'>" + escapeFeishu(meta[i+1].Label) + "</font>\n**" + escapeFeishu(meta[i+1].Value) + "**",
					}},
				})
			} else {
				cols = append(cols, map[string]any{
					"tag":      "column",
					"width":    "weighted",
					"weight":   1,
					"elements": []any{},
				})
			}
			elements = append(elements, map[string]any{
				"tag":                "column_set",
				"flex_mode":          "bisect",
				"horizontal_spacing": "medium",
				"columns":            cols,
			})
		}
	}
	for _, field := range narrative {
		if isAdviceField(field.Label) {
			elements = append(elements, map[string]any{"tag": "hr"})
			elements = append(elements, map[string]any{
				"tag":     "markdown",
				"content": "💡 **" + escapeFeishu(field.Label) + "**\n" + escapeFeishu(field.Value),
			})
		} else {
			elements = append(elements, map[string]any{
				"tag":     "markdown",
				"content": "**" + escapeFeishu(field.Label) + "**\n" + escapeFeishu(field.Value),
			})
		}
	}
	return elements
}

func feishuDigestEntryMarkdown(card MessageCard) string {
	var contextParts []string
	var detail string
	for _, field := range card.Fields {
		if isAdviceField(field.Label) {
			continue
		}
		if field.Label == "状态说明" || field.Label == "Status details" {
			detail = field.Value
			continue
		}
		contextParts = append(contextParts, field.Value)
	}
	lines := []string{statusEmoji(card.Status) + " **" + escapeFeishu(card.Title) + "**"}
	if len(contextParts) > 0 {
		lines = append(lines, "<font color='grey'>"+escapeFeishu(strings.Join(contextParts, " · "))+"</font>")
	}
	if detail != "" {
		lines = append(lines, escapeFeishu(detail))
	}
	return strings.Join(lines, "\n")
}

func feishuCard(message Message) map[string]any {
	title, elements := "SUMA", []any{}
	icon, color := messageStyle(message)
	if message.Title != "" {
		title = icon + " " + message.Title
	}
	if message.Default && len(message.Cards) == 1 {
		elements = append(elements, feishuSingleCardElements(message.Cards[0])...)
	} else if message.Default && len(message.Cards) > 1 {
		for i, card := range message.Cards {
			elements = append(elements, map[string]any{"tag": "markdown", "content": feishuDigestEntryMarkdown(card)})
			if i < len(message.Cards)-1 {
				elements = append(elements, map[string]any{"tag": "hr"})
			}
		}
		if message.More != "" {
			elements = append(elements, map[string]any{"tag": "markdown", "content": "<font color='grey'>" + escapeFeishu(message.More) + "</font>"})
		}
	} else {
		body := message.Text
		if message.Default && message.Title != "" {
			body = strings.TrimSpace(strings.TrimPrefix(body, message.Title+"\n"))
		}
		elements = append(elements, map[string]any{"tag": "markdown", "content": escapeFeishu(body)})
	}
	if message.ActionURL != "" && message.ActionLabel != "" && message.URL != "" && message.ActionURL != message.URL {
		primary := map[string]any{"tag": "button", "type": "primary", "text": map[string]string{"tag": "plain_text", "content": message.ActionLabel}, "behaviors": []any{map[string]string{"type": "open_url", "default_url": message.ActionURL}}}
		secondary := map[string]any{"tag": "button", "type": "default", "text": map[string]string{"tag": "plain_text", "content": messageAction(message)}, "behaviors": []any{map[string]string{"type": "open_url", "default_url": message.URL}}}
		elements = append(elements, map[string]any{
			"tag":                "column_set",
			"flex_mode":          "bisect",
			"horizontal_spacing": "small",
			"columns": []any{
				map[string]any{"tag": "column", "width": "weighted", "weight": 1, "elements": []any{primary}},
				map[string]any{"tag": "column", "width": "weighted", "weight": 1, "elements": []any{secondary}},
			},
		})
	} else if message.URL != "" {
		label := messageAction(message)
		if message.ActionLabel != "" {
			label = message.ActionLabel
		}
		button := map[string]any{"tag": "button", "type": "primary", "text": map[string]string{"tag": "plain_text", "content": label}, "behaviors": []any{map[string]string{"type": "open_url", "default_url": message.URL}}}
		elements = append(elements, map[string]any{"tag": "column_set", "flex_mode": "flow", "columns": []any{map[string]any{"tag": "column", "width": "weighted", "weight": 1, "elements": []any{button}}}})
	}
	elements = append(elements, map[string]any{"tag": "markdown", "content": "SUMA · " + notificationFooter(message.Language), "text_size": "notation"})
	card := map[string]any{"schema": "2.0", "config": map[string]any{"wide_screen_mode": true}, "header": map[string]any{"template": color, "title": map[string]string{"tag": "plain_text", "content": title}}, "body": map[string]any{"elements": elements}}
	// Feishu limits serialized cards to 30 KB. A multilingual digest can hit
	// this before the eight-event limit; preserve every event in the inbox.
	if raw, _ := json.Marshal(card); len(raw) > 28000 && len(message.Cards) > 1 {
		message.Cards = message.Cards[:len(message.Cards)-1]
		remaining := len(message.Events) - len(message.Cards)
		message.More = fmt.Sprintf("另有 %d 条，请在站内消息查看", remaining)
		if message.Language == "en-US" {
			message.More = fmt.Sprintf("%d more events in your inbox", remaining)
		}
		return feishuCard(message)
	}
	return card
}

func notificationFooter(language string) string {
	if language == "en-US" {
		return "Docker operations notifications"
	}
	return "Docker 运维通知"
}

func messageAction(message Message) string {
	if message.Language == "en-US" {
		return "View details"
	}
	return "查看详情"
}

func escapeFeishu(s string) string {
	r := strings.NewReplacer("\\", "\\\\", "<", "\\<", ">", "\\>", "*", "\\*", "[", "\\[", "]", "\\]", "`", "\\`", "!", "\\!", "_", "\\_", "~", "\\~")
	return r.Replace(s)
}

func telegramParts(message Message) ([]string, bool) {
	if !message.Default || len(message.Cards) == 0 {
		// Telegram's limit counts UTF-16 units. Split plain custom templates
		// before formatting, so astral characters and literal markup stay intact.
		parts, part, size := []string{}, []rune{}, 0
		for _, r := range message.Text {
			units := 1
			if r > 0xffff {
				units = 2
			}
			if size+units > 3500 {
				parts = append(parts, string(part))
				part, size = nil, 0
			}
			part, size = append(part, r), size+units
		}
		if len(part) > 0 {
			parts = append(parts, string(part))
		}
		return parts, false
	}
	icon, _ := messageStyle(message)
	blocks := []string{"<b>" + icon + " " + html.EscapeString(message.Title) + "</b>"}
	for _, card := range message.Cards {
		if len(message.Cards) > 1 {
			blocks = append(blocks, "<b>"+html.EscapeString(card.Title)+"</b>")
		}
		for _, field := range card.Fields {
			blocks = append(blocks, "<b>"+html.EscapeString(field.Label)+"</b>\n"+html.EscapeString(field.Value))
		}
	}
	if message.More != "" {
		blocks = append(blocks, html.EscapeString(message.More))
	}
	blocks = append(blocks, "<i>SUMA · "+notificationFooter(message.Language)+"</i>")
	parts, part := []string{}, ""
	for _, block := range blocks {
		// The encoded byte count is conservative for UTF-16 and parsed HTML.
		// Each bounded field fits independently; never cut a tag or entity.
		if len(part)+len(block)+2 > 3500 && part != "" {
			parts, part = append(parts, part), ""
		}
		if part != "" {
			part += "\n\n"
		}
		part += block
	}
	if part != "" {
		parts = append(parts, part)
	}
	return parts, true
}
