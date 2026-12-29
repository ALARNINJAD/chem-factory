// Package handler is the HTTP adapter of the mixers module (§4.4):
//
//	GET  /api/mixers             → GetMixers
//	POST /api/mixers/slots       → BuySlot   (no body)
//	POST /api/mixers/:id/upgrade → Upgrade   (no body, :id = mixer id)
package handler

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/mixers/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type MixerHandler struct {
	service port.MixerService
}

func NewMixerHandler(service port.MixerService) *MixerHandler {
	return &MixerHandler{service: service}
}

// GetMixers handles GET /api/mixers.
func (h *MixerHandler) GetMixers(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	response, err := h.service.List(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

// BuySlot handles POST /api/mixers/slots. The endpoint takes no body; any
// request body is ignored (no binding).
func (h *MixerHandler) BuySlot(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	response, err := h.service.BuySlot(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

// Upgrade handles POST /api/mixers/:id/upgrade. The endpoint takes no body;
// only the path parameter is validated here. A non-integer or non-positive
// mixer id is rejected with 400 invalid mixer id before the service is called.
func (h *MixerHandler) Upgrade(ctx *gin.Context) {
	mixerID, err := strconv.Atoi(ctx.Param("id"))
	if err != nil || mixerID <= 0 {
		respond.Error(ctx, apperr.BadRequest(lang.ErrorInvalidMixerID, lang.MessageInvalidMixerID))
		return
	}

	userID := ctx.GetUint("user_id")
	response, err := h.service.Upgrade(ctx.Request.Context(), userID, uint(mixerID))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
