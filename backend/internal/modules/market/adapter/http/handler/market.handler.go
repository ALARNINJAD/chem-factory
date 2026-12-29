package handler

import (
	"net/http"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/market/core/dto"
	"chem-factory/internal/modules/market/core/port"

	"github.com/gin-gonic/gin"
)

type MarketHandler struct {
	service port.MarketService
}

func NewMarketHandler(service port.MarketService) *MarketHandler {
	return &MarketHandler{service: service}
}

func (h *MarketHandler) Export(ctx *gin.Context) {

	response, err := h.service.Export(ctx.Request.Context(), ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MarketHandler) Buy(ctx *gin.Context) {

	request := dto.BuyRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Buy(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MarketHandler) SetForSell(ctx *gin.Context) {

	request := dto.SetForSellRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.SetForSell(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MarketHandler) Expand(ctx *gin.Context) {

	response, err := h.service.Expand(ctx.Request.Context(), ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
