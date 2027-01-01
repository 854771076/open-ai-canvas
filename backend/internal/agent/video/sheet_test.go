package video

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
)

func TestContactSheetOrderAndBounds(t *testing.T) {
	for _, size := range []image.Point{{X: 540, Y: 960}, {X: 960, Y: 540}} {
		dir := t.TempDir()
		var frames []Frame
		for i := 0; i < MaxSamples; i++ {
			path := filepath.Join(dir, fmt.Sprintf("%d.jpg", i))
			f, err := os.Create(path)
			if err != nil {
				t.Fatal(err)
			}
			img := image.NewGray(image.Rectangle{Max: size})
			draw.Draw(img, img.Bounds(), image.NewUniform(color.Gray{Y: uint8(i * 8)}), image.Point{}, draw.Src)
			err = jpeg.Encode(f, img, nil)
			f.Close()
			if err != nil {
				t.Fatal(err)
			}
			frames = append(frames, Frame{TimestampMs: int64(i * 1000), Path: path})
		}
		sheet, cols, err := ContactSheet(context.Background(), frames)
		if err != nil {
			t.Fatal(err)
		}
		if sheet.Bounds().Dx() > 2048 || sheet.Bounds().Dy() > 2048 {
			t.Fatal(sheet.Bounds())
		}
		w, h := sheet.Bounds().Dx()/cols, sheet.Bounds().Dy()/((len(frames)+cols-1)/cols)
		for i := range frames {
			x, y := i%cols*w, i/cols*h
			if delta := int(sheet.RGBAAt(x+w/2, y+(h-32)/2).R) - i*8; delta < -2 || delta > 2 {
				t.Fatalf("第%d格顺序错误", i+1)
			}
			ink := false
			for j := h - 32; j < h; j++ {
				for k := 0; k < 224; k++ {
					if sheet.RGBAAt(x+k, y+j).R > 200 {
						ink = true
					}
				}
			}
			if !ink {
				t.Fatalf("第%d格缺少时间标签", i+1)
			}
		}
	}
}
