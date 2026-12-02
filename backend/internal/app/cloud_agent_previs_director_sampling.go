package app

import "math"

// 与 V3 timeline.pathPosition 同步：服务端清除路径时按指定播放头冻结，不能退回未参与播放的基础位置。
func cloudAgentDirectorPathPosition(path map[string]any, time float64) ([]float64, error) {
	invalid := func() ([]float64, error) {
		return nil, cloudAgentFieldError("id", "invalid_native_path", "原生路径无效，请在导演台修复后重试")
	}
	points := creationMaps(path["points"])
	if len(points) == 0 || !cloudAgentPrevisFinite(time) {
		return invalid()
	}
	if interpolation := path["interpolation"]; interpolation != nil && interpolation != "continuous" {
		return invalid()
	}
	positions := make([][]float64, len(points))
	times := make([]float64, len(points))
	for i, point := range points {
		var ok bool
		positions[i], ok = cloudAgentPrevisNumberVec3(point["position"])
		times[i] = numberValue(point["time"], math.NaN())
		if !ok || !cloudAgentPrevisFinite(times[i]) || times[i] < 0 || i > 0 && times[i] <= times[i-1] {
			return invalid()
		}
		for _, v := range positions[i] {
			if !cloudAgentPrevisFinite(v) {
				return invalid()
			}
		}
	}
	sections := creationMaps(path["sections"])
	if len(sections) > 0 {
		for _, section := range sections {
			start, end := numberValue(section["start"], math.NaN()), numberValue(section["end"], math.NaN())
			from, to := numberValue(section["from"], math.NaN()), numberValue(section["to"], math.NaN())
			if !cloudAgentPrevisFinite(start) || !cloudAgentPrevisFinite(end) || !cloudAgentPrevisFinite(from) || !cloudAgentPrevisFinite(to) || end <= start || start < 0 || from < times[0]-1e-7 || to > times[len(times)-1]+1e-7 || to <= from {
				return invalid()
			}
		}
		time = cloudAgentDirectorPathSourceTime(path, time)
	}
	if time <= times[0] || len(points) == 1 {
		return positions[0], nil
	}
	last := len(points) - 1
	if time >= times[last] {
		return positions[last], nil
	}
	i, hi := 0, last
	for hi-i > 1 {
		mid := (i + hi) / 2
		if times[mid] <= time {
			i = mid
		} else {
			hi = mid
		}
	}
	u := (time - times[i]) / (times[i+1] - times[i])
	a, b := positions[i], positions[i+1]
	distanceSq := func(a, b []float64) float64 {
		return (a[0]-b[0])*(a[0]-b[0]) + (a[1]-b[1])*(a[1]-b[1]) + (a[2]-b[2])*(a[2]-b[2])
	}
	out := make([]float64, 3)
	if easing := points[i]["segmentEasing"]; easing != nil {
		amount, err := cloudAgentDirectorEase(u, easing)
		if err != nil {
			return nil, err
		}
		for axis := range out {
			out[axis] = a[axis] + (b[axis]-a[axis])*amount
		}
		return out, nil
	}
	if path["interpolation"] == "continuous" {
		velocity := func(index int) []float64 {
			result := make([]float64, 3)
			if boolValue(points[index]["stop"], index == 0 || index == last) {
				return result
			}
			secant := func(left, right int) []float64 {
				v := make([]float64, 3)
				for axis := range v {
					v[axis] = (positions[right][axis] - positions[left][axis]) / (times[right] - times[left])
				}
				return v
			}
			if index == 0 {
				return secant(0, 1)
			}
			if index == last {
				return secant(last-1, last)
			}
			incoming, outgoing := secant(index-1, index), secant(index, index+1)
			before, after, dot := 0.0, 0.0, 0.0
			for axis := range result {
				before += incoming[axis] * incoming[axis]
				after += outgoing[axis] * outgoing[axis]
				dot += incoming[axis] * outgoing[axis]
			}
			before, after = math.Sqrt(before), math.Sqrt(after)
			if before < 1e-10 || after < 1e-10 || dot < -0.999*before*after {
				return result
			}
			previous, next := times[index]-times[index-1], times[index+1]-times[index]
			length := 0.0
			for axis := range result {
				result[axis] = (incoming[axis]*next + outgoing[axis]*previous) / (previous + next)
				length += result[axis] * result[axis]
			}
			length = math.Sqrt(length)
			maximum := 2 * math.Min(before, after)
			if length > maximum {
				for axis := range result {
					result[axis] *= maximum / length
				}
			}
			return result
		}
		if distanceSq(a, b) == 0 {
			return a, nil
		}
		va, vb := velocity(i), velocity(i+1)
		u3, u4, u5 := u*u*u, u*u*u*u, u*u*u*u*u
		for axis := range out {
			out[axis] = a[axis]*(1-10*u3+15*u4-6*u5) + b[axis]*(10*u3-15*u4+6*u5) + va[axis]*(u-6*u3+8*u4-3*u5)*(times[i+1]-times[i]) + vb[axis]*(-4*u3+7*u4-3*u5)*(times[i+1]-times[i])
		}
		return out, nil
	}
	var err error
	easing := points[i]["outgoingEasing"]
	if easing == nil {
		easing = points[i+1]["easing"]
	}
	u, err = cloudAgentDirectorEase(u, easing)
	if err != nil {
		return nil, err
	}
	linear := !boolValue(path["smooth"], false) || len(points) == 2 || distanceSq(a, b) < 1e-12 || i > 0 && distanceSq(a, positions[i-1]) < 1e-12 || i+2 < len(points) && distanceSq(b, positions[i+2]) < 1e-12
	for axis := range out {
		if linear {
			out[axis] = a[axis] + (b[axis]-a[axis])*u
			continue
		}
		p0, p3 := 2*a[axis]-b[axis], 2*b[axis]-a[axis]
		if i > 0 {
			p0 = positions[i-1][axis]
		}
		if i+2 < len(points) {
			p3 = positions[i+2][axis]
		}
		v0, v1 := (b[axis]-p0)*0.3, (p3-a[axis])*0.3
		out[axis] = a[axis] + v0*u + (-3*a[axis]+3*b[axis]-2*v0-v1)*u*u + (2*a[axis]-2*b[axis]+v0+v1)*u*u*u
	}
	return out, nil
}

// 调用方先校验路径；播放求值允许片段前后及间隙停留，不能复用仅允许片段内写帧的时间校验。
func cloudAgentDirectorPathSourceTime(path map[string]any, time float64) float64 {
	sections := creationMaps(path["sections"])
	if len(sections) == 0 {
		return time
	}
	first := sections[0]
	var previous, active map[string]any
	for _, section := range sections {
		start, end := numberValue(section["start"], 0), numberValue(section["end"], 0)
		if start < numberValue(first["start"], 0) {
			first = section
		}
		if start <= time && time < end {
			active = section
		}
		if end <= time && (previous == nil || end > numberValue(previous["end"], 0)) {
			previous = section
		}
	}
	chosen := active
	if chosen == nil {
		chosen = previous
	}
	if chosen == nil {
		chosen = first
	}
	u := cloudAgentPrevisClamp((time-numberValue(chosen["start"], 0))/(numberValue(chosen["end"], 0)-numberValue(chosen["start"], 0)), 0, 1)
	return numberValue(chosen["from"], 0)*(1-u) + numberValue(chosen["to"], 0)*u
}

func cloudAgentDirectorEase(t float64, value any) (float64, error) {
	if value == nil {
		return t, nil
	}
	if name, ok := value.(string); ok {
		switch name {
		case "linear":
			return t, nil
		case "smooth":
			return t * t * (3 - 2*t), nil
		case "ease-in":
			return t * t, nil
		case "ease-out":
			return 1 - (1-t)*(1-t), nil
		case "hold":
			if t < 1 {
				return 0, nil
			}
			return 1, nil
		case "whip":
			if t < 0.5 {
				return 8 * math.Pow(t, 4), nil
			}
			return 1 - 8*math.Pow(1-t, 4), nil
		}
	}
	controls := creationAnyList(previsMapSafe(value)["bezier"])
	if len(controls) == 4 {
		p := make([]float64, 4)
		for i, v := range controls {
			p[i] = numberValue(v, math.NaN())
			if !cloudAgentPrevisFinite(p[i]) || p[i] < 0 || p[i] > 1 {
				return 0, cloudAgentFieldError("id", "invalid_native_path", "原生路径贝塞尔缓动无效")
			}
		}
		if t == 0 || t == 1 {
			return t, nil
		}
		cubic := func(t, a, b float64) float64 { return 3*(1-t)*(1-t)*t*a + 3*(1-t)*t*t*b + t*t*t }
		lo, hi := 0.0, 1.0
		for i := 0; i < 24; i++ {
			mid := (lo + hi) / 2
			if cubic(mid, p[0], p[2]) < t {
				lo = mid
			} else {
				hi = mid
			}
		}
		return cubic((lo+hi)/2, p[1], p[3]), nil
	}
	return 0, cloudAgentFieldError("id", "invalid_native_path", "原生路径速度曲线无效")
}
