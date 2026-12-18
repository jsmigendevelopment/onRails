// Package route is the notes module's public door: it puts the module's paths on the server's mux.
package route

import (
	"net/http"

	"example.com/app/internal/notes/controller"
)

// Mount adds the notes routes, all under /api/v1.
func Mount(mux *http.ServeMux, c *controller.Controller) {
	mux.HandleFunc("POST /api/v1/notes", c.Create)
	mux.HandleFunc("GET /api/v1/notes/{id}", c.Get)
}
