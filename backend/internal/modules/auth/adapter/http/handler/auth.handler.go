package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/auth/core/dto"
	"chem-factory/internal/modules/auth/core/port"
	"chem-factory/pkg/jwt"
)

type AuthHandler struct {
	service port.AuthService
	tokens  jwt.Generator
}

func NewAuthHandler(service port.AuthService, tokens jwt.Generator) *AuthHandler {
	return &AuthHandler{service: service, tokens: tokens}
}

func (h *AuthHandler) Login(ctx *gin.Context) {
	var request dto.LoginRequest
	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Login(ctx.Request.Context(), request)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	response.Token, err = h.tokens.Generate(request.Username, response.UserID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *AuthHandler) Register(ctx *gin.Context) {
	var request dto.RegisterRequest
	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Register(ctx.Request.Context(), request)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusCreated, response)
}
