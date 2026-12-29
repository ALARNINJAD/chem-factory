package handler

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/inventory/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type InventoryHandler struct {
	service port.InventoryService
}

func NewInventoryHandler(service port.InventoryService) *InventoryHandler {
	return &InventoryHandler{service: service}
}

func (h *InventoryHandler) Export(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	response, err := h.service.Export(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

// BuyShelf handles POST /api/inventory/shelves. The endpoint takes no body;
// any request body is ignored (no binding).
func (h *InventoryHandler) BuyShelf(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	response, err := h.service.BuyShelf(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

// UpgradeSlot handles POST /api/inventory/slots/:slot_index/upgrade. The
// endpoint takes no body; only the path parameter is validated here.
func (h *InventoryHandler) UpgradeSlot(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	slotIndex, err := strconv.Atoi(ctx.Param("slot_index"))
	if err != nil || slotIndex < 1 {
		respond.Error(ctx, apperr.BadRequest(lang.ErrorInvalidSlotIndex, lang.MessageInvalidSlotIndex))
		return
	}

	response, err := h.service.UpgradeSlot(ctx.Request.Context(), userID, slotIndex)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
