package media

import (
	"encoding/json"
	"errors"
	"math"
	"strconv"
	"strings"
)

var (
	ErrNotMP4   = errors.New("Alpha 仅支持 MP4 容器，不支持 MOV 或其他封装")
	ErrNoVideo  = errors.New("未检测到视频轨道")
	ErrNoAudio  = errors.New("未检测到音轨，请选择带原声的 MP4 视频")
	ErrCodec    = errors.New("Alpha 需要 H.264 视频和 AAC 音频")
	ErrDuration = errors.New("Alpha 目前仅支持 30–60 秒的视频")
	ErrRotation = errors.New("不支持此视频旋转角度，请使用 90 度的整数倍")
)

type probeStream struct {
	Index         *int   `json:"index"`
	CodecType     string `json:"codec_type"`
	CodecName     string `json:"codec_name"`
	Width, Height int
	Duration      string
	Frames        string `json:"nb_frames"`
	AvgFrameRate  string `json:"avg_frame_rate"`
	RFrameRate    string `json:"r_frame_rate"`
	ColorTransfer string `json:"color_transfer"`
	Channels      int
	SampleRate    string `json:"sample_rate"`
	Disposition   struct {
		AttachedPic int `json:"attached_pic"`
	}
	Tags     struct{ Rotate string }
	SideData []struct{ Rotation *int } `json:"side_data_list"`
}

func parseProbe(data []byte) (Info, error) {
	var doc struct {
		Streams []probeStream
		Format  struct {
			Name     string `json:"format_name"`
			Duration string
			BitRate  string `json:"bit_rate"`
			Tags     struct {
				MajorBrand string `json:"major_brand"`
			}
		}
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return Info{}, ErrInvalidMedia
	}
	// ffprobe reports one shared demuxer name for MP4, MOV, 3GP, etc.
	if !strings.Contains(","+doc.Format.Name+",", ",mp4,") {
		return Info{}, ErrNotMP4
	}
	switch doc.Format.Tags.MajorBrand {
	case "isom", "iso2", "iso3", "iso4", "iso5", "iso6", "iso7", "iso8", "iso9", "mp41", "mp42", "avc1", "M4V ", "MSNV", "F4V ":
	default:
		return Info{}, ErrNotMP4
	}
	var video, audio *probeStream
	for i := range doc.Streams {
		s := &doc.Streams[i]
		switch {
		case video == nil && s.CodecType == "video" && s.Disposition.AttachedPic == 0:
			video = s
		case s.CodecType == "audio" && (audio == nil || audio.CodecName != "aac"):
			audio = s
		}
	}
	if video == nil {
		return Info{}, ErrNoVideo
	}
	if audio == nil {
		return Info{}, ErrNoAudio
	}
	if video.CodecName != "h264" || audio.CodecName != "aac" {
		return Info{}, ErrCodec
	}
	sampleRate, err := strconv.Atoi(audio.SampleRate)
	if err != nil || sampleRate <= 0 || audio.Channels <= 0 || video.Width <= 0 || video.Height <= 0 ||
		video.Index == nil || audio.Index == nil || *video.Index < 0 || *audio.Index < 0 || *video.Index == *audio.Index {
		return Info{}, ErrInvalidMedia
	}
	seconds, err := strconv.ParseFloat(doc.Format.Duration, 64)
	if err != nil || !positiveFinite(seconds) {
		return Info{}, ErrInvalidMedia
	}
	// AAC padding can extend the container by a fraction of a frame. The
	// edit plan must use the video duration, not the end of the audio tail.
	if video.Duration != "" {
		videoSeconds, err := strconv.ParseFloat(video.Duration, 64)
		if err != nil || !positiveFinite(videoSeconds) {
			return Info{}, ErrInvalidMedia
		}
		if math.Abs(videoSeconds-seconds) > 0.25 {
			return Info{}, errors.New("视频轨道与文件时长不一致，请检查素材")
		}
		seconds = videoSeconds
	}
	if seconds < 30 || seconds > 60 {
		return Info{}, ErrDuration
	}
	rotation, err := video.rotation()
	if err != nil {
		return Info{}, err
	}
	fps := frameRate(video.AvgFrameRate)
	if fps == 0 {
		return Info{}, ErrInvalidMedia
	}
	info := Info{
		Width: video.Width, Height: video.Height, DurationMS: int64(math.Round(seconds * 1000)),
		VideoStream: *video.Index, AudioStream: *audio.Index, Rotation: rotation, FPS: fps,
	}
	if frames, err := strconv.ParseInt(video.Frames, 10, 64); err == nil && frames > 0 {
		info.VideoFrames = frames
	}
	if seconds, err := strconv.ParseFloat(audio.Duration, 64); err == nil && positiveFinite(seconds) && seconds < 86400 {
		info.AudioDurationMS = int64(math.Round(seconds * 1000))
	}
	if rotation == 90 || rotation == 270 {
		info.Width, info.Height = info.Height, info.Width
	}
	if rate, err := strconv.ParseInt(doc.Format.BitRate, 10, 64); err == nil && rate > 0 {
		info.BitRate = rate
	}
	if nominal := frameRate(video.RFrameRate); nominal == 0 || math.Abs(fps-nominal) > 0.001 {
		info.Warnings = append(info.Warnings, "帧率不确定或可能为可变帧率，Alpha 不保证时间对齐")
	}
	if video.ColorTransfer == "smpte2084" || video.ColorTransfer == "arib-std-b67" {
		info.Warnings = append(info.Warnings, "检测到 HDR，Alpha 不保证色彩还原")
	}
	return info, nil
}

func (s *probeStream) rotation() (int, error) {
	// ffprobe prefers the display matrix in modern MP4s; older files may
	// report the transform only as a rotate tag.
	for _, side := range s.SideData {
		if side.Rotation != nil {
			return normalizeRotation(*side.Rotation)
		}
	}
	if s.Tags.Rotate == "" {
		return 0, nil
	}
	angle, err := strconv.Atoi(s.Tags.Rotate)
	if err != nil {
		return 0, ErrRotation
	}
	return normalizeRotation(angle)
}

func normalizeRotation(angle int) (int, error) {
	if angle%90 != 0 {
		return 0, ErrRotation
	}
	return (angle%360 + 360) % 360, nil
}

func positiveFinite(v float64) bool { return v > 0 && !math.IsInf(v, 1) }

func frameRate(value string) float64 {
	n, d, ok := strings.Cut(value, "/")
	numerator, nErr := strconv.ParseUint(n, 10, 32)
	denominator, dErr := strconv.ParseUint(d, 10, 32)
	if !ok || nErr != nil || dErr != nil || denominator == 0 {
		return 0
	}
	return float64(numerator) / float64(denominator)
}
