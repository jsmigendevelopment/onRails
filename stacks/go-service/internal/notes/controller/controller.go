// Package controller turns HTTP requests into service calls and service answers into JSON. It holds no rules.
package controller

import (
	"encoding/json"
	"io"
	"net/http"
	"time"

	"example.com/app/internal/notes/repository"
	"example.com/app/internal/notes/service"
	"example.com/app/internal/platform/apperror"
	"example.com/app/internal/platform/web"
)

// A body bigger than this is refused before it is read in full.
const maxBody = 64 << 10

// Controller answers the notes routes.
type Controller struct {
	svc *service.Service
	out web.Responder
}

// New makes a Controller from the service and the responder.
func New(svc *service.Service, out web.Responder) *Controller { return &Controller{svc: svc, out: out} }

type noteJSON struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (c *Controller) send(w http.ResponseWriter, r *http.Request, status int, n repository.Note, err error) {
	if err != nil {
		c.out.Error(w, r, err)
		return
	}
	c.out.JSON(w, r, status, noteJSON{ID: n.ID, Title: n.Title, Body: n.Body, CreatedAt: n.CreatedAt, UpdatedAt: n.UpdatedAt})
}

// Create answers POST /api/v1/notes with the new note, or 400 in the error envelope.
func (c *Controller) Create(w http.ResponseWriter, r *http.Request) {
	var req struct{ Title, Body string }
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil || dec.Decode(&struct{}{}) != io.EOF { // one JSON object, nothing after it
		c.out.Error(w, r, apperror.New(apperror.Validation, `Send the note as JSON: {"title": "...", "body": "..."}.`))
		return
	}
	n, err := c.svc.Create(r.Context(), req.Title, req.Body)
	c.send(w, r, http.StatusCreated, n, err)
}

// Get answers GET /api/v1/notes/{id}.
func (c *Controller) Get(w http.ResponseWriter, r *http.Request) {
	n, err := c.svc.Get(r.Context(), r.PathValue("id"))
	c.send(w, r, http.StatusOK, n, err)
}
