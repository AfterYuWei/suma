package notification

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/suma/suma/server/internal/database"
	"gorm.io/gorm"
)

func NormalizeInboxCategory(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "all":
		return "", true
	case "container", "containers":
		return "containers", true
	case "node", "nodes":
		return "nodes", true
	case "delivery":
		return "delivery", true
	case "image", "images":
		return "images", true
	case "security":
		return "security", true
	case "cleanup":
		return "cleanup", true
	case "task", "tasks":
		return "tasks", true
	case "notification", "notifications":
		return "notifications", true
	default:
		return "", false
	}
}

func catalogTypesForCategory(category string) []string {
	var types []string
	for _, entry := range Catalog {
		if entry.Category == category {
			types = append(types, entry.Type)
		}
	}
	return types
}

func catalogTypesMatchingSearch(lower string) []string {
	var types []string
	for _, entry := range Catalog {
		if strings.Contains(strings.ToLower(entry.Title), lower) || strings.Contains(strings.ToLower(entry.TitleEN), lower) {
			types = append(types, entry.Type)
		}
	}
	return types
}

func escapeLike(value string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(value)
}

func (s *Service) Inbox(ctx context.Context, userID uint) (Inbox, error) {
	out, err := s.InboxPage(ctx, userID, "all", 1, 200)
	return out.Inbox, err
}

func (s *Service) InboxPage(ctx context.Context, userID uint, filter string, page, pageSize int) (InboxPage, error) {
	return s.InboxPageQuery(ctx, userID, InboxQuery{Filter: filter, Page: page, PageSize: pageSize})
}

func (s *Service) InboxPageQuery(ctx context.Context, userID uint, query InboxQuery) (InboxPage, error) {
	out := InboxPage{Inbox: Inbox{Items: []InboxEvent{}}, Page: query.Page, PageSize: query.PageSize}
	unread := s.inboxRows(ctx, userID).Where("reads.event_id IS NULL")
	if err := unread.Count(&out.Unread).Error; err != nil {
		return out, err
	}
	if err := s.inboxRows(ctx, userID).Where("events.incident_key <> '' AND events.resolved_at IS NULL").Count(&out.Ongoing).Error; err != nil {
		return out, err
	}
	rows := s.inboxRows(ctx, userID)
	switch query.Filter {
	case "unread":
		rows = rows.Where("reads.event_id IS NULL")
	case "ongoing":
		rows = rows.Where("events.incident_key <> '' AND events.resolved_at IS NULL")
	}
	category, _ := NormalizeInboxCategory(query.Category)
	if category != "" {
		types := catalogTypesForCategory(category)
		if len(types) > 0 {
			rows = rows.Where("events.type IN ?", types)
		}
	}
	search := strings.TrimSpace(query.Search)
	if search != "" {
		pattern := "%" + escapeLike(search) + "%"
		matchedTypes := catalogTypesMatchingSearch(strings.ToLower(search))
		if len(matchedTypes) > 0 {
			rows = rows.Where("(events.data_json ILIKE ? ESCAPE '\\' OR events.type ILIKE ? ESCAPE '\\' OR events.node_id ILIKE ? ESCAPE '\\' OR events.type IN ?)", pattern, pattern, pattern, matchedTypes)
		} else {
			rows = rows.Where("(events.data_json ILIKE ? ESCAPE '\\' OR events.type ILIKE ? ESCAPE '\\' OR events.node_id ILIKE ? ESCAPE '\\')", pattern, pattern, pattern)
		}
	}
	if category == "" && search == "" && query.Filter == "unread" {
		out.Total = out.Unread
	} else if category == "" && search == "" && query.Filter == "ongoing" {
		out.Total = out.Ongoing
	} else {
		if err := rows.Session(&gorm.Session{}).Count(&out.Total).Error; err != nil {
			return out, err
		}
	}
	items, err := s.readInboxRows(ctx, rows.Order("events.created_at DESC, events.id DESC").Offset((query.Page-1)*query.PageSize).Limit(query.PageSize))
	if err == nil {
		out.Items = items
	}
	return out, err
}

func (s *Service) InboxEvent(ctx context.Context, userID uint, id string) (InboxEvent, error) {
	items, err := s.readInboxRows(ctx, s.inboxRows(ctx, userID).Where("events.id = ?", id).Limit(1))
	if err != nil {
		return InboxEvent{}, err
	}
	if len(items) == 0 {
		return InboxEvent{}, gorm.ErrRecordNotFound
	}
	return items[0], nil
}

func (s *Service) inboxRows(ctx context.Context, userID uint) *gorm.DB {
	return s.db.WithContext(ctx).Table("notification_events AS events").
		Joins("LEFT JOIN notification_reads AS reads ON reads.user_id = ? AND reads.event_id = events.id", userID)
}

func (s *Service) readInboxRows(ctx context.Context, query *gorm.DB) ([]InboxEvent, error) {
	var rows []struct {
		database.NotificationEvent
		WasRead bool
	}
	if err := query.Select("events.*, reads.event_id IS NOT NULL AS was_read").Scan(&rows).Error; err != nil {
		return nil, err
	}
	items := make([]InboxEvent, 0, len(rows))
	var failedTasks []string
	var failedItems []int
	for _, row := range rows {
		item := InboxEvent{Read: row.WasRead, Occurrences: row.Occurrences, LastOccurredAt: row.LastOccurredAt, ResolvedAt: row.ResolvedAt}
		if err := json.Unmarshal([]byte(row.DataJSON), &item.Event); err != nil {
			return nil, fmt.Errorf("decode stored notification %s: %w", row.ID, err)
		}
		item.ID = row.ID
		if item.TaskID != "" && (item.Type == "task.failed" || (item.Type == "cd.completed" && (item.Severity == "error" || item.Severity == "critical"))) {
			failedTasks = append(failedTasks, item.TaskID)
			failedItems = append(failedItems, len(items))
		}
		items = append(items, item)
	}
	if len(failedTasks) > 0 && s.deps.DeliveryFailures != nil {
		linked, err := s.deps.DeliveryFailures(ctx, failedTasks)
		if err != nil {
			s.error(fmt.Errorf("resolve notification delivery records: %w", err))
		} else {
			for _, i := range failedItems {
				items[i].DeliveryTaskID = linked[items[i].TaskID]
			}
		}
	}
	return items, nil
}
