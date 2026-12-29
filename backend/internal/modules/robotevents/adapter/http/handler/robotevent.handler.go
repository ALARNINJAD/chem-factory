package handler

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/robotevents/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type RobotEventHandler struct {
	service port.RobotEventService
}

func NewRobotEventHandler(service port.RobotEventService) *RobotEventHandler {
	return &RobotEventHandler{service: service}
}

// List handles GET /api/robot-events. The optional include_acknowledged query
// parameter is true only when its trimmed, case-insensitive value is "true";
// any other value is treated as false (no 400).
func (h *RobotEventHandler) List(ctx *gin.Context) {
	includeAcked := strings.EqualFold(strings.TrimSpace(ctx.Query("include_acknowledged")), "true")

	response, err := h.service.List(ctx.Request.Context(), ctx.GetUint("user_id"), includeAcked)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

// Ack handles PATCH /api/robot-events/:id/ack. It has no request body.
func (h *RobotEventHandler) Ack(ctx *gin.Context) {
	eventID, err := strconv.Atoi(ctx.Param("id"))
	if err != nil || eventID <= 0 {
		respond.Error(ctx, apperr.BadRequest(lang.ErrorInvalidEventID, lang.MessageInvalidEventID))
		return
	}

	response, err := h.service.Ack(ctx.Request.Context(), ctx.GetUint("user_id"), uint(eventID))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
