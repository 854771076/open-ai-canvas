package video

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"math"
	"os"

	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

// ContactSheet 按时间横向排版。逐张解码，限制总像素，不把所有原帧同时留在内存中。
func ContactSheet(ctx context.Context, frames []Frame) (*image.RGBA, int, error) {
	if len(frames) == 0 || len(frames) > MaxSamples {
		return nil, 0, failure("video_no_frames", "没有可用于拼图的采样帧")
	}
	const labelHeight = 32
	var sheet *image.RGBA
	var cols, w, h int
	for i, frame := range frames {
		if err := ctx.Err(); err != nil {
			return nil, 0, err
		}
		f, err := os.Open(frame.Path)
		if err != nil {
			return nil, 0, failure("video_decode_failed", "采样帧不可用")
		}
		img, err := jpeg.Decode(f)
		f.Close()
		if err != nil {
			return nil, 0, failure("video_decode_failed", "无法读取采样帧")
		}
		width, height := img.Bounds().Dx(), img.Bounds().Dy()
		if i == 0 {
			// 横屏少列、竖屏多列；长边不超过 2048，短片保留更多细节。
			best := 0.0
			for c := 1; c <= min(len(frames), 8); c++ {
				rows := (len(frames) + c - 1) / c
				scale := math.Min(float64(2048/c)/float64(width), float64(2048/rows-labelHeight)/float64(height))
				if scale > best {
					cols, best = c, scale
				}
			}
			scale := math.Min(1, best)
			w, h = max(224, int(float64(width)*scale)), max(1, int(float64(height)*scale))
			sheet = image.NewRGBA(image.Rect(0, 0, w*cols, (h+labelHeight)*((len(frames)+cols-1)/cols)))
			draw.Draw(sheet, sheet.Bounds(), image.NewUniform(color.Gray{Y: 20}), image.Point{}, draw.Src)
		}
		x, y := i%cols*w, i/cols*(h+labelHeight)
		// 留出分格线，避免连续同色画面被识别成一张宽图。
		scale := math.Min(float64(w-6)/float64(width), float64(h)/float64(height))
		dx, dy := max(1, int(float64(width)*scale)), max(1, int(float64(height)*scale))
		dst := image.Rect(0, 0, dx, dy).Add(image.Pt(x+(w-dx)/2, y+(h-dy)/2))
		draw.ApproxBiLinear.Scale(sheet, dst, img, img.Bounds(), draw.Src, nil)
		label := image.NewRGBA(image.Rect(0, 0, 112, 13))
		d := font.Drawer{Dst: label, Src: image.White, Face: basicfont.Face7x13, Dot: fixed.P(0, 11)}
		d.DrawString(fmt.Sprintf("%02d  %d.%03ds", i+1, frame.TimestampMs/1000, frame.TimestampMs%1000))
		draw.NearestNeighbor.Scale(sheet, image.Rect(x, y+h+3, x+224, y+h+29), label, label.Bounds(), draw.Over, nil)
	}
	return sheet, cols, nil
}
