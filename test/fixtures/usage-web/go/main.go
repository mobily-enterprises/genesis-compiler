package main

import (
	"fmt"

	"example.com/demo/store"
)

type Server struct{}

func (s *Server) Handle() {
	s.log()
	helper()
	fmt.Println("x")
	store.Save()
	f := func() {}
	f()
}

func (s *Server) log() {}

func helper() {}

func main() {
	(&Server{}).Handle()
}
