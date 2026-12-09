package main

import (
 "fmt"
 "os"
 "runtime"
 "example.com/cutpilot/internal/domain"
)
func main() {
 if len(os.Args)<2 || os.Args[1]!="doctor" { fmt.Fprintln(os.Stderr,"usage: cutpilot-cli doctor"); os.Exit(2) }
 fmt.Printf("CutPilot starter; go=%s; os=%s; schema=%d; status=domain-only\n",runtime.Version(),runtime.GOOS,domain.SchemaVersion)
}
