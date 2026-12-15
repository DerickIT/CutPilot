package audio

import (
	"encoding/binary"
)

// WAV contains a borrowed PCM view. Callers must not mutate the input while
// validating/using this view. No metadata or paths are returned.
type WAV struct {
	SampleCount int64
	PCM         []byte
}

func InspectWAV(body []byte) (WAV, error) {
	if len(body) < 12 || len(body) > MaxWAVBytes || string(body[:4]) != "RIFF" || string(body[8:12]) != "WAVE" || uint64(binary.LittleEndian.Uint32(body[4:8]))+8 != uint64(len(body)) {
		return WAV{}, ErrWAV
	}
	var pcm []byte
	seenFmt, seenData, seenList := false, false, false
	for offset := 12; offset < len(body); {
		if len(body)-offset < 8 {
			return WAV{}, ErrWAV
		}
		name := string(body[offset : offset+4])
		size := uint64(binary.LittleEndian.Uint32(body[offset+4 : offset+8]))
		offset += 8
		end := uint64(offset) + size
		padded := end + (size % 2)
		if padded > uint64(len(body)) {
			return WAV{}, ErrWAV
		}
		chunk := body[offset:int(end)]
		switch name {
		case "fmt ":
			if seenFmt || seenData || size != 16 {
				return WAV{}, ErrWAV
			}
			seenFmt = true
			u16 := binary.LittleEndian.Uint16
			u32 := binary.LittleEndian.Uint32
			if u16(chunk[0:2]) != 1 || u16(chunk[2:4]) != 1 || u32(chunk[4:8]) != 16000 || u32(chunk[8:12]) != 32000 || u16(chunk[12:14]) != 2 || u16(chunk[14:16]) != 16 {
				return WAV{}, ErrWAV
			}
		case "data":
			if !seenFmt || seenData || size == 0 || size%2 != 0 || size/2 > uint64(MaxSamples) {
				return WAV{}, ErrWAV
			}
			seenData = true
			pcm = chunk
		case "LIST":
			if seenList || len(chunk) < 4 || len(chunk) > 65536 || string(chunk[:4]) != "INFO" {
				return WAV{}, ErrWAV
			}
			seenList = true
			for p := 4; p < len(chunk); {
				if len(chunk)-p < 8 {
					return WAV{}, ErrWAV
				}
				n := uint64(binary.LittleEndian.Uint32(chunk[p+4 : p+8]))
				next := uint64(p) + 8 + n + n%2
				if next > uint64(len(chunk)) {
					return WAV{}, ErrWAV
				}
				p = int(next)
			}
		default:
			return WAV{}, ErrWAV
		}
		offset = int(padded)
	}
	if !seenFmt || !seenData {
		return WAV{}, ErrWAV
	}
	return WAV{int64(len(pcm) / 2), pcm}, nil
}
